// The two files the founder runs in the isolated Preview database: sample homes,
// and the check that test saves work and everyone sees only their own
// (docs/home-discovery-vnext/preview.md). Skips unless FLH_TEST_PGHOST is set.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
const SAMPLE = 'supabase/preview-sample-data.sql';
const CHECK = 'supabase/preview-isolation-check.sql';
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const TABLES = ['homes', 'home_member_state', 'profiles', 'searches', 'search_members', 'search_member_priorities', 'home_discovery_drafts', 'home_discovery_private_context'];
const everything = () => TABLES.map((table) => db.admin(`select to_jsonb(t) as r from public.${table} t order by t::text`));
let db;
before(() => { if (DB_TESTS_ENABLED) db = createTestDatabase(); });
after(() => db?.drop());

// The check's rows, read in the same session as it runs.
const results = (extra = '') => {
  db.exec(`${read(CHECK).replace(/create temporary table if not exists flh_preview_results/, `${extra}\ndrop table if exists public.flh_preview_results; create table public.flh_preview_results`).replace(/(?<![.\w])flh_preview_results(?= *(?:;|\n|order))/g, 'public.flh_preview_results')}`);
  const rows = db.admin('select result, what from public.flh_preview_results order by n');
  db.exec('drop table public.flh_preview_results');
  return rows;
};

dbTest('both stop, changing nothing, where there is a real account or the four invented ones are missing', () => {
  assert.match(db.applyFile(SAMPLE).error, /create the four accounts/);
  assert.match(db.applyFile(CHECK).error, /STOP/);
  db.exec("begin; insert into auth.users (id, email) values (gen_random_uuid(), 'someone@example.com'); commit;");
  const before = everything();
  for (const file of [SAMPLE, CHECK]) assert.match(db.applyFile(file).error, /this database has real accounts/);
  assert.deepEqual(everything(), before);
  db.exec("delete from auth.users where email = 'someone@example.com'");
});

dbTest('six sample homes, once, with nobody’s preferences set and nobody invited', () => {
  for (const name of ['organizer', 'cobuyer', 'realtor', 'outsider']) db.createUser({ email: `${name}@flh-preview.test` });
  assert.deepEqual(db.applyFile(SAMPLE), { ok: true, error: null });
  const once = everything();
  assert.deepEqual(db.applyFile(SAMPLE), { ok: true, error: null });
  assert.deepEqual(everything(), once);
  assert.equal(db.admin('select id from public.homes').length, 6);
  assert.equal(db.admin('select id from public.home_member_state').length, 5);
  assert.deepEqual(db.admin('select 1 from public.search_member_priorities union all select 1 from public.search_members'), []);
  assert.deepEqual(db.admin('select first_name from public.profiles order by first_name').map((row) => row.first_name), ['Casey', 'Olive', 'Otto', 'Robin']);
});

dbTest('the isolation check passes, leaves nothing behind, and notices an opened table', () => {
  const before = everything();
  const rows = results();
  assert.equal(rows.length, 15);
  assert.deepEqual(rows.filter((row) => row.result !== 'PASS'), []);
  assert.deepEqual(everything(), before);
  const opened = results('create policy test_open on public.home_discovery_private_context for select to authenticated using (true);');
  assert.deepEqual(opened.filter((row) => row.result === 'FAIL').map((row) => row.what), ['co-buyer', 'Realtor', 'outsider'].map((name) => `The ${name} sees no one’s draft, places, answers or personality`));
});
