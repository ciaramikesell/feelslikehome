// Server side of /api/commute: one participant's drive times from saved homes
// to their own places. Kept apart from the route handler so it can be run
// against fixtures (no live provider is ever called in tests).
//
// Places come from two owner-only stores:
//   commute_destinations           legacy Places (coordinates persisted with
//                                  address provenance, as before)
//   home_discovery_private_context confirmed V9 important destinations
//                                  (Package 6). Read with the caller's own
//                                  client, so RLS returns only their row. Their
//                                  coordinates are never stored: there is no
//                                  column for them, and no migration adds one.
//
// Safeguards (Package 5's established-address contract and Package 6):
//   - a home is routed only when its address is established (a saved home
//     with an identifiable address) or already has current coordinates;
//   - stored coordinates are reused only while their provenance matches the
//     current address (RentCast coordinates arrive only after the 250 m
//     agreement check, src/lib/rentcast.js);
//   - an address already known to be invalid or ambiguous is not geocoded again;
//   - a request made for another account, search or address than the one
//     stored now is answered 'stale' and never routed;
//   - each group is one Routes matrix of only the elements it needs, and a
//     location is geocoded only when it belongs to an eligible, non-stale pair
//     whose other end is not already known to be unroutable;
//   - a request holds at most 8 groups, 25 entries per group array, and 25
//     distinct homes and 25 distinct places in all (COMMUTE_REQUEST_LIMITS;
//     the browser packs requests to the same limits). A larger request is
//     rejected whole with a small 413 before anything is read, so no pair is
//     ever truncated, postponed or answered in part.
// Logs carry counts and whitelisted codes only: never a provider or database
// message, address, label, coordinate, limit or key (safeLogFields).

import { COMMUTE_REQUEST_LIMITS, addressFingerprint, coordinatesAreCurrent, normalizeAddress, validMapPoint } from './commute.js';
import { isAddressEstablished } from './propertyEvidence.js';
import { isPrivateDestinationId, privateDestinations } from './personalDestinations.js';

export const ROUTES_URL = 'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix';
export const GEOCODING_URL = 'https://maps.googleapis.com/maps/api/geocode/json';
export const MAX_IDS = COMMUTE_REQUEST_LIMITS.homes;
export const MAX_GROUPS = COMMUTE_REQUEST_LIMITS.groups;
// Strict request limits. Anything past them is rejected whole with 413 and a
// constant body; a malformed request or identifier is rejected with 400.
// Unique pairs per request are at most homes x destinations (625); per-group
// pair expansion is at most groups x homes x destinations (5000).
export const REQUEST_LIMITS = Object.freeze({
  groups: COMMUTE_REQUEST_LIMITS.groups,
  entriesPerGroupArray: Math.max(COMMUTE_REQUEST_LIMITS.homes, COMMUTE_REQUEST_LIMITS.destinations),
  distinctHomes: COMMUTE_REQUEST_LIMITS.homes,
  distinctDestinations: COMMUTE_REQUEST_LIMITS.destinations,
  pairExpansion: COMMUTE_REQUEST_LIMITS.groups * COMMUTE_REQUEST_LIMITS.homes * COMMUTE_REQUEST_LIMITS.destinations,
  points: COMMUTE_REQUEST_LIMITS.destinations,
  addressLength: 1000,
});
export const TOO_LARGE = Object.freeze({ status: 413, body: Object.freeze({ error: 'request_too_large' }) });
export const INVALID = Object.freeze({ status: 400, body: Object.freeze({ error: 'invalid_request' }) });
// Home and legacy place ids are UUIDs; private ids are pd_ + 16 hex; test
// fixtures use short slugs. Never a prototype key.
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'hasOwnProperty', 'toString', 'valueOf']);
export const isCommuteId = (id) => typeof id === 'string' && ID_PATTERN.test(id) && !RESERVED_KEYS.has(id);
// Every dictionary keyed by a request value has no prototype.
const dict = () => Object.create(null);
const SETTLED_BAD = new Set(['invalid', 'ambiguous']);

