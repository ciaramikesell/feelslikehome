// Home Discovery VNext: saving and confirming (docs/home-discovery-vnext/engine.md).
// The signed-in screens reach it through components/discovery-vnext/VNextApp.jsx;
// nothing here runs while FLH_HOME_DISCOVERY_VNEXT is off.
//
// Every read and write is the signed-in person's own row. Drafts use the live
// save_home_discovery_draft (compare-and-swap on the revision); confirmation is
// confirm_home_discovery_vnext, one transaction for priorities, places, answers,
// path and Home Personality. Requires 2026-12-26-home-discovery-vision.sql:
// without it `open` reports available: false, and the caller keeps V9.
//
// Nothing here looks up an address or a route, and none of it may be logged.

import {
  VNEXT_DRAFT_VERSION, assertHomeToBuy, createVNextDraft, exploreFirstAllowed, isResumableDraft, normalizeVNextDraft, planVNextConfirmation, rebaseVNextDraft, resolveVNextConflict, upgradeToVNextDraft,
} from '@/lib/homeDiscoveryVNextDraft';
import { calculateHomePersonality } from '@/lib/homeDiscoveryVNextPersonality';
import {
  CONFLICTS_UNRESOLVED, DRAFT_CONFLICT, HomeDiscoveryConflictError, HomeDiscoveryNewerDraftError, NEWER_DRAFT, PRIORITIES_CHANGED, conflictReason,
} from '@/lib/supabase/homeDiscoveryDrafts';
import { loadConfirmedPrioritiesRow, writeConfirmedPrioritiesIfUnchanged } from '@/lib/supabase/homeProfile';
import { HOME_VISION_CONFLICT, HOME_VISION_HOME_TO_BUY_ONLY, saveHomeVision } from '@/lib/supabase/homeVision';

const DRAFT_COLUMNS = 'status,revision,draft,confirmation_id';
const PRIVATE_COLUMNS = 'important_destinations,lifestyle_answers,discovery_path,home_personality,personality_calculated_at,vision_revision';
const firstRow = (data) => (Array.isArray(data) ? data[0] : data) || null;
const says = (error, reason) => error?.code === 'PT409' && String(error.message || '').includes(reason);

