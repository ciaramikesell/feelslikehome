// Home Discovery V9.0 — private drafts and the Home Collection (pure rules).
// docs/home-discovery-v9/drafts-and-collection.md. The real-Postgres half
// (persistence, privacy, atomic confirmation) is home-discovery-v9-drafts-db.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

import {
  addCustomFeature, createHomeDiscoveryDraft, deselectPreset, DRAFT_ERRORS, FRESH_PICKS, homeCollectionView,
  isCollectionItemChanged, lastRemovedItem, MAX_UNDO, moveCollectionItem, neighborhoodView, normalizeHomeDiscoveryDraft,
  planHomeDiscoveryConfirmation, presetSelectionsForStep, rebaseHomeDiscoveryDraft, removeCollectionItem, searchEssentialsView,
  selectPreset, setDiscoveryAnswers, setDiscoveryStep, setImportantDestinations, setNearbyAmenities, setNeighborhoodPreference,
  setSearchAreas, setSearchEssential, undoCollectionRemoval,
} from '../src/lib/homeDiscoveryDraft.js';
import { HOME_DISCOVERY_PRESETS, presetIdentityKey } from '../src/lib/homeDiscoveryCatalog.js';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion, setGaragePreference } from '../src/lib/searchProfile.js';
import { homeDiscoveryV9Enabled } from '../src/lib/featureFlags.js';

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');

// Applies operations in order: (draft) => draft.
const apply = (draft, ...ops) => ops.reduce((next, op) => op(next), draft);
const buckets = (draft) => Object.fromEntries(homeCollectionView(draft).map((bucket) => [bucket.key, bucket.items.map((item) => item.displayLabel)]));
const tiersOf = (priorities, category) => normalizePriorities(priorities)[category].tiers;
const roundTrip = (draft) => normalizeHomeDiscoveryDraft(JSON.parse(JSON.stringify(draft)));
const throwsCode = (fn, code) => assert.throws(fn, (error) => error.code === code);

