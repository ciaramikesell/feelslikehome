// Co-Buyer V1 — collaboration resolution helpers (Phase B/C).
//
// This is the ONLY place "which search/priorities/home-state applies to the
// current user" logic lives. Pages resolve through these functions; nothing
// else in the app re-derives this logic. RLS (Phase A) remains the final
// authority — these helpers never assume more access than RLS actually grants;
// a query that RLS would reject simply returns no rows, and every function
// here degrades safely (falls back, never throws the user into a broken state).

import { PRE_FULFILLMENT_FACT_RULES } from '@/lib/homeFactCriteria';
import { defaultPriorities } from '@/lib/constants';
import { deriveSharedFactPriorityAwareness } from '@/lib/sharedFactPriorityAwareness';
import { homeDiscoveryVNextEnabled } from '@/lib/featureFlags';
import { loadHomeVision } from '@/lib/supabase/homeVision';
import { hasOutstandingWantToTour } from '@/lib/lifecycle';
import { prioritiesForExplicitSave } from '@/lib/searchIntent';
import { withoutPersonalPlaces } from '@/lib/personalPlacesPrivacy';
import { RECORD_COLUMNS, recordFromRow } from '@/lib/clientRecords';
import { evidenceBasisFields, evidenceBasisHolds } from '@/lib/offeredFactEvidence';
import { sameProperty } from '@/lib/lookupSession';
import { ATTRIBUTED_FIELDS, ATTRIBUTION_ACTIONS, appendCapture, assertEvidenceFits, assertSnapshotIdentity, attributedChanges, isBlankValue, mergeListingImport, recordAttribution, sameValue } from '@/lib/propertyEvidence';

// Application allowlists for the shared records. Personal legacy columns are
// intentionally absent so a later column-privilege cutover cannot change the
// shape consumed by runtime code.
export const SEARCH_SHARED_COLUMNS = 'id,user_id,created_at,updated_at';
const HOME_SHARED_COLUMNS_PRE_PASS_B = [
  'id', 'user_id', 'search_id', 'address', 'crossroads', 'listing_url', 'photo_url',
  'price', 'est_monthly', 'sqft', 'beds', 'baths', 'lot_size', 'garage_spaces',
  'year_built', 'days_on_market', 'home_layout', 'home_condition',
  'primary_bedroom_location', 'secondary_bedroom_location', 'notes', 'pros', 'cons',
  'latitude', 'longitude', 'coordinate_address_fingerprint', 'coordinate_status',
  'coordinate_source', 'hoa_fee_monthly', 'property_tax_annual', 'property_tax_year',
  'basement_notes', 'schools_notes', 'condition_notes', 'listing_import', 'created_at', 'updated_at',
].join(',');
// floor_plan_image_url was briefly added as an apartment experiment, but never
// became part of the supported Home editor/importer contract. In particular,
// production databases which predate that experiment reject an otherwise
// ordinary edit when PostgREST sees the stale key. Keep reads/writes on the
// canonical, user-editable fields only; the historical nullable column may
// remain in databases where its migration already ran.
// Home Facts details (2026-10-17-home-facts-details.sql): structured shared facts
// edited on Home Facts. Null is Unknown; 'none' is a real answer. Not Match inputs.
export const HOME_FACT_DETAIL_COLUMNS = [
  'listing_id', 'heating', 'cooling', 'exterior', 'roof', 'garage_type', 'basement_style', 'basement_condition',
  'school_district_name', 'elementary_school', 'middle_school', 'high_school',
];
const HOME_SHARED_COLUMNS_REQUIRED = `${HOME_SHARED_COLUMNS_PRE_PASS_B},property_type,available_on,pets_allowed,utilities_included,in_unit_laundry,property_name,selected_floor_plan_name,selected_unit_label,suggestion_staged,${HOME_FACT_DETAIL_COLUMNS.join(',')}`;
// Optional shared columns: descriptive facts that are never Match inputs, so a
// database that hasn't applied their (separately approved) migration yet can
// safely read and write homes without them. The UI hides a fact whose column
// is missing (its value reads as undefined, never as Unknown/null).
//   laundry_location — 2026-10-18-laundry-location.sql
//   has_hoa          — 2026-11-16-home-facts-match-fulfillment.sql (HOA status)
// Both are Match inputs now, read by both scorers; without the column the fact
// is simply Unknown (never No), exactly like an unanswered one.
export const OPTIONAL_HOME_COLUMNS = Object.freeze(['laundry_location', 'has_hoa']);
export const HOME_SHARED_COLUMNS = `${HOME_SHARED_COLUMNS_REQUIRED},${OPTIONAL_HOME_COLUMNS.join(',')}`;
// The projection without the optional columns a database said it lacks.
const sharedColumnsWithout = (missing) => [HOME_SHARED_COLUMNS_REQUIRED, ...OPTIONAL_HOME_COLUMNS.filter((column) => !missing.includes(column))].join(',');

// The optional column a missing-column response names, or null for any other
// error (which must still fail visibly).
function missingOptionalColumn(error) {
  const message = error?.message || '';
  const missingColumnError = ['42703', 'PGRST204'].includes(error?.code) || /does not exist|Could not find the '/.test(message);
  if (!missingColumnError) return null;
  return OPTIONAL_HOME_COLUMNS.find((column) => message.includes(column)) || null;
}

// Every read of the full shared home projection, direct (`.select(columns)`)
// or embedded (`homes(${columns})`), goes through here: `read(columns)` runs
// the query, and only a response naming a missing optional column is retried,
// once, without the optional columns. Any other error is returned as-is for
// the caller to throw. (The full-row write retries on its own; see
// saveHomePersonalAndShared.)
// Each retry leaves out only the column the database named, so a database
// that has one optional column but not another keeps the one it has.
async function withOptionalHomeColumns(read) {
  const missing = [];
  let result = await read(HOME_SHARED_COLUMNS);
  for (let column = missingOptionalColumn(result.error); column && !missing.includes(column); column = missingOptionalColumn(result.error)) {
    missing.push(column);
    result = await read(sharedColumnsWithout(missing));
  }
  return result;
}

const PASS_B_DATABASE_COLUMNS = ['property_type', 'available_on', 'pets_allowed', 'utilities_included', 'in_unit_laundry'];
// Only a missing *Pass B* column may fall back to the pre-Pass-B projection. Any
// other missing column (e.g. the Home Facts details migration not yet applied)
// must fail visibly: silently reading without property_type would quietly
// change Match for every home.
function isPrePassBSchemaError(error) {
  return (error?.code === '42703' || error?.code === 'PGRST204') && PASS_B_DATABASE_COLUMNS.some((column) => error.message?.includes(column));
}

/* ------------------------------- active search ------------------------------- */

// Resolves which search the current user should be viewing right now.
// - active_search_id is null -> the user's own owned search (today's behavior,
//   unchanged for every account that never touches collaboration).
// - active_search_id is set and still accessible (owned, or an accepted
//   membership) -> that search.
// - active_search_id is set but no longer accessible (removed, revoked,
//   deleted) -> falls back safely to the user's own owned search rather than
//   ever leaving the user stuck on a search they can't see.
export async function resolveActiveSearch(supabase, userId) {
  const [{ data: profile, error: profileError }, { data: ownedSearch, error: ownedError }] = await Promise.all([
    supabase.from('profiles').select('active_search_id').eq('id', userId).maybeSingle(),
    supabase.from('searches').select(SEARCH_SHARED_COLUMNS).eq('user_id', userId).maybeSingle(),
  ]);
  if (profileError) throw profileError;
  if (ownedError) throw ownedError;

  if (!profile?.active_search_id || profile.active_search_id === ownedSearch?.id) {
    return { search: ownedSearch, isOwner: true };
  }

  // RLS already scopes this to only what the signed-in user can actually
  // access — if nothing comes back, either the row is gone or access was
  // revoked, and either way we fall back rather than error.
  const { data: activeSearch, error: activeError } = await supabase
    .from('searches').select(SEARCH_SHARED_COLUMNS).eq('id', profile.active_search_id).maybeSingle();
  if (activeError) throw activeError;

  if (!activeSearch) return { search: ownedSearch, isOwner: true };
  return { search: activeSearch, isOwner: activeSearch.user_id === userId };
}

// The search a person's buyer onboarding writes into. Onboarding builds the
// caller's OWN participant priorities, so it must target the search they are
// actually deciding in — never "the search this account happens to own".
//
// An invited co-buyer who accepts is pointed at the shared search
// (accept_invitation + setActiveSearch). Their auto-created owned search is
// empty and unused; resolving it here (as onboarding once did via getSearch)
// silently stored their preferences somewhere their household never sees.
// The active search is therefore authoritative, constrained to searches where
// RLS lets the caller write participant priorities: the owned search, or a
// search where their membership role is co_buyer. A Realtor membership is a
// professional relationship, not the Realtor's own buyer search, so it falls
// back to the owned search — matching smp_decision_maker_insert/update.
export async function resolveOnboardingSearch(supabase, userId) {
  const { search, isOwner } = await resolveActiveSearch(supabase, userId);
  if (!search || isOwner) return { search, role: 'owner' };

  const { data: membership, error } = await supabase
    .from('search_members').select('role').eq('search_id', search.id).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  if (membership?.role === 'co_buyer') return { search, role: 'co_buyer' };

  const { data: ownedSearch, error: ownedError } = await supabase
    .from('searches').select(SEARCH_SHARED_COLUMNS).eq('user_id', userId).maybeSingle();
  if (ownedError) throw ownedError;
  return { search: ownedSearch, role: 'owner' };
}

