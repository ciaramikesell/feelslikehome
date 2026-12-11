// Home Discovery V9 — Work package B: the six-step journey's pure rules.
// docs/home-discovery-v9/work-package-b.md. Persistence and atomic
// confirmation against real PostgreSQL are in home-discovery-v9-journey-db.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  addCustomFeature, createHomeDiscoveryDraft, deselectPreset, discoveryLocationView, FRESH_PICKS, homeCollectionView,
  moveCollectionItem, normalizeHomeDiscoveryDraft, planHomeDiscoveryConfirmation, presetSelectionsForStep, relaxFirmRequirement,
  removeCollectionItem, resolveConfirmationConflict, selectPreset, setAmenitiesNoPreference, setImportantDestinations, setNearbyAmenities,
  setNeighborhoodPreference, setNeighborhoodSettings, setNeighborhoodSettingsNoPreference, setSearchEssential, undoCollectionRemoval,
  DRAFT_ERRORS,
} from '../src/lib/homeDiscoveryDraft.js';
import { NEARBY_AMENITIES, NEIGHBORHOOD_SETTINGS } from '../src/lib/homeDiscoveryCatalog.js';
import {
  amenityForText, collectionSummary, conflictValueText, DESTINATION_MINUTES, DISCOVERY_COMPLETION, essentialReview, isCustomAmenity,
  neighborhoodSettingLabels, parseDestinationInput,
} from '../src/lib/homeDiscoveryFlow.js';
import { computeMatch } from '../src/lib/matching.js';
import { register } from 'node:module';
import * as confirmationFlow from '../src/lib/homeDiscoveryConfirmation.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';

const { CONFIRMATION_OUTCOMES, runDiscoveryConfirmation } = confirmationFlow;
register('./support/aliasHooks.mjs', import.meta.url);
const drafts = await import('../src/lib/supabase/homeDiscoveryDrafts.js');

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const apply = (draft, ...ops) => ops.reduce((next, op) => op(next), draft);
const buckets = (draft) => Object.fromEntries(homeCollectionView(draft).map((bucket) => [bucket.key, bucket.items.map((item) => item.displayLabel)]));
const roundTrip = (draft) => normalizeHomeDiscoveryDraft(JSON.parse(JSON.stringify(draft)));
const tiers = (priorities, category) => normalizePriorities(priorities)[category].tiers;
const buyer = () => normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });

/* ------------------------------ Step 2: settings ------------------------------ */

test('neighborhood settings: the approved five, multi-select, kept through a save', () => {
  assert.deepEqual(NEIGHBORHOOD_SETTINGS.map((entry) => entry.label), ['Small town', 'Suburban', 'Urban', 'Rural', 'Lakeside / waterfront']);
  const draft = roundTrip(setNeighborhoodSettings(createHomeDiscoveryDraft(null), ['urban', 'suburban', 'urban', 'castle']));
  assert.deepEqual(draft.location.settings, ['suburban', 'urban'], 'deduplicated, in catalog order, unknown keys dropped');
  assert.deepEqual(neighborhoodSettingLabels(draft.location.settings), ['Suburban', 'Urban']);
});

test('neighborhood settings: "No preference" is exclusive both ways', () => {
  let draft = setNeighborhoodSettings(createHomeDiscoveryDraft(null), ['rural', 'small_town']);
  draft = setNeighborhoodSettingsNoPreference(draft, true);
  assert.deepEqual(draft.location.settings, []);
  assert.equal(draft.location.settingsNoPreference, true);
  draft = setNeighborhoodSettings(draft, ['lakeside']);
  assert.equal(draft.location.settingsNoPreference, false);
  assert.deepEqual(draft.location.settings, ['lakeside']);
});

test('neighborhood settings are context, never Match criteria (several choices are alternatives)', () => {
  const draft = setNeighborhoodSettings(createHomeDiscoveryDraft(null), ['urban', 'rural']);
  const { priorities, changes } = planHomeDiscoveryConfirmation(draft, buyer());
  assert.deepEqual(priorities.discoveryContext.neighborhoodSettings, ['urban', 'rural']);
  assert.deepEqual(changes, [{ type: 'location', key: 'neighborhoodSettings' }]);
  assert.deepEqual(tiers(priorities, 'location'), tiers(buyer(), 'location'), 'no location criterion added');
  // Match is identical with or without the settings.
  const home = { price: 500000, beds: 3 };
  assert.deepEqual(computeMatch(home, priorities), computeMatch(home, planHomeDiscoveryConfirmation(createHomeDiscoveryDraft(null), buyer()).priorities));
});

