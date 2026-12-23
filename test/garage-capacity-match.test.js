// Minimum garage spaces (docs/garage-capacity-match.md): the capacity reading,
// individual Match scoring, garage presence counted once, the Home Discovery
// essential, and backward compatibility. The co-buyer Compare parity half is
// garage-capacity-match-db.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { garageCapacityAnswer, garageCapacityReading } from '../src/lib/homeFactCriteria.js';
import { computeMatch, garageCriterionSubsumed } from '../src/lib/matching.js';
import { GARAGE_SPACES_MIN_DEFAULT_TIER, normalizePriorities } from '../src/lib/constants.js';
import { addCriterion, setGaragePreference } from '../src/lib/searchProfile.js';
import { prioritiesForExplicitSave } from '../src/lib/searchIntent.js';
import {
  createHomeDiscoveryDraft, planHomeDiscoveryConfirmation, rebaseHomeDiscoveryDraft, relaxFirmRequirement, resolveConfirmationConflict,
  searchEssentialsView, selectPreset, setSearchEssential,
} from '../src/lib/homeDiscoveryDraft.js';
import { homeDiscoveryV9Enabled } from '../src/lib/featureFlags.js';

const ROOT = new URL('../', import.meta.url);
const purchase = () => normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });
const withCapacity = (priorities, value, tier) => normalizePriorities({ ...priorities, garageSpacesMin: { value, tier } });
const withGarage = (priorities, tier, preference = null) => {
  const next = addCriterion(priorities, { categoryKey: 'exterior', label: 'Garage', kind: 'check' }, tier);
  return preference ? setGaragePreference(next, preference) : next;
};
const line = (match, key) => match?.allSelected.find((criterion) => criterion.key === key) || null;
const home = (facts) => ({ checks: {}, ratings: {}, ...facts });

/* --------------------------------- reading --------------------------------- */

test('capacity reading: counts, confirmed zero, lower bounds, contradictions and Unknown', () => {
  const cases = [
    [{ garageSpaces: '2' }, { spaces: 2, atLeast: false }],
    [{ garageSpaces: '2 car' }, { spaces: 2, atLeast: false }],
    [{ garageSpaces: '2.5' }, { spaces: 2.5, atLeast: false }],
    [{ garageSpaces: '3+' }, { spaces: 3, atLeast: true }],
    [{ garageSpaces: '2 or more' }, { spaces: 2, atLeast: true }],
    [{ garageSpaces: '0' }, { spaces: 0, atLeast: false }],
    [{ garageSpaces: 'none' }, { spaces: 0, atLeast: false }],
    [{ garageType: 'none' }, { spaces: 0, atLeast: false }],
    [{ garageType: 'none', garageSpaces: '0' }, { spaces: 0, atLeast: false }],
    [{ garageType: 'attached', garageSpaces: '2' }, { spaces: 2, atLeast: false }],
    // Unknown: nothing recorded, a type without a count (never inferred), text that is not one count, contradictions.
    [{}, null],
    [{ garageType: 'attached' }, null],
    [{ garageType: 'detached', garageSpaces: '' }, null],
    [{ garageSpaces: 'Attached' }, null],
    [{ garageSpaces: '1-2' }, null],
    [{ garageSpaces: 'No garage, 2 carport' }, null],
    [{ garageType: 'none', garageSpaces: '2' }, null],
    [{ garageType: 'attached', garageSpaces: '0' }, null],
  ];
  for (const [facts, expected] of cases) assert.deepEqual(garageCapacityReading(facts), expected, JSON.stringify(facts));
  assert.equal(garageCapacityAnswer({ garageSpaces: '3+' }, 4), undefined, 'a lower bound below the minimum is Unknown, not a miss');
  assert.equal(garageCapacityAnswer({ garageSpaces: '3+' }, 3), true);
  assert.equal(garageCapacityAnswer({ garageType: 'none' }, 1), 'no');
  assert.equal(garageCapacityAnswer({ garageSpaces: '2' }, 0), undefined, 'no minimum, no answer');
});

/* ---------------------------------- scoring ---------------------------------- */

