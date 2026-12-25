// Home Discovery V9 drafts migration: the operator check passes before and
// after, the migration is purely additive (no existing function, policy,
// privilege, column or preference row changes), re-running it is harmless, and
// the documented rollback restores the previous schema exactly.
// Skips unless FLH_TEST_PGHOST is set (docs/database-tests.md).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON, POST_SNAPSHOT_MIGRATIONS } from './support/supabaseDb.mjs';

const MIGRATION = 'supabase/migrations/2026-12-09-home-discovery-drafts.sql';
// The conflict fix (2026-12-14 atomic form) replaces this migration's
// functions, so it is left out here too
// (test/home-discovery-v9-drafts-conflict-fix-db.test.js).
const CONFLICT_FIX = 'supabase/migrations/2026-12-14-home-discovery-drafts-conflict-errcode-atomic.sql';
const VISION = 'supabase/migrations/2026-12-26-home-discovery-vision.sql'; // adds columns to this migration's table
const GUARD = 'supabase/migrations/2026-12-27-home-discovery-draft-version-guard.sql'; // a trigger on this migration's table
const CHECK = readFileSync(new URL('../supabase/home-discovery-drafts-check.sql', import.meta.url), 'utf8').replace(/;\s*$/, '');
const ROLLBACK = readFileSync(new URL('../docs/home-discovery-v9/drafts-and-collection.md', import.meta.url), 'utf8')
  .match(/```sql\n-- Rollback[\s\S]*?```/)[0].replace(/```sql\n|```/g, '');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);

let db;
before(() => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase({ steps: POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== MIGRATION && step.file !== CONFLICT_FIX && step.file !== VISION && step.file !== GUARD) });
});
after(() => db?.drop());

const NEW_OBJECTS = /home_discovery_(draft|private_context)/;
// Everything that already existed: function bodies and settings, policies,
// table and column privileges, columns, and the stored preferences.
function snapshot() {
  return {
    functions: db.admin(`select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as fn, md5(p.prosrc) as body, p.prosecdef, p.proconfig, p.proacl::text as acl
      from pg_proc p where p.pronamespace = 'public'::regnamespace order by 1`).filter((row) => !NEW_OBJECTS.test(row.fn)),
    policies: db.admin(`select tablename, policyname, cmd, qual, with_check from pg_policies where schemaname = 'public' order by 1, 2`).filter((row) => !NEW_OBJECTS.test(row.tablename)),
    tablePrivileges: db.admin(`select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' order by 1, 2, 3`).filter((row) => !NEW_OBJECTS.test(row.table_name)),
    columnPrivileges: db.admin(`select table_name, column_name, grantee, privilege_type from information_schema.column_privileges where table_schema = 'public' order by 1, 2, 3, 4`).filter((row) => !NEW_OBJECTS.test(row.table_name)),
    columns: db.admin(`select table_name, column_name, data_type, column_default from information_schema.columns where table_schema = 'public' order by 1, 2`).filter((row) => !NEW_OBJECTS.test(row.table_name)),
    preferences: db.admin('select search_id, user_id, priorities from public.search_member_priorities order by 1, 2'),
  };
}
const check = () => db.admin(CHECK);

dbTest('the migration is additive, idempotent and reversible, and the operator check reads it correctly', () => {
  const owner = db.createUser({ email: 'check.owner@example.com' });
  const search = db.admin(`select id from public.searches where user_id = '${owner}'`)[0].id;
  db.exec(`insert into public.search_member_priorities (search_id, user_id, priorities) values ('${search}', '${owner}', '{"searchType":"purchase","features":{"tiers":{"Fireplace":"must"}}}')`);

  const preflight = check();
  assert.deepEqual(preflight.filter((row) => row.phase === 'preflight' && row.ok !== true), [], 'preflight passes');
  assert.ok(preflight.filter((row) => row.phase === 'verification').every((row) => row.ok === false), 'nothing applied yet');
  assert.equal(preflight.find((row) => row.phase === 'info').detail, 'table not present');
  const beforeApply = snapshot();

  const applied = db.applyFile(MIGRATION);
  assert.equal(applied.error, null);
  assert.equal(db.applyFile(MIGRATION).error, null, 're-running the migration is harmless');
  const verified = check();
  assert.deepEqual(verified.filter((row) => row.phase !== 'info' && row.ok !== true), [], 'every check passes after applying');
  assert.deepEqual(verified.filter((row) => row.phase === 'info').map((row) => [row.check_name, row.detail]), [['draft rows', '0'], ['private context rows', '0']]);
  assert.deepEqual(snapshot(), beforeApply, 'no existing object or preference changed');

  db.exec(ROLLBACK);
  assert.deepEqual(snapshot(), beforeApply);
  assert.ok(check().filter((row) => row.phase === 'verification').every((row) => row.ok === false), 'rollback removes it completely');
});
