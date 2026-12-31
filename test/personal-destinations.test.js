// Package 6: Personalized Destination Intelligence. Fixtures only: no
// provider is ever called (every fetch here is a local fake that counts).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  commuteSelected, destinationCriteria, destinationState, evaluateDestinations, isPrivateDestinationId,
  mergePersonalDestinations, privateDestinationId, privateDestinations,
} from '../src/lib/personalDestinations.js';
import { addressFingerprint, evaluateCommute } from '../src/lib/commute.js';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { applyHomeFilters, filterableCriteria, normalizeHomeFilters } from '../src/lib/homeFilters.js';
import { isCompletenessEligible } from '../src/lib/matchReveal.js';
import { isVisitObservable } from '../src/lib/tourPreparation.js';
import { commuteCacheKey, createCommuteScheduler, homeIsRoutable } from '../src/lib/commuteScheduler.js';
import * as commuteRouting from '../src/lib/commuteRouting.js';

const { computeCommute: computeCommuteRaw, parseCommuteRequest } = commuteRouting;
// Read lazily, so each limit test fails on its own against older code.
const REQUEST_LIMITS = commuteRouting.REQUEST_LIMITS;

// What the browser receives: the route answers with NextResponse.json, so the
// server's prototype-free dictionaries are compared as plain JSON here.
async function computeCommute(body, deps) {
  const out = await computeCommuteRaw(body, deps);
  return { ...out, body: JSON.parse(JSON.stringify(out.body)) };
}

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const ok = (minutes) => ({ status: 'ok', minutes });
const deepFreeze = (value) => { if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value); } return value; };

const USER = 'user-a';
const SEARCH = 'search-1';
const purchase = (extra = {}) => normalizePriorities({ searchType: 'purchase', ...extra });
// Investment searches count Commute; Home to Buy never does (test/home-to-buy-commute.test.js).
const withCommute = () => normalizePriorities({ searchType: 'investment', location: { tiers: { Commute: 'important' } } });

const V9 = [
  { label: 'Work', address: '100 Market St, Columbus, OH 43215', maxDriveMinutes: 25 },
  { label: 'School', address: '5 Oak Ave, Columbus, OH 43201', maxDriveMinutes: 15 },
  { label: 'Gym', address: '9 Elm St, Columbus, OH 43202', maxDriveMinutes: null },
];
const LEGACY = [{ id: 'legacy-office', label: 'Office', address: '100  market st, columbus, oh 43215', maxDriveMinutes: 30 }];
const HOME = { id: 'home-1', address: '12 Pine St, Columbus, OH 43206', checks: {}, ratings: {} };

/* --------------------------------- identity --------------------------------- */

test('private ids follow the address only: a label or limit edit keeps the id, an address edit changes it', () => {
  const id = privateDestinationId('100 Market St, Columbus, OH 43215');
  assert.ok(isPrivateDestinationId(id));
  assert.equal(privateDestinationId('  100 market st,  Columbus, OH 43215 '), id);
  assert.notEqual(privateDestinationId('101 Market St, Columbus, OH 43215'), id);
  const [a] = privateDestinations([{ ...V9[0], label: 'Office', maxDriveMinutes: 40 }]);
  assert.equal(a.id, privateDestinations([V9[0]])[0].id);
  assert.equal(isPrivateDestinationId('legacy-office'), false);
  assert.equal(isPrivateDestinationId('pd_../../x'), false);
});

test('the same private address twice is one place with the strictest limit', () => {
  const list = privateDestinations([{ label: 'Work', address: '1 A St, X, OH 1', maxDriveMinutes: 30 }, { label: 'Office', address: '1 a st, x, oh 1', maxDriveMinutes: 20 }]);
  assert.equal(list.length, 1);
  assert.equal(list[0].label, 'Work');
  assert.equal(list[0].maxDriveMinutes, 20);
});

/* ----------------------------------- merge ----------------------------------- */

test('merge: legacy places first, a place in both stores routes once as the legacy row', () => {
  const list = mergePersonalDestinations(LEGACY, V9, { priorities: purchase(), userId: USER, searchId: SEARCH });
  assert.deepEqual(list.map((d) => [d.kind, d.label, d.maxDriveMinutes, d.criterion]), [
    ['legacy', 'Work', 25, 'destination'], // Commute not selected: scored once, as its own destination, V9 limit
    ['private', 'School', 15, 'destination'],
    ['private', 'Gym', null, null], // no limit: information only
  ]);
  assert.equal(list[0].id, 'legacy-office');
  assert.equal(list[0].commuteMaxDriveMinutes, 30);
  assert.ok(list.every((d) => d.scope === `${USER}:${SEARCH}`));
});

test('merge: with Commute selected the overlapping place stays in Commute at its legacy limit (never counted twice)', () => {
  const list = mergePersonalDestinations(LEGACY, V9, { priorities: withCommute(), userId: USER, searchId: SEARCH });
  assert.equal(list[0].criterion, 'commute');
  assert.equal(list[0].label, 'Office');
  assert.equal(list[0].maxDriveMinutes, 30);
  const evaluation = evaluateDestinations(list, (d) => (d.id === 'legacy-office' ? ok(28) : ok(10)));
  assert.equal(evaluation.commute.met, true);
  assert.deepEqual(evaluation.destinations.map((d) => d.label), ['Drive to School']);
  const match = computeMatch(HOME, withCommute(), evaluation);
  assert.equal(match.allSelected.filter((c) => c.key === 'location:Commute').length, 1);
  assert.equal(match.allSelected.filter((c) => c.key.startsWith('destination:')).length, 1);
});

test('commuteSelected reads the stored priorities structurally', () => {
  assert.equal(commuteSelected(withCommute()), true);
  assert.equal(commuteSelected(purchase()), false);
  assert.equal(commuteSelected(purchase({ location: { tiers: { Commute: 'dontcare' } } })), false);
  assert.equal(commuteSelected(null), false);
});

/* ---------------------------------- scoring ---------------------------------- */

test('each thresholded destination is its own Important criterion; untimed places are never scored', () => {
  const priorities = deepFreeze(purchase());
  const before = JSON.stringify(priorities);
  const list = mergePersonalDestinations([], V9, { priorities, userId: USER, searchId: SEARCH });
  const match = computeMatch(HOME, priorities, evaluateDestinations(list, (d) => (d.label === 'Work' ? ok(20) : ok(19))));
  const rows = match.allSelected.filter((c) => c.key.startsWith('destination:'));
  assert.deepEqual(rows.map((r) => [r.label, r.tier, r.met, r.detail]), [
    ['Drive to Work', 'important', true, '20 min · limit 25 min'],
    ['Drive to School', 'important', false, '19 min · limit 15 min'],
  ]);
  assert.ok(rows.every((r) => r.objective && r.tier !== 'must'));
  assert.equal(match.pct, 50);
  assert.equal(match.mustTotal, 0); // no Must Have is ever created
  assert.equal(JSON.stringify(priorities), before); // stored priorities untouched
});

test('Home Discovery VNext: places are shown and never scored, whatever the drive time, store, limit or level', () => {
  const home = { ...HOME, price: '500000', checks: { 'features:Fireplace': true } };
  for (const priorities of [purchase({ budget: { value: '450000', tier: 'must' }, features: { tiers: { Fireplace: 'important' } } }), withCommute()]) {
    const alone = computeMatch(home, priorities, evaluateDestinations([], () => null));
    const list = mergePersonalDestinations(LEGACY, V9, { priorities, userId: USER, searchId: SEARCH, informational: true });
    assert.deepEqual(list.map((d) => [d.label, d.maxDriveMinutes, d.criterion]), [['Office', 30, null], ['School', 15, null], ['Gym', null, null]]);
    for (const result of [ok(1), ok(999), { status: 'unavailable' }, null]) assert.deepEqual(computeMatch(home, priorities, evaluateDestinations(list, () => result)), alone);
    assert.deepEqual(filterableCriteria(priorities, list), filterableCriteria(priorities, []), 'nor offered as a filter');
    // The same places without VNext do move it, so this is not a test of nothing.
    const scored = mergePersonalDestinations(LEGACY, V9, { priorities, userId: USER, searchId: SEARCH });
    assert.notDeepEqual(computeMatch(home, priorities, evaluateDestinations(scored, () => ok(999))), alone);
  }
});

