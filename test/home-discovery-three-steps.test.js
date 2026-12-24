// Home Discovery V9 — the three-step redesign, focused regression coverage.
// docs/home-discovery-v9/three-step-onboarding.md. The screens themselves are
// exercised in a browser by scripts/visual/discovery-e2e.mjs and
// discovery-journey-e2e.mjs; persistence and permissions against PostgreSQL
// by the home-discovery-v9-*-db tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

import {
  addCustomFeature, createHomeDiscoveryDraft, discoveryGalleryView, discoveryPrioritiesView, moveCollectionItem, normalizeHomeDiscoveryDraft,
  planHomeDiscoveryConfirmation, relaxFirmRequirement, restoreSearchEssential, searchEssentialsView, selectPreset, setDiscoveryAnswers, setDiscoveryPriority,
  setDiscoveryStep, setImportantDestinations, setSearchEssential, unmarkDiscoveryPriority, deselectPreset,
} from '../src/lib/homeDiscoveryDraft.js';
import {
  ESSENTIAL_STEPS, PARTICIPATION_CHOICES, PLACE_SHORTCUTS, REALTOR_CHOICES, formatEssentialValue, lotSizeEquivalent, lotUnitFor, parseEssentialInput, priorityText, resumeScreen, stepEssential,
} from '../src/lib/homeDiscoveryFlow.js';
import { FORMER_PRESET_LABELS, HOME_DISCOVERY_GALLERY_IDS, homeDiscoveryPreset, presetIdentityKey } from '../src/lib/homeDiscoveryCatalog.js';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';
import { installPromptSuppressed } from '../src/lib/installPrompt.js';
import { applyHomeFilters } from '../src/lib/homeFilters.js';

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const apply = (draft, ...ops) => ops.reduce((next, op) => op(next), draft);
const roundTrip = (draft) => normalizeHomeDiscoveryDraft(JSON.parse(JSON.stringify(draft)));
const buyer = () => normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });
const plan = (draft, confirmed = null) => planHomeDiscoveryConfirmation(draft, confirmed);
const levels = (draft, confirmed = null) => Object.fromEntries(discoveryPrioritiesView(draft, confirmed).map((entry) => [entry.id, entry.level]));

// A buyer who confirmed everything in earlier versions, including things the
// new flow never asks: a level for every number, features no longer standard,
// their own wording, a neighborhood criterion and unscored context.
function returning() {
  let p = {
    ...buyer(), budget: { value: '600000', tier: 'nice' }, bedsMin: { value: '3', tier: 'must' }, bathsMin: { value: '2', tier: 'important' },
    sqftTarget: { value: '1500', tier: 'nice' }, lotSizeTarget: { value: '0.25', tier: 'dontcare' }, garageSpacesMin: { value: '2', tier: 'must' },
    discoveryContext: { neighborhoodSettings: ['suburban'], nearbyAmenities: [{ key: 'parks_trails', label: 'Parks and walking trails' }] },
  };
  const add = (categoryKey, label, tier, source) => { p = addCriterion(p, { categoryKey, label, kind: 'check', ...(source ? { source } : {}) }, tier); };
  add('features', 'Fireplace', 'must');
  add('features', 'Playroom', 'nice');
  add('exterior', 'Garden Space', 'important');
  add('features', 'Original Architectural Details', 'must');
  add('features', 'Reading nook', 'nice', 'custom');
  add('location', 'Cul-de-Sac', 'must');
  return JSON.parse(JSON.stringify(p));
}

/* ------------------------- fractional units and lot size ------------------------- */

test('units: bathrooms by the quarter, garage by the half; whole bedrooms; blank is always allowed', () => {
  for (const value of ['1', '1.5', '2.25', '2.75']) assert.deepEqual(parseEssentialInput('bathsMin', value), { value });
  for (const value of ['1', '1.5', '2.5']) assert.deepEqual(parseEssentialInput('garageSpacesMin', value), { value });
  assert.ok(parseEssentialInput('garageSpacesMin', '1.3').error);
  assert.ok(parseEssentialInput('bedsMin', '1.5').error);
  for (const field of ['budget', 'bedsMin', 'bathsMin', 'sqftTarget', 'lotSizeTarget', 'garageSpacesMin']) assert.deepEqual(parseEssentialInput(field, ' '), { value: '' }, field);
  // Match compares the fraction as a number: 2 spaces meet 1.5, 1 falls short.
  const want = plan(setDiscoveryPriority(setSearchEssential(createHomeDiscoveryDraft(null), 'garageSpacesMin', { value: '1.5' }), 'essential:garageSpacesMin', 'must')).priorities;
  const score = (spaces) => computeMatch({ price: 1, garageType: 'attached', garageSpaces: spaces }, want).pct;
  assert.equal(score(2), 100);
  assert.ok(score(1) > 0 && score(1) < 100, 'partial credit, as before');
});

