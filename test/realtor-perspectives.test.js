import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion, setGaragePreference } from '../src/lib/searchProfile.js';
import { boardView, createVNextDraft } from '../src/lib/homeDiscoveryVNextDraft.js';
import { buyerMatch, homeForBuyer, prioritySummary } from '../src/lib/realtorPerspectives.js';

const pick = (p, categoryKey, label, tier) => addCriterion(p, { categoryKey, label, kind: 'check' }, tier);
const buy = (extra = {}) => normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy', ...extra });
const labels = (raw) => Object.fromEntries(prioritySummary(raw).map(({ tier, items }) => [tier, items.map((item) => item.label)]));

test('the summary words money, sizes and counts, and leaves out what is not set', () => {
  assert.deepEqual(labels(buy({
    budget: { value: '600000', tier: 'must' }, sqftTarget: { value: '2000', tier: 'important' }, lotSizeTarget: { value: '0.5', tier: 'nice' },
    bedsMin: { value: '3', tier: 'must' }, bathsMin: { value: '', tier: 'must' }, garageSpacesMin: { value: '2', tier: 'important' },
  })), { must: ['Up to $600,000', '3+ bedrooms'], important: ['2,000+ sq ft', '2+ car garage'], nice: ['0.5+ acres'] });
  assert.deepEqual(labels(buy({ budget: { value: '', tier: 'must' } })), { must: [], important: [], nice: [] });
  assert.deepEqual(labels(null), { must: [], important: [], nice: [] });
  assert.deepEqual(labels({ searchType: 'rental', onboardingSearchType: 'apartment_rent', budget: { value: '2,400', tier: 'must' } }).must, ['Up to $2,400/mo']);
});

test('garage and basement choices, None included, keep their own level', () => {
  let p = pick(pick(buy(), 'exterior', 'No Garage', 'must'), 'features', 'No Basement', 'nice');
  assert.deepEqual(labels(p), { must: ['No garage'], important: [], nice: ['No basement'] });
  p = setGaragePreference(pick(buy({ garageSpacesMin: { value: '2', tier: 'must' } }), 'exterior', 'Garage', 'important'), 'attached');
  assert.deepEqual(labels(p), { must: ['2+ car garage'], important: ['Attached garage'], nice: [] });
  p = pick(buy({ garageSpacesMin: { value: '2', tier: 'must' } }), 'exterior', 'Garage', 'important');
  assert.deepEqual(labels(p), { must: ['2+ car garage'], important: [], nice: [] }, 'one garage, counted and said once');
});

test('it says what the buyer’s own Home Profile board says, level by level', () => {
  let p = buy({ budget: { value: '600000', tier: 'must' }, lotSizeTarget: { value: '1', tier: 'nice' }, garageSpacesMin: { value: '2', tier: 'important' } });
  for (const [category, label, tier] of [['features', 'Fireplace', 'must'], ['features', 'Walkout basement', 'important'], ['exterior', 'Pool', 'nice'], ['exterior', 'Garage', 'important'], ['location', 'Low-Traffic Street', 'nice']]) p = pick(p, category, label, tier);
  const board = Object.fromEntries(boardView(createVNextDraft(p)).columns.map(({ level, chips }) => [level, chips.map((chip) => chip.label).sort()]));
  assert.deepEqual(Object.fromEntries(Object.entries(labels(p)).map(([tier, list]) => [tier, list.sort()])), board);
});

const person = { user_id: 'a', relationship: 'Owner', display_name: 'Olive' };
const other = { user_id: 'b', relationship: 'Co-buyer', display_name: 'Casey' };
const priorities = pick(buy({ budget: { value: '600000', tier: 'must' } }), 'features', 'Fireplace', 'must');
const home = { id: 'h', price: '575000', checks: {}, ratings: {} };
const context = { people: [person, other], priorities: [{ user_id: 'a', priorities }], states: [{ home_id: 'h', user_id: 'a', checks: { 'features:Fireplace': 'no' }, ratings: {} }, { home_id: 'h', user_id: 'b', checks: { 'features:Fireplace': true }, ratings: {} }] };

test('a buyer’s Match uses their own answers, never the shared home alone or the other buyer’s', () => {
  assert.equal(computeMatch(home, priorities).pct, 100, 'what the Realtor card used to show');
  assert.equal(buyerMatch(context, home, person).match.pct, 50);
  assert.equal(homeForBuyer(context, home, other).checks['features:Fireplace'], true);
  assert.deepEqual(buyerMatch(context, home, other), { match: null, status: 'no_preferences' });
});

test('every Realtor view scores through the one per-buyer reading, with names', () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  for (const path of ['src/components/RealtorWorkspace.jsx', 'src/app/(app)/people/[searchId]/compare/page.js', 'src/app/(app)/people/[searchId]/homes/[homeId]/page.js']) {
    const source = read(path);
    assert.match(source, /buyerMatch\(context, home, /, path);
    assert.doesNotMatch(source, /computeMatch\(/, path);
  }
});