test('Lakeside setting and the Waterfront feature are distinct; the Waterfront pick is kept (fix)', () => {
  const draft = roundTrip(selectPreset(createHomeDiscoveryDraft(null), 'outdoor.waterfront'));
  assert.deepEqual(buckets(draft)[FRESH_PICKS], ['A waterfront setting']);
  const { priorities } = planHomeDiscoveryConfirmation(draft, buyer());
  assert.equal(tiers(priorities, 'location').Waterfront, 'important');
  assert.equal(priorities.discoveryContext?.neighborhoodSettings, undefined);
  // The preset's identity is not a neighborhood setting someone can toggle elsewhere.
  assert.throws(() => setNeighborhoodPreference(draft, 'Waterfront', { selected: true }), (error) => error.code === DRAFT_ERRORS.INVALID_VALUE);
});

test('location view: the draft first, then what was confirmed, then the private context', () => {
  let confirmed = buyer();
  confirmed = { ...confirmed, discoveryContext: { neighborhoodSettings: ['suburban'], nearbyAmenities: [{ key: 'parks_trails', label: 'Parks and walking trails' }] } };
  const privateContext = { importantDestinations: [{ label: 'Work', address: '1 Main St', maxDriveMinutes: 30 }] };
  const untouched = discoveryLocationView(createHomeDiscoveryDraft(confirmed), confirmed, privateContext);
  assert.deepEqual(untouched.settings, ['suburban']);
  assert.deepEqual(untouched.amenities.map((entry) => entry.key), ['parks_trails']);
  assert.equal(untouched.destinations[0].label, 'Work');
  const edited = discoveryLocationView(setNeighborhoodSettings(createHomeDiscoveryDraft(confirmed), ['urban']), confirmed, privateContext);
  assert.deepEqual(edited.settings, ['urban']);
});

/* ------------------------------ Step 2: amenities ------------------------------ */

test('amenities: approved wording, typed text matches either wording, the rest is the buyer’s own', () => {
  assert.equal(NEARBY_AMENITIES.length, 9);
  assert.deepEqual(amenityForText('  dining & NIGHTLIFE ').amenity, { key: 'dining_nightlife', label: 'Restaurants and nightlife' });
  assert.deepEqual(amenityForText('Public transportation.').amenity, { key: 'public_transit', label: 'Public transportation' });
  const own = amenityForText('A really good bakery');
  assert.equal(own.amenity.label, 'A really good bakery', 'wording kept');
  assert.ok(isCustomAmenity(own.amenity));
  assert.equal(amenityForText('a really  GOOD bakery').amenity.key, own.amenity.key, 'same key, so it is not added twice');
  assert.ok(amenityForText('   ').error);
});

test('amenities: "No preference" is exclusive both ways; custom amenities survive a save', () => {
  const custom = amenityForText('Bakery').amenity;
  let draft = setNearbyAmenities(createHomeDiscoveryDraft(null), [{ key: 'parks_trails', label: 'Parks and walking trails' }, custom]);
  assert.deepEqual(roundTrip(draft).location.nearbyAmenities.map((entry) => entry.label), ['Parks and walking trails', 'Bakery']);
  draft = setAmenitiesNoPreference(draft, true);
  assert.deepEqual(draft.location.nearbyAmenities, []);
  draft = setNearbyAmenities(draft, [custom]);
  assert.equal(draft.location.amenitiesNoPreference, false);
});

/* ------------------------------ Step 2: destinations ------------------------------ */

test('destinations: validated input, a fixed set of driving times, no result invented', () => {
  assert.deepEqual(parseDestinationInput({ label: ' Work ', address: '100  Main St', maxDriveMinutes: '30' }), { destination: { label: 'Work', address: '100 Main St', maxDriveMinutes: 30 } });
  assert.equal(parseDestinationInput({ label: 'Gym', address: 'Elm Rd', maxDriveMinutes: '' }).destination.maxDriveMinutes, null);
  const bad = parseDestinationInput({ label: '', address: '', maxDriveMinutes: '7' });
  assert.deepEqual(Object.keys(bad.errors).sort(), ['address', 'label', 'maxDriveMinutes']);
  assert.ok(DESTINATION_MINUTES.every((minutes) => Number.isInteger(minutes)));
  const screen = read('src/components/discovery/NeighborhoodScreen.jsx');
  assert.match(screen, /not checked yet/);
  assert.match(screen, /Driving-time checks aren’t available yet\./);
});

