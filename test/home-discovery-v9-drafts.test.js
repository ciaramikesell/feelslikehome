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
  planHomeDiscoveryConfirmation, rebaseHomeDiscoveryDraft, removeCollectionItem, searchEssentialsView,
  selectPreset, setDiscoveryAnswers, setDiscoveryStep, setImportantDestinations, setNearbyAmenities, setNeighborhoodPreference,
  discoveryGalleryView, setSearchAreas, setSearchEssential, undoCollectionRemoval, relaxFirmRequirement,
  SEARCH_ESSENTIALS, UNSUPPORTED_ESSENTIALS, setNeighborhoodNoPreference, setAmenitiesNoPreference, resolveConfirmationConflict,
  presetSelected, retiredSelectionsView, adoptCanonicalEquivalent, RETIRED_CANONICAL_EQUIVALENTS, HOME_DISCOVERY_DRAFT_VERSION,
} from '../src/lib/homeDiscoveryDraft.js';
import { BASICS_FEATURE_IDS, HOME_DISCOVERY_PRESETS, homeDiscoveryPreset, presetIdentityKey } from '../src/lib/homeDiscoveryCatalog.js';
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
// The gallery cards, and Step 1's garage, basement and yard, shown as chosen.
const chosen = (draft) => [
  ...discoveryGalleryView(draft).groups.flatMap((group) => group.cards).filter((card) => card.selected).map((card) => card.id),
  ...BASICS_FEATURE_IDS.filter((id) => presetSelected(draft, homeDiscoveryPreset(id))),
];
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
  p = addCriterion(p, { categoryKey: 'location', label: 'Wooded Setting', kind: 'check' }, 'nice');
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
  assert.deepEqual(draft.location, { neighborhood: {}, neighborhoodNoPreference: false, settingsNoPreference: false, amenitiesNoPreference: false });
});

test('draft: an existing buyer’s confirmed priorities appear already sorted (property features only)', () => {
  const draft = createHomeDiscoveryDraft(existingBuyer());
  assert.deepEqual(buckets(draft), { fresh_picks: [], must: ['Fireplace'], important: ['Large Windows', 'Attached garage'], nice: ['Home office'] });
  assert.ok(Object.values(draft.collection).every((item) => item.origin === 'confirmed' && !isCollectionItemChanged(item)));
  assert.equal(draft.collection['features:Pantry'], undefined, 'retired built-ins are not offered back');
  assert.equal(draft.collection['location:Wooded Setting'], undefined, 'neighborhood settings live apart from the collection');
  assert.deepEqual(draft.collection['exterior:Garage'].garageTypes, ['attached']);
});

test('draft: it survives storage unchanged, and a stored draft is read defensively', () => {
  const draft = apply(createHomeDiscoveryDraft(existingBuyer()),
    (d) => selectPreset(d, 'kitchen.walk-in-pantry'), (d) => moveCollectionItem(d, 'features:Fireplace', 'nice'),
    (d) => addCustomFeature(d, 'Sunroom'), (d) => removeCollectionItem(d, 'features:Home office'),
    (d) => setSearchEssential(d, 'budget', { value: '650,000', firm: true }), (d) => setDiscoveryStep(d, 3, 'bonuses'));
  assert.deepEqual(roundTrip(draft), draft);
  const tampered = JSON.parse(JSON.stringify(draft));
  tampered.collection['features:Bogus'] = { key: 'features:Other', categoryKey: 'features', label: 'Bogus', bucket: 'must' };
  tampered.collection['location:Wooded Setting'] = { key: 'location:Wooded Setting', categoryKey: 'location', label: 'Wooded Setting', bucket: 'must' };
  tampered.essentials.budget.value = 'lots';
  tampered.progress.step = 99;
  tampered.unexpected = { anything: true };
  const read = normalizeHomeDiscoveryDraft(tampered);
  assert.equal(read.collection['features:Bogus'], undefined);
  assert.equal(read.collection['location:Wooded Setting'], undefined);
  assert.deepEqual(read.essentials.budget, { firm: true });
  assert.equal(read.progress.step, 1);
  assert.equal(read.unexpected, undefined);
  const { basis: _emptyBasis, ...fromNothing } = normalizeHomeDiscoveryDraft(null);
  const { basis: newBuyerBasis, ...newBuyer } = createHomeDiscoveryDraft(null);
  assert.deepEqual(fromNothing, newBuyer);
  assert.deepEqual(newBuyerBasis.essentials.budget, { value: '', tier: 'important' }, 'a new draft records what Screen 1 started from');
});

