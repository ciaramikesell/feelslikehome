// The Touring Experience — persistence for a participant's tour record
// (docs/touring-experience/technical-spec-d0.md §2, §10, §10.1;
//  docs/touring-experience/d1-implementation.md).
//
// Storage: public.home_tour_reflections (supabase/migrations/
// 2026-12-11-home-tour-reflections.sql), one row per (property, participant),
// readable only by its author while they are an owner or co-buyer of the
// search. Realtors never read it.
//
// Reached only while FLH_TOURING_EXPERIENCE is on: with the flag off nothing
// imports this module at runtime, so existing journeys need no touring table.
//
// Writes:
//   start_home_tour            explicit tour start / cancel (D1)
//   complete_home_reflection   the atomic reflection + Toured + Favorite write
//                              (consumed by D2; no D1 UI calls it)
//   direct column update       item-level sharing (D2 UI), guarded by a
//                              database-enforced compare-and-swap on revision
// Every function write carries (opId, expectedRevision). A retry after a lost
// response reuses BOTH; a new user action gets a new op id and the revision it
// just read. Results are 'applied' | 'already_applied' | 'conflict'.

export const TOUR_REFLECTION_COLUMNS = 'id,search_id,home_id,user_id,tour_started_at,feeling,notes,reflected_at,reflection_updated_at,shared_with_user_id,share_feeling,share_notes,revision,created_at,updated_at';

export const TOUR_RESULTS = Object.freeze({ APPLIED: 'applied', ALREADY_APPLIED: 'already_applied', CONFLICT: 'conflict' });
export const REFLECTION_CONFLICT = 'FLH_REFLECTION_CONFLICT';
export const TOUR_HOME_ARCHIVED = 'FLH_TOUR_HOME_ARCHIVED';

export class TourReflectionError extends Error {
  constructor(code, message, { cause = null, retryable = false } = {}) {
    super(message || code);
    this.name = 'TourReflectionError';
    this.code = code;
    this.cause = cause;
    this.retryable = retryable;
  }
}

// A transport failure is one where we cannot know whether the database
// committed: no Postgres SQLSTATE came back. Those are the only retryable ones.
export function isUncertainFailure(error) {
  if (!error) return false;
  if (error instanceof TourReflectionError) return error.retryable;
  return !error.code || /fetch|network|timeout|aborted/i.test(String(error.message || ''));
}

// The guard's compare-and-swap conflict: SQLSTATE PT409 since the D1 guard
// hotfix (HTTP 409; PostgREST retried the original 40001 without limit), 40001
// before it. Both are accepted so the app and the database can be updated in
// either order.
export const isReflectionConflict = (error) => error?.code === 'PT409' || error?.code === '40001';

function toTourError(error) {
  if (error?.code === '42501') return new TourReflectionError('forbidden', 'This home is no longer available to you.', { cause: error });
  if (String(error?.message || '').includes(TOUR_HOME_ARCHIVED)) return new TourReflectionError('archived', 'This home is in your Archived list.', { cause: error });
  if (isReflectionConflict(error)) return new TourReflectionError('conflict', 'This changed somewhere else.', { cause: error });
  return new TourReflectionError('uncertain', 'We couldn’t confirm that. Check your connection and try again.', { cause: error, retryable: isUncertainFailure(error) });
}

export function rowToTourRecord(row) {
  if (!row) return null;
  return {
    id: row.id,
    searchId: row.search_id,
    homeId: row.home_id,
    tourStartedAt: row.tour_started_at || null,
    feeling: row.feeling || null,
    reflectedAt: row.reflected_at || null,
    reflectionUpdatedAt: row.reflection_updated_at || null,
    notes: row.notes ?? '',
    sharedWithUserId: row.shared_with_user_id || null,
    shareFeeling: Boolean(row.share_feeling),
    shareNotes: Boolean(row.share_notes),
    revision: Number(row.revision) || 0,
  };
}

// The revision a write should expect for this record (0 = no row yet).
export const expectedRevisionOf = (record) => (record ? Number(record.revision) || 0 : 0);

