// The browser's session cache and batcher for drive times (no React here, so
// request counts can be tested against fixtures). useCommuteObserver.js holds
// the one instance every card, Home Detail and Compare share.
//
// Session-scoped only, by design: route durations are never persisted. A
// result is cached per (scope, home, home address, place, place address):
//   - a limit-only edit keeps the key, so it reuses the result;
//   - an address edit makes a new key, so a late answer for the old address
//     can never be read for the new one;
//   - scope is `${userId}:${searchId}`, so another account's or search's
//     answer is never read either. The server also answers a request whose
//     scope or addresses no longer match with 'stale', which is never kept.
// Failures are cached as unavailable for the session (no retry storm).

import { isAddressEstablished } from './propertyEvidence.js';
import { COMMUTE_REQUEST_LIMITS } from './commute.js';
import { isPrivateDestinationId } from './personalDestinations.js';

// The server's own limits (commute.js), so no requested pair is ever cut off.
const { homes: MAX_HOMES, destinations: MAX_DESTINATIONS, groups: MAX_GROUPS } = COMMUTE_REQUEST_LIMITS;
const MAX_DEFERRALS = 3;

// Whether a saved home may be routed at all (Package 5's established-address
// contract). Coordinates already resolved count too; the server checks they
// still belong to this exact address. Anything else stays Unknown, unrequested.
export function homeIsRoutable(home) {
  if (!home?.id) return false;
  if (home.coordinateStatus === 'resolved') return true;
  return isAddressEstablished({ address: home.address, saved: true });
}

export function commuteCacheKey(home, destination) {
  return `${destination.scope || ''}|${home.id}:${home.address || ''}:${destination.id}:${destination.address || ''}`;
}