test('destinations: private context only, never in the shared preferences document', () => {
  const draft = setImportantDestinations(createHomeDiscoveryDraft(null), [{ label: 'Work', address: '100 Main Street', maxDriveMinutes: 45 }]);
  const plan = planHomeDiscoveryConfirmation(draft, buyer());
  assert.ok(!JSON.stringify(plan.priorities).includes('100 Main Street'));
  assert.equal(plan.privateContext.importantDestinations[0].address, '100 Main Street');
});

/* ---------------------------- Steps 3–5: features ---------------------------- */

test('a selection lands in Fresh Picks at once; deselecting removes it; the cards follow the collection', () => {
  let draft = selectPreset(createHomeDiscoveryDraft(null), 'kitchen.walk-in-pantry');
  assert.deepEqual(buckets(draft)[FRESH_PICKS], ['Walk-in pantry']);
  assert.equal(presetSelectionsForStep(draft, 3).find((entry) => entry.id === 'kitchen.walk-in-pantry').selected, true);
  draft = moveCollectionItem(draft, 'features:Walk-in Pantry', 'must');
  assert.equal(presetSelectionsForStep(draft, 3).find((entry) => entry.id === 'kitchen.walk-in-pantry').bucket, 'must');
  draft = deselectPreset(draft, 'kitchen.walk-in-pantry');
  assert.equal(collectionSummary(homeCollectionView(draft)).total, 0);
});

test('custom features keep their wording and dedupe canonically against presets and each other', () => {
  let draft = addCustomFeature(createHomeDiscoveryDraft(null), 'Coffee bar');
  draft = addCustomFeature(draft, '  coffee   BAR ');
  draft = selectPreset(draft, 'kitchen.walk-in-pantry');
  // Exact-meaning comparison (case, spacing, quotes, a full stop), never semantic.
  draft = addCustomFeature(draft, 'walk-in PANTRY.');
  const view = homeCollectionView(draft);
  assert.equal(collectionSummary(view).total, 2);
  assert.deepEqual(buckets(draft)[FRESH_PICKS], ['Coffee bar', 'Walk-in pantry']);
  assert.equal(view[0].items[0].source, 'custom');
});

test('garage: attached and detached are alternatives (one feature); capacity is a separate essential', () => {
  let draft = selectPreset(createHomeDiscoveryDraft(null), 'additional.attached-garage');
  draft = selectPreset(draft, 'additional.detached-garage');
  draft = setSearchEssential(draft, 'garageSpacesMin', { value: '2' });
  assert.equal(collectionSummary(homeCollectionView(draft)).total, 1);
  const { priorities } = planHomeDiscoveryConfirmation(draft, buyer());
  assert.equal(priorities.exterior.garagePreference, 'any');
  assert.equal(String(priorities.garageSpacesMin.value), '2');
  // One garage criterion scored once, not two.
  assert.equal(Object.keys(tiers(priorities, 'exterior')).filter((label) => /garage/i.test(label)).length, 1);
});

test('Mudroom stays behind its gate; single-floor living never implies accessibility', () => {
  const step4 = presetSelectionsForStep(createHomeDiscoveryDraft(null), 4);
  const step3 = presetSelectionsForStep(createHomeDiscoveryDraft(null), 3);
  assert.equal(step3.find((entry) => entry.id === 'lifestyle.mudroom').available, false);
  const draft = selectPreset(createHomeDiscoveryDraft(null), 'functionality.single-floor-living');
  assert.deepEqual(buckets(draft)[FRESH_PICKS], ['Single-floor living']);
  assert.ok(step4.some((entry) => entry.id === 'functionality.ada-accessibility'));
  assert.equal(presetSelectionsForStep(draft, 4).find((entry) => entry.id === 'functionality.ada-accessibility').selected, false);
});

/* ---------------------------- Home Collection ---------------------------- */

