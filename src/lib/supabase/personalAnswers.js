// The Touring Experience D2 — conditional writes of the caller's own
// home_member_state (docs/touring-experience/technical-spec-d0.md §7.2;
// docs/touring-experience/d2-implementation.md).
//
// The existing personal save (saveHomePersonalState) writes the whole row from
// the client's copy, so a stale copy can overwrite another tab's newer answer.
// After a reflection the app instead:
//   1. reads the caller's row as it is now (including updated_at),
//   2. derives the change from THAT row with the existing pure helpers
//      (criterionAnswerPatch, archiveHome),
//   3. writes only the changed columns, conditioned on the updated_at it read
//      (the hms_set_updated_at trigger moves it on every write),
//   4. retries from step 1 when another write got there first (0 rows),
//      at most PERSONAL_WRITE_ATTEMPTS times.
// A retry re-derives from the newer row, so another tab's change to a
// DIFFERENT column or criterion is kept. A newer answer to the SAME criterion
// is never overwritten silently: post-tour answers carry the value each
// criterion had when the buyer answered (baseline), and a criterion whose
// saved answer has since changed to something else is left as saved and
// reported as a conflict for the buyer to resolve (savePostTourAnswers).
// Columns the change does not touch are never written. Nothing here touches
// shared home facts, Match scoring, provenance or the reflection itself.
import { criterionAnswer, criterionAnswerPatch } from '../matchCriteria.js';
import { SHARED_BOOLEAN_FACT_FIELDS } from '../matching.js';
import { archiveHome } from '../lifecycle.js';

export const PERSONAL_WRITE_ATTEMPTS = 3;
const HMS_COLUMNS = 'home_id,user_id,status,toured_at,is_favorite,reaction,rejection_reason,ratings,checks,updated_at';

export class PersonalWriteError extends Error {
  constructor(code, message, { cause = null } = {}) {
    super(message || code);
    this.name = 'PersonalWriteError';
    this.code = code; // 'contended' | 'missing' | 'failed'
    this.cause = cause;
  }
}

export async function readOwnPersonalRow(client, homeId, userId) {
  const { data, error } = await client.from('home_member_state').select(HMS_COLUMNS).eq('home_id', homeId).eq('user_id', userId).maybeSingle();
  if (error) throw new PersonalWriteError('failed', 'Could not read your saved state.', { cause: error });
  return data || null;
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// derive(row) → a patch of hms columns ({} = nothing to write). Resolves with
// { row: the written row (or the read row when nothing changed), attempts }.
export async function updateOwnPersonalStateIf(client, { homeId, userId, derive, attempts = PERSONAL_WRITE_ATTEMPTS }) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const row = await readOwnPersonalRow(client, homeId, userId);
    // complete_home_reflection always leaves a row; without one there is
    // nothing safe to merge into, so nothing is invented.
    if (!row) throw new PersonalWriteError('missing', 'Your saved state for this home was not found.');
    const patch = Object.fromEntries(Object.entries(derive(row) || {}).filter(([column, value]) => !same(row[column], value)));
    if (!Object.keys(patch).length) return { row, attempts: attempt, changed: false };
    const { data, error } = await client.from('home_member_state').update(patch)
      .eq('home_id', homeId).eq('user_id', userId).eq('updated_at', row.updated_at).select(HMS_COLUMNS);
    if (error) throw new PersonalWriteError('failed', 'Could not save.', { cause: error });
    const written = Array.isArray(data) ? data[0] : data;
    if (written) return { row: written, attempts: attempt, changed: true };
    lastError = new PersonalWriteError('contended', 'Your saved state changed while saving.');
  }
  throw lastError;
}

// Which personal Match answers the post-tour step may write: personal Yes / No
// answers only. Shared-fact exceptions (Pets Allowed, Utilities Included,
// In-Unit Laundry) would write the shared homes row and are never accepted.
export const isPersonalAnswerValue = (value) => value === true || value === 'no';