function durationSeconds(value) {
  const match = typeof value === 'string' && value.match(/^(\d+(?:\.\d+)?)s$/);
  return match ? Number(match[1]) : null;
}

// Only enumerated values ever reach a log line. Provider and database
// messages, and any value not listed here, can echo the request (an address,
// a coordinate, a key), so they are replaced with a generic fallback.
const LOG_ERROR_NAMES = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'AbortError', 'TimeoutError', 'FetchError', 'PostgrestError']);
const LOG_PROVIDER_CODES = new Set([
  // Geocoding API statuses
  'OK', 'ZERO_RESULTS', 'OVER_DAILY_LIMIT', 'OVER_QUERY_LIMIT', 'REQUEST_DENIED', 'INVALID_REQUEST', 'UNKNOWN_ERROR',
  // google.rpc statuses (Routes API)
  'CANCELLED', 'UNKNOWN', 'INVALID_ARGUMENT', 'DEADLINE_EXCEEDED', 'NOT_FOUND', 'ALREADY_EXISTS', 'PERMISSION_DENIED',
  'RESOURCE_EXHAUSTED', 'FAILED_PRECONDITION', 'ABORTED', 'OUT_OF_RANGE', 'UNIMPLEMENTED', 'INTERNAL', 'UNAVAILABLE',
  'DATA_LOSS', 'UNAUTHENTICATED',
]);
const LOG_DB_CODES = new Set(['42501', '42P01', '42703', '23505', '23503', '23514', '22P02', '57014', '08006', 'PGRST116', 'PGRST301']);
const LOG_ROUTE_CONDITIONS = new Set(['ROUTE_EXISTS', 'ROUTE_NOT_FOUND', 'ROUTE_MATRIX_ELEMENT_CONDITION_UNSPECIFIED']);
export const LOG_FALLBACK = 'OTHER';

export function safeLogFields(error) {
  const providerCode = error?.error?.status ?? error?.status;
  const dbCode = error?.code;
  let code = null;
  if (LOG_PROVIDER_CODES.has(providerCode)) code = providerCode;
  else if (LOG_DB_CODES.has(dbCode)) code = dbCode;
  else if (providerCode != null || dbCode != null) code = LOG_FALLBACK;
  const status = error?.httpStatus;
  return {
    errorName: LOG_ERROR_NAMES.has(error?.name) ? error.name : 'Error',
    code,
    httpStatus: Number.isInteger(status) && status >= 100 && status <= 599 ? status : null,
  };
}

function safeProviderError(body) {
  const { code } = safeLogFields(body);
  return { code };
}

function statusCounts(locations) {
  return locations.reduce((counts, location) => {
    counts[location.status] = (counts[location.status] || 0) + 1;
    return counts;
  }, {});
}

// Counts by enumerated condition and google.rpc code (0-16) only.
function routeRowSummary(rows) {
  return rows.reduce((summary, row) => {
    const raw = row?.condition;
    const condition = raw == null ? 'CONDITION_UNSPECIFIED' : LOG_ROUTE_CONDITIONS.has(raw) ? raw : LOG_FALLBACK;
    const code = row?.status?.code;
    const status = code == null ? 'none' : Number.isInteger(code) && code >= 0 && code <= 16 ? String(code) : LOG_FALLBACK;
    summary.conditions[condition] = (summary.conditions[condition] || 0) + 1;
    summary.statusCodes[status] = (summary.statusCodes[status] || 0) + 1;
    return summary;
  }, { conditions: dict(), statusCodes: dict() });
}