// True when the caller is a co-buyer on this search and has never set up their
// own preferences for it. Onboarding completion is account-level, so someone
// who had already used FLH on their own and then accepted a co-buyer
// invitation would otherwise land in the shared search with an empty
// preference list (and no Match) and never be asked for one. Their preferences
// on their own search are a different search's document: never read, moved,
// or copied here.
//
// The (app) layout gate and the onboarding page both use this one predicate,
// so they always agree (no redirect loop) and no other "which search needs
// setup" rule exists. Owners and Realtor memberships are never affected.
//
// 'needed'; 'exploring' when they chose Explore First (Home Discovery VNext
// only): they may look around with no preferences and no Match of their own
// until they start Discovery; otherwise 'none'.
export async function sharedSearchSetupState(supabase, userId, search, isOwner) {
  if (!search || isOwner) return 'none';
  const [{ data: membership, error: membershipError }, { data: ownPriorities, error: prioritiesError }] = await Promise.all([
    supabase.from('search_members').select('role').eq('search_id', search.id).eq('user_id', userId).maybeSingle(),
    supabase.from('search_member_priorities').select('id').eq('search_id', search.id).eq('user_id', userId).maybeSingle(),
  ]);
  if (membershipError) throw membershipError;
  if (prioritiesError) throw prioritiesError;
  if (membership?.role !== 'co_buyer' || ownPriorities) return 'none';
  if (!homeDiscoveryVNextEnabled()) return 'needed';
  return (await loadHomeVision(supabase, search.id, userId)).path === 'explore_first' ? 'exploring' : 'needed';
}
export const needsSharedSearchSetup = async (...args) => (await sharedSearchSetupState(...args)) === 'needed';

// Every search the current user can access, for the search switcher: the
// one they own plus each search they are a member of. Reading this list never
// writes anything. Labels name the owner ("Ciara's search") so the active
// search is unambiguous; names come from the existing resolve_display_name
// RPC and fall back to generic labels if it is unavailable. Small by design —
// V1 is one owned search plus a handful of shared ones, not a workspace list.
const RELATIONSHIP_FALLBACK_LABEL = { co_buyer: 'Shared search', realtor: 'Client search' };

async function ownerDisplayName(supabase, ownerId, fallback) {
  try {
    const { data, error } = await supabase.rpc('resolve_display_name', { p_user_id: ownerId, p_fallback: fallback });
    if (error) return null;
    // PostgREST returns a scalar function's value directly; tolerate a
    // single-row/array shape too rather than misreading it.
    const first = Array.isArray(data) ? data[0] : data;
    const value = first && typeof first === 'object' ? Object.values(first)[0] : first;
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  } catch {
    return null;
  }
}

const possessive = (name) => (/s$/i.test(name) ? `${name}’` : `${name}’s`);

export async function getAccessibleSearches(supabase, userId) {
  const [{ data: owned, error: ownedError }, { data: memberships, error: memberError }] = await Promise.all([
    supabase.from('searches').select(SEARCH_SHARED_COLUMNS).eq('user_id', userId).maybeSingle(),
    supabase.from('search_members').select('search_id,role').eq('user_id', userId),
  ]);
  if (ownedError) throw ownedError;
  if (memberError) throw memberError;

  const memberSearchIds = (memberships || []).map((m) => m.search_id);
  let memberSearches = [];
  if (memberSearchIds.length) {
    const { data, error } = await supabase.from('searches').select(SEARCH_SHARED_COLUMNS).in('id', memberSearchIds);
    if (error) throw error;
    memberSearches = data || [];
  }

  const list = [];
  if (owned) list.push({ id: owned.id, label: 'Your search', ownerName: null, isOwner: true, relationshipType: 'owner' });
  const shared = await Promise.all(memberSearches.map(async (s) => {
    const relationshipType = memberships.find((m) => m.search_id === s.id)?.role || 'co_buyer';
    const name = await ownerDisplayName(supabase, s.user_id, null);
    return {
      id: s.id,
      label: name ? `${possessive(name)} search` : (RELATIONSHIP_FALLBACK_LABEL[relationshipType] || 'Shared search'),
      ownerName: name,
      isOwner: false,
      relationshipType,
    };
  }));
  return [...list, ...shared.sort((a, b) => a.label.localeCompare(b.label))];
}

export async function setActiveSearch(supabase, userId, searchId) {
  const { error } = await supabase.from('profiles').update({ active_search_id: searchId }).eq('id', userId);
  if (error) throw error;
}

// Realtor workspace reads are deliberately rooted in the caller's realtor
// membership rows. The searches/homes/state queries remain ordinary RLS-bound
// queries; no service client is involved and an id guessed in the URL produces
// no membership row (and therefore no client data).
// Whether this account is a Realtor on at least one search. Reads only the
// caller's own membership rows (search_members_select); used for entry
// routing, never for access.
export async function hasRealtorRelationship(supabase, userId) {
  const { data, error } = await supabase.from('search_members').select('search_id').eq('user_id', userId).eq('role', 'realtor');
  if (error) throw error;
  return (data || []).length > 0;
}

export async function getRealtorRelationships(supabase, userId) {
  const { data: memberships, error } = await supabase.from('search_members')
    .select('search_id').eq('user_id', userId).eq('role', 'realtor');
  if (error) throw error;
  const ids = (memberships || []).map((row) => row.search_id);
  if (!ids.length) return [];
  const [{ data: searches, error: searchError }, { data: roster, error: rosterError }, { data: homes, error: homeError }] = await Promise.all([
    supabase.from('searches').select(SEARCH_SHARED_COLUMNS).in('id', ids),
    supabase.rpc('get_realtor_client_roster', { p_search_ids: ids }),
    supabase.from('homes').select('id,search_id').in('search_id', ids),
  ]);
  if (searchError) throw searchError;
  if (rosterError) throw rosterError;
  if (homeError) throw homeError;
  const homeIds = (homes || []).map((home) => home.id);
  let states = [];
  if (homeIds.length) {
    const result = await supabase.from('home_member_state').select('home_id,status,user_id').in('home_id', homeIds);
    if (result.error) throw result.error;
    states = result.data || [];
  }
  return (searches || []).map((search) => {
    const people = (roster || []).filter((person) => person.search_id === search.id);
    const clientHomes = (homes || []).filter((home) => home.search_id === search.id);
    const clientHomeIds = new Set(clientHomes.map((home) => home.id));
    const clientStates = states.filter((state) => clientHomeIds.has(state.home_id));
    const archived = new Set(clientHomes.filter((home) => {
      const homeStates = clientStates.filter((state) => state.home_id === home.id);
      return homeStates.length > 0 && homeStates.every((state) => state.status === 'Archived');
    }).map((home) => home.id));
    const tour = new Set(clientStates.filter((state) => state.status === 'Want to Tour').map((state) => state.home_id));
    return { ...search, people, activeCount: clientHomes.length - archived.size, wantToTourCount: tour.size };
  });
}

// Current buyers' priorities for searches this Realtor is on, without anyone's
// personal places. Until 2026-12-24-personal-places-privacy.sql is applied the
// function does not exist: read the rows directly, as before, and strip the
// places here on the server. (After it, that direct read returns nothing.)
const isMissingRealtorPriorities = (error) => error?.code === 'PGRST202' || error?.code === '42883';
async function getRealtorBuyerPriorities(supabase, searchIds) {
  let { data, error } = await supabase.rpc('resolve_realtor_buyer_priorities', { p_search_ids: searchIds });
  if (isMissingRealtorPriorities(error)) {
    ({ data, error } = await supabase.from('search_member_priorities').select('search_id,user_id,priorities').in('search_id', searchIds));
  }
  if (error) throw error;
  return (data || []).map((row) => ({ ...row, priorities: withoutPersonalPlaces(row.priorities) }));
}

export async function getRealtorSearchContext(supabase, userId, searchId) {
  const { data: membership, error: membershipError } = await supabase.from('search_members')
    .select('search_id').eq('search_id', searchId).eq('user_id', userId).eq('role', 'realtor').maybeSingle();
  if (membershipError) throw membershipError;
  if (!membership) return null;
  const { data: search, error: searchError } = await supabase.from('searches').select(SEARCH_SHARED_COLUMNS).eq('id', searchId).maybeSingle();
  if (searchError) throw searchError;
  if (!search) return null;
  const [{ data: people, error: rosterError }, priorityRows, homes] = await Promise.all([
    supabase.rpc('get_realtor_client_roster', { p_search_ids: [searchId] }),
    getRealtorBuyerPriorities(supabase, [searchId]),
    getHomesForUser(supabase, userId, searchId),
  ]);
  if (rosterError) throw rosterError;
  const homeIds = homes.map((home) => home.id);
  let states = [];
  if (homeIds.length) {
    const result = await supabase.from('home_member_state').select('home_id,user_id,status,toured_at,is_favorite,reaction,rejection_reason,ratings,checks').in('home_id', homeIds);
    if (result.error) throw result.error;
    states = result.data || [];
  }
  const suggestions = await getSuggestions(supabase, searchId);
  return { search, people: people || [], priorities: priorityRows, homes, states, suggestions, viewerId: userId };
}

export async function getSuggestions(supabase, searchId) {
  // My Homes loads this on every visit: an embedded optional column missing
  // from the database must not take the page down (PostgREST reports it as
  // 42703 "column homes_1.laundry_location does not exist").
  const { data: rows, error } = await withOptionalHomeColumns((columns) => supabase.from('realtor_suggestions')
    .select(`id,search_id,home_id,suggested_by,suggested_by_display_name,status,promoted_by,promoted_at,created_at,homes(${columns})`)
    .eq('search_id', searchId).order('created_at', { ascending: false }));
  if (error) throw error;
  const ids = (rows || []).map((row) => row.id);
  let dispositions = [];
  if (ids.length) {
    const result = await supabase.from('suggestion_dispositions').select('suggestion_id,user_id,reasons,other_text,updated_at').in('suggestion_id', ids);
    if (result.error) throw result.error;
    dispositions = result.data || [];
  }
  return (rows || []).map((row) => ({
    id: row.id, searchId: row.search_id, homeId: row.home_id, suggestedBy: row.suggested_by,
    suggestedByName: row.suggested_by_display_name, status: row.status,
    promotedBy: row.promoted_by, promotedAt: row.promoted_at, createdAt: row.created_at,
    home: rowToHomeWithOwner(row.homes),
    dispositions: dispositions.filter((item) => item.suggestion_id === row.id).map((item) => ({
      userId: item.user_id, reasons: item.reasons || [], otherText: item.other_text || '', updatedAt: item.updated_at,
    })),
  }));
}