test('unavailable, ambiguous, invalid, unestablished, no-route and uncalculated routes are Unknown, never a miss', () => {
  const list = mergePersonalDestinations([], [V9[0]], { priorities: purchase(), userId: USER, searchId: SEARCH });
  for (const result of [undefined, { status: 'idle' }, { status: 'loading' }, { status: 'unavailable' }, { status: 'no_route' }, { status: 'home_unestablished' },
    { status: 'home_ambiguous' }, { status: 'destination_invalid' }, { status: 'destination_ambiguous' }, { status: 'stale' }, { status: 'ok', minutes: null }]) {
    const match = computeMatch(HOME, purchase(), evaluateDestinations(list, () => result));
    const row = match.allSelected.find((c) => c.key.startsWith('destination:'));
    assert.equal(row.evaluated, false, JSON.stringify(result));
    assert.equal(row.met, null);
    assert.equal(match.missing.length, 0);
    assert.equal(match.pct, null);
  }
  assert.deepEqual(destinationState({ maxDriveMinutes: 20 }, ok(20)), { status: 'met', minutes: 20, limit: 20 });
  assert.deepEqual(destinationState({ maxDriveMinutes: 20 }, ok(21)), { status: 'not_met', minutes: 21, limit: 20 });
  assert.deepEqual(destinationState({ maxDriveMinutes: null }, ok(21)), { status: 'info', minutes: 21, limit: null });
});

test('legacy Commute is unchanged: a plain Places list scores exactly as before', () => {
  const places = [{ id: 'w', label: 'Work', maxDriveMinutes: 30 }, { id: 'g', label: 'Gym', maxDriveMinutes: null }];
  const get = (d) => (d.id === 'w' ? ok(35) : ok(5));
  const legacy = computeMatch(HOME, withCommute(), evaluateCommute(places, get));
  const combined = computeMatch(HOME, withCommute(), evaluateDestinations(places, get));
  assert.deepEqual(combined, legacy);
  assert.equal(legacy.allSelected.find((c) => c.key === 'location:Commute').met, false);
  // Private places never join the one Commute criterion.
  assert.equal(evaluateCommute([{ id: 'pd', kind: 'private', maxDriveMinutes: 5, commuteMaxDriveMinutes: null }], () => ok(50)), null);
});

test('route-based destinations are not completeness or tour targets', () => {
  const row = { key: 'destination:pd_0123456789abcdef', objective: true };
  assert.equal(isCompletenessEligible(row), false);
  assert.equal(isVisitObservable(row, 'purchase'), false);
});

test('filtering: thresholded destinations are filterable, and Unknown stays possible, never excluded', () => {
  const list = mergePersonalDestinations([], V9, { priorities: purchase(), userId: USER, searchId: SEARCH });
  const criteria = filterableCriteria(purchase(), list);
  assert.deepEqual(criteria.map((c) => c.label), ['Drive to Work', 'Drive to School']);
  const work = criteria[0].key;
  const homes = [{ ...HOME, id: 'fast' }, { ...HOME, id: 'slow' }, { ...HOME, id: 'unknown' }];
  const results = { fast: ok(10), slow: ok(40), unknown: { status: 'unavailable' } };
  const evaluate = (home) => computeMatch(home, purchase(), evaluateDestinations(list, () => results[home.id]));
  const out = applyHomeFilters(homes, normalizeHomeFilters({ criteria: [work], show: 'possible' }, new Set([work])), evaluate, { criteria });
  assert.deepEqual(out.visible.map((h) => h.id).sort(), ['fast', 'unknown']);
  assert.equal(out.byId.get('slow').status, 'excluded');
});

/* ------------------------------ browser scheduler ------------------------------ */

function fakeServer(answer) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    const response = await answer(body, calls.length);
    if (response instanceof Error) throw response;
    return { ok: response.status ? response.status < 400 : true, json: async () => response.body ?? response };
  };
  return { calls, fetchImpl };
}
const allOk = (minutes = 12) => (body) => ({
  results: Object.fromEntries(body.groups.flatMap((g) => g.homes.map((h) => [h.id, Object.fromEntries(g.destinations.map((d) => [d.id, ok(minutes)]))]))),
});
const manual = () => { let pending = null; return { setTimer: (fn) => { pending = fn; return 1; }, clearTimer: () => { pending = null; }, run: () => pending?.() }; };
const scoped = (list) => list.map((d) => ({ ...d, scope: `${USER}:${SEARCH}` }));
const places = scoped([{ id: 'legacy-1', label: 'Office', address: '1 Main St, Columbus, OH 43215', maxDriveMinutes: 30 }, { id: privateDestinationId('5 Oak Ave, Columbus, OH 43201'), label: 'School', address: '5 Oak Ave, Columbus, OH 43201', maxDriveMinutes: 15 }]);
const homes = [1, 2, 3].map((n) => ({ id: `h${n}`, address: `${n} Pine St, Columbus, OH 43206` }));

test('homes on screen together share one request; cached pairs are never asked again', async () => {
  const timer = manual();
  const server = fakeServer(allOk());
  const scheduler = createCommuteScheduler({ fetchImpl: server.fetchImpl, ...timer });
  homes.forEach((home) => scheduler.schedule(home, places));
  assert.equal(scheduler.read(homes[0], places[0]).status, 'loading');
  await timer.run();
  assert.equal(server.calls.length, 1);
  assert.equal(server.calls[0].groups.length, 1);
  assert.equal(server.calls[0].scope, `${USER}:${SEARCH}`);
  assert.deepEqual(scheduler.read(homes[2], places[1]), { minutes: 12, status: 'ok', homeCoordinates: null, destinationCoordinates: null });
  homes.forEach((home) => assert.equal(scheduler.schedule(home, places), false));
  await timer.run();
  assert.equal(server.calls.length, 1);
});

test('a limit-only edit reuses the result; an address edit asks again for that place only', async () => {
  const timer = manual();
  const server = fakeServer(allOk(18));
  const scheduler = createCommuteScheduler({ fetchImpl: server.fetchImpl, ...timer });
  scheduler.schedule(homes[0], places);
  await timer.run();
  const tighter = places.map((d) => ({ ...d, maxDriveMinutes: 10, label: `${d.label}!` }));
  assert.equal(commuteCacheKey(homes[0], tighter[1]), commuteCacheKey(homes[0], places[1]));
  assert.equal(scheduler.schedule(homes[0], tighter), false);
  assert.equal(scheduler.read(homes[0], tighter[1]).minutes, 18);
  const moved = [places[0], { ...places[1], address: '6 Oak Ave, Columbus, OH 43201' }];
  assert.equal(scheduler.schedule(homes[0], moved), true);
  await timer.run();
  assert.equal(server.calls.length, 2);
  assert.deepEqual(server.calls[1].groups[0].destinations, [{ id: moved[1].id, address: '6 Oak Ave, Columbus, OH 43201' }]);
});

