// The Preview setup file (scripts/build-preview-database-setup.mjs) on an empty
// project with Supabase's current defaults: same tables, grants, functions, row
// security, policies, triggers and buckets as a database built the way
// Production's was, and the app's own flows work on it.
// Skips unless FLH_TEST_PGHOST is set (docs/database-tests.md).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';
import { ACCESS_SQL, accessCheckSql } from './support/databaseAccess.mjs';
import { previewDatabaseSetup } from '../scripts/build-preview-database-setup.mjs';

register('./support/aliasHooks.mjs', import.meta.url);
const { acceptInvitation, createInvitation, getHomesForUser, resolveCoBuyerComparePerspectives, saveHomePersonalAndShared, savePriorities } = await import('../src/lib/supabase/collaboration.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
const read = (file) => readFileSync(new URL(`../supabase/${file}`, import.meta.url), 'utf8').replace(/;\s*$/, '');
const access = (db) => db.admin(`select * from (${ACCESS_SQL}) a order by kind, object`);
let preview;
let legacy;
before(() => {
  if (!DB_TESTS_ENABLED) return;
  preview = createTestDatabase({ schemaSql: previewDatabaseSetup(), steps: [], newProject: true });
  legacy = createTestDatabase();
});
after(() => { preview?.drop(); legacy?.drop(); });

// Only the setup file makes this bucket and its policies; in Production they
// were made in the dashboard.
const HOME_PHOTOS = /^home-photos$|^storage\.objects home_photos_/;

dbTest('exactly the access the schema expects: nothing missing, nothing extra', () => {
  const [actual, expected] = [access(preview), access(legacy)];
  assert.deepEqual(actual.filter((row) => !HOME_PHOTOS.test(row.object)), expected);
  assert.deepEqual(actual.filter((row) => HOME_PHOTOS.test(row.object)).map((row) => `${row.kind} ${row.object}`), ['bucket home-photos',
    'policy storage.objects home_photos_delete_own_folder', 'policy storage.objects home_photos_insert_own_folder', 'policy storage.objects home_photos_select_own_folder']);
});

dbTest('without the restored defaults the app could read nothing, and this would notice', () => {
  const broken = createTestDatabase({ schemaSql: previewDatabaseSetup().replace(/^alter default privileges .*$/gm, ''), steps: [], newProject: true });
  try {
    const rows = broken.admin(accessCheckSql(access(preview)));
    assert.match(rows[0].object, /^STOP/);
    assert.ok(rows.some((row) => row.object === 'homes authenticated' && row.actual === 'none'));
  } finally {
    broken.drop();
  }
});

dbTest('row security is on for every table, and signed-out visitors reach no private row', () => {
  const rows = access(preview);
  const tables = rows.filter((row) => row.kind === 'row security');
  assert.ok(tables.length > 15);
  assert.deepEqual(tables.filter((row) => row.access !== 'on'), []);
  const p = preview.createUser({ email: 'private@preview.example.com', firstName: 'P' });
  assert.ok(p);
  for (const { object } of tables) {
    const seen = preview.adminAfter(`create temp table seen(n int); grant all on seen to anon; do $x$ begin set local role anon; insert into seen select count(*) from public.${object}; exception when insufficient_privilege then null; end $x$; reset role;`, 'select coalesce(max(n), 0) as n from seen');
    assert.equal(seen[0].n, 0, `${object} is empty to a signed-out visitor`);
  }
  // No policy or function here is open to signed-out visitors by accident.
  assert.deepEqual(rows.filter((row) => row.kind === 'function' && /\banon\b/.test(row.access) && /^definer/.test(row.access)).map((row) => row.object), access(legacy).filter((row) => row.kind === 'function' && /^definer.*\banon\b/.test(row.access)).map((row) => row.object));
});

dbTest('the operator checks pass, and the access check finds each kind of change', () => {
  assert.equal(preview.admin(read('personal-places-privacy-check.sql'))[0].detail, 'APPLIED AND VERIFIED');
  for (const file of ['no-garage-no-basement-match-check.sql', 'home-discovery-vision-check.sql', 'home-discovery-draft-version-guard-check.sql', 'home-photos-storage-check.sql', 'home-floor-plans-verification.sql']) {
    assert.deepEqual(preview.admin(read(file)).filter((row) => row.ok === false), [], file);
  }
  const check = accessCheckSql(access(preview));
  assert.deepEqual(preview.admin(check).map((row) => row.object), ['ACCESS IS EXACTLY AS EXPECTED']);
  for (const change of ['grant update on public.home_discovery_private_context to authenticated;', 'revoke select on public.homes from authenticated;', 'grant select (priorities) on public.searches to authenticated;',
    'grant execute on function public.apply_home_vision(uuid, uuid, jsonb) to public;', 'alter table public.homes disable row level security;', 'create policy extra on public.homes for select using (true);',
    'drop policy home_discovery_private_context_own_select on public.home_discovery_private_context;', 'alter table public.home_discovery_drafts disable trigger home_discovery_drafts_set_updated_at;',
    'grant usage on sequence public.home_vision_revision_seq to authenticated;', "update storage.buckets set public = true where id = 'home-floor-plans';"]) {
    const rows = preview.adminAfter(change, check);
    assert.ok(/^STOP/.test(rows[0].object) && rows.length > 1, change);
  }
});

dbTest('the app works on it: sign-up, preferences, an invitation, a home and Compare', async () => {
  const [owner, coBuyer] = ['owner', 'cobuyer'].map((name) => preview.createUser({ email: `${name}@preview.example.com`, firstName: name }));
  const as = (id) => preview.clientFor(id);
  const search = preview.admin(`select id from public.searches where user_id = '${owner}'`)[0].id;
  await savePriorities(as(owner), { id: search }, owner, { searchType: 'purchase' });
  const invitation = await createInvitation(as(owner), search, owner, 'cobuyer@preview.example.com', 'co_buyer');
  assert.equal((await acceptInvitation(as(coBuyer), invitation.token)).success, true);
  const home = await saveHomePersonalAndShared(as(owner), { address: '1 Preview Way', status: 'Saved' }, owner, search);
  assert.deepEqual((await getHomesForUser(as(coBuyer), coBuyer, search)).map((entry) => entry.address), ['1 Preview Way']);
  assert.ok((await resolveCoBuyerComparePerspectives(as(coBuyer), { id: search }, [home.id])).has(home.id));
});