export async function createRealtorSuggestion(supabase, searchId, home) {
  const { data, error } = await supabase.rpc('create_realtor_suggestion', { p_search_id: searchId, p_home: home });
  if (error) throw error;
  return data?.[0];
}

export async function dismissSuggestion(supabase, suggestionId, reasons = [], otherText = '') {
  const { data, error } = await supabase.rpc('dismiss_realtor_suggestion', { p_suggestion_id: suggestionId, p_reasons: reasons, p_other_text: otherText });
  if (error) throw error;
  return data;
}

export async function promoteSuggestion(supabase, suggestionId) {
  const { data, error } = await supabase.rpc('promote_realtor_suggestion', { p_suggestion_id: suggestionId });
  if (error) throw error;
  return data;
}

export async function getRealtorContributions(supabase, searchId, homeId) {
  const [{ data: notes, error: noteError }, { data: tours, error: tourError }] = await Promise.all([
    supabase.from('realtor_notes').select('id,author_id,author_display_name,content,created_at,updated_at').eq('search_id', searchId).eq('home_id', homeId).order('created_at'),
    supabase.from('tour_suggestions').select('id,suggested_by,suggested_by_display_name,created_at').eq('search_id', searchId).eq('home_id', homeId).order('created_at'),
  ]);
  if (noteError) throw noteError;
  if (tourError) throw tourError;
  return { notes: notes || [], tours: tours || [] };
}

export async function saveRealtorNote(supabase, searchId, homeId, content) {
  const { data, error } = await supabase.rpc('save_realtor_note', { p_search_id: searchId, p_home_id: homeId, p_content: content });
  if (error) throw error;
  return data;
}

export async function deleteRealtorNote(supabase, noteId) {
  const { data, error } = await supabase.rpc('delete_realtor_note', { p_note_id: noteId });
  if (error) throw error;
  return data;
}

export async function suggestHomeTour(supabase, searchId, homeId) {
  const { data, error } = await supabase.rpc('suggest_home_tour', { p_search_id: searchId, p_home_id: homeId });
  if (error) throw error;
  return data;
}

/* -------------------------------- priorities -------------------------------- */

// Resolves priorities for (current search, current user):
// A missing caller-owned row is neutral; legacy searches.priorities is never
// read or treated as authoritative.
export async function resolvePriorities(supabase, search, userId) {
  if (!search) return defaultPriorities();

  const { data: memberRow, error } = await supabase
    .from('search_member_priorities').select('priorities').eq('search_id', search.id).eq('user_id', userId).maybeSingle();
  if (error) throw error;

  return memberRow?.priorities || defaultPriorities();
}

// The RPC verifies search access and projects protected participant priorities
// to tier-free shared-fact booleans inside Postgres. Neither this resolver nor
// any client component can receive the underlying co-buyer priority document.
export async function resolveSharedFactPriorityAwareness(supabase, search) {
  if (!search) return {};
  const { data, error } = await supabase.rpc('resolve_shared_fact_priority_awareness', {
    p_search_id: search.id,
  });
  if (error) throw error;
  return deriveSharedFactPriorityAwareness(data || []);
}

// Compare's only bridge to another participant's protected priorities and
// evaluation state. The SECURITY DEFINER RPC calculates Match independently
// in Postgres and projects only sanitized display results; raw priorities,
// tiers, checks, and ratings never cross into application code.
export async function resolveCoBuyerComparePerspectives(supabase, search, homeIds) {
  if (!search || !homeIds.length) return new Map();
  const { data, error } = await supabase.rpc('resolve_cobuyer_compare_perspectives', {
    p_search_id: search.id,
    p_home_ids: homeIds,
  });
  if (error) throw error;
  return new Map((data || []).map((row) => [row.home_id, {
    match: row.selected_count > 0 ? {
      pct: row.pct,
      evaluatedCount: row.evaluated_count,
      selectedCount: row.selected_count,
    } : null,
    overallFeeling: row.overall_feeling || 0,
    differentTakes: row.different_takes || [],
  }]));
}

// Read-only, search-scoped collaboration context. The RPC verifies that the
// caller belongs to the search and returns only the other current participant's
// search preferences; writes remain own-row-only. Their personal places are
// private: neither the places nor the older copy inside a saved priorities
// document is ever returned, whichever version of the RPC answers.
export async function resolveCollaboratorSearchContext(supabase, search) {
  if (!search) return null;
  const { data, error } = await supabase.rpc('resolve_collaborator_search_context', { p_search_id: search.id });
  if (error) throw error;
  const row = data?.[0];
  return row ? { priorities: withoutPersonalPlaces(row.priorities), homeStates: row.home_states || [], displayName: row.display_name || null } : null;
}

// Saves priorities only to the authenticated participant's row, for owners
// and co-buyers alike.
export async function savePriorities(supabase, search, userId, priorities) {
  const savedPriorities = prioritiesForExplicitSave(priorities);
  const { error } = await supabase.from('search_member_priorities')
    .upsert({ search_id: search.id, user_id: userId, priorities: savedPriorities }, { onConflict: 'search_id,user_id' });
  if (error) throw error;
}

/* -------------------------- private commute data -------------------------- */

function rowToCommuteDestination(row) {
  return {
    id: row.id,
    createdAt: row.created_at || null,
    label: row.label,
    address: row.address,
    maxDriveMinutes: row.max_drive_minutes,
    latitude: row.latitude == null ? null : Number(row.latitude),
    longitude: row.longitude == null ? null : Number(row.longitude),
    coordinateAddressFingerprint: row.coordinate_address_fingerprint,
    coordinateStatus: row.coordinate_status,
  };
}

// RLS additionally enforces user_id = auth.uid(); this explicit filter makes
// the participant boundary obvious and limits every normal query by design.
export async function getCommuteDestinations(supabase, searchId, userId) {
  const { data, error } = await supabase.from('commute_destinations').select('*')
    .eq('search_id', searchId).eq('user_id', userId).order('created_at');
  if (error) throw error;
  return (data || []).map(rowToCommuteDestination);
}

export async function createCommuteDestination(supabase, searchId, userId, destination) {
  const { data, error } = await supabase.from('commute_destinations').insert({
    search_id: searchId, user_id: userId, label: destination.label.trim(),
    address: destination.address.trim(), max_drive_minutes: destination.maxDriveMinutes,
  }).select().single();
  if (error) throw error;
  return rowToCommuteDestination(data);
}

export async function updateCommuteDestination(supabase, id, changes) {
  const row = {};
  if (changes.label !== undefined) row.label = changes.label.trim();
  if (changes.address !== undefined) row.address = changes.address.trim();
  if (changes.maxDriveMinutes !== undefined) row.max_drive_minutes = changes.maxDriveMinutes;
  const { data, error } = await supabase.from('commute_destinations').update(row).eq('id', id).select().single();
  if (error) throw error;
  return rowToCommuteDestination(data);
}

export async function deleteCommuteDestination(supabase, id) {
  const { error } = await supabase.from('commute_destinations').delete().eq('id', id);
  if (error) throw error;
}

/* -------------------------------- home state -------------------------------- */

// Personal, per-user fields. Everything else on a home (address, price,
// facts, enrichment, Pros/Cons/Notes) stays shared and untouched by any of this.
export const PERSONAL_FIELDS = ['status', 'touredAt', 'isFavorite', 'reaction', 'rejectionReason', 'ratings', 'checks'];

// Everything that belongs to the shared home record. Keeping this list beside
// the persistence helpers lets callers distinguish a personal-only edit from a
// real property edit without duplicating storage knowledge in UI components.
export const SHARED_FIELDS = [
  'address', 'crossroads', 'listingUrl', 'photoUrl', 'price', 'estMonthly', 'sqft',
  'beds', 'baths', 'lotSize', 'garageSpaces', 'yearBuilt', 'daysOnMarket',
  'homeLayout', 'homeCondition', 'primaryBedroomLocation', 'secondaryBedroomLocation',
  'notes', 'pros', 'cons', 'latitude', 'longitude', 'coordinateAddressFingerprint',
  'coordinateStatus', 'coordinateSource', 'hoaFeeMonthly',
  'propertyTaxAnnual', 'propertyTaxYear', 'basementNotes',
  'schoolsNotes', 'conditionNotes',
  'propertyType', 'availableOn', 'petsAllowed', 'utilitiesIncluded', 'inUnitLaundry',
  'propertyName', 'selectedFloorPlanName', 'selectedUnitLabel',
  'listingId', 'heating', 'cooling', 'exterior', 'roof', 'garageType', 'basementStyle', 'basementCondition',
  'schoolDistrict', 'elementarySchool', 'middleSchool', 'highSchool', 'laundryLocation', 'hasHoa',
];

function emptyPersonalState() {
  return { status: 'Saved', touredAt: null, isFavorite: false, reaction: null, rejectionReason: '', ratings: {}, checks: {} };
}

// Resolves personal lifecycle/evaluation state from the caller-owned row.
// Unexpected absence is neutral and never falls back to legacy homes fields.
export function resolvePersonalState(home, memberStateRow, userId) {
  if (memberStateRow) {
    return {
      status: memberStateRow.status || 'Saved',
      touredAt: memberStateRow.toured_at || null,
      isFavorite: Boolean(memberStateRow.is_favorite),
      reaction: memberStateRow.reaction || null,
      rejectionReason: memberStateRow.rejection_reason || '',
      ratings: memberStateRow.ratings || {},
      checks: memberStateRow.checks || {},
    };
  }
  return emptyPersonalState();
}