test('only needed route elements: homes needing different places go in separate groups of one request', async () => {
  const timer = manual();
  const server = fakeServer(allOk());
  const scheduler = createCommuteScheduler({ fetchImpl: server.fetchImpl, ...timer });
  scheduler.schedule(homes[0], [places[0]]);
  await timer.run();
  // A new place (needed by the old home) and a new home (needs both).
  scheduler.schedule(homes[0], places);
  scheduler.schedule(homes[1], places);
  await timer.run();
  const elements = server.calls[1].groups.reduce((sum, g) => sum + g.homes.length * g.destinations.length, 0);
  assert.equal(server.calls.length, 2);
  assert.equal(elements, 3); // not 4: h1→Office is already known
});

test('an unestablished home is never requested and reads Unknown', async () => {
  const timer = manual();
  const server = fakeServer(allOk());
  const scheduler = createCommuteScheduler({ fetchImpl: server.fetchImpl, ...timer });
  const vague = { id: 'vague', address: '12 Pine St' };
  assert.equal(homeIsRoutable(vague), false);
  assert.equal(homeIsRoutable({ ...vague, coordinateStatus: 'resolved' }), true);
  assert.equal(homeIsRoutable({ address: homes[0].address }), false); // unsaved
  assert.equal(scheduler.schedule(vague, places), false);
  await timer.run();
  assert.equal(server.calls.length, 0);
  assert.equal(scheduler.read(vague, places[0]).status, 'home_unestablished');
});

test('late or crossed answers are never kept: stale pairs, stale requests, another account', async () => {
  const timer = manual();
  const server = fakeServer((body, n) => (n === 1 ? { results: { h1: { [places[0].id]: { status: 'stale', minutes: null }, [places[1].id]: ok(9) } } } : { results: {}, stale: true }));
  const scheduler = createCommuteScheduler({ fetchImpl: server.fetchImpl, ...timer });
  scheduler.schedule(homes[0], places);
  await timer.run();
  assert.equal(scheduler.read(homes[0], places[0]).status, 'idle');
  assert.equal(scheduler.read(homes[0], places[1]).minutes, 9);
  const other = places.map((d) => ({ ...d, scope: `user-b:${SEARCH}` }));
  assert.equal(scheduler.read(homes[0], other[1]).status, 'idle'); // never another account's answer
  scheduler.schedule(homes[1], other);
  await timer.run();
  assert.equal(server.calls[1].scope, `user-b:${SEARCH}`);
  assert.equal(scheduler.read(homes[1], other[0]).status, 'idle');
});

test('an address edit inside one batch window: only the newest address is asked, and nothing is stored for the old one', async () => {
  const timer = manual();
  const server = fakeServer(allOk(21));
  const scheduler = createCommuteScheduler({ fetchImpl: server.fetchImpl, ...timer });
  const moved = { ...homes[0], address: '51 Pine St, Columbus, OH 43206' };
  scheduler.schedule(homes[0], places);
  scheduler.schedule(moved, places);
  const placeMoved = [{ ...places[0], address: '2 Main St, Columbus, OH 43215' }, places[1]];
  scheduler.schedule(moved, placeMoved);
  await timer.run();
  assert.equal(server.calls.length, 1);
  assert.deepEqual(server.calls[0].groups.map((g) => g.homes.map((h) => h.address)), [[moved.address]]);
  assert.deepEqual(server.calls[0].groups[0].destinations.map((d) => d.address), ['2 Main St, Columbus, OH 43215', places[1].address]);
  assert.equal(scheduler.read(homes[0], places[1]).status, 'idle'); // never the new address's answer
  assert.equal(scheduler.read(moved, places[0]).status, 'idle');
  assert.equal(scheduler.read(moved, placeMoved[0]).minutes, 21);
  assert.equal(scheduler._state().inFlight, 0);
});

test('provider failures are cached as unavailable for the session (no retry storm)', async () => {
  for (const answer of [() => new Error('network'), () => ({ status: 500, body: { error: 'x' } })]) {
    const timer = manual();
    const server = fakeServer(answer);
    const scheduler = createCommuteScheduler({ fetchImpl: server.fetchImpl, ...timer });
    scheduler.schedule(homes[0], places);
    await timer.run();
    assert.equal(scheduler.read(homes[0], places[1]).status, 'unavailable');
    assert.equal(scheduler.schedule(homes[0], places), false);
    assert.equal(server.calls.length, 1);
  }
});

test('a private place already located this session is sent back, so it is not geocoded again', async () => {
  const timer = manual();
  const pd = places[1];
  const server = fakeServer((body) => ({ ...allOk()(body), privatePoints: { [pd.id]: { latitude: 39.99, longitude: -83.0 } } }));
  const scheduler = createCommuteScheduler({ fetchImpl: server.fetchImpl, ...timer });
  scheduler.schedule(homes[0], places);
  await timer.run();
  scheduler.schedule(homes[1], places);
  await timer.run();
  assert.equal(server.calls[0].points, undefined);
  assert.deepEqual(server.calls[1].points, { [pd.id]: { address: pd.address, latitude: 39.99, longitude: -83.0 } });
});

/* -------------------------------- server route -------------------------------- */

// A small Supabase double: records every query's filters and every update.
function fakeSupabase(tables) {
  const queries = [];
  const updates = [];
  const from = (table) => {
    const q = { table, filters: [], op: 'select' };
    queries.push(q);
    const rows = () => (tables[table] || []).filter((row) => q.filters.every(([kind, col, value]) => (kind === 'eq' ? row[col] === value : value.includes(row[col]))));
    const builder = {
      select() { return builder; },
      eq(col, value) { q.filters.push(['eq', col, value]); return builder; },
      in(col, values) { q.filters.push(['in', col, values]); return builder; },
      update(values) { q.op = 'update'; updates.push({ table, values, q }); return builder; },
      maybeSingle() { return Promise.resolve({ data: rows()[0] || null, error: null }); },
      then(resolve, reject) { return Promise.resolve(q.op === 'update' ? { error: null } : { data: rows(), error: null }).then(resolve, reject); },
    };
    return builder;
  };
  return { from, queries, updates };
}

function provider({ geocode = () => ({ status: 'OK', results: [{ geometry: { location: { lat: 39.9, lng: -83 } } }] }), routes = null } = {}) {
  const calls = { geocode: [], routes: [] };
  const fetchImpl = async (url, options) => {
    if (url.startsWith('https://maps.googleapis.com/maps/api/geocode/json')) {
      calls.geocode.push(decodeURIComponent(new URL(url).searchParams.get('address')));
      const body = geocode(url);
      return { ok: true, status: 200, json: async () => body };
    }
    const body = JSON.parse(options.body);
    calls.routes.push(body);
    const answer = routes ? routes(body) : body.origins.flatMap((o, i) => body.destinations.map((d, j) => ({ originIndex: i, destinationIndex: j, condition: 'ROUTE_EXISTS', duration: `${600 + 60 * j}s` })));
    if (answer?.status) return { ok: false, status: answer.status, json: async () => ({ error: { status: 'X', message: 'fail' } }) };
    return { ok: true, status: 200, json: async () => answer };
  };
  return { calls, fetchImpl };
}

