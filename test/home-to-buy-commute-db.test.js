// The older Commute priority against a real Postgres (docs/home-to-buy-commute.md):
// for a Home to Buy search it counts nowhere, and My Homes, Compare and the
// Realtor's view give one Match; rental and investment scores are exactly what
// they were; the migration is checked, re-runnable, changes no row and rolls back.
// Skips unless FLH_TEST_PGHOST is set (docs/database-tests.md).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON, POST_SNAPSHOT_MIGRATIONS } from './support/supabaseDb.mjs';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';

register('./support/aliasHooks.mjs', import.meta.url);
const {
  acceptInvitation, createInvitation, getHomesForUser, getRealtorSearchContext, resolveCoBuyerComparePerspectives, resolvePriorities, savePriorities, saveHomePersonalState,
} = await import('../src/lib/supabase/collaboration.js');
const { buyerMatch } = await import('../src/lib/realtorPerspectives.js');
const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);

const MIGRATION = 'supabase/migrations/2026-12-31-home-to-buy-commute.sql';
const PREVIOUS = 'supabase/migrations/2026-12-25-no-garage-no-basement-match.sql';
const CHECK = readFileSync(new URL('../supabase/home-to-buy-commute-check.sql', import.meta.url), 'utf8').replace(/;\s*$/, '');
const COMMUTE = 'location:Commute';
const RATINGS = [undefined, 0, 1, 2, 3, 4, 5, 'positive', 'negative', 'neutral'];
const CHECKS = [undefined, true, 'no'];
const HOMES = RATINGS.flatMap((rating) => CHECKS.map((check) => ({ rating, check })));
const TYPES = ['purchase', 'rental', 'investment'];
const document = (searchType, tier, custom = false) => {
  const base = addCriterion(normalizePriorities({ searchType, budget: { value: '500000', tier: 'nice' } }), { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, 'important');
  const location = { ...base.location, tiers: { ...base.location?.tiers, ...(tier ? { Commute: tier } : {}) }, ...(custom ? { customItems: [{ label: 'Commute', kind: 'check', source: 'custom' }] } : {}) };
  return normalizePriorities({ ...base, location });
};

let db;
const ids = {};
const homeIds = [];
before(async () => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase({ steps: POST_SNAPSHOT_MIGRATIONS.filter((step) => step.file !== MIGRATION) });
  for (const name of ['owner', 'coBuyer', 'realtor']) ids[name] = db.createUser({ email: `${name}.commute@example.com`.toLowerCase(), firstName: name });
  ids.search = db.admin(`select id from public.searches where user_id = '${ids.owner}'`)[0].id;
  for (const [name, role] of [['coBuyer', 'co_buyer'], ['realtor', 'realtor']]) {
    const invitation = await createInvitation(db.clientFor(ids.owner), ids.search, ids.owner, `${name}.commute@example.com`.toLowerCase(), role);
    assert.equal((await acceptInvitation(db.clientFor(ids[name]), invitation.token)).success, true);
  }
  for (const i of HOMES.keys()) {
    const { data, error } = await db.clientFor(ids.owner).from('homes').insert({ user_id: ids.owner, search_id: ids.search, address: `${i + 1} Commute Ln`, price: i % 2 ? '450000' : '550000' }).select('id').single();
    assert.equal(error, null);
    homeIds.push(data.id);
  }
  for (const name of ['owner', 'coBuyer']) {
    const homes = await getHomesForUser(db.clientFor(ids[name]), ids[name], ids.search);
    for (const [i, { rating, check }] of HOMES.entries()) {
      await saveHomePersonalState(db.clientFor(ids[name]), {
        ...homes.find((home) => home.id === homeIds[i]), ratings: rating === undefined ? {} : { [COMMUTE]: rating }, checks: { 'features:Fireplace': i % 3 ? true : 'no', ...(check === undefined ? {} : { [COMMUTE]: check }) },
      }, ids[name], ids.search);
    }
  }
});
after(() => db?.drop());

