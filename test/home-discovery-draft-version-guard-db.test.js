// An older app version never overwrites, confirms or deletes a newer draft
// (supabase/migrations/2026-12-27-home-discovery-draft-version-guard.sql and
// src/lib/supabase/homeDiscoveryDrafts.js; docs/home-discovery-vnext/draft-version-guard.md).
// The database tests skip unless FLH_TEST_PGHOST is set (docs/database-tests.md).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON, POST_SNAPSHOT_MIGRATIONS } from './support/supabaseDb.mjs';
import { createHomeDiscoveryDraft, HOME_DISCOVERY_DRAFT_VERSION, isNewerHomeDiscoveryDraft, markProfileEditDraft, normalizeHomeDiscoveryDraft, selectPreset, setImportantDestinations } from '../src/lib/homeDiscoveryDraft.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';
import * as Confirmation from '../src/lib/homeDiscoveryConfirmation.js';
import { discoveryDraftKind, PROFILE_SAVE_OUTCOMES, runProfileSave } from '../src/lib/homeProfile.js';

register('./support/aliasHooks.mjs', import.meta.url);
const D = await import('../src/lib/supabase/homeDiscoveryDrafts.js');
const { loadHomeProfileState } = await import('../src/lib/supabase/homeProfile.js');
const { acceptInvitation, createInvitation } = await import('../src/lib/supabase/collaboration.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
const MIGRATION = 'supabase/migrations/2026-12-27-home-discovery-draft-version-guard.sql';
const CHECK = readFileSync(new URL('../supabase/home-discovery-draft-version-guard-check.sql', import.meta.url), 'utf8').replace(/;\s*$/, '');
const VNEXT = { version: 4, path: 'full', lifestyle: ['gardening'], board: { 'exterior:Garden Space': 'must' } };

test('only a higher version is newer; a newer draft is never turned into a partial one', async () => {
  for (const raw of [null, {}, { version: 1 }, { version: HOME_DISCOVERY_DRAFT_VERSION }, { version: '4' }, { version: null }]) assert.equal(isNewerHomeDiscoveryDraft(raw), false);
  for (const version of [HOME_DISCOVERY_DRAFT_VERSION + 1, 4, 2.5]) assert.equal(isNewerHomeDiscoveryDraft({ version }), true);
  await assert.rejects(() => D.saveHomeDiscoveryDraft({ rpc: () => assert.fail('nothing is sent') }, 's', VNEXT, 1), { code: D.NEWER_DRAFT });
  assert.equal(Confirmation.NEWER_DRAFT, D.NEWER_DRAFT);
});

test('confirming: a newer draft is its own outcome, not a connection problem', async () => {
  const newer = () => Promise.reject(new D.HomeDiscoveryNewerDraftError());
  const run = (services) => Confirmation.runDiscoveryConfirmation({ services, flush: async () => true, attempt: {} });
  assert.deepEqual(await run({ review: newer }), { outcome: 'newer_version' });
  assert.deepEqual(await run({ review: async () => ({ reviewedRevision: 1, conflicts: [] }), confirm: newer }), { outcome: 'newer_version' });
});

let db;
before(() => { if (DB_TESTS_ENABLED) db = createTestDatabase(); });
let checked;
const checkDb = () => { checked ??= createTestDatabase(); return checked; }; // only today's drafts, and what a test adds
after(() => { db?.drop(); checked?.drop(); });

let seq = 0;
function buyer(target = db) {
  seq += 1;
  const user = target.createUser({ email: `guard.${seq}@example.com`, firstName: 'Buyer' });
  return { user, search: target.admin(`select id from public.searches where user_id = '${user}'`)[0].id, client: target.clientFor(user) };
}
const put = (target, p, draft, status = 'in_progress') => target.exec(`insert into public.home_discovery_drafts (search_id, user_id, draft, revision, status, confirmed_at, confirmation_id, confirmed_revision)
  values ('${p.search}', '${p.user}', '${JSON.stringify(draft)}', 5, '${status}', ${status === 'confirmed' ? `now(), '${randomUUID()}', 4` : 'null, null, null'})`);
const row = (target, p) => target.admin(`select * from public.home_discovery_drafts where user_id = '${p.user}'`)[0] ?? null;
const everything = (target, p) => [row(target, p), target.admin(`select * from public.search_member_priorities where user_id = '${p.user}'`), target.admin(`select * from public.home_discovery_private_context where user_id = '${p.user}'`)];
// Exactly what the app that is live today sends for a draft it read: every
// field it does not know dropped, and its own version stamped on.
const rawSave = (p, draft, revision = 5) => p.client.rpc('save_home_discovery_draft', { p_search_id: p.search, p_expected_revision: revision, p_draft: draft });
const rawConfirm = (p, revision = 5) => p.client.rpc('confirm_home_discovery_draft', { p_search_id: p.search, p_draft_revision: revision, p_confirmation_id: randomUUID(), p_expected_priorities: null, p_priorities: { searchType: 'purchase' }, p_private_context: { importantDestinations: [{ name: 'Work' }] } });
const refused = ({ error }) => assert.deepEqual([error?.code, error?.message.includes(D.NEWER_DRAFT)], ['PT409', true]);

dbTest('the problem: without the guard, today’s app erases a VNext draft', async () => {
  const old = createTestDatabase({ steps: POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== MIGRATION) });
  try {
    const p = buyer(old);
    put(old, p, VNEXT);
    assert.equal((await rawSave(p, normalizeHomeDiscoveryDraft(VNEXT))).error, null);
    assert.equal(row(old, p).draft.lifestyle, undefined, 'answers gone');
    // The check before and after, a re-run, and nothing else changed.
    const snapshot = () => old.admin(`select (select json_agg(json_build_array(p.proname, md5(p.prosrc), p.proacl::text) order by p.oid) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname <> 'guard_home_discovery_draft_version') as functions,
      (select json_agg(d order by d.id) from public.home_discovery_drafts d) as drafts, (select json_agg(json_build_array(tablename, policyname, cmd, qual) order by tablename, policyname) from pg_policies) as policies`);
    const before = snapshot();
    let rows = old.admin(CHECK);
    assert.deepEqual(rows.filter((r) => r.phase === 'preflight' && r.ok !== true), []);
    assert.deepEqual(rows.filter((r) => r.phase === 'verification' && r.ok !== false), []);
    for (const run of ['apply', 're-run']) {
      assert.equal(old.applyFile(MIGRATION).error, null, run);
      rows = old.admin(CHECK);
      assert.deepEqual(rows.filter((r) => r.phase !== 'info' && r.ok !== true), [], run);
      assert.deepEqual(snapshot(), before, run);
    }
  } finally {
    old.drop();
  }
});

