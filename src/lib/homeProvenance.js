// Where a property fact on a home came from — derived only from data FLH actually
// stores, never guessed:
//
//  - The importer's snapshot of what the listing supplied is persisted on the home
//    (homes.listing_import, see the listing-import-provenance migration; in Add Home
//    it is the in-memory import result before it is saved).
//  - The importer only ever FILLS EMPTY fields (mergeImportFields), so a current
//    value equal to the snapshot's value came from the listing, and any other
//    non-empty value was entered or corrected by a person.
//  - An empty value is Unknown — neutral, never a "No".
//
// When a home has no import snapshot at all (added manually, or before the
// snapshot existed), a filled value's origin is genuinely unknown, so no
// provenance is claimed for it (null) rather than inventing one.

export const PROVENANCE_LABELS = Object.freeze({ listing: 'From listing', you: 'Added by you', unknown: 'Unknown' });

// Who put a value there, only as far as it was recorded (Package 5a,
// propertyEvidence.js attribution). Never inferred from matching values.
export const ATTRIBUTION_LABELS = Object.freeze({
  you: 'Added by you',
  member: 'Added by a member',
  // A filled value with no recorded author: saved before authors were recorded,
  // or written by a path that doesn't record one. It was typed by someone; who
  // is not known, so no name (not even "you") is claimed.
  manual: 'Entered manually',
  // Package 5b: a member chose this value where two sources disagreed.
  choseYou: 'Chosen by you',
  choseMember: 'Chosen by a member',
});

// A recorded action that puts a listing's own value in place (spec §6).
const LISTING_ACTIONS = new Set(['filled_from_listing', 'confirmed_from_listing']);

import { attributionFor } from './propertyEvidence.js';

const isEmpty = (value) => value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
  || (Array.isArray(value) && value.length === 0);

function normalize(value) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim().toLowerCase()).sort().join('|');
  const text = String(value).trim();
  const numeric = text.replace(/[$,\s]/g, '');
  return /^-?\d+(\.\d+)?$/.test(numeric) ? String(Number(numeric)) : text.toLowerCase();
}

export function fieldProvenance(value, importSnapshot, field) {
  if (isEmpty(value)) return 'unknown';
  const fields = importSnapshot?.fields;
  if (!fields || typeof fields !== 'object') return null;
  const imported = fields[field];
  if (!isEmpty(imported) && normalize(imported) === normalize(value)) return 'listing';
  // A fact the pasted listing offered and the buyer added later, from Home Facts,
  // holding exactly that value (listing_import.offeredFacts).
  const offered = Array.isArray(importSnapshot?.offeredFacts) ? importSnapshot.offeredFacts.find((item) => item?.field === field) : null;
  if (offered && !isEmpty(offered.value) && normalize(offered.value) === normalize(value)) return 'listing';
  return 'you';
}

export function hasImportSnapshot(importSnapshot) {
  return !!(importSnapshot?.fields && typeof importSnapshot.fields === 'object' && Object.keys(importSnapshot.fields).length);
}

/**
 * The provenance tag for one field in Add / Edit Home: { tone, label } or null.
 *  - Unknown and From listing are read from the snapshot as before (fieldProvenance).
 *  - A value this viewer changed in the open editor is theirs: they are typing it now.
 *  - Otherwise a person's value names its author only from a recorded action
 *    (attribution) that still matches the current value; with none, it is
 *    "Entered manually", never a guessed name.
 *  - Package 5b: a value a member typed or chose (recorded) is theirs even
 *    when the listing states the same; listing actions stay From listing.
 */
export function fieldProvenanceTag({ field, value, initialValue, snapshot, savedSnapshot = snapshot, viewerId = null }) {
  const base = fieldProvenance(value, snapshot, field);
  const record = attributionFor(savedSnapshot, field, value);
  const mine = !!(record?.userId && record.userId === viewerId);
  const author = record ? (record.action === 'chose_in_conflict'
    ? { tone: 'you', label: mine ? ATTRIBUTION_LABELS.choseYou : ATTRIBUTION_LABELS.choseMember }
    : { tone: 'you', label: mine ? ATTRIBUTION_LABELS.you : ATTRIBUTION_LABELS.member }) : null;
  // No listing snapshot: a home added by hand (its listing_import may hold only
  // recorded authors). It is never shown as imported: no "From listing", no
  // legend. A recorded author is shown; otherwise, as before, nothing is claimed.
  if (!base) return hasImportSnapshot(savedSnapshot) || hasImportSnapshot(snapshot) ? null : author;
  if (base === 'unknown') return { tone: 'unknown', label: PROVENANCE_LABELS.unknown };
  // Package 5b (spec §6): "From listing" only when no recorded action says a
  // member put the value there. A member who typed what the listing states, or
  // chose it in a conflict, is named; the listing agreeing is said beside it.
  // With no record (legacy data) it stays From listing, as before.
  if (base === 'listing') {
    if (author && sameStored(value, initialValue) && !LISTING_ACTIONS.has(record.action)) return { ...author, note: 'Listing says the same' };
    return { tone: 'listing', label: PROVENANCE_LABELS.listing };
  }
  const editedHere = !sameStored(value, initialValue);
  if (editedHere) return { tone: 'you', label: ATTRIBUTION_LABELS.you };
  if (author) return author;
  return { tone: 'you', label: ATTRIBUTION_LABELS.manual };
}

function sameStored(a, b) {
  if (isEmpty(a) && isEmpty(b)) return true;
  if (isEmpty(a) || isEmpty(b)) return false;
  return normalize(a) === normalize(b);
}
