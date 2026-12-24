// Home Discovery V9 — garage, basement and yard in The Basics, the 24-feature
// gallery, and what both keep from earlier profiles and drafts.
// docs/home-discovery-v9/three-step-onboarding.md. The SQL scorer is checked by
// home-discovery-basics-db.test.js; the screens by scripts/visual/discovery-e2e.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

import {
  addCustomFeature, basicsFeaturesView, createHomeDiscoveryDraft, discoveryGalleryView, discoveryPrioritiesView, featureSuggestions, moveCollectionItem,
  normalizeHomeDiscoveryDraft, planHomeDiscoveryConfirmation, removeCollectionItem, selectPreset, setDiscoveryPriority, setGarageType, setSearchEssential,
  toggleBasement, toggleYard,
} from '../src/lib/homeDiscoveryDraft.js';
import { BASEMENT_CHOICES, GARAGE_CAPACITY_CHOICES, GARAGE_TYPE_CHOICES, YARD_CHOICES, garageCapacityChoice, priorityText } from '../src/lib/homeDiscoveryFlow.js';
import { BASICS_FEATURE_IDS, HOME_DISCOVERY_GALLERY_IDS, homeDiscoveryPreset, presetIdentityKey } from '../src/lib/homeDiscoveryCatalog.js';
import { ONBOARDING_PHOTOS, cardImage } from '../src/lib/onboardingImages.js';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion, setGaragePreference } from '../src/lib/searchProfile.js';
import { homeProfileView } from '../src/lib/homeProfile.js';

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const start = (confirmed = null) => createHomeDiscoveryDraft(confirmed);
const apply = (draft, ...ops) => ops.reduce((next, op) => op(next), draft);
const roundTrip = (draft) => normalizeHomeDiscoveryDraft(JSON.parse(JSON.stringify(draft)));
const plan = (draft, confirmed = null) => planHomeDiscoveryConfirmation(draft, confirmed);
const listed = (draft, confirmed = null) => discoveryPrioritiesView(draft, confirmed).map((entry) => priorityText(entry));
const buyer = () => normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });
const withCheck = (p, categoryKey, label, tier) => addCriterion(p, { categoryKey, label, kind: 'check' }, tier);
const line = (match, key) => match.allSelected.find((entry) => entry.key === key);
const outcome = (match, key) => { const item = line(match, key); return item.evaluated ? item.met : null; };

/* ------------------------------------ garage ------------------------------------ */

test('garage capacity: the six offered amounts, fractions included; Any writes nothing', () => {
  assert.deepEqual(GARAGE_CAPACITY_CHOICES.map((choice) => choice.label), ['Any', '1', '1.5', '2', '2.5', '3+']);
  for (const { key } of GARAGE_CAPACITY_CHOICES.filter((choice) => choice.key !== 'any')) {
    const { priorities } = plan(roundTrip(setSearchEssential(start(), 'garageSpacesMin', { value: key })));
    assert.deepEqual(priorities.garageSpacesMin, { value: key, tier: 'important' }, key);
    assert.deepEqual(garageCapacityChoice(key), { key, exact: null });
  }
  const cleared = setSearchEssential(setSearchEssential(start(), 'garageSpacesMin', { value: '1.5' }), 'garageSpacesMin', { value: '' });
  assert.deepEqual([plan(cleared).changes, listed(cleared)], [[], []]);
  assert.deepEqual(garageCapacityChoice(''), { key: 'any', exact: null });
  // Amounts the segments don't hold keep their exact value.
  assert.deepEqual(garageCapacityChoice('4'), { key: '3', exact: '4' });
  assert.deepEqual(garageCapacityChoice('0.5'), { key: null, exact: '0.5' });
});

test('garage type: optional, and possible without a capacity; Either is no preference', () => {
  assert.deepEqual(GARAGE_TYPE_CHOICES.map((choice) => choice.label), ['Either', 'Attached', 'Detached']);
  const detached = roundTrip(setGarageType(start(), 'detached'));
  assert.equal(basicsFeaturesView(detached).garageType, 'detached');
  assert.deepEqual(listed(detached), ['Detached garage']);
  const { priorities } = plan(detached);
  assert.deepEqual([priorities.exterior.tiers, priorities.exterior.garagePreference, priorities.garageSpacesMin], [{ Garage: 'important' }, 'detached', undefined]);
  // Switching keeps the level; Either takes the preference back.
  const switched = setGarageType(moveCollectionItem(detached, 'exterior:Garage', 'must'), 'attached');
  assert.deepEqual([plan(switched).priorities.exterior.garagePreference, plan(switched).priorities.exterior.tiers.Garage], ['attached', 'must']);
  assert.deepEqual([plan(setGarageType(switched, null)).changes, listed(setGarageType(switched, null))], [[], []]);
  // A capacity alone says nothing about the type.
  const capacity = setSearchEssential(start(), 'garageSpacesMin', { value: '2' });
  assert.equal(basicsFeaturesView(capacity).garageType, null);
  assert.deepEqual(plan(capacity).priorities.exterior.tiers, {});
  assert.deepEqual(plan(setGarageType(capacity, null)).priorities, plan(capacity).priorities);
});