async function loadPrivate(supabase, searchId, userId) {
  const { data, error } = await supabase.from('home_discovery_private_context').select(PRIVATE_COLUMNS).eq('search_id', searchId).eq('user_id', userId).maybeSingle();
  if (error?.code === '42703') return null;
  if (error) throw error;
  return {
    places: data?.important_destinations || [], lifestyle: data?.lifestyle_answers ?? null, path: data?.discovery_path ?? null,
    personality: data?.home_personality ? { ...data.home_personality, calculatedAt: data.personality_calculated_at } : null, revision: data?.vision_revision ?? 0,
  };
}
// What the Home Profile shows, for its owner only.
export async function loadVNextProfile(supabase, searchId, userId) {
  const { confirmed, saved } = requireAvailable(await loadState(supabase, searchId, userId));
  return { confirmed, saved };
}
async function loadDraftRow(supabase, searchId, userId) {
  const { data, error } = await supabase.from('home_discovery_drafts').select(DRAFT_COLUMNS).eq('search_id', searchId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data || null;
}
// A Discovery the person started and has not finished. A Home Profile edit's own
// draft is not one.
const unfinished = (row) => row?.status === 'in_progress' && isResumableDraft(row.draft);

async function loadState(supabase, searchId, userId) {
  const [row, confirmed, saved] = await Promise.all([
    loadDraftRow(supabase, searchId, userId), loadConfirmedPrioritiesRow(supabase, searchId, userId), loadPrivate(supabase, searchId, userId),
  ]);
  if (row?.status === 'in_progress' && Number(row.draft?.version) > VNEXT_DRAFT_VERSION) throw new HomeDiscoveryNewerDraftError();
  return { row, confirmed: confirmed.priorities, updatedAt: confirmed.updatedAt, saved };
}
const requireAvailable = (state) => { if (!state.saved) throw new Error('Home Discovery VNext storage is not available'); return state; };
const currentDraft = ({ row, confirmed, saved }) => (unfinished(row) ? rebaseVNextDraft(upgradeToVNextDraft(row.draft), confirmed, saved) : null);

async function saveDraft(supabase, searchId, draft, expectedRevision) {
  const { data, error } = await supabase.rpc('save_home_discovery_draft', { p_search_id: searchId, p_expected_revision: expectedRevision, p_draft: normalizeVNextDraft(draft) });
  if (!error) return firstRow(data).revision;
  if (says(error, NEWER_DRAFT)) throw new HomeDiscoveryNewerDraftError();
  const reason = conflictReason(error);
  if (reason) throw new HomeDiscoveryConflictError(reason);
  throw error;
}

// The person's draft, new or resumed, with what they confirmed and saved before.
// Writes nothing: an unfinished V9 Discovery stays as it is until the first
// change here. `startFrom` is the row this was opened on; updateVNextDraft needs
// it to begin a new Discovery, so a tab left open can't restart a finished one.
// `organizerHomeToBuy`: homeToBuyDocument of the organizer's document, worked out
// on the server. Pass it for a co-buyer, whose own search type may not be stated
// yet, so a rental or investment search is refused before they start.
export async function openVNextDraft(supabase, searchId, userId, { organizerHomeToBuy = null } = {}) {
  const state = await loadState(supabase, searchId, userId);
  if (!state.saved) return { available: false };
  assertHomeToBuy(state.confirmed, organizerHomeToBuy);
  const draft = currentDraft(state);
  return {
    available: true, draft: draft || createVNextDraft(state.confirmed, state.saved), resumed: Boolean(draft),
    revision: state.row?.revision || 0, startFrom: state.row?.revision || 0, confirmed: state.confirmed, saved: state.saved,
  };
}

// Applies one draft operation on top of what is stored now and saves it. If
// another device saves first, it is applied again to the newer draft.
export async function updateVNextDraft(supabase, searchId, userId, operation, { startFrom = null, organizerHomeToBuy = null, attempts = 3 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    const state = requireAvailable(await loadState(supabase, searchId, userId));
    assertHomeToBuy(state.confirmed, organizerHomeToBuy);
    const revision = state.row?.revision || 0;
    const current = currentDraft(state) || (revision === startFrom ? createVNextDraft(state.confirmed, state.saved) : null);
    if (!current) throw new HomeDiscoveryConflictError(DRAFT_CONFLICT, 'There is no Discovery in progress');
    const draft = normalizeVNextDraft(operation(current));
    if (unfinished(state.row) && JSON.stringify(draft) === JSON.stringify(normalizeVNextDraft(state.row.draft))) return { draft, revision };
    try {
      return { draft, revision: await saveDraft(supabase, searchId, draft, revision) };
    } catch (error) {
      if (!(error instanceof HomeDiscoveryConflictError) || attempt >= attempts) throw error;
    }
  }
}

// What confirming would change, and any competing edits. Writes nothing.
export async function reviewVNextConfirmation(supabase, searchId, userId) {
  const state = requireAvailable(await loadState(supabase, searchId, userId));
  const draft = currentDraft(state);
  if (!draft) throw new HomeDiscoveryConflictError(DRAFT_CONFLICT, 'There is no Discovery in progress');
  const { changes, conflicts } = planVNextConfirmation(draft, state.confirmed, state.saved);
  return { reviewedRevision: state.row.revision, changes, conflicts, confirmed: state.confirmed };
}

export async function resolveVNextDraftConflict(supabase, searchId, userId, conflictId, choice) {
  const { confirmed, saved } = requireAvailable(await loadState(supabase, searchId, userId));
  return updateVNextDraft(supabase, searchId, userId, (draft) => resolveVNextConflict(draft, conflictId, choice, confirmed, saved));
}

// Confirms the draft the person reviewed: everything is saved, or nothing is.
// A competing edit stops it (CONFLICTS_UNRESOLVED); any other edit made meanwhile
// is kept and the merge planned again. Repeating one that succeeded does nothing.
// Full Discovery saves a Home Personality only when there is none: a saved one is
// replaced only by keepHomePersonality.
export async function confirmVNextDraft(supabase, searchId, userId, { reviewedRevision, confirmationId, attempts = 3 }) {
  if (!confirmationId) throw new Error('confirmationId is required');
  for (let attempt = 1; ; attempt += 1) {
    const state = requireAvailable(await loadState(supabase, searchId, userId));
    if (!state.row) throw new HomeDiscoveryConflictError(DRAFT_CONFLICT, 'There is no Discovery to confirm');
    const draft = currentDraft(state);
    if (!draft && state.row.status !== 'confirmed') throw new HomeDiscoveryConflictError(DRAFT_CONFLICT, 'There is no Discovery to confirm');
    let plan = { priorities: state.confirmed || {}, places: null, changes: [] };
    let vision = null;
    if (draft) {
      if (!draft.path) throw new Error('Choose Quick or Full Discovery first');
      plan = planVNextConfirmation(draft, state.confirmed, state.saved);
      if (plan.conflicts.length) throw new HomeDiscoveryConflictError(CONFLICTS_UNRESOLVED, 'Resolve the conflicting changes first', plan.conflicts);
      vision = { path: draft.path, ...(plan.lifestyle !== undefined ? { lifestyle: plan.lifestyle } : {}) };
      if (draft.path === 'full' && !state.saved.personality) {
        vision.personality = calculateHomePersonality({ lifestyle: plan.lifestyle ?? state.saved.lifestyle, confirmed: plan.priorities });
      }
    }
    const { data, error } = await supabase.rpc('confirm_home_discovery_vnext', {
      p_search_id: searchId, p_draft_revision: reviewedRevision, p_confirmation_id: confirmationId, p_expected_priorities: state.confirmed, p_priorities: plan.priorities,
      p_private_context: plan.places ? { importantDestinations: plan.places } : null, p_vision_revision: state.saved.revision, p_vision: vision,
    });
    if (!error) return { outcome: firstRow(data).outcome, revision: firstRow(data).revision, path: draft?.path ?? state.saved.path, changes: plan.changes };
    if (says(error, NEWER_DRAFT)) throw new HomeDiscoveryNewerDraftError();
    const reason = says(error, HOME_VISION_CONFLICT) ? HOME_VISION_CONFLICT : conflictReason(error);
    if ((reason === PRIORITIES_CHANGED || reason === HOME_VISION_CONFLICT) && attempt < attempts) continue;
    if (reason) throw new HomeDiscoveryConflictError(reason);
    if (error.code === '22023' && String(error.message || '').includes(HOME_VISION_HOME_TO_BUY_ONLY)) throw Object.assign(new Error(HOME_VISION_HOME_TO_BUY_ONLY), { code: HOME_VISION_HOME_TO_BUY_ONLY });
    throw error;
  }
}

// Read only: did the confirmation with this id take effect? For a lost response.
export async function vnextConfirmationStatus(supabase, searchId, userId, confirmationId) {
  const row = await loadDraftRow(supabase, searchId, userId);
  if (!row) return 'none';
  if (row.status !== 'confirmed') return 'in_progress';
  return confirmationId && row.confirmation_id === confirmationId ? 'confirmed' : 'other';
}

/* ------------------------------ Explore First ------------------------------ */

// Records that an invited co-buyer is looking around first. No draft and no
// priorities, so they have no personal Match. false: not offered to this person.
export async function startExploreFirst(supabase, searchId, userId, { role, organizerHomeToBuy }) {
  const { confirmed, saved } = requireAvailable(await loadState(supabase, searchId, userId));
  if (!exploreFirstAllowed({ role, confirmed, organizerHomeToBuy })) return false;
  if (saved.path !== 'explore_first') await saveHomeVision(supabase, searchId, { path: 'explore_first' }, saved.revision);
  return true;
}

/* -------------------------- editing after confirming ------------------------- */

// Edits without another Discovery. `edit` is an in-memory draft from
// createVNextDraft, changed with the same operations and never stored, so an
// unfinished Discovery is untouched. Preferences only: places keep their existing
// save (runProfileSave), and answers have saveLifestyleAnswers.
//   { saved: true, confirmed } or { saved: false, conflicts }
export async function saveVNextPreferences(supabase, searchId, userId, edit, { attempts = 4 } = {}) {
  if (edit?.lifestyle !== undefined || edit?.places !== undefined) throw new Error('Only preferences are saved here');
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const { priorities: confirmed, updatedAt } = await loadConfirmedPrioritiesRow(supabase, searchId, userId);
    const plan = planVNextConfirmation(edit, confirmed);
    if (plan.conflicts.length) return { saved: false, conflicts: plan.conflicts };
    if (!plan.changes.length) return { saved: true, confirmed };
    try {
      const result = await writeConfirmedPrioritiesIfUnchanged(supabase, searchId, userId, plan.priorities, updatedAt);
      if (result.saved) return { saved: true, confirmed: plan.priorities };
      lastError = null;
    } catch (error) {
      lastError = error; // the write may have happened: the next round reads what is stored
    }
  }
  throw lastError || new HomeDiscoveryConflictError(PRIORITIES_CHANGED);
}