test('draft: a draft saved under an earlier numbering resumes at the same question', () => {
  assert.equal(HOME_DISCOVERY_DRAFT_VERSION, 3);
  const stored = (version, step, visited) => ({ ...JSON.parse(JSON.stringify(createHomeDiscoveryDraft(null))), version, progress: { step, visited } });
  const resumed = (version, step, visited) => normalizeHomeDiscoveryDraft(stored(version, step, visited)).progress;
  // Six steps (version 2): essentials and neighborhood are Step 1, the three
  // feature steps are Step 2, and the final review opens Step 3 at its first
  // question, which they have not been asked before.
  assert.deepEqual(resumed(2, 1, [1]), { step: 1, visited: [1] });
  assert.deepEqual(resumed(2, 2, [1, 2]), { step: 1, visited: [1] });
  for (const step of [3, 4, 5]) assert.deepEqual(resumed(2, step, [1, 2, step]), { step: 2, visited: [1, 2] });
  assert.deepEqual(resumed(2, 6, [1, 2, 3, 4, 5, 6]), { step: 3, visited: [1, 2, 3] });
  // Seven screens (version 1).
  assert.deepEqual(resumed(1, 6, [1, 2, 3, 4, 5, 6]), { step: 2, visited: [1, 2] });
  assert.deepEqual(resumed(1, 7, [1, 5, 6, 7]), { step: 3, visited: [1, 2, 3] });
  // Read once, the draft is in the current numbering and stays there.
  const restored = normalizeHomeDiscoveryDraft(stored(2, 6, [6]));
  assert.equal(restored.version, 3);
  assert.deepEqual(roundTrip(restored).progress, { step: 3, visited: [3] });
  assert.equal(normalizeHomeDiscoveryDraft({ ...restored, progress: { step: 4, visited: [4] } }).progress.step, 1);
  throwsCode(() => setDiscoveryStep(restored, 4), DRAFT_ERRORS.INVALID_VALUE);
});

test('draft: progress records the current and visited screens; answers stay presentation only', () => {
  let draft = apply(createHomeDiscoveryDraft(null), (d) => setDiscoveryStep(d, 3), (d) => setDiscoveryStep(d, 2));
  assert.deepEqual(draft.progress, { step: 2, visited: [1, 2, 3] });
  assert.deepEqual(setDiscoveryStep(draft, 3, 'bonuses').progress, { step: 3, visited: [1, 2, 3], part: 'bonuses' });
  throwsCode(() => setDiscoveryStep(draft, 7), DRAFT_ERRORS.INVALID_VALUE);
  draft = setDiscoveryAnswers(draft, { participation: 'with_co_buyer', realtorInvolvement: 'working_with_realtor', other: 'x' });
  assert.deepEqual(draft.answers, { participation: 'with_co_buyer', realtorInvolvement: 'working_with_realtor' });
  const { priorities } = planHomeDiscoveryConfirmation(draft, null);
  assert.ok(!JSON.stringify(priorities).includes('with_co_buyer'), 'answers are never written to preferences');
});

/* ------------------------------- the Home Collection ------------------------------- */

test('collection: a new pick lands in Fresh Picks and revisiting its screen shows it', () => {
  const draft = apply(createHomeDiscoveryDraft(null), (d) => selectPreset(d, 'kitchen.peninsula-island'), (d) => selectPreset(d, 'kitchen.walk-in-pantry'));
  assert.deepEqual(buckets(draft).fresh_picks, ['Island/Peninsula', 'Walk-in pantry']);
  assert.deepEqual(chosen(roundTrip(draft)).sort(), ['kitchen.peninsula-island', 'kitchen.walk-in-pantry']);
  // Selecting again is a no-op.
  assert.deepEqual(selectPreset(draft, 'kitchen.peninsula-island'), draft);
});

test('collection: moving between levels is optional and reflected everywhere; Fresh Picks is not a destination', () => {
  let draft = apply(createHomeDiscoveryDraft(null), (d) => selectPreset(d, 'outdoor.fenced-yard'), (d) => moveCollectionItem(d, 'exterior:Fenced yard', 'must'));
  assert.deepEqual(buckets(draft).must, ['Fenced yard']);
  assert.deepEqual(chosen(draft), ['outdoor.fenced-yard']);
  draft = moveCollectionItem(draft, 'exterior:Fenced yard', 'nice');
  assert.deepEqual(buckets(draft).nice, ['Fenced yard']);
  throwsCode(() => moveCollectionItem(draft, 'exterior:Fenced yard', FRESH_PICKS), DRAFT_ERRORS.INVALID_BUCKET);
  throwsCode(() => moveCollectionItem(draft, 'exterior:Fenced yard', 'dontcare'), DRAFT_ERRORS.INVALID_BUCKET);
  throwsCode(() => moveCollectionItem(draft, 'exterior:Pool', 'must'), DRAFT_ERRORS.NOT_IN_COLLECTION);
});