dbTest('with it: every older save, confirmation and delete is refused by direct call, and nothing changes', async () => {
  const p = buyer();
  put(db, p, VNEXT);
  const before = everything(db, p);
  for (const draft of [normalizeHomeDiscoveryDraft(VNEXT), { ...VNEXT, version: 3 }, { ...VNEXT, version: 1 }, { ...VNEXT, version: '4' }, { ...VNEXT, version: null }, {}]) refused(await rawSave(p, draft));
  refused(await rawConfirm(p));
  refused(await p.client.from('home_discovery_drafts').delete().eq('search_id', p.search).select('revision'));
  assert.deepEqual(everything(db, p), before);
  // A stale revision is still the ordinary conflict.
  assert.match((await rawSave(p, {}, 4)).error.message, /home_discovery_draft_conflict/);
  // The writer that understands it can save, and start a higher version.
  assert.equal((await rawSave(p, { ...VNEXT, lifestyle: [] })).error, null);
  assert.equal((await rawSave(p, { ...VNEXT, version: 5 }, 6)).error, null);
  refused(await rawSave(p, VNEXT, 7));
});

dbTest('a function written for newer drafts declares its version; nothing else can', async () => {
  const p = buyer();
  put(db, p, VNEXT);
  const confirm = (setting) => db.runAs(p.user, `${setting} select coalesce(json_agg(t), '[]'::json) from public.confirm_home_discovery_draft('${p.search}', 5, '${randomUUID()}', null, '{"searchType":"purchase"}', null) t`, { rollback: true });
  for (const value of ['', '3', '-4', '4; drop', 'x', '99999']) refused(confirm(`set local flh.discovery_writer_version = '${value}';`));
  assert.equal(confirm("set local flh.discovery_writer_version = '4';").error, null);
  refused(await rawConfirm(p));
  // The declaration cannot be made through a function the API exposes.
  assert.notEqual((await p.client.rpc('set_config', { setting_name: 'flh.discovery_writer_version', new_value: '4', is_local: false })).error, null);
});