test('garage: a capacity and an either-type garage are one ranking entry, unless the garage matters more', () => {
  const either = (tier) => setGaragePreference(withCheck(buyer(), 'exterior', 'Garage', tier), 'any');
  const ranked = (tier, level) => listed(setDiscoveryPriority(setSearchEssential(start(either(tier)), 'garageSpacesMin', { value: '2' }), 'essential:garageSpacesMin', level), either(tier));
  assert.deepEqual(ranked('important', 'important'), ['Garage for at least 2 cars']);
  assert.deepEqual(ranked('must', 'important'), ['Garage for at least 2 cars', 'Garage']);
  // A type beside a capacity is its own wish.
  assert.deepEqual(listed(setGarageType(setSearchEssential(start(), 'garageSpacesMin', { value: '2' }), 'attached')), ['Garage for at least 2 cars', 'Attached garage']);
  // An either-type garage confirmed before is shown, kept, and returned to by Either.
  const confirmed = either('must');
  const draft = start(confirmed);
  assert.deepEqual([basicsFeaturesView(draft).garageAny, basicsFeaturesView(draft).garageType], [true, null]);
  assert.deepEqual(plan(setGarageType(setGarageType(draft, 'attached'), null), confirmed).changes, []);
});

/* ----------------------------------- basement ----------------------------------- */

test('basement: Full, Finished and Walkout can be wanted together; Any clears them and is never ranked', () => {
  let draft = apply(start(), (d) => toggleBasement(d, 'full'), (d) => toggleBasement(d, 'finished'), (d) => toggleBasement(d, 'walkout'));
  assert.deepEqual(basicsFeaturesView(draft).basement, ['full', 'finished', 'walkout']);
  assert.deepEqual(plan(roundTrip(draft)).priorities.features.tiers, { 'Full Basement': 'important', 'Finished basement': 'important', 'Walkout basement': 'important' });
  draft = toggleBasement(draft, 'finished');
  assert.deepEqual(basicsFeaturesView(draft).basement, ['full', 'walkout']);
  draft = toggleBasement(draft, null);
  assert.deepEqual([basicsFeaturesView(draft).basement, plan(draft).changes, listed(draft)], [[], [], []]);
});

/* ------------------------------------- yard ------------------------------------- */

test('yard: Unfenced excludes both fences; a fence and a privacy fence stay separate wishes; Any clears', () => {
  let draft = apply(start(), (d) => toggleYard(d, 'fenced'), (d) => toggleYard(d, 'privacy'));
  assert.deepEqual(plan(draft).priorities.exterior.tiers, { 'Fenced yard': 'important', 'Privacy Fencing': 'important' });
  draft = roundTrip(toggleYard(draft, 'unfenced'));
  assert.deepEqual(basicsFeaturesView(draft).yard, ['unfenced']);
  assert.deepEqual(plan(draft).priorities.exterior.tiers, { 'Unfenced Yard': 'important' });
  assert.deepEqual(basicsFeaturesView(toggleYard(draft, 'privacy')).yard, ['privacy']);
  assert.deepEqual(plan(toggleYard(draft, null)).changes, []);
  // A privacy fence is not the Privacy preference, in either direction.
  const fence = plan(toggleYard(start(), 'privacy')).priorities;
  assert.deepEqual(fence.location.tiers, {});
  assert.equal(outcome(computeMatch({ price: 1, checks: { 'exterior:Privacy Fencing': true } }, withCheck(buyer(), 'location', 'Privacy', 'must')), 'location:Privacy'), null);
});

test('no preference, Yes, No and Unknown stay four different things; absence is never read from silence', () => {
  assert.equal(computeMatch({ price: 1, checks: { 'exterior:Unfenced Yard': true } }, plan(start()).priorities), null, 'no preference: nothing to score');
  for (const [key, choose] of [['exterior:Unfenced Yard', (d) => toggleYard(d, 'unfenced')], ['exterior:Privacy Fencing', (d) => toggleYard(d, 'privacy')],
    ['exterior:Fenced yard', (d) => toggleYard(d, 'fenced')], ['features:Full Basement', (d) => toggleBasement(d, 'full')], ['location:Parks nearby', (d) => selectPreset(d, 'location.parks-trails')]]) {
    const { priorities } = plan(choose(start()));
    const read = (checks, extra = {}) => outcome(computeMatch({ price: 1, checks, ...extra }, priorities), key);
    assert.deepEqual([read({ [key]: true }), read({ [key]: 'no' }), read({}), read({ [key]: false })], [true, false, null, null], key);
  }
  // Nothing about a fence, and nothing in the listing, answers Unfenced.
  const unfenced = plan(toggleYard(start(), 'unfenced')).priorities;
  for (const home of [{ notes: 'Open yard, no fence' }, { checks: { 'exterior:Fenced yard': 'no' } }, { checks: { 'exterior:Privacy Fencing': 'no' } }]) {
    assert.equal(outcome(computeMatch({ price: 1, ...home }, unfenced), 'exterior:Unfenced Yard'), null, JSON.stringify(home));
  }
});