test('collection: deselecting, removing and undoing restore exactly what was there', () => {
  let draft = apply(createHomeDiscoveryDraft(existingBuyer()), (d) => selectPreset(d, 'architectural.high-ceilings'), (d) => moveCollectionItem(d, 'features:High Ceilings', 'nice'));
  draft = deselectPreset(draft, 'architectural.high-ceilings');
  assert.ok(!chosen(draft).includes('architectural.high-ceilings'));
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
  assert.deepEqual(buckets(draft).important, ['Large Windows', 'Attached garage'], 'restored at its level, still the buyer’s own');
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
  assert.deepEqual(chosen(draft).filter((id) => /garage/.test(id)), ['additional.attached-garage', 'additional.detached-garage']);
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
  assert.deepEqual(priorities.bedsMin, { value: '3', tier: 'important' }, 'not firm: Important, the default for a new number');
  assert.deepEqual(priorities.bathsMin, { value: '2.5', tier: 'important' }, 'no level given: Important');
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
  assert.deepEqual(tiersOf(priorities, 'location'), { 'Wooded Setting': 'nice' });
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

test('confirm: firm requirements — only with a number; a Must Have is relaxed only by an explicit action', () => {
  const confirmed = existingBuyer();
  let draft = apply(createHomeDiscoveryDraft(confirmed), (d) => setSearchEssential(d, 'sqftTarget', { firm: true }), (d) => setSearchEssential(d, 'bedsMin', { firm: false }));
  let { priorities } = planHomeDiscoveryConfirmation(draft, confirmed);
  assert.deepEqual(priorities.sqftTarget, { value: '', tier: 'nice' }, 'a firm requirement needs a number');
  assert.deepEqual(priorities.bedsMin, { value: '3', tier: 'must' }, 'leaving firm unmarked never demotes a confirmed Must Have');
  draft = relaxFirmRequirement(draft, 'bedsMin');
  ({ priorities } = planHomeDiscoveryConfirmation(draft, confirmed));
  assert.deepEqual(priorities.bedsMin, { value: '3', tier: 'important' }, 'the explicit relax action');
  draft = setSearchEssential(draft, 'budget', { value: '' });
  ({ priorities } = planHomeDiscoveryConfirmation(draft, confirmed));
  assert.deepEqual(priorities.budget, { value: '', tier: 'important' }, 'an explicit clear');
  throwsCode(() => setSearchEssential(draft, 'budget', { value: '-5' }), DRAFT_ERRORS.INVALID_VALUE);
  throwsCode(() => setSearchEssential(draft, 'bedsMin', { value: '2.5' }), DRAFT_ERRORS.INVALID_VALUE);
  throwsCode(() => setSearchEssential(draft, 'homeLayout', { value: '1' }), DRAFT_ERRORS.INVALID_VALUE);
  assert.deepEqual(searchEssentialsView(draft, confirmed).map((entry) => [entry.field, entry.value, entry.tier]),
    [['budget', '', null], ['bedsMin', '3', 'important'], ['bathsMin', '', null], ['sqftTarget', '', null], ['lotSizeTarget', '', null], ['garageSpacesMin', '', null]]);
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
  assert.deepEqual(conflicts, [{ id: 'collection:features:Home office', type: 'collection', key: 'features:Home office', label: 'Home office', before: 'nice', current: 'must', discovery: 'important' }]);
  // Resuming the draft shows the My Search edit for untouched items.
  const resumed = rebaseHomeDiscoveryDraft(draft, meanwhile);
  assert.deepEqual(buckets(resumed).nice, ['Fireplace']);
  assert.deepEqual(buckets(resumed).important, ['Large Windows', 'Attached garage', 'Home office']);
});

test('confirm: resuming picks up priorities confirmed elsewhere and drops ones removed elsewhere', () => {
  const started = existingBuyer();
  const draft = apply(createHomeDiscoveryDraft(started), (d) => selectPreset(d, 'outdoor.swimming-pool'));
  let meanwhile = addCriterion(started, { categoryKey: 'exterior', label: 'Pool', kind: 'check' }, 'nice');
  meanwhile = addCriterion(meanwhile, { categoryKey: 'features', label: 'Soaking Tub', kind: 'check' }, 'must');
  meanwhile = addCriterion(meanwhile, { categoryKey: 'features', label: 'Home office', kind: 'check' }, 'dontcare');
  const resumed = rebaseHomeDiscoveryDraft(draft, meanwhile);
  assert.deepEqual(buckets(resumed), { fresh_picks: [], must: ['Fireplace', 'Soaking Tub'], important: ['Large Windows', 'Attached garage'], nice: ['Swimming pool'] });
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
    (d) => setNeighborhoodPreference(d, 'Wooded Setting', { selected: false }, confirmed), (d) => setNeighborhoodPreference(d, 'Walkable schools', { selected: false }));
  assert.deepEqual(buckets(draft), buckets(createHomeDiscoveryDraft(confirmed)), 'the property-feature collection is untouched');
  const view = Object.fromEntries(neighborhoodView(draft, confirmed).settings.map((entry) => [entry.label, entry.tier]));
  assert.deepEqual([view.Sidewalks, view['Mature Trees'], view['Wooded Setting']], ['important', 'must', null], 'a new selection shows as Important');
  const { priorities } = planHomeDiscoveryConfirmation(draft, confirmed);
  assert.deepEqual(tiersOf(priorities, 'location'), { 'Wooded Setting': 'dontcare', Sidewalks: 'important', 'Mature Trees': 'must' });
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
  const { privateContext } = planHomeDiscoveryConfirmation(draft, confirmed);
  assert.deepEqual(Object.keys(priorities.discoveryContext), ['nearbyAmenities'], 'only general amenity categories reach the shared document');
  assert.ok(!JSON.stringify(priorities).includes('1 Main St'), 'destination addresses never enter the confirmed document');
  assert.deepEqual(privateContext, { importantDestinations: draft.location.importantDestinations });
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

test('flag: off by default, and only the flag-gated Discovery route (and its dev preview) reaches the foundations', () => {
  assert.equal(homeDiscoveryV9Enabled({}), false);
  const src = new URL('src/', ROOT).pathname;
  const foundation = ['src/lib/homeDiscoveryCatalog.js', 'src/lib/homeDiscoveryDraft.js', 'src/lib/supabase/homeDiscoveryDrafts.js', 'src/lib/featureFlags.js', 'src/lib/homeDiscoveryFlow.js', 'src/lib/homeDiscoveryConfirmation.js'];
  const readers = sourceFiles(src).filter((path) => !foundation.some((file) => path.endsWith(file)))
    .filter((path) => /homeDiscoveryDraft|homeDiscoveryDrafts|home_discovery_drafts|_home_discovery_draft|homeDiscoveryCatalog|homeDiscoveryV9Enabled/.test(readFileSync(path, 'utf8')))
    .map((path) => path.slice(src.length));
  // The Discovery screens, their services and preview, and the two pages:
  // /discovery (a 404 while the flag is off) and /dev/discovery (development only).
  assert.deepEqual(readers.sort(), [
    'app/discovery/page.js', 'app/onboarding/page.js',
    'components/discovery/DiscoveryPreview.jsx', 'components/discovery/FeatureGallery.jsx', 'components/discovery/PriorityPass.jsx', 'components/discovery/FinalReviewScreen.jsx',
    'components/discovery/HomeDiscovery.jsx', 'components/discovery/NeighborhoodScreen.jsx', 'components/discovery/SearchEssentialsScreen.jsx',
    'components/discovery/discoveryServices.js', 'components/discovery/useDiscoveryDraft.js',
    // Work package C: the flag-gated Home Profile (/profile, a 404 while the
    // flag is off) and its development preview, model and persistence; and
    // the two server components that read the flag only to show its entry.
    'app/(app)/layout.js', 'app/(app)/search/page.js', 'app/profile/page.js',
    'components/profile/HomeProfile.jsx', 'components/profile/ProfilePreview.jsx', 'components/profile/profileServices.js',
    'lib/homeProfile.js', 'lib/supabase/homeProfile.js',
    // Package 6: the commute route and the own-places loader read the flag
    // only to decide whether confirmed destinations are used at all.
    'app/api/commute/route.js', 'lib/supabase/personalDestinations.js',
  ].sort());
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

/* ------------------------ refinements: essentials (A1, A2) ------------------------ */

test('essentials: every Screen 1 number is accounted for — all six, garage capacity included, on stored essentials', () => {
  assert.deepEqual(Object.keys(SEARCH_ESSENTIALS), ['budget', 'bedsMin', 'bathsMin', 'sqftTarget', 'lotSizeTarget', 'garageSpacesMin']);
  assert.deepEqual(Object.keys(UNSUPPORTED_ESSENTIALS), []);
  throwsCode(() => setSearchEssential(createHomeDiscoveryDraft(null), 'garageSpaces', { value: '2' }), DRAFT_ERRORS.INVALID_VALUE);
  assert.equal(setSearchEssential(createHomeDiscoveryDraft(null), 'garageSpacesMin', { value: '1.5' }).essentials.garageSpacesMin.value, '1.5');
  // Each supported number lands on its existing { value, tier } storage, which Match already scores.
  const draft = Object.keys(SEARCH_ESSENTIALS).reduce((d, field) => setSearchEssential(d, field, { value: '2', firm: true }), createHomeDiscoveryDraft(null));
  const { priorities } = planHomeDiscoveryConfirmation(draft, null);
  Object.keys(SEARCH_ESSENTIALS).forEach((field) => assert.deepEqual(priorities[field], { value: '2', tier: 'must' }, field));
  assert.equal(priorities.garageSpaces, undefined, 'no invented criterion');
});

test('essentials: an entered firm limit is a Must Have; unanswered fields infer nothing; a new number is Important', () => {
  const none = planHomeDiscoveryConfirmation(createHomeDiscoveryDraft(null), null).priorities;
  const defaults = normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });
  Object.keys(SEARCH_ESSENTIALS).filter((field) => field !== 'garageSpacesMin').forEach((field) => assert.deepEqual(none[field], { value: '', tier: defaults[field].tier }, `${field}: skipped → untouched default`));
  assert.equal(Object.hasOwn(none, 'garageSpacesMin'), false, 'garage capacity skipped → no requirement at all');
  const draft = apply(createHomeDiscoveryDraft(null),
    (d) => setSearchEssential(d, 'budget', { value: '500000', firm: true }),
    (d) => setSearchEssential(d, 'bathsMin', { value: '2' }),
    (d) => setSearchEssential(d, 'lotSizeTarget', { value: '0.5', firm: false }));
  const { priorities } = planHomeDiscoveryConfirmation(draft, null);
  assert.deepEqual(priorities.budget, { value: '500000', tier: 'must' });
  assert.deepEqual(priorities.bathsMin, { value: '2', tier: 'important' }, 'unmarked: Important, whatever the old default was');
  assert.equal(defaults.lotSizeTarget.tier, 'dontcare', 'lot size is not selected by default');
  assert.deepEqual(priorities.lotSizeTarget, { value: '0.5', tier: 'important' }, 'lot size too');
  // An existing buyer: a new number never lowers a level they set.
  const confirmed = existingBuyer();
  const changed = planHomeDiscoveryConfirmation(setSearchEssential(createHomeDiscoveryDraft(confirmed), 'bedsMin', { value: '4' }), confirmed).priorities;
  assert.deepEqual(changed.bedsMin, { value: '4', tier: 'must' });
});

test('essentials: relaxing a firm requirement is explicit; nothing else downgrades it', () => {
  const confirmed = existingBuyer();
  const start = createHomeDiscoveryDraft(confirmed);
  assert.equal(searchEssentialsView(start, confirmed).find((entry) => entry.field === 'bedsMin').tier, 'must', 'a confirmed Must Have shows as firm');
  const relaxed = relaxFirmRequirement(start, 'bedsMin');
  assert.equal(searchEssentialsView(relaxed, confirmed).find((entry) => entry.field === 'bedsMin').tier, 'important');
  assert.deepEqual(planHomeDiscoveryConfirmation(relaxed, confirmed).priorities.bedsMin, { value: '3', tier: 'important' });
  assert.deepEqual(roundTrip(relaxed).essentials.bedsMin, { relaxed: true }, 'stored');
  // Relaxing something that is not a Must Have changes nothing.
  assert.deepEqual(planHomeDiscoveryConfirmation(relaxFirmRequirement(start, 'budget'), confirmed).priorities.budget, { value: '600000', tier: 'important' });
  // Marking it firm again wins over the earlier relax.
  assert.deepEqual(planHomeDiscoveryConfirmation(setSearchEssential(relaxed, 'bedsMin', { firm: true }), confirmed).priorities.bedsMin, { value: '3', tier: 'must' });
  // A firm Must Have entered elsewhere is never demoted by a confirmation that did not relax it.
  const elsewhere = { ...confirmed, sqftTarget: { value: '2000', tier: 'must' } };
  assert.deepEqual(planHomeDiscoveryConfirmation(setSearchEssential(createHomeDiscoveryDraft(elsewhere), 'sqftTarget', { firm: false }), elsewhere).priorities.sqftTarget, { value: '2000', tier: 'must' });
});

/* --------------------------- refinements: neighborhood (A3) --------------------------- */

test('neighborhood: new selections are Important, manual levels stay, and No preference is exclusive', () => {
  const confirmed = existingBuyer(); // Wooded Setting: nice
  let draft = apply(createHomeDiscoveryDraft(confirmed),
    (d) => setNeighborhoodPreference(d, 'Wooded Setting', { selected: true }, confirmed),
    (d) => setNeighborhoodPreference(d, 'Sidewalks', { selected: true }));
  let plan = planHomeDiscoveryConfirmation(draft, confirmed);
  assert.deepEqual(tiersOf(plan.priorities, 'location'), { 'Wooded Setting': 'nice', Sidewalks: 'important' });
  draft = setNeighborhoodNoPreference(draft, true, confirmed);
  const view = neighborhoodView(draft, confirmed);
  assert.equal(view.noPreference, true);
  assert.deepEqual(view.settings.filter((setting) => setting.selected), [], 'No preference deselects every setting');
  plan = planHomeDiscoveryConfirmation(draft, confirmed);
  assert.deepEqual(tiersOf(plan.priorities, 'location'), { 'Wooded Setting': 'dontcare' }, 'nothing is selected and nothing negative is written');
  assert.ok(!JSON.stringify(plan.priorities).includes('noPreference'), 'No preference writes no preference of its own');
  draft = setNeighborhoodPreference(draft, 'Mature Trees', { selected: true });
  assert.equal(neighborhoodView(draft, confirmed).noPreference, false, 'choosing a setting ends No preference');
  assert.deepEqual(roundTrip(setNeighborhoodNoPreference(draft, true, confirmed)).location.neighborhoodNoPreference, true);
});

test('amenities: No preference is exclusive with choosing amenities', () => {
  let draft = setNearbyAmenities(createHomeDiscoveryDraft(null), [{ key: 'parks', label: 'Parks' }]);
  draft = setAmenitiesNoPreference(draft, true);
  assert.deepEqual([draft.location.nearbyAmenities, draft.location.amenitiesNoPreference], [[], true]);
  draft = setNearbyAmenities(draft, [{ key: 'gyms', label: 'Gyms' }]);
  assert.equal(draft.location.amenitiesNoPreference, false);
});

/* ------------------------ refinements: private destinations (A4) ------------------------ */

test('destinations: names and addresses stay private context — never in the shared document, never in Match', () => {
  const confirmed = existingBuyer();
  const untouched = planHomeDiscoveryConfirmation(createHomeDiscoveryDraft(confirmed), confirmed);
  assert.equal(untouched.privateContext, null, 'untouched: private context is left as it is');
  const draft = setImportantDestinations(createHomeDiscoveryDraft(confirmed), [{ label: 'Mum’s house', address: '12 Private Lane', maxDriveMinutes: 20 }]);
  const plan = planHomeDiscoveryConfirmation(draft, confirmed);
  assert.ok(!/Private Lane|Mum/.test(JSON.stringify(plan.priorities)));
  assert.ok(!/Private Lane/.test(JSON.stringify(plan.changes)), 'review data names the kind of change only');
  assert.deepEqual(plan.privateContext.importantDestinations.map((entry) => entry.address), ['12 Private Lane']);
  const home = { checks: {}, price: '500000', beds: '3' };
  assert.deepEqual(computeMatch(home, normalizePriorities(plan.priorities)), computeMatch(home, normalizePriorities(untouched.priorities)), 'an unverified destination can never fail a home');
  // Clearing them is an explicit, private change too.
  assert.deepEqual(planHomeDiscoveryConfirmation(setImportantDestinations(draft, []), confirmed).privateContext, { importantDestinations: [] });
});

/* -------------------------- refinements: conflicts (A5) -------------------------- */

test('conflicts: competing essential edits are reported with UI data and resolved only by the buyer', () => {
  const started = existingBuyer();
  const draft = setSearchEssential(createHomeDiscoveryDraft(started), 'budget', { value: '650000', firm: true });
  const meanwhile = { ...started, budget: { value: '700000', tier: 'nice' } };
  const { conflicts } = planHomeDiscoveryConfirmation(draft, meanwhile);
  assert.deepEqual(conflicts, [{ id: 'essential:budget', type: 'essential', key: 'budget', label: 'Budget',
    before: { value: '600000', tier: 'important' }, current: { value: '700000', tier: 'nice' }, discovery: { value: '650000', tier: 'must' } }]);
  // Resuming keeps the conflict visible (the basis of a touched field is kept).
  const resumed = rebaseHomeDiscoveryDraft(draft, meanwhile);
  assert.equal(planHomeDiscoveryConfirmation(resumed, meanwhile).conflicts.length, 1);
  const keep = resolveConfirmationConflict(resumed, 'essential:budget', 'keep_current', meanwhile);
  assert.deepEqual(planHomeDiscoveryConfirmation(keep, meanwhile).conflicts, []);
  assert.deepEqual(planHomeDiscoveryConfirmation(keep, meanwhile).priorities.budget, { value: '700000', tier: 'nice' });
  const use = resolveConfirmationConflict(resumed, 'essential:budget', 'use_discovery', meanwhile);
  assert.deepEqual(planHomeDiscoveryConfirmation(use, meanwhile).conflicts, []);
  assert.deepEqual(planHomeDiscoveryConfirmation(use, meanwhile).priorities.budget, { value: '650000', tier: 'must' });
  // A further edit elsewhere after the buyer resolved it conflicts again.
  const later = { ...meanwhile, budget: { value: '720000', tier: 'nice' } };
  assert.equal(planHomeDiscoveryConfirmation(use, later).conflicts.length, 1);
  throwsCode(() => resolveConfirmationConflict(use, 'essential:bedsMin', 'keep_current', meanwhile), DRAFT_ERRORS.NO_SUCH_CONFLICT);
  throwsCode(() => resolveConfirmationConflict(resumed, 'essential:budget', 'overwrite', meanwhile), DRAFT_ERRORS.INVALID_VALUE);
});

test('conflicts: collection, removal, garage and neighborhood competing edits; agreement is not a conflict', () => {
  const started = existingBuyer();
  const draft = apply(createHomeDiscoveryDraft(started),
    (d) => removeCollectionItem(d, 'features:Fireplace'),
    (d) => deselectPreset(d, 'additional.attached-garage'), (d) => selectPreset(d, 'additional.detached-garage'),
    (d) => setNeighborhoodPreference(d, 'Wooded Setting', { selected: true, tier: 'must' }, started),
    (d) => selectPreset(d, 'outdoor.swimming-pool'), (d) => moveCollectionItem(d, 'exterior:Pool', 'must'));
  let meanwhile = addCriterion(started, { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, 'important');
  meanwhile = setGaragePreference(meanwhile, 'any');
  meanwhile = addCriterion(meanwhile, { categoryKey: 'location', label: 'Wooded Setting', kind: 'check' }, 'important');
  meanwhile = addCriterion(meanwhile, { categoryKey: 'exterior', label: 'Pool', kind: 'check' }, 'nice');
  assert.deepEqual(draft.collection['exterior:Garage'].garageTypes, ['detached'], 'switching the only garage type keeps just the new one');
  assert.equal(draft.collection['exterior:Garage'].bucket, 'important', 'and its confirmed level');
  const { conflicts } = planHomeDiscoveryConfirmation(draft, meanwhile);
  assert.deepEqual(conflicts.map((c) => [c.id, c.before, c.current, c.discovery]).sort(), [
    ['collection:exterior:Pool', null, 'nice', 'must'],
    ['collection:features:Fireplace', 'must', 'important', null],
    ['garage:exterior:Garage', 'attached', 'any', 'detached'],
    ['neighborhood:location:Wooded Setting', 'nice', 'important', 'must'],
  ]);
  const resolved = conflicts.reduce((d, c) => resolveConfirmationConflict(d, c.id, 'keep_current', meanwhile), draft);
  const after = planHomeDiscoveryConfirmation(resolved, meanwhile);
  assert.deepEqual(after.conflicts, []);
  assert.deepEqual(normalizePriorities(after.priorities), normalizePriorities(meanwhile), 'keeping every current value changes nothing');
  // The same edit made in both places is not a conflict.
  const agreed = addCriterion(started, { categoryKey: 'exterior', label: 'Pool', kind: 'check' }, 'must');
  assert.deepEqual(planHomeDiscoveryConfirmation(apply(createHomeDiscoveryDraft(started), (d) => selectPreset(d, 'outdoor.swimming-pool'), (d) => moveCollectionItem(d, 'exterior:Pool', 'must')), agreed).conflicts, []);
});

/* ------------------------- refinements: retired criteria (A6) ------------------------- */

test('retired: only catalog-documented exact replacements are offered, and only by explicit choice', () => {
  Object.entries(RETIRED_CANONICAL_EQUIVALENTS).forEach(([retiredKey, presetId]) => {
    const preset = homeDiscoveryPreset(presetId);
    assert.ok(preset.relationships.some((rel) => rel.type === 'distinct_from' && rel.target === retiredKey && /new identity is used instead/.test(rel.note)), `${presetId} replaces ${retiredKey}`);
  });
  let confirmed = existingBuyer(); // Pantry (retired, no equivalent)
  confirmed = { ...confirmed, features: { ...confirmed.features, tiers: { ...confirmed.features.tiers, 'Walk-In Closet': 'must' } } };
  const draft = createHomeDiscoveryDraft(confirmed);
  const view = Object.fromEntries(retiredSelectionsView(draft, confirmed).map((entry) => [entry.key, entry]));
  assert.equal(view['features:Pantry'].equivalent, null, 'Pantry is not a walk-in pantry');
  assert.deepEqual(view['features:Walk-In Closet'].equivalent, { presetId: 'lifestyle.walk-in-closet', label: 'Walk-in closet', key: 'features:Walk-in Closets' });
  // Nothing changes without the buyer's action.
  assert.equal(tiersOf(planHomeDiscoveryConfirmation(draft, confirmed).priorities, 'features')['Walk-In Closet'], 'must');
  const adopted = adoptCanonicalEquivalent(draft, 'features:Walk-In Closet', confirmed);
  assert.equal(adopted.collection['features:Walk-in Closets'].bucket, 'must', 'adopted at the level the buyer had');
  const plan = planHomeDiscoveryConfirmation(adopted, confirmed);
  assert.deepEqual([tiersOf(plan.priorities, 'features')['Walk-In Closet'], tiersOf(plan.priorities, 'features')['Walk-in Closets']], ['dontcare', 'must']);
  assert.ok(plan.changes.some((change) => change.type === 'retired' && change.replacedBy === 'features:Walk-in Closets'));
  assert.equal(retiredSelectionsView(roundTrip(adopted), confirmed).find((entry) => entry.key === 'features:Walk-In Closet').replaced, true);
  assert.throws(() => adoptCanonicalEquivalent(draft, 'features:Pantry', confirmed), (error) => error.code === DRAFT_ERRORS.RETIRED_IDENTITY && error.details.equivalentPresetId === null);
  // Removing the replacement before confirming leaves the retired selection as it was.
  const undone = removeCollectionItem(adopted, 'features:Walk-in Closets');
  assert.equal(tiersOf(planHomeDiscoveryConfirmation(undone, confirmed).priorities, 'features')['Walk-In Closet'], 'must');
});

test('retired: typed text never reintroduces a retired identity, in any case', () => {
  ['pantry', 'PANTRY', ' Pantry. '].forEach((text) => throwsCode(() => addCustomFeature(createHomeDiscoveryDraft(null), text), DRAFT_ERRORS.RETIRED_IDENTITY));
  assert.ok(addCustomFeature(createHomeDiscoveryDraft(null), 'walk-in CLOSET').collection['features:Walk-in Closets'], 'an exact replacement is selected instead');
  assert.ok(addCustomFeature(createHomeDiscoveryDraft(null), 'Hardwood floors').collection['features:Hardwood Flooring']);
});

/* ----------------------- subscription model boundary (docs only) ----------------------- */

test('drafts and private context are per decision-maker, never tied to a payer; no subscription logic is introduced', () => {
  const migration = read('supabase/migrations/2026-12-09-home-discovery-drafts.sql');
  assert.ok(!/subscription|entitlement|billing|payer|plan_id/i.test(migration.replace(/^--.*$/gm, '')), 'no billing concept in the schema');
  for (const table of ['home_discovery_drafts', 'home_discovery_private_context']) {
    assert.match(migration, new RegExp(`create table if not exists public\\.${table} \\([\\s\\S]*?unique \\(search_id, user_id\\)`), `${table} is one row per participant`);
  }
  assert.equal((migration.match(/public\.is_search_decision_maker\(search_id, auth\.uid\(\)\)/g) || []).length, 4, 'every read and delete policy admits any decision-maker (owner or co-buyer)');
  const created = readdirSync(new URL('supabase/migrations/', ROOT)).flatMap((file) => [...read(`supabase/migrations/${file}`).matchAll(/create table (?:if not exists )?public\.(\w+)/gi)].map((m) => m[1]));
  assert.deepEqual(created.filter((name) => /subscri|entitle|billing|payment|^plans?$|_plans?$(?<!floor_plans)/i.test(name)), []);
  assert.match(read('docs/product/subscription-model-v1.0.md'), /Documentation only/);
});