const ENV = { GOOGLE_ROUTES_API_KEY: 'routes-test', GOOGLE_GEOCODING_API_KEY: 'geo-test' };
const silent = () => { const lines = []; const log = { info: (...a) => lines.push(a), error: (...a) => lines.push(a) }; return { log, lines }; };
async function resolvedHome(id, address) {
  return { id, search_id: SEARCH, address, latitude: 39.95, longitude: -82.99, coordinate_status: 'resolved', coordinate_address_fingerprint: await addressFingerprint(address) };
}
async function tablesFor() {
  return {
    homes: [await resolvedHome('h1', '1 Pine St, Columbus, OH 43206'), await resolvedHome('h2', '2 Pine St, Columbus, OH 43206')],
    commute_destinations: [
      { id: 'legacy-1', search_id: SEARCH, user_id: USER, label: 'Office', address: '1 Main St, Columbus, OH 43215', latitude: 39.96, longitude: -83, coordinate_status: 'resolved', coordinate_address_fingerprint: await addressFingerprint('1 Main St, Columbus, OH 43215') },
      { id: 'legacy-b', search_id: SEARCH, user_id: 'user-b', label: 'B office', address: '9 B St, Columbus, OH 43215' },
    ],
    home_discovery_private_context: [
      { search_id: SEARCH, user_id: USER, important_destinations: V9 },
      { search_id: SEARCH, user_id: 'user-b', important_destinations: [{ label: 'Secret', address: '77 Hidden Rd, Columbus, OH 43230', maxDriveMinutes: 10 }] },
    ],
  };
}
const workId = privateDestinationId(V9[0].address);
const secretId = privateDestinationId('77 Hidden Rd, Columbus, OH 43230');
const request = (destinations, homesList = [{ id: 'h1', address: '1 Pine St, Columbus, OH 43206' }], extra = {}) => ({ scope: `${USER}:${SEARCH}`, groups: [{ homes: homesList, destinations }], ...extra });

test('route: reads only the caller’s own private row, geocodes a private place once and stores nothing for it', async () => {
  const supabase = fakeSupabase(await tablesFor());
  const p = provider();
  const { log, lines } = silent();
  const out = await computeCommute(request([{ id: workId, address: V9[0].address }, { id: secretId, address: '77 Hidden Rd, Columbus, OH 43230' }]), {
    supabase, user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: p.fetchImpl, log, privateCache: new Map(), includePrivate: true,
  });
  const privateQuery = supabase.queries.find((q) => q.table === 'home_discovery_private_context');
  assert.deepEqual(privateQuery.filters, [['eq', 'search_id', SEARCH], ['eq', 'user_id', USER]]);
  assert.deepEqual(out.body.results.h1[workId], ok(10));
  assert.equal(out.body.results.h1[secretId], undefined); // another participant's place is unknown to this caller
  assert.deepEqual(p.calls.geocode, [V9[0].address]);
  assert.equal(p.calls.routes.length, 1);
  assert.deepEqual(supabase.updates, []); // nothing about a private place is ever written
  assert.ok(out.body.privatePoints[workId]);
  const logged = JSON.stringify(lines);
  for (const secret of ['Market', 'Work', '39.9', 'Pine']) assert.ok(!logged.includes(secret), secret);
});

test('route: with the release flag off, private ids are ignored and the private row is never read', async () => {
  const supabase = fakeSupabase(await tablesFor());
  const p = provider();
  const out = await computeCommute(request([{ id: workId, address: V9[0].address }]), { supabase, user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: p.fetchImpl, log: silent().log, privateCache: new Map() });
  assert.deepEqual(out.body, { results: {} });
  assert.ok(!supabase.queries.some((q) => q.table === 'home_discovery_private_context'));
  assert.equal(p.calls.geocode.length + p.calls.routes.length, 0);
});

test('route: another account’s or search’s page gets nothing and no provider request', async () => {
  for (const scope of [`user-b:${SEARCH}`, `${USER}:search-2`]) {
    const supabase = fakeSupabase(await tablesFor());
    const p = provider();
    const out = await computeCommute({ ...request([{ id: 'legacy-1', address: '1 Main St, Columbus, OH 43215' }]), scope }, { supabase, user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: p.fetchImpl, log: silent().log, includePrivate: true });
    assert.deepEqual(out.body, { results: {}, stale: true });
    assert.equal(supabase.queries.length, 0);
    assert.equal(p.calls.geocode.length + p.calls.routes.length, 0);
  }
});

test('route: an address changed since the page asked is answered stale and never geocoded or routed', async () => {
  const supabase = fakeSupabase(await tablesFor());
  const p = provider();
  const out = await computeCommute(request([{ id: workId, address: '1 Old Rd, Columbus, OH 43215' }], [{ id: 'h1', address: '1 Pine St, Columbus, OH 43206' }, { id: 'h2', address: '99 Old Home Rd, Columbus, OH 43206' }]), {
    supabase, user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: p.fetchImpl, log: silent().log, privateCache: new Map(), includePrivate: true,
  });
  assert.equal(out.body.results.h1[workId].status, 'stale');
  assert.equal(out.body.results.h2[workId].status, 'stale');
  assert.equal(p.calls.geocode.length + p.calls.routes.length, 0);
});

test('route: an unestablished home and a known-ambiguous home are never geocoded or routed', async () => {
  const tables = await tablesFor();
  tables.homes.push({ id: 'vague', search_id: SEARCH, address: '12 Pine St', coordinate_status: 'unresolved' });
  tables.homes.push({ id: 'amb', search_id: SEARCH, address: '3 Pine St, Columbus, OH 43206', coordinate_status: 'ambiguous', coordinate_address_fingerprint: await addressFingerprint('3 Pine St, Columbus, OH 43206') });
  const supabase = fakeSupabase(tables);
  const p = provider();
  const out = await computeCommute(request([{ id: 'legacy-1', address: '1 Main St, Columbus, OH 43215' }], [{ id: 'vague', address: '12 Pine St' }, { id: 'amb', address: '3 Pine St, Columbus, OH 43206' }]), {
    supabase, user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: p.fetchImpl, log: silent().log, includePrivate: true,
  });
  assert.equal(out.body.results.vague['legacy-1'].status, 'home_unestablished');
  assert.equal(out.body.results.amb['legacy-1'].status, 'home_ambiguous');
  assert.equal(p.calls.geocode.length + p.calls.routes.length, 0);
});

test('route: one matrix per group with only the elements it needs, and legacy places keep their stored coordinates', async () => {
  const supabase = fakeSupabase(await tablesFor());
  const p = provider();
  const body = { scope: `${USER}:${SEARCH}`, groups: [
    { homes: [{ id: 'h1', address: '1 Pine St, Columbus, OH 43206' }], destinations: [{ id: workId, address: V9[0].address }] },
    { homes: [{ id: 'h2', address: '2 Pine St, Columbus, OH 43206' }], destinations: [{ id: 'legacy-1', address: '1 Main St, Columbus, OH 43215' }, { id: workId, address: V9[0].address }] },
  ] };
  const out = await computeCommute(body, { supabase, user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: p.fetchImpl, log: silent().log, privateCache: new Map(), includePrivate: true });
  assert.deepEqual(p.calls.routes.map((r) => r.origins.length * r.destinations.length), [1, 2]);
  assert.equal(p.calls.geocode.length, 1); // the private place, once for both groups
  assert.deepEqual(out.body.results.h2, { 'legacy-1': ok(10), [workId]: ok(11) });
  assert.equal(out.body.results.h1['legacy-1'], undefined);
});

test('route: a point sent back for the same private address is reused (no geocode); a point for another address is not', async () => {
  const p = provider();
  const deps = async () => ({ supabase: fakeSupabase(await tablesFor()), user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: p.fetchImpl, log: silent().log, privateCache: new Map(), includePrivate: true });
  await computeCommute(request([{ id: workId, address: V9[0].address }], undefined, { points: { [workId]: { address: V9[0].address, latitude: 39.9, longitude: -83 } } }), await deps());
  assert.equal(p.calls.geocode.length, 0);
  await computeCommute(request([{ id: workId, address: V9[0].address }], undefined, { points: { [workId]: { address: '1 Other St', latitude: 1, longitude: 1 } } }), await deps());
  assert.equal(p.calls.geocode.length, 1);
});