// An existing Home to Buy buyer: hand-sorted priorities across levels, a
// garage qualifier, essentials, a neighborhood setting, areas and the grouped
// Home Preferences (home type) that Discovery never asks again.
function existingBuyer() {
  let p = normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy', preferredPropertyTypes: { values: ['house'], tier: 'important' } });
  p = addCriterion(p, { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, 'must');
  p = addCriterion(p, { categoryKey: 'features', label: 'Home office', kind: 'check' }, 'nice');
  p = addCriterion(p, { categoryKey: 'exterior', label: 'Garage', kind: 'check' }, 'important');
  p = setGaragePreference(p, 'attached');
  p = addCriterion(p, { categoryKey: 'features', label: 'Large Windows', kind: 'check', source: 'custom' }, 'important');
  p = addCriterion(p, { categoryKey: 'location', label: 'Cul-de-Sac', kind: 'check' }, 'nice');
  p = { ...p, budget: { value: '600000', tier: 'important' }, bedsMin: { value: '3', tier: 'must' }, searchAreas: [{ placeId: 'p1', name: 'Ferndale', secondary: 'MI', type: 'city', source: 'google_places' }] };
  // A retired built-in stays in history and is never brought into Discovery.
  p = { ...p, features: { ...p.features, tiers: { ...p.features.tiers, Pantry: 'important' } } };
  return JSON.parse(JSON.stringify(p));
}

/* -------------------------- creation, persistence, resume -------------------------- */

test('draft: a new buyer starts with an empty collection on Screen 1', () => {
  const draft = createHomeDiscoveryDraft(null);
  assert.deepEqual(buckets(draft), { fresh_picks: [], must: [], important: [], nice: [] });
  assert.equal(draft.progress.step, 1);
  assert.deepEqual(draft.essentials, {});
  assert.deepEqual(draft.location, { neighborhood: {} });
});

test('draft: an existing buyer’s confirmed priorities appear already sorted (property features only)', () => {
  const draft = createHomeDiscoveryDraft(existingBuyer());
  assert.deepEqual(buckets(draft), { fresh_picks: [], must: ['Fireplace'], important: ['Large Windows', 'Garage'], nice: ['Home office'] });
  assert.ok(Object.values(draft.collection).every((item) => item.origin === 'confirmed' && !isCollectionItemChanged(item)));
  assert.equal(draft.collection['features:Pantry'], undefined, 'retired built-ins are not offered back');
  assert.equal(draft.collection['location:Cul-de-Sac'], undefined, 'neighborhood settings live apart from the collection');
  assert.deepEqual(draft.collection['exterior:Garage'].garageTypes, ['attached']);
});

test('draft: it survives storage unchanged, and a stored draft is read defensively', () => {
  const draft = apply(createHomeDiscoveryDraft(existingBuyer()),
    (d) => selectPreset(d, 'kitchen.walk-in-pantry'), (d) => moveCollectionItem(d, 'features:Fireplace', 'nice'),
    (d) => addCustomFeature(d, 'Sunroom'), (d) => removeCollectionItem(d, 'features:Home office'),
    (d) => setSearchEssential(d, 'budget', { value: '650,000', firm: true }), (d) => setDiscoveryStep(d, 4));
  assert.deepEqual(roundTrip(draft), draft);
  const tampered = JSON.parse(JSON.stringify(draft));
  tampered.collection['features:Bogus'] = { key: 'features:Other', categoryKey: 'features', label: 'Bogus', bucket: 'must' };
  tampered.collection['location:Cul-de-Sac'] = { key: 'location:Cul-de-Sac', categoryKey: 'location', label: 'Cul-de-Sac', bucket: 'must' };
  tampered.essentials.budget.value = 'lots';
  tampered.progress.step = 99;
  tampered.unexpected = { anything: true };
  const read = normalizeHomeDiscoveryDraft(tampered);
  assert.equal(read.collection['features:Bogus'], undefined);
  assert.equal(read.collection['location:Cul-de-Sac'], undefined);
  assert.deepEqual(read.essentials.budget, { firm: true });
  assert.equal(read.progress.step, 1);
  assert.equal(read.unexpected, undefined);
  assert.deepEqual(normalizeHomeDiscoveryDraft(null), createHomeDiscoveryDraft(null));
});

test('draft: progress records the current and visited screens; answers stay presentation only', () => {
  let draft = apply(createHomeDiscoveryDraft(null), (d) => setDiscoveryStep(d, 3), (d) => setDiscoveryStep(d, 2));
  assert.deepEqual(draft.progress, { step: 2, visited: [1, 2, 3] });
  throwsCode(() => setDiscoveryStep(draft, 8), DRAFT_ERRORS.INVALID_VALUE);
  draft = setDiscoveryAnswers(draft, { participation: 'with_co_buyer', realtorInvolvement: 'working_with_realtor', other: 'x' });
  assert.deepEqual(draft.answers, { participation: 'with_co_buyer', realtorInvolvement: 'working_with_realtor' });
  const { priorities } = planHomeDiscoveryConfirmation(draft, null);
  assert.ok(!JSON.stringify(priorities).includes('with_co_buyer'), 'answers are never written to preferences');
});

/* ------------------------------- the Home Collection ------------------------------- */

test('collection: a new pick lands in Fresh Picks and revisiting its screen shows it', () => {
  const draft = apply(createHomeDiscoveryDraft(null), (d) => selectPreset(d, 'kitchen.peninsula-island'), (d) => selectPreset(d, 'kitchen.walk-in-pantry'));
  assert.deepEqual(buckets(draft).fresh_picks, ['Peninsula / island', 'Walk-in pantry']);
  const screen = presetSelectionsForStep(roundTrip(draft), 3);
  assert.deepEqual(screen.filter((entry) => entry.selected).map((entry) => [entry.id, entry.bucket]),
    [['kitchen.peninsula-island', FRESH_PICKS], ['kitchen.walk-in-pantry', FRESH_PICKS]]);
  assert.equal(screen.find((entry) => entry.id === 'lifestyle.mudroom').available, false);
  // Selecting again is a no-op.
  assert.deepEqual(selectPreset(draft, 'kitchen.peninsula-island'), draft);
});

test('collection: moving between levels is optional and reflected everywhere; Fresh Picks is not a destination', () => {
  let draft = apply(createHomeDiscoveryDraft(null), (d) => selectPreset(d, 'outdoor.fenced-yard'), (d) => moveCollectionItem(d, 'exterior:Fenced yard', 'must'));
  assert.deepEqual(buckets(draft).must, ['Fenced yard']);
  assert.equal(presetSelectionsForStep(draft, 5).find((entry) => entry.id === 'outdoor.fenced-yard').bucket, 'must');
  draft = moveCollectionItem(draft, 'exterior:Fenced yard', 'nice');
  assert.deepEqual(buckets(draft).nice, ['Fenced yard']);
  throwsCode(() => moveCollectionItem(draft, 'exterior:Fenced yard', FRESH_PICKS), DRAFT_ERRORS.INVALID_BUCKET);
  throwsCode(() => moveCollectionItem(draft, 'exterior:Fenced yard', 'dontcare'), DRAFT_ERRORS.INVALID_BUCKET);
  throwsCode(() => moveCollectionItem(draft, 'exterior:Pool', 'must'), DRAFT_ERRORS.NOT_IN_COLLECTION);
});

test('collection: deselecting, removing and undoing restore exactly what was there', () => {
  let draft = apply(createHomeDiscoveryDraft(existingBuyer()), (d) => selectPreset(d, 'architectural.high-ceilings'), (d) => moveCollectionItem(d, 'features:High Ceilings', 'nice'));
  draft = deselectPreset(draft, 'architectural.high-ceilings');
  assert.equal(presetSelectionsForStep(draft, 6).find((entry) => entry.id === 'architectural.high-ceilings').selected, false);
  assert.deepEqual(lastRemovedItem(draft), { key: 'features:High Ceilings', label: 'High Ceilings' });
  draft = undoCollectionRemoval(draft);
  assert.deepEqual(buckets(draft).nice, ['Home office', 'High ceilings'], 'undo keeps the level the buyer chose');
  // An accidental removal of an existing priority, undone after a refresh.
  draft = roundTrip(removeCollectionItem(draft, 'features:Fireplace'));
  assert.deepEqual(buckets(draft).must, []);
  draft = undoCollectionRemoval(draft, 'features:Fireplace');
  assert.deepEqual(buckets(draft).must, ['Fireplace']);
  assert.equal(isCollectionItemChanged(draft.collection['features:Fireplace']), false, 'an undone removal is no change at all');
  // Re-selecting a removed existing priority brings it back at its level, not Fresh Picks.
  draft = apply(draft, (d) => removeCollectionItem(d, 'features:Fireplace'), (d) => selectPreset(d, 'architectural.fireplace'));
  assert.deepEqual(buckets(draft).must, ['Fireplace']);
  throwsCode(() => undoCollectionRemoval(createHomeDiscoveryDraft(null)), DRAFT_ERRORS.NOTHING_TO_UNDO);
});

test('collection: the undo window is bounded, but a removed existing priority is always remembered', () => {
  let draft = removeCollectionItem(createHomeDiscoveryDraft(existingBuyer()), 'features:Fireplace');
  for (let index = 0; index < MAX_UNDO + 5; index += 1) {
    draft = apply(draft, (d) => addCustomFeature(d, `Custom ${index}`), (d) => removeCollectionItem(d, `features:Custom ${index}`));
  }
  assert.ok(draft.removed['features:Fireplace'], 'still a pending removal for confirmation');
  assert.equal(Object.values(draft.removed).filter((entry) => entry.item.origin === 'new').length, MAX_UNDO);
  assert.equal(tiersOf(planHomeDiscoveryConfirmation(draft, existingBuyer()).priorities, 'features').Fireplace, 'dontcare');
});

/* ---------------------------- canonical deduplication ---------------------------- */

test('dedupe: typed text that names a catalog feature selects it instead of a duplicate', () => {
  let draft = createHomeDiscoveryDraft(null);
  for (const text of ['Peninsula / island', 'kitchen island', '  KITCHEN   Island. ']) draft = addCustomFeature(draft, text);
  draft = apply(draft, (d) => addCustomFeature(d, 'Hardwood Floors'), (d) => addCustomFeature(d, 'walk-in closet'), (d) => addCustomFeature(d, 'Fire Pit', { categoryKey: 'features' }));
  assert.deepEqual(Object.keys(draft.collection).sort(), ['exterior:Fire Pit', 'features:Hardwood Flooring', 'features:Kitchen Island', 'features:Walk-in Closets']);
  assert.ok(Object.values(draft.collection).every((item) => item.source === 'catalog'));
  // Never a retired identity: Match would silently ignore it.
  assert.equal(draft.collection['features:Hardwood Floors'], undefined);
  assert.equal(draft.collection['features:Walk-In Closet'], undefined);
  // Every preset identity is unique except the one garage criterion.
  const keys = HOME_DISCOVERY_PRESETS.map(presetIdentityKey);
  assert.deepEqual(keys.filter((key, index) => keys.indexOf(key) !== index), ['exterior:Garage']);
});

test('dedupe: a typed duplicate of something already in the collection (or just removed) is not added twice', () => {
  let draft = apply(createHomeDiscoveryDraft(existingBuyer()), (d) => addCustomFeature(d, 'large windows'), (d) => addCustomFeature(d, 'FIREPLACE'));
  assert.equal(Object.keys(draft.collection).length, 4);
  draft = apply(draft, (d) => removeCollectionItem(d, 'features:Large Windows'), (d) => addCustomFeature(d, 'Large Windows'));
  assert.deepEqual(buckets(draft).important, ['Large Windows', 'Garage'], 'restored at its level, still the buyer’s own');
  assert.equal(draft.collection['features:Large Windows'].source, 'custom');
});

test('dedupe: retired identities and contradictory yard choices are refused, never silently stored', () => {
  throwsCode(() => addCustomFeature(createHomeDiscoveryDraft(null), 'Pantry'), DRAFT_ERRORS.RETIRED_IDENTITY);
  const unfenced = addCustomFeature(createHomeDiscoveryDraft(null), 'Unfenced Yard', { categoryKey: 'exterior' });
  assert.ok(unfenced.collection['exterior:Unfenced Yard']);
  throwsCode(() => selectPreset(unfenced, 'outdoor.fenced-yard'), DRAFT_ERRORS.CONFLICTING_CHOICE);
  throwsCode(() => addCustomFeature(createHomeDiscoveryDraft(null), '   '), DRAFT_ERRORS.INVALID_VALUE);
  throwsCode(() => addCustomFeature(createHomeDiscoveryDraft(null), 'Den', { categoryKey: 'location' }), DRAFT_ERRORS.INVALID_VALUE);
});

/* ---------------------------------- garage ---------------------------------- */

test('garage: Attached and Detached are one Garage criterion; both means either is fine', () => {
  let draft = selectPreset(createHomeDiscoveryDraft(null), 'additional.attached-garage');
  assert.deepEqual(homeCollectionView(draft)[0].items.map((item) => item.garagePreference), ['attached']);
  draft = selectPreset(draft, 'additional.detached-garage');
  assert.equal(Object.keys(draft.collection).length, 1);
  assert.equal(homeCollectionView(draft)[0].items[0].garagePreference, 'any');
  let { priorities } = planHomeDiscoveryConfirmation(draft, null);
  assert.equal(priorities.exterior.garagePreference, 'any');
  assert.equal(priorities.exterior.customItems.filter((item) => item.label === 'Garage').length, 1);
  const match = computeMatch({ checks: {}, garageSpaces: '2', garageType: 'detached' }, normalizePriorities(priorities));
  assert.equal(match.allSelected.filter((item) => item.key === 'exterior:Garage').length, 1, 'counted once');

  draft = deselectPreset(draft, 'additional.attached-garage');
  ({ priorities } = planHomeDiscoveryConfirmation(draft, null));
  assert.equal(priorities.exterior.garagePreference, 'detached');
  draft = deselectPreset(draft, 'additional.detached-garage');
  assert.equal(draft.collection['exterior:Garage'], undefined);
  draft = undoCollectionRemoval(draft);
  assert.deepEqual(draft.collection['exterior:Garage'].garageTypes, ['detached']);
  // Typing "Garage" names the criterion, not a type.
  assert.deepEqual(addCustomFeature(createHomeDiscoveryDraft(null), 'garage').collection['exterior:Garage'].garageTypes, ['attached', 'detached']);
});

test('garage: an existing Any garage shows both presets selected; changing the type is a change', () => {
  const confirmed = setGaragePreference(existingBuyer(), 'any');
  let draft = createHomeDiscoveryDraft(confirmed);
  assert.deepEqual(presetSelectionsForStep(draft, 4).filter((entry) => entry.selected).map((entry) => entry.id), ['additional.attached-garage', 'additional.detached-garage']);
  assert.deepEqual(planHomeDiscoveryConfirmation(draft, confirmed).changes, []);
  draft = deselectPreset(draft, 'additional.detached-garage');
  const plan = planHomeDiscoveryConfirmation(draft, confirmed);
  assert.equal(plan.priorities.exterior.garagePreference, 'attached');
  assert.equal(tiersOf(plan.priorities, 'exterior').Garage, 'important', 'its level is untouched');
});

/* ---------------------------------- Mudroom gate ---------------------------------- */

test('mudroom: stays gated — not selectable, not addable by typing, but an existing choice is kept', () => {
  throwsCode(() => selectPreset(createHomeDiscoveryDraft(null), 'lifestyle.mudroom'), DRAFT_ERRORS.GATED);
  throwsCode(() => addCustomFeature(createHomeDiscoveryDraft(null), 'Mudroom'), DRAFT_ERRORS.GATED);
  throwsCode(() => addCustomFeature(createHomeDiscoveryDraft(null), 'mud room'.replace(' ', '')), DRAFT_ERRORS.GATED);
  const confirmed = addCriterion(existingBuyer(), { categoryKey: 'features', label: 'Mudroom', kind: 'check' }, 'nice');
  const draft = selectPreset(createHomeDiscoveryDraft(confirmed), 'kitchen.walk-in-pantry');
  assert.ok(draft.collection['features:Mudroom'], 'an existing Mudroom priority is shown, not dropped');
  assert.equal(tiersOf(planHomeDiscoveryConfirmation(draft, confirmed).priorities, 'features').Mudroom, 'nice');
});

/* ----------------------------------- custom ----------------------------------- */

test('custom: kept exactly as typed, never interpreted, and Important only by the unsorted default', () => {
  const draft = apply(createHomeDiscoveryDraft(null),
    (d) => addCustomFeature(d, '  Sunroom with   skylights! '), (d) => addCustomFeature(d, 'Room for a pottery wheel', { categoryKey: 'exterior' }),
    (d) => moveCollectionItem(d, 'exterior:Room for a pottery wheel', 'nice'));
  assert.deepEqual(Object.keys(draft.collection), ['features:Sunroom with skylights!', 'exterior:Room for a pottery wheel']);
  const { priorities } = planHomeDiscoveryConfirmation(draft, null);
  assert.deepEqual(priorities.features.customItems, [{ label: 'Sunroom with skylights!', kind: 'check', source: 'custom' }]);
  assert.equal(priorities.features.tiers['Sunroom with skylights!'], 'important');
  assert.equal(priorities.exterior.tiers['Room for a pottery wheel'], 'nice');
  // Nothing else was inferred from them.
  assert.deepEqual(Object.keys(priorities.features.tiers), ['Sunroom with skylights!']);
  assert.deepEqual(Object.keys(priorities.exterior.tiers), ['Room for a pottery wheel']);
  const match = computeMatch({ checks: {} }, normalizePriorities(priorities));
  assert.deepEqual(match.allSelected.map((item) => [item.key, item.evaluated]), [['features:Sunroom with skylights!', false], ['exterior:Room for a pottery wheel', false]], 'Unknown, never No');
});

/* --------------------------------- confirmation --------------------------------- */

test('confirm: Fresh Picks become Important, explicit levels are kept, firm numbers are Must Have', () => {
  const draft = apply(createHomeDiscoveryDraft(null),
    (d) => selectPreset(d, 'kitchen.walk-in-pantry'), (d) => selectPreset(d, 'outdoor.swimming-pool'), (d) => moveCollectionItem(d, 'exterior:Pool', 'nice'),
    (d) => selectPreset(d, 'functionality.main-floor-bedroom'), (d) => moveCollectionItem(d, 'features:First-Floor Bedroom', 'must'),
    (d) => setSearchEssential(d, 'budget', { value: '$650,000', firm: true }), (d) => setSearchEssential(d, 'bedsMin', { value: '3' }),
    (d) => setSearchEssential(d, 'bathsMin', { value: '2.5', firm: false }));
  const { priorities, changes } = planHomeDiscoveryConfirmation(draft, null);
  assert.equal(priorities.searchType, 'purchase');
  assert.equal(priorities.onboardingSearchType, 'home_buy');
  assert.deepEqual(tiersOf(priorities, 'features'), { 'Walk-in Pantry': 'important', 'First-Floor Bedroom': 'must' });
  assert.deepEqual(tiersOf(priorities, 'exterior'), { Pool: 'nice' });
  assert.deepEqual(priorities.budget, { value: '650000', tier: 'must' });
  assert.deepEqual(priorities.bedsMin, { value: '3', tier: 'important' }, 'not firm: the existing level is kept');
  assert.deepEqual(priorities.bathsMin, { value: '2.5', tier: 'nice' });
  assert.equal(changes.length, 6);
  // Removed questions are not reintroduced.
  assert.deepEqual(priorities.preferredPropertyTypes.values, []);
  assert.deepEqual(priorities.homeLayout.values, []);
});

test('confirm: skipped questions and unselected features never become preferences, negative or otherwise', () => {
  const confirmed = existingBuyer();
  const untouched = createHomeDiscoveryDraft(confirmed);
  const plan = planHomeDiscoveryConfirmation(untouched, confirmed);
  assert.deepEqual(plan.changes, []);
  assert.deepEqual(plan.priorities, normalizePriorities(confirmed), 'confirming an untouched draft changes nothing');
  const fresh = planHomeDiscoveryConfirmation(selectPreset(createHomeDiscoveryDraft(null), 'outdoor.patio-deck'), null).priorities;
  for (const category of ['features', 'exterior', 'location']) {
    const tiers = Object.entries(fresh[category].tiers);
    assert.ok(tiers.every(([label, tier]) => label === 'Patio / deck' && tier === 'important'), `${category}: only the one pick`);
  }
  assert.deepEqual([fresh.budget, fresh.bedsMin, fresh.lotSizeTarget], [{ value: '', tier: 'important' }, { value: '', tier: 'important' }, { value: '', tier: 'dontcare' }]);
});

test('confirm: existing priorities are preserved unless the buyer explicitly changed them', () => {
  const confirmed = existingBuyer();
  const draft = apply(createHomeDiscoveryDraft(confirmed),
    (d) => selectPreset(d, 'architectural.fireplace'), // already Must Have: a no-op
    (d) => moveCollectionItem(d, 'features:Home office', 'must'),
    (d) => removeCollectionItem(d, 'features:Large Windows'),
    (d) => selectPreset(d, 'outdoor.gardening-space'));
  const { priorities, changes } = planHomeDiscoveryConfirmation(draft, confirmed);
  assert.deepEqual(tiersOf(priorities, 'features'), { Fireplace: 'must', 'Home office': 'must', 'Large Windows': 'dontcare', Pantry: 'important' });
  assert.deepEqual(tiersOf(priorities, 'exterior'), { Garage: 'important', 'Garden Space': 'important' });
  assert.equal(priorities.exterior.garagePreference, 'attached');
  assert.deepEqual(tiersOf(priorities, 'location'), { 'Cul-de-Sac': 'nice' });
  assert.deepEqual([priorities.budget, priorities.bedsMin], [confirmed.budget, confirmed.bedsMin]);
  assert.deepEqual(priorities.searchAreas, confirmed.searchAreas);
  assert.deepEqual(priorities.preferredPropertyTypes, confirmed.preferredPropertyTypes);
  assert.ok(priorities.features.customItems.some((item) => item.label === 'Large Windows' && item.source === 'custom'), 'a removed priority keeps its identity for history');
  assert.deepEqual(changes.map((change) => [change.key, change.from, change.to]),
    [['features:Home office', 'nice', 'must'], ['exterior:Garden Space', null, 'important'], ['features:Large Windows', 'important', null]]);
});

test('confirm: an unsorted pick of something already confirmed keeps its level', () => {
  // My Search made Pool a Must Have after this draft picked it as a Fresh Pick.
  const draft = selectPreset(createHomeDiscoveryDraft(existingBuyer()), 'outdoor.swimming-pool');
  const confirmedNow = addCriterion(existingBuyer(), { categoryKey: 'exterior', label: 'Pool', kind: 'check' }, 'must');
  assert.equal(tiersOf(planHomeDiscoveryConfirmation(draft, confirmedNow).priorities, 'exterior').Pool, 'must');
  // An explicit sort is the buyer's choice and applies.
  assert.equal(tiersOf(planHomeDiscoveryConfirmation(moveCollectionItem(draft, 'exterior:Pool', 'nice'), confirmedNow).priorities, 'exterior').Pool, 'nice');
});

test('confirm: firm requirements — only with a number; releasing one returns it to Important', () => {
  const confirmed = existingBuyer();
  let draft = apply(createHomeDiscoveryDraft(confirmed), (d) => setSearchEssential(d, 'sqftTarget', { firm: true }), (d) => setSearchEssential(d, 'bedsMin', { firm: false }));
  let { priorities } = planHomeDiscoveryConfirmation(draft, confirmed);
  assert.deepEqual(priorities.sqftTarget, { value: '', tier: 'nice' }, 'a firm requirement needs a number');
  assert.deepEqual(priorities.bedsMin, { value: '3', tier: 'important' });
  draft = setSearchEssential(draft, 'budget', { value: '' });
  ({ priorities } = planHomeDiscoveryConfirmation(draft, confirmed));
  assert.deepEqual(priorities.budget, { value: '', tier: 'important' }, 'an explicit clear');
  throwsCode(() => setSearchEssential(draft, 'budget', { value: '-5' }), DRAFT_ERRORS.INVALID_VALUE);
  throwsCode(() => setSearchEssential(draft, 'bedsMin', { value: '2.5' }), DRAFT_ERRORS.INVALID_VALUE);
  throwsCode(() => setSearchEssential(draft, 'homeLayout', { value: '1' }), DRAFT_ERRORS.INVALID_VALUE);
  assert.deepEqual(searchEssentialsView(draft, confirmed).map((entry) => [entry.field, entry.value, entry.firm]),
    [['budget', '', false], ['bedsMin', '3', false], ['bathsMin', '', false], ['sqftTarget', '', true], ['lotSizeTarget', '', false]]);
});

test('confirm: idempotent — confirming the same draft again adds nothing and duplicates nothing', () => {
  const confirmed = existingBuyer();
  const draft = apply(createHomeDiscoveryDraft(confirmed), (d) => selectPreset(d, 'kitchen.countertop-seating'), (d) => addCustomFeature(d, 'Sunroom'),
    (d) => selectPreset(d, 'additional.detached-garage'), (d) => setNeighborhoodPreference(d, 'Sidewalks', { selected: true }));
  const first = planHomeDiscoveryConfirmation(draft, confirmed).priorities;
  const second = planHomeDiscoveryConfirmation(draft, first).priorities;
  assert.deepEqual(second, first);
  for (const category of ['features', 'exterior', 'location']) {
    const labels = first[category].customItems.map((item) => item.label);
    assert.deepEqual(labels, [...new Set(labels)], `${category} has no duplicate criteria`);
  }
  assert.equal(first.exterior.garagePreference, 'any');
});

test('confirm: a stale draft never undoes an edit made elsewhere, and reports what it overrides', () => {
  const started = existingBuyer();
  const draft = apply(createHomeDiscoveryDraft(started), (d) => moveCollectionItem(d, 'features:Home office', 'important'));
  // Meanwhile, in My Search: Fireplace (untouched in Discovery) → Nice, Home office → Must.
  const meanwhile = addCriterion(addCriterion(started, { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, 'nice'), { categoryKey: 'features', label: 'Home office', kind: 'check' }, 'must');
  const { priorities, conflicts } = planHomeDiscoveryConfirmation(draft, meanwhile);
  assert.equal(tiersOf(priorities, 'features').Fireplace, 'nice', 'untouched in Discovery: the later My Search edit stands');
  assert.equal(tiersOf(priorities, 'features')['Home office'], 'important', 'the buyer’s explicit Discovery choice applies');
  assert.deepEqual(conflicts, [{ key: 'features:Home office', baseTier: 'nice', currentTier: 'must', discoveryTier: 'important' }]);
  // Resuming the draft shows the My Search edit for untouched items.
  const resumed = rebaseHomeDiscoveryDraft(draft, meanwhile);
  assert.deepEqual(buckets(resumed).nice, ['Fireplace']);
  assert.deepEqual(buckets(resumed).important, ['Large Windows', 'Garage', 'Home office']);
});

test('confirm: resuming picks up priorities confirmed elsewhere and drops ones removed elsewhere', () => {
  const started = existingBuyer();
  const draft = apply(createHomeDiscoveryDraft(started), (d) => selectPreset(d, 'outdoor.swimming-pool'));
  let meanwhile = addCriterion(started, { categoryKey: 'exterior', label: 'Pool', kind: 'check' }, 'nice');
  meanwhile = addCriterion(meanwhile, { categoryKey: 'features', label: 'Soaking Tub', kind: 'check' }, 'must');
  meanwhile = addCriterion(meanwhile, { categoryKey: 'features', label: 'Home office', kind: 'check' }, 'dontcare');
  const resumed = rebaseHomeDiscoveryDraft(draft, meanwhile);
  assert.deepEqual(buckets(resumed), { fresh_picks: [], must: ['Fireplace', 'Soaking Tub'], important: ['Large Windows', 'Garage'], nice: ['Swimming pool'] });
  assert.deepEqual(rebaseHomeDiscoveryDraft(resumed, meanwhile), resumed, 'rebasing is stable');
  assert.deepEqual(planHomeDiscoveryConfirmation(resumed, meanwhile).priorities, normalizePriorities(meanwhile));
});

test('confirm: Home Discovery applies to Home to Buy only', () => {
  throwsCode(() => planHomeDiscoveryConfirmation(createHomeDiscoveryDraft(null), { searchType: 'rental', onboardingSearchType: 'home_rent' }), DRAFT_ERRORS.NOT_HOME_BUY);
  assert.equal(planHomeDiscoveryConfirmation(createHomeDiscoveryDraft(null), { searchType: 'buy' }).priorities.searchType, 'purchase');
});

/* --------------------------- neighborhood and location --------------------------- */

test('location: neighborhood settings are separate from the collection and follow the same confirmation rules', () => {
  const confirmed = existingBuyer();
  let draft = apply(createHomeDiscoveryDraft(confirmed),
    (d) => setNeighborhoodPreference(d, 'Sidewalks', { selected: true }), (d) => setNeighborhoodPreference(d, 'Mature Trees', { selected: true, tier: 'must' }),
    (d) => setNeighborhoodPreference(d, 'Cul-de-Sac', { selected: false }, confirmed), (d) => setNeighborhoodPreference(d, 'No HOA', { selected: false }));
  assert.deepEqual(buckets(draft), buckets(createHomeDiscoveryDraft(confirmed)), 'the property-feature collection is untouched');
  const view = Object.fromEntries(neighborhoodView(draft, confirmed).map((entry) => [entry.label, entry.tier]));
  assert.deepEqual([view.Sidewalks, view['Mature Trees'], view['Cul-de-Sac']], [null, 'must', null]);
  const { priorities } = planHomeDiscoveryConfirmation(draft, confirmed);
  assert.deepEqual(tiersOf(priorities, 'location'), { 'Cul-de-Sac': 'dontcare', Sidewalks: 'important', 'Mature Trees': 'must' });
  throwsCode(() => setNeighborhoodPreference(draft, 'Fireplace', { selected: true }), DRAFT_ERRORS.INVALID_VALUE);
  throwsCode(() => setNeighborhoodPreference(draft, 'Sidewalks', { selected: true, tier: 'dontcare' }), DRAFT_ERRORS.INVALID_BUCKET);
  draft = setNeighborhoodPreference(draft, 'Sidewalks', { selected: true, tier: 'nice' });
  assert.equal(tiersOf(planHomeDiscoveryConfirmation(draft, confirmed).priorities, 'location').Sidewalks, 'nice');
});

test('location: areas, amenities and destinations are structured context that Match never reads', () => {
  const confirmed = existingBuyer();
  const draft = apply(createHomeDiscoveryDraft(confirmed),
    (d) => setSearchAreas(d, [{ placeId: 'p2', name: 'Royal Oak', type: 'city' }, { placeId: 'p2', name: 'dup', type: 'city' }, { name: 'no id', type: 'city' }]),
    (d) => setNearbyAmenities(d, [{ key: 'coffee', label: 'Coffee shops' }, { key: 'coffee', label: 'dup' }, { key: '', label: 'x' }]),
    (d) => setImportantDestinations(d, [{ label: 'Work', address: '1 Main St', maxDriveMinutes: 25 }, { label: 'Gym', address: '2 Elm St', maxDriveMinutes: 9999 }, { label: 'No address' }]));
  assert.deepEqual(draft.location.searchAreas.map((area) => area.name), ['Royal Oak']);
  assert.deepEqual(draft.location.nearbyAmenities, [{ key: 'coffee', label: 'Coffee shops' }]);
  assert.deepEqual(draft.location.importantDestinations, [{ label: 'Work', address: '1 Main St', maxDriveMinutes: 25 }, { label: 'Gym', address: '2 Elm St', maxDriveMinutes: null }]);
  assert.equal(Object.keys(draft.collection).length, 4, 'nothing entered the collection');
  const { priorities } = planHomeDiscoveryConfirmation(draft, confirmed);
  assert.deepEqual(priorities.searchAreas.map((area) => area.placeId), ['p2']);
  assert.deepEqual(Object.keys(priorities.discoveryContext), ['nearbyAmenities', 'importantDestinations']);
  const home = { checks: { 'features:Fireplace': true }, price: '500000', beds: '3', garageSpaces: '1', garageType: 'attached' };
  const withoutContext = { ...priorities, searchAreas: confirmed.searchAreas };
  delete withoutContext.discoveryContext;
  assert.deepEqual(computeMatch(home, normalizePriorities(priorities)), computeMatch(home, normalizePriorities(withoutContext)), 'presentation and context never influence Match');
});

/* ---------------------------- Match isolation (pure) ---------------------------- */

test('isolation: building a draft never mutates the confirmed document it started from', () => {
  const confirmed = existingBuyer();
  const snapshot = JSON.stringify(confirmed);
  const draft = apply(createHomeDiscoveryDraft(confirmed), (d) => selectPreset(d, 'outdoor.swimming-pool'), (d) => moveCollectionItem(d, 'features:Fireplace', 'nice'),
    (d) => removeCollectionItem(d, 'features:Home office'), (d) => setSearchEssential(d, 'budget', { value: '1', firm: true }));
  rebaseHomeDiscoveryDraft(draft, confirmed);
  planHomeDiscoveryConfirmation(draft, confirmed);
  assert.equal(JSON.stringify(confirmed), snapshot);
});

/* -------------------------------- release flag -------------------------------- */

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : /\.(?:m?js|jsx)$/.test(name) ? [path] : [];
  });
}