test('scoring: exact and above meet it, below misses with partial credit, confirmed zero scores 0, Unknown stays Unknown', () => {
  const priorities = withCapacity(purchase(), '2', 'must');
  const score = (facts) => {
    const match = computeMatch(home(facts), priorities);
    const criterion = line(match, 'garageSpacesMin');
    return [criterion.evaluated, criterion.met, criterion.score, match.pct, criterion.detail];
  };
  assert.deepEqual(score({ garageSpaces: '2' }), [true, true, 1, 100, '2 garage spaces']);
  assert.deepEqual(score({ garageSpaces: '3' }), [true, true, 1, 100, '3 garage spaces']);
  assert.deepEqual(score({ garageSpaces: '1' }), [true, false, 0.5, 50, '1 garage space of 2 wanted']);
  assert.deepEqual(score({ garageSpaces: '0' }), [true, false, 0, 0, 'No garage (wanted 2+ spaces)']);
  assert.deepEqual(score({ garageType: 'none' }), [true, false, 0, 0, 'No garage (wanted 2+ spaces)']);
  assert.deepEqual(score({}), [false, null, null, null, 'Not evaluated yet']);
  assert.deepEqual(score({ garageType: 'attached' }), [false, null, null, null, 'Not evaluated yet'], 'a garage of unknown size is Unknown, not a miss');
  assert.deepEqual(score({ garageSpaces: '3+' }), [true, true, 1, 100, '3+ garage spaces']);
  const four = computeMatch(home({ garageSpaces: '3+' }), withCapacity(purchase(), '4', 'must'));
  assert.equal(line(four, 'garageSpacesMin').evaluated, false);
  // A missed Must Have is reported like any other.
  assert.deepEqual(computeMatch(home({ garageSpaces: '1' }), priorities).missing.map((c) => c.key), ['garageSpacesMin']);
});

test('scoring: the requirement exists only with a positive number at a selected level', () => {
  for (const requirement of [{ value: '', tier: 'must' }, { value: '2', tier: 'dontcare' }, { value: '0', tier: 'must' }, { value: 'two', tier: 'must' }, { value: '2', tier: 'bogus' }]) {
    assert.equal(computeMatch(home({ garageSpaces: '1' }), normalizePriorities({ ...purchase(), garageSpacesMin: requirement })), null, JSON.stringify(requirement));
  }
});

/* ---------------------------- overlapping garage criteria ---------------------------- */

test('overlap: an Any Garage no more important than the capacity is counted once; a more important one keeps its line', () => {
  // Garage (Any) Important + at least 2 spaces Must Have: one requirement, counted once.
  const once = withCapacity(withGarage(purchase(), 'important'), '2', 'must');
  assert.equal(garageCriterionSubsumed(once, 'important'), true);
  let match = computeMatch(home({ garageSpaces: '1', garageType: 'attached' }), once);
  assert.deepEqual(match.allSelected.map((c) => c.key), ['garageSpacesMin']);
  assert.equal(match.selectedCount, 1);
  match = computeMatch(home({ garageType: 'none' }), once);
  assert.deepEqual([match.selectedCount, match.pct], [1, 0], 'no garage is penalized once, not twice');
  // Same level: still one.
  assert.equal(computeMatch(home({ garageSpaces: '2' }), withCapacity(withGarage(purchase(), 'nice'), '2', 'nice')).selectedCount, 1);
  // A garage is essential, its size only nice: both stated wishes are scored, each at its own level.
  const both = withCapacity(withGarage(purchase(), 'must'), '3', 'nice');
  match = computeMatch(home({ garageSpaces: '2', garageType: 'attached' }), both);
  assert.deepEqual(match.allSelected.map((c) => [c.key, c.tier, c.met]), [['garageSpacesMin', 'nice', false], ['exterior:Garage', 'must', true]]);
  assert.equal(match.missing.length, 0, 'a 2-car garage never fails the Must Have "a garage"');
  // Without a capacity minimum, Garage is exactly as before.
  match = computeMatch(home({ garageSpaces: '2' }), withGarage(purchase(), 'important'));
  assert.deepEqual(match.allSelected.map((c) => [c.key, c.met]), [['exterior:Garage', true]]);
});

