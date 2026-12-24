// Touring Experience D1 (docs/touring-experience/d1-implementation.md):
// lifecycle views and strips, Before Your Visit, start / cancel orchestration,
// flag gating and the D1 boundaries. The database half is
// touring-reflections-db.test.js and touring-reflections-check-db.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

import {
  LEGACY_ROUTE_VIEWS, normalizeTouringView, touringCounts, touringEligible, touringMembership, touringViewHomes, touringViewHref,
  tourStripCopy, tourStripState, isTourStarted, TOURING_EMPTY_STATES, TOURING_VIEWS,
} from '../src/lib/touringLifecycle.js';
import {
  buildTourPreparation, CUSTOM_HINT, IMPORTANT_LIMIT, isVisitObservable, preparationHeadline, preparationSummary,
} from '../src/lib/tourPreparation.js';
import { createTourOperation, operationFor, runTourOperation } from '../src/lib/tourStartFlow.js';
import { TourReflectionError, TOUR_RESULTS } from '../src/lib/supabase/tourReflections.js';
import { computeMatch } from '../src/lib/matching.js';
import { defaultPriorities, normalizePriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';
import { homeDiscoveryV9Enabled, touringExperienceEnabled } from '../src/lib/featureFlags.js';

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');

/* ------------------------------ lifecycle views ------------------------------ */

const H = {
  saved: { id: 's', status: 'Saved' },
  want: { id: 'w', status: 'Want to Tour' },
  coBuyerWants: { id: 'c', status: 'Saved', coBuyerWantsToTour: true },
  toured: { id: 't', status: 'Want to Tour', touredAt: '2026-11-02T15:00:00Z' },
  favorite: { id: 'f', status: 'Saved', isFavorite: true },
  touredFavorite: { id: 'tf', status: 'Saved', isFavorite: true, touredAt: '2026-11-01T15:00:00Z' },
  archived: { id: 'a', status: 'Archived', isFavorite: true, touredAt: '2026-10-01T15:00:00Z' },
  passed: { id: 'p', status: 'Passed' },
};
const ALL = Object.values(H);
const ids = (homes) => homes.map((home) => home.id);

test('views: five personal views with overlapping membership; Archived excludes the rest', () => {
  assert.deepEqual(TOURING_VIEWS.map((v) => v.label), ['All homes', 'Want to Tour', 'Toured', 'Favorites', 'Archived']);
  assert.deepEqual(ids(touringViewHomes(ALL, 'all')), ['s', 'w', 'c', 't', 'f', 'tf']);
  assert.deepEqual(ids(touringViewHomes(ALL, 'tour')), ['w'], 'Toured ends Want to Tour; a co-buyer’s interest never adds a home');
  assert.deepEqual(ids(touringViewHomes(ALL, 'toured')), ['t', 'tf']);
  assert.deepEqual(ids(touringViewHomes(ALL, 'favorites')), ['f', 'tf'], 'a Favorite can also be Toured');
  assert.deepEqual(ids(touringViewHomes(ALL, 'archived')), ['a', 'p']);
  assert.deepEqual(touringCounts(ALL), { all: 6, tour: 1, toured: 2, favorites: 2, archived: 2 });
  assert.deepEqual(touringMembership(H.archived), { all: false, tour: false, toured: false, favorites: false, archived: true });
});

test('views: unknown values fall back to All; legacy routes map to their view', () => {
  assert.equal(normalizeTouringView('TOUR'), 'tour');
  assert.equal(normalizeTouringView('reflections'), 'all');
  assert.equal(normalizeTouringView(null), 'all');
  assert.equal(touringViewHref('all'), '/homes');
  assert.equal(touringViewHref('favorites'), '/homes?view=favorites');
  assert.deepEqual(LEGACY_ROUTE_VIEWS, { tour: 'tour', favorites: 'favorites', archive: 'archived' });
});

test('empty states are personal: they never mention a co-buyer', () => {
  for (const { key } of TOURING_VIEWS) {
    const copy = TOURING_EMPTY_STATES[key];
    assert.ok(copy?.title && copy?.body, key);
    assert.doesNotMatch(`${copy.title} ${copy.body}`, /co-?buyer|partner|they |your team/i, key);
  }
});

test('strips: archived > tour started > favorite > toured > want > standard', () => {
  const started = { tourStartedAt: '2026-12-11T15:00:00Z', reflectedAt: null };
  assert.equal(tourStripState(H.saved, null), 'standard');
  assert.equal(tourStripState(H.coBuyerWants, null), 'standard');
  assert.equal(tourStripState(H.want, null), 'want');
  assert.equal(tourStripState(H.want, started), 'started');
  assert.equal(tourStripState(H.toured, null), 'toured');
  assert.equal(tourStripState(H.touredFavorite, null), 'favorite');
  assert.equal(tourStripState(H.archived, started), 'archived', 'an archived home never shows a tour in progress');
  assert.equal(isTourStarted(H.want, { ...started, reflectedAt: '2026-12-11T18:00:00Z' }), false, 'a reflection ends the tour');
  assert.equal(isTourStarted(H.want, { tourStartedAt: null }), false, 'a cancelled tour is not started');
});

test('strips: a date comes only from the buyer’s own reflection; none is invented for legacy toured_at', () => {
  assert.deepEqual(tourStripCopy('toured', null), { label: 'Toured', action: null });
  assert.equal(tourStripCopy('toured', { reflectedAt: '2026-11-02T15:00:00Z' }).label, 'Toured Nov 2');
  assert.equal(tourStripCopy('archived', null).label, 'Archived');
  assert.equal(tourStripCopy('want', null).action, 'Get ready for your visit');
  assert.equal(tourStripCopy('started', null).label, 'Touring today');
  for (const state of ['standard', 'want', 'started', 'favorite', 'toured', 'archived']) {
    const { label, action } = tourStripCopy(state, null);
    assert.doesNotMatch(`${label} ${action}`, /reflect|impression|share|notes/i, `${state}: no reflection UI in D1`);
  }
});

test('eligibility: Home to Buy owners and co-buyers only, and only with the flag on', () => {
  assert.equal(touringEligible({ flagOn: true, searchType: 'purchase', role: 'owner' }), true);
  assert.equal(touringEligible({ flagOn: true, searchType: 'buy', role: 'co_buyer' }), true);
  assert.equal(touringEligible({ flagOn: false, searchType: 'purchase', role: 'owner' }), false);
  for (const searchType of ['rental', 'rent_home', 'rent_apartment', 'investment', null, 'nonsense']) {
    assert.equal(touringEligible({ flagOn: true, searchType, role: 'owner' }), false, String(searchType));
  }
  for (const role of ['realtor', 'viewer', null]) assert.equal(touringEligible({ flagOn: true, searchType: 'purchase', role }), false, String(role));
});

/* ----------------------------- Before Your Visit ----------------------------- */

const purchase = (extra = {}) => normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy', ...extra });
const add = (priorities, categoryKey, label, tier) => addCriterion(priorities, { categoryKey, label, kind: 'check' }, tier);
const IMPORTANT = ['Fireplace', 'Kitchen Island', 'Walk-in Pantry', 'High Ceilings', 'Double Vanity', 'Soaking Tub', 'Home office'];
function richPriorities() {
  let p = purchase({ bedsMin: { value: 3, tier: 'must' } });
  p = add(p, 'exterior', 'Fenced yard', 'must');
  for (const label of IMPORTANT) p = add(p, 'features', label, 'important');
  return add(p, 'features', 'Sauna room', 'important');
}

test('Before Your Visit: unknown Must Haves first, then at most five unknown Important items, in order', () => {
  const priorities = richPriorities();
  const home = { checks: { 'features:Fireplace': true }, ratings: {} };
  const prep = buildTourPreparation(home, priorities);
  assert.equal(prep.status, 'ready');
  assert.deepEqual(prep.must.map((i) => i.key), ['beds', 'exterior:Fenced yard']);
  assert.equal(prep.must[0].label, 'At least 3 bedrooms');
  assert.equal(IMPORTANT_LIMIT, 5);
  assert.deepEqual(prep.important.map((i) => i.label), ['Kitchen Island', 'Walk-in Pantry', 'High Ceilings', 'Double Vanity', 'Soaking Tub']);
  assert.equal(prep.moreImportant, 2, 'Home office and the custom item are beyond the cap');
  assert.ok(!prep.important.some((i) => i.key === 'features:Fireplace'), 'a known answer is never a visit prompt');
  assert.deepEqual(preparationHeadline(prep), ['At least 3 bedrooms', 'Fenced Yard', 'Kitchen Island']);
});

test('Before Your Visit: a known mismatch is not listed and Unknown is never scored as a mismatch', () => {
  const priorities = add(add(purchase(), 'exterior', 'Fenced yard', 'must'), 'features', 'Fireplace', 'must');
  const home = { checks: { 'exterior:Fenced yard': 'no' }, ratings: {} };
  const before = JSON.stringify(computeMatch(home, priorities));
  const prep = buildTourPreparation(home, priorities);
  assert.deepEqual(prep.must.map((i) => i.key), ['features:Fireplace']);
  assert.equal(JSON.stringify(computeMatch(home, priorities)), before, 'Match is unchanged by preparation');
  const unknown = prep.match.allSelected.find((c) => c.key === 'features:Fireplace');
  assert.equal(unknown.evaluated, false);
  assert.notEqual(unknown.met, false, 'Unknown is not a mismatch');
});

test('Before Your Visit: listing facts are not visit prompts; custom items get the custom hint; no fabricated facts', () => {
  let priorities = purchase({ budget: { min: null, max: 600000, tier: 'must' } });
  priorities = add(priorities, 'features', 'Sauna room', 'must');
  const prep = buildTourPreparation({ checks: {}, ratings: {} }, priorities);
  assert.ok(!prep.must.some((i) => ['budget', 'sqft', 'lotSize', 'location:Commute'].includes(i.key)));
  const custom = prep.must.find((i) => i.key === 'features:Sauna room');
  assert.equal(custom?.hint, CUSTOM_HINT);
  for (const item of prep.must) assert.doesNotMatch(item.hint, /this home (has|includes)|\bhas a\b/i, 'hints suggest where to look, never what the home has');
  for (const key of ['budget', 'sqft', 'lotSize', 'preferredPropertyTypes', 'garageSpacesMin', 'location:Commute', 'location:No HOA']) {
    assert.equal(isVisitObservable({ key, objective: true }, 'purchase'), false, key);
  }
  assert.equal(isVisitObservable({ key: 'homeLayout' }, 'purchase'), true);
});

test('Before Your Visit: the four preference cases are told apart without inventing preferences', () => {
  const home = { checks: { 'features:Fireplace': true }, ratings: {}, price: '', beds: '3' };
  // 1. A new buyer with no confirmed document: the page falls back to defaults
  //    (resolvePriorities → defaultPriorities) and normalizes them.
  for (const doc of [null, normalizePriorities(defaultPriorities()), normalizePriorities({})]) {
    assert.equal(buildTourPreparation(home, doc).status, 'no_priorities');
  }
  // 2. A confirmed but empty collection (intent only, nothing selected).
  const empty = purchase();
  assert.equal(computeMatch(home, empty), null, 'Match itself has nothing to evaluate');
  assert.equal(buildTourPreparation(home, empty).status, 'no_priorities');
  assert.equal(buildTourPreparation(null, empty).status, 'no_priorities');
  // 3. Every Must Have / Important already answered (an unknown nice-to-have is not listed).
  let answered = add(add(purchase(), 'features', 'Fireplace', 'must'), 'features', 'Kitchen Island', 'nice');
  const known = buildTourPreparation(home, answered);
  assert.equal(known.status, 'complete');
  assert.deepEqual([known.must, known.important], [[], []]);
  // 4. Selected and unknown, but nothing a visit can show (price unknown).
  answered = purchase({ budget: { value: '600000', tier: 'must' } });
  const listingOnly = buildTourPreparation(home, answered);
  assert.equal(listingOnly.status, 'listing_only');
  assert.deepEqual(listingOnly.listingGaps, ['price']);
  assert.equal(preparationSummary(listingOnly), 'Nothing here needs checking in person');
  // …and the same buyer once the price is known: complete.
  assert.equal(buildTourPreparation({ ...home, price: '550000' }, answered).status, 'complete');

  assert.equal(preparationSummary(known), 'You already know a lot about this home');
  assert.equal(preparationSummary({ status: 'no_priorities' }), 'Tell us what matters to you first');
  assert.equal(preparationSummary({ status: 'ready' }), 'Worth a closer look before your visit');
  for (const status of ['ready', 'complete', 'listing_only', 'no_priorities']) assert.doesNotMatch(preparationSummary({ status }), /\d|%/, 'no counts or percentages');
});

test('Before Your Visit: the page passes the resolved document; Match scoring is unchanged', () => {
  const page = read('src/app/(app)/tour/[homeId]/page.js');
  assert.match(page, /priorities=\{normalizePriorities\(priorities\)\}/);
  const visit = read('src/components/touring/BeforeYourVisit.jsx');
  for (const status of ['no_priorities', 'complete', 'listing_only']) assert.match(visit, new RegExp(`preparation\\.status === '${status}'`));
  const prep = read('src/lib/tourPreparation.js');
  assert.doesNotMatch(prep, /defaultPriorities|normalizePriorities|\.(tier|pct|score|met)\s*=(?!=)/, 'never builds or changes preferences or scores');
});

test('eligibility: a co-buyer whose document carries no intent inherits the owner’s', () => {
  const access = read('src/lib/supabase/touringAccess.js');
  assert.match(access, /const own = normalizeSearchIntent\(priorities\?\.searchType\);\n  if \(own \|\| role !== 'co_buyer'\) return own;/);
  assert.match(access, /resolveCollaboratorSearchContext\(supabase, search\)/);
});

/* ------------------------------- start / cancel ------------------------------- */

let n = 0;
const nextId = () => `op-${++n}`;

test('operations: a retry of the same intent reuses the pending operation; a new intent gets a new one', () => {
  const record = { revision: 3, tourStartedAt: null };
  const op = createTourOperation(record, true, nextId);
  assert.deepEqual({ ...op, opId: undefined }, { opId: undefined, expectedRevision: 3, active: true });
  assert.equal(createTourOperation(null, true, nextId).expectedRevision, 0, 'no row yet');
  assert.equal(operationFor(record, true, op, nextId), op);
  assert.notEqual(operationFor(record, false, op, nextId), op);
  assert.notEqual(operationFor(record, true, null, nextId).opId, op.opId);
});

test('runTourOperation: applied, replay, conflict, archived, forbidden and uncertain', async () => {
  const op = createTourOperation(null, true, nextId);
  const record = { tourStartedAt: '2026-12-11T15:00:00Z', revision: 1 };
  const reply = (result, rec) => async () => ({ result, record: rec });
  const fail = (error) => async () => { throw error; };

  assert.equal((await runTourOperation({}, 'h', op, { start: reply(TOUR_RESULTS.APPLIED, record) })).outcome, 'started');
  assert.equal((await runTourOperation({}, 'h', op, { start: reply(TOUR_RESULTS.ALREADY_APPLIED, record) })).outcome, 'started');
  assert.equal((await runTourOperation({}, 'h', { ...op, active: false }, { start: reply(TOUR_RESULTS.APPLIED, { ...record, tourStartedAt: null }) })).outcome, 'cancelled');

  const conflict = await runTourOperation({}, 'h', op, { start: reply(TOUR_RESULTS.CONFLICT, record) });
  assert.equal(conflict.outcome, 'conflict');
  assert.equal(conflict.record, record, 'a conflict shows the authoritative row');
  assert.equal(conflict.pending, null);

  assert.equal((await runTourOperation({}, 'h', op, { start: fail(new TourReflectionError('archived', 'x')) })).outcome, 'archived');
  assert.equal((await runTourOperation({}, 'h', op, { start: fail(new TourReflectionError('forbidden', 'x')) })).outcome, 'forbidden');

  const lost = await runTourOperation({}, 'h', op, { start: fail(new TypeError('Failed to fetch')) });
  assert.equal(lost.outcome, 'uncertain');
  assert.equal(lost.pending, op, 'the same operation is kept for Try again');
  assert.equal(lost.record, null, 'nothing is reported as saved');
});

test('runTourOperation passes the operation unchanged to the database call', async () => {
  const op = createTourOperation({ revision: 2 }, false, nextId);
  let seen = null;
  await runTourOperation({ tag: 'client' }, 'home-1', op, { start: async (client, args) => { seen = { client, args }; return { result: 'applied', record: { tourStartedAt: null } }; } });
  assert.deepEqual(seen, { client: { tag: 'client' }, args: { homeId: 'home-1', opId: op.opId, expectedRevision: 2, active: false } });
});

/* ------------------------------- flag and scope ------------------------------- */

test('flag: off by default and independent of Home Discovery V9', () => {
  assert.equal(touringExperienceEnabled({}), false);
  assert.equal(touringExperienceEnabled({ FLH_TOURING_EXPERIENCE: 'off' }), false);
  assert.equal(touringExperienceEnabled({ FLH_TOURING_EXPERIENCE: 'on' }), true);
  assert.equal(touringExperienceEnabled({ FLH_HOME_DISCOVERY_V9: 'on' }), false);
  assert.equal(homeDiscoveryV9Enabled({ FLH_TOURING_EXPERIENCE: 'on' }), false);
  assert.doesNotMatch(read('src/lib/featureFlags.js'), /NEXT_PUBLIC_/);
});

test('flag off: no touring query runs and every page keeps its current behavior', () => {
  const access = read('src/lib/supabase/touringAccess.js');
  assert.match(access, /if \(!touringExperienceEnabled\(\) \|\| !search\?\.id \|\| !userId\) return null;/);
  const layout = read('src/app/(app)/homes/(board)/layout.js');
  assert.match(layout, /touringAccess \? await loadBoardTourRecords/);
  for (const [path, view] of [['tour', 'tour'], ['favorites', 'favorites'], ['archive', 'archived']]) {
    const page = read(`src/app/(app)/${path}/page.js`);
    assert.match(page, new RegExp(`if \\(touringExperienceEnabled\\(\\) && await resolveTouringAccess\\([\\s\\S]*?redirect\\('/homes\\?view=${view}'\\)`), path);
  }
  const tourPage = read('src/app/(app)/tour/[homeId]/page.js');
  assert.match(tourPage, /if \(!touringExperienceEnabled\(\)\) notFound\(\);/);
  const profile = read('src/app/profile/page.js');
  assert.match(profile, /touringExperienceEnabled\(\) && await resolveTouringAccess/);
  const homeProfile = read('src/components/profile/HomeProfile.jsx');
  assert.match(homeProfile, /touringVisits/);
  assert.doesNotMatch(homeProfile, /coming later/i, 'nothing about touring is shown when it is off');
  // HomesBoard: with no touring prop, the board is as before.
  const board = read('src/components/HomesBoard.jsx');
  assert.match(board, /touring = null \}\) \{/);
  assert.match(board, /const touringBoard = Boolean\(touring\)/);
});