test('None (no garage, no basement) is not offered: neither scorer has a preference that means it', () => {
  for (const choices of [GARAGE_CAPACITY_CHOICES, BASEMENT_CHOICES]) assert.ok(!choices.some((choice) => /none|no /i.test(choice.label)));
  assert.deepEqual(BASEMENT_CHOICES.map((choice) => choice.label), ['Any', 'Full', 'Finished', 'Walkout']);
  assert.deepEqual(YARD_CHOICES.map((choice) => choice.label), ['Any', 'Unfenced', 'Fenced', 'Privacy fence']);
  // Why: a zero minimum is not a requirement, so it could only look like a choice.
  assert.throws(() => setSearchEssential(start(), 'garageSpacesMin', { value: '0' }), /positive/);
  assert.equal(computeMatch({ price: 1, garageType: 'none', garageSpaces: '0' }, normalizePriorities({ ...buyer(), garageSpacesMin: { value: '0', tier: 'must' } })), null);
});

/* ------------------------- earlier profiles and drafts ------------------------- */

function earlier() {
  let p = { ...buyer(), garageSpacesMin: { value: '1.5', tier: 'nice' }, preferredPropertyTypes: { values: ['condo'], tier: 'must' }, homeLayout: { values: ['Ranch'], tier: 'important' }, homeCondition: { values: ['Move-In Ready'], tier: 'nice' } };
  p = setGaragePreference(withCheck(p, 'exterior', 'Garage', 'must'), 'detached');
  p = withCheck(withCheck(p, 'features', 'Finished basement', 'must'), 'features', 'Walkout basement', 'nice');
  p = withCheck(withCheck(p, 'exterior', 'Fenced yard', 'must'), 'exterior', 'Privacy Fencing', 'nice');
  p = withCheck(withCheck(p, 'location', 'Privacy', 'must'), 'location', 'Parks nearby', 'nice');
  return JSON.parse(JSON.stringify(normalizePriorities(p)));
}

test('existing profile: every moved preference shows once at its confirmed level; confirming changes nothing', () => {
  const confirmed = earlier();
  const draft = start(confirmed);
  assert.deepEqual(basicsFeaturesView(draft), { garageType: 'detached', garageAny: false, basement: ['finished', 'walkout'], yard: ['fenced', 'privacy'] });
  assert.deepEqual(plan(draft, confirmed).changes, []);
  assert.deepEqual(plan(draft, confirmed).priorities, confirmed, 'home type, layout and condition included');
  const names = listed(draft, confirmed);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(names, ['Garage for at least 1.5 cars', 'Detached garage', 'Finished basement', 'Walkout basement', 'Fenced yard', 'Privacy fence', 'Privacy', 'Nearby Parks & Trails']);
  assert.deepEqual(discoveryPrioritiesView(draft, confirmed).map((entry) => entry.level), ['nice', 'must', 'must', 'nice', 'must', 'nice', 'must', 'nice']);
  // None of them is repeated on Step 2, which still lists Privacy.
  assert.deepEqual(discoveryGalleryView(draft).others.map((entry) => entry.label), ['Privacy']);
});

test('Privacy: kept as chosen, never replaced by or turned into Nearby Parks & Trails', () => {
  const confirmed = JSON.parse(JSON.stringify(withCheck(buyer(), 'location', 'Privacy', 'must')));
  const draft = start(confirmed);
  const parks = discoveryGalleryView(draft).groups.flatMap((group) => group.cards).find((card) => card.id === 'location.parks-trails');
  assert.equal(parks.selected, false);
  assert.deepEqual(plan(selectPreset(draft, 'location.parks-trails'), confirmed).priorities.location.tiers, { Privacy: 'must', 'Parks nearby': 'important' });
  // It can still be added by name.
  assert.deepEqual(Object.keys(addCustomFeature(start(), 'privacy').collection), ['location:Privacy']);
});