const shape = (match) => [match?.pct ?? null, match?.evaluatedCount ?? 0, match?.selectedCount ?? 0];
const set = async (name, priorities) => savePriorities(db.clientFor(ids[name]), { id: ids.search }, ids[name], priorities);
async function compareScores(name) {
  const projected = await resolveCoBuyerComparePerspectives(db.clientFor(ids[name === 'owner' ? 'coBuyer' : 'owner']), { id: ids.search }, homeIds);
  return homeIds.map((id) => shape(projected.get(id).match));
}
async function ownScores(name) {
  const priorities = normalizePriorities(await resolvePriorities(db.clientFor(ids[name]), { id: ids.search }, ids[name]));
  const homes = await getHomesForUser(db.clientFor(ids[name]), ids[name], ids.search);
  return homeIds.map((id) => shape(computeMatch(homes.find((home) => home.id === id), priorities)));
}
async function realtorScores(name) {
  const context = await getRealtorSearchContext(db.clientFor(ids.realtor), ids.realtor, ids.search);
  const person = context.people.find((entry) => entry.user_id === ids[name]);
  return homeIds.map((id) => shape(buyerMatch(context, context.homes.find((home) => home.id === id), person).match));
}
const stored = () => db.admin(`select (select json_agg(t order by t.user_id) from public.search_member_priorities t) as priorities, (select json_agg(t order by t.home_id, t.user_id) from public.home_member_state t) as states, (select json_agg(t order by t.id) from public.homes t) as homes`);

dbTest('before, during and after the migration: checks, no stored row changed, only Home to Buy scores move, and the rollback', async () => {
  const cases = TYPES.flatMap((type) => ['must', 'nice'].map((tier) => [type, tier]));
  const scores = async () => {
    const out = {};
    for (const [type, tier] of cases) { await set('owner', document(type, tier)); out[`${type} ${tier}`] = await compareScores('owner'); }
    return out;
  };
  const apply = (file) => { const rows = stored(); assert.equal(db.applyFile(file).error, null, file); assert.deepEqual(stored(), rows, `${file}: stored rows`); };
  const failing = (phase) => db.admin(CHECK).filter((row) => row.phase === phase && row.ok !== true).map((row) => row.check_name);

  const before = await scores();
  await set('coBuyer', document('purchase', 'must'));
  assert.deepEqual([failing('preflight'), failing('verification')], [[], ['scorer body is 2026-12-31-home-to-buy-commute.sql']]);
  assert.deepEqual(db.admin(CHECK).filter((row) => row.phase === 'info').map((row) => row.detail), ['1', '1']);

  apply(MIGRATION);
  apply(MIGRATION);
  assert.deepEqual([failing('preflight'), failing('verification')], [[], []]);
  const after = await scores();
  for (const [type, tier] of cases) {
    const key = `${type} ${tier}`;
    if (type === 'purchase') assert.notDeepEqual(after[key], before[key], key);
    else assert.deepEqual(after[key], before[key], `${key}: exactly as before`);
  }

  apply(PREVIOUS);
  assert.deepEqual(await scores(), before, 'rollback');
  apply(MIGRATION);
});

dbTest('Home to Buy: Commute counts nowhere, however it was saved, for both buyers', async () => {
  for (const name of ['owner', 'coBuyer']) {
    await set(name, document('purchase', null));
    const expected = await ownScores(name);
    assert.ok(expected.every(([pct]) => pct !== null));
    for (const [tier, custom] of [[null, false], ['must', false], ['important', false], ['nice', false], ['must', true]]) {
      await set(name, document('purchase', tier, custom));
      const label = `${name} ${tier} ${custom ? 'typed' : ''}`;
      assert.deepEqual(await ownScores(name), expected, `My Homes: ${label}`);
      assert.deepEqual(await compareScores(name), expected, `Compare: ${label}`);
      assert.deepEqual(await realtorScores(name), expected, `Realtor: ${label}`);
    }
  }
});

dbTest('rental and investment: Commute still counts, the same way in every view', async () => {
  // Commute is only ever rated 1 to 5; no screen can answer it any other way.
  const real = (scores) => scores.filter((_, i) => HOMES[i].check === undefined && typeof (HOMES[i].rating ?? 0) === 'number');
  for (const type of ['rental', 'investment']) {
    await set('owner', document(type, null));
    const without = real(await ownScores('owner'));
    await set('owner', document(type, 'must'));
    const own = real(await ownScores('owner'));
    assert.equal(own.length, 7);
    assert.notDeepEqual(own, without, type);
    assert.deepEqual(real(await compareScores('owner')), own, `Compare: ${type}`);
    assert.deepEqual(real(await realtorScores('owner')), own, `Realtor: ${type}`);
  }
});
