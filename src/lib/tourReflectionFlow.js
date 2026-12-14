// The Touring Experience D2 — reflection orchestration, pure
// (docs/touring-experience/technical-spec-d0.md §3.2, §7.2, §10.1;
//  docs/touring-experience/d2-implementation.md).
//
// Same operation rules as start / cancel (tourStartFlow.js):
//   - one user action = one operation { opId, expectedRevision, feeling, notes };
//   - after an uncertain failure (no answer from the database) the SAME
//     operation is kept, and "Try again" resends it unchanged;
//   - a new user action (or any change to the draft) gets a new op id and the
//     revision just read;
//   - 'applied' and 'already_applied' are the only confirmations; 'Saved' is
//     never shown before one;
//   - a definite answer always replaces local state with the database's row,
//     so a superseded replay shows the current row, not the values sent.
import { completeHomeReflection, expectedRevisionOf, isUncertainFailure, TOUR_RESULTS } from './supabase/tourReflections.js';
import { buildTourPreparation } from './tourPreparation.js';
import { answerableCriteriaKeys } from './matchCriteria.js';
import { SHARED_BOOLEAN_FACT_FIELDS } from './matching.js';
import { isArchivedStatus } from './constants.js';
import { isFeeling, NOTES_LIMIT } from './touringLifecycle.js';

const defaultOpId = () => globalThis.crypto.randomUUID();

export function validateReflectionDraft({ feeling, notes }) {
  const errors = {};
  if (!isFeeling(feeling)) errors.feeling = 'Choose how it felt to save your reflection.';
  if (String(notes ?? '').length > NOTES_LIMIT) errors.notes = `Notes can be up to ${NOTES_LIMIT.toLocaleString('en-US')} characters.`;
  return errors;
}

export function createReflectionOperation(record, draft, createOpId = defaultOpId) {
  return { opId: createOpId(), expectedRevision: expectedRevisionOf(record), feeling: draft.feeling, notes: String(draft.notes ?? '') };
}

// The pending operation is reused only for a retry of the identical draft.
export function reflectionOperationFor(record, draft, pending, createOpId = defaultOpId) {
  if (pending && pending.feeling === draft.feeling && pending.notes === String(draft.notes ?? '')) return pending;
  return createReflectionOperation(record, draft, createOpId);
}

// Returns { outcome, record, lifecycle, pending, superseded, message }:
//   outcome 'saved' | 'conflict' | 'uncertain' | 'forbidden' | 'invalid'
//   superseded  a confirmed operation whose values were later replaced (the
//               record shown is the current one, not what was sent)
export async function runReflectionOperation(client, homeId, operation, { complete = completeHomeReflection } = {}) {
  try {
    const { result, record, lifecycle } = await complete(client, { homeId, ...operation });
    if (result === TOUR_RESULTS.APPLIED || result === TOUR_RESULTS.ALREADY_APPLIED) {
      const superseded = Boolean(record) && (record.feeling !== operation.feeling || (record.notes ?? '') !== operation.notes);
      return {
        outcome: 'saved', result, record, lifecycle, pending: null, superseded,
        message: superseded ? 'A newer version was saved in another tab or on another device. Here’s what’s saved now.' : null,
      };
    }
    return { outcome: 'conflict', result, record, lifecycle, pending: null, superseded: false, message: 'Your reflection changed in another tab or on another device. Here’s what’s saved now.' };
  } catch (error) {
    if (error?.code === 'forbidden') return { outcome: 'forbidden', record: null, lifecycle: null, pending: null, message: 'This home is no longer available to you.' };
    if (error?.code === 'conflict') return { outcome: 'conflict', record: null, lifecycle: null, pending: null, message: 'Your reflection changed somewhere else. Reload to see what’s saved now.' };
    if (error?.cause?.code === '22023' || error?.cause?.code === '22001') return { outcome: 'invalid', record: null, lifecycle: null, pending: null, message: 'That reflection couldn’t be saved. Check your notes and try again.' };
    return {
      outcome: 'uncertain', record: null, lifecycle: null,
      pending: isUncertainFailure(error) || error?.code === 'uncertain' ? operation : null,
      message: 'We couldn’t confirm your reflection was saved. Check your connection and try again.',
    };
  }
}