test('lot size: acres or square feet, stored in acres, never altered by switching the unit', () => {
  assert.deepEqual(parseEssentialInput('lotSizeTarget', '0.25', { lotUnit: 'acres' }), { value: '0.25' });
  assert.deepEqual(parseEssentialInput('lotSizeTarget', '1', { lotUnit: 'acres' }), { value: '1' });
  assert.equal(Number(parseEssentialInput('lotSizeTarget', '43,560', { lotUnit: 'sqft' }).value), 1);
  assert.ok(Math.abs(Number(parseEssentialInput('lotSizeTarget', '10,890', { lotUnit: 'sqft' }).value) - 0.25) < 1e-6);
  assert.equal(formatEssentialValue('lotSizeTarget', '0.25', { lotUnit: 'sqft' }), '10,890');
  assert.equal(formatEssentialValue('lotSizeTarget', '0.25', { lotUnit: 'acres' }), '0.25');
  assert.match(lotSizeEquivalent('0.25', 'acres'), /10,890 sq ft/);
  // The unit is remembered as an answer, apart from the size.
  const draft = roundTrip(setDiscoveryAnswers(setSearchEssential(createHomeDiscoveryDraft(null), 'lotSizeTarget', { value: '0.25' }), { lotSizeUnit: 'sqft' }));
  assert.equal(lotUnitFor('0.25', draft.answers.lotSizeUnit), 'sqft');
  assert.equal(plan(draft).priorities.lotSizeTarget.value, '0.25');
  assert.ok(!JSON.stringify(plan(draft).priorities).includes('lotSizeUnit'));
  // Merely choosing a unit is not a preference.
  assert.deepEqual(plan(setDiscoveryAnswers(createHomeDiscoveryDraft(null), { lotSizeUnit: 'sqft' })).changes, []);
});

/* ------------------------------- people and places ------------------------------- */

test('people: Yes / No keep the stored answers earlier drafts used, survive a save, and never imply a Realtor is needed', () => {
  assert.deepEqual(PARTICIPATION_CHOICES.map((choice) => choice.label), ['Yes', 'No']);
  assert.deepEqual(REALTOR_CHOICES.map((choice) => choice.label), ['Yes', 'No']);
  assert.ok(PARTICIPATION_CHOICES.some((choice) => choice.key === 'with_co_buyer'));
  assert.ok(REALTOR_CHOICES.some((choice) => choice.key === 'working_with_one'));
  for (const participation of PARTICIPATION_CHOICES) {
    const draft = roundTrip(setDiscoveryAnswers(createHomeDiscoveryDraft(null), { participation: participation.key, realtorInvolvement: REALTOR_CHOICES[1].key }));
    assert.deepEqual(draft.answers, { participation: participation.key, realtorInvolvement: REALTOR_CHOICES[1].key });
    assert.deepEqual(plan(draft).changes, []);
  }
  assert.doesNotMatch(read('src/components/discovery/SearchEssentialsScreen.jsx'), /not yet|eventually|when you have a Realtor/i);
});