test('D1 boundary: no reflection route, reflection writes or notifications in the client', () => {
  // The D2 reflection route exists but is a 404 unless FLH_TOUR_REFLECTIONS is
  // on as well, so with Reflections off D1 still has no reflection route.
  const reflectRoute = read('src/app/(app)/tour/[homeId]/reflect/page.js');
  assert.match(reflectRoute, /if \(!tourReflectionsEnabled\(\)\) notFound\(\);/);
  assert.ok(reflectRoute.indexOf('notFound()') < reflectRoute.indexOf('createClient()'), 'nothing runs before the flag check');
  const files = ['src/components/touring/BeforeYourVisit.jsx', 'src/components/touring/TourStatusStrip.jsx', 'src/components/touring/SavedHomesFilters.jsx', 'src/components/touring/ProfileVisitSection.jsx', 'src/lib/tourStartFlow.js'];
  for (const path of files) {
    const source = read(path);
    assert.doesNotMatch(source, /completeHomeReflection|updateTourSharing|complete_home_reflection/, `${path}: no reflection writes`);
    assert.doesNotMatch(source, /Notification|geolocation|setTimeout\(|setInterval\(/, `${path}: no notifications, location or countdowns`);
    assert.doesNotMatch(source, /type="checkbox"|<progress|%<\//, `${path}: no checklists or progress`);
  }
  const visit = read('src/components/touring/BeforeYourVisit.jsx');
  assert.match(visit, /Worth a closer look\./);
  assert.match(visit, /I’m starting my tour/);
  assert.match(visit, /Put your phone away and enjoy the visit\. You can tell us what you thought afterward\./);
  assert.match(visit, /Enjoy your visit\./);
  assert.match(visit, /Not touring after all\?/);
  assert.match(visit, /Cancel tour/);
});

test('start never marks Toured, adds a Favorite or changes Match (database function body)', () => {
  const sql = read('supabase/migrations/2026-12-11-home-tour-reflections.sql');
  const body = sql.slice(sql.indexOf('create or replace function public.start_home_tour'), sql.indexOf('create or replace function public.complete_home_reflection'))
    .replace(/--.*$/gm, '');
  assert.ok(body.length > 200);
  assert.doesNotMatch(body, /update public\.home_member_state|insert into public\.home_member_state|is_favorite\s*=|toured_at\s*=/);
});

/* ------------------------- freshness after navigation ------------------------- */

test('freshness: a replayed render is recognised once; only newer revisions win', async () => {
  const { isReplayedRender, isNewerRecord } = await import('../src/lib/tourRecordFreshness.js');
  assert.equal(isReplayedRender('render-a'), false, 'first mount of a fresh render');
  assert.equal(isReplayedRender('render-a'), true, 'Back / Forward replays it');
  assert.equal(isReplayedRender('render-b'), false);
  assert.equal(isReplayedRender(null), false);
  assert.equal(isNewerRecord({ revision: 3 }, { revision: 2 }), true);
  assert.equal(isNewerRecord({ revision: 2 }, { revision: 2 }), false);
  assert.equal(isNewerRecord({ revision: 1 }, { revision: 2 }), false, 'an older read never replaces a newer one');
  assert.equal(isNewerRecord({ revision: 1 }, null), true);
});

test('freshness: no polling, no stored copy; one re-read only for a replay; writes are broadcast', () => {
  const sync = read('src/lib/tourRecordSync.js') + read('src/lib/tourRecordFreshness.js');
  assert.doesNotMatch(sync, /setInterval|setTimeout|localStorage|sessionStorage|indexedDB/);
  assert.match(sync, /new BroadcastChannel\(CHANNEL\)/);
  assert.match(sync, /if \(isReplayedRender\(renderId\)\) latest\.current\(\);/);
  const access = read('src/lib/supabase/touringAccess.js');
  assert.match(access, /renderId: globalThis\.crypto\.randomUUID\(\)/);
  const page = read('src/app/(app)/tour/[homeId]/page.js');
  assert.match(page, /userId=\{user\.id\} renderId=\{globalThis\.crypto\.randomUUID\(\)\}/);
  const visit = read('src/components/touring/BeforeYourVisit.jsx');
  assert.match(visit, /if \(outcome\.record\) broadcastTourRecord\(userId, home\.id, outcome\.record, \{ reflection: reflections \}\);/);
  assert.doesNotMatch(visit, /router\.refresh/);
  const board = read('src/components/HomesBoard.jsx');
  assert.match(board, /useTourRecords\(touringBoard \? touring : null, userId, searchId, tourHomeIds\)/);
});

/* --------------------------- ordering of tour records --------------------------- */

const F = await import('../src/lib/tourRecordFreshness.js');
const rec = (revision, started = true) => ({ tourStartedAt: started ? `2026-12-11T1${revision}:00:00Z` : null, reflectedAt: null, revision });
const shown = (state, ids = ['h1']) => F.visibleTourRecords(state, ids);

test('ordering: a replay read that began before a newer broadcast never overwrites it', () => {
  let state = F.createTourRecordState('u1|s1', { h1: rec(2, false) }, 1);
  const token = F.beginTourRead(state, ['h1'], 2);               // 1. replay read begins
  state = F.applyLocalRecord(state, 'h1', rec(3), 3);            // 2. revision 3 by BroadcastChannel
  state = F.applyDatabaseRead(state, token, new Map([['h1', rec(2, false)]]), 4); // 3. revision 2 completes later
  assert.equal(shown(state).h1.revision, 3);                     // 4. still revision 3
  assert.ok(shown(state).h1.tourStartedAt);
  // The same read reporting "no row" cannot remove what arrived after it began.
  state = F.applyDatabaseRead(state, token, new Map(), 5);
  assert.equal(shown(state).h1.revision, 3);
});

test('ordering: an older server payload after a newer local update keeps the newer record', () => {
  let state = F.createTourRecordState('u1|s1', { h1: rec(1) }, 1);
  state = F.applyLocalRecord(state, 'h1', rec(2, false), 2);     // this page's cancel
  state = F.applyServerSnapshot(state, 'u1|s1', { h1: rec(1) }, ['h1'], 3);
  assert.equal(shown(state).h1.revision, 2);
  // A payload without the row (age unknown) does not undo a local write either.
  state = F.applyServerSnapshot(state, 'u1|s1', {}, ['h1'], 4);
  assert.equal(shown(state).h1.revision, 2);
  // An older broadcast or write answer arriving late is ignored too.
  state = F.applyLocalRecord(state, 'h1', rec(1), 5);
  assert.equal(shown(state).h1.revision, 2);
});

test('ordering: a genuinely newer read or payload replaces older state', () => {
  let state = F.createTourRecordState('u1|s1', { h1: rec(2) }, 1);
  const token = F.beginTourRead(state, ['h1'], 2);
  state = F.applyDatabaseRead(state, token, { h1: rec(4, false) }, 3);
  assert.equal(shown(state).h1.revision, 4);
  state = F.applyServerSnapshot(state, 'u1|s1', { h1: rec(5) }, ['h1'], 4);
  assert.equal(shown(state).h1.revision, 5);
  state = F.applyLocalRecord(state, 'h1', rec(6, false), 5);
  assert.equal(shown(state).h1.revision, 6);
});

test('ordering: a removed record clears safely', () => {
  // Learned from the database, then a later read no longer finds it: cleared.
  let state = F.createTourRecordState('u1|s1', { h1: rec(2), h2: rec(1) }, 1);
  let token = F.beginTourRead(state, ['h1', 'h2'], 2);
  state = F.applyDatabaseRead(state, token, { h2: rec(1) }, 3);
  assert.deepEqual(Object.keys(shown(state, ['h1', 'h2'])), ['h2']);
  // Learned locally, then a read that began afterwards finds nothing: cleared.
  state = F.applyLocalRecord(state, 'h1', rec(3), 4);
  token = F.beginTourRead(state, ['h1', 'h2'], 5);
  state = F.applyDatabaseRead(state, token, { h2: rec(1) }, 6);
  assert.equal(shown(state, ['h1']).h1, undefined);
  // A server payload clears records it learned from the database…
  state = F.applyServerSnapshot(state, 'u1|s1', {}, ['h1', 'h2'], 7);
  assert.deepEqual(shown(state, ['h1', 'h2']), {});
  // …and a home that leaves the list leaves the state with it.
  state = F.applyLocalRecord(F.createTourRecordState('u1|s1', {}, 8), 'h3', rec(1), 9);
  state = F.applyServerSnapshot(state, 'u1|s1', {}, ['h1'], 10);
  assert.deepEqual(state.entries, {});
});

test('ordering: switching user or search keeps nothing from the other context', () => {
  let state = F.createTourRecordState('u1|s1', { h1: rec(4) }, 1);
  const lateToken = F.beginTourRead(state, ['h1'], 2);
  state = F.applyServerSnapshot(state, 'u2|s1', { h9: rec(1) }, ['h9'], 3);   // another user
  assert.deepEqual(shown(state, ['h1', 'h9']), { h9: rec(1) });
  state = F.applyDatabaseRead(state, lateToken, { h1: rec(5) }, 4);           // u1's late read lands
  assert.deepEqual(shown(state, ['h1', 'h9']), { h9: rec(1) }, 'ignored');
  state = F.applyServerSnapshot(state, 'u2|s2', {}, ['h1'], 5);               // another search
  assert.deepEqual(shown(state, ['h1', 'h9']), {});
  // Same home id in a new context starts from that context's snapshot, even with a lower revision.
  state = F.applyServerSnapshot(state, 'u1|s1', { h1: rec(1) }, ['h1'], 6);
  assert.equal(shown(state).h1.revision, 1);
});

test('ordering: fresh renders and Back / Forward replays are still told apart', () => {
  assert.equal(F.isReplayedRender('render-order-1'), false);
  assert.equal(F.isReplayedRender('render-order-1'), true);
  let state = F.createTourRecordState('u1|s1', { h1: rec(1) }, 1);
  // A fresh render's payload (newer) replaces; a replayed (older) one does not.
  state = F.applyServerSnapshot(state, 'u1|s1', { h1: rec(2, false) }, ['h1'], 2);
  assert.equal(shown(state).h1.revision, 2);
  state = F.applyServerSnapshot(state, 'u1|s1', { h1: rec(1) }, ['h1'], 3);
  assert.equal(shown(state).h1.revision, 2);
  const seqs = [F.nextTourSequence(), F.nextTourSequence()];
  assert.ok(seqs[1] > seqs[0], 'the logical clock only moves forward');
});

test('ordering: both views use the one shared rule; flag off does nothing', () => {
  const sync = read('src/lib/tourRecordSync.js');
  // D2 added the view's shape (project) and full-record filter (acceptMap);
  // D1 views pass neither, so these are the identity for them.
  assert.match(sync, /applyDatabaseRead\(current, token, acceptMap\(shaped\), seq\)/);
  assert.match(sync, /applyServerSnapshot\(current, context, acceptMap\(snapshot\), ids\.current, seq\)/);
  assert.match(sync, /applyLocalRecord\(current, homeId, shaped, seq\)/);
  assert.match(sync, /const accept = \(record\) => !requireFull \|\| isFullTourRecord\(record\);/);
  assert.match(sync, /const shape = \(record\) => \(record && shapeRef\.current \? shapeRef\.current\(record\) : record\);/);
  assert.match(sync, /context: touring && userId && searchId \? `\$\{userId\}\|\$\{searchId\}` : null/);
  assert.match(sync, /useTourRecordBroadcasts\(context \? userId : null/);
  assert.match(sync, /useReplayReconcile\(context \? renderId : null, \(\) => \{ reread\(\); \}\);/);
  const visit = read('src/components/touring/BeforeYourVisit.jsx');
  assert.match(visit, /useTourRecordState\(\{/);
  assert.match(visit, /if \(outcome\.record\) applyLocal\(home\.id, outcome\.record\);/);
  assert.doesNotMatch(visit, /setRecord\(/);
  const board = read('src/components/HomesBoard.jsx');
  assert.match(board, /useTourRecords\(touringBoard \? touring : null, userId, searchId, tourHomeIds\)/);
});

test('ordering: a view mounted from a cached older payload starts from what the tab learned (production layout cache)', () => {
  // Verified with `next start`: a Link back to Saved Homes can reuse the board
  // layout from the tab's first visit (pre-start records, a seen renderId).
  const ledger = F.createTabLedger();
  F.noteLearnedRecord(ledger, 'u1', 'h1', rec(1), 5);                         // started in Before Your Visit
  let state = F.createTourRecordState('u1|s1', {}, 6);                        // cached layout: no row yet
  state = F.withTabKnowledge(state, ledger, 'u1', ['h1']);
  assert.equal(shown(state).h1.revision, 1, 'the first frame already shows the start');
  // An older cached payload with a row does not win either (cancelled at 1, restarted at 2).
  F.noteLearnedRecord(ledger, 'u1', 'h1', rec(2), 6);
  state = F.withTabKnowledge(F.createTourRecordState('u1|s1', { h1: rec(1, false) }, 7), ledger, 'u1', ['h1']);
  assert.deepEqual(shown(state).h1, rec(2));
  // An equal revision is the same row: the payload is kept as it is.
  state = F.withTabKnowledge(F.createTourRecordState('u1|s1', { h1: rec(2) }, 7), ledger, 'u1', ['h1']);
  assert.equal(state.entries.h1.source, 'db');
  F.noteLearnedRecord(ledger, 'u1', 'h1', rec(3, false), 8);                  // cancelled later
  state = F.withTabKnowledge(F.createTourRecordState('u1|s1', { h1: rec(4) }, 9), ledger, 'u1', ['h1']);
  assert.equal(shown(state).h1.revision, 4, 'a newer payload beats an older ledger entry');
  // Older knowledge never replaces newer knowledge in the ledger itself.
  F.noteLearnedRecord(ledger, 'u1', 'h1', rec(2), 10);
  assert.equal(F.withTabKnowledge(F.createTourRecordState('u1|s1', {}, 11), ledger, 'u1', ['h1']).entries.h1.record.revision, 3);
});

test('ordering: the tab ledger is per user, scoped to shown homes, and retired by a later read', () => {
  const ledger = F.createTabLedger();
  F.noteLearnedRecord(ledger, 'u1', 'h1', rec(2), 3);
  assert.deepEqual(shown(F.withTabKnowledge(F.createTourRecordState('u2|s1', {}, 4), ledger, 'u2', ['h1']), ['h1']), {}, 'another user sees nothing');
  assert.deepEqual(shown(F.withTabKnowledge(F.createTourRecordState('u1|s1', {}, 4), ledger, 'u1', ['h2']), ['h1', 'h2']), {}, 'only homes in the list');
  // A read that began before the entry was learned cannot retire it…
  F.noteDatabaseRead(ledger, 'u1', { context: 'u1|s1', scope: ['h1'], startedAt: 2 }, {}, 5);
  assert.equal(F.withTabKnowledge(F.createTourRecordState('u1|s1', {}, 6), ledger, 'u1', ['h1']).entries.h1.record.revision, 2);
  // …one that began after it does; a newer read result is adopted.
  F.noteDatabaseRead(ledger, 'u1', { context: 'u1|s1', scope: ['h1'], startedAt: 7 }, {}, 8);
  assert.deepEqual(shown(F.withTabKnowledge(F.createTourRecordState('u1|s1', {}, 9), ledger, 'u1', ['h1']), ['h1']), {});
  F.noteDatabaseRead(ledger, 'u1', { context: 'u1|s1', scope: ['h1'], startedAt: 10 }, { h1: rec(6) }, 11);
  assert.equal(F.withTabKnowledge(F.createTourRecordState('u1|s1', {}, 12), ledger, 'u1', ['h1']).entries.h1.record.revision, 6);
  // A ledger entry keeps its learned sequence in the view, so a view's later re-read can retire it.
  let state = F.withTabKnowledge(F.createTourRecordState('u1|s1', {}, 13), ledger, 'u1', ['h1']);
  state = F.applyDatabaseRead(state, F.beginTourRead(state, ['h1'], 14), {}, 15);
  assert.deepEqual(shown(state, ['h1']), {});
});

test('ordering: views start from the tab ledger; it is memory only and listens only with touring on', () => {
  const sync = read('src/lib/tourRecordSync.js');
  // The ledger as each view may use it (ledgerFor): the whole ledger for a D1
  // view; the board's shape for the board; full entries for D2 reflection views.
  assert.match(sync, /withTabKnowledge\(createTourRecordState\(context, acceptMap\(snapshot\), nextTourSequence\(\)\), ledgerFor\(requireFull, shapeRef\.current\), userId, homeIds\)/);
  assert.match(sync, /withTabKnowledge\(applyServerSnapshot\(current, context, acceptMap\(snapshot\), ids\.current, seq\), ledgerFor\(requireFull, shapeRef\.current\), userId, ids\.current\)/);
  assert.match(sync, /noteLearnedRecord\(tabLedger, userId, homeId, record, seq\);/);
  assert.match(sync, /noteDatabaseRead\(tabLedger, userId, token, shaped, seq\);\n\s*setState\(\(current\) => applyDatabaseRead/);
  assert.match(sync, /if \(!userId\) return undefined;\n\s*listenForTourRecords\(\);/, 'the channel opens only for a touring view');
  assert.doesNotMatch(sync, /localStorage|sessionStorage|indexedDB|setInterval/);
});