// Fetches every home in a search, with each home's PERSONAL fields already
// resolved for the current user — so every existing component (HomesBoard,
// HomeCard, matching.js, etc.) keeps reading home.status/reaction/ratings/
// checks exactly as it always has, with zero changes needed for reading.
// `homeId` narrows the read to one home of the search (the home overlay); the
// search constraint and RLS still apply, so a guessed id returns nothing.
export async function getHomesForUser(supabase, userId, searchId, { homeId = null } = {}) {
  const one = (query) => (homeId ? query.eq('id', homeId) : query);
  // An optional (non-Match) column whose migration isn't applied yet: read without it.
  let { data: rows, error } = await withOptionalHomeColumns((columns) => one(supabase
    .from('homes').select(columns).eq('search_id', searchId).eq('suggestion_staged', false)).order('created_at', { ascending: true }));
  // Repository merge precedes the manual production migration. Retry only the
  // recognizable missing-column response so the dormant release works on both schemas.
  if (isPrePassBSchemaError(error)) ({ data: rows, error } = await one(supabase
    .from('homes').select(HOME_SHARED_COLUMNS_PRE_PASS_B).eq('search_id', searchId)).order('created_at', { ascending: true }));
  if (error) throw error;

  const homes = (rows || []).map((row) => ({ ...rowToHomeWithOwner(row) }));
  const homeIds = homes.map((h) => h.id);

  let stateRows = [];
  if (homeIds.length) {
    const { data, error: stateError } = await supabase
      .from('home_member_state').select('home_id,status,toured_at,is_favorite,reaction,rejection_reason,ratings,checks,updated_at').eq('user_id', userId).in('home_id', homeIds);
    if (stateError) throw stateError;
    stateRows = data || [];
  }
  const stateByHomeId = new Map(stateRows.map((r) => [r.home_id, r]));

  let provenance = [];
  if (homeIds.length) {
    const result = await supabase.from('realtor_suggestions').select('home_id,suggested_by_display_name').eq('status', 'accepted').in('home_id', homeIds);
    if (!result.error) provenance = result.data || [];
  }
  const provenanceByHome = new Map(provenance.map((row) => [row.home_id, row.suggested_by_display_name]));
  // personalUpdatedAt: when this person's state row was last written (null:
  // no row yet). Lets a client tell a cached read from its own newer save
  // (src/lib/confirmedHomeSaves.js).
  return homes.map((home) => ({
    ...home, suggestedBy: provenanceByHome.get(home.id) || null, ...resolvePersonalState(home, stateByHomeId.get(home.id), userId),
    personalUpdatedAt: stateByHomeId.get(home.id)?.updated_at || null,
  }));
}

// Saves shared/objective fields to homes and the caller's personal fields to
// home_member_state. The same storage split applies to solo owners and every
// collaborative participant.
function personalStateFromHome(home) {
  return {
    status: home.status,
    touredAt: home.touredAt || null,
    isFavorite: Boolean(home.isFavorite),
    reaction: home.reaction,
    rejectionReason: home.rejectionReason,
    ratings: home.ratings,
    checks: home.checks,
  };
}

// Resolves with the row's updated_at as the database set it.
async function upsertPersonalState(supabase, homeId, userId, personal) {
  const { data, error } = await supabase.from('home_member_state').upsert({
    home_id: homeId,
    user_id: userId,
    status: personal.status,
    toured_at: personal.touredAt || null,
    is_favorite: Boolean(personal.isFavorite),
    reaction: personal.reaction,
    rejection_reason: personal.rejectionReason || '',
    ratings: personal.ratings || {},
    checks: personal.checks || {},
  }, { onConflict: 'home_id,user_id' }).select('updated_at').single();
  if (error) throw error;
  return data?.updated_at || null;
}

// True when an edit changes data owned by the shared homes row. Object/array
// fields are JSON-compatible, so structural comparison avoids treating a new
// array reference with identical values as a shared edit.
export function hasSharedHomeChanges(home, previousHome) {
  if (!home?.id || !previousHome) return true;
  return SHARED_FIELDS.some((field) => JSON.stringify(home[field] ?? null) !== JSON.stringify(previousHome[field] ?? null));
}

// The shared fields an edit changes, as a patch (for partial autosave).
export function sharedFieldChanges(home, previousHome) {
  return Object.fromEntries(SHARED_FIELDS
    .filter((field) => field in (home || {}) && JSON.stringify(home[field] ?? null) !== JSON.stringify(previousHome?.[field] ?? null))
    .map((field) => [field, home[field]]));
}

export async function saveHomePersonalAndShared(supabase, home, userId, searchId) {
  const sharedRow = homeToSharedRow(home, userId, searchId);
  // An existing home is an UPDATE of its shared facts, never an upsert. An
  // upsert is an INSERT … ON CONFLICT, and Postgres checks the INSERT policy
  // (only the person who added a home may insert it) even when the row already
  // exists — so a co-buyer could not save shared facts on a home the owner
  // added. The UPDATE policy already allows every decision-maker (owner and
  // co-buyers) and nobody else; the identity trigger keeps id, adder and search
  // unchangeable; personal state stays in the caller's own home_member_state row.
  const { id: homeId, user_id: _adder, search_id: _search, listing_import: _snapshot, ...sharedFacts } = sharedRow;
  // Actions a save names (filled / confirmed from the listing) are honoured only
  // when a home is added: they describe that Add Home session. An edit records
  // "entered" for what it changes, so an action left on an object by an earlier
  // save can never relabel a later change (5b passes confirmations explicitly).
  const actions = homeId ? {} : (home.attributionActions || {});
  // A new home's snapshot is checked before anything is written: every capture
  // must be about the address being saved, and the whole snapshot must fit.
  // Either refusal throws here, so no row is created (propertyEvidence.js).
  const newListingImport = homeId ? null
    : assertEvidenceFits(recordAttribution(assertSnapshotIdentity(home.listingImport || null, home.address), attributedChanges({}, home), { userId, actions }));
  // Only an optional (non-Match) column may be dropped, and only when the
  // database says it doesn't exist yet. The write failed as a whole, so
  // nothing was half-saved before this retry.
  const missing = [];
  const keep = ([key]) => !missing.includes(key);
  let savedShared;
  let sharedError;
  for (;;) {
    const columns = missing.length ? sharedColumnsWithout(missing) : HOME_SHARED_COLUMNS;
    if (homeId) {
      ({ data: savedShared, error: sharedError } = await updateSharedHomeGuarded(supabase, homeId, home, Object.fromEntries(Object.entries(sharedFacts).filter(keep)), columns, { userId, actions }));
    } else {
      // A new home: its snapshot (with the import's evidence) is written once,
      // here, with the author of every fact the saver supplied (propertyEvidence.js).
      ({ data: savedShared, error: sharedError } = await supabase.from('homes')
        .insert(Object.fromEntries(Object.entries({ ...sharedRow, listing_import: newListingImport }).filter(keep)))
        .select(columns).single());
    }
    const column = missingOptionalColumn(sharedError);
    if (!column || missing.includes(column)) break;
    missing.push(column);
  }
  // Never retry a write without the canonical shared-fact columns. That legacy
  // compatibility path reported success after silently dropping propertyType
  // (and the other Pass B facts), so the selection disappeared on reload. A
  // database missing the shipped migration must fail visibly instead.
  if (sharedError) throw sharedError;

  const savedHome = rowToHomeWithOwner(savedShared);

  const personal = personalStateFromHome(home);

  let personalUpdatedAt;
  try {
    personalUpdatedAt = await upsertPersonalState(supabase, savedHome.id, userId, personal);
  } catch (err) {
    // The shared `homes` row is already persisted at this point. Attach its id
    // so a caller retrying a brand-new home (whose local home.id is still
    // empty) can adopt it first — otherwise the retry's upsert has no id,
    // INSERTs a second row, and orphans this one instead of finishing it.
    err.partialHomeId = savedHome.id;
    throw err;
  }

  return { ...savedHome, ...personal, personalUpdatedAt };
}