async function geocode(address, apiKey, fetchImpl, log) {
  try {
    const response = await fetchImpl(`${GEOCODING_URL}?address=${encodeURIComponent(address)}&key=${encodeURIComponent(apiKey)}`, { cache: 'no-store' });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      log.error('Commute geocoding provider error', { httpStatus: response.status, ...safeProviderError(body) });
      return { status: 'unavailable' };
    }
    const body = await response.json();
    if (body.status === 'ZERO_RESULTS') return { status: 'invalid' };
    if (body.status !== 'OK') {
      log.error('Commute geocoding provider error', { httpStatus: response.status, ...safeProviderError(body) });
      return { status: 'unavailable' };
    }
    if (body.results.length !== 1 || body.results[0]?.partial_match) return { status: 'ambiguous' };
    const location = body.results[0]?.geometry?.location;
    if (!validMapPoint(location)) return { status: 'unavailable' };
    return { status: 'resolved', latitude: location.lat, longitude: location.lng };
  } catch (error) {
    // Do not log the thrown request object: it can contain the URL and API key.
    log.error('Commute geocoding request failed', { errorName: safeLogFields(error).errorName });
    return { status: 'unavailable' };
  }
}

// A stored row (home or legacy destination): reuse current coordinates, keep
// a settled invalid/ambiguous answer for the same address, otherwise geocode
// once and save the provenance with the caller's own client (homes stay
// guarded by can_access_home, destinations by owner-only RLS).
async function resolveStored(supabase, table, record, ctx) {
  const fingerprint = await addressFingerprint(record.address);
  if (coordinatesAreCurrent(record, fingerprint)) {
    return { status: 'resolved', latitude: Number(record.latitude), longitude: Number(record.longitude) };
  }
  if (record.coordinate_address_fingerprint === fingerprint && SETTLED_BAD.has(record.coordinate_status)) {
    return { status: record.coordinate_status };
  }
  const result = await geocode(record.address, ctx.geocodingKey, ctx.fetchImpl, ctx.log);
  ctx.counts.geocode += 1;
  const update = {
    latitude: result.status === 'resolved' ? result.latitude : null,
    longitude: result.status === 'resolved' ? result.longitude : null,
    coordinate_address_fingerprint: fingerprint,
    coordinate_status: result.status,
    coordinate_source: result.status === 'resolved' ? 'google_geocoding' : null,
  };
  const { error } = await supabase.from(table).update(update).eq('id', record.id);
  if (error) ctx.log.error('Could not save coordinate provenance', { table, code: safeLogFields(error).code });
  return result;
}

// What is already known about a location without any provider request, or
// null when only a geocode could tell.
async function peekStored(record) {
  const fingerprint = await addressFingerprint(record.address);
  if (coordinatesAreCurrent(record, fingerprint)) return { status: 'resolved', latitude: Number(record.latitude), longitude: Number(record.longitude) };
  if (record.coordinate_address_fingerprint === fingerprint && SETTLED_BAD.has(record.coordinate_status)) return { status: record.coordinate_status };
  return null;
}

async function peekPrivate(destination, ctx) {
  const sent = ctx.points[destination.id];
  const sentPoint = sent && normalizeAddress(sent.address) === normalizeAddress(destination.address)
    ? validMapPoint({ lat: Number(sent.latitude), lng: Number(sent.longitude) }) : null;
  if (sentPoint) return { status: 'resolved', latitude: sentPoint.lat, longitude: sentPoint.lng };
  const cached = ctx.privateCache.get(`${ctx.userId}:${await addressFingerprint(destination.address)}`);
  return cached && (cached.status === 'resolved' || SETTLED_BAD.has(cached.status)) ? cached : null;
}

// Private destinations are never written anywhere. A point the caller already
// received for this exact address (sent back from their session) or one this
// server instance resolved recently is reused; otherwise geocode once.
async function resolvePrivate(destination, ctx) {
  const fingerprint = await addressFingerprint(destination.address);
  const sent = ctx.points[destination.id];
  const sentPoint = sent && normalizeAddress(sent.address) === normalizeAddress(destination.address)
    ? validMapPoint({ lat: Number(sent.latitude), lng: Number(sent.longitude) }) : null;
  if (sentPoint) {
    return { status: 'resolved', latitude: sentPoint.lat, longitude: sentPoint.lng };
  }
  const key = `${ctx.userId}:${fingerprint}`;
  const cached = ctx.privateCache.get(key);
  if (cached && (cached.status === 'resolved' || SETTLED_BAD.has(cached.status))) return cached;
  const result = await geocode(destination.address, ctx.geocodingKey, ctx.fetchImpl, ctx.log);
  ctx.counts.geocode += 1;
  if (result.status !== 'unavailable') {
    ctx.privateCache.set(key, result);
    if (ctx.privateCache.size > 500) ctx.privateCache.delete(ctx.privateCache.keys().next().value);
  }
  return result;
}

