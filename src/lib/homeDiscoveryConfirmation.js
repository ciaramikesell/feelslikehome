// Home Discovery V9 — what "Reveal my Home Profile" does, step by step.
// docs/home-discovery-v9/work-package-b.md §3.
//
// Shared by the screen (HomeDiscovery.jsx) and its tests, so the browser's
// recovery rules are the ones tested. `services` is discoveryServices (or the
// preview's in-memory equivalent); `attempt` is a mutable { revision, id }
// that lives as long as the page, so a retry reuses the same confirmationId.
//
// A confirmation whose response is lost may still have succeeded: the draft
// is then closed, so reviewing it again fails. Before anything else, a retry
// therefore asks (read only) whether its earlier confirmationId took effect,
// and if it did, the buyer is told so. Nothing is written twice and nobody is
// told "nothing changed" unless the draft is known to be still open.

// The error codes of src/lib/supabase/homeDiscoveryDrafts.js (DRAFT_CONFLICT,
// CONFLICTS_UNRESOLVED), repeated so this module stays free of the Supabase
// client; test/home-discovery-v9-journey.test.js checks they match.
export const DRAFT_CONFLICT = 'home_discovery_draft_conflict';
export const CONFLICTS_UNRESOLVED = 'home_discovery_conflicts_unresolved';
export const NEWER_DRAFT = 'home_discovery_draft_newer_version';

export const CONFIRMATION_OUTCOMES = Object.freeze({
  CONFIRMED: 'confirmed', // done (recovered: true when found after a lost response)
  BLOCKED: 'blocked', // the draft could not be saved first; nothing confirmed
  CONFLICTS: 'conflicts', // competing edits to resolve; nothing confirmed
  RELOADED: 'reloaded', // the draft changed elsewhere; nothing confirmed
  NEWER_VERSION: 'newer_version', // a later app version holds the draft; nothing confirmed
  FAILED: 'failed', // known not confirmed: the draft is still open
  UNKNOWN: 'unknown', // no answer, and the outcome could not be checked
});

const newConfirmationId = () => (typeof crypto !== 'undefined' && crypto.randomUUID
  ? crypto.randomUUID()
  : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`);

// Read-only check of an earlier attempt. null when it could not be checked.
async function earlierAttempt(services, attempt) {
  if (!attempt.id) return 'none';
  try { return await services.confirmationStatus(attempt.id); } catch { return null; }
}

export async function runDiscoveryConfirmation({ services, flush, attempt, makeId = newConfirmationId }) {
  const O = CONFIRMATION_OUTCOMES;
  // 1. An earlier attempt that never answered: did it go through?
  if (attempt.id) {
    const status = await earlierAttempt(services, attempt);
    if (status === 'confirmed') return { outcome: O.CONFIRMED, recovered: true };
    if (status === null) return { outcome: O.UNKNOWN };
  }
  // 2. Save first; nothing is confirmed that the buyer has not saved.
  if (!(await flush())) return { outcome: O.BLOCKED };
  // 3. Review the saved revision (writes nothing).
  let reviewed;
  try {
    reviewed = await services.review();
  } catch (error) {
    if (error?.code === DRAFT_CONFLICT) return { outcome: O.RELOADED };
    if (error?.code === NEWER_DRAFT) return { outcome: O.NEWER_VERSION };
    return { outcome: O.FAILED };
  }
  if (reviewed.conflicts.length) return { outcome: O.CONFLICTS, conflicts: reviewed.conflicts, confirmed: reviewed.confirmed };
  // 4. One confirmationId per reviewed revision.
  if (attempt.revision !== reviewed.reviewedRevision || !attempt.id) {
    attempt.revision = reviewed.reviewedRevision;
    attempt.id = makeId();
  }
  try {
    await services.confirm({ reviewedRevision: reviewed.reviewedRevision, confirmationId: attempt.id });
    return { outcome: O.CONFIRMED, recovered: false, confirmed: reviewed.confirmed };
  } catch (error) {
    if (error?.code === CONFLICTS_UNRESOLVED && error.conflicts?.length) return { outcome: O.CONFLICTS, conflicts: error.conflicts };
    if (error?.code === DRAFT_CONFLICT) return { outcome: O.RELOADED };
    if (error?.code === NEWER_DRAFT) return { outcome: O.NEWER_VERSION };
    // 5. No answer, or an error: the write may still have happened. Ask once.
    const status = await earlierAttempt(services, attempt);
    if (status === 'confirmed') return { outcome: O.CONFIRMED, recovered: true };
    if (status === 'in_progress') return { outcome: O.FAILED };
    return { outcome: O.UNKNOWN };
  }
}