export function createCommuteScheduler({ fetchImpl = (...args) => fetch(...args), delayMs = 250, setTimer = setTimeout, clearTimer = clearTimeout, onError = () => {} } = {}) {
  const resultCache = new Map(); // cacheKey -> { minutes, status, homeCoordinates, destinationCoordinates }
  const inFlight = new Set();
  const privatePoints = new Map(); // private id -> { address, latitude, longitude }
  const listeners = new Set();
  const deferrals = new Map(); // cacheKey -> times the server deferred it
  let pending = new Map(); // cacheKey -> { home, destination }
  let timer = null;

  const notify = () => listeners.forEach((fn) => fn());

  function read(home, destination) {
    if (!homeIsRoutable(home)) return { minutes: null, status: 'home_unestablished' };
    const key = commuteCacheKey(home, destination);
    if (resultCache.has(key)) return resultCache.get(key);
    if (inFlight.has(key)) return { minutes: null, status: 'loading' };
    return { minutes: null, status: 'idle' };
  }

  // Pairs of one scope, grouped by the exact place set each home still needs,
  // so a matrix never holds an element nobody asked for.
  // Answers come back keyed by id, so one request never holds two addresses
  // for the same home or place: the newest one wins and the older pair is
  // dropped (it is no longer what the page shows; nothing is cached for it).
  function requestBodies(pairs) {
    const byScope = new Map();
    const drop = (key) => inFlight.delete(key);
    pairs.forEach(([key, pair]) => {
      const scope = pair.destination.scope || '';
      if (!byScope.has(scope)) byScope.set(scope, new Map());
      const homes = byScope.get(scope);
      const existing = homes.get(pair.home.id);
      if (existing && existing.home.address !== pair.home.address) {
        [...existing.keys.keys()].forEach(drop);
        homes.delete(pair.home.id);
      }
      if (!homes.has(pair.home.id)) homes.set(pair.home.id, { home: pair.home, destinations: new Map(), keys: new Map() });
      const entry = homes.get(pair.home.id);
      const previous = entry.destinations.get(pair.destination.id);
      if (previous && previous.address !== pair.destination.address) {
        const stale = commuteCacheKey(entry.home, previous);
        drop(stale);
        entry.keys.delete(stale);
      }
      entry.destinations.set(pair.destination.id, pair.destination);
      entry.keys.set(key, true);
    });
    const bodies = [];
    byScope.forEach((homes, scope) => {
      const bySet = new Map();
      homes.forEach((entry) => {
        const signature = [...entry.destinations.keys()].sort().join('|');
        if (!bySet.has(signature)) bySet.set(signature, { destinations: [...entry.destinations.values()], homes: [], keys: [] });
        const group = bySet.get(signature);
        group.homes.push(entry.home);
        group.keys.push(...entry.keys.keys());
      });
      // Split groups at the server's limits, then pack them into requests.
      const groups = [];
      bySet.forEach((group) => {
        for (let h = 0; h < group.homes.length; h += MAX_HOMES) {
          for (let d = 0; d < group.destinations.length; d += MAX_DESTINATIONS) {
            const homesPart = group.homes.slice(h, h + MAX_HOMES);
            const destinationsPart = group.destinations.slice(d, d + MAX_DESTINATIONS);
            groups.push({ homes: homesPart, destinations: destinationsPart });
          }
        }
      });
      // Pack groups into requests whose distinct homes, places and groups all
      // stay within the server's limits.
      const chunks = [];
      groups.forEach((group) => {
        const last = chunks.at(-1);
        const fits = last && last.groups.length < MAX_GROUPS
          && new Set([...last.homeIds, ...group.homes.map((h) => h.id)]).size <= MAX_HOMES
          && new Set([...last.destinationIds, ...group.destinations.map((d) => d.id)]).size <= MAX_DESTINATIONS;
        const target = fits ? last : { groups: [], homeIds: new Set(), destinationIds: new Set() };
        if (!fits) chunks.push(target);
        target.groups.push(group);
        group.homes.forEach((h) => target.homeIds.add(h.id));
        group.destinations.forEach((d) => target.destinationIds.add(d.id));
      });
      for (const { groups: chunk } of chunks) {
        const privateIds = new Set(chunk.flatMap((g) => g.destinations.map((d) => d.id)).filter(isPrivateDestinationId));
        const points = Object.fromEntries([...privateIds].filter((id) => privatePoints.has(id)).map((id) => [id, privatePoints.get(id)]));
        bodies.push({
          scope: scope || undefined,
          chunk,
          body: {
            ...(scope ? { scope } : {}),
            groups: chunk.map((g) => ({
              homes: g.homes.map((home) => ({ id: home.id, address: home.address || '' })),
              destinations: g.destinations.map((d) => ({ id: d.id, address: d.address || '' })),
            })),
            ...(Object.keys(points).length ? { points } : {}),
          },
        });
      }
    });
    return bodies;
  }

  async function send({ chunk, body }) {
    const pairs = chunk.flatMap((g) => g.homes.flatMap((home) => g.destinations.map((destination) => ({ home, destination, key: commuteCacheKey(home, destination) }))));
    const retry = [];
    try {
      const res = await fetchImpl('/api/commute', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = res.ok ? await res.json() : { results: {} };
      const results = data.results || {};
      const coordinates = data.coordinates || {};
      Object.entries(data.privatePoints || {}).forEach(([id, point]) => {
        const destination = pairs.find((pair) => pair.destination.id === id)?.destination;
        if (destination) privatePoints.set(id, { address: destination.address, latitude: point.latitude, longitude: point.longitude });
      });
      pairs.forEach(({ home, destination, key }) => {
        if (!inFlight.has(key)) return;
        inFlight.delete(key);
        const result = data.stale ? { status: 'stale' } : results[home.id]?.[destination.id];
        if (result?.status !== 'deferred') deferrals.delete(key);
        if (result?.status === 'stale') return; // never kept: the next view asks again for what is current
        // Past the server's per-request limits: asked again in the next batch,
        // never cached as unavailable (a bounded number of times).
        if (result?.status === 'deferred') {
          const tries = (deferrals.get(key) || 0) + 1;
          deferrals.set(key, tries);
          if (tries <= MAX_DEFERRALS) { retry.push({ home, destination }); return; }
          resultCache.set(key, { minutes: null, status: 'unavailable' });
          return;
        }
        const destinationCoordinates = coordinates.destinations?.[destination.id] || data.privatePoints?.[destination.id] || null;
        resultCache.set(key, result
          ? { minutes: result.status === 'ok' ? result.minutes : null, status: result.status || 'unavailable', homeCoordinates: coordinates.homes?.[home.id] || null, destinationCoordinates }
          : { minutes: null, status: 'unavailable' });
      });
      retry.forEach(({ home, destination }) => schedule(home, [destination]));
    } catch (error) {
      onError(error);
      pairs.forEach(({ key }) => {
        if (!inFlight.has(key)) return;
        inFlight.delete(key);
        resultCache.set(key, { minutes: null, status: 'unavailable' });
      });
    }
  }

  async function flush() {
    const pairs = [...pending.entries()];
    pending = new Map();
    timer = null;
    if (!pairs.length) return;
    await Promise.all(requestBodies(pairs).map(send));
    notify();
  }

  function schedule(home, destinations) {
    if (!destinations?.length || !homeIsRoutable(home)) return false;
    let added = false;
    destinations.forEach((destination) => {
      if (!destination?.id) return;
      const key = commuteCacheKey(home, destination);
      if (resultCache.has(key) || inFlight.has(key)) return;
      inFlight.add(key);
      pending.set(key, { home, destination });
      added = true;
    });
    if (!added) return false;
    // A short window collapses cards that enter the viewport together.
    if (timer) clearTimer(timer);
    timer = setTimer(flush, delayMs);
    return true;
  }

  return {
    read,
    schedule,
    flush,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    // Tests only.
    _state: () => ({ cached: resultCache.size, inFlight: inFlight.size, pending: pending.size, privatePoints: privatePoints.size }),
  };
}
