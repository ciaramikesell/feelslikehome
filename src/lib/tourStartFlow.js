// The Touring Experience — start / cancel tour orchestration (D1; spec §10.1).
//
// One user action = one operation { opId, expectedRevision, active }. While a
// response is uncertain (a transport failure: we cannot know whether the
// database committed), the SAME operation is kept and "Try again" resends it
// unchanged — never a new write built from stale state. A definite answer
// always replaces local state with the authoritative row:
//   applied / already_applied  the action took effect (or already had)
//   conflict                   something else changed it first: show the
//                              current state; the buyer can choose again
// Nothing is reported as saved before a definite answer.
import { expectedRevisionOf, isUncertainFailure, startHomeTour, TOUR_RESULTS } from './supabase/tourReflections.js';

const defaultOpId = () => globalThis.crypto.randomUUID();

export function createTourOperation(record, active, createOpId = defaultOpId) {
  return { opId: createOpId(), expectedRevision: expectedRevisionOf(record), active: Boolean(active) };
}

// Reuse the pending operation only for a retry of the same intent.
export function operationFor(record, active, pending, createOpId = defaultOpId) {
  return pending && pending.active === Boolean(active) ? pending : createTourOperation(record, active, createOpId);
}

// Returns { outcome, record, pending, message }:
//   outcome 'started' | 'cancelled' | 'conflict' | 'uncertain' | 'forbidden' | 'archived'
export async function runTourOperation(client, homeId, operation, { start = startHomeTour } = {}) {
  try {
    const { result, record } = await start(client, { homeId, ...operation });
    if (result === TOUR_RESULTS.APPLIED || result === TOUR_RESULTS.ALREADY_APPLIED) {
      return { outcome: record?.tourStartedAt ? 'started' : 'cancelled', record, pending: null, message: null };
    }
    return {
      outcome: 'conflict', record, pending: null,
      message: 'This changed on another device or tab. Here’s where things stand now.',
    };
  } catch (error) {
    if (error?.code === 'forbidden') return { outcome: 'forbidden', record: null, pending: null, message: 'This home is no longer available to you.' };
    if (error?.code === 'archived') return { outcome: 'archived', record: null, pending: null, message: 'This home is in your Archived list. Restore it to plan a visit.' };
    if (error?.code === 'conflict') return { outcome: 'conflict', record: null, pending: null, message: 'This changed on another device or tab. Reload to see where things stand.' };
    return {
      outcome: 'uncertain', record: null, pending: isUncertainFailure(error) || error?.code === 'uncertain' ? operation : null,
      message: 'We couldn’t confirm that. Check your connection and try again.',
    };
  }
}
