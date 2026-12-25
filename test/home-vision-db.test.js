// Private Your Life answers, path and Home Personality against a real Postgres
// (supabase/migrations/2026-12-26-home-discovery-vision.sql): own row only,
// validated, never overwritten silently, saved with a confirmation or not at
// all, and invisible to everyone else and to Match. Also every one of the 36
// featured criteria in both Match scorers.
// Skips unless FLH_TEST_PGHOST is set (docs/database-tests.md).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON, POST_SNAPSHOT_MIGRATIONS } from './support/supabaseDb.mjs';
import { VNEXT_FEATURES, VNEXT_LIFESTYLE, VNEXT_PATH_KEYS } from '../src/lib/homeDiscoveryVNextCatalog.js';
import { HOME_VISION_CONFLICT, HOME_VISION_HOME_TO_BUY_ONLY, loadHomeVision, saveHomeVision } from '../src/lib/supabase/homeVision.js';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion, searchExperienceKey } from '../src/lib/searchProfile.js';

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

const BUY = { searchType: 'purchase', onboardingSearchType: 'home_buy' };
const setPriorities = (target, search, user, priorities) => target.exec(`insert into public.search_member_priorities (search_id, user_id, priorities) values ('${search}', '${user}', '${JSON.stringify(priorities)}')
  on conflict (search_id, user_id) do update set priorities = excluded.priorities`);

let seq = 0;
// The organizer has confirmed a Home to Buy search unless told otherwise
// (null: nothing confirmed yet).
async function household(target = db, organizer = BUY) {
  seq += 1;
  const user = (name) => target.createUser({ email: `${name}.${seq}@vision.example.com`, firstName: name });
  const p = { owner: user('owner'), coBuyer: user('cobuyer'), realtor: user('realtor'), outsider: user('outsider') };
  p.search = target.admin(`select id from public.searches where user_id = '${p.owner}'`)[0].id;
  for (const [id, name, role] of [[p.coBuyer, 'cobuyer', 'co_buyer'], [p.realtor, 'realtor', 'realtor']]) {
    const invitation = await createInvitation(target.clientFor(p.owner), p.search, p.owner, `${name}.${seq}@vision.example.com`, role);
    assert.equal((await acceptInvitation(target.clientFor(id), invitation.token)).success, true);
  }
  if (organizer) setPriorities(target, p.search, p.owner, organizer);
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
  const first = await save(p, p.owner, { lifestyle: ['gardening', 'life-with-pets'], path: 'full' }, 0);
  const second = await save(p, p.owner, { personality: RESULT }, first);
  assert.ok(first > 0 && second > first);
  const saved = await load(p, p.owner);
  assert.deepEqual([saved.lifestyle, saved.path, saved.revision], [['gardening', 'life-with-pets'], 'full', second]);
  assert.ok(saved.personality.calculatedAt);
  // Changing answers never changes the saved result.
  const third = await save(p, p.owner, { lifestyle: [] }, second);
  const after = await load(p, p.owner);
  assert.deepEqual([after.lifestyle, after.path, after.personality], [[], 'full', saved.personality]);
  const fourth = await save(p, p.owner, { lifestyle: null, personality: null }, third);
  assert.deepEqual(await load(p, p.owner), { available: true, lifestyle: null, path: 'full', personality: null, revision: fourth });
  // All 20 at once.
  await save(p, p.owner, { lifestyle: VNEXT_LIFESTYLE.map((entry) => entry.id) }, fourth);
  assert.equal((await load(p, p.owner)).lifestyle.length, 20);
});

