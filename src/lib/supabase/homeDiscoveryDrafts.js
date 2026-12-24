// Home Discovery V9.0 — persistence for private Discovery drafts.
//
// Reached only through /discovery, which reads FLH_HOME_DISCOVERY_V9 on the
// server (a 404 while it is off) and only then renders the client that calls
// these functions (src/components/discovery/discoveryServices.js).
//
// Storage: public.home_discovery_drafts (supabase/migrations/
// 2026-12-09-home-discovery-drafts.sql), one row per (search, participant),
// readable only by that participant while they are an owner or co-buyer on the
// search. Realtors and co-buyers can never read another participant's draft.
// Writes go only through two RPCs:
//   save_home_discovery_draft     compare-and-swap on the draft revision
//   confirm_home_discovery_draft  one transaction: writes the participant's own
//                                 confirmed document (and private context) and
//                                 closes the draft
// Important destinations (names, addresses) are confirmed into
// public.home_discovery_private_context, readable only by their participant —
// never into the confirmed document, which co-buyers and Realtors can read.
// Match keeps reading search_member_priorities only, so an unconfirmed draft
// never affects it.
//
// Which search a participant's Discovery belongs to is resolved by the caller
// with resolveOnboardingSearch (collaboration.js), exactly as for onboarding.

import {
  createHomeDiscoveryDraft, isNewerHomeDiscoveryDraft, isProfileEditDraft, normalizeHomeDiscoveryDraft, planHomeDiscoveryConfirmation, rebaseHomeDiscoveryDraft,
  resolveConfirmationConflict,
} from '@/lib/homeDiscoveryDraft';

export const HOME_DISCOVERY_DRAFT_COLUMNS = 'search_id,user_id,spec_version,status,revision,draft,confirmed_revision,confirmation_id,confirmed_at,created_at,updated_at';

export const DRAFT_CONFLICT = 'home_discovery_draft_conflict';
export const PRIORITIES_CHANGED = 'home_discovery_priorities_changed';
// Something the buyer changed in Discovery was also changed elsewhere; the
// buyer must resolve each conflict (resolveHomeDiscoveryConflict) first.
export const CONFLICTS_UNRESOLVED = 'home_discovery_conflicts_unresolved';

// DRAFT_CONFLICT: the draft changed after it was read or reviewed (another
// device or tab saved first). CONFLICTS_UNRESOLVED: `conflicts` lists the
// competing edits, in the shape planHomeDiscoveryConfirmation returns.
export class HomeDiscoveryConflictError extends Error {
  constructor(reason, message, conflicts = []) {
    super(message || reason);
    this.name = 'HomeDiscoveryConflictError';
    this.code = reason;
    this.conflicts = conflicts;
  }
}

// The stored draft was saved by a later app version: this one must not change,
// confirm or replace it while it is in progress. Never retried; the buyer
// refreshes to get the latest version.
export const NEWER_DRAFT = 'home_discovery_draft_newer_version';
export class HomeDiscoveryNewerDraftError extends Error {
  constructor() {
    super('This Home Discovery was saved by a newer version of the app');
    this.name = 'HomeDiscoveryNewerDraftError';
    this.code = NEWER_DRAFT;
  }
}
const isNewerDraftRefusal = (error) => error?.code === 'PT409' && String(error.message || '').includes(NEWER_DRAFT);
const refuseNewer = (row) => { if (row?.status === 'in_progress' && row.newerVersion) throw new HomeDiscoveryNewerDraftError(); };

// The two RPCs' own conflicts, and nothing else: SQLSTATE PT409 (HTTP 409)
// since 2026-12-13-home-discovery-drafts-conflict-errcode.sql, 40001 before
// it (PostgREST retried that without limit), so the app works on either
// side of the migration. Any other error, including any other 409 or 40001,
// is not a Discovery conflict and is rethrown unchanged.
const CONFLICT_SQLSTATES = new Set(['PT409', '40001']);
export const conflictReason = (error) => (CONFLICT_SQLSTATES.has(error?.code)
  ? [DRAFT_CONFLICT, PRIORITIES_CHANGED].find((reason) => String(error.message || '').includes(reason)) || null
  : null);