test('places: private, unranked, and never looked up from onboarding', () => {
  assert.deepEqual(PLACE_SHORTCUTS.map((entry) => entry.label), ['Family & friends', 'Work', 'School', 'Other']);
  const draft = setImportantDestinations(createHomeDiscoveryDraft(null), [{ label: 'Work', address: '100 Main Street', maxDriveMinutes: 45 }]);
  const { priorities, privateContext } = plan(draft, buyer());
  assert.ok(!/Main Street|"Work"/.test(JSON.stringify(priorities)));
  assert.equal(privateContext.importantDestinations.length, 1);
  assert.deepEqual(discoveryPrioritiesView(draft, null), [], 'not offered as a dealbreaker or a bonus');
  // No screen of Discovery fetches anything or reaches a provider; the only
  // server calls are the draft's own.
  const dir = 'src/components/discovery/';
  for (const name of readdirSync(new URL(dir, ROOT))) {
    assert.doesNotMatch(read(dir + name), /\bfetch\(|\/api\/|geocod|google_places|commute|autocomplete/i, name);
  }
});

/* ------------------------------ features and priorities ------------------------------ */

test('gallery: 24 cards; choices and the buyer’s own survive the steps; earlier features are listed, never dropped', () => {
  let draft = apply(createHomeDiscoveryDraft(returning()), (d) => selectPreset(d, 'lifestyle.laundry-room'), (d) => addCustomFeature(d, 'Coffee bar'));
  for (const [step, part] of [[2, null], [3, 'dealbreakers'], [3, 'review'], [1, null]]) draft = roundTrip(setDiscoveryStep(draft, step, part));
  const view = discoveryGalleryView(draft);
  assert.equal(view.groups.flatMap((group) => group.cards).length, 24);
  assert.equal(new Set(HOME_DISCOVERY_GALLERY_IDS).size, 24);
  assert.deepEqual(view.groups.flatMap((group) => group.cards).filter((card) => card.selected).map((card) => card.label).sort(), ['Cul-de-sac', 'Fireplace', 'Laundry room']);
  assert.deepEqual(view.others.map((entry) => entry.label).sort(), ['Coffee bar', 'Original architectural details', 'Playroom', 'Reading nook', 'Space for gardening']);
});

test('gallery: architectural character and accessibility are separate, buyer-answered choices that nothing else implies', () => {
  const character = homeDiscoveryPreset('architectural.architectural-character');
  const accessibility = homeDiscoveryPreset('functionality.ada-accessibility');
  assert.notEqual(presetIdentityKey(character), 'features:Original Architectural Details');
  for (const preset of [character, accessibility]) {
    assert.deepEqual([preset.evidence.homeFact, preset.evidence.listingText], [null, null], preset.id);
    const only = plan(selectPreset(createHomeDiscoveryDraft(null), preset.id)).priorities;
    // A home whose listing sounds the part stays Unknown until the buyer answers.
    const home = { price: 1, notes: '1920s Tudor with original woodwork, ramp and wide halls', yearBuilt: 1920 };
    const [categoryKey, label] = presetIdentityKey(preset).split(':');
    assert.equal(only[categoryKey].tiers[label], 'important');
    const match = computeMatch(home, only);
    assert.deepEqual([match.evaluatedCount, match.missing, match.satisfied], [0, [], []], preset.id);
  }
});

test('priorities: dealbreaker → Must Have, bonus → Nice to Have, everything else → Important, numbers included', () => {
  const draft = apply(createHomeDiscoveryDraft(null),
    ...['budget', 'bedsMin', 'bathsMin', 'sqftTarget', 'lotSizeTarget', 'garageSpacesMin'].map((field) => (d) => setSearchEssential(d, field, { value: '2' })),
    (d) => selectPreset(d, 'architectural.fireplace'), (d) => selectPreset(d, 'outdoor.fenced-yard'), (d) => selectPreset(d, 'lifestyle.home-office'), (d) => addCustomFeature(d, 'Coffee bar'));
  assert.equal(Object.keys(levels(draft)).length, 10, 'the complete list');
  assert.ok(Object.values(levels(draft)).every((level) => level === 'important'));
  const sorted = roundTrip(apply(draft, (d) => setDiscoveryPriority(d, 'essential:budget', 'must'), (d) => setDiscoveryPriority(d, 'features:Fireplace', 'must'),
    (d) => setDiscoveryPriority(d, 'essential:lotSizeTarget', 'nice'), (d) => setDiscoveryPriority(d, 'features:Coffee bar', 'nice')));
  const { priorities } = plan(sorted);
  assert.deepEqual(['budget', 'bedsMin', 'bathsMin', 'sqftTarget', 'lotSizeTarget', 'garageSpacesMin'].map((field) => priorities[field].tier), ['must', 'important', 'important', 'important', 'nice', 'important']);
  assert.deepEqual(priorities.features.tiers, { Fireplace: 'must', 'Home office': 'important', 'Coffee bar': 'nice' });
  assert.deepEqual(priorities.exterior.tiers, { 'Fenced yard': 'important' });
  // What the buyer reads is what is stored.
  assert.equal(priorityText(discoveryPrioritiesView(sorted, null).find((entry) => entry.id === 'essential:garageSpacesMin')), 'Garage for at least 2 cars');
});

test('priorities: taking a mark back restores the confirmed level, or Important; removing a number can be undone', () => {
  const confirmed = returning();
  const start = createHomeDiscoveryDraft(confirmed);
  for (const id of ['essential:budget', 'features:Playroom', 'essential:bathsMin']) {
    const entry = discoveryPrioritiesView(start, confirmed).find((candidate) => candidate.id === id);
    const back = unmarkDiscoveryPriority(setDiscoveryPriority(start, id, 'must'), entry, 'must');
    assert.equal(levels(back, confirmed)[id], entry.level, id);
    assert.deepEqual(plan(back, confirmed).changes, [], `${id}: a mistaken tap changes nothing`);
  }
  const beds = discoveryPrioritiesView(start, confirmed).find((entry) => entry.id === 'essential:bedsMin');
  assert.equal(levels(unmarkDiscoveryPriority(start, beds, 'must'), confirmed)['essential:bedsMin'], 'important', 'a confirmed dealbreaker, unmarked, is Important');
  const removed = setSearchEssential(start, 'budget', { value: '' });
  assert.equal(levels(removed, confirmed)['essential:budget'], undefined);
  assert.deepEqual(plan(restoreSearchEssential(removed, 'budget', null), confirmed).changes, []);
});

test('custom: typing a feature’s earlier name selects it, never a duplicate', () => {
  for (const [id, label] of Object.entries(FORMER_PRESET_LABELS).flatMap(([key, labels]) => labels.map((former) => [key, former]))) {
    const draft = addCustomFeature(createHomeDiscoveryDraft(null), label);
    assert.deepEqual(Object.keys(draft.collection), [presetIdentityKey(homeDiscoveryPreset(id))], label);
  }
});

test('numbers: each of the six starts Important, and Step 3 can promote or demote it without touching anything else', () => {
  const NUMBERS = { budget: '650000', bedsMin: '3', bathsMin: '2.5', sqftTarget: '1800', lotSizeTarget: '0.5', garageSpacesMin: '2' };
  const draft = apply(createHomeDiscoveryDraft(null), ...Object.entries(NUMBERS).map(([field, value]) => (d) => setSearchEssential(d, field, { value })));
  const defaults = plan(draft).priorities;
  for (const [field, value] of Object.entries(NUMBERS)) {
    assert.deepEqual(defaults[field], { value, tier: 'important' }, field);
    for (const tier of ['must', 'nice', 'important']) {
      const moved = plan(roundTrip(setDiscoveryPriority(draft, `essential:${field}`, tier))).priorities;
      assert.deepEqual(moved, { ...defaults, [field]: { value, tier } }, `${field} to ${tier}`);
    }
  }
});

/* ------------------------------ returning buyers ------------------------------ */

test('returning buyer: walking every step and confirming changes nothing at all', () => {
  const confirmed = returning();
  let draft = createHomeDiscoveryDraft(confirmed);
  for (const [step, part] of [[1, null], [2, null], [3, 'dealbreakers'], [3, 'bonuses'], [3, 'review']]) draft = roundTrip(setDiscoveryStep(draft, step, part));
  const result = plan(draft, confirmed);
  assert.deepEqual([result.changes, result.conflicts], [[], []]);
  assert.deepEqual(result.priorities, confirmed);
  // Every confirmed level is shown as it is, the uncounted one included.
  const shown = levels(draft, confirmed);
  assert.deepEqual([shown['essential:budget'], shown['essential:bedsMin'], shown['essential:lotSizeTarget']], ['nice', 'must', 'dontcare']);
  assert.deepEqual([shown['features:Fireplace'], shown['features:Playroom'], shown['features:Reading nook']], ['must', 'nice', 'nice']);
});

test('returning buyer: one change changes one thing; a changed number keeps its level', () => {
  const confirmed = returning();
  const before = JSON.stringify(confirmed);
  const result = plan(setSearchEssential(createHomeDiscoveryDraft(confirmed), 'bedsMin', { value: '4' }), confirmed);
  assert.deepEqual(result.priorities, { ...confirmed, bedsMin: { value: '4', tier: 'must' } });
  assert.equal(JSON.stringify(confirmed), before, 'the confirmed document is untouched until it is saved');
});

test('an unfinished six-step draft keeps its answers: firm is a dealbreaker, a relaxed Must Have is Important', () => {
  const confirmed = { ...buyer(), bedsMin: { value: '3', tier: 'must' } };
  const old = JSON.parse(JSON.stringify(apply(createHomeDiscoveryDraft(confirmed), (d) => setSearchEssential(d, 'budget', { value: '500000', firm: true }),
    (d) => relaxFirmRequirement(d, 'bedsMin'), (d) => selectPreset(d, 'lifestyle.playroom'), (d) => moveCollectionItem(d, 'features:Playroom', 'nice'))));
  const draft = normalizeHomeDiscoveryDraft({ ...old, version: 2, progress: { step: 5, visited: [1, 2, 3, 4, 5] } });
  assert.equal(resumeScreen(draft.progress), 'features');
  assert.deepEqual(levels(draft, confirmed), { 'essential:budget': 'must', 'essential:bedsMin': 'important', 'features:Playroom': 'nice' });
});

/* ---------------------------------- Match ---------------------------------- */

test('Match: collecting a number is a scored preference, never a filter; Unknown is never a miss', () => {
  const { priorities } = plan(apply(createHomeDiscoveryDraft(null), (d) => setSearchEssential(d, 'budget', { value: '500000' }), (d) => setSearchEssential(d, 'lotSizeTarget', { value: '0.5' }),
    (d) => selectPreset(d, 'architectural.fireplace')));
  const homes = [{ id: 'over', price: 900000 }, { id: 'under', price: 400000 }];
  assert.deepEqual(applyHomeFilters(homes, null, () => null).visible.map((home) => home.id), ['over', 'under'], 'a home over budget stays in the list');
  assert.ok(computeMatch(homes[0], priorities).pct < 100, 'and simply scores lower');
  const known = computeMatch({ price: 400000 }, plan(setSearchEssential(createHomeDiscoveryDraft(null), 'budget', { value: '500000' })).priorities);
  assert.equal(computeMatch({ price: 400000 }, priorities).pct, known.pct, 'an unknown lot size and fireplace do not lower the score');
});

test('Match: the scorers know nothing of the steps; Step 3 shows exactly the levels they read', () => {
  assert.doesNotMatch(read('src/lib/matching.js'), /homeDiscovery|dealbreaker/i);
  // The view reads the levels Match stores.
  const draft = setSearchEssential(createHomeDiscoveryDraft(null), 'budget', { value: '1' });
  assert.equal(searchEssentialsView(draft, null)[0].tier, plan(draft).priorities.budget.tier);
});

/* ------------------------------ Location & Neighborhood ------------------------------ */

const LOCATION_IDS = ['location.cul-de-sac', 'location.walkable-neighborhood', 'location.low-traffic-street', 'location.no-hoa', 'location.public-transportation', 'location.parks-trails'];
const card = (draft, id) => discoveryGalleryView(draft).groups.flatMap((group) => group.cards).find((entry) => entry.id === id);

test('location features: selected, ranked, stored and read back like any other feature', () => {
  let draft = apply(createHomeDiscoveryDraft(null), ...LOCATION_IDS.map((id) => (d) => selectPreset(d, id)));
  assert.equal(discoveryGalleryView(draft).selected, 6);
  const listed = discoveryPrioritiesView(draft, null);
  assert.deepEqual([...new Set(listed.map((entry) => `${entry.kind}:${entry.level}`))], ['location:important']);
  draft = roundTrip(apply(draft, (d) => setDiscoveryPriority(d, 'location:No HOA', 'must'), (d) => setDiscoveryPriority(d, 'location:Parks nearby', 'nice')));
  const { priorities } = plan(draft);
  assert.deepEqual(priorities.location.tiers, {
    'Cul-de-Sac': 'important', 'Walkable Neighborhood': 'important', 'Low-Traffic Street': 'important', 'No HOA': 'must', 'Public Transportation Access': 'important', 'Parks nearby': 'nice',
  });
  assert.deepEqual(plan(createHomeDiscoveryDraft(priorities), priorities).changes, [], 'and confirming again changes nothing');
  // Back, a deselection and a new choice leave every other level alone.
  const later = apply(roundTrip(setDiscoveryStep(draft, 2)), (d) => deselectPreset(d, 'location.cul-de-sac'), (d) => selectPreset(d, 'architectural.fireplace'));
  assert.deepEqual(levels(later), { 'location:Walkable Neighborhood': 'important', 'location:Low-Traffic Street': 'important', 'location:No HOA': 'must', 'location:Public Transportation Access': 'important', 'location:Parks nearby': 'nice', 'features:Fireplace': 'important' });
});

test('location features: Unknown until answered; an address, a listing or missing HOA information never decides one', () => {
  const { priorities } = plan(apply(createHomeDiscoveryDraft(null), ...LOCATION_IDS.map((id) => (d) => selectPreset(d, id)), (d) => setDiscoveryPriority(d, 'location:No HOA', 'must')));
  const suggestive = {
    address: '12 Quiet Cul-de-Sac Court, Ann Arbor, MI', city: 'Ann Arbor', lotSize: '5', price: 400000,
    notes: 'Private wooded lot on a quiet low-traffic street, walkable to downtown, next to a park and a trail, close to the bus and train. Low HOA.',
  };
  for (const home of [suggestive, { price: 400000 }, { ...suggestive, hasHoa: null }, { ...suggestive, hoaFee: '' }, { ...suggestive, hoaFee: '0' }]) {
    const match = computeMatch(home, priorities);
    assert.deepEqual([match.evaluatedCount, match.missing, match.satisfied], [0, [], []], JSON.stringify(home));
  }
});

test('location features: an unfinished earlier draft’s neighborhood answers become selected cards at the same level; nothing else moves', () => {
  const base = createHomeDiscoveryDraft(null);
  const old = JSON.parse(JSON.stringify(base));
  old.location.neighborhood = { 'No HOA': { selected: true, tier: 'must' }, 'Walkable Neighborhood': { selected: true, tier: null }, Sidewalks: { selected: true, tier: null } };
  const draft = normalizeHomeDiscoveryDraft(old);
  assert.equal(card(draft, 'location.no-hoa').selected, true);
  const { priorities } = plan(draft);
  assert.deepEqual(priorities.location.tiers, { 'No HOA': 'must', 'Walkable Neighborhood': 'important', Sidewalks: 'important' });
});

test('custom: a feature the buyer already typed in the same words is the card, never a second priority', () => {
  const typed = addCriterion(buyer(), { categoryKey: 'features', label: 'Public transportation access', kind: 'check', source: 'custom' }, 'must');
  const start = createHomeDiscoveryDraft(typed);
  assert.equal(card(start, 'location.public-transportation').selected, true);
  const again = selectPreset(start, 'location.public-transportation');
  assert.deepEqual(plan(again, typed).changes, []);
  const back = selectPreset(deselectPreset(start, 'location.public-transportation'), 'location.public-transportation');
  assert.deepEqual(plan(back, typed).priorities.features.tiers, typed.features.tiers, 'and comes back at its own level');
});

/* ------------------------------ Step 1 controls, prompt, homepage ------------------------------ */

test('plus and minus: whole bedrooms, half baths and garage spaces; the first tap sets the smallest, minus there clears', () => {
  assert.deepEqual(Object.keys(ESSENTIAL_STEPS), ['bedsMin', 'bathsMin', 'garageSpacesMin']);
  assert.deepEqual(['', '1', '2'].map((value) => stepEssential('bedsMin', value, 1)), ['1', '2', '3']);
  assert.deepEqual(['1', '1.5', '2'].map((value) => stepEssential('bathsMin', value, 1)), ['1.5', '2', '2.5']);
  assert.equal(stepEssential('garageSpacesMin', '1.5', -1), '1');
  for (const field of Object.keys(ESSENTIAL_STEPS)) assert.equal(stepEssential(field, '1', -1), '', field);
  for (const [field, value] of [['bathsMin', '2.5'], ['garageSpacesMin', '1.5']]) assert.deepEqual(parseEssentialInput(field, value), { value });
});

test('install prompt: silent during onboarding only', () => {
  for (const path of ['/discovery', '/onboarding', '/onboarding/anything']) assert.equal(installPromptSuppressed(path), true, path);
  for (const path of ['/', '/homes', '/search', '/profile', '/discovery-notes', null, undefined]) assert.equal(installPromptSuppressed(path), false, String(path));
  const prompt = read('src/components/InstallPrompt.jsx');
  assert.ok(prompt.indexOf('beforeinstallprompt') < prompt.indexOf('if (installPromptSuppressed(pathname)) return null;'), 'the browser’s offer is still captured');
});

test('homepage: every example feature is a standard one, with an approved photograph', () => {
  const landing = ['PublicLanding', 'PublicFeatureArtwork', 'PublicHomeFeatures'].map((name) => read(`src/components/${name}.jsx`)).join('\n');
  assert.doesNotMatch(landing, /Mature trees|Soaking tub/i);
  assert.match(landing, /Home office/);
  assert.match(landing, /\/images\/onboarding\/cards\/eat-in-kitchen-800\.webp/);
});