dbTest('a second device never overwrites silently', async () => {
  const p = await household();
  const now = await save(p, p.owner, { lifestyle: ['gardening'] }, 0);
  for (const stale of [0, now - 1, now + 1, -1, null]) assert.equal(await code(save(p, p.owner, { lifestyle: [] }, stale)), HOME_VISION_CONFLICT);
  assert.deepEqual((await load(p, p.owner)).lifestyle, ['gardening']);
  assert.equal(await code(save(p, p.coBuyer, { lifestyle: [] }, now)), HOME_VISION_CONFLICT, 'nothing saved yet is revision 0');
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

const remove = async (p, id) => assert.equal((await db.clientFor(id).from('home_discovery_private_context').delete().eq('search_id', p.search).eq('user_id', id).select('id')).data.length, 1);

dbTest('deleted and made again: a device holding the old record’s revision never overwrites the new one', async () => {
  const p = await household();
  // Both records take the same number of saves, so counting would give both the
  // same revision.
  const old = [await save(p, p.owner, { lifestyle: ['gardening'] }, 0)];
  old.push(await save(p, p.owner, { path: 'full' }, old[0]));
  await remove(p, p.owner);
  assert.equal((await load(p, p.owner)).revision, 0);
  // A stale save does not bring the deleted record back either.
  for (const stale of old) assert.equal(await code(save(p, p.owner, { lifestyle: ['gardening'] }, stale)), HOME_VISION_CONFLICT);
  assert.deepEqual(rows(p.search), []);

  const again = await save(p, p.owner, { lifestyle: ['aging-in-place'] }, 0);
  const latest = await save(p, p.owner, { path: 'quick' }, again);
  const current = rows(p.search);
  for (const stale of [0, ...old, again]) {
    assert.equal(await code(save(p, p.owner, { lifestyle: ['gardening'], path: 'full' }, stale)), HOME_VISION_CONFLICT, `revision ${stale}`);
  }
  assert.deepEqual(rows(p.search), current);
  assert.ok(await save(p, p.owner, { lifestyle: [] }, latest));
  // Many rounds: no revision is ever handed out twice, to anyone.
  const seen = new Set([...old, again, latest]);
  for (let round = 0; round < 5; round += 1) {
    for (const id of [p.owner, p.coBuyer]) {
      if (rows(p.search).some((row) => row.user_id === id)) await remove(p, id);
      const revision = await save(p, id, { path: 'quick' }, 0);
      assert.ok(!seen.has(revision));
      seen.add(revision);
    }
  }
});

dbTest('made again by the live V9 confirmation: a stale save, or a stale VNext confirmation, changes no answer and no place', async () => {
  const p = await household();
  const client = db.clientFor(p.owner);
  const v9 = async (name) => {
    const opened = await openHomeDiscoveryDraft(client, p.search, p.owner);
    const { error } = await client.rpc('confirm_home_discovery_draft', { p_search_id: p.search, p_draft_revision: opened.revision, p_confirmation_id: randomUUID(),
      p_expected_priorities: opened.confirmed, p_priorities: opened.confirmed, p_private_context: { importantDestinations: [{ name }] } });
    assert.equal(error, null);
  };
  await v9('First');
  const { revision: stale } = await load(p, p.owner);
  assert.ok(stale > 0, 'a record made by V9 has its own revision');
  await remove(p, p.owner);
  await v9('Second');
  assert.equal(await code(save(p, p.owner, { lifestyle: ['gardening'] }, stale)), HOME_VISION_CONFLICT);
  // Even when the draft itself matches: with answers, or with places alone.
  const opened = await openHomeDiscoveryDraft(client, p.search, p.owner);
  const state = () => [rows(p.search), db.admin(`select status, revision from public.home_discovery_drafts where user_id = '${p.owner}'`), db.admin(`select priorities from public.search_member_priorities where user_id = '${p.owner}'`)];
  const before = state();
  for (const revision of [stale, 0, null]) {
    for (const p_vision of [{ lifestyle: ['gardening'] }, null]) {
      const { error } = await client.rpc('confirm_home_discovery_vnext', confirmArgs(p, opened, { p_vision_revision: revision, p_vision, p_private_context: { importantDestinations: [{ name: 'Stale' }] } }));
      assert.deepEqual([error?.code, error?.message.includes('home_vision_conflict')], ['PT409', true]);
      assert.deepEqual(state(), before);
    }
  }
  const { revision } = await load(p, p.owner);
  assert.equal((await client.rpc('confirm_home_discovery_vnext', confirmArgs(p, opened, { p_vision_revision: revision }))).error, null);
});

// Two real connections: the second starts while the first is still open.
function holding(userId, statement) {
  const child = spawn('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', process.env.FLH_TEST_PGHOST, '-p', process.env.FLH_TEST_PGPORT || '5432', '-U', process.env.FLH_TEST_PGUSER || 'postgres', '-d', db.name, '-f', '-'], { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const done = new Promise((resolve) => { child.on('close', (status) => resolve({ status, stderr })); });
  child.stdin.end(`begin; set local role authenticated; set local request.jwt.claim.sub = '${userId}';\n${statement};\nselect pg_sleep(1.5);\ncommit;\n`);
  return done;
}
const sleeping = async () => {
  for (let i = 0; i < 100; i += 1) {
    if (db.admin(`select 1 as x from pg_stat_activity where datname = current_database() and wait_event = 'PgSleep'`).length) return;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  throw new Error('the first connection never started');
};
dbTest('two devices at the same moment: the first record made, or made again, is kept', async () => {
  const p = await household();
  const revision = await save(p, p.owner, { lifestyle: ['gardening'] }, 0);
  await remove(p, p.owner);
  for (const [expected, already] of [[0, false], [revision, true]]) {
    if (already) await remove(p, p.owner);
    const first = holding(p.owner, `select * from public.save_home_vision('${p.search}', 0, '{"lifestyle":["aging-in-place"]}')`);
    await sleeping();
    assert.equal(await code(save(p, p.owner, { lifestyle: ['gardening'] }, expected)), HOME_VISION_CONFLICT);
    assert.deepEqual(await first, { status: 0, stderr: '' });
    assert.deepEqual((await load(p, p.owner)).lifestyle, ['aging-in-place']);
  }
});

dbTest('Explore First is only for an invited co-buyer with no priorities of their own yet', async () => {
  const p = await household();
  assert.equal(await code(save(p, p.owner, { path: 'explore_first' }, 0)), '22023', 'the organizer');
  for (const id of [p.realtor, p.outsider]) assert.equal(await code(save(p, id, { path: 'explore_first' }, 0)), '42501');
  const exploring = await save(p, p.coBuyer, { path: 'explore_first' }, 0);
  const quick = await save(p, p.coBuyer, { path: 'quick' }, exploring);
  // Confirming priorities ends it: neither the confirmation nor a later save can choose it.
  const client = db.clientFor(p.coBuyer);
  const opened = await openHomeDiscoveryDraft(client, p.search, p.coBuyer);
  assert.equal((await client.rpc('confirm_home_discovery_vnext', confirmArgs(p, opened, { p_vision_revision: quick, p_vision: { path: 'explore_first' } }))).error?.code, '22023');
  assert.equal((await client.rpc('confirm_home_discovery_vnext', confirmArgs(p, opened, { p_vision_revision: quick }))).error, null);
  assert.equal(await code(save(p, p.coBuyer, { path: 'explore_first' }, (await load(p, p.coBuyer)).revision)), '22023');
});

const OTHER_SEARCHES = [
  { searchType: 'rental', onboardingSearchType: 'home_rent' }, { searchType: 'rental', onboardingSearchType: 'apartment_rent' }, { searchType: 'rent_home' }, { searchType: 'rent_apartment' },
  { searchType: 'investment', onboardingSearchType: 'investment' }, { searchType: 'investment' },
];
test('the database reads a search’s type as the app does', { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, () => {
  const read = (doc) => db.admin(`select public.home_to_buy_document(${doc === null ? 'null' : `'${JSON.stringify(doc)}'::jsonb`}) as v`)[0].v;
  for (const doc of [BUY, { searchType: 'purchase' }, { searchType: 'buy' }, ...OTHER_SEARCHES]) {
    assert.equal(read(doc), searchExperienceKey(doc) === 'home_buy', JSON.stringify(doc));
  }
  for (const doc of [null, {}, { searchType: '' }, normalizePriorities({})]) assert.equal(read(doc), null, 'not stated');
  // Stricter than the app: contradictory or unknown answers are not Home to Buy.
  for (const doc of [{ searchType: 'purchase', onboardingSearchType: 'home_rent' }, { searchType: 'rental', onboardingSearchType: 'home_buy' }, { searchType: 'lease' }, { searchType: ['purchase'] }, { onboardingSearchType: 'home_buy' }]) {
    assert.equal(read(doc), false, JSON.stringify(doc));
  }
});

dbTest('Home to Buy only: every direct call on a rental, investment or unstated search is refused and changes nothing', async () => {
  for (const organizer of [...OTHER_SEARCHES, null]) {
    const p = await household(db, organizer);
    const where = JSON.stringify(organizer);
    const state = () => [rows(p.search), db.admin(`select user_id, status, revision, draft from public.home_discovery_drafts where search_id = '${p.search}' order by user_id`),
      db.admin(`select user_id, priorities, updated_at from public.search_member_priorities where search_id = '${p.search}' order by user_id`)];
    for (const id of [p.owner, p.coBuyer]) {
      const client = db.clientFor(id);
      const { error } = await client.rpc('save_home_discovery_draft', { p_search_id: p.search, p_expected_revision: 0, p_draft: {} });
      assert.equal(error, null);
      const before = state();
      const paths = id === p.owner ? ['quick', 'full'] : ['quick', 'full', 'explore_first'];
      for (const changes of [{ lifestyle: ['gardening'] }, { personality: RESULT }, { lifestyle: null }, ...paths.map((path) => ({ path }))]) {
        assert.equal(await code(save(p, id, changes, 0)), HOME_VISION_HOME_TO_BUY_ONLY, `${where} ${JSON.stringify(changes)}`);
      }
      // Neither confirming another kind of search nor turning one into a purchase.
      const own = id === p.owner ? organizer : null;
      for (const p_priorities of [...(organizer ? [BUY] : []), ...OTHER_SEARCHES, {}, { searchType: '' }, null]) {
        for (const extra of [{}, { p_vision: null }, { p_vision: null, p_private_context: null }]) {
          const result = await client.rpc('confirm_home_discovery_vnext', confirmArgs(p, { revision: 1, confirmed: own }, { p_priorities, ...extra }));
          assert.deepEqual([result.error?.code, result.error?.message.includes(HOME_VISION_HOME_TO_BUY_ONLY)], ['22023', true], `${where} -> ${JSON.stringify(p_priorities)}`);
        }
      }
      assert.deepEqual(state(), before, where);
      // The existing confirmation is unchanged for these searches.
      if (organizer) {
        const live = await client.rpc('confirm_home_discovery_draft', { p_search_id: p.search, p_draft_revision: 1, p_confirmation_id: randomUUID(), p_expected_priorities: own, p_priorities: organizer, p_private_context: { importantDestinations: [{ name: 'Work' }] } });
        assert.equal(live.data[0].outcome, 'confirmed', where);
      }
    }
  }
});

dbTest('a first confirmation on a search with no type yet saves everything; a co-buyer’s own type counts before the organizer’s', async () => {
  const p = await household(db, null);
  const client = db.clientFor(p.owner);
  const opened = await openHomeDiscoveryDraft(client, p.search, p.owner);
  assert.equal((await client.rpc('confirm_home_discovery_vnext', confirmArgs(p, opened))).data[0].outcome, 'confirmed');
  assert.ok(await save(p, p.coBuyer, { path: 'explore_first' }, 0), 'the organizer’s type counts for a co-buyer who has none');
  setPriorities(db, p.search, p.coBuyer, { searchType: 'rental' });
  assert.equal(await code(save(p, p.coBuyer, { path: 'quick' }, (await load(p, p.coBuyer)).revision)), HOME_VISION_HOME_TO_BUY_ONLY);
});

dbTest('private: nobody else can read, write or delete it, by table or by function, and leaving ends access', async () => {
  const p = await household();
  const revision = await save(p, p.coBuyer, { lifestyle: ['aging-in-place'], personality: RESULT, path: 'full' }, 0);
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
    for (const [name, args] of [['apply_home_vision', { p_search_id: p.search, p_user_id: p.coBuyer, p_changes: { lifestyle: [] } }], ['lock_home_vision', { p_search_id: p.search, p_user_id: p.coBuyer, p_expected_revision: revision }],
      ['require_home_to_buy', { p_search_id: p.search, p_user_id: p.coBuyer, p_confirming: null }], ['home_to_buy_document', { p_priorities: BUY }]]) {
      assert.equal((await client.rpc(name, args)).error?.code, '42501', `${name} is internal`);
    }
    assert.throws(() => db.exec(`begin; set local role authenticated; select nextval('public.home_vision_revision_seq'); rollback;`), /permission denied/);
  }
  assert.throws(() => db.exec(`begin; set local role anon; select public.save_home_vision('${p.search}', 0, '{"path":"full"}'); rollback;`), /permission denied/);
  assert.deepEqual(rows(p.search), before);
  await leaveSearch(db.clientFor(p.coBuyer), p.coBuyer, p.search);
  assert.equal((await load(p, p.coBuyer)).lifestyle, null);
  assert.equal(await code(save(p, p.coBuyer, { lifestyle: [] }, revision)), '42501');
});

const confirmArgs = (p, opened, extra) => ({
  p_search_id: p.search, p_draft_revision: opened.revision, p_confirmation_id: randomUUID(), p_expected_priorities: opened.confirmed, p_priorities: { searchType: 'purchase', bedsMin: { value: '3', tier: 'must' } },
  p_private_context: { importantDestinations: [{ name: 'Work', address: '1 Main St' }] }, p_vision_revision: 0, p_vision: { lifestyle: ['gardening'], path: 'full', personality: RESULT }, ...extra,
});
dbTest('one confirmation saves priorities, places, answers and result together, or nothing', async () => {
  const p = await household(db, null);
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
  assert.deepEqual([vision.lifestyle, vision.path, vision.personality.key], [['gardening'], 'full', 'garden-keeper']);
  assert.equal(rows(p.search)[0].important_destinations[0].name, 'Work');
  assert.doesNotMatch(JSON.stringify(state().priorities), /gardening|garden-keeper/, 'never copied into priorities');
  // Repeating it writes nothing.
  assert.equal((await client.rpc('confirm_home_discovery_vnext', args)).data[0].outcome, 'already_confirmed');
  assert.equal((await load(p, p.owner)).revision, vision.revision);
  for (const id of [p.coBuyer, p.realtor, p.outsider]) {
    assert.notEqual((await db.clientFor(id).rpc('confirm_home_discovery_vnext', args)).error, null);
  }
});

// With the draft version guard (2026-12-27) in place this is the only way to
// confirm a version 4 draft; without it, this passes too.
dbTest('the VNext confirmation confirms a version 4 draft', async () => {
  const p = await household();
  const client = db.clientFor(p.owner);
  assert.equal((await client.rpc('save_home_discovery_draft', { p_search_id: p.search, p_expected_revision: 0, p_draft: { version: 4, path: 'full' } })).error, null);
  assert.equal((await client.rpc('confirm_home_discovery_vnext', confirmArgs(p, { revision: 1, confirmed: BUY }))).data?.[0].outcome, 'confirmed');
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
      (select json_agg(json_build_array(p.proname, md5(p.prosrc), p.proacl::text) order by p.oid) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname not in ('home_to_buy_document', 'require_home_to_buy', 'lock_home_vision', 'apply_home_vision', 'save_home_vision', 'confirm_home_discovery_vnext')) as functions,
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
    const { revision } = await loadHomeVision(old.clientFor(p.owner), p.search, p.owner);
    assert.ok(await saveHomeVision(old.clientFor(p.owner), p.search, { path: 'quick' }, revision), 'a person who already had places');
    assert.equal(old.applyFile(MIGRATION).error, null);
    assert.equal((await loadHomeVision(old.clientFor(p.owner), p.search, p.owner)).path, 'quick', 'a re-run keeps answers');
    // The rollback in the migration's header: V9 keeps working, answers stay.
    old.exec(`drop function public.save_home_vision(uuid, bigint, jsonb); drop function public.confirm_home_discovery_vnext(uuid, integer, uuid, jsonb, jsonb, jsonb, bigint, jsonb);
      drop function public.apply_home_vision(uuid, uuid, jsonb); drop function public.lock_home_vision(uuid, uuid, bigint); drop function public.require_home_to_buy(uuid, uuid, jsonb); drop function public.home_to_buy_document(jsonb);`);
    const opened = await openHomeDiscoveryDraft(old.clientFor(p.owner), p.search, p.owner);
    assert.equal((await confirmHomeDiscoveryDraft(old.clientFor(p.owner), p.search, p.owner, { reviewedRevision: opened.revision, confirmationId: randomUUID() })).outcome, 'confirmed');
    assert.equal((await loadHomeVision(old.clientFor(p.owner), p.search, p.owner)).path, 'quick');
  } finally {
    old.drop();
  }
});

dbTest('the operator check fails for a wrong grant, constraint, owner, policy, sequence or function', () => {
  const TABLE = 'public.home_discovery_private_context';
  const failing = (change) => db.adminAfter(change, CHECK).filter((row) => row.ok === false).map((row) => row.check_name);
  assert.deepEqual(failing(''), []);
  const grants = /only signed-in people can call/, rules = /CHECK constraints/, bodies = /six functions/;
  const replace = (name, definition) => `alter table ${TABLE} drop constraint home_discovery_private_context_${name}, add constraint home_discovery_private_context_${name} ${definition};`;
  const cases = [
    [`grant execute on function public.save_home_vision(uuid, bigint, jsonb) to anon;`, grants],
    [`grant execute on function public.save_home_vision(uuid, bigint, jsonb) to public;`, grants],
    [`grant execute on function public.confirm_home_discovery_vnext(uuid, integer, uuid, jsonb, jsonb, jsonb, bigint, jsonb) to service_role;`, grants],
    [`revoke execute on function public.save_home_vision(uuid, bigint, jsonb) from authenticated;`, grants],
    ...['apply_home_vision(uuid, uuid, jsonb)', 'lock_home_vision(uuid, uuid, bigint)', 'require_home_to_buy(uuid, uuid, jsonb)', 'home_to_buy_document(jsonb)'].map((fn) => [`grant execute on function public.${fn} to authenticated;`, grants]),
    [replace('path', `check (discovery_path is null or discovery_path in ('quick', 'full', 'explore_first', 'later'))`), rules],
    [replace('lifestyle', 'check (true)'), rules],
    [replace('personality', 'check (home_personality is null or pg_column_size(home_personality) <= 4096)'), rules],
    [replace('vision_revision', 'check (vision_revision > 0) not valid'), rules],
    [`alter table ${TABLE} add constraint extra_rule check (discovery_path <> 'quick') not valid;`, rules],
    [replace('destinations', `check (jsonb_typeof(important_destinations) = 'array')`), /2026-12-09 one/],
    [`alter table ${TABLE} alter column vision_revision set default 1;`, /never-repeating/],
    [`alter sequence public.home_vision_revision_seq cycle;`, /never-repeating/],
    [`grant usage on sequence public.home_vision_revision_seq to authenticated;`, /no API role can use the sequence/],
    [`alter table ${TABLE} alter column vision_revision drop not null;`, /five columns/],
    [`alter function public.apply_home_vision(uuid, uuid, jsonb) security invoker;`, bodies],
    [`alter function public.save_home_vision(uuid, bigint, jsonb) set search_path = public;`, bodies],
    [`alter function public.lock_home_vision(uuid, uuid, bigint) owner to service_role;`, bodies],
    [`create function public.save_home_vision(uuid, integer, jsonb) returns void language sql as 'select';`, bodies],
    [`create policy extra on ${TABLE} for select using (true);`, /only their own row/],
    [`alter policy home_discovery_private_context_own_select on ${TABLE} to authenticated;`, /only their own row/],
    [`grant update on ${TABLE} to authenticated;`, /cannot write the table/],
    ['drop trigger home_discovery_drafts_version_guard on public.home_discovery_drafts;', /version guard is on/],
    ['alter table public.home_discovery_drafts disable trigger home_discovery_drafts_version_guard;', /version guard is on/],
    [`create or replace function public.guard_home_discovery_draft_version() returns trigger language plpgsql set search_path = '' as 'begin return new; end';`, /version guard is on/],
  ];
  for (const [change, expected] of cases) assert.ok(failing(change).some((name) => expected.test(name)), change);
});