// `newerVersion`: saved by a later app version. Its draft is null, never a
// partial copy that could be saved back.
function rowToDraft(row) {
  if (!row) return null;
  const newerVersion = isNewerHomeDiscoveryDraft(row.draft);
  return {
    searchId: row.search_id,
    status: row.status,
    revision: row.revision,
    draft: newerVersion ? null : normalizeHomeDiscoveryDraft(row.draft),
    ...(newerVersion ? { newerVersion } : {}),
    confirmedRevision: row.confirmed_revision ?? null,
    confirmationId: row.confirmation_id ?? null,
    confirmedAt: row.confirmed_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

const firstRow = (data) => (Array.isArray(data) ? data[0] : data) || null;

// The participant's own draft for this search, or null. RLS returns nothing
// for anyone else's draft.
export async function loadHomeDiscoveryDraft(supabase, searchId, userId) {
  const { data, error } = await supabase.from('home_discovery_drafts').select(HOME_DISCOVERY_DRAFT_COLUMNS)
    .eq('search_id', searchId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return rowToDraft(data);
}

// The participant's confirmed document exactly as stored (null when they have
// none yet), so confirmation can prove nothing changed underneath it.
export async function loadConfirmedPriorities(supabase, searchId, userId) {
  const { data, error } = await supabase.from('search_member_priorities').select('priorities')
    .eq('search_id', searchId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data ? data.priorities : null;
}

// The participant's own private context ({ importantDestinations }), or an
// empty one. RLS returns nothing for anyone else's.
export async function loadPrivateDiscoveryContext(supabase, searchId, userId) {
  const { data, error } = await supabase.from('home_discovery_private_context').select('important_destinations')
    .eq('search_id', searchId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return { importantDestinations: data?.important_destinations || [] };
}

// Saves a draft if it is still at expectedRevision (0: there is no draft yet).
export async function saveHomeDiscoveryDraft(supabase, searchId, draft, expectedRevision) {
  if (isNewerHomeDiscoveryDraft(draft)) throw new HomeDiscoveryNewerDraftError();
  const { data, error } = await supabase.rpc('save_home_discovery_draft', {
    p_search_id: searchId,
    p_expected_revision: expectedRevision,
    p_draft: normalizeHomeDiscoveryDraft(draft),
  });
  if (error) {
    if (isNewerDraftRefusal(error)) throw new HomeDiscoveryNewerDraftError();
    const reason = conflictReason(error);
    if (reason) throw new HomeDiscoveryConflictError(reason);
    throw error;
  }
  const row = firstRow(data);
  return { revision: row.revision, status: row.status, updatedAt: row.updated_at };
}

// Starts or resumes this participant's Discovery for the search. A new buyer,
// an existing buyer and an invited co-buyer all start from their OWN confirmed
// document (empty for a new participant); a returning buyer resumes their
// in-progress draft, brought up to date with anything confirmed elsewhere in
// the meantime. A confirmed draft starts a new round.
export async function openHomeDiscoveryDraft(supabase, searchId, userId, { attempts = 3 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    const [existing, confirmed] = await Promise.all([
      loadHomeDiscoveryDraft(supabase, searchId, userId),
      loadConfirmedPriorities(supabase, searchId, userId),
    ]);
    refuseNewer(existing);
    try {
      // A Home Profile edit's draft is not a Discovery: start a new round.
      if (existing?.status === 'in_progress' && !isProfileEditDraft(existing.draft)) {
        const rebased = rebaseHomeDiscoveryDraft(existing.draft, confirmed);
        if (JSON.stringify(rebased) === JSON.stringify(existing.draft)) return { ...existing, confirmed };
        const saved = await saveHomeDiscoveryDraft(supabase, searchId, rebased, existing.revision);
        return { ...existing, draft: rebased, revision: saved.revision, updatedAt: saved.updatedAt, confirmed };
      }
      const draft = createHomeDiscoveryDraft(confirmed);
      const saved = await saveHomeDiscoveryDraft(supabase, searchId, draft, existing?.revision || 0);
      return { searchId, status: saved.status, revision: saved.revision, draft, confirmedRevision: null, confirmationId: null, confirmedAt: null, updatedAt: saved.updatedAt, confirmed };
    } catch (error) {
      if (!(error instanceof HomeDiscoveryConflictError) || attempt >= attempts) throw error;
    }
  }
}

// Applies one pure draft operation (src/lib/homeDiscoveryDraft.js) and saves
// it. If another device saved first, the operation is re-applied to the
// latest draft rather than overwriting it. Operations are deterministic and
// idempotent, so re-applying one is safe.
export async function updateHomeDiscoveryDraft(supabase, searchId, userId, operation, { attempts = 3 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    const current = await loadHomeDiscoveryDraft(supabase, searchId, userId);
    refuseNewer(current);
    if (!current || current.status !== 'in_progress' || isProfileEditDraft(current.draft)) throw new HomeDiscoveryConflictError(DRAFT_CONFLICT, 'There is no Discovery in progress');
    const next = normalizeHomeDiscoveryDraft(operation(current.draft));
    if (JSON.stringify(next) === JSON.stringify(current.draft)) return current;
    try {
      const saved = await saveHomeDiscoveryDraft(supabase, searchId, next, current.revision);
      return { ...current, draft: next, revision: saved.revision, updatedAt: saved.updatedAt };
    } catch (error) {
      if (!(error instanceof HomeDiscoveryConflictError) || attempt >= attempts) throw error;
    }
  }
}

// The final review: the revision being reviewed, what confirming would change,
// and any conflicts the buyer must resolve first. The UI passes
// reviewedRevision back to confirmHomeDiscoveryDraft.
export async function reviewHomeDiscoveryConfirmation(supabase, searchId, userId) {
  const [current, confirmed] = await Promise.all([
    loadHomeDiscoveryDraft(supabase, searchId, userId),
    loadConfirmedPriorities(supabase, searchId, userId),
  ]);
  refuseNewer(current);
  if (!current || current.status !== 'in_progress') throw new HomeDiscoveryConflictError(DRAFT_CONFLICT, 'There is no Discovery in progress');
  const { changes, conflicts } = planHomeDiscoveryConfirmation(current.draft, confirmed);
  return { reviewedRevision: current.revision, changes, conflicts };
}

// The buyer resolves one conflict: 'keep_current' or 'use_discovery'. Saved
// like any draft change, so the revision moves on and the buyer reviews again.
export async function resolveHomeDiscoveryConflict(supabase, searchId, userId, conflictId, choice) {
  const confirmed = await loadConfirmedPriorities(supabase, searchId, userId);
  return updateHomeDiscoveryDraft(supabase, searchId, userId, (draft) => resolveConfirmationConflict(draft, conflictId, choice, confirmed));
}

// Confirms the draft the buyer reviewed (reviewedRevision) with a
// caller-generated confirmationId. Atomic: the confirmed document, the
// private context and the closed draft are all saved, or none is.
//   • Conflicts (a Discovery change that competes with an edit made
//     elsewhere) are never resolved silently: while any exist, nothing is
//     written and HomeDiscoveryConflictError(CONFLICTS_UNRESOLVED) carries
//     them for the buyer.
//   • If the confirmed document changed after it was read (e.g. a My Search
//     save in between), the merge is recomputed from the latest document; if
//     that edit competes with a Discovery change it is a conflict as above,
//     otherwise it is kept and confirmation retries.
//   • If the DRAFT changed after it was reviewed it is not confirmed (the
//     buyer has not seen it): HomeDiscoveryConflictError(DRAFT_CONFLICT).
//   • Repeating a confirmation that already succeeded is a no-op.
export async function confirmHomeDiscoveryDraft(supabase, searchId, userId, { reviewedRevision, confirmationId, attempts = 3 }) {
  if (!confirmationId) throw new Error('confirmationId is required');
  for (let attempt = 1; ; attempt += 1) {
    const [current, confirmed] = await Promise.all([
      loadHomeDiscoveryDraft(supabase, searchId, userId),
      loadConfirmedPriorities(supabase, searchId, userId),
    ]);
    if (!current) throw new HomeDiscoveryConflictError(DRAFT_CONFLICT, 'There is no Discovery draft to confirm');
    refuseNewer(current);
    const plan = current.status === 'confirmed'
      ? { priorities: confirmed || {}, privateContext: null, changes: [], conflicts: [] }
      : planHomeDiscoveryConfirmation(current.draft, confirmed);
    if (plan.conflicts.length) throw new HomeDiscoveryConflictError(CONFLICTS_UNRESOLVED, 'Resolve the conflicting changes first', plan.conflicts);
    const { data, error } = await supabase.rpc('confirm_home_discovery_draft', {
      p_search_id: searchId,
      p_draft_revision: reviewedRevision,
      p_confirmation_id: confirmationId,
      p_expected_priorities: confirmed,
      p_priorities: plan.priorities,
      p_private_context: plan.privateContext,
    });
    if (!error) {
      const row = firstRow(data);
      return { outcome: row.outcome, revision: row.revision, confirmedAt: row.confirmed_at, changes: plan.changes };
    }
    if (isNewerDraftRefusal(error)) throw new HomeDiscoveryNewerDraftError();
    const reason = conflictReason(error);
    if (reason === PRIORITIES_CHANGED && attempt < attempts) continue;
    if (reason) throw new HomeDiscoveryConflictError(reason);
    throw error;
  }
}

// Whether a confirmation the browser sent took effect, read only (no write):
// 'confirmed' when this participant's draft was closed by exactly this
// confirmationId; 'in_progress' when the draft is still open (that attempt
// did not take effect); 'other' or 'none' otherwise. Used to recover when a
// confirmation succeeded but its response was lost.
export async function homeDiscoveryConfirmationStatus(supabase, searchId, userId, confirmationId) {
  const current = await loadHomeDiscoveryDraft(supabase, searchId, userId);
  if (!current) return 'none';
  if (current.status === 'confirmed') return confirmationId && current.confirmationId === confirmationId ? 'confirmed' : 'other';
  return current.status === 'in_progress' ? 'in_progress' : 'other';
}

// Removes a Home Profile edit's unconfirmed draft, and only that one: the row
// must still be in progress at exactly the revision the profile wrote (any
// other write moves the revision), so a genuine Discovery draft, or anything
// saved since, is never removed. Returns whether a row was removed.
export async function discardProfileEditDraft(supabase, searchId, userId, revision) {
  if (!Number.isInteger(revision)) return false;
  const { data, error } = await supabase.from('home_discovery_drafts').delete()
    .eq('search_id', searchId).eq('user_id', userId).eq('revision', revision).eq('status', 'in_progress')
    .select('revision');
  if (isNewerDraftRefusal(error)) return false; // a later version's draft, never this edit's
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}

// Abandons the participant's draft. Their confirmed preferences are untouched.
export async function discardHomeDiscoveryDraft(supabase, searchId, userId) {
  const { error } = await supabase.from('home_discovery_drafts').delete().eq('search_id', searchId).eq('user_id', userId);
  if (isNewerDraftRefusal(error)) throw new HomeDiscoveryNewerDraftError();
  if (error) throw error;
}
