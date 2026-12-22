// Package 5d (spec §5.3, D10, founder decision F-1): the RentCast budget guard.
//
// THE GUARD IS UNENFORCED. There is no durable, shared count of RentCast
// requests (the per-user limiter lives in one serverless instance's memory,
// and RentCast returns no usage headers), so `used` is always null here and
// the decision is always 'ok'. Nothing in the app may present this as a limit:
// the founder's RentCast dashboard remains the meter. Enforcing it needs a
// durable counter (a migration) or an external service (a subscription), both
// outside Package 5 and to be approved separately.
//
// What is real: the decision logic and its hook point. The import route asks
// budgetDecision before any request; a 'stop' makes zero requests and answers
// { reason: 'budget' }, and Add Home continues by address (the manual path).

export const BUDGET_ALERT_SHARE = 0.8;
export const BUDGET_STOP_SHARE = 1;

/** 'ok' | 'alert' (≥ 80% of the allowance used) | 'stop' (≥ 100%). Inert without both numbers. */
export function budgetDecision({ used = null, allowance = null } = {}) {
  const u = Number(used);
  const a = Number(allowance);
  if (used === null || used === undefined || allowance === null || allowance === undefined) return 'ok';
  if (!Number.isFinite(u) || !Number.isFinite(a) || a <= 0 || u < 0) return 'ok';
  if (u >= a * BUDGET_STOP_SHARE) return 'stop';
  if (u >= a * BUDGET_ALERT_SHARE) return 'alert';
  return 'ok';
}

/**
 * This period's RentCast usage. UNENFORCED: there is no durable counter, so
 * it is always { used: null, allowance: null } and budgetDecision answers 'ok'.
 */
export function currentRentCastUsage() {
  return { used: null, allowance: null, enforced: false };
}