// Your Life, any time after confirming: a Quick buyer can add it, a Full one can
// change it. Preferences, levels and the saved personality are not touched.
// `before` is what the person was shown; a different answer saved since throws
// HOME_VISION_CONFLICT.
export async function saveLifestyleAnswers(supabase, searchId, userId, answers, before) {
  const { saved } = requireAvailable({ saved: await loadPrivate(supabase, searchId, userId) });
  if (JSON.stringify(saved.lifestyle) === JSON.stringify(answers)) return saved.revision;
  if (JSON.stringify(saved.lifestyle) !== JSON.stringify(before ?? null)) throw Object.assign(new Error(HOME_VISION_CONFLICT), { code: HOME_VISION_CONFLICT });
  return saveHomeVision(supabase, searchId, { lifestyle: answers }, saved.revision);
}

// "Refresh my result": shows a new result beside the saved one and writes
// nothing. keepHomePersonality saves it, if the person keeps it.
export async function previewHomePersonality(supabase, searchId, userId) {
  const { confirmed, saved } = requireAvailable(await loadState(supabase, searchId, userId));
  return { saved: saved.personality, next: calculateHomePersonality({ lifestyle: saved.lifestyle, confirmed }), revision: saved.revision };
}
export const keepHomePersonality = (supabase, searchId, personality, revision) => saveHomeVision(supabase, searchId, { personality }, revision);

// What the VNext screens need, in the shape useDiscoveryDraft and
// runDiscoveryConfirmation already use, so both work unchanged.
export function createVNextServices(supabase, { searchId, userId, organizerHomeToBuy = null }) {
  let startFrom = null;
  return {
    async open() {
      const opened = await openVNextDraft(supabase, searchId, userId, { organizerHomeToBuy });
      startFrom = opened.startFrom ?? null;
      return opened;
    },
    update: (operation) => updateVNextDraft(supabase, searchId, userId, operation, { startFrom, organizerHomeToBuy }),
    review: () => reviewVNextConfirmation(supabase, searchId, userId),
    resolve: (conflictId, choice) => resolveVNextDraftConflict(supabase, searchId, userId, conflictId, choice),
    confirm: (args) => confirmVNextDraft(supabase, searchId, userId, args),
    confirmationStatus: (id) => vnextConfirmationStatus(supabase, searchId, userId, id),
  };
}