// Server-instance memory of private destination geocodes, keyed by account and
// address fingerprint. Lost on restart, never persisted, never shared.
const sharedPrivateCache = new Map();

const rawIdOf = (entry) => (typeof entry === 'string' ? entry : entry?.id);
const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const validEntry = (entry) => typeof entry === 'string'
  ? isCommuteId(entry)
  : isPlainObject(entry) && isCommuteId(entry.id)
    && (entry.address === undefined || (typeof entry.address === 'string' && entry.address.length <= REQUEST_LIMITS.addressLength));

// The request's groups. The current client sends
//   { scope, groups: [{ homes: [{ id, address }], destinations: [{ id, address }] }], points }
// and an older open page may still send { homeIds, destinationIds } (one group).
// Returns { error: 'request_too_large' } past REQUEST_LIMITS (checked first,
// on raw array lengths, so repeated ids and overlapping groups count), or
// { error: 'invalid_request' } for a malformed structure or identifier.
export function parseCommuteRequest(body) {
  if (!isPlainObject(body)) return { error: 'invalid_request' };
  if (body.groups !== undefined && !Array.isArray(body.groups)) return { error: 'invalid_request' };
  const raw = body.groups ?? [{ homes: body.homeIds ?? [], destinations: body.destinationIds ?? [] }];
  // 1. Sizes, before anything is inspected further.
  if (raw.length > REQUEST_LIMITS.groups) return { error: 'request_too_large' };
  if (!raw.every((group) => isPlainObject(group)
    && (group.homes === undefined || Array.isArray(group.homes))
    && (group.destinations === undefined || Array.isArray(group.destinations)))) return { error: 'invalid_request' };
  const lists = raw.map((group) => ({ homes: group.homes ?? [], destinations: group.destinations ?? [] }));
  if (lists.some(({ homes, destinations }) => homes.length > REQUEST_LIMITS.entriesPerGroupArray || destinations.length > REQUEST_LIMITS.entriesPerGroupArray)) return { error: 'request_too_large' };
  const expansion = lists.reduce((sum, { homes, destinations }) => sum + homes.length * destinations.length, 0);
  if (expansion > REQUEST_LIMITS.pairExpansion) return { error: 'request_too_large' };
  const pointsIn = body.points;
  if (pointsIn !== undefined && !isPlainObject(pointsIn)) return { error: 'invalid_request' };
  if (pointsIn && Object.keys(pointsIn).length > REQUEST_LIMITS.points) return { error: 'request_too_large' };
  // 2. Structure and identifiers.
  if (!lists.every(({ homes, destinations }) => homes.every(validEntry) && destinations.every(validEntry))) return { error: 'invalid_request' };
  if (body.scope !== undefined && body.scope !== null && typeof body.scope !== 'string') return { error: 'invalid_request' };
  // 3. Distinct ids across the whole request.
  const distinctHomes = new Set(lists.flatMap(({ homes }) => homes.map(rawIdOf)));
  const distinctDestinations = new Set(lists.flatMap(({ destinations }) => destinations.map(rawIdOf)));
  if (distinctHomes.size > REQUEST_LIMITS.distinctHomes || distinctDestinations.size > REQUEST_LIMITS.distinctDestinations) return { error: 'request_too_large' };

  const addresses = (list) => new Map(list.filter((entry) => typeof entry === 'object' && typeof entry.address === 'string').map((entry) => [entry.id, entry.address]));
  const groups = lists.map(({ homes, destinations }) => ({
    homeIds: [...new Set(homes.map(rawIdOf))],
    destinationIds: [...new Set(destinations.map(rawIdOf))],
    homeAddresses: addresses(homes),
    destinationAddresses: addresses(destinations),
  })).filter((group) => group.homeIds.length && group.destinationIds.length);
  // Points are hints only: kept for valid ids, in a dictionary with no prototype.
  const points = dict();
  if (pointsIn) Object.keys(pointsIn).filter(isCommuteId).forEach((id) => { points[id] = pointsIn[id]; });
  return { scope: typeof body.scope === 'string' ? body.scope : null, groups, points };
}