test('route: provider failures stay Unknown (invalid, ambiguous, unavailable, no route, missing keys)', async () => {
  const run = async (opts, env = ENV) => {
    const p = provider(opts);
    const out = await computeCommute(request([{ id: workId, address: V9[0].address }]), { supabase: fakeSupabase(await tablesFor()), user: { id: USER }, search: { id: SEARCH }, env, fetchImpl: p.fetchImpl, log: silent().log, privateCache: new Map(), includePrivate: true });
    return { status: out.body.results.h1[workId].status, out, p };
  };
  assert.equal((await run({ geocode: () => ({ status: 'ZERO_RESULTS', results: [] }) })).status, 'destination_invalid');
  assert.equal((await run({ geocode: () => ({ status: 'OK', results: [{ geometry: { location: { lat: 1, lng: 1 } } }, {}] }) })).status, 'destination_ambiguous');
  assert.equal((await run({ geocode: () => ({ status: 'OVER_QUERY_LIMIT' }) })).status, 'destination_unavailable');
  assert.equal((await run({ routes: () => [{ originIndex: 0, destinationIndex: 0, condition: 'ROUTE_NOT_FOUND' }] })).status, 'no_route');
  const failed = await run({ routes: () => ({ status: 500 }) });
  assert.equal(failed.status, 'unavailable');
  assert.equal(failed.out.body.providerStatus, 'unavailable');
  const unconfigured = await run({}, {});
  assert.equal(unconfigured.status, 'unavailable');
  assert.equal(unconfigured.p.calls.geocode.length + unconfigured.p.calls.routes.length, 0);
});

test('route: older pages sending { homeIds, destinationIds } keep working', () => {
  const parsed = parseCommuteRequest({ homeIds: ['h1', 'h1'], destinationIds: ['legacy-1'] });
  assert.equal(parsed.scope, null);
  assert.deepEqual(parsed.groups.map((g) => [g.homeIds, g.destinationIds]), [[['h1'], ['legacy-1']]]);
  // A malformed id is rejected rather than quietly filtered (re-review of 767d919).
  assert.deepEqual(parseCommuteRequest({ homeIds: ['h1', 3], destinationIds: ['legacy-1'] }), { error: 'invalid_request' });
});

/* ---------------------------------- privacy ---------------------------------- */

test('privacy: only the participant’s own pages load private places; shared and Realtor paths never do', () => {
  const loader = read('src/lib/supabase/personalDestinations.js');
  assert.match(loader, /loadPrivateDiscoveryContext\(supabase, searchId, userId\)/);
  for (const page of ['src/app/(app)/homes/(board)/layout.js', 'src/app/(app)/compare/page.js', 'src/app/(app)/map/page.js', 'src/app/(app)/tour/page.js', 'src/app/(app)/favorites/page.js', 'src/app/(app)/archive/page.js']) {
    assert.match(read(page), /getPersonalDestinations\(supabase, search\.id, user\.id, prioritiesRead\)/, page);
  }
  for (const shared of ['src/app/(app)/people/[searchId]/compare/page.js', 'src/app/(app)/people/[searchId]/homes/[homeId]/page.js', 'src/lib/supabase/collaboration.js', 'src/components/RealtorWorkspace.jsx']) {
    assert.doesNotMatch(read(shared), /getPersonalDestinations|home_discovery_private_context|loadPrivateDiscoveryContext|important_destinations/, shared);
  }
  // Map pins stay legacy; a private place is never placed on any map page.
  assert.match(read('src/app/(app)/map/page.js'), /destination\.kind === 'legacy'/);
  // Another participant's Match is labelled, identically for everyone.
  assert.match(read('src/components/CompareBoard.jsx'), /const PRIVATE_DRIVE_TIMES_NOTE = 'Leaves out private drive times';/);
  // No migration, and nothing here writes the private table.
  assert.doesNotMatch(read('src/lib/commuteRouting.js'), /from\('home_discovery_private_context'\)\.(update|insert|upsert|delete)/);
});

/* ------------------------- review fixes (PR #231 at e651b17) ------------------------- */

test('review 1: a stale home never causes a geocode for its otherwise valid, uncached private place', async () => {
  const supabase = fakeSupabase(await tablesFor());
  const p = provider();
  const out = await computeCommute(request([{ id: workId, address: V9[0].address }], [{ id: 'h1', address: '1 Moved Rd, Columbus, OH 43206' }]), {
    supabase, user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: p.fetchImpl, log: silent().log, privateCache: new Map(), includePrivate: true,
  });
  assert.equal(out.body.results.h1[workId].status, 'stale');
  assert.deepEqual(p.calls.geocode, []);
  assert.deepEqual(p.calls.routes, []);
  assert.deepEqual(supabase.updates, []);
});

test('review 1: only locations of eligible pairs are resolved; a known-unroutable end saves the other end’s geocode', async () => {
  const tables = await tablesFor();
  const fresh = { id: 'fresh', search_id: SEARCH, address: '8 Elm St, Columbus, OH 43206', coordinate_status: 'unresolved' };
  tables.homes.push(fresh);
  tables.commute_destinations.push({ id: 'bad', search_id: SEARCH, user_id: USER, label: 'Bad', address: '0 Nowhere', coordinate_status: 'invalid', coordinate_address_fingerprint: await addressFingerprint('0 Nowhere') });
  const supabase = fakeSupabase(tables);
  const p = provider();
  const deps = { supabase, user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: p.fetchImpl, log: silent().log, privateCache: new Map(), includePrivate: true };
  // An unresolved home whose only place is known invalid: no geocode at all.
  let out = await computeCommute(request([{ id: 'bad', address: '0 Nowhere' }], [{ id: 'fresh', address: fresh.address }]), deps);
  assert.equal(out.body.results.fresh.bad.status, 'destination_invalid');
  assert.equal(p.calls.geocode.length, 0);
  // A home that is unestablished: its uncached private place is not geocoded.
  tables.homes.push({ id: 'vague', search_id: SEARCH, address: '12 Pine St', coordinate_status: 'unresolved' });
  out = await computeCommute(request([{ id: workId, address: V9[0].address }], [{ id: 'vague', address: '12 Pine St' }]), deps);
  assert.equal(out.body.results.vague[workId].status, 'home_unestablished');
  assert.equal(p.calls.geocode.length, 0);
  // Positive control: an eligible pair still geocodes each end once.
  out = await computeCommute(request([{ id: workId, address: V9[0].address }], [{ id: 'fresh', address: fresh.address }]), deps);
  assert.deepEqual(out.body.results.fresh[workId], ok(10));
  assert.deepEqual(p.calls.geocode.sort(), [fresh.address, V9[0].address].sort());
});

async function manyHomes(n) {
  return Promise.all(Array.from({ length: n }, (_, i) => resolvedHome(`m${i + 1}`, `${i + 1} Maple St, Columbus, OH 43206`)));
}

test('review 2: 26 homes in one batch are all answered — requests stay within the server’s limits', async () => {
  const tables = await tablesFor();
  const many = await manyHomes(26);
  tables.homes = many;
  const p = provider();
  const timer = manual();
  const sent = [];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    sent.push(body);
    const out = await computeCommute(body, { supabase: fakeSupabase(tables), user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: p.fetchImpl, log: silent().log, privateCache: new Map(), includePrivate: true });
    return { ok: true, json: async () => out.body };
  };
  const scheduler = createCommuteScheduler({ fetchImpl, ...timer });
  const place = scoped([{ id: 'legacy-1', label: 'Office', address: '1 Main St, Columbus, OH 43215', maxDriveMinutes: 30 }]);
  const asHomes = many.map((h) => ({ id: h.id, address: h.address, coordinateStatus: 'resolved' }));
  asHomes.forEach((home) => scheduler.schedule(home, place));
  await timer.run();
  for (const body of sent) {
    assert.ok(new Set(body.groups.flatMap((g) => g.homes.map((h) => h.id))).size <= 25);
  }
  assert.equal(sent.length, 2);
  asHomes.forEach((home) => assert.deepEqual(scheduler.read(home, place[0]).status, 'ok', home.id));
  assert.equal(scheduler._state().inFlight, 0);
});