test('unfinished draft from the 30-card gallery: moved features keep their selection and level', () => {
  const old = apply(start(), (d) => selectPreset(d, 'additional.attached-garage'), (d) => selectPreset(d, 'additional.detached-garage'), (d) => selectPreset(d, 'additional.full-basement'),
    (d) => selectPreset(d, 'outdoor.fenced-yard'), (d) => selectPreset(d, 'location.privacy'), (d) => moveCollectionItem(d, 'features:Full Basement', 'must'), (d) => moveCollectionItem(d, 'location:Privacy', 'nice'));
  const draft = roundTrip(old);
  assert.deepEqual(basicsFeaturesView(draft), { garageType: null, garageAny: true, basement: ['full'], yard: ['fenced'] });
  const { priorities } = plan(draft);
  assert.deepEqual([priorities.features.tiers, priorities.exterior.tiers, priorities.exterior.garagePreference, priorities.location.tiers],
    [{ 'Full Basement': 'must' }, { Garage: 'important', 'Fenced yard': 'important' }, 'any', { Privacy: 'nice' }]);
});

/* ------------------------------- the 24-card gallery ------------------------------- */

test('photographs: all 24 cards load a founder photograph, never an illustration; each card has its own', () => {
  const EXPECTED = {
    'functionality.single-floor-living': 'single-floor-living.jpg', 'functionality.ada-accessibility': 'accessibility-features.jpg', 'lifestyle.walk-in-closet': 'walk-in-closet.jpg',
    'location.no-hoa': 'no-hoa.jpg', 'location.public-transportation': 'public-transportation-access.jpg', 'location.walkable-neighborhood': 'sidewalks.webp',
    'location.parks-trails': 'parks-nearby.webp', // stand-in until nearby-parks-and-trails.jpg is uploaded
  };
  const arts = HOME_DISCOVERY_GALLERY_IDS.map((id) => homeDiscoveryPreset(id).image.art);
  assert.equal(new Set(arts).size, 24);
  for (const id of HOME_DISCOVERY_GALLERY_IDS) {
    const { art, status } = homeDiscoveryPreset(id).image;
    const image = cardImage(art);
    assert.deepEqual([status, image.kind], ['photo', 'photo'], id);
    if (EXPECTED[id]) assert.equal(ONBOARDING_PHOTOS[art].file, EXPECTED[id], id);
    for (const src of [image.src, ...String(image.srcSet || '').split(',').map((part) => part.trim().split(' ')[0]).filter(Boolean)]) assert.ok(existsSync(new URL(`public${src}`, ROOT)), src);
  }
});

test('Nearby Parks & Trails: one existing preference, ranked and shown in the Home Profile; nothing looks parks up', () => {
  const preset = homeDiscoveryPreset('location.parks-trails');
  assert.equal(presetIdentityKey(preset), 'location:Parks nearby');
  for (const typed of ['Parks nearby', 'Parks Nearby', 'parks and trails', 'Nearby Parks & Trails']) assert.deepEqual(Object.keys(addCustomFeature(start(), typed).collection), ['location:Parks nearby'], typed);
  const doc = plan(roundTrip(setDiscoveryPriority(selectPreset(start(), preset.id), 'location:Parks nearby', 'must'))).priorities;
  assert.equal(doc.location.tiers['Parks nearby'], 'must');
  assert.match(JSON.stringify(homeProfileView(doc, null)), /Nearby Parks & Trails/);
  // The unscored amenity a buyer may have saved earlier is separate, and stays.
  const amenity = { ...doc, discoveryContext: { neighborhoodSettings: [], nearbyAmenities: [{ key: 'parks_trails', label: 'Parks and walking trails' }] } };
  assert.deepEqual(plan(start(amenity), amenity).changes, []);
  for (const path of ['src/app/api/commute/route.js', 'src/lib/supabase/personalDestinations.js']) assert.doesNotMatch(read(path), /parks/i, path);
});

test('Add your own: existing preferences are suggested first, removed cards included; choosing one never makes a duplicate', () => {
  const offered = (text, draft = start()) => featureSuggestions(draft, text).map((entry) => entry.label);
  assert.ok(offered('privacy').includes('Privacy') && offered('privacy').includes('Privacy fence'));
  assert.ok(offered('park').includes('Nearby Parks & Trails'));
  assert.ok(offered('basement').length >= 3);
  assert.deepEqual(offered('sauna'), []);
  for (const { text, label } of featureSuggestions(start(), 'privacy')) {
    const [item] = Object.values(addCustomFeature(start(), text).collection);
    assert.notEqual(item.source, 'custom', label);
  }
  assert.ok(!offered('privacy', selectPreset(start(), 'location.privacy')).includes('Privacy'), 'not suggested once chosen');
});

test('every Basics choice can be taken back from the review, undoably', () => {
  for (const id of BASICS_FEATURE_IDS) {
    const draft = selectPreset(start(), id);
    assert.deepEqual(plan(removeCollectionItem(draft, presetIdentityKey(homeDiscoveryPreset(id)))).changes, [], id);
  }
});