export async function loadTourRecords(client, userId, homeIds) {
  const ids = [...new Set((homeIds || []).filter(Boolean))];
  if (!userId || !ids.length) return new Map();
  const { data, error } = await client.from('home_tour_reflections').select(TOUR_REFLECTION_COLUMNS).eq('user_id', userId).in('home_id', ids);
  if (error) throw toTourError(error);
  return new Map((data || []).map((row) => [row.home_id, rowToTourRecord(row)]));
}

export async function loadTourRecord(client, userId, homeId) {
  return (await loadTourRecords(client, userId, [homeId])).get(homeId) || null;
}

function firstRow(data) {
  return Array.isArray(data) ? data[0] || null : data || null;
}

export async function startHomeTour(client, { homeId, expectedRevision, opId, active }) {
  const { data, error } = await client.rpc('start_home_tour', {
    p_home_id: homeId, p_expected_revision: expectedRevision, p_op_id: opId, p_active: Boolean(active),
  });
  if (error) throw toTourError(error);
  const row = firstRow(data);
  return { result: row?.result, record: rowToTourRecord(row?.reflection) };
}

export async function completeHomeReflection(client, { homeId, expectedRevision, opId, feeling, notes = '' }) {
  const { data, error } = await client.rpc('complete_home_reflection', {
    p_home_id: homeId, p_expected_revision: expectedRevision, p_op_id: opId, p_feeling: feeling, p_notes: notes,
  });
  if (error) throw toTourError(error);
  const row = firstRow(data);
  return { result: row?.result, record: rowToTourRecord(row?.reflection), lifecycle: row?.lifecycle || null };
}

// Direct sharing update with the compare-and-swap the guard enforces. Returns
// { result: 'applied', record } or { result: 'conflict', record: current }.
// Never retried automatically: after an uncertain failure call
// reconcileSharingAfterUncertainFailure instead.
export async function updateTourSharing(client, userId, record, { shareFeeling, shareNotes, sharedWithUserId }) {
  const expected = expectedRevisionOf(record);
  const patch = {
    share_feeling: Boolean(shareFeeling),
    share_notes: Boolean(shareNotes),
    shared_with_user_id: (shareFeeling || shareNotes) ? sharedWithUserId : null,
    revision: expected + 1,
  };
  const { data, error } = await client.from('home_tour_reflections').update(patch)
    .eq('id', record.id).eq('revision', expected).select(TOUR_REFLECTION_COLUMNS);
  if (error && !isReflectionConflict(error)) throw toTourError(error);
  const updated = !error && firstRow(data);
  if (updated) return { result: TOUR_RESULTS.APPLIED, record: rowToTourRecord(updated) };
  return { result: TOUR_RESULTS.CONFLICT, record: await loadTourRecord(client, userId, record.homeId) };
}

// After a lost sharing response: re-read, never resend. Matching values
// confirm the CURRENT sharing state only — not that the original request
// succeeded (another tab may have made the same change).
export async function reconcileSharingAfterUncertainFailure(client, userId, homeId, intended) {
  const current = await loadTourRecord(client, userId, homeId);
  const matches = Boolean(current)
    && current.shareFeeling === Boolean(intended.shareFeeling)
    && current.shareNotes === Boolean(intended.shareNotes)
    && (current.sharedWithUserId || null) === ((intended.shareFeeling || intended.shareNotes) ? intended.sharedWithUserId : null);
  return { state: matches ? 'matches_intended' : 'differs', record: current };
}

export async function loadSharedTourReflections(client, searchId, homeIds) {
  const { data, error } = await client.rpc('resolve_shared_tour_reflections', { p_search_id: searchId, p_home_ids: homeIds });
  if (error) throw toTourError(error);
  return (data || []).map((row) => ({
    homeId: row.home_id, authorUserId: row.author_user_id, displayName: row.display_name,
    reflectedAt: row.reflected_at, feeling: row.feeling ?? null, notes: row.notes ?? null,
  }));
}