// Autosave for shared facts (the home overlay): an UPDATE of exactly the
// columns this patch names, so a co-buyer's concurrent edit of a different
// fact is never overwritten by a stale copy of the whole row. Same UPDATE
// policy and column grants as saveHomePersonalAndShared; never an insert, never
// personal state. Returns the saved shared home (personal fields untouched).
//
// `expected` guards shared free text (notes / pros / cons) against a silent
// overwrite: { field: the value this editor last saw }. The write goes ahead
// only if each guarded column still holds that value (or already holds the
// value being written). Otherwise it throws SharedNotesConflictError with the
// current text and writes nothing. The check and the write are tied together
// by the row's updated_at (set by the homes_set_updated_at trigger on every
// update): the UPDATE matches only the version that was read, so a change
// landing in between makes it match no row, and the read is repeated.
// `unchanged` (Package 5b) guards a member's choice between sources or a
// confirmation: { field: the value they saw when choosing }. If any of those
// facts changed meanwhile (a co-buyer typed or chose), nothing is written and
// SharedFactChangedError carries the current values: a choice made on an old
// view never overwrites a newer one. Compared as stored facts (3 and '3' agree).
// `basis` (Package 5b review) names the property and the evidence the member
// chose on: { address, claim } (evidenceSupports). It is checked against the
// row as read, in the same updated_at-guarded loop: if the home's address now
// names another property, or this property's stored evidence no longer makes
// that claim (a co-buyer's view, a newer import), nothing is written and
// EvidenceBasisChangedError carries the current address and snapshot.
// An explicit choice or confirmation (chose_in_conflict,
// confirmed_from_listing) is recorded even when the value it keeps is the one
// already saved: the member's action is what is recorded.
export async function saveHomeSharedFields(supabase, homeId, patch, { expected = null, userId = null, actions = {}, unchanged = null, basis = null } = {}) {
  if (!homeId) throw new Error('Cannot autosave a home without an id.');
  const unknown = Object.keys(patch).filter((field) => !SHARED_FIELDS.includes(field));
  if (unknown.length) throw new Error(`Not shared home fields: ${unknown.join(', ')}`);
  const full = homeToSharedRow({ ...patch, id: homeId }, null, null);
  const row = Object.fromEntries(Object.keys(patch).map((field) => [sharedColumnFor(field), full[sharedColumnFor(field)]]));
  row.updated_at = full.updated_at;
  const guarded = expected ? Object.keys(expected).filter((field) => field in patch) : [];
  // Who changed a shared fact is recorded in the same UPDATE as the fact
  // (homes.listing_import.evidence.attribution, propertyEvidence.js), so the two
  // can never diverge through this path. Without a signed-in author, or for
  // fields that carry no author (notes, photo), nothing extra is read or written.
  const attributed = userId ? Object.keys(patch).filter((field) => ATTRIBUTED_FIELDS.includes(field)) : [];
  const held = unchanged ? Object.keys(unchanged).filter((field) => SHARED_FIELDS.includes(field)) : [];
  const based = basis && typeof basis === 'object' ? ['address', ...evidenceBasisFields(basis.claim)] : [];
  if (!guarded.length && !attributed.length && !held.length && !based.length) {
    const { data, error } = await supabase.from('homes').update(row).eq('id', homeId).select('id,updated_at').single();
    if (error) throw error;
    return data;
  }
  const columns = [...new Set([...guarded, ...attributed, ...held, ...based].map(sharedColumnFor))];
  const readsSnapshot = attributed.length || based.length;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const { data: current, error: readError } = await supabase.from('homes')
      .select(['id', 'updated_at', ...(readsSnapshot ? ['listing_import'] : []), ...columns].join(',')).eq('id', homeId).single();
    if (readError) throw readError;
    const text = (value) => value ?? '';
    const changed = guarded.filter((field) => {
      const now = text(current[sharedColumnFor(field)]);
      return now !== text(expected[field]) && now !== text(row[sharedColumnFor(field)]);
    });
    if (changed.length) throw new SharedNotesConflictError(Object.fromEntries(changed.map((field) => [field, text(current[sharedColumnFor(field)])])));
    if (held.length) {
      const now = homeValuesFromColumns(current, held);
      const moved = held.filter((field) => !sameStoredFact(now[field], unchanged[field]));
      if (moved.length) throw new SharedFactChangedError(Object.fromEntries(moved.map((field) => [field, now[field] ?? null])));
    }
    if (based.length) {
      const home = rowToHomeWithOwner(current);
      const reason = !sameProperty(home.address, basis.address) ? 'property' : !evidenceBasisHolds(home, basis.claim) ? 'evidence' : null;
      if (reason) throw new EvidenceBasisChangedError(reason, { address: home.address, listingImport: home.listingImport });
    }
    const write = { ...row };
    if (attributed.length) {
      const before = homeValuesFromColumns(current, attributed);
      const changes = attributedChanges(before, Object.fromEntries(attributed.map((field) => [field, patch[field]])));
      // The member's explicit action is recorded even for the value already saved.
      for (const field of attributed) {
        if (EXPLICIT_ACTIONS.has(actions?.[field]) && !isBlankValue(patch[field])) changes[field] = patch[field];
      }
      const listingImport = recordAttribution(current.listing_import ?? null, changes, { userId, actions });
      if (JSON.stringify(listingImport ?? null) !== JSON.stringify(current.listing_import ?? null)) write.listing_import = assertEvidenceFits(listingImport);
    }
    // When the snapshot changed, it comes back too, so the open home shows the
    // recorded author without a reload.
    const { data, error } = await supabase.from('homes').update(write).eq('id', homeId).eq('updated_at', current.updated_at)
      .select(`id,updated_at${'listing_import' in write ? ',listing_import' : ''}`).maybeSingle();
    if (error) throw error;
    if (data) return data;
    const refused = await guardedNoRowError(supabase, homeId, current.updated_at);
    if (refused) throw refused;
  }
  // Four other writes landed between our read and write: report it as a
  // failed save (Retry), never as a conflict and never as saved.
  throw new Error(HOME_BUSY_MESSAGE);
}

const HOME_BUSY_MESSAGE = 'This home is being edited right now. Try again.';

// A guarded UPDATE matched no row. Either someone saved in between (the row's
// version moved: read again and retry), or the write was refused or the home
// is gone. A refusal must read as a refusal, as an unguarded write's would,
// never as "being edited" and never as saved. Returns the error, or null to retry.
async function guardedNoRowError(supabase, homeId, readUpdatedAt) {
  const { data: now, error } = await supabase.from('homes').select('id,updated_at').eq('id', homeId).maybeSingle();
  if (error) return error;
  if (!now) return { code: 'PGRST116', message: 'The home is not available to this account (expected one row, got 0).' };
  if (now.updated_at === readUpdatedAt) return { code: '42501', message: 'This account cannot edit this home: the change was refused by row-level security (expected one row, got 0).' };
  return null;
}

// Home-shaped values for `fields`, read from a partial homes row.
function homeValuesFromColumns(row, fields) {
  const home = rowToHomeWithOwner(row);
  return Object.fromEntries(fields.map((field) => [field, home[field]]));
}

// The full-row edit (Edit Home, Home Details): every shared fact the editor
// holds, as before (last write wins for the facts themselves), but
//  - the listing snapshot is never written from the editor's copy. A stale copy
//    can no longer erase evidence or attribution saved since it was read. Only
//    a newer import is merged in (mergeListingImport), keeping what is stored;
//  - the author of each fact this save changes is recorded in the same UPDATE;
//  - the UPDATE matches only the version that was read (updated_at), so the
//    snapshot merge is never computed from an old read. A lost race re-reads.
// Returns { data, error } like a PostgREST call, so the caller's
// missing-optional-column retry works unchanged.
async function updateSharedHomeGuarded(supabase, homeId, home, facts, columns, { userId, actions }) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const { data: current, error: readError } = await supabase.from('homes').select(columns).eq('id', homeId).single();
    if (readError) return { data: null, error: readError };
    const stored = current.listing_import ?? null;
    let listingImport;
    try {
      // A newer snapshot must be about the address this save gives the home;
      // stored evidence for an earlier address is kept (read per address,
      // evidenceForAddress). The result must fit, or nothing is written.
      listingImport = mergeListingImport(stored, home.listingImport || null, { address: home.address ?? current.address });
      listingImport = recordAttribution(listingImport, attributedChanges(rowToHomeWithOwner(current), home), { userId, actions });
      if (JSON.stringify(listingImport ?? null) !== JSON.stringify(stored)) assertEvidenceFits(listingImport);
    } catch (refused) {
      return { data: null, error: refused };
    }
    const write = { ...facts };
    if (JSON.stringify(listingImport ?? null) !== JSON.stringify(stored)) write.listing_import = listingImport;
    const { data, error } = await supabase.from('homes').update(write).eq('id', homeId).eq('updated_at', current.updated_at).select(columns).maybeSingle();
    if (error) return { data: null, error };
    if (data) return { data, error: null };
    const refused = await guardedNoRowError(supabase, homeId, current.updated_at);
    if (refused) return { data: null, error: refused };
  }
  return { data: null, error: new Error(HOME_BUSY_MESSAGE) };
}

/**
 * Adds one evidence capture to a saved home's snapshot (Package 5a). The capture
 * must be about this home's own property (strict address identity), and the
 * result must fit the size limit; otherwise it throws and writes nothing.
 * Only `listing_import` is written, guarded by updated_at like the autosave, so
 * two members adding evidence at once both keep theirs.
 * @returns {Promise<{ id: string, updatedAt: string, listingImport: object }>}
 */
export async function appendListingEvidence(supabase, homeId, entry) {
  if (!homeId) throw new Error('Cannot add evidence to a home without an id.');
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const { data: current, error: readError } = await supabase.from('homes').select('id,updated_at,address,listing_import').eq('id', homeId).single();
    if (readError) throw readError;
    const listingImport = appendCapture(current.listing_import ?? null, entry, { homeAddress: current.address });
    const { data, error } = await supabase.from('homes')
      .update({ listing_import: listingImport, updated_at: new Date().toISOString() })
      .eq('id', homeId).eq('updated_at', current.updated_at).select('id,updated_at,listing_import').maybeSingle();
    if (error) throw error;
    if (data) return { id: data.id, updatedAt: data.updated_at, listingImport: data.listing_import };
    const refused = await guardedNoRowError(supabase, homeId, current.updated_at);
    if (refused) throw refused;
  }
  throw new Error(HOME_BUSY_MESSAGE);
}

const EXPLICIT_ACTIONS = new Set([ATTRIBUTION_ACTIONS.CHOSE_IN_CONFLICT, ATTRIBUTION_ACTIONS.CONFIRMED_FROM_LISTING]);

export const EVIDENCE_BASIS_CHANGED = 'FLH_EVIDENCE_BASIS_CHANGED';
export class EvidenceBasisChangedError extends Error {
  constructor(reason, current) {
    super(reason === 'property'
      ? 'This home now names a different property. Nothing was saved.'
      : 'This home’s listing evidence changed while you were choosing. Nothing was saved.');
    this.code = EVIDENCE_BASIS_CHANGED;
    this.reason = reason; // 'property' | 'evidence'
    // { address, listingImport } as saved now, so the view can show them.
    this.current = current;
  }
}

