// The Touring Experience — who gets it, server side (D1).
//
// Only called by server pages. With FLH_TOURING_EXPERIENCE off it returns null
// before any query, so existing journeys never touch the touring table.
// Eligible: Home to Buy searches, for the owner and co-buyers. Renters,
// Realtors and anything unrecognised keep today's behavior.
import { tourReflectionsEnabled, touringExperienceEnabled } from '@/lib/featureFlags';
import { isArchivedHome, isTourStarted, isWantToTourHome, touringEligible } from '@/lib/touringLifecycle';
import { loadTourRecord, loadTourRecords } from '@/lib/supabase/tourReflections';
import { getSearchParticipantIds, resolveCollaboratorSearchContext, resolvePriorities } from '@/lib/supabase/collaboration';
import { boardTourRecord } from '@/lib/touringLifecycle';
import { normalizeSearchIntent } from '@/lib/searchIntent';

export async function resolveTouringAccess(supabase, { userId, search, isOwner, priorities }) {
  if (!touringExperienceEnabled() || !search?.id || !userId) return null;
  let role = isOwner ? 'owner' : null;
  if (!role) {
    const { data, error } = await supabase.from('search_members').select('role').eq('search_id', search.id).eq('user_id', userId).maybeSingle();
    if (error) return null;
    role = data?.role || null;
  }
  if (role !== 'owner' && role !== 'co_buyer') return null;
  const searchType = await resolveTouringSearchType(supabase, search, role, priorities);
  if (!touringEligible({ flagOn: true, searchType, role })) return null;
  // reflections (D2): FLH_TOUR_REFLECTIONS as well. False keeps the released
  // D1 experience exactly; tourReflectionsEnabled() is false whenever the
  // touring flag is off, so Reflections alone exposes nothing.
  return { role, searchId: search.id, reflections: tourReflectionsEnabled() };
}

// The one person this participant can share a reflection with (D2, spec §6):
// the other current decision-maker of the search — the co-buyer for the
// owner, the owner for a co-buyer. Realtors are never candidates
// (getSearchParticipantIds reads owner + co_buyer only). With no co-buyer, or
// anything unexpected, there is nobody to share with and the controls are
// absent. The database guard enforces the same rule on every write.
export async function resolveReflectionPartner(supabase, search, userId) {
  if (!search?.id || !userId) return null;
  const ids = await getSearchParticipantIds(supabase, search).catch(() => null);
  const others = [...new Set((ids || []).filter((id) => id && id !== userId))];
  if (others.length !== 1) return null;
  const context = await resolveCollaboratorSearchContext(supabase, search).catch(() => null);
  return { userId: others[0], displayName: context?.displayName || (others[0] === search.user_id ? 'the owner' : 'your co-buyer') };
}

// The search's intent, read the way the Home Profile reads it: the caller's
// own confirmed document first; a co-buyer whose document carries no intent
// inherits the owner's (only the intent is used, never their preferences).
// An owner with no declared intent (e.g. "Save a home first") is an
// unsupported context and keeps today's behavior.
async function resolveTouringSearchType(supabase, search, role, priorities) {
  const own = normalizeSearchIntent(priorities?.searchType);
  if (own || role !== 'co_buyer') return own;
  const collaborator = await resolveCollaboratorSearchContext(supabase, search).catch(() => null);
  return normalizeSearchIntent(collaborator?.priorities?.searchType);
}

// The caller's own tour records for a board, as plain data for a client
// component. If the touring migration is not applied yet (or the read fails),
// the board still works: filters and strips read home_member_state, and no
// home shows "Touring today".
// `reflections` (D2) adds the caller's own feeling and a short excerpt of
// their own notes, for the Favorite strip. Off, the records are exactly D1's.
export async function loadBoardTourRecords(supabase, userId, homeIds, { reflections = false } = {}) {
  try {
    const records = await loadTourRecords(supabase, userId, homeIds);
    // renderId: a fresh id per server render, so the board can tell a fresh
    // render from one replayed by Back / Forward (src/lib/tourRecordSync.js).
    return { available: true, reflections, renderId: globalThis.crypto.randomUUID(), records: Object.fromEntries([...records].map(([homeId, record]) => [homeId, boardTourRecord(record, { reflections })])) };
  } catch {
    return { available: false, reflections, renderId: globalThis.crypto.randomUUID(), records: {} };
  }
}

// Home Profile "Before your visit" (D1): the homes THIS participant marked
// Want to Tour (never a co-buyer's), at most three, each with a quiet summary.
// An empty list means the section is absent.
export const PROFILE_VISIT_LIMIT = 3;
export async function loadProfileVisits(supabase, { userId, searchId, priorities, getHomes, buildSummary }) {
  const homes = (await getHomes(supabase, userId, searchId).catch(() => [])).filter(isWantToTourHome).filter((home) => !isArchivedHome(home));
  if (!homes.length) return [];
  const shown = homes.slice(0, PROFILE_VISIT_LIMIT);
  const { records } = await loadBoardTourRecords(supabase, userId, shown.map((home) => home.id));
  return shown.map((home) => ({
    id: home.id,
    address: home.address || 'Saved home',
    photoUrl: home.photoUrl || null,
    summary: isTourStarted(home, records[home.id]) ? 'Touring today' : buildSummary(home, priorities),
  }));
}

// The home overlay's Tour Feedback (D2): the caller's own reflection, who
// they can share it with, and a renderId for Back / Forward. null unless both
// flags are on and the caller is an eligible Home to Buy decision-maker —
// then Tour Feedback is exactly as before (no touring read at all).
export async function loadHomeReflection(supabase, { userId, search, isOwner, homeId }) {
  if (!tourReflectionsEnabled() || !search?.id || !userId || !homeId) return null;
  const priorities = await resolvePriorities(supabase, search, userId).catch(() => null);
  const access = await resolveTouringAccess(supabase, { userId, search, isOwner, priorities });
  if (!access?.reflections) return null;
  const [recordState, partner] = await Promise.all([
    loadTourRecord(supabase, userId, homeId).then((record) => ({ record, available: true })).catch(() => ({ record: null, available: false })),
    resolveReflectionPartner(supabase, search, userId).catch(() => null),
  ]);
  return { ...recordState, partner, searchId: search.id, renderId: globalThis.crypto.randomUUID() };
}