dbTest('this app version, with or without the database guard, opens, changes, confirms and discards nothing of a newer draft', async () => {
  const old = createTestDatabase({ steps: POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== MIGRATION) });
  try {
    for (const target of [db, old]) {
      const p = buyer(target);
      put(target, p, VNEXT);
      const before = everything(target, p);
      const args = [p.client, p.search, p.user];
      const loaded = await D.loadHomeDiscoveryDraft(...args);
      assert.deepEqual([loaded.newerVersion, loaded.draft, loaded.status], [true, null, 'in_progress']);
      for (const attempt of [
        () => D.openHomeDiscoveryDraft(...args), () => D.reviewHomeDiscoveryConfirmation(...args),
        () => D.updateHomeDiscoveryDraft(...args, () => assert.fail('never applied')),
        () => D.resolveHomeDiscoveryConflict(...args, 'budget', 'keep_current'),
        () => D.confirmHomeDiscoveryDraft(...args, { reviewedRevision: 5, confirmationId: randomUUID() }),
      ]) await assert.rejects(attempt, { code: D.NEWER_DRAFT });
      assert.deepEqual(everything(target, p), before);
    }
  } finally {
    old.drop();
  }
});

dbTest('Home Profile: a newer draft is an unfinished Discovery; a places edit waits and writes nothing', async () => {
  for (const draft of [VNEXT, { ...VNEXT, profileEdit: { id: 'x' } }]) {
    const p = buyer();
    put(db, p, draft);
    const before = everything(db, p);
    const load = async () => {
      const current = await D.loadHomeDiscoveryDraft(p.client, p.search, p.user);
      return { confirmed: null, updatedAt: null, privateContext: { importantDestinations: [] }, discovery: { status: current.status, revision: current.revision, draft: current.draft } };
    };
    assert.equal(discoveryDraftKind((await load()).discovery), 'discovery');
    const editDraft = setImportantDestinations(createHomeDiscoveryDraft(null), [{ label: 'Work', address: '1 Main St' }]);
    const services = { load, saveDraft: () => assert.fail('not saved'), confirm: () => assert.fail('not confirmed') };
    assert.equal((await runProfileSave({ services, editDraft, attempt: {} })).outcome, PROFILE_SAVE_OUTCOMES.DISCOVERY_IN_PROGRESS);
    assert.equal(await D.discardProfileEditDraft(p.client, p.search, p.user, 5), false);
    assert.deepEqual(everything(db, p), before);
  }
});

dbTest('today’s drafts work exactly as before: save, version 1 upgrade, confirm, new round, profile edit, delete', async () => {
  const p = buyer();
  const args = [p.client, p.search, p.user];
  put(db, p, { version: 1, progress: { step: 3, visited: [1, 2, 3] } });
  const opened = await D.openHomeDiscoveryDraft(...args);
  assert.equal(opened.draft.version, 2);
  const changed = await D.updateHomeDiscoveryDraft(...args, (draft) => selectPreset(draft, 'kitchen.walk-in-pantry'));
  assert.equal((await D.confirmHomeDiscoveryDraft(...args, { reviewedRevision: changed.revision, confirmationId: randomUUID() })).outcome, 'confirmed');
  const again = await D.openHomeDiscoveryDraft(...args);
  await D.discardHomeDiscoveryDraft(...args);
  assert.equal(row(db, p), null);
  assert.ok(again.revision > changed.revision);
  const edit = await D.saveHomeDiscoveryDraft(p.client, p.search, markProfileEditDraft(createHomeDiscoveryDraft(null), 'edit'), 0);
  assert.equal(await D.discardProfileEditDraft(...args, edit.revision), true);
  // Drafts with no version, as an old tab might hold.
  assert.equal((await rawSave(p, {}, 0)).error, null);
  assert.equal((await rawSave(p, {}, 1)).error, null);
  assert.equal((await rawSave(p, { version: 2 }, 2)).error, null);
  for (const [draft, revision] of [[{ version: 1 }, 3], [{ version: 2 }, 4], [{}, 5]]) assert.equal((await rawSave(p, draft, revision)).error, null, 'nothing is refused on versions 1 and 2');
});