test('review 2: past its limits the server rejects the whole request (413), never truncates or drops a pair', async () => {
  // Replaced (amplification fix after 73c2af0): the server no longer defers
  // overflow pairs; the browser packs within the limits (test above) and a
  // larger request is rejected whole before anything is read.
  const tables = await tablesFor();
  tables.homes = await manyHomes(26);
  const body = { scope: `${USER}:${SEARCH}`, groups: [
    { homes: tables.homes.slice(0, 25).map((h) => ({ id: h.id, address: h.address })), destinations: [{ id: 'legacy-1', address: '1 Main St, Columbus, OH 43215' }] },
    { homes: [{ id: 'm26', address: tables.homes[25].address }], destinations: [{ id: 'legacy-1', address: '1 Main St, Columbus, OH 43215' }] },
  ] };
  const p = provider();
  const supabase = fakeSupabase(tables);
  const out = await computeCommute(body, { supabase, user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: p.fetchImpl, log: silent().log, includePrivate: true });
  assert.equal(out.status, 413);
  assert.deepEqual(out.body, { error: 'request_too_large' });
  assert.deepEqual(supabase.queries, []);
  assert.deepEqual(p.calls, { geocode: [], routes: [] });
  // A rejected request is Unknown in the browser, never a miss.
  const timer = manual();
  const server = { calls: [] };
  const scheduler = createCommuteScheduler({ fetchImpl: async (url, o) => { server.calls.push(JSON.parse(o.body)); return { ok: false, status: 413, json: async () => ({ error: 'request_too_large' }) }; }, ...timer });
  scheduler.schedule(homes[0], [places[0]]);
  await timer.run();
  assert.equal(scheduler.read(homes[0], places[0]).status, 'unavailable');
  assert.equal(server.calls.length, 1); // cached for the session: no retry loop
});

test('review 3: provider, database and route errors never put an address, label, coordinate, limit or key in a log', async () => {
  const tables = await tablesFor();
  tables.homes.push({ id: 'fresh', search_id: SEARCH, address: '8 Elm St, Columbus, OH 43206', coordinate_status: 'unresolved' });
  const secrets = ['Market', '100 Market St', 'Elm St', 'geo-test', 'routes-test', '39.9', '-83', 'Work', 'limit 25', 'Invalid request'];
  const echo = `Invalid request for 100 Market St, Columbus, OH 43215 (8 Elm St) at 39.9,-83 key=geo-test routes-test Work limit 25`;
  const fetchImpl = async (url) => {
    if (url.startsWith('https://maps.googleapis.com')) {
      if (url.includes('Elm')) return { ok: true, status: 200, json: async () => ({ status: 'OK', results: [{ geometry: { location: { lat: 39.95, lng: -82.99 } } }] }) };
      return { ok: false, status: 400, json: async () => ({ status: 'INVALID_REQUEST', error_message: echo }) };
    }
    return { ok: false, status: 400, json: async () => ({ error: { status: 'INVALID_ARGUMENT', message: echo } }) };
  };
  const supabase = fakeSupabase(tables);
  const update = supabase.from;
  supabase.from = (table) => {
    const builder = update(table);
    const original = builder.update;
    builder.update = (values) => { original(values); return { eq: () => Promise.resolve({ error: { code: '42501', message: echo } }) }; };
    return builder;
  };
  const { log, lines } = silent();
  await computeCommute(request([{ id: workId, address: V9[0].address }, { id: 'legacy-1', address: '1 Main St, Columbus, OH 43215' }], [{ id: 'fresh', address: '8 Elm St, Columbus, OH 43206' }]), {
    supabase, user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl, log, privateCache: new Map(), includePrivate: true,
  });
  // A thrown request error (its message can hold the URL and key).
  const thrower = async () => { const e = new TypeError(echo); e.code = echo; throw e; };
  await computeCommute(request([{ id: workId, address: V9[0].address }]), { supabase: fakeSupabase(await tablesFor()), user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: thrower, log, privateCache: new Map(), includePrivate: true });
  const logged = JSON.stringify(lines);
  assert.match(logged, /INVALID_REQUEST/);
  assert.match(logged, /42501/);
  for (const secret of secrets) assert.ok(!logged.includes(secret), `log leaked ${secret}`);
  // The route's own catch uses the same sanitizer.
  const { safeLogFields } = await import('../src/lib/commuteRouting.js');
  const fields = safeLogFields(Object.assign(new Error(echo), { code: echo, status: echo }));
  assert.deepEqual(fields, { errorName: 'Error', code: 'OTHER', httpStatus: null }); // unrecognised: generic fallback
  assert.deepEqual(safeLogFields({ name: 'PostgrestError', code: 'PGRST116', message: echo }), { errorName: 'PostgrestError', code: 'PGRST116', httpStatus: null });
  const route = read('src/app/api/commute/route.js');
  assert.match(route, /console\.error\('Commute route failed', safeLogFields\(error\)\);/);
  assert.doesNotMatch(read('src/lib/commuteRouting.js'), /message: (body|error|errorBody)\??\./);
});

/* ------------------------- re-review fixes (PR #231 at 767d919) ------------------------- */

const routeDeps = async (extra = {}) => ({ supabase: fakeSupabase(await tablesFor()), user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: provider().fetchImpl, log: silent().log, privateCache: new Map(), includePrivate: true, ...extra });
const LEGACY_PLACE = { id: 'legacy-1', address: '1 Main St, Columbus, OH 43215' };

test('re-review 1: a crafted overflow request cannot modify Object.prototype', async () => {
  const many = Array.from({ length: 25 }, (_, i) => ({ id: `m${i + 1}`, address: `${i + 1} Maple St` }));
  const crafted = [
    // 24 homes + '__proto__': within the size limits (after 73c2af0 a 26-entry
    // group is a 413 before ids are looked at), so this reaches id validation
    { scope: `${USER}:${SEARCH}`, groups: [{ homes: [...many.slice(0, 24), { id: '__proto__', address: 'x' }], destinations: [{ id: 'polluted', address: 'x' }, LEGACY_PLACE] }] },
    // the same through JSON, where "__proto__" is an own property
    JSON.parse(`{"scope":"${USER}:${SEARCH}","groups":[{"homes":${JSON.stringify(many)},"destinations":[{"id":"legacy-1","address":"x"}]},{"homes":[{"id":"__proto__","address":"x"}],"destinations":[{"id":"polluted","address":"x"}]}]}`),
    // nested dictionary: a place id that is a prototype key
    { scope: `${USER}:${SEARCH}`, groups: [{ homes: [{ id: 'h1', address: 'x' }], destinations: [LEGACY_PLACE, { id: '__proto__', address: 'x' }] }] },
    { scope: `${USER}:${SEARCH}`, groups: [{ homes: [{ id: 'constructor', address: 'x' }], destinations: [LEGACY_PLACE] }] },
  ];
  try {
    for (const body of crafted) {
      const d = await routeDeps();
      const out = await computeCommuteRaw(body, d);
      assert.equal(({}).polluted, undefined);
      assert.equal(Object.prototype.polluted, undefined);
      assert.equal(out.status, 400);
      assert.deepEqual(out.body, { error: 'invalid_request' });
      assert.deepEqual(d.supabase.queries, []); // rejected before anything is read
    }
    // The original oversized crafted request (26 entries) is now a 413, still
    // without pollution or any read.
    const d = await routeDeps();
    const big = await computeCommuteRaw({ scope: `${USER}:${SEARCH}`, groups: [{ homes: [...many, { id: '__proto__', address: 'x' }], destinations: [{ id: 'polluted', address: 'x' }, LEGACY_PLACE] }] }, d);
    assert.equal(big.status, 413);
    assert.equal(({}).polluted, undefined);
    assert.deepEqual(d.supabase.queries, []);
  } finally {
    delete Object.prototype.polluted;
  }
  // A valid answer is built only from prototype-free dictionaries, nested too.
  const out = await computeCommuteRaw(request([LEGACY_PLACE]), await routeDeps());
  assert.equal(Object.getPrototypeOf(out.body.results), null);
  assert.equal(Object.getPrototypeOf(out.body.results.h1), null);
  assert.equal(Object.getPrototypeOf(out.body.coordinates.homes), null);
  // Points sent back are kept only for valid ids, without a prototype.
  const parsed = parseCommuteRequest(JSON.parse('{"groups":[],"points":{"__proto__":{"latitude":1},"pd_0123456789abcdef":{"latitude":2}}}'));
  assert.equal(Object.getPrototypeOf(parsed.points), null);
  assert.deepEqual(Object.keys(parsed.points), ['pd_0123456789abcdef']);
});