// What the outcome screen says (D0 §3.2 "Outcome screen" column, §14).
//   kind 'positive' | 'undecided' | 'negative' | 'updated'
// favoriteRemoved / favoriteAdded come only from an 'applied' answer (the
// function reports them); a replay or a superseded answer claims neither.
export function reflectionOutcome({ result, record, lifecycle, home }) {
  const feeling = record?.feeling || null;
  const applied = result === TOUR_RESULTS.APPLIED && lifecycle;
  const previous = applied ? lifecycle.previous_feeling ?? null : undefined;
  const sameFeeling = applied && previous === feeling;
  const status = lifecycle?.status ?? home?.status;
  const kind = sameFeeling ? 'updated' : feeling === 'home' ? 'positive' : feeling === 'unsure' ? 'undecided' : 'negative';
  return {
    kind,
    feeling,
    favorite: lifecycle ? Boolean(lifecycle.is_favorite) : Boolean(home?.isFavorite),
    favoriteRemoved: Boolean(applied && lifecycle.favorite_removed),
    favoriteAdded: Boolean(applied && lifecycle.favorite_added),
    offerArchive: feeling === 'not_home' && !isArchivedStatus(status),
    archived: isArchivedStatus(status),
  };
}

export const OUTCOME_COPY = Object.freeze({
  positive: { title: 'A little closer to home.', body: 'It’s in your Favorites, with your reflection.' },
  undecided: { title: 'Take your time.', body: 'It stays in your homes, under Toured.' },
  negative: { title: 'Every visit teaches you something.', body: 'It’s under Toured. You decide what happens to it next.' },
  updated: { title: 'Your reflection is updated.', body: null },
});

// The optional "Did you find any answers?" step (D0 §7.2): the same
// visit-observable, still-Unknown Must Have and Important items Before Your
// Visit listed, limited to personal Yes / No criteria (existing control and
// answer semantics). Never numeric or categorical facts, never the shared-fact
// exceptions, never rental in-person criteria, never anything Match already
// knows.
export const ANSWER_OPTIONS = Object.freeze([
  { value: true, label: 'Yes' },
  { value: 'no', label: 'No' },
  { value: 'unsure', label: 'Unsure' },
]);

// At most ANSWERS_LIMIT items, Must Have first (product decision: capped at five).
export const ANSWERS_LIMIT = 5;
export function answerCandidates(home, priorities, commuteEvaluation = null) {
  if (!home || !priorities) return [];
  const preparation = buildTourPreparation(home, priorities, commuteEvaluation);
  if (preparation.status !== 'ready') return [];
  const answerable = answerableCriteriaKeys(priorities);
  const pick = (tier) => (item) => answerable.has(item.key) && !SHARED_BOOLEAN_FACT_FIELDS[item.key] ? { ...item, tier } : null;
  return [...preparation.must.map(pick('must')), ...preparation.important.map(pick('important'))].filter(Boolean).slice(0, ANSWERS_LIMIT);
}

// The answers step follows only a buyer's FIRST reflection on a home; an
// ordinary edit never reopens it (product decision), nor does a save that a
// newer version superseded.
export const offersAnswersStep = ({ wasReflected, superseded, candidates }) => !wasReflected && !superseded && candidates.length > 0;

/* ----------------------------------------------------------- sharing ---- */
// Item-level sharing (D0 §6, §10.1 client rules). The update is a direct,
// revision-guarded write: never resent automatically. After an uncertain
// failure the app re-reads and shows the CURRENT sharing state — matching
// values say what is shared now, never that the original request succeeded.

export const sharingOf = (record) => ({ shareFeeling: Boolean(record?.shareFeeling), shareNotes: Boolean(record?.shareNotes) });

