// Private Your Life answers, path and Home Personality against a real Postgres
// (supabase/migrations/2026-12-26-home-discovery-vision.sql): own row only,
// validated, never overwritten silently, saved with a confirmation or not at
// all, and invisible to everyone else and to Match. Also every one of the 36
// featured criteria in both Match scorers.
// Skips unless FLH_TEST_PGHOST is set (docs/database-tests.md).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON, POST_SNAPSHOT_MIGRATIONS } from './support/supabaseDb.mjs';
import { VNEXT_FEATURES, VNEXT_LIFESTYLE, VNEXT_PATH_KEYS } from '../src/lib/homeDiscoveryVNextCatalog.js';
import { HOME_VISION_CONFLICT, loadHomeVision, saveHomeVision } from '../src/lib/supabase/homeVision.js';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';

register('./support/aliasHooks.mjs', import.meta.url);
const { acceptInvitation, createInvitation, getHomesForUser, leaveSearch, resolveCoBuyerComparePerspectives, savePriorities, saveHomePersonalAndShared, saveHomePersonalState } = await import('../src/lib/supabase/collaboration.js');
const { confirmHomeDiscoveryDraft, openHomeDiscoveryDraft } = await import('../src/lib/supabase/homeDiscoveryDrafts.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
const MIGRATION = 'supabase/migrations/2026-12-26-home-discovery-vision.sql';
const SQL = readFileSync(new URL(`../${MIGRATION}`, import.meta.url), 'utf8');
const CHECK = readFileSync(new URL('../supabase/home-discovery-vision-check.sql', import.meta.url), 'utf8').replace(/;\s*$/, '');
const RESULT = { key: 'garden-keeper', themes: ['outdoors', 'retreat'], mentions: ['gardening', 'garden-space'], ruleVersion: 1 };

let db;
before(() => { if (DB_TESTS_ENABLED) db = createTestDatabase(); });
after(() => db?.drop());

let seq = 0;
async function household(target = db) {
  seq += 1;
  const user = (name) => target.createUser({ email: `${name}.${seq}@vision.example.com`, firstName: name });
  const p = { owner: user('owner'), coBuyer: user('cobuyer'), realtor: user('realtor'), outsider: user('outsider') };
  p.search = target.admin(`select id from public.searches where user_id = '${p.owner}'`)[0].id;
  for (const [id, name, role] of [[p.coBuyer, 'cobuyer', 'co_buyer'], [p.realtor, 'realtor', 'realtor']]) {
    const invitation = await createInvitation(target.clientFor(p.owner), p.search, p.owner, `${name}.${seq}@vision.example.com`, role);
    assert.equal((await acceptInvitation(target.clientFor(id), invitation.token)).success, true);
  }
  return p;
}
const load = (p, id) => loadHomeVision(db.clientFor(id), p.search, id);
const save = (p, id, changes, revision) => saveHomeVision(db.clientFor(id), p.search, changes, revision);
const code = async (promise) => promise.then(() => 'saved', (error) => error.code);
const rows = (search) => db.admin(`select * from public.home_discovery_private_context where search_id = '${search}' order by user_id`);

test('the database accepts exactly the catalog’s lifestyle ids and paths', () => {
  const list = SQL.match(/<> all \(array\[([\s\S]*?)\]\)/)[1];
  assert.deepEqual([...list.matchAll(/'([^']+)'/g)].map((m) => m[1]), VNEXT_LIFESTYLE.map((entry) => entry.id));
  assert.deepEqual([...SQL.match(/v_path not in \(([^)]*)\)/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]), [...VNEXT_PATH_KEYS]);
});

dbTest('answers save and load for their owner; absent keys are left alone, null clears, [] is not null', async () => {
  const p = await household();
  assert.deepEqual(await load(p, p.owner), { available: true, lifestyle: null, path: null, personality: null, revision: 0 });
  assert.equal(await save(p, p.owner, { lifestyle: ['gardening', 'life-with-pets'], path: 'full' }, 0), 1);
  assert.equal(await save(p, p.owner, { personality: RESULT }, 1), 2);
  const saved = await load(p, p.owner);
  assert.deepEqual([saved.lifestyle, saved.path, saved.revision], [['gardening', 'life-with-pets'], 'full', 2]);
  assert.ok(saved.personality.calculatedAt);
  // Changing answers never changes the saved result.
  await save(p, p.owner, { lifestyle: [] }, 2);
  const after = await load(p, p.owner);
  assert.deepEqual([after.lifestyle, after.path, after.personality], [[], 'full', saved.personality]);
  await save(p, p.owner, { lifestyle: null, personality: null }, 3);
  assert.deepEqual(await load(p, p.owner), { available: true, lifestyle: null, path: 'full', personality: null, revision: 4 });
  // All 20 at once.
  await save(p, p.owner, { lifestyle: VNEXT_LIFESTYLE.map((entry) => entry.id) }, 4);
  assert.equal((await load(p, p.owner)).lifestyle.length, 20);
});

dbTest('a second device never overwrites silently', async () => {
  const p = await household();
  await save(p, p.owner, { lifestyle: ['gardening'] }, 0);
  for (const stale of [0, 5, null]) assert.equal(await code(save(p, p.owner, { lifestyle: [] }, stale)), HOME_VISION_CONFLICT);
  assert.deepEqual((await load(p, p.owner)).lifestyle, ['gardening']);
  assert.equal(await code(save(p, p.coBuyer, { lifestyle: [] }, 1)), HOME_VISION_CONFLICT, 'nothing saved yet is revision 0');
  assert.deepEqual(rows(p.search).map((row) => row.user_id), [p.owner]);
});

dbTest('anything unknown is refused and nothing is written', async () => {
  const p = await household();
  for (const changes of [null, [], {}, { lifestyle: ['skiing'] }, { lifestyle: 'gardening' }, { lifestyle: ['gardening', 'gardening'] }, { lifestyle: [1] }, { lifestyle: {} },
    { path: 'later' }, { path: ['full'] }, { path: {} }, { destinations: [] }, { lifestyle: [], extra: 1 }, { personality: 'x' }, { personality: {} }, { personality: [] }, { personality: { ...RESULT, key: 'Has spaces' } },
    { personality: { ...RESULT, note: '1 Main St' } }, { personality: { ...RESULT, ruleVersion: '1' } }, { personality: { ...RESULT, ruleVersion: 1.5 } }, { personality: { ...RESULT, ruleVersion: 0 } }, { personality: { ...RESULT, themes: ['a1', 'b1', 'c1', 'd1', 'e1'] } },
    { personality: { ...RESULT, mentions: ['1 Main St'] } }, { personality: { ...RESULT, mentions: {} } }]) {
    assert.equal(await code(save(p, p.owner, changes, 0)), '22023', JSON.stringify(changes));
  }
  assert.deepEqual(rows(p.search), []);
});

dbTest('Explore First is for an invited co-buyer, never the search’s owner', async () => {
  const p = await household();
  assert.equal(await code(save(p, p.owner, { path: 'explore_first' }, 0)), '22023');
  assert.equal(await save(p, p.coBuyer, { path: 'explore_first' }, 0), 1);
  assert.equal(await save(p, p.coBuyer, { path: 'quick' }, 1), 2, 'and can start Discovery later');
});

dbTest('private: nobody else can read, write or delete it, by table or by function, and leaving ends access', async () => {
  const p = await household();
  await save(p, p.coBuyer, { lifestyle: ['aging-in-place'], personality: RESULT, path: 'full' }, 0);
  const before = rows(p.search);
  for (const id of [p.owner, p.realtor, p.outsider]) {
    const table = db.clientFor(id).from('home_discovery_private_context');
    assert.deepEqual((await table.select('*').eq('search_id', p.search)).data, []);
    assert.deepEqual((await db.clientFor(id).from('home_discovery_private_context').delete().eq('search_id', p.search)).data, []);
  }
  for (const id of [p.realtor, p.outsider]) assert.equal(await code(save(p, id, { lifestyle: [] }, 0)), '42501');
  for (const id of [p.coBuyer, p.owner]) {
    const client = db.clientFor(id);
    assert.equal((await client.from('home_discovery_private_context').update({ lifestyle_answers: [] }).eq('search_id', p.search)).error?.code, '42501', 'only through the functions');
    assert.equal((await client.rpc('apply_home_vision', { p_search_id: p.search, p_user_id: p.coBuyer, p_expected_revision: 1, p_changes: { lifestyle: [] } })).error?.code, '42501', 'internal');
  }
  assert.throws(() => db.exec(`begin; set local role anon; select public.save_home_vision('${p.search}', 0, '{"path":"full"}'); rollback;`), /permission denied/);
  assert.deepEqual(rows(p.search), before);
  await leaveSearch(db.clientFor(p.coBuyer), p.coBuyer, p.search);
  assert.equal((await load(p, p.coBuyer)).lifestyle, null);
  assert.equal(await code(save(p, p.coBuyer, { lifestyle: [] }, 1)), '42501');
});

const confirmArgs = (p, opened, extra) => ({
  p_search_id: p.search, p_draft_revision: opened.revision, p_confirmation_id: randomUUID(), p_expected_priorities: opened.confirmed, p_priorities: { searchType: 'purchase', bedsMin: { value: '3', tier: 'must' } },
  p_private_context: { importantDestinations: [{ name: 'Work', address: '1 Main St' }] }, p_vision_revision: 0, p_vision: { lifestyle: ['gardening'], path: 'full', personality: RESULT }, ...extra,
});
dbTest('one confirmation saves priorities, places, answers and result together, or nothing', async () => {
  const p = await household();
  const client = db.clientFor(p.owner);
  const opened = await openHomeDiscoveryDraft(client, p.search, p.owner);
  const state = () => db.admin(`select (select priorities from public.search_member_priorities where search_id = '${p.search}' and user_id = '${p.owner}') as priorities,
    (select status from public.home_discovery_drafts where search_id = '${p.search}' and user_id = '${p.owner}') as status`)[0];
  const before = state();
  // A bad answer, and a stale one, each undo the whole confirmation.
  for (const [bad, expected] of [[{ p_vision: { lifestyle: ['skiing'] } }, '22023'], [{ p_vision_revision: 7 }, 'PT409'], [{ p_vision: { path: 'explore_first' } }, '22023']]) {
    assert.equal((await client.rpc('confirm_home_discovery_vnext', confirmArgs(p, opened, bad))).error?.code, expected);
    assert.deepEqual([state(), rows(p.search)], [before, []]);
  }
  const args = confirmArgs(p, opened);
  assert.equal((await client.rpc('confirm_home_discovery_vnext', args)).data[0].outcome, 'confirmed');
  assert.deepEqual([state().priorities, state().status], [args.p_priorities, 'confirmed']);
  const vision = await load(p, p.owner);
  assert.deepEqual([vision.lifestyle, vision.path, vision.personality.key, vision.revision], [['gardening'], 'full', 'garden-keeper', 1]);
  assert.equal(rows(p.search)[0].important_destinations[0].name, 'Work');
  assert.doesNotMatch(JSON.stringify(state().priorities), /gardening|garden-keeper/, 'never copied into priorities');
  // Repeating it writes nothing.
  assert.equal((await client.rpc('confirm_home_discovery_vnext', args)).data[0].outcome, 'already_confirmed');
  assert.equal((await load(p, p.owner)).revision, 1);
  for (const id of [p.coBuyer, p.realtor, p.outsider]) {
    assert.notEqual((await db.clientFor(id).rpc('confirm_home_discovery_vnext', args)).error, null);
  }
});

dbTest('the live V9 confirmation still works and leaves VNext answers alone; Match never sees them', async () => {
  const p = await household();
  await savePriorities(db.clientFor(p.owner), { id: p.search }, p.owner, addCriterion(normalizePriorities({ searchType: 'purchase' }), { categoryKey: 'exterior', label: 'Garden Space', kind: 'check' }, 'must'));
  const home = await saveHomePersonalAndShared(db.clientFor(p.owner), { address: '5 Vision Rd', status: 'Saved' }, p.owner, p.search);
  const compare = async () => (await resolveCoBuyerComparePerspectives(db.clientFor(p.coBuyer), { id: p.search }, [home.id])).get(home.id);
  const before = await compare();
  await save(p, p.owner, { lifestyle: ['gardening'], personality: RESULT, path: 'full' }, 0);
  assert.deepEqual(await compare(), before);
  const vision = await load(p, p.owner);
  const client = db.clientFor(p.owner);
  const opened = await openHomeDiscoveryDraft(client, p.search, p.owner);
  assert.equal((await confirmHomeDiscoveryDraft(client, p.search, p.owner, { reviewedRevision: opened.revision, confirmationId: randomUUID() })).outcome, 'confirmed');
  assert.deepEqual(await load(p, p.owner), vision);
});

dbTest('all 36 featured criteria: the app and the database scorer agree on Yes, No and Unknown', async () => {
  const p = await household();
  const priorities = VNEXT_FEATURES.reduce((doc, entry, i) => {
    const at = entry.key.indexOf(':');
    return addCriterion(doc, { categoryKey: entry.key.slice(0, at), label: entry.key.slice(at + 1), kind: 'check' }, ['must', 'important', 'nice'][i % 3]);
  }, normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' }));
  const client = db.clientFor(p.owner);
  await savePriorities(client, { id: p.search }, p.owner, priorities);
  const ids = [];
  // Home 0: nothing answered. Then each criterion alone: Yes, then No.
  for (const checks of [{}, ...VNEXT_FEATURES.flatMap((entry) => [{ [entry.key]: true }, { [entry.key]: 'no' }]), Object.fromEntries(VNEXT_FEATURES.map((entry, i) => [entry.key, i % 2 ? true : 'no']))]) {
    const { data } = await client.from('homes').insert({ user_id: p.owner, search_id: p.search, address: `${ids.length + 1} Parity Ln`, price: '1' }).select('id').single();
    ids.push(data.id);
    if (Object.keys(checks).length) await saveHomePersonalState(client, { id: data.id, checks }, p.owner, p.search);
  }
  const homes = await getHomesForUser(client, p.owner, p.search);
  const projected = await resolveCoBuyerComparePerspectives(db.clientFor(p.coBuyer), { id: p.search }, ids);
  ids.forEach((id, i) => {
    const own = computeMatch(homes.find((home) => home.id === id), priorities);
    const other = projected.get(id).match;
    assert.equal(own.selectedCount, 36);
    assert.equal(own.evaluatedCount, i === 0 ? 0 : i === ids.length - 1 ? 36 : 1);
    if (i > 0 && i < ids.length - 1) assert.equal(own.pct, i % 2 ? 100 : 0, VNEXT_FEATURES[Math.floor((i - 1) / 2)].label);
    assert.deepEqual([other?.pct ?? null, other?.selectedCount ?? 36, other?.evaluatedCount ?? 0], [own.pct, own.selectedCount, own.evaluatedCount], `home ${i}`);
  });
});

dbTest('the migration: the operator check before and after, a re-run, nothing existing changed, and an older database is recognised', async () => {
  const old = createTestDatabase({ steps: POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== MIGRATION) });
  try {
    const p = await household(old);
    old.exec(`insert into public.home_discovery_private_context (search_id, user_id, important_destinations) values ('${p.search}', '${p.owner}', '[{"name":"Work"}]')`);
    assert.equal((await loadHomeVision(old.clientFor(p.owner), p.search, p.owner)).available, false);
    const snapshot = () => old.admin(`select (select json_agg(json_build_object('id', id, 'd', important_destinations, 'u', updated_at)) from public.home_discovery_private_context) as rows,
      (select json_agg(json_build_array(p.proname, md5(p.prosrc), p.proacl::text) order by p.oid) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname not in ('apply_home_vision', 'save_home_vision', 'confirm_home_discovery_vnext')) as functions,
      (select json_agg(json_build_array(tablename, policyname, cmd, qual) order by tablename, policyname) from pg_policies) as policies`);
    const [before, check] = [snapshot(), old.admin(CHECK)];
    assert.deepEqual(check.filter((row) => row.phase === 'preflight' && row.ok !== true), []);
    assert.deepEqual(check.filter((row) => row.phase === 'verification' && row.ok !== false), [], 'not applied yet');
    assert.equal(check.find((row) => row.phase === 'info').detail, '1');
    for (const run of ['apply', 're-run']) {
      assert.equal(old.applyFile(MIGRATION).error, null, run);
      assert.deepEqual(old.admin(CHECK).filter((row) => row.phase !== 'info' && row.ok !== true), [], run);
      assert.deepEqual(snapshot(), before, run);
    }
    assert.equal(await saveHomeVision(old.clientFor(p.owner), p.search, { path: 'quick' }, 0), 1, 'a person who already had places');
    assert.equal(old.applyFile(MIGRATION).error, null);
    assert.equal((await loadHomeVision(old.clientFor(p.owner), p.search, p.owner)).path, 'quick', 'a re-run keeps answers');
  } finally {
    old.drop();
  }
});
