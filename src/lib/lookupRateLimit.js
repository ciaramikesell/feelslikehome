// A per-user limit on property lookups for the import route (Add Home V3,
// phase 4). BEST EFFORT: it lives in the memory of one serverless instance, so
// it slows a runaway loop or rapid clicking that reaches a warm instance. It
// is NOT an account-wide limit: parallel instances count separately and a cold
// start resets the count, so it guarantees no ceiling on one account's usage
// (that needs shared storage, a founder decision:
// docs/add-home-v3-lookup-efficiency.md). Keyed by the
// signed-in user's id only; nothing is logged or returned about the user.

export const USER_LOOKUP_LIMIT = 20;
// Package 5d (spec §5.2): the limit counts RentCast REQUESTS, not lookups. A
// lookup was always 2 requests, so 20 lookups = 40 requests: the same ceiling
// as before, and a lookup that needs only one endpoint now costs one.
export const REQUESTS_PER_LOOKUP = 2;
export const USER_REQUEST_LIMIT = USER_LOOKUP_LIMIT * REQUESTS_PER_LOOKUP;
export const USER_LOOKUP_WINDOW_MS = 10 * 60 * 1000;

/**
 * `limit` counts units (requests). `take(userId, now, { units })` records
 * `units` at once, or refuses them all: a request is never half allowed.
 */
export function createLookupLimiter({ limit = USER_REQUEST_LIMIT, windowMs = USER_LOOKUP_WINDOW_MS, maxUsers = 5000 } = {}) {
  const hits = new Map();
  return {
    /** Records `units` requests for `userId` at `now` if they all fit. */
    take(userId, now = Date.now(), { units = 1 } = {}) {
      if (!userId) return { allowed: false, retryAfterMs: windowMs };
      const count = Number.isInteger(units) && units > 0 ? units : 1;
      const recent = (hits.get(userId) || []).filter((time) => now - time < windowMs);
      if (recent.length + count > limit) {
        hits.set(userId, recent);
        return { allowed: false, retryAfterMs: recent.length ? Math.max(1000, windowMs - (now - recent[0])) : windowMs };
      }
      for (let i = 0; i < count; i += 1) recent.push(now);
      hits.delete(userId);
      hits.set(userId, recent);
      // Bounded memory: drop the least recently active users first.
      while (hits.size > maxUsers) hits.delete(hits.keys().next().value);
      return { allowed: true, retryAfterMs: 0 };
    },
  };
}