// The response for a rejected request: constant and small.
export function rejectedResponse(error) {
  return error === 'request_too_large' ? { status: TOO_LARGE.status, body: { ...TOO_LARGE.body } } : { status: INVALID.status, body: { ...INVALID.body } };
}

function setResult(results, homeId, destinationId, value) {
  if (!Object.hasOwn(results, homeId)) results[homeId] = dict();
  results[homeId][destinationId] = value;
}

/**
 * @param deps { supabase, user, search, env, fetchImpl, log, privateCache, includePrivate }
 * @returns { status, body }
 */
export async function computeCommute(body, deps) {
  const { supabase, user, search, env = {}, fetchImpl, log = console, privateCache = sharedPrivateCache, includePrivate = false } = deps;
  const parsed = parseCommuteRequest(body);
  if (parsed.error) {
    log.error('Commute request rejected', { reason: parsed.error === 'request_too_large' ? 'request_too_large' : 'invalid_request' });
    return rejectedResponse(parsed.error);
  }
  const { scope, groups, points } = parsed;
  if (!groups.length) return { status: 200, body: { results: dict() } };
  // A page left open from another account or search: answer nothing at all.
  if (scope !== null && scope !== `${user.id}:${search?.id || ''}`) return { status: 200, body: { results: dict(), stale: true } };

  // Every id is within REQUEST_LIMITS here. Private ids are honoured only
  // while confirmed destinations are released.
  const allHomeIds = [...new Set(groups.flatMap((g) => g.homeIds))];
  const allDestinationIds = [...new Set(groups.flatMap((g) => g.destinationIds))]
    .filter((id) => includePrivate || !isPrivateDestinationId(id));
  const privateIds = allDestinationIds.filter(isPrivateDestinationId);
  const legacyIds = allDestinationIds.filter((id) => !isPrivateDestinationId(id));
  if (!legacyIds.length && !privateIds.length) return { status: 200, body: { results: dict() } };

  const [homesRead, legacyRead, privateRead] = await Promise.all([
    supabase.from('homes').select('id,address,latitude,longitude,coordinate_address_fingerprint,coordinate_status')
      .eq('search_id', search.id).in('id', allHomeIds),
    legacyIds.length
      ? supabase.from('commute_destinations').select('*').eq('search_id', search.id)
        .eq('user_id', user.id).in('id', legacyIds)
      : { data: [], error: null },
    privateIds.length
      ? supabase.from('home_discovery_private_context').select('important_destinations')
        .eq('search_id', search.id).eq('user_id', user.id).maybeSingle()
      : { data: null, error: null },
  ]);
  if (homesRead.error || legacyRead.error || privateRead.error) throw homesRead.error || legacyRead.error || privateRead.error;
  const wanted = new Set(privateIds);
  const privateRows = privateDestinations(privateRead.data?.important_destinations).filter((d) => wanted.has(d.id));
  const homes = new Map((homesRead.data || []).map((home) => [home.id, home]));
  const destinations = new Map([
    ...(legacyRead.data || []).map((row) => [row.id, { ...row, private: false }]),
    ...privateRows.map((row) => [row.id, { ...row, private: true }]),
  ]);
  const results = dict();
  if (!homes.size || !destinations.size) return { status: 200, body: { results } };

  // Late or crossed requests: an address that changed since the page asked is
  // answered 'stale' (the client keeps nothing) and never geocoded or routed.
  const currentAddress = (expected, actual) => expected === undefined || normalizeAddress(expected) === normalizeAddress(actual);
  const homeOk = new Map();
  const destinationOk = new Map();
  groups.forEach((group) => {
    group.homeIds.forEach((id) => {
      const home = homes.get(id);
      if (home) homeOk.set(id, (homeOk.get(id) ?? true) && currentAddress(group.homeAddresses.get(id), home.address));
    });
    group.destinationIds.forEach((id) => {
      const destination = destinations.get(id);
      if (destination) destinationOk.set(id, (destinationOk.get(id) ?? true) && currentAddress(group.destinationAddresses.get(id), destination.address));
    });
  });
  // Eligible pairs: both ends read, both addresses current.
  const eligible = [];
  groups.forEach((group) => group.homeIds.forEach((homeId) => group.destinationIds.forEach((destinationId) => {
    if (!homes.has(homeId) || !destinations.has(destinationId)) return;
    const stale = !homeOk.get(homeId) || !destinationOk.get(destinationId);
    setResult(results, homeId, destinationId, { minutes: null, status: stale ? 'stale' : 'unavailable' });
    if (!stale) eligible.push([homeId, destinationId]);
  })));

  const routesKey = env.GOOGLE_ROUTES_API_KEY;
  const geocodingKey = env.GOOGLE_GEOCODING_API_KEY;
  log.info('Commute request loaded', { homeCount: homes.size, destinationCount: destinations.size, privateCount: privateRows.length, groupCount: groups.length });
  if (!routesKey || !geocodingKey) {
    log.error('Commute provider configuration missing', {
      missingVariables: [!routesKey && 'GOOGLE_ROUTES_API_KEY', !geocodingKey && 'GOOGLE_GEOCODING_API_KEY'].filter(Boolean),
    });
    return { status: 200, body: { results, providerStatus: 'unavailable' } };
  }

  const counts = { geocode: 0, routes: 0, elements: 0 };
  const ctx = { geocodingKey, fetchImpl, log, counts, points, privateCache, userId: user.id };
  const homeLocations = new Map();
  const destinationLocations = new Map();
  // 1. What is known without a provider request, for every location in an
  //    eligible pair. An unestablished home is settled here too.
  const pairHomes = new Set(eligible.map(([homeId]) => homeId));
  const pairDestinations = new Set(eligible.map(([, destinationId]) => destinationId));
  await Promise.all([
    ...[...pairHomes].map(async (id) => {
      const home = homes.get(id);
      const known = await peekStored(home);
      // Package 5's contract: a saved home is established when its address
      // identifies one property; current coordinates are reused either way.
      if (known) homeLocations.set(id, known);
      else if (!isAddressEstablished({ address: home.address, saved: true })) homeLocations.set(id, { status: 'unestablished' });
    }),
    ...[...pairDestinations].map(async (id) => {
      const destination = destinations.get(id);
      const known = destination.private ? await peekPrivate(destination, ctx) : await peekStored(destination);
      if (known) destinationLocations.set(id, known);
    }),
  ]);
  // 2. Geocode a home only for a pair whose place is not already unroutable,
  //    then a place only for a pair whose home resolved.
  const routable = (location) => !location || location.status === 'resolved';
  const homesToGeocode = [...new Set(eligible.filter(([h, d]) => !homeLocations.has(h) && routable(destinationLocations.get(d))).map(([h]) => h))];
  await Promise.all(homesToGeocode.map(async (id) => homeLocations.set(id, await resolveStored(supabase, 'homes', homes.get(id), ctx))));
  const destinationsToGeocode = [...new Set(eligible.filter(([h, d]) => !destinationLocations.has(d) && homeLocations.get(h)?.status === 'resolved').map(([, d]) => d))];
  await Promise.all(destinationsToGeocode.map(async (id) => {
    const destination = destinations.get(id);
    destinationLocations.set(id, destination.private ? await resolvePrivate(destination, ctx) : await resolveStored(supabase, 'commute_destinations', destination, ctx));
  }));
  log.info('Commute coordinates resolved', { homes: statusCounts([...homeLocations.values()]), destinations: statusCounts([...destinationLocations.values()]) });

  const coordinates = { homes: dict(), destinations: dict() };
  const privatePoints = dict();
  homeLocations.forEach((location, id) => {
    if (location.status === 'resolved') coordinates.homes[id] = { latitude: location.latitude, longitude: location.longitude };
  });
  destinationLocations.forEach((location, id) => {
    if (location.status !== 'resolved') return;
    const point = { latitude: location.latitude, longitude: location.longitude };
    if (destinations.get(id).private) privatePoints[id] = point; else coordinates.destinations[id] = point;
  });

  let providerStatus = null;
  for (const group of groups) {
    const origins = group.homeIds.filter((id) => homeLocations.get(id)?.status === 'resolved');
    const targets = group.destinationIds.filter((id) => destinationLocations.get(id)?.status === 'resolved');
    group.homeIds.forEach((homeId) => group.destinationIds.forEach((destinationId) => {
      const current = results[homeId]?.[destinationId];
      if (!current || current.status === 'stale') return;
      const home = homeLocations.get(homeId);
      const destination = destinationLocations.get(destinationId);
      if (home && home.status !== 'resolved') current.status = `home_${home.status}`;
      else if (destination && destination.status !== 'resolved') current.status = `destination_${destination.status}`;
    }));
    // Only pairs this group still needs: skip a matrix that would hold none.
    if (!origins.length || !targets.length) continue;
    counts.routes += 1;
    counts.elements += origins.length * targets.length;
    let rows;
    try {
      const response = await fetchImpl(ROUTES_URL, {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': routesKey, 'X-Goog-FieldMask': 'originIndex,destinationIndex,duration,condition,status' },
        body: JSON.stringify({
          origins: origins.map((id) => ({ waypoint: { location: { latLng: { latitude: homeLocations.get(id).latitude, longitude: homeLocations.get(id).longitude } } } })),
          destinations: targets.map((id) => ({ waypoint: { location: { latLng: { latitude: destinationLocations.get(id).latitude, longitude: destinationLocations.get(id).longitude } } } })),
          travelMode: 'DRIVE', routingPreference: 'TRAFFIC_UNAWARE',
        }),
      });
      if (!response.ok) {
        const errorBody = await response.json().catch(() => null);
        log.error('Google Routes provider error', { httpStatus: response.status, ...safeProviderError(errorBody) });
        providerStatus = 'unavailable';
        continue;
      }
      rows = await response.json();
    } catch (error) {
      log.error('Google Routes request failed', { errorName: safeLogFields(error).errorName });
      providerStatus = 'unavailable';
      continue;
    }
    log.info('Google Routes response received', {
      rowCount: Array.isArray(rows) ? rows.length : 0,
      ...(Array.isArray(rows) ? routeRowSummary(rows) : { responseShape: 'non_array' }),
    });
    (Array.isArray(rows) ? rows : []).forEach((row) => {
      const homeId = origins[row?.originIndex];
      const destinationId = targets[row?.destinationIndex];
      if (!homeId || !destinationId) return;
      const seconds = durationSeconds(row.duration);
      setResult(results, homeId, destinationId, row.condition === 'ROUTE_EXISTS' && seconds !== null
        ? { status: 'ok', minutes: Math.round(seconds / 60) }
        : { status: row.condition === 'ROUTE_NOT_FOUND' ? 'no_route' : 'unavailable', minutes: null });
    });
  }
  log.info('Commute request completed', counts);
  // Durations are returned only; no route result is stored anywhere.
  return { status: 200, body: { results, coordinates, privatePoints, ...(providerStatus ? { providerStatus } : {}) } };
}