test('re-review 2: a ninth group is never dropped: the whole request is rejected (413) before anything is read', async () => {
  // Replaced (amplification fix after 73c2af0): overflow groups were deferred;
  // now no request past 8 groups is processed at all.
  const tables = await tablesFor();
  tables.homes = await Promise.all(Array.from({ length: 9 }, (_, i) => resolvedHome(`g${i + 1}`, `${i + 1} Oak St, Columbus, OH 43206`)));
  const groups = tables.homes.map((h) => ({ homes: [{ id: h.id, address: h.address }], destinations: [LEGACY_PLACE] }));
  const at = async (list) => {
    const p = provider();
    const supabase = fakeSupabase(tables);
    const out = await computeCommute({ scope: `${USER}:${SEARCH}`, groups: list }, { supabase, user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: p.fetchImpl, log: silent().log, includePrivate: true });
    return { out, p, supabase };
  };
  const eight = await at(groups.slice(0, 8));
  for (let i = 1; i <= 8; i += 1) assert.deepEqual(eight.out.body.results[`g${i}`]['legacy-1'], ok(10));
  assert.equal(eight.p.calls.routes.length, 8);
  const nine = await at(groups);
  assert.equal(nine.out.status, 413);
  assert.deepEqual(nine.out.body, { error: 'request_too_large' });
  assert.deepEqual(nine.supabase.queries, []);
  assert.deepEqual(nine.p.calls, { geocode: [], routes: [] });
});

test('re-review 3: log fields come only from explicit allowlists, with generic fallbacks', async () => {
  const { safeLogFields } = await import('../src/lib/commuteRouting.js');
  // Private-looking values that a pattern would have let through.
  assert.deepEqual(safeLogFields({ name: 'MapleStreet42', status: 'MAPLE_ST_42_COLUMBUS' }), { errorName: 'Error', code: 'OTHER', httpStatus: null });
  assert.deepEqual(safeLogFields({ name: 'PostgrestError', code: 'HOME1' }), { errorName: 'PostgrestError', code: 'OTHER', httpStatus: null });
  assert.deepEqual(safeLogFields({ error: { status: 'PERMISSION_DENIED' } }), { errorName: 'Error', code: 'PERMISSION_DENIED', httpStatus: null });
  assert.deepEqual(safeLogFields({ code: '42501' }), { errorName: 'Error', code: '42501', httpStatus: null });
  assert.deepEqual(safeLogFields({ httpStatus: 99999 }), { errorName: 'Error', code: null, httpStatus: null });
  // Provider route rows: unrecognised conditions and status codes are not logged as given.
  const { log, lines } = silent();
  const p = provider({ routes: () => [
    { originIndex: 0, destinationIndex: 0, condition: 'MAPLE_ST_42', status: { code: 'MAPLE_ST_42' }, duration: '600s' },
    { originIndex: 0, destinationIndex: 1, condition: 'ROUTE_NOT_FOUND', status: { code: 5 } },
  ] });
  const tables = await tablesFor();
  const out = await computeCommute(request([LEGACY_PLACE, { id: workId, address: V9[0].address }]), { supabase: fakeSupabase(tables), user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: p.fetchImpl, log, privateCache: new Map(), includePrivate: true });
  assert.equal(out.body.results.h1['legacy-1'].status, 'unavailable'); // an unknown condition stays Unknown
  assert.equal(out.body.results.h1[workId].status, 'no_route');
  const summary = lines.find(([message]) => message === 'Google Routes response received')[1];
  assert.deepEqual({ ...summary.conditions }, { OTHER: 1, ROUTE_NOT_FOUND: 1 });
  assert.deepEqual({ ...summary.statusCodes }, { OTHER: 1, 5: 1 });
  assert.ok(!JSON.stringify(lines).includes('MAPLE'));
  // A provider error body with an unlisted status is logged as the fallback.
  const failing = silent();
  const bad = provider({ geocode: () => ({ status: 'MAPLE_ST_42', error_message: 'MAPLE' }) });
  tables.homes.push({ id: 'fresh', search_id: SEARCH, address: '8 Elm St, Columbus, OH 43206', coordinate_status: 'unresolved' });
  await computeCommute(request([LEGACY_PLACE], [{ id: 'fresh', address: '8 Elm St, Columbus, OH 43206' }]), { supabase: fakeSupabase(tables), user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: bad.fetchImpl, log: failing.log });
  assert.ok(JSON.stringify(failing.lines).includes('"code":"OTHER"'));
  assert.ok(!JSON.stringify(failing.lines).includes('MAPLE'));
  // No pattern-based checks remain in the log sanitizer.
  assert.doesNotMatch(read('src/lib/commuteRouting.js'), /SAFE_(CODE|NAME|DB_CODE)/);
});

/* ------------------- response amplification (final review of 73c2af0) ------------------- */

// Counts every read and provider call; nothing here touches a real service.
function countingDeps(tables) {
  const p = provider();
  const supabase = fakeSupabase(tables);
  return { p, supabase, deps: { supabase, user: { id: USER }, search: { id: SEARCH }, env: ENV, fetchImpl: p.fetchImpl, log: silent().log, privateCache: new Map(), includePrivate: true } };
}
const ids = (prefix, n, offset = 0) => Array.from({ length: n }, (_, i) => `${prefix}${i + offset}`);
const tooLarge = async (body) => {
  const { p, supabase, deps: d } = countingDeps(await tablesFor());
  const out = await computeCommuteRaw(body, d);
  assert.equal(out.status, 413);
  assert.deepEqual(out.body, { error: 'request_too_large' });
  assert.ok(JSON.stringify(out.body).length <= 64, 'constant, small body');
  assert.deepEqual(supabase.queries, [], 'no search-specific read');
  assert.deepEqual(p.calls, { geocode: [], routes: [] }, 'no provider call');
};
const accepted = async (body) => {
  const { deps: d } = countingDeps(await tablesFor());
  const out = await computeCommuteRaw(body, d);
  assert.equal(out.status, 200);
  return out;
};

test('amplification: both reviewed requests (9 x 200 x 200 and 64 x 200 x 200 ids) are rejected whole', async () => {
  for (const groupCount of [9, 64]) {
    const groups = Array.from({ length: groupCount }, (_, g) => ({ homes: ids(`h${g}x`, 200), destinations: ids(`d${g}x`, 200) }));
    await tooLarge({ groups });
    await tooLarge({ scope: `${USER}:${SEARCH}`, groups });
  }
});