test('removal is undoable and is not a negative preference; a removed pick is never re-added silently', () => {
  let draft = apply(createHomeDiscoveryDraft(null), (d) => selectPreset(d, 'outdoor.patio-deck'), (d) => selectPreset(d, 'architectural.fireplace'));
  draft = removeCollectionItem(draft, 'features:Fireplace');
  const plan = planHomeDiscoveryConfirmation(draft, buyer());
  assert.equal(tiers(plan.priorities, 'features').Fireplace, undefined, 'not recorded as unwanted');
  assert.deepEqual(buckets(roundTrip(draft))[FRESH_PICKS], ['Patio or deck']);
  draft = undoCollectionRemoval(draft, 'features:Fireplace');
  assert.deepEqual(buckets(draft)[FRESH_PICKS], ['Patio or deck', 'Fireplace']);
});

test('prioritizing is optional: unsorted Fresh Picks confirm as Important; sorted levels are kept', () => {
  let draft = apply(createHomeDiscoveryDraft(null), (d) => selectPreset(d, 'kitchen.countertop-seating'), (d) => selectPreset(d, 'outdoor.patio-deck'), (d) => addCustomFeature(d, 'Coffee bar'));
  draft = moveCollectionItem(draft, 'features:Coffee bar', 'nice');
  const { priorities } = planHomeDiscoveryConfirmation(draft, buyer());
  assert.equal(tiers(priorities, 'features')['Coffee bar'], 'nice');
  const all = { ...tiers(priorities, 'features'), ...tiers(priorities, 'exterior') };
  assert.equal(Object.values(all).filter((tier) => tier === 'important').length, 2);
});