// The 36 featured VNext criteria and the two None choices, as stored.
const VNEXT_KEYS = [
  'features:Single-Floor Living', 'features:ADA Accessibility', 'features:Home office', 'features:Flexible Bonus Room', 'features:Formal Entryway or Foyer',
  'features:Laundry Room', 'features:Primary ensuite', 'features:Walk-in Closets', 'features:Separate Shower / Tub', 'features:Guest Bedroom with Private Bathroom',
  'features:First-Floor Bedroom', 'features:Jack-and-Jill Bathroom', 'features:Kitchen Island', 'features:Walk-in Pantry', 'features:Formal Dining Room',
  'features:Eat-in Kitchen', 'features:Kitchen Overlooking the Backyard', 'features:Ample Kitchen Cabinetry', 'features:Sunroom', 'exterior:Fenced yard',
  'exterior:Garden Space', 'exterior:Patio / deck', 'exterior:Covered Front Porch', 'exterior:Pool', 'features:Fireplace', 'features:High Ceilings',
  'features:Large Windows', 'features:Central air', 'features:Energy-Efficient Home', 'features:Crown Molding & Detailed Trim', 'location:Walkable Neighborhood',
  'location:Low-Traffic Street', 'location:Generous Distance Between Homes', 'location:No HOA', 'location:Cul-de-Sac', 'location:Near waterfront', 'exterior:No Garage',
  'features:No Basement',
];
const levelOfKey = (doc, key) => doc[key.slice(0, key.indexOf(':'))]?.tiers?.[key.slice(key.indexOf(':') + 1)] ?? null;