// Shared free text guarded by saveHomeSharedFields' `expected`.
export const SHARED_NOTE_FIELDS = Object.freeze(['notes', 'pros', 'cons']);
export const SHARED_NOTES_CONFLICT = 'FLH_SHARED_NOTES_CONFLICT';
export const SHARED_FACT_CHANGED = 'FLH_SHARED_FACT_CHANGED';
export class SharedFactChangedError extends Error {
  constructor(current) {
    super('Someone else changed this detail while you were choosing.');
    this.code = SHARED_FACT_CHANGED;
    // { field: the value saved now }, for each fact that moved underneath.
    this.current = current;
  }
}
// Booleans stay booleans (false is an answer); blanks and empty lists agree.
const sameStoredFact = (a, b) => (isBlankValue(a) && isBlankValue(b)) || (!isBlankValue(a) && !isBlankValue(b) && sameValue(a, b));

export class SharedNotesConflictError extends Error {
  constructor(current) {
    super('Someone else changed these notes.');
    this.code = SHARED_NOTES_CONFLICT;
    // { field: the text saved now }, for each field that changed underneath.
    this.current = current;
  }
}

const SHARED_COLUMN_EXCEPTIONS = Object.freeze({ schoolDistrict: 'school_district_name' });
export function sharedColumnFor(field) {
  return SHARED_COLUMN_EXCEPTIONS[field] || field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

// Personal lifecycle/evaluation actions always touch only the authenticated
// participant's state row, never the shared homes row.
// Match Reveal (docs/match-reveal.md): records that this buyer's one-time reveal
// for a home has been shown, and says whether this call was the one that did
// it. Called only after a save that crossed the threshold, and BEFORE the
// reveal is shown, so a repeat, a second tab or a reload never shows it twice.
// `token` is this crossing's own id: when the network drops the request or its
// response, the claim is retried with the same token, and the server answers
// true again only if that very claim was the one recorded. A definite answer
// (false, no permission, migration not applied) is never retried, and nothing
// here ever throws into the save path.
export async function claimMatchReveal(supabase, homeId, { token, attempts = 3, retryDelayMs = 400 } = {}) {
  if (!token) return false;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    let result;
    try {
      result = await supabase.rpc('claim_match_reveal', { p_home_id: homeId, p_token: token });
    } catch {
      result = { error: { transient: true } };
    }
    const { data, error } = result || {};
    // PostgREST returns a scalar boolean as `true`; tolerate a one-row array too.
    if (!error) return (Array.isArray(data) ? data[0] : data) === true;
    // Only a network-level failure (no Postgres / PostgREST code, no HTTP status) is worth another try.
    const transient = error.transient || (!error.code && !error.status);
    if (!transient || attempt === attempts - 1) return false;
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs * 2 ** attempt));
  }
  return false;
}

export async function saveHomePersonalState(supabase, home, userId, searchId) {
  if (!home.id) throw new Error('Cannot save personal state for a home without an id.');

  const personal = personalStateFromHome(home);
  const personalUpdatedAt = await upsertPersonalState(supabase, home.id, userId, personal);
  return { ...home, ...personal, personalUpdatedAt };
}

/* -------------------------------- archive -------------------------------- */

// Every accepted participant in a search: the owner plus every active member.
export async function getSearchParticipantIds(supabase, search) {
  const { data, error } = await supabase.from('search_members').select('user_id').eq('search_id', search.id).eq('role', 'co_buyer');
  if (error) throw error;
  return [search.user_id, ...(data || []).map((m) => m.user_id)];
}

// For a collaborative search, fetches only the four approved co-buyer/global
// lifecycle conclusions. Raw participant identities, statuses, tour timestamps,
// and favorite rows never enter application code.
export async function getParticipantStatusesForHomes(supabase, search, homes) {
  const homeIds = homes.map((h) => h.id);
  if (!homeIds.length) return new Map();

  const participantIds = await getSearchParticipantIds(supabase, search);
  if (participantIds.length <= 1) return new Map();

  const { data: stateRows, error } = await supabase.rpc('resolve_cobuyer_lifecycle_signals', {
    p_search_id: search.id,
    p_home_ids: homeIds,
  });
  if (error) throw error;
  return new Map((stateRows || []).map((row) => [row.home_id, {
    coBuyerWantsToTour: Boolean(row.co_buyer_wants_to_tour),
    coBuyerFavorited: Boolean(row.co_buyer_favorited),
    coBuyerArchived: Boolean(row.co_buyer_archived),
    allParticipantsArchived: Boolean(row.all_participants_archived),
  }]));
}

// A shared home is archived only when EVERY active participant (owner + all
// accepted members) has personally archived it. One shared definition, used
// everywhere "is this home fully archived?" matters — never duplicated.
export function isGloballyArchived(perParticipantStatuses) {
  return perParticipantStatuses.length > 0 && perParticipantStatuses.every((s) => s === 'Archived');
}

// For the current user's view of a home: are there OTHER participants who
// have archived it while the current user has not? Returns the count (for
// "Archived by 1 other" style copy) or null if there's nothing to show.
export function coBuyerArchivedSignal(currentUserStatus, otherParticipantStatuses) {
  if (currentUserStatus === 'Archived') return null;
  const archivedOthers = otherParticipantStatuses.filter((s) => s === 'Archived').length;
  return archivedOthers > 0 ? archivedOthers : null;
}

// "The house is ours. The opinion is mine." This is the single presentation
// derivation for the narrow Favorite/Archive signals collaborators may see.
// It never combines ownership or mutates either participant's state.
export function deriveCoBuyerPersonalSignals(currentUserState, otherParticipantStates = []) {
  const currentUserFavorited = Boolean(currentUserState.isFavorite);
  const coBuyerFavorited = otherParticipantStates.some((state) => Boolean(state.isFavorite));
  const currentUserArchived = currentUserState.status === 'Archived';
  const coBuyerArchived = otherParticipantStates.some((state) => state.status === 'Archived');
  const coBuyerArchivedCount = coBuyerArchivedSignal(
    currentUserState.status,
    otherParticipantStates.map((state) => state.status),
  );
  const globallyArchived = isGloballyArchived([
    currentUserState.status,
    ...otherParticipantStates.map((state) => state.status),
  ]);

  let favoriteLabel = null;
  if (currentUserFavorited && coBuyerFavorited) favoriteLabel = 'You both favorited this';
  else if (coBuyerFavorited) favoriteLabel = 'Favorited by Co-Buyer';

  return {
    currentUserFavorited,
    coBuyerFavorited,
    favoriteLabel,
    currentUserArchived,
    coBuyerArchived,
    globallyArchived,
    coBuyerArchivedCount,
  };
}

export function addCoBuyerPersonalSignals(homes, personalStatesByHome, currentUserId) {
  return homes.map((home) => {
    const signal = personalStatesByHome.get(home.id);
    if (!signal) return home;
    const currentUserFavorited = Boolean(home.isFavorite);
    let favoriteLabel = null;
    if (currentUserFavorited && signal.coBuyerFavorited) favoriteLabel = 'You both favorited this';
    else if (signal.coBuyerFavorited) favoriteLabel = 'Favorited by Co-Buyer';
    return {
      ...home,
      isCollaborative: true,
      currentUserFavorited,
      coBuyerFavorited: signal.coBuyerFavorited,
      favoriteLabel,
      currentUserArchived: home.status === 'Archived',
      coBuyerArchived: signal.coBuyerArchived,
      globallyArchived: signal.allParticipantsArchived,
      coBuyerArchivedCount: home.status !== 'Archived' && signal.coBuyerArchived ? 1 : null,
      coBuyerWantsToTour: signal.coBuyerWantsToTour,
    };
  });
}

/* ---------------------------- Want to Tour agenda ---------------------------- */

// Want to Tour remains a personal lifecycle choice, but a collaborative search's
// agenda is the union of both participants' choices. Keep this derivation beside
// the other participant-state helpers so pages never have to reinterpret another
// person's full home state (ratings, reaction, checks, etc.).
export function deriveWantToTourState(currentUserState, otherParticipantStates = []) {
  const current = typeof currentUserState === 'string' ? { status: currentUserState } : currentUserState;
  const others = otherParticipantStates.map((state) => typeof state === 'string' ? { status: state } : state);
  const currentUserWantsToTour = hasOutstandingWantToTour(current);
  const coBuyerWantsToTour = others.some(hasOutstandingWantToTour);
  const householdWantsToTour = currentUserWantsToTour || coBuyerWantsToTour;

  let wantToTourLabel = null;
  if (currentUserWantsToTour && coBuyerWantsToTour) wantToTourLabel = 'You both want to tour';
  else if (currentUserWantsToTour) wantToTourLabel = 'You want to tour';
  else if (coBuyerWantsToTour) wantToTourLabel = 'Co-Buyer wants to tour';

  return { currentUserWantsToTour, coBuyerWantsToTour, householdWantsToTour, wantToTourLabel };
}

/* -------------------------------- invitations -------------------------------- */

// Invite creation needs no RPC — the owner already has direct INSERT rights
// via the existing Phase A policy. Email is normalized so a later
// case-difference doesn't accidentally block acceptance.
export async function createInvitation(supabase, searchId, invitedBy, invitedEmail, relationshipType = 'co_buyer') {
  if (!['co_buyer', 'realtor'].includes(relationshipType)) throw new Error('Invalid invitation relationship.');
  const { data, error } = await supabase.from('search_invitations').insert({
    search_id: searchId,
    invited_by: invitedBy,
    invited_email: invitedEmail.trim().toLowerCase(),
    relationship_type: relationshipType,
  }).select().single();
  if (error) throw error;
  return data;
}

// Who is already in this search, for the owner (Onboarding V2 Step 3). Reads
// only what the existing owner policies allow: member roles on their own
// search, and the co-buyer's display name through the existing
// collaborator-context RPC. Invitations are managed in My Search, not here.
export async function getSearchPeopleRows(supabase, search) {
  const { data: members, error } = await supabase.from('search_members').select('role').eq('search_id', search.id);
  if (error) throw error;
  const coBuyerName = (members || []).some((member) => member.role === 'co_buyer')
    ? (await resolveCollaboratorSearchContext(supabase, search).catch(() => null))?.displayName || null
    : null;
  return { members: members || [], coBuyerName };
}

