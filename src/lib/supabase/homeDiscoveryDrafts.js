// Home Discovery V9.0 — persistence for private Discovery drafts.
//
// Dormant: nothing in the app imports this module while FLH_HOME_DISCOVERY_V9
// is off. The future Discovery page reads the flag on the server and only then
// renders the client that calls these functions.
//
// Storage: public.home_discovery_drafts (supabase/migrations/
// 2026-12-09-home-discovery-drafts.sql), one row per (search, participant),
// readable only by that participant while they are an owner or co-buyer on the
// search. Realtors and co-buyers can never read another participant's draft.
// Writes go only through two RPCs:
//   save_home_discovery_draft     compare-and-swap on the draft revision
//   confirm_home_discovery_draft  one transaction: writes the participant's own
//                                 confirmed document and closes the draft
// Match keeps reading search_member_priorities only, so an unconfirmed draft
// never affects it.
//
// Which search a participant's Discovery belongs to is resolved by the caller
// with resolveOnboardingSearch (collaboration.js), exactly as for onboarding.

import {
  createHomeDiscoveryDraft, normalizeHomeDiscoveryDraft, planHomeDiscoveryConfirmation, rebaseHomeDiscoveryDraft,
} from '@/lib/homeDiscoveryDraft';

export const HOME_DISCOVERY_DRAFT_COLUMNS = 'search_id,user_id,spec_version,status,revision,draft,confirmed_revision,confirmation_id,confirmed_at,created_at,updated_at';

export const DRAFT_CONFLICT = 'home_discovery_draft_conflict';
export const PRIORITIES_CHANGED = 'home_discovery_priorities_changed';

// The draft changed after it was read (another device or tab saved first).
export class HomeDiscoveryConflictError extends Error {
  constructor(reason, message) {
    super(message || reason);
    this.name = 'HomeDiscoveryConflictError';
    this.code = reason;
  }
}

const conflictReason = (error) => (error?.code === '40001'
  ? [DRAFT_CONFLICT, PRIORITIES_CHANGED].find((reason) => String(error.message || '').includes(reason)) || null
  : null);

function rowToDraft(row) {
  if (!row) return null;
  return {
    searchId: row.search_id,
    status: row.status,
    revision: row.revision,
    draft: normalizeHomeDiscoveryDraft(row.draft),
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

// Saves a draft if it is still at expectedRevision (0: there is no draft yet).
export async function saveHomeDiscoveryDraft(supabase, searchId, draft, expectedRevision) {
  const { data, error } = await supabase.rpc('save_home_discovery_draft', {
    p_search_id: searchId,
    p_expected_revision: expectedRevision,
    p_draft: normalizeHomeDiscoveryDraft(draft),
  });
  if (error) {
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
    try {
      if (existing?.status === 'in_progress') {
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
    if (!current || current.status !== 'in_progress') throw new HomeDiscoveryConflictError(DRAFT_CONFLICT, 'There is no Discovery in progress');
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

// Confirms the draft the buyer reviewed (reviewedRevision) with a
// caller-generated confirmationId. Atomic: either the confirmed document and
// the closed draft are both saved, or neither is. If the confirmed document
// changed after it was read (e.g. a My Search save), the merge is recomputed
// from the latest document and retried; only the buyer's own Discovery
// changes are ever applied on top. If the DRAFT changed after it was reviewed
// it is not confirmed (the buyer has not seen it): HomeDiscoveryConflictError.
// Repeating a confirmation that already succeeded is a no-op.
export async function confirmHomeDiscoveryDraft(supabase, searchId, userId, { reviewedRevision, confirmationId, attempts = 3 }) {
  if (!confirmationId) throw new Error('confirmationId is required');
  for (let attempt = 1; ; attempt += 1) {
    const [current, confirmed] = await Promise.all([
      loadHomeDiscoveryDraft(supabase, searchId, userId),
      loadConfirmedPriorities(supabase, searchId, userId),
    ]);
    if (!current) throw new HomeDiscoveryConflictError(DRAFT_CONFLICT, 'There is no Discovery draft to confirm');
    const plan = current.status === 'confirmed'
      ? { priorities: confirmed || {}, changes: [], conflicts: [] }
      : planHomeDiscoveryConfirmation(current.draft, confirmed);
    const { data, error } = await supabase.rpc('confirm_home_discovery_draft', {
      p_search_id: searchId,
      p_draft_revision: reviewedRevision,
      p_confirmation_id: confirmationId,
      p_expected_priorities: confirmed,
      p_priorities: plan.priorities,
    });
    if (!error) {
      const row = firstRow(data);
      return { outcome: row.outcome, revision: row.revision, confirmedAt: row.confirmed_at, changes: plan.changes, conflicts: plan.conflicts };
    }
    const reason = conflictReason(error);
    if (reason === PRIORITIES_CHANGED && attempt < attempts) continue;
    if (reason) throw new HomeDiscoveryConflictError(reason);
    throw error;
  }
}

// Abandons the participant's draft. Their confirmed preferences are untouched.
export async function discardHomeDiscoveryDraft(supabase, searchId, userId) {
  const { error } = await supabase.from('home_discovery_drafts').delete().eq('search_id', searchId).eq('user_id', userId);
  if (error) throw error;
}