dbTest('a confirmed newer draft is finished: going back to the older Discovery or Home Profile and editing places keeps everything it confirmed', async () => {
  // The private columns PR 236 adds, so this package proves on its own that the
  // older functions leave them alone.
  db.exec(`alter table public.home_discovery_private_context add column if not exists lifestyle_answers jsonb, add column if not exists discovery_path text,
    add column if not exists home_personality jsonb, add column if not exists personality_calculated_at timestamptz`);
  const confirmed = VNEXT_KEYS.reduce((doc, key, i) => addCriterion(doc, { categoryKey: key.slice(0, key.indexOf(':')), label: key.slice(key.indexOf(':') + 1), kind: 'check' }, ['must', 'important', 'nice'][i % 3]),
    { ...normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' }), budget: { value: '650000', tier: 'must' } });
  const places = [{ label: 'Work', address: '1 Main St', maxDriveMinutes: 30 }];
  for (const route of ['Discovery', 'Home Profile']) {
    const p = buyer();
    const args = [p.client, p.search, p.user];
    put(db, p, VNEXT, 'confirmed');
    db.exec(`insert into public.search_member_priorities (search_id, user_id, priorities) values ('${p.search}', '${p.user}', $j$${JSON.stringify(confirmed)}$j$);
      insert into public.home_discovery_private_context (search_id, user_id, important_destinations, lifestyle_answers, discovery_path, home_personality, personality_calculated_at)
      values ('${p.search}', '${p.user}', '[]', '["gardening"]', 'full', '{"key":"garden-keeper"}', now())`);
    const stored = () => db.admin(`select o.priorities, c.lifestyle_answers, c.discovery_path, c.home_personality, c.personality_calculated_at from public.search_member_priorities o
      join public.home_discovery_private_context c using (search_id, user_id) where o.user_id = '${p.user}'`)[0];
    const before = stored();
    assert.ok(VNEXT_KEYS.every((key, i) => levelOfKey(before.priorities, key) === ['must', 'important', 'nice'][i % 3]));
    if (route === 'Discovery') {
      await D.openHomeDiscoveryDraft(...args);
      const { revision } = await D.updateHomeDiscoveryDraft(...args, (draft) => setImportantDestinations(draft, places));
      await D.confirmHomeDiscoveryDraft(...args, { reviewedRevision: revision, confirmationId: randomUUID() });
    } else {
      const services = {
        load: () => loadHomeProfileState(...args), saveDraft: (draft, expected) => D.saveHomeDiscoveryDraft(p.client, p.search, draft, expected),
        confirm: (input) => D.confirmHomeDiscoveryDraft(...args, input), confirmationStatus: (id) => D.homeDiscoveryConfirmationStatus(...args, id),
      };
      const editDraft = setImportantDestinations(createHomeDiscoveryDraft((await services.load()).confirmed), places);
      assert.equal((await runProfileSave({ services, editDraft, attempt: {} })).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
    }
    assert.deepEqual(stored(), before, `${route}: preferences, levels, answers and Home Personality`);
    assert.deepEqual((await D.loadPrivateDiscoveryContext(...args)).importantDestinations, places, `${route}: only the places changed`);
    assert.deepEqual([row(db, p).status, row(db, p).draft.version], ['confirmed', 2]);
  }
});

dbTest('two people on one search are guarded separately; deleting an account or a search still removes its drafts', async () => {
  const p = buyer();
  const other = db.createUser({ email: `guard.co.${seq}@example.com`, firstName: 'Co' });
  const invitation = await createInvitation(p.client, p.search, p.user, `guard.co.${seq}@example.com`, 'co_buyer');
  assert.equal((await acceptInvitation(db.clientFor(other), invitation.token)).success, true);
  put(db, p, VNEXT);
  const co = { user: other, search: p.search, client: db.clientFor(other) };
  put(db, co, normalizeHomeDiscoveryDraft(null));
  assert.equal((await rawSave(co, normalizeHomeDiscoveryDraft(null))).error, null);
  refused(await rawSave(p, normalizeHomeDiscoveryDraft(null)));
  db.exec(`delete from auth.users where id = '${other}'`);
  assert.equal(row(db, co), null);
  // As a signed-in person deleting their own search (the cascade, not a direct delete).
  db.exec(`grant delete on public.searches to authenticated; create policy test_delete on public.searches for delete using (auth.uid() = user_id)`);
  assert.equal((await p.client.from('searches').delete().eq('id', p.search).select('id')).data.length, 1);
  assert.equal(row(db, p), null);
});

dbTest('the operator check fails when the guard is missing, off, altered or callable', () => {
  const db = checkDb();
  const failing = (change) => db.adminAfter(change, CHECK).filter((r) => r.ok === false).length;
  const T = 'public.home_discovery_drafts', G = 'home_discovery_drafts_version_guard', F = 'public.guard_home_discovery_draft_version()';
  assert.equal(failing(''), 0);
  for (const change of [
    `drop trigger ${G} on ${T};`, `alter table ${T} disable trigger ${G};`,
    `drop trigger ${G} on ${T}; create trigger ${G} before update on ${T} for each row execute function ${F};`,
    `drop trigger ${G} on ${T}; create trigger ${G} before update or delete on ${T} for each row when (old.revision > 3) execute function ${F};`,
    `drop trigger ${G} on ${T}; create trigger ${G} before update of status or delete on ${T} for each row execute function ${F};`,
    `create or replace function ${F} returns trigger language plpgsql set search_path = '' as 'begin return new; end';`,
    `alter function ${F} security definer;`, `alter function ${F} reset search_path;`, `alter function ${F} owner to service_role;`,
    `grant execute on function ${F} to authenticated;`, `grant execute on function ${F} to public;`, `grant update on ${T} to authenticated;`,
  ]) assert.ok(failing(change) > 0, change);
});

// What PR 233's Preview wrote to Production: its version 3 draft, confirmed, and
// the preferences that confirmation saved.
const PICKS = [['exterior', 'Garden Space', 'must'], ['features', 'Fireplace', 'important'], ['location', 'No HOA', 'nice']];
const V3_PREFERENCES = PICKS.reduce((doc, [categoryKey, label, tier]) => addCriterion(doc, { categoryKey, label, kind: 'check' }, tier), normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' }));
const V3 = {
  ...createHomeDiscoveryDraft(null), version: 3, progress: { step: 3, visited: [1, 2, 3], part: 'review' },
  collection: Object.fromEntries(PICKS.map(([categoryKey, label, bucket], i) => [`${categoryKey}:${label}`, { key: `${categoryKey}:${label}`, categoryKey, label, kind: 'check', source: 'catalog', presetIds: [], origin: 'new', baseTier: null, bucket, seq: i + 1 }])),
};
const json = (value) => `$j$${JSON.stringify(value)}$j$::jsonb`;
// SQL that adds one more buyer's stored draft (and saved preferences).
function stored(target, { draft = V3, status = 'confirmed', at = '2026-12-24 12:00+00', preferences = V3_PREFERENCES } = {}) {
  const p = buyer(target);
  return { ...p, sql: `insert into public.home_discovery_drafts (search_id, user_id, draft, revision, status, confirmed_at, confirmation_id, confirmed_revision)
    values ('${p.search}', '${p.user}', ${json(draft)}, 5, '${status}', ${status === 'confirmed' ? `'${at}', gen_random_uuid(), 4` : 'null, null, null'});
    ${preferences ? `insert into public.search_member_priorities (search_id, user_id, priorities) values ('${p.search}', '${p.user}', ${json(preferences)});` : ''}` };
}

dbTest('the preflight accepts none or one confirmed, compatible version 3 draft, and nothing else above version 2', () => {
  const target = checkDb();
  const failing = (...drafts) => target.adminAfter(drafts.map((options) => stored(target, options).sql).join('\n'), CHECK).filter((r) => r.ok === false).map((r) => r.check_name);
  const [MALFORMED, UNFINISHED, HIGHER, MANY, INCOMPATIBLE] = ['every draft has a whole version number', 'no unfinished draft is above version 2', 'no draft is above version 3', 'none or one confirmed version 3 draft', "a confirmed version 3 draft is PR 233's, and its preferences are all saved"];
  const without = (key) => Object.fromEntries(Object.entries(V3).filter(([name]) => name !== key));
  assert.deepEqual(failing(), [], 'none');
  assert.deepEqual(failing({}), [], 'one');
  assert.deepEqual(failing({ draft: { ...V3, profileEdit: { id: 'x' } } }), [], 'one from a places edit there');
  assert.deepEqual(failing({}, { draft: { version: 1 }, status: 'in_progress' }, { draft: { version: 2 }, status: 'in_progress' }, { draft: { version: 2 } }), [], 'beside today’s drafts');
  assert.deepEqual(failing({}, {}), [MANY]);
  assert.deepEqual(failing({ status: 'in_progress' }), [UNFINISHED]);
  assert.deepEqual(failing({}, { status: 'in_progress' }), [UNFINISHED], 'the reviewed one hides nothing');
  assert.deepEqual(failing({ draft: VNEXT, status: 'in_progress' }).sort(), [HIGHER, UNFINISHED].sort());
  for (const version of [4, 5, 99]) assert.deepEqual(failing({ draft: { ...V3, version } }), [HIGHER], `confirmed ${version}`);
  for (const version of ['3', '4', null, true, [3], {}, 0, -1, 1.5]) assert.deepEqual(failing({ draft: { ...V3, version } }), [MALFORMED], JSON.stringify(version));
  assert.deepEqual(failing({ draft: without('version') }), [MALFORMED]);
  assert.deepEqual(failing({ draft: { ...V3, version: 3.5 } }).sort(), [HIGHER, MALFORMED].sort());
  assert.deepEqual(failing({ draft: { ...V3, version: 2.5 }, status: 'in_progress' }).sort(), [MALFORMED, UNFINISHED].sort());
  for (const [why, options] of Object.entries({
    'a field PR 233 never wrote': { draft: { ...V3, somethingElse: 1 } }, 'VNext answers': { draft: { ...V3, lifestyle: ['gardening'] } }, 'a VNext path': { draft: { ...V3, path: 'full' } },
    'another specification': { draft: { ...V3, specVersion: '10.0' } }, 'no specification': { draft: without('specVersion') }, 'a rental': { draft: { ...V3, experience: 'rent' } },
    'a step PR 233 does not have': { draft: { ...V3, progress: { step: 6 } } }, 'no progress': { draft: without('progress') },
    'no collection': { draft: without('collection') }, 'a malformed collection': { draft: { ...V3, collection: ['x'] } }, 'a malformed pick': { draft: { ...V3, collection: { x: 'y' } } },
    'confirmed before that Preview could write': { at: '2026-12-24 02:12:59+00' }, 'no saved preferences': { preferences: null },
    'rental preferences': { preferences: { ...V3_PREFERENCES, searchType: 'rent', onboardingSearchType: 'rent' } },
    'a pick missing from the saved preferences': { draft: { ...V3, collection: { ...V3.collection, x: { categoryKey: 'features', label: 'Mudroom' } } } },
    'a pick no longer wanted': { preferences: { ...V3_PREFERENCES, features: { ...V3_PREFERENCES.features, tiers: { ...V3_PREFERENCES.features.tiers, Fireplace: 'dontcare' } } } },
  })) assert.deepEqual(failing(options), [INCOMPATIBLE], why);
  const text = JSON.stringify(target.adminAfter(stored(target).sql, CHECK));
  for (const personal of ['Garden', 'Fireplace', 'HOA', '@example.com', 'Buyer']) assert.ok(!text.includes(personal), personal);
});

dbTest('the check runs read-only, and says so when a table is missing', () => {
  const target = checkDb();
  target.exec(`begin transaction read only; ${CHECK}; commit;`);
  for (const table of ['home_discovery_drafts', 'search_member_priorities']) {
    const rows = target.adminAfter(`drop table public.${table} cascade;`, CHECK);
    assert.equal(rows.filter((r) => r.ok === false && r.detail === 'could not read').length, 5, table);
  }
});

dbTest('the confirmed version 3 draft: the migration leaves it as it is, older screens still work over it, and version 4 can follow', async () => {
  const old = createTestDatabase({ steps: POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== MIGRATION) });
  try {
    const people = ['kept', 'Discovery', 'Home Profile', 'version 4'].map(() => stored(old));
    people.forEach((p) => old.exec(p.sql));
    const before = people.map((p) => everything(old, p));
    for (const run of ['apply', 're-run']) {
      old.exec(readFileSync(new URL(`../${MIGRATION}`, import.meta.url), 'utf8'));
      assert.deepEqual(people.map((p) => everything(old, p)), before, run);
    }
    const [kept, discovery, profile, vnext] = people;
    const places = [{ label: 'Work', address: '1 Main St', maxDriveMinutes: 30 }];
    const preferences = (p) => old.admin(`select priorities from public.search_member_priorities where user_id = '${p.user}'`)[0].priorities;
    const args = (p) => [p.client, p.search, p.user];

    await D.openHomeDiscoveryDraft(...args(discovery));
    const { revision } = await D.updateHomeDiscoveryDraft(...args(discovery), (draft) => setImportantDestinations(draft, places));
    await D.confirmHomeDiscoveryDraft(...args(discovery), { reviewedRevision: revision, confirmationId: randomUUID() });
    const services = {
      load: () => loadHomeProfileState(...args(profile)), saveDraft: (draft, expected) => D.saveHomeDiscoveryDraft(profile.client, profile.search, draft, expected),
      confirm: (input) => D.confirmHomeDiscoveryDraft(...args(profile), input), confirmationStatus: (id) => D.homeDiscoveryConfirmationStatus(...args(profile), id),
    };
    const editDraft = setImportantDestinations(createHomeDiscoveryDraft((await services.load()).confirmed), places);
    assert.equal((await runProfileSave({ services, editDraft, attempt: {} })).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
    for (const p of [discovery, profile]) {
      assert.deepEqual(preferences(p), before[people.indexOf(p)][1][0].priorities);
      assert.deepEqual((await D.loadPrivateDiscoveryContext(...args(p))).importantDestinations, places);
    }

    assert.equal((await rawSave(vnext, VNEXT)).error, null, 'version 4 starts a new round');
    refused(await rawSave(vnext, V3, 6));
    refused(await rawSave(vnext, normalizeHomeDiscoveryDraft(VNEXT), 6));
    assert.deepEqual(row(old, vnext).draft, VNEXT);
    assert.deepEqual(preferences(vnext), before[3][1][0].priorities);
    assert.deepEqual(everything(old, kept), before[0], 'someone else’s activity never touches it');
  } finally {
    old.drop();
  }
});