/* ------------------------ Your People (buyer side) ------------------------ */
// Every function below is a SECURITY DEFINER RPC that checks, in the
// database, that the caller is a current owner or co-buyer of the search (or
// the addressee of a connection request). The app never decides who may
// manage a Realtor (2026-10-15-buyer-realtor-management.sql).

// A scalar RPC result: PostgREST returns the value itself.
const scalarResult = (data) => {
  const value = Array.isArray(data) ? data[0] : data;
  return value && typeof value === 'object' ? Object.values(value)[0] : value;
};

const rpcRows = async (supabase, fn, args) => {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return data || [];
};

// The people in this search (owner, co-buyers, Realtors) with display names.
export async function getSearchPeople(supabase, searchId) {
  return (await rpcRows(supabase, 'get_search_people', { p_search_id: searchId })).map((row) => ({
    userId: row.user_id, role: row.role, displayName: row.display_name, isYou: Boolean(row.is_you), joinedAt: row.joined_at,
  }));
}

export async function listRealtorInvitations(supabase, searchId) {
  return (await rpcRows(supabase, 'list_search_realtor_invitations', { p_search_id: searchId })).map((row) => ({
    id: row.invitation_id, direction: row.direction, email: row.invited_email, inviterName: row.inviter_name,
    status: row.status, createdAt: row.created_at, expiresAt: row.expires_at, token: row.token || null,
  }));
}

// The owner's co-buyer links still waiting for an answer, in the same shape. RLS
// lets only a search's owner read its invitations, so a co-buyer gets none.
export async function listCoBuyerInvitations(supabase, searchId) {
  const { data, error } = await supabase.from('search_invitations').select('id,invited_email,status,expires_at,created_at,token')
    .eq('search_id', searchId).eq('relationship_type', 'co_buyer').eq('status', 'pending').gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []).map((row) => ({ id: row.id, direction: 'buyer_to_co_buyer', email: row.invited_email, status: row.status, createdAt: row.created_at, expiresAt: row.expires_at, token: row.token }));
}

// Either buyer may invite a Realtor to the search they are using. Returns the
// pending invitation for that email if one already exists.
export async function createRealtorInvitation(supabase, searchId, invitedEmail) {
  const [row] = await rpcRows(supabase, 'create_search_realtor_invitation', { p_search_id: searchId, p_invited_email: invitedEmail.trim().toLowerCase() });
  return row ? { id: row.invitation_id, token: row.token, expiresAt: row.expires_at, reused: Boolean(row.reused) } : null;
}

// 'revoked' | 'already_revoked' | 'already_accepted'.
export async function revokeInvitation(supabase, invitationId) {
  const { data, error } = await supabase.rpc('revoke_search_invitation', { p_invitation_id: invitationId });
  if (error) throw error;
  return scalarResult(data);
}

// 'removed' | 'not_connected'. Pending suggestions are withdrawn by the
// database (2026-10-12 trigger); accepted homes stay.
export async function removeRealtor(supabase, searchId, realtorId) {
  const { data, error } = await supabase.rpc('remove_search_realtor', { p_search_id: searchId, p_realtor_id: realtorId });
  if (error) throw error;
  return scalarResult(data);
}

// The search a Realtor's connection request would connect to for the caller,
// resolved by the database: { searchId, role, partnerName, homeCount } or
// { reason } ('active_search_unavailable' | 'no_search') when there is no safe
// target. Never a fallback to some other search.
export async function getRealtorConnectionTarget(supabase) {
  const [row] = await rpcRows(supabase, 'get_realtor_connection_target', {});
  if (!row) return { reason: 'unknown' };
  if (!row.search_id) return { reason: row.reason || 'unknown' };
  return { searchId: row.search_id, role: row.role, partnerName: row.partner_name || null, homeCount: row.home_count ?? 0 };
}

// A buyer approving a Realtor's connection request for the search they are
// actually using (re-resolved and verified in the database), never "the search
// they own".
export async function approveRealtorConnection(supabase, token, searchId) {
  const [row] = await rpcRows(supabase, 'approve_realtor_connection', { p_token: token, p_search_id: searchId });
  return row || { success: false, reason: 'unknown', search_id: null };
}

export async function createBuyerInvitation(supabase, invitedEmail) {
  const { data, error } = await supabase.rpc('create_buyer_invitation', { p_invited_email: invitedEmail.trim().toLowerCase() });
  if (error) throw error;
  return data?.[0];
}

// Realtor Home option 1 ("Connect with a buyer who already uses FLH"). Unlike
// createBuyerInvitation, this never creates a prospective_searches draft —
// there is nothing to confirm, since the buyer already has their own search
// and priorities. The resulting invitation only grants access once the buyer
// explicitly accepts it (see accept_invitation's direct realtor_to_buyer path).
export async function createRealtorConnectionRequest(supabase, invitedEmail) {
  const { data, error } = await supabase.rpc('create_realtor_connection_request', { p_invited_email: invitedEmail.trim().toLowerCase() });
  if (error) throw error;
  return data?.[0];
}

export async function createProspectiveSearch(supabase, draftPriorities, clientName = '') {
  const { data, error } = await supabase.rpc('create_prospective_search', {
    p_draft_priorities: prioritiesForExplicitSave(draftPriorities), p_client_name: clientName.trim() || null,
  });
  if (error) throw error;
  return data?.[0];
}

export async function inviteProspectiveClient(supabase, prospectiveSearchId, invitedEmail) {
  const { data, error } = await supabase.rpc('invite_prospective_client', {
    p_prospective_search_id: prospectiveSearchId, p_invited_email: invitedEmail.trim().toLowerCase(),
  });
  if (error) throw error;
  return data?.[0];
}

export async function getProspectiveSearches(supabase) {
  const { data, error } = await supabase.from('prospective_searches')
    .select('id,client_name,invited_email,status,draft_priorities,created_at,updated_at')
    .in('status', ['draft', 'invited']).order('updated_at', { ascending: false });
  if (error) throw error;
  return data || [];
}

// Claims a Realtor's invitation for the search the buyer is using (resolved
// and re-checked by the database; searchId is the one the screen named).
// confirmedPriorities is the buyer's explicitly confirmed document, or null
// to keep the priorities they already have in that search — the database
// never replaces existing priorities ('priorities_exist').
export async function claimProspectiveSearch(supabase, token, confirmedPriorities, searchId = null) {
  const { data, error } = await supabase.rpc('claim_prospective_search', {
    p_token: token,
    p_confirmed_priorities: confirmedPriorities == null ? null : prioritiesForExplicitSave(confirmedPriorities),
    // Sent only when the screen named a search, so the call shape stays valid
    // against the two-argument function until the migration is applied.
    ...(searchId ? { p_search_id: searchId } : {}),
  });
  if (error) throw error;
  return data?.[0] || { success: false, reason: 'unknown', search_id: null };
}

// The invitee has zero RLS access to search_invitations before accepting —
// preview/accept go through the two Phase D SECURITY DEFINER RPCs instead,
// which expose only a validity boolean and (on failure) a reason code, never
// the search's contents or any other invitation.
export async function previewInvitation(supabase, token) {
  const { data, error } = await supabase.rpc('preview_invitation', { p_token: token });
  if (error) throw error;
  return data?.[0] || { valid: false, reason: 'not_found' };
}

export async function acceptInvitation(supabase, token) {
  const { data, error } = await supabase.rpc('accept_invitation', { p_token: token });
  if (error) throw error;
  return data?.[0] || { success: false, reason: 'unknown', search_id: null };
}

/* -------------------------------- membership lifecycle -------------------------------- */

// Both of these are plain authenticated DELETE calls — no RPC needed. The
// existing search_members_owner_delete RLS policy (from Phase A) already
// enforces every rule required here: the owner may delete any member row on
// their own search, a user may delete only their own row (self = leave), and
// nobody else can delete anything. The owner structurally can never have a
// row in this table at all (see the foundation migration), so there is no
// way for this action to accidentally remove the owner.
//
// Neither of these touches search_member_priorities or home_member_state —
// confirmed by inspecting the schema: neither table has a foreign key
// referencing search_members, so deleting a membership row cannot cascade
// into personal data. That data simply becomes dormant (still owned by the
// same user_id, still subject to the same per-user RLS) until/unless that
// person is invited back, at which point it naturally reactivates — no
// rejoin-specific logic is needed for this to work correctly.

export async function leaveSearch(supabase, userId, searchId) {
  const { error } = await supabase.from('search_members').delete().eq('search_id', searchId).eq('user_id', userId);
  if (error) throw error;
  // Immediately clear this session's active_search_id back to their own
  // owned search, so they're not left pointed at a search they can no
  // longer read even before the next full page load's fallback would catch it.
  const { data: ownedSearch } = await supabase.from('searches').select('id').eq('user_id', userId).maybeSingle();
  if (ownedSearch) await setActiveSearch(supabase, userId, ownedSearch.id);
}

export async function removeMember(supabase, searchId, memberUserId) {
  const { error } = await supabase.from('search_members').delete().eq('search_id', searchId).eq('user_id', memberUserId);
  if (error) throw error;
  // The removed member's own active_search_id cannot be touched from here —
  // that's a different user's row, and RLS correctly prevents writing it.
  // resolveActiveSearch's existing fallback (search comes back null via RLS
  // -> fall back to their own owned search) already handles this safely the
  // next time they load the app — this is not new behavior, just relied upon.
}

/* -------------------------------- internal -------------------------------- */

