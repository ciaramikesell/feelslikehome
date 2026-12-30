// One buyer, one set of answers, one Match: My Homes and Compare (computeMatch),
// the co-buyer Compare scorer (SQL) and the Realtor's views all agree, for both
// buyers, and the Realtor's view never mixes the two.
// Skips unless FLH_TEST_PGHOST is set (docs/database-tests.md).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';

register('./support/aliasHooks.mjs', import.meta.url);
const {
  acceptInvitation, createInvitation, getHomesForUser, getRealtorSearchContext, resolveCoBuyerComparePerspectives, resolvePriorities, savePriorities, saveHomePersonalState,
} = await import('../src/lib/supabase/collaboration.js');
const { buyerMatch, buyersOf } = await import('../src/lib/realtorPerspectives.js');
const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);

let db;
const ids = {};
const HOMES = [
  { address: '1 Parity Ln', price: '575000', beds: '4', baths: '2.5', sqft: '2450', lot_size: '0.5 acres', garage_type: 'attached', garage_spaces: '2', basement_style: 'walkout', basement_condition: 'finished' },
  { address: '2 Parity Ln', price: '725000', beds: '3', baths: '2', sqft: '1720', garage_type: 'none', garage_spaces: '0', basement_style: 'none', basement_condition: 'none' },
  { address: '3 Parity Ln', price: '640000' },
];
const pick = (p, categoryKey, label, tier) => addCriterion(p, { categoryKey, label, kind: 'check' }, tier);
const base = () => normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });
const WANTS = {
  owner: () => pick(pick({ ...base(), budget: { value: '600000', tier: 'must' }, garageSpacesMin: { value: '2', tier: 'important' } }, 'features', 'Fireplace', 'must'), 'features', 'Walkout basement', 'nice'),
  coBuyer: () => pick(pick({ ...base(), budget: { value: '750000', tier: 'important' }, bedsMin: { value: '4', tier: 'must' } }, 'exterior', 'Pool', 'important'), 'features', 'No Basement', 'nice'),
};
before(async () => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase();
  for (const name of ['owner', 'coBuyer', 'realtor']) ids[name] = db.createUser({ email: `${name}.parity@example.com`.toLowerCase(), firstName: name });
  ids.search = db.admin(`select id from public.searches where user_id = '${ids.owner}'`)[0].id;
  for (const [name, role] of [['coBuyer', 'co_buyer'], ['realtor', 'realtor']]) {
    const invitation = await createInvitation(db.clientFor(ids.owner), ids.search, ids.owner, `${name}.parity@example.com`.toLowerCase(), role);
    assert.equal((await acceptInvitation(db.clientFor(ids[name]), invitation.token)).success, true);
  }
  for (const facts of HOMES) assert.equal((await db.clientFor(ids.owner).from('homes').insert({ user_id: ids.owner, search_id: ids.search, ...facts })).error, null);
});
after(() => db?.drop());

const shape = (match) => match && [match.pct, match.evaluatedCount, match.selectedCount];
async function everyView(name) {
  const other = name === 'owner' ? 'coBuyer' : 'owner';
  const priorities = normalizePriorities(await resolvePriorities(db.clientFor(ids[name]), { id: ids.search }, ids[name]));
  const homes = await getHomesForUser(db.clientFor(ids[name]), ids[name], ids.search);
  const projected = await resolveCoBuyerComparePerspectives(db.clientFor(ids[other]), { id: ids.search }, homes.map((home) => home.id));
  const context = await getRealtorSearchContext(db.clientFor(ids.realtor), ids.realtor, ids.search);
  const person = context.people.find((entry) => entry.user_id === ids[name]);
  return homes.map((home) => ({
    own: shape(computeMatch(home, priorities)), compare: shape(projected.get(home.id).match),
    realtor: shape(buyerMatch(context, context.homes.find((entry) => entry.id === home.id), person).match),
  }));
}

dbTest('a buyer with no confirmed priorities has no Match in the Realtor’s view, while the other keeps theirs', async () => {
  await savePriorities(db.clientFor(ids.owner), { id: ids.search }, ids.owner, WANTS.owner());
  const context = await getRealtorSearchContext(db.clientFor(ids.realtor), ids.realtor, ids.search);
  const [owner, coBuyer] = buyersOf(context);
  assert.deepEqual([owner.user_id, coBuyer.user_id], [ids.owner, ids.coBuyer]);
  assert.equal(buyerMatch(context, context.homes[0], coBuyer).status, 'no_preferences');
  assert.equal(buyerMatch(context, context.homes[0], owner).status, 'scored');
});

dbTest('each buyer’s Match is the same on My Homes, in Compare and for the Realtor, before and after their own answers', async () => {
  await savePriorities(db.clientFor(ids.coBuyer), { id: ids.search }, ids.coBuyer, WANTS.coBuyer());
  const answers = { owner: { 'features:Fireplace': true }, coBuyer: { 'exterior:Pool': 'no' } };
  for (const answered of [false, true]) {
    if (answered) for (const name of ['owner', 'coBuyer']) {
      const [home] = await getHomesForUser(db.clientFor(ids[name]), ids[name], ids.search);
      await saveHomePersonalState(db.clientFor(ids[name]), { ...home, checks: answers[name] }, ids[name], ids.search);
    }
    const seen = {};
    for (const name of ['owner', 'coBuyer']) {
      seen[name] = await everyView(name);
      for (const view of seen[name]) {
        assert.ok(view.own);
        assert.deepEqual(view.realtor, view.own, `${name}, answered: ${answered}`);
        assert.deepEqual(view.compare, view.own, `${name}, answered: ${answered}`);
      }
    }
    assert.notDeepEqual(seen.owner.map((view) => view.realtor), seen.coBuyer.map((view) => view.realtor), 'two buyers, two Matches');
  }
});
