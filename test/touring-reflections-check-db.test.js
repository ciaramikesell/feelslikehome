// The Touring Experience D1 migration: the read-only operator check passes
// before and after, the migration is purely additive (no existing function,
// policy, privilege, column, trigger or row changes), re-running it is
// harmless, and the documented rollback restores the previous schema exactly.
// Skips unless FLH_TEST_PGHOST is set (docs/database-tests.md).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON, POST_SNAPSHOT_MIGRATIONS } from './support/supabaseDb.mjs';

const MIGRATION = 'supabase/migrations/2026-12-11-home-tour-reflections.sql';
const GUARD_HOTFIX = 'supabase/migrations/2026-12-12-home-tour-reflections-guard-conflict-errcode.sql';
const CHECK_SQL = readFileSync(new URL('../supabase/home-tour-reflections-check.sql', import.meta.url), 'utf8');
const CHECK = CHECK_SQL.replace(/;\s*$/, '');
const ROLLBACK = readFileSync(new URL('../docs/touring-experience/d1-implementation.md', import.meta.url), 'utf8')
  .match(/```sql\n-- Rollback[\s\S]*?```/)[0].replace(/```sql\n|```/g, '');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);

let db;
before(() => {
  if (!DB_TESTS_ENABLED) return;
  // The pre-D1 baseline: neither D1 nor its guard hotfix (which requires D1).
  db = createTestDatabase({ steps: POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== MIGRATION && step.file !== GUARD_HOTFIX) });
});
after(() => db?.drop());

const NEW_OBJECTS = /tour_reflection|reflection_shares|start_home_tour|complete_home_reflection/;
function snapshot() {
  return {
    functions: db.admin(`select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as fn, md5(p.prosrc) as body, p.prosecdef, p.proconfig, p.proacl::text as acl
      from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`).filter((row) => !NEW_OBJECTS.test(row.fn)),
    policies: db.admin(`select tablename, policyname, cmd, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2`).filter((row) => !NEW_OBJECTS.test(row.tablename)),
    tablePrivileges: db.admin(`select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' order by 1, 2, 3`).filter((row) => !NEW_OBJECTS.test(row.table_name)),
    columnPrivileges: db.admin(`select table_name, column_name, grantee, privilege_type from information_schema.column_privileges where table_schema = 'public' order by 1, 2, 3, 4`).filter((row) => !NEW_OBJECTS.test(row.table_name)),
    columns: db.admin(`select table_name, column_name, data_type, column_default from information_schema.columns where table_schema = 'public' order by 1, 2`).filter((row) => !NEW_OBJECTS.test(row.table_name)),
    triggers: db.admin(`select c.relname as tbl, t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid where not t.tgisinternal and c.relnamespace = 'public'::regnamespace order by 1, 2`)
      .filter((row) => !NEW_OBJECTS.test(row.tbl) && !NEW_OBJECTS.test(row.tgname)),
    lifecycle: db.admin('select home_id, user_id, status, toured_at, is_favorite, reaction, ratings, checks from public.home_member_state order by 1, 2'),
    homes: db.admin('select id, notes from public.homes order by 1'),
  };
}
const check = () => db.admin(CHECK);

dbTest('the read-only check writes nothing and returns no row contents', () => {
  const code = CHECK_SQL.replace(/--[^\n]*\n/g, '').replace(/'(?:[^']|'')*'/g, "''");
  assert.match(code, /^\s*with\b/i, 'a single WITH … SELECT');
  assert.equal(code.trim().replace(/;\s*$/, '').includes(';'), false, 'one statement');
  assert.doesNotMatch(code, /\b(insert|update|delete|alter|create|drop|grant|revoke|truncate|copy|call)\b\s/i);
  assert.doesNotMatch(code, /from public\.home_tour_reflections/i, 'never reads reflection rows');
});

dbTest('the migration is additive, idempotent and reversible, and the operator check reads it correctly', () => {
  const owner = db.createUser({ email: 'check.owner@example.com' });
  const search = db.admin(`select id from public.searches where user_id = '${owner}'`)[0].id;
  db.exec(`insert into public.homes (user_id, search_id, address) values ('${owner}', '${search}', '1 Check St')`);
  const home = db.admin(`select id from public.homes where search_id = '${search}'`)[0].id;
  db.exec(`insert into public.home_member_state (home_id, user_id, status, is_favorite) values ('${home}', '${owner}', 'Want to Tour', true)`);

  const preflight = check();
  assert.deepEqual(preflight.filter((row) => row.phase === 'preflight' && row.ok !== true), [], 'preflight passes');
  assert.ok(preflight.filter((row) => row.phase === 'verification').every((row) => row.ok === false), 'nothing applied yet');
  const beforeApply = snapshot();

  const applied = db.applyFile(MIGRATION);
  assert.equal(applied.error, null);
  assert.equal(db.applyFile(MIGRATION).error, null, 're-running the migration is harmless');
  const verified = check();
  assert.deepEqual(verified.filter((row) => row.phase !== 'info' && row.ok !== true), [], 'every check passes after applying');
  assert.deepEqual(snapshot(), beforeApply, 'no existing object, Favorite, tour history or note changed; nothing backfilled');
  assert.equal(db.admin('select count(*)::int as n from public.home_tour_reflections')[0].n, 0, 'no rows created');

  db.exec(ROLLBACK);
  assert.deepEqual(snapshot(), beforeApply);
  assert.ok(check().filter((row) => row.phase === 'verification').every((row) => row.ok === false), 'rollback removes it completely');
});

dbTest('the Production preflight refuses a conflicting object instead of letting the migration keep or overload it', () => {
  const failing = () => check().filter((row) => row.phase === 'preflight' && row.ok !== true).map((row) => row.check_name);
  assert.deepEqual(failing(), [], 'clean before');

  db.exec(`create function public.start_home_tour(p_home_id uuid) returns text language sql as $$ select 'x' $$`);
  assert.deepEqual(failing(), ["no conflicting touring object (absent, or exactly this migration's)"], 'an overload with another signature');
  db.exec('drop function public.start_home_tour(uuid)');

  db.exec('create table public.home_tour_reflections (id uuid primary key)');
  assert.deepEqual(failing(), ["no conflicting touring object (absent, or exactly this migration's)"], 'a table of the same name in another shape');
  db.exec('drop table public.home_tour_reflections');

  db.exec(`alter table public.home_member_state add constraint tmp_status check (status in ('Want to Tour', 'Toured'))`);
  assert.deepEqual(failing(), ["home_member_state.status accepts 'Saved'"]);
  db.exec('alter table public.home_member_state drop constraint tmp_status');

  assert.deepEqual(failing(), [], 'clean after');
});