test('returning buyer: confirmed levels and manual levels are preserved; an unsorted re-pick keeps its level', () => {
  let confirmed = addCriterion(buyer(), { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, 'must');
  confirmed = addCriterion(confirmed, { categoryKey: 'exterior', label: 'Garden Space', kind: 'check' }, 'nice');
  const draft = selectPreset(selectPreset(createHomeDiscoveryDraft(confirmed), 'architectural.fireplace'), 'outdoor.gardening-space');
  const { priorities, conflicts } = planHomeDiscoveryConfirmation(draft, confirmed);
  assert.deepEqual(conflicts, []);
  assert.equal(tiers(priorities, 'features').Fireplace, 'must');
  assert.equal(tiers(priorities, 'exterior')['Garden Space'], 'nice');
});

/* ------------------------------ Final review ------------------------------ */

test('review: essentials show a value and Firm / Flexible, or "Not set"', () => {
  assert.deepEqual(essentialReview({ field: 'budget', value: '650000', firm: true }), { field: 'budget', label: 'Maximum budget', display: '$650,000', firmness: 'Firm' });
  assert.equal(essentialReview({ field: 'garageSpacesMin', value: '1', firm: false }).display, '1 car');
  assert.equal(essentialReview({ field: 'bedsMin', value: '3', firm: false }).firmness, 'Flexible');
  assert.deepEqual(essentialReview({ field: 'lotSizeTarget', value: '', firm: false }).firmness, null);
});

test('conflict: a budget changed elsewhere is shown as the approved card and resolved either way', () => {
  const confirmed = { ...buyer(), budget: { value: '650000', tier: 'must' } };
  const atStart = { ...buyer(), budget: { value: '600000', tier: 'must' } };
  const draft = relaxFirmRequirement(setSearchEssential(createHomeDiscoveryDraft(atStart), 'budget', { value: '700000' }), 'budget');
  const [conflict] = planHomeDiscoveryConfirmation(draft, confirmed).conflicts;
  assert.equal(conflictValueText(conflict, conflict.current), '$650,000 · Firm');
  assert.equal(conflictValueText(conflict, conflict.discovery), '$700,000 · Flexible');
  const kept = planHomeDiscoveryConfirmation(resolveConfirmationConflict(draft, conflict.id, 'keep_current', confirmed), confirmed);
  assert.deepEqual(kept.conflicts, []);
  assert.deepEqual([kept.priorities.budget.value, kept.priorities.budget.tier], ['650000', 'must']);
  const used = planHomeDiscoveryConfirmation(resolveConfirmationConflict(draft, conflict.id, 'use_discovery', confirmed), confirmed);
  assert.deepEqual([used.priorities.budget.value, used.priorities.budget.tier], ['700000', 'important']);
});

/* ------------------------------ the screens ------------------------------ */

test('screens: approved copy, no Skip on the review, and the post-confirmation hand-off', () => {
  const flow = read('src/components/discovery/HomeDiscovery.jsx');
  assert.match(flow, /continueLabel=\{isReview \? 'Reveal my Home Profile' : 'Continue'\}/);
  assert.match(flow, /onSkip=\{next \? \(\) => goTo\(next\) : null\}/, 'no Skip on the last step');
  const review = read('src/components/discovery/FinalReviewScreen.jsx');
  assert.match(review, /Any Fresh Picks you leave unsorted become Important when you reveal your Home Profile\./);
  assert.match(review, /This choice is applied only when you confirm your Home Profile\./);
  // Work package C: confirmation opens the permanent Home Profile, as its reveal.
  assert.equal(DISCOVERY_COMPLETION.href, '/profile?reveal=1');
  assert.match(flow, /leave\(DISCOVERY_COMPLETION\.href\)/);
  // Confirmation goes through the shared, tested runDiscoveryConfirmation.
  assert.match(flow, /runDiscoveryConfirmation\(\{ services, flush, attempt: confirmation\.current \}\)/);
  assert.match(flow, /const reveal = async \(\) => \{\s*if \(busy\) return;/, 'a second click while confirming does nothing');
});

test('privacy: the co-buyer page passes only a name and an intent, never the owner’s preferences or destinations', () => {
  const page = read('src/app/discovery/page.js');
  const client = page.slice(page.indexOf('<DiscoveryApp'));
  assert.ok(!/collaborator|commuteDestinations|priorities=/.test(client));
  assert.match(page, /invitedBy = collaborator\?\.displayName \|\| null;/);
});

/* ------------------- confirmation: lost responses and retries ------------------- */

// A stand-in for the database behind discoveryServices, with the same rules:
// one open draft, an idempotent confirmationId, review refused once closed.
// `lose` makes the next confirm write and then lose its response; `down`
// makes the follow-up status read fail too (the network is still out).
function fakeDatabase({ conflicts = [] } = {}) {
  const db = { status: 'in_progress', revision: 3, confirmationId: null, writes: 0, calls: { review: 0, confirm: 0, status: 0 }, lose: false, failBeforeWrite: false, down: false, conflicts };
  const offline = () => { if (db.down) throw new TypeError('Failed to fetch'); };
  db.services = {
    async review() {
      db.calls.review += 1;
      if (db.status !== 'in_progress') throw Object.assign(new Error('There is no Discovery in progress'), { code: 'home_discovery_draft_conflict' });
      return { reviewedRevision: db.revision, conflicts: db.conflicts, changes: [], confirmed: { budget: { value: '650000' } } };
    },
    async confirm({ reviewedRevision, confirmationId }) {
      db.calls.confirm += 1;
      if (db.failBeforeWrite) throw new TypeError('Failed to fetch');
      if (db.status === 'confirmed') {
        if (db.confirmationId === confirmationId) return { outcome: 'already_confirmed' };
        throw Object.assign(new Error('closed'), { code: 'home_discovery_draft_conflict' });
      }
      if (db.conflicts.length) throw Object.assign(new Error('conflicts'), { code: 'home_discovery_conflicts_unresolved', conflicts: db.conflicts });
      if (reviewedRevision !== db.revision) throw Object.assign(new Error('stale'), { code: 'home_discovery_draft_conflict' });
      db.status = 'confirmed'; db.confirmationId = confirmationId; db.writes += 1;
      if (db.lose) throw new TypeError('Failed to fetch');
      return { outcome: 'confirmed' };
    },
    async confirmationStatus(confirmationId) {
      db.calls.status += 1; offline();
      if (db.status === 'confirmed') return db.confirmationId === confirmationId ? 'confirmed' : 'other';
      return 'in_progress';
    },
  };
  return db;
}
let ids = 0;
const confirmOnce = (db, attempt, flush = async () => true) => runDiscoveryConfirmation({ services: db.services, flush, attempt, makeId: () => `id-${(ids += 1)}` });

test('lost response: a confirmation that succeeded is recovered on retry, without reviewing or writing again', async () => {
  const db = fakeDatabase();
  const attempt = {};
  // The write succeeds, the response is lost, and the network is still down.
  db.lose = true;
  db.down = true;
  const first = await confirmOnce(db, attempt);
  assert.equal(first.outcome, CONFIRMATION_OUTCOMES.UNKNOWN, 'neither success nor "nothing changed" is claimed');
  assert.equal(db.writes, 1);
  // The old path would now fail: the draft is closed, so review is refused.
  db.down = false;
  await assert.rejects(db.services.review(), (error) => error.code === 'home_discovery_draft_conflict');
  const reviewsBefore = db.calls.review;
  // The retry recognises its own confirmation.
  let flushed = 0;
  const retry = await confirmOnce(db, attempt, async () => { flushed += 1; return false; });
  assert.deepEqual(retry, { outcome: CONFIRMATION_OUTCOMES.CONFIRMED, recovered: true });
  assert.equal(db.writes, 1, 'no second write');
  assert.equal(db.calls.review, reviewsBefore, 'no review of the closed draft');
  assert.equal(flushed, 0, 'no save attempted against the closed draft');
  assert.equal(db.calls.confirm, 1);
});

test('lost response: when the check can be made at once, the buyer goes straight to the confirmed view', async () => {
  const db = fakeDatabase();
  db.lose = true;
  const result = await confirmOnce(db, {});
  assert.deepEqual(result, { outcome: CONFIRMATION_OUTCOMES.CONFIRMED, recovered: true });
  assert.equal(db.writes, 1);
});

test('a genuinely failed confirmation says nothing changed, and the retry confirms once with the same id', async () => {
  const db = fakeDatabase();
  const attempt = {};
  db.failBeforeWrite = true;
  assert.equal((await confirmOnce(db, attempt)).outcome, CONFIRMATION_OUTCOMES.FAILED);
  assert.equal(db.writes, 0);
  const firstId = attempt.id;
  db.failBeforeWrite = false;
  assert.equal((await confirmOnce(db, attempt)).outcome, CONFIRMATION_OUTCOMES.CONFIRMED);
  assert.equal(attempt.id, firstId, 'same revision, same confirmationId');
  assert.equal(db.writes, 1);
});

test('unresolved conflicts, a changed draft and a failed save are unchanged; a new revision gets a new id', async () => {
  const conflicted = fakeDatabase({ conflicts: [{ id: 'essential:budget' }] });
  const result = await confirmOnce(conflicted, {});
  assert.equal(result.outcome, CONFIRMATION_OUTCOMES.CONFLICTS);
  assert.equal(conflicted.calls.confirm, 0);
  assert.equal(conflicted.writes, 0);

  const stale = fakeDatabase();
  const attempt = {};
  stale.failBeforeWrite = true;
  await confirmOnce(stale, attempt);
  const firstId = attempt.id;
  stale.failBeforeWrite = false;
  stale.revision = 4; // the buyer changed the draft before retrying
  assert.equal((await confirmOnce(stale, attempt)).outcome, CONFIRMATION_OUTCOMES.CONFIRMED);
  assert.notEqual(attempt.id, firstId);

  const closedElsewhere = fakeDatabase();
  closedElsewhere.status = 'confirmed'; closedElsewhere.confirmationId = 'another-tab';
  assert.equal((await confirmOnce(closedElsewhere, {})).outcome, CONFIRMATION_OUTCOMES.RELOADED);

  const unsaved = fakeDatabase();
  assert.equal((await confirmOnce(unsaved, {}, async () => false)).outcome, CONFIRMATION_OUTCOMES.BLOCKED);
  assert.equal(unsaved.calls.review, 0);
});

test('post-confirmation copy: no claim that chosen features are verified or that unknowns count', () => {
  const review = read('src/components/discovery/FinalReviewScreen.jsx');
  const screen = review.slice(review.indexOf('export function ConfirmedScreen'));
  assert.match(screen, /Choosing a feature doesn’t mean a home has it\. Until you or the listing confirm a feature, it stays Unknown, and Unknown never counts against a home\./);
  assert.ok(!/every home|verified/.test(screen));
});

test('the confirmation flow uses the data layer’s error codes', () => {
  assert.equal(confirmationFlow.DRAFT_CONFLICT, drafts.DRAFT_CONFLICT);
  assert.equal(confirmationFlow.CONFLICTS_UNRESOLVED, drafts.CONFLICTS_UNRESOLVED);
});