function rowToHomeWithOwner(row) {
  return {
    id: row.id,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
    userId: row.user_id,
    address: row.address || '',
    crossroads: row.crossroads || '',
    listingUrl: row.listing_url || '',
    listingImport: row.listing_import && typeof row.listing_import === 'object' ? row.listing_import : null,
    photoUrl: row.photo_url || '',
    price: row.price || '',
    estMonthly: row.est_monthly || '',
    sqft: row.sqft || '',
    beds: row.beds || '',
    baths: row.baths || '',
    lotSize: row.lot_size || '',
    garageSpaces: row.garage_spaces || '',
    yearBuilt: row.year_built || '',
    daysOnMarket: row.days_on_market || '',
    homeLayout: row.home_layout || [],
    homeCondition: Array.isArray(row.home_condition) ? row.home_condition : [],
    primaryBedroomLocation: row.primary_bedroom_location || '',
    secondaryBedroomLocation: row.secondary_bedroom_location || '',
    // Caller-private state is overlaid from home_member_state after mapping.
    status: 'Saved',
    touredAt: null,
    isFavorite: false,
    reaction: null,
    rejectionReason: '',
    ratings: {},
    checks: {},
    notes: row.notes || '',
    pros: row.pros || '',
    cons: row.cons || '',
    latitude: row.latitude ?? null,
    longitude: row.longitude ?? null,
    coordinateAddressFingerprint: row.coordinate_address_fingerprint || null,
    coordinateStatus: row.coordinate_status || 'unresolved',
    coordinateSource: row.coordinate_source || null,
    hoaFeeMonthly: row.hoa_fee_monthly ?? null,
    propertyTaxAnnual: row.property_tax_annual ?? null,
    propertyTaxYear: row.property_tax_year ?? null,
    basementNotes: row.basement_notes || '',
    schoolsNotes: row.schools_notes || '',
    conditionNotes: row.condition_notes || '',
    propertyType: row.property_type ?? null,
    availableOn: row.available_on ?? null,
    petsAllowed: row.pets_allowed ?? null,
    utilitiesIncluded: row.utilities_included ?? null,
    inUnitLaundry: row.in_unit_laundry ?? null,
    propertyName: row.property_name || '',
    selectedFloorPlanName: row.selected_floor_plan_name || '',
    selectedUnitLabel: row.selected_unit_label || '',
    // Home Facts details: null stays null (Unknown); 'none' is a real answer.
    listingId: row.listing_id ?? null,
    heating: row.heating ?? null,
    cooling: row.cooling ?? null,
    exterior: row.exterior ?? null,
    roof: row.roof ?? null,
    garageType: row.garage_type ?? null,
    basementStyle: row.basement_style ?? null,
    basementCondition: row.basement_condition ?? null,
    schoolDistrict: row.school_district_name ?? null,
    elementarySchool: row.elementary_school ?? null,
    middleSchool: row.middle_school ?? null,
    highSchool: row.high_school ?? null,
    // Optional column: undefined (not null) when the database predates it, so
    // the UI can hide the fact instead of offering an edit that can't save.
    laundryLocation: 'laundry_location' in row ? row.laundry_location ?? null : undefined,
    // HOA status: true (has an HOA), false (confirmed no HOA), null (Unknown).
    hasHoa: 'has_hoa' in row ? row.has_hoa ?? null : undefined,
    // Before the 2026-11-16 migration (no has_hoa column) the database's
    // Compare scorer still uses the 2026-11-02 fact rules; read with the same
    // rules so the two Match views agree (homeFactCriteria.js).
    ...('has_hoa' in row ? {} : { matchFactRules: PRE_FULFILLMENT_FACT_RULES }),
  };
}

// Blank text is Unknown (null), never an empty-string "answer".
const factOrNull = (value) => (value === null || value === undefined || String(value).trim() === '' ? null : String(value).trim());

function homeToSharedRow(home, userId, searchId) {
  return {
    ...(home.id ? { id: home.id } : {}),
    user_id: home.id ? home.userId ?? userId : userId, // never reassign the adder of an existing home
    search_id: searchId,
    address: home.address || '',
    crossroads: home.crossroads || '',
    listing_url: home.listingUrl || '',
    listing_import: home.listingImport || null,
    photo_url: home.photoUrl || '',
    price: home.price || '',
    est_monthly: home.estMonthly || '',
    sqft: home.sqft || '',
    beds: home.beds || '',
    baths: home.baths || '',
    lot_size: home.lotSize || '',
    garage_spaces: home.garageSpaces || '',
    year_built: home.yearBuilt || '',
    days_on_market: home.daysOnMarket || '',
    home_layout: home.homeLayout || [],
    home_condition: Array.isArray(home.homeCondition) ? home.homeCondition : [],
    primary_bedroom_location: home.primaryBedroomLocation || '',
    secondary_bedroom_location: home.secondaryBedroomLocation || '',
    notes: home.notes || '',
    pros: home.pros || '',
    cons: home.cons || '',
    latitude: home.latitude ?? null,
    longitude: home.longitude ?? null,
    coordinate_address_fingerprint: home.coordinateAddressFingerprint || null,
    coordinate_status: home.coordinateStatus || 'unresolved',
    coordinate_source: home.coordinateSource || null,
    hoa_fee_monthly: home.hoaFeeMonthly ?? null,
    property_tax_annual: home.propertyTaxAnnual ?? null,
    property_tax_year: home.propertyTaxYear ?? null,
    basement_notes: home.basementNotes || '',
    schools_notes: home.schoolsNotes || '',
    condition_notes: home.conditionNotes || '',
    property_type: home.propertyType ?? null,
    available_on: home.availableOn ?? null,
    pets_allowed: home.petsAllowed ?? null,
    utilities_included: home.utilitiesIncluded ?? null,
    in_unit_laundry: home.inUnitLaundry ?? null,
    property_name: home.propertyName || null,
    selected_floor_plan_name: factOrNull(home.selectedFloorPlanName),
    selected_unit_label: factOrNull(home.selectedUnitLabel),
    listing_id: factOrNull(home.listingId),
    heating: factOrNull(home.heating),
    cooling: factOrNull(home.cooling),
    exterior: factOrNull(home.exterior),
    roof: factOrNull(home.roof),
    garage_type: factOrNull(home.garageType),
    basement_style: factOrNull(home.basementStyle),
    basement_condition: factOrNull(home.basementCondition),
    school_district_name: factOrNull(home.schoolDistrict),
    elementary_school: factOrNull(home.elementarySchool),
    middle_school: factOrNull(home.middleSchool),
    high_school: factOrNull(home.highSchool),
    // Written only when the home was read with the column (see rowToHome).
    ...(home.laundryLocation !== undefined ? { laundry_location: factOrNull(home.laundryLocation) } : {}),
    ...(home.hasHoa !== undefined ? { has_hoa: home.hasHoa === true || home.hasHoa === false ? home.hasHoa : null } : {}),
    updated_at: new Date().toISOString(),
  };
}

/* ------------------------------ My Clients -------------------------------- */
// The Realtor's private client records. Owner-only by RLS: nobody else — no
// other Realtor, no buyer — can read, change or delete them.

export async function getClientRecords(supabase) {
  const { data, error } = await supabase.from('prospective_searches').select(RECORD_COLUMNS).order('updated_at', { ascending: false });
  if (error) throw error;
  return (data || []).map(recordFromRow);
}

export async function getClientRecord(supabase, id) {
  const { data, error } = await supabase.from('prospective_searches').select(RECORD_COLUMNS).eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? recordFromRow(data) : null;
}

// The Realtor's own record for a search they are connected to, if any.
export async function getClientRecordForSearch(supabase, searchId) {
  const { data, error } = await supabase.from('prospective_searches').select(RECORD_COLUMNS).eq('search_id', searchId).order('created_at');
  if (error) throw error;
  return data?.length ? recordFromRow(data[0]) : null;
}

const recordText = (value) => (value && String(value).trim()) || null;

export async function createClientRecord(supabase, { name, draftPriorities = {}, contactEmail = '', contactPhone = '', preferredLocations = [], notes = '' }) {
  const { data, error } = await supabase.rpc('create_client_record', {
    p_client_name: name.trim(),
    p_draft_priorities: prioritiesForExplicitSave(draftPriorities),
    p_contact_email: recordText(contactEmail),
    p_contact_phone: recordText(contactPhone),
    p_preferred_locations: preferredLocations,
    p_notes: recordText(notes),
  });
  if (error) throw error;
  return scalarResult(data);
}

// Only the Realtor's own fields. draftPriorities is omitted for connected
// records, whose proposed criteria were superseded by the buyer's own.
export async function updateClientRecord(supabase, id, { name, contactEmail, contactPhone, preferredLocations, notes, draftPriorities }) {
  const patch = {
    client_name: recordText(name),
    contact_email: recordText(contactEmail)?.toLowerCase() || null,
    contact_phone: recordText(contactPhone),
    preferred_locations: preferredLocations || [],
    notes: recordText(notes),
  };
  if (draftPriorities !== undefined) patch.draft_priorities = prioritiesForExplicitSave(draftPriorities);
  const { data, error } = await supabase.from('prospective_searches').update(patch).eq('id', id).select('id').single();
  if (error) throw error;
  return data;
}

export async function deleteClientRecord(supabase, id) {
  const { data, error } = await supabase.from('prospective_searches').delete().eq('id', id).select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('Client record not found');
}

export async function openConnectedClientRecord(supabase, searchId) {
  const { data, error } = await supabase.rpc('open_connected_client_record', { p_search_id: searchId });
  if (error) throw error;
  return scalarResult(data);
}

// The buyers' own preference documents for searches the Realtor is on right
// now, without personal places, reduced by the caller to a short summary.
// Never stored anywhere.
export async function getClientSearchPriorities(supabase, searchIds) {
  if (!searchIds.length) return [];
  return getRealtorBuyerPriorities(supabase, searchIds);
}