test('overlap: Attached / Detached keeps its type semantics beside a capacity minimum', () => {
  const priorities = withCapacity(withGarage(purchase(), 'important', 'attached'), '2', 'must');
  assert.equal(garageCriterionSubsumed(priorities, 'important'), false);
  const read = (facts) => computeMatch(home(facts), priorities).allSelected.map((c) => [c.key, c.met ?? null]);
  assert.deepEqual(read({ garageType: 'attached', garageSpaces: '2' }), [['garageSpacesMin', true], ['exterior:Garage', true]]);
  assert.deepEqual(read({ garageType: 'detached', garageSpaces: '2' }), [['garageSpacesMin', true], ['exterior:Garage', false]], 'the other type is still a miss');
  assert.deepEqual(read({ garageSpaces: '2' }), [['garageSpacesMin', true], ['exterior:Garage', null]], 'a count with no type: type Unknown');
  assert.deepEqual(read({ garageType: 'attached' }), [['garageSpacesMin', null], ['exterior:Garage', true]], 'a type with no count: capacity Unknown');
  // The buyer's own Yes / No for Garage still wins over the fact, as before.
  const own = computeMatch(home({ garageType: 'detached', garageSpaces: '2', checks: { 'exterior:Garage': true } }), priorities);
  assert.equal(line(own, 'exterior:Garage').met, true);
});

/* -------------------------- backward compatibility, flag off -------------------------- */

test('compatibility: existing documents gain no key, save unchanged and score exactly as before', () => {
  const existing = withGarage(purchase(), 'must', 'detached');
  assert.equal(Object.hasOwn(normalizePriorities(existing), 'garageSpacesMin'), false);
  assert.equal(Object.hasOwn(prioritiesForExplicitSave(normalizePriorities(existing)), 'garageSpacesMin'), false);
  assert.equal(Object.hasOwn(normalizePriorities({}), 'garageSpacesMin'), false);
  assert.equal(Object.hasOwn(normalizePriorities({ garageSpacesMin: ['2'] }), 'garageSpacesMin'), false, 'a malformed value is dropped');
  assert.deepEqual(normalizePriorities({ garageSpacesMin: { value: '2' } }).garageSpacesMin, { value: '2', tier: GARAGE_SPACES_MIN_DEFAULT_TIER });
  for (const facts of [{ garageType: 'detached', garageSpaces: '2' }, { garageType: 'attached' }, { garageSpaces: '0' }, {}]) {
    const match = computeMatch(home(facts), existing);
    assert.deepEqual(match.allSelected.map((c) => c.key), ['exterior:Garage'], JSON.stringify(facts));
  }
});

test('flag off: the feature flag stays off and nothing outside Discovery writes a garage capacity minimum', () => {
  assert.equal(homeDiscoveryV9Enabled({}), false);
  const files = [];
  const walk = (dir) => readdirSync(dir).forEach((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path); else if (/\.(js|jsx)$/.test(name)) files.push(path);
  });
  walk(new URL('src/app', ROOT).pathname);
  walk(new URL('src/components', ROOT).pathname);
  // Only Discovery Step 1 (behind FLH_HOME_DISCOVERY_V9) sets it, through the
  // draft's setSearchEssential; the dev preview's returning-buyer fixture
  // shows a confirmed value, as does the Home Profile preview's (work
  // package C; its edits go through the same setSearchEssential). Nothing
  // writes it to confirmed preferences outside those flag-gated paths.
  const readers = files.filter((file) => readFileSync(file, 'utf8').includes('garageSpacesMin')).map((file) => file.slice(file.indexOf('src/')));
  assert.deepEqual(readers.sort(), ['src/components/discovery/DiscoveryPreview.jsx', 'src/components/discovery/SearchEssentialsScreen.jsx', 'src/components/profile/ProfilePreview.jsx']);
  assert.match(readFileSync(new URL('src/lib/homeDiscoveryFlow.js', ROOT), 'utf8'), /field: 'garageSpacesMin', label: 'Minimum garage capacity'/);
});

/* ------------------------------- Home Discovery essential ------------------------------- */

