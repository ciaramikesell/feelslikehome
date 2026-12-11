// The Touring Experience — who gets it, server side (D1).
//
// Only called by server pages. With FLH_TOURING_EXPERIENCE off it returns null
// before any query, so existing journeys never touch the touring table.
// Eligible: Home to Buy searches, for the owner and co-buyers. Renters,
// Realtors and anything unrecognised keep today's behavior.
import { touringExperienceEnabled } from '@/lib/featureFlags';
import { isArchivedHome, isTourStarted, isWantToTourHome, touringEligible } from '@/lib/touringLifecycle';
import { loadTourRecords } from '@/lib/supabase/tourReflections';
import { resolveCollaboratorSearchContext } from '@/lib/supabase/collaboration';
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
  return { role, searchId: search.id };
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
export async function loadBoardTourRecords(supabase, userId, homeIds) {
  try {
    const records = await loadTourRecords(supabase, userId, homeIds);
    // renderId: a fresh id per server render, so the board can tell a fresh
    // render from one replayed by Back / Forward (src/lib/tourRecordSync.js).
    return { available: true, renderId: globalThis.crypto.randomUUID(), records: Object.fromEntries([...records].map(([homeId, record]) => [homeId, {
      tourStartedAt: record.tourStartedAt, reflectedAt: record.reflectedAt, revision: record.revision,
    }])) };
  } catch {
    return { available: false, renderId: globalThis.crypto.randomUUID(), records: {} };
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