test('flag: off by default, and no page, layout, route or component reaches the Discovery foundations', () => {
  assert.equal(homeDiscoveryV9Enabled({}), false);
  const src = new URL('src/', ROOT).pathname;
  const foundation = ['src/lib/homeDiscoveryCatalog.js', 'src/lib/homeDiscoveryDraft.js', 'src/lib/supabase/homeDiscoveryDrafts.js', 'src/lib/featureFlags.js'];
  const readers = sourceFiles(src).filter((path) => !foundation.some((file) => path.endsWith(file)))
    .filter((path) => /homeDiscoveryDraft|homeDiscoveryDrafts|home_discovery_drafts|_home_discovery_draft|homeDiscoveryCatalog|homeDiscoveryV9Enabled/.test(readFileSync(path, 'utf8')));
  assert.deepEqual(readers, []);
  // Neither foundation module reads the flag or the environment itself.
  for (const file of foundation.slice(1, 3)) assert.ok(!/process\.env|homeDiscoveryV9Enabled|featureFlags/.test(read(file)), file);
  // The live onboarding and Match paths are exactly as before.
  assert.match(read('src/lib/onboardingFlow.js'), /export const CURRENT_ONBOARDING_VERSION = 1;/);
  assert.match(read('src/lib/supabase/collaboration.js'), /from\('search_member_priorities'\)\.select\('priorities'\)/);
});

test('resume: a pick removed in Discovery but confirmed elsewhere since then shows as the existing priority', () => {
  const started = existingBuyer();
  const draft = apply(createHomeDiscoveryDraft(started), (d) => selectPreset(d, 'outdoor.swimming-pool'), (d) => removeCollectionItem(d, 'exterior:Pool'));
  const meanwhile = addCriterion(started, { categoryKey: 'exterior', label: 'Pool', kind: 'check' }, 'nice');
  const resumed = rebaseHomeDiscoveryDraft(draft, meanwhile);
  assert.deepEqual(buckets(resumed).nice, ['Home office', 'Swimming pool']);
  assert.equal(resumed.removed['exterior:Pool'], undefined);
  assert.deepEqual(planHomeDiscoveryConfirmation(resumed, meanwhile).changes, []);
  // A removed confirmed priority stays removed when the draft is resumed.
  const removedConfirmed = rebaseHomeDiscoveryDraft(removeCollectionItem(createHomeDiscoveryDraft(started), 'features:Fireplace'), started);
  assert.deepEqual(buckets(removedConfirmed).must, []);
  assert.equal(tiersOf(planHomeDiscoveryConfirmation(removedConfirmed, started).priorities, 'features').Fireplace, 'dontcare');
});
