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
//   - a request holds at most MAX_IDS distinct homes and MAX_IDS distinct
//     places (the client packs requests to the same limits). Any pair beyond
//     them is answered 'deferred', never dropped, so the client asks again.
// Logs carry counts and whitelisted codes only: never a provider or database
// message, address, label, coordinate, limit or key (safeLogFields).

import { COMMUTE_REQUEST_LIMITS, addressFingerprint, coordinatesAreCurrent, normalizeAddress, validMapPoint } from './commute.js';
import { isAddressEstablished } from './propertyEvidence.js';
import { isPrivateDestinationId, privateDestinations } from './personalDestinations.js';

export const ROUTES_URL = 'https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix';
export const GEOCODING_URL = 'https://maps.googleapis.com/maps/api/geocode/json';
export const MAX_IDS = COMMUTE_REQUEST_LIMITS.homes;
export const MAX_GROUPS = COMMUTE_REQUEST_LIMITS.groups;
// A sanity bound on what is read from one request at all (our client sends at
// most MAX_IDS of each); pairs past MAX_IDS are deferred, not dropped.
const MAX_PARSED = 200;
const SETTLED_BAD = new Set(['invalid', 'ambiguous']);

function durationSeconds(value) {
  const match = typeof value === 'string' && value.match(/^(\d+(?:\.\d+)?)s$/);
  return match ? Number(match[1]) : null;
}

// Only enumerated codes ever reach a log line. Provider and database messages
// can echo the request (an address, a coordinate, a key), so they are dropped.
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const SAFE_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const SAFE_DB_CODE = /^[0-9A-Z]{5}$|^PGRST[0-9]{3}$/;
export function safeLogFields(error) {
  const providerCode = error?.error?.status ?? error?.status;
  const dbCode = error?.code;
  return {
    errorName: typeof error?.name === 'string' && SAFE_NAME.test(error.name) ? error.name : 'Error',
    code: typeof providerCode === 'string' && SAFE_CODE.test(providerCode) ? providerCode
      : typeof dbCode === 'string' && SAFE_DB_CODE.test(dbCode) ? dbCode : null,
    httpStatus: Number.isInteger(error?.httpStatus) ? error.httpStatus : null,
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

function routeRowSummary(rows) {
  return rows.reduce((summary, row) => {
    const condition = row?.condition || 'CONDITION_UNSPECIFIED';
    const status = row?.status?.code == null ? 'none' : String(row.status.code);
    summary.conditions[condition] = (summary.conditions[condition] || 0) + 1;
    summary.statusCodes[status] = (summary.statusCodes[status] || 0) + 1;
    return summary;
  }, { conditions: {}, statusCodes: {} });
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

const idsOf = (list) => [...new Set((Array.isArray(list) ? list : []).map((entry) => (typeof entry === 'string' ? entry : entry?.id)).filter((id) => typeof id === 'string'))];
const addressesOf = (list) => new Map((Array.isArray(list) ? list : []).filter((entry) => entry && typeof entry === 'object' && typeof entry.id === 'string' && typeof entry.address === 'string').map((entry) => [entry.id, entry.address]));

// The request's groups. The current client sends
//   { scope, groups: [{ homes: [{ id, address }], destinations: [{ id, address }] }], points }
// and an older open page may still send { homeIds, destinationIds } (one group).
export function parseCommuteRequest(body) {
  const raw = Array.isArray(body?.groups) ? body.groups.slice(0, MAX_GROUPS)
    : [{ homes: body?.homeIds, destinations: body?.destinationIds }];
  const groups = raw.map((group) => ({
    homeIds: idsOf(group?.homes).slice(0, MAX_PARSED),
    destinationIds: idsOf(group?.destinations).slice(0, MAX_PARSED),
    homeAddresses: addressesOf(group?.homes),
    destinationAddresses: addressesOf(group?.destinations),
  })).filter((group) => group.homeIds.length && group.destinationIds.length);
  const points = body?.points && typeof body.points === 'object' && !Array.isArray(body.points) ? body.points : {};
  return { scope: typeof body?.scope === 'string' ? body.scope : null, groups, points };
}

function setResult(results, homeId, destinationId, value) {
  if (!results[homeId]) results[homeId] = {};
  results[homeId][destinationId] = value;
}

/**
 * @param deps { supabase, user, search, env, fetchImpl, log, privateCache, includePrivate }
 * @returns { status, body }
 */
export async function computeCommute(body, deps) {
  const { supabase, user, search, env = {}, fetchImpl, log = console, privateCache = sharedPrivateCache, includePrivate = false } = deps;
  const { scope, groups, points } = parseCommuteRequest(body);
  if (!groups.length) return { status: 200, body: { results: {} } };
  // A page left open from another account or search: answer nothing at all.
  if (scope !== null && scope !== `${user.id}:${search?.id || ''}`) return { status: 200, body: { results: {}, stale: true } };

  // Within the request limits, in the order asked. Private ids are honoured
  // only while confirmed destinations are released.
  const allHomeIds = [...new Set(groups.flatMap((g) => g.homeIds))];
  const acceptedHomes = new Set(allHomeIds.slice(0, MAX_IDS));
  const allDestinationIds = [...new Set(groups.flatMap((g) => g.destinationIds))]
    .filter((id) => includePrivate || !isPrivateDestinationId(id));
  const acceptedDestinations = new Set(allDestinationIds.slice(0, COMMUTE_REQUEST_LIMITS.destinations));
  const privateIds = [...acceptedDestinations].filter(isPrivateDestinationId);
  const legacyIds = [...acceptedDestinations].filter((id) => !isPrivateDestinationId(id));
  const deferredResults = () => {
    const deferred = {};
    groups.forEach((group) => group.homeIds.forEach((homeId) => group.destinationIds.forEach((destinationId) => {
      if (!allDestinationIds.includes(destinationId)) return;
      if (!acceptedHomes.has(homeId) || !acceptedDestinations.has(destinationId)) setResult(deferred, homeId, destinationId, { minutes: null, status: 'deferred' });
    })));
    return deferred;
  };
  if (!legacyIds.length && !privateIds.length) return { status: 200, body: { results: deferredResults() } };

  const [homesRead, legacyRead, privateRead] = await Promise.all([
    supabase.from('homes').select('id,address,latitude,longitude,coordinate_address_fingerprint,coordinate_status')
      .eq('search_id', search.id).in('id', [...acceptedHomes]),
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
  const results = deferredResults();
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

  const coordinates = { homes: {}, destinations: {} };
  const privatePoints = {};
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