// answers: { [criterionKey]: true | 'no' | 'unsure' | undefined }. Unsure and
// unanswered are omitted (Unknown ≠ No; false is never written).
export function answersToWrite(answers, allowedKeys) {
  const allowed = new Set(allowedKeys || []);
  return Object.entries(answers || {})
    .filter(([key, value]) => allowed.has(key) && !SHARED_BOOLEAN_FACT_FIELDS[key] && isPersonalAnswerValue(value));
}

// The checks / ratings columns after applying `entries` to `row`, through the
// same helper Match Criteria uses (criterionAnswerPatch).
export function personalAnswerPatch(row, entries, searchType) {
  let home = { checks: row?.checks || {}, ratings: row?.ratings || {} };
  for (const [key, value] of entries) {
    const patch = criterionAnswerPatch(home, key, value, searchType);
    if (patch.shared || !patch.personal) throw new PersonalWriteError('failed', `Refusing a shared write for ${key}.`);
    home = { ...home, ...patch.personal };
  }
  return { checks: home.checks, ratings: home.ratings };
}

// The answer each criterion has in a personal row (true | 'no' | undefined).
export const savedAnswerOf = (row, key, searchType) => criterionAnswer({ checks: row?.checks || {}, ratings: row?.ratings || {} }, key, searchType);

// Per criterion, compares what is saved now with what the buyer saw when they
// answered (baseline[key]; undefined = Unknown):
//   'write'    still as seen: write the buyer's answer;
//   'same'     already saved with the buyer's answer: nothing to write;
//   'conflict' changed meanwhile (another tab or device) to something else:
//              left as saved, reported with both values.
// An explicit "Keep my answer" moves that criterion's baseline to the value
// the buyer chose to replace, so only that exact value is overwritten.
export function planPostTourAnswers(row, entries, { baseline = {}, searchType } = {}) {
  const write = [];
  const conflicts = [];
  for (const [key, value] of entries) {
    const saved = savedAnswerOf(row, key, searchType);
    if (saved === value) continue;
    if (saved !== baseline[key]) conflicts.push({ key, saved: saved ?? null, mine: value });
    else write.push([key, value]);
  }
  return { write, conflicts };
}

// baseline: { [criterionKey]: the answer shown when the buyer answered }.
// Resolves with { row, attempts, changed, written, conflicts }: `written`
// counts the criteria saved by this call; `conflicts` the ones left as saved
// because they changed meanwhile ([{ key, saved, mine }]).
export async function savePostTourAnswers(client, { homeId, userId, answers, allowedKeys, searchType, baseline = {} }) {
  const entries = answersToWrite(answers, allowedKeys);
  if (!entries.length) return { row: null, attempts: 0, changed: false, written: 0, conflicts: [] };
  let plan = { write: [], conflicts: [] };
  const result = await updateOwnPersonalStateIf(client, {
    homeId, userId,
    derive: (row) => {
      // Re-planned from each row read, so a retry sees the newer answers.
      plan = planPostTourAnswers(row, entries, { baseline, searchType });
      return plan.write.length ? personalAnswerPatch(row, plan.write, searchType) : {};
    },
  });
  return { ...result, written: result.changed ? plan.write.length : 0, conflicts: plan.conflicts };
}

// "Archive this home" after a negative reflection (L6): the existing
// participant archive (archiveHome), written as status + reason only.
export async function archiveOwnHome(client, { homeId, userId, reason = '' }) {
  return updateOwnPersonalStateIf(client, {
    homeId, userId,
    derive: () => {
      const archived = archiveHome({ status: 'Saved', rejectionReason: '' }, reason);
      return { status: archived.status, rejection_reason: archived.rejectionReason };
    },
  });
}

// The caller's row as a home's personal fields (the getHomesForUser shape), for
// confirmedHomeSaves and other tabs.
export function personalFieldsFromRow(row) {
  if (!row) return null;
  return {
    id: row.home_id,
    status: row.status || 'Saved',
    touredAt: row.toured_at || null,
    isFavorite: Boolean(row.is_favorite),
    reaction: row.reaction || null,
    rejectionReason: row.rejection_reason || '',
    ratings: row.ratings || {},
    checks: row.checks || {},
    personalUpdatedAt: row.updated_at || null,
  };
}