test('discovery: an older draft’s firm is Must Have, a new number is Important, unanswered writes nothing, never inferred', () => {
  const draft = createHomeDiscoveryDraft(null);
  const firm = planHomeDiscoveryConfirmation(setSearchEssential(draft, 'garageSpacesMin', { value: '2', firm: true }), null).priorities;
  assert.deepEqual(firm.garageSpacesMin, { value: '2', tier: 'must' });
  const flexible = planHomeDiscoveryConfirmation(setSearchEssential(draft, 'garageSpacesMin', { value: '2' }), null).priorities;
  assert.deepEqual(flexible.garageSpacesMin, { value: '2', tier: 'important' }, 'a new number is Important until the buyer marks it in Step 3');
  const unanswered = planHomeDiscoveryConfirmation(setSearchEssential(draft, 'garageSpacesMin', { firm: true }), null).priorities;
  assert.equal(Object.hasOwn(unanswered, 'garageSpacesMin'), false, 'firm without a number, or skipped: no requirement');
  // Garage presets, attached or detached, never imply a capacity.
  const presets = planHomeDiscoveryConfirmation(selectPreset(selectPreset(draft, 'additional.attached-garage'), 'additional.detached-garage'), null).priorities;
  assert.equal(Object.hasOwn(presets, 'garageSpacesMin'), false);
  assert.equal(searchEssentialsView(draft, null).find((entry) => entry.field === 'garageSpacesMin').value, '');
});

test('discovery: existing buyers keep everything; a confirmed Must Have minimum is relaxed only explicitly', () => {
  let confirmed = withCapacity(withGarage(purchase(), 'important', 'attached'), '2', 'must');
  confirmed = { ...confirmed, budget: { value: '600000', tier: 'important' } };
  const draft = createHomeDiscoveryDraft(confirmed);
  assert.deepEqual(searchEssentialsView(draft, confirmed).find((entry) => entry.field === 'garageSpacesMin'), { field: 'garageSpacesMin', label: 'Garage spaces', value: '2', tier: 'must' });
  assert.deepEqual(planHomeDiscoveryConfirmation(draft, confirmed).priorities, prioritiesForExplicitSave(normalizePriorities(confirmed)), 'untouched: nothing changes');
  assert.deepEqual(planHomeDiscoveryConfirmation(setSearchEssential(draft, 'garageSpacesMin', { value: '3', firm: false }), confirmed).priorities.garageSpacesMin, { value: '3', tier: 'must' });
  assert.deepEqual(planHomeDiscoveryConfirmation(relaxFirmRequirement(draft, 'garageSpacesMin'), confirmed).priorities.garageSpacesMin, { value: '2', tier: 'important' });
  const cleared = planHomeDiscoveryConfirmation(setSearchEssential(draft, 'garageSpacesMin', { value: '' }), confirmed).priorities;
  assert.equal(computeMatch(home({ garageSpaces: '1' }), normalizePriorities(cleared)).allSelected.some((c) => c.key === 'garageSpacesMin'), false, 'cleared: no requirement');
  // Everything else is preserved.
  assert.equal(cleared.exterior.garagePreference, 'attached');
  assert.equal(cleared.exterior.tiers.Garage, 'important');
});

test('discovery: a competing garage capacity edit is a conflict the buyer resolves', () => {
  const started = purchase();
  const draft = setSearchEssential(createHomeDiscoveryDraft(started), 'garageSpacesMin', { value: '2', firm: true });
  const meanwhile = withCapacity(started, '3', 'nice');
  const { conflicts } = planHomeDiscoveryConfirmation(rebaseHomeDiscoveryDraft(draft, meanwhile), meanwhile);
  assert.deepEqual(conflicts.map((c) => [c.id, c.before, c.current, c.discovery]), [[
    'essential:garageSpacesMin', { value: '', tier: GARAGE_SPACES_MIN_DEFAULT_TIER }, { value: '3', tier: 'nice' }, { value: '2', tier: 'must' },
  ]]);
  const kept = resolveConfirmationConflict(draft, 'essential:garageSpacesMin', 'keep_current', meanwhile);
  assert.deepEqual(planHomeDiscoveryConfirmation(kept, meanwhile).priorities.garageSpacesMin, { value: '3', tier: 'nice' });
});
