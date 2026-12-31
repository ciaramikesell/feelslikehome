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
import { previewAccessCheck } from '../scripts/build-preview-access-check.mjs';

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
  for (const file of ['no-garage-no-basement-match-check.sql', 'home-discovery-vision-check.sql', 'home-to-buy-commute-check.sql', 'home-discovery-draft-version-guard-check.sql', 'home-photos-storage-check.sql', 'home-floor-plans-verification.sql', 'preview-crypto-dependency-check.sql']) {
    assert.deepEqual(preview.admin(read(file)).filter((row) => row.ok === false), [], file);
  }
  assert.equal(readFileSync(new URL('../supabase/preview-access-check.sql', import.meta.url), 'utf8'), previewAccessCheck(access(preview)), 'run scripts/build-preview-access-check.mjs');
  const check = read('preview-access-check.sql');
  assert.deepEqual(preview.admin(check).map((row) => row.object), ['ACCESS IS EXACTLY AS EXPECTED']);
  for (const change of ['grant update on public.home_discovery_private_context to authenticated;', 'revoke select on public.homes from authenticated;', 'grant select (priorities) on public.searches to authenticated;',
    'grant execute on function public.apply_home_vision(uuid, uuid, jsonb) to public;', 'alter table public.homes disable row level security;', 'create policy extra on public.homes for select using (true);',
    'drop policy home_discovery_private_context_own_select on public.home_discovery_private_context;', 'alter table public.home_discovery_drafts disable trigger home_discovery_drafts_set_updated_at;',
    'grant usage on sequence public.home_vision_revision_seq to authenticated;', "update storage.buckets set public = true where id = 'home-floor-plans';"]) {
    const rows = preview.adminAfter(change, check);
    assert.ok(/^STOP/.test(rows[0].object) && rows.length > 1, change);
  }
});

dbTest('the check gives the same answer however its line endings were changed on the way', () => {
  const check = read('preview-access-check.sql');
  assert.ok(access(preview).some((row) => row.kind === 'policy' && row.access.includes('\n')), 'some policies are printed over several lines');
  for (const pasted of [check, check.replaceAll('\n', '\r\n'), check.replaceAll('\n', '\r')].map((text) => text.replace(/^(?:--[^\r\n]*(?:\r\n|\r|\n))+/, ''))) {
    assert.deepEqual(preview.admin(pasted).map((row) => row.object), ['ACCESS IS EXACTLY AS EXPECTED']);
    // One word different inside a multi-line policy is still a difference.
    const rows = preview.adminAfter("alter policy hms_decision_maker_insert on public.home_member_state with check (auth.uid() = user_id and public.is_search_decision_maker((select h.search_id from public.homes h where h.id = home_member_state.home_id), auth.uid()));", pasted);
    assert.deepEqual(rows.map((row) => row.object), ['STOP: 1 differences', 'public.home_member_state hms_decision_maker_insert']);
  }
  // The database's own side is never tidied: a carriage return really in a policy counts.
  const rows = preview.adminAfter("create policy odd on public.homes for select using (address = E'a\\r\\nb');", check);
  assert.deepEqual(rows.map((row) => row.object), ['STOP: 1 differences', 'public.homes odd']);
});

dbTest('extensions: pgcrypto belongs in the extensions schema; anywhere else, or missing, is a difference', () => {
  const [check, crypto] = ['preview-access-check.sql', 'preview-crypto-dependency-check.sql'].map(read);
  const failed = (rows) => rows.filter((row) => !row.ok).map((row) => row.step);
  const inPublic = 'alter extension pgcrypto set schema public;';
  const rows = preview.adminAfter(inPublic, check);
  assert.equal(rows[0].object, 'STOP: 37 differences', 'its schema, and 36 functions the API could call');
  assert.equal(rows.filter((row) => row.kind === 'function' && row.expected === 'not expected').length, 36);
  assert.deepEqual(failed(preview.adminAfter(inPublic, crypto)), [1, 2]);
  assert.deepEqual(preview.adminAfter('drop extension pgcrypto;', check).map((row) => `${row.object} ${row.actual}`).slice(1), ['pgcrypto missing']);
  // Any other function that turns up in public is reported, whoever made it.
  assert.deepEqual(preview.adminAfter("create function public.digest(text) returns text language sql as 'select $1';", check).slice(1).map((row) => row.object), ['digest(text)']);
  // The dependency check sees a use in a function body and one Postgres records.
  assert.deepEqual(failed(preview.adminAfter("create function public.uses_it() returns bytea language plpgsql as $f$ begin return extensions.digest('a', 'sha256'); end $f$;", crypto)), [6]);
  assert.deepEqual(failed(preview.adminAfter("alter table public.homes alter column address set default extensions.crypt('a', 'b');", crypto)), [4, 5]);
  // Read only: neither says anything but SELECT.
  for (const sql of [check, crypto]) assert.doesNotMatch(sql.replace(/'(?:[^']|'')*'/g, '').replace(/^\s*--.*$/gm, ''), /\b(?:insert|update|delete|alter|create|drop|grant|revoke|truncate|call|do)\b/i);
});

dbTest('the app works on it, and without pgcrypto at all: sign-up, preferences, an invitation, a home and Compare', async () => {
  // RESTRICT (the default): Postgres refuses this if anything it tracks used pgcrypto.
  preview.exec('drop extension pgcrypto;');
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
