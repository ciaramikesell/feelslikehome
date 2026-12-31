// The older Commute priority no longer counts in Home to Buy Match
// (docs/home-to-buy-commute.md). Rental and investment searches count it as
// before, and nothing saved is changed. The database scorer is checked by
// home-to-buy-commute-db.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { evaluateCommute } from '../src/lib/commute.js';
import { applyHomeFilters, filterableCriteria, normalizeHomeFilters } from '../src/lib/homeFilters.js';
import { commuteSelected, evaluateDestinations, mergePersonalDestinations } from '../src/lib/personalDestinations.js';
import { addOwnFeature } from '../src/lib/priorityCategories.js';
import { addCriterion } from '../src/lib/searchProfile.js';
import { prioritySummary } from '../src/lib/realtorPerspectives.js';

const COMMUTE = 'location:Commute';
const add = (p, categoryKey, label, tier) => addCriterion(p, { categoryKey, label, kind: 'check' }, tier);
function doc(searchType, commute = 'must', { typed = false, ...extra } = {}) {
  const base = add(add(normalizePriorities({ searchType, ...extra }), 'features', 'Fireplace', 'important'), 'location', 'Mature Trees', 'nice');
  const customItems = [...(base.location.customItems || []), ...(typed ? [{ label: 'Commute', kind: 'check', source: 'custom' }] : [])];
  return normalizePriorities({ ...base, location: { ...base.location, customItems, tiers: { ...base.location.tiers, Commute: commute } } });
}
const home = (rating) => ({ id: 'h1', address: '1 A St', price: '1', checks: { 'features:Fireplace': true }, ratings: rating === undefined ? {} : { [COMMUTE]: rating } });
const PLACES = [{ id: 'w', label: 'Work', address: '9 B St', maxDriveMinutes: 20 }];
const drive = (minutes) => () => ({ status: 'ok', minutes });
const shape = (match) => [match.pct, match.evaluatedCount, match.selectedCount];

test('Home to Buy: a rated Commute, and a place over its limit, change nothing', () => {
  for (const searchType of ['purchase', 'buy']) {
    const without = computeMatch(home(), doc(searchType, 'dontcare'));
    for (const tier of ['must', 'important', 'nice']) {
      for (const rating of [undefined, 1, 5]) {
        for (const route of [null, evaluateCommute(PLACES, drive(50)), evaluateCommute(PLACES, drive(5))]) {
          const match = computeMatch(home(rating), doc(searchType, tier), route);
          assert.deepEqual(match, without, `${searchType} ${tier} ${rating}`);
        }
      }
    }
    assert.equal(commuteSelected(doc(searchType)), false);
  }
});

test('Home to Buy: a Commute typed as the buyer’s own is still travel, and typing it says where places go', () => {
  const typed = doc('purchase', 'must', { typed: true });
  assert.deepEqual(shape(computeMatch({ ...home(), checks: { 'features:Fireplace': true, [COMMUTE]: 'no' } }, typed)), [100, 1, 2]);
  const refused = addOwnFeature(doc('purchase', 'dontcare', { onboardingSearchType: 'home_buy' }), 'kitchen', '  commute ');
  assert.equal(refused.feature, null);
  assert.match(refused.error, /under Places/);
  assert.ok(addOwnFeature(doc('purchase', 'dontcare', { onboardingSearchType: 'home_buy' }), 'kitchen', 'Commuter train').feature);
});

test('rental and investment searches count Commute exactly as before', () => {
  // Must Have weighs 4 beside an Important (2) that is met.
  for (const searchType of ['rental', 'apartment_rental', 'investment']) {
    assert.deepEqual([1, 3, 5].map((rating) => computeMatch(home(rating), doc(searchType)).pct), [47, 73, 100], searchType);
    assert.equal(computeMatch(home(5), doc(searchType), evaluateCommute(PLACES, drive(50))).pct, 33, searchType);
    assert.equal(computeMatch(home(1), doc(searchType), evaluateCommute(PLACES, drive(5))).pct, 100, searchType);
    assert.equal(commuteSelected(doc(searchType)), true);
  }
});

test('Home to Buy keeps the saved choice, the rating, and drive times with their filter', () => {
  const priorities = doc('purchase');
  assert.equal(priorities.location.tiers.Commute, 'must');
  const saved = home(2);
  computeMatch(saved, priorities);
  assert.equal(saved.ratings[COMMUTE], 2);
  const list = mergePersonalDestinations([], [{ label: 'Work', address: '9 B St, X, OH 1', maxDriveMinutes: 20 }], { priorities, userId: 'u', searchId: 's' });
  assert.deepEqual(filterableCriteria(priorities, list).map((c) => c.label).filter((label) => /Commute|Drive/.test(label)), ['Drive to Work']);
  // VNext: shown with its limit, never scored.
  const shown = mergePersonalDestinations(PLACES, [], { priorities, userId: 'u', searchId: 's', informational: true });
  assert.deepEqual(shown.map((d) => [d.label, d.maxDriveMinutes, d.criterion]), [['Work', 20, null]]);
  assert.deepEqual(computeMatch(saved, priorities, evaluateDestinations(shown, drive(50))), computeMatch(saved, priorities));
  const all = applyHomeFilters([saved], normalizeHomeFilters({}, new Set()), (h) => computeMatch(h, priorities), { criteria: [] });
  assert.equal(all.visible.length, 1);
});

test('a Realtor is not shown Commute among a Home to Buy buyer’s priorities, and still is for a rental', () => {
  const labels = (searchType) => prioritySummary(doc(searchType)).flatMap((level) => level.items.map((item) => item.key));
  assert.ok(!labels('purchase').includes(COMMUTE));
  assert.ok(labels('purchase').includes('features:Fireplace'));
  assert.ok(labels('rental').includes(COMMUTE));
});