// The author's SAVED sharing state (D2 review), never assumed:
//   status     'unknown' (the full record is not known to be current, or not
//              loaded), 'private', 'feeling', 'notes' or 'both';
//   recipient  'current' when the saved recipient is the person this author can
//              share with now (named), 'former' when it is someone else or
//              nobody we can name (they left; the database also clears this),
//              null when nothing is shared.
// freshness comes from useTourRecordState ('fresh' | 'none' are settled).
export function sharingState(record, { partner = null, freshness = 'fresh' } = {}) {
  if (!(freshness === 'fresh' || freshness === 'none')) return { status: 'unknown', recipient: null, name: null, freshness };
  if (!record) return { status: 'private', recipient: null, name: null, freshness };
  const { shareFeeling, shareNotes } = sharingOf(record);
  const status = shareFeeling && shareNotes ? 'both' : shareFeeling ? 'feeling' : shareNotes ? 'notes' : 'private';
  if (status === 'private') return { status, recipient: null, name: null, freshness };
  const current = Boolean(partner?.userId) && record.sharedWithUserId === partner.userId;
  return { status, recipient: current ? 'current' : 'former', name: current ? partner.displayName || 'your co-buyer' : null, freshness };
}

const SHARED_WHAT = { feeling: 'How you felt is', notes: 'Your notes are', both: 'How you felt and your notes are' };
const PRIVATE_REST = { feeling: ' Your notes are private to you.', notes: ' How you felt is private to you.', both: '' };

// One line for Your reflection: what is shared now, with whom. Never "Private"
// while the saved state is unknown.
export function sharingSummary(record, { partner = null, freshness = 'fresh' } = {}) {
  const state = sharingState(record, { partner, freshness });
  if (state.status === 'unknown') return state.freshness === 'unconfirmed' ? 'We couldn’t check what’s shared. Reload to see it.' : 'Checking what’s shared…';
  if (state.status === 'private') return 'Private to you.';
  if (state.recipient === 'former') return `${SHARED_WHAT[state.status]} still marked as shared, but the person it was shared with is no longer on this search, so no one else can read it.`;
  return `${SHARED_WHAT[state.status]} shared with ${state.name}.${PRIVATE_REST[state.status]}`;
}

// The line under the reflection editor's notes. A new reflection is private;
// editing one that is shared says the saved change is shared too. Saving
// never changes sharing (complete_home_reflection does not touch it).
export function editorSharingNote(record, { partner = null, freshness = 'fresh' } = {}) {
  const state = sharingState(record, { partner, freshness });
  const later = partner?.displayName ? ` You can choose to share it with ${partner.displayName} later, from this home’s Tour Feedback.` : '';
  if (state.status === 'unknown') return state.freshness === 'unconfirmed' ? 'We couldn’t check what’s shared. Reload before you save.' : 'Checking what’s shared…';
  if (!record?.reflectedAt || state.status === 'private') return `Private to you.${later}`;
  if (state.recipient === 'former') return sharingSummary(record, { partner, freshness });
  const changes = state.status === 'feeling' ? 'a change to how you felt' : state.status === 'notes' ? 'changes to your notes' : 'your changes';
  return `${SHARED_WHAT[state.status]} shared with ${state.name}, so ${changes} will be shared with them too when you save.${PRIVATE_REST[state.status]} You can stop sharing from this home’s Tour Feedback.`;
}

// outcome 'applied' | 'conflict' | 'reconciled' | 'unconfirmed' | 'forbidden'
export async function runSharingChange(client, { userId, record, next, partnerId }, { update, reconcile }) {
  const intended = { ...sharingOf(record), ...next, sharedWithUserId: partnerId };
  try {
    const { result, record: current } = await update(client, userId, record, intended);
    if (result === 'applied') return { outcome: 'applied', record: current, message: null };
    return { outcome: 'conflict', record: current, message: 'Sharing changed in another tab or on another device. Here’s what’s shared now.' };
  } catch (error) {
    if (error?.code === 'forbidden') return { outcome: 'forbidden', record: null, message: 'You can’t share this reflection right now.' };
    try {
      const { record: current } = await reconcile(client, userId, record.homeId, intended);
      return { outcome: 'reconciled', record: current, message: 'We couldn’t confirm that change. Here’s what’s shared now.' };
    } catch {
      return { outcome: 'unconfirmed', record: null, message: 'We couldn’t confirm your sharing. Reload to check what’s shared.' };
    }
  }
}