test('amplification: each limit accepts its exact maximum and rejects one more, independently', async () => {
  const L = REQUEST_LIMITS;
  assert.deepEqual([L.groups, L.distinctHomes, L.distinctDestinations, L.entriesPerGroupArray, L.points], [8, 25, 25, 25, 25]);
  const one = { homes: ['h1'], destinations: ['legacy-1'] };
  // groups
  await accepted({ groups: Array.from({ length: 8 }, () => one) });
  await tooLarge({ groups: Array.from({ length: 9 }, () => one) });
  // distinct homes across the request (13 + 12 = 25; 13 + 13 = 26)
  await accepted({ groups: [{ homes: ids('a', 13), destinations: ['legacy-1'] }, { homes: ids('a', 12, 13), destinations: ['legacy-1'] }] });
  await tooLarge({ groups: [{ homes: ids('a', 13), destinations: ['legacy-1'] }, { homes: ids('a', 13, 13), destinations: ['legacy-1'] }] });
  // distinct places across the request
  await accepted({ groups: [{ homes: ['h1'], destinations: ids('d', 13) }, { homes: ['h1'], destinations: ids('d', 12, 13) }] });
  await tooLarge({ groups: [{ homes: ['h1'], destinations: ids('d', 13) }, { homes: ['h1'], destinations: ids('d', 13, 13) }] });
  // a single group array (homes, then places)
  await accepted({ groups: [{ homes: ids('a', 25), destinations: ['legacy-1'] }] });
  await tooLarge({ groups: [{ homes: ids('a', 26), destinations: ['legacy-1'] }] });
  await accepted({ groups: [{ homes: ['h1'], destinations: ids('d', 25) }] });
  await tooLarge({ groups: [{ homes: ['h1'], destinations: ids('d', 26) }] });
  // points sent back
  const pts = (n) => Object.fromEntries(ids('pd', n).map((id) => [id, { address: 'x', latitude: 1, longitude: 1 }]));
  await accepted({ groups: [one], points: pts(25) });
  await tooLarge({ groups: [one], points: pts(26) });
  // the legacy { homeIds, destinationIds } shape has the same limits
  await accepted({ homeIds: ids('a', 25), destinationIds: ids('d', 25) });
  await tooLarge({ homeIds: ids('a', 26), destinationIds: ['legacy-1'] });
  await tooLarge({ homeIds: ['h1'], destinationIds: ids('d', 26) });
});

test('amplification: repeated ids and overlapping groups cannot get past the limits', async () => {
  // 26 copies of one id in one array: raw length counts, not distinct ids.
  await tooLarge({ groups: [{ homes: Array(26).fill('h1'), destinations: ['legacy-1'] }] });
  await tooLarge({ groups: [{ homes: ['h1'], destinations: Array(26).fill('legacy-1') }] });
  // Eight groups that overlap completely are accepted: 25 x 25 unique pairs at most.
  const full = { homes: ids('a', 25), destinations: ids('d', 25) };
  await accepted({ groups: Array.from({ length: 8 }, () => full) });
  // Overlapping groups whose union is 26 distinct homes or places are not.
  await tooLarge({ groups: [...Array.from({ length: 7 }, () => full), { homes: ['a25'], destinations: ['d0'] }] });
  await tooLarge({ groups: [...Array.from({ length: 7 }, () => full), { homes: ['a0'], destinations: ['d25'] }] });
  // A ninth copy of an identical group is still a ninth group.
  await tooLarge({ groups: Array.from({ length: 9 }, () => full) });
});

test('amplification: malformed structures stay 400, before any read', async () => {
  for (const body of [null, [], 'x', { groups: {} }, { groups: [null] }, { groups: [[]] }, { groups: [{ homes: 'h1', destinations: ['legacy-1'] }] },
    { groups: [{ homes: ['h1'], destinations: [{ id: 'legacy-1', address: 7 }] }] },
    { groups: [{ homes: ['h1'], destinations: [{ id: 'legacy-1', address: 'x'.repeat(1001) }] }] },
    { groups: [{ homes: ['h1'], destinations: ['legacy-1'] }], points: [] },
    { scope: 7, groups: [{ homes: ['h1'], destinations: ['legacy-1'] }] }]) {
    const { p, supabase, deps: d } = countingDeps(await tablesFor());
    const out = await computeCommuteRaw(body, d);
    assert.equal(out.status, 400, JSON.stringify(body)?.slice(0, 60));
    assert.deepEqual(out.body, { error: 'invalid_request' });
    assert.deepEqual(supabase.queries, []);
    assert.deepEqual(p.calls, { geocode: [], routes: [] });
  }
});

test('amplification: the largest valid request has a bounded response; every pair is answered once', async () => {
  // 25 resolved homes x 25 resolved legacy places with UUID-length ids, in 8
  // overlapping groups: the largest response the server can produce.
  const uuid = (kind, i) => `00000000-0000-4000-8000-${kind}${String(i).padStart(11, '0')}`;
  const tables = await tablesFor();
  tables.homes = await Promise.all(Array.from({ length: 25 }, (_, i) => resolvedHome(uuid(1, i), `${i + 1} Birch St, Columbus, OH 43206`)));
  tables.commute_destinations = await Promise.all(Array.from({ length: 25 }, async (_, i) => ({ id: uuid(2, i), search_id: SEARCH, user_id: USER, label: `P${i}`, address: `${i + 1} Main St, Columbus, OH 43215`, latitude: 39.96, longitude: -83, coordinate_status: 'resolved', coordinate_address_fingerprint: await addressFingerprint(`${i + 1} Main St, Columbus, OH 43215`) })));
  const homesIn = tables.homes.map((h) => ({ id: h.id, address: h.address }));
  const placesIn = tables.commute_destinations.map((d) => ({ id: d.id, address: d.address }));
  const groups = Array.from({ length: 8 }, () => ({ homes: homesIn, destinations: placesIn }));
  const { p, deps: d } = countingDeps(tables);
  const out = await computeCommuteRaw({ scope: `${USER}:${SEARCH}`, groups }, d);
  assert.equal(out.status, 200);
  let pairs = 0;
  for (const h of Object.keys(out.body.results)) pairs += Object.keys(out.body.results[h]).length;
  assert.equal(pairs, 625); // 25 x 25, each exactly once
  for (const h of homesIn) for (const place of placesIn) assert.equal(out.body.results[h.id][place.id].status, 'ok');
  const bytes = JSON.stringify(out.body).length;
  assert.ok(bytes < 96 * 1024, `response ${bytes} bytes`);
  console.log(`# max valid response: ${pairs} pairs, ${bytes} bytes`);
  assert.equal(p.calls.geocode.length, 0); // stored coordinates reused
  assert.equal(p.calls.routes.length, 8); // one matrix per group, as before
});

test('amplification: the route checks size, structure and ids before the search-specific read', () => {
  const route = read('src/app/api/commute/route.js');
  const auth = route.indexOf('supabase.auth.getUser()');
  const validate = route.indexOf('parseCommuteRequest(body)');
  const searchRead = route.indexOf('resolveActiveSearch(supabase, user.id)');
  assert.ok(auth > 0 && auth < validate && validate < searchRead, 'auth, then validation, then the search read');
  assert.match(route, /const MAX_BODY_BYTES = 256 \* 1024;/);
  assert.match(route, /declared > MAX_BODY_BYTES\) return \{ tooLarge: true \}/);
  // Overflow expansion and deferral are gone, server and browser.
  assert.doesNotMatch(read('src/lib/commuteRouting.js'), /deferred|overflowGroups|HARD_LIMITS/);
  assert.doesNotMatch(read('src/lib/commuteScheduler.js'), /deferr|MAX_DEFERRALS/);
});
