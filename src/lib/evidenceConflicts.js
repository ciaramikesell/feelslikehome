// Package 5b (docs/property-evidence-match-spec.md §3, §10): the frozen
// allowlist of fields an import may fill, visible conflicts between sources,
// and the confirm-only offers read from a home's stored evidence. Pure: no
// network, no storage, no Match scoring.
//
//  - Allowlist (§3.1). The fields each source may fill are frozen here, exactly
//    as `main` fills them before Package 5. Nothing outside it is ever filled by
//    an import; everything else is offered for confirmation (§3.3).
//  - Conflicts (§3.2). When two sources disagree on an allowlisted field,
//    neither fills an empty field, whatever the sources' strengths, and an
//    import-filled value nobody changed goes back to Unknown. A value a person
//    entered or chose stays until a member chooses. Both values are shown with
//    nothing preselected, in whichever order the sources arrived.
//  - Offers (§10). No HOA from listing text, stories → layout from the property
//    record, and (personal, listingTextAnswers.js) garage presence. Each waits
//    for a member's action; Unknown stays Unknown and is never a No.

import { lotSizeAcres } from './lotSize.js';
import { mergeImportFields, resolveImport } from './importDomain.js';
import { appliedImportFields } from './lookupSession.js';
import { emptyHome } from './constants.js';
import {
  EXTRACTED_FACTS_AUTO_APPLY, MATCH_USE, attributionFor, comparableValue, evidenceForAddress, isBlankValue,
} from './propertyEvidence.js';

/* ------------------------------ Frozen allowlist ------------------------------ */

// From RentCast (normalizeRentCastFields on main at 4ea4394).
export const APPLIED_FROM_PROPERTY_RECORD = Object.freeze([
  'address', 'price', 'beds', 'baths', 'sqft', 'lotSize', 'yearBuilt', 'propertyType', 'garageSpaces',
  'heating', 'cooling', 'exterior', 'roof', 'garageType', 'listingId', 'daysOnMarket', 'latitude', 'longitude',
  'hoaFeeMonthly', 'propertyTaxAnnual', 'propertyTaxYear',
]);

// From pasted text (parseListingTextDetailed through runAutofill on main).
// Garage spaces from text were already a Home Facts suggestion, not a fill, so
// they are not here: freezing never widens what is filled.
export const APPLIED_FROM_TEXT = Object.freeze([
  'address', 'listingUrl', 'price', 'estMonthly', 'beds', 'baths', 'sqft', 'lotSize', 'yearBuilt',
  'daysOnMarket', 'propertyType', 'availableOn', 'petsAllowed', 'utilitiesIncluded', 'inUnitLaundry',
]);

const ALLOWLIST = Object.freeze({
  record: new Set(APPLIED_FROM_PROPERTY_RECORD),
  text: new Set(APPLIED_FROM_TEXT),
});

// Fields both sources can state, so they can disagree. Address and listing
// link are identity, guarded by their own checks (Package 5a, #211), not here.
export const CONFLICT_FIELDS = Object.freeze(
  APPLIED_FROM_TEXT.filter((field) => ALLOWLIST.record.has(field) && field !== 'address'),
);
const CONFLICTABLE = new Set(CONFLICT_FIELDS);

export const CONFLICT_FIELD_LABELS = Object.freeze({
  price: 'price', beds: 'bedroom count', baths: 'bathroom count', sqft: 'square footage', lotSize: 'lot size',
  yearBuilt: 'year built', daysOnMarket: 'days on market', propertyType: 'property type',
});

/** Only the fields `source` ('record' | 'text') may fill; everything else is dropped. */
export function allowlistedPatch(patch, source) {
  const allowed = ALLOWLIST[source];
  if (!allowed || !patch || typeof patch !== 'object') return {};
  return Object.fromEntries(Object.entries(patch).filter(([field]) => allowed.has(field)));
}

/** Two stated values for one field agree. Lot sizes compare in acres (units and rounding). */
export function sameFieldValue(field, a, b) {
  if (isBlankValue(a) || isBlankValue(b)) return isBlankValue(a) && isBlankValue(b);
  if (field === 'lotSize') {
    const x = lotSizeAcres(a);
    const y = lotSizeAcres(b);
    if (x !== null && y !== null) return Math.abs(x - y) <= Math.max(0.005, Math.max(x, y) * 0.005);
  }
  return comparableValue(a) === comparableValue(b);
}

/**
 * One source's fields applied to a draft, under the frozen allowlist and the
 * §3.2 tightening. `other` is what the other source stated for this same
 * property; `applied` is the session's record of what imports filled.
 *  - A field the other source states differently is a conflict: it is not
 *    filled, and if it holds an import-filled value nobody changed, it goes
 *    back to Unknown (`cleared`). A person's value is never touched.
 *  - Everything else fills empty fields only, exactly as mergeImportFields.
 * @returns {{ form: object, conflicts: string[], cleared: string[] }}
 */
export function applyImportPatch(form, patch, { source, applied = {}, other = {}, noHoa = false } = {}) {
  const allowed = allowlistedPatch(patch, source);
  const next = { ...form };
  const conflicts = [];
  const cleared = [];
  const fill = {};
  const feeDisputed = noHoa && form?.hasHoa !== true;
  for (const [field, value] of Object.entries(allowed)) {
    if (isBlankValue(value)) continue;
    const stated = other?.[field];
    const disputed = (CONFLICTABLE.has(field) && !isBlankValue(stated) && !sameFieldValue(field, value, stated))
      || (field === 'hoaFeeMonthly' && feeDisputed && feeAmount(value) > 0);
    if (disputed) {
      conflicts.push(field);
      if (clearsImportValue(next, field, applied)) {
        next[field] = unknownValue(field);
        cleared.push(field);
      }
      continue;
    }
    fill[field] = value;
  }
  // Text saying "No HOA" arriving after a lookup filled a fee: the fee the
  // import filled (nobody changed it) goes back to Unknown, so Match reads HOA
  // as Unknown until a member chooses. A person's fee stays.
  if (feeDisputed && !cleared.includes('hoaFeeMonthly') && feeAmount(next.hoaFeeMonthly) > 0 && clearsImportValue(next, 'hoaFeeMonthly', applied)) {
    next.hoaFeeMonthly = unknownValue('hoaFeeMonthly');
    cleared.push('hoaFeeMonthly');
    if (!conflicts.includes('hoaFeeMonthly')) conflicts.push('hoaFeeMonthly');
  }
  return { form: mergeImportFields(next, fill), conflicts, cleared };
}

// Unknown for `field`, as a new home holds it ('' for text, null for the HOA
// fee and property type, whose columns take no empty string).
const EMPTY_HOME = emptyHome();
const unknownValue = (field) => (field in EMPTY_HOME ? EMPTY_HOME[field] : '');

// An import-filled value nobody changed since (so it may go back to Unknown).
const clearsImportValue = (form, field, applied) => field in (applied || {})
  && !isBlankValue(form?.[field]) && sameFieldValue(field, form[field], applied[field]);

/**
 * True when this listing text's Extraction V2 reading states there is no HOA
 * ("No HOA", "HOA: None"). Never applied (hasHoa stays confirm-only); it only
 * keeps a record's HOA fee from silently deciding HOA for Match (§3.2).
 */
export function textStatesNoHoa(extraction) {
  return Array.isArray(extraction?.facts)
    && extraction.facts.some((fact) => fact?.concept === 'hasHoa' && (fact.value === false || fact.value === 'false'));
}

/**
 * Pasted text applied to an Add Home draft (runAutofill). The text's own
 * statements are read against an empty home, so a field already filled still
 * shows what the text says; `recordFields` is what a property lookup stated.
 * @returns {{ form, own, conflicts, cleared }}
 */
export function applyPastedFields(home, findings, { applied = {}, recordFields = null, noHoa = false } = {}) {
  const own = allowlistedPatch(resolveImport(findings, {}).fieldPatch, 'text');
  const result = applyImportPatch(home, own, { source: 'text', applied, other: allowlistedPatch(recordFields || {}, 'record'), noHoa });
  return { ...result, own };
}

/**
 * A property lookup applied to an Add Home draft; `textFields` is what pasted
 * text stated, `noHoa` whether that text states there is no HOA (a fee above
 * $0 then fills nothing: HOA stays Unknown in Match until a member chooses).
 */
export function applyRecordFields(home, fields, { applied = {}, textFields = null, noHoa = false } = {}) {
  return applyImportPatch(home, fields, { source: 'record', applied, other: allowlistedPatch(textFields || {}, 'text'), noHoa });
}

/** The session's record of import-filled fields after one application. */
export function nextAppliedFields(applied = {}, before = {}, after = {}, cleared = []) {
  const out = { ...applied };
  for (const field of cleared) delete out[field];
  for (const [field, value] of Object.entries(appliedImportFields(before, after))) {
    if (!cleared.includes(field)) out[field] = value;
  }
  return out;
}

/* ------------------------- Conflicts in Add Home ------------------------- */

/**
 * The conflicts an Add Home draft holds: every conflictable field both sources
 * state differently. Order-independent: computed from the two sources' own
 * statements, never from which arrived first.
 * @returns {{ field, label, current, state: 'unknown'|'kept'|'chosen', options: { key, source, value }[] }[]}
 */
export function draftConflicts({ recordFields = {}, textFields = {}, form = {}, chosen = {} } = {}) {
  const out = [];
  for (const field of CONFLICT_FIELDS) {
    const record = recordFields?.[field];
    const text = textFields?.[field];
    if (isBlankValue(record) || isBlankValue(text) || sameFieldValue(field, record, text)) continue;
    const current = form?.[field];
    const state = field in chosen && sameFieldValue(field, chosen[field], current) ? 'chosen'
      : isBlankValue(current) ? 'unknown' : 'kept';
    out.push({
      field,
      label: CONFLICT_FIELD_LABELS[field] || field,
      current,
      state,
      options: [
        { key: 'record', source: 'property_record', value: record },
        { key: 'text', source: 'pasted_text', value: text },
      ],
    });
  }
  return out;
}

/* ------------------------- Conflicts on a saved home ------------------------- */

const RECORD_SOURCES = new Set(['rentcast', 'rentcast_property', 'rentcast_listing']);
const TEXT_SOURCES = new Set(['pasted_text', 'share_text', 'share_url', 'typed_address']);

/** The family a capture belongs to: 'record' (RentCast) or 'text' (a listing a buyer gave). */
export function captureFamily(capture) {
  if (!capture) return null;
  const source = capture.source === 'legacy_snapshot' ? capture.legacyOrigin : capture.source;
  if (RECORD_SOURCES.has(source)) return 'record';
  if (TEXT_SOURCES.has(source)) return 'text';
  return null;
}

export const EVIDENCE_SOURCE_LABELS = Object.freeze({
  rentcast: 'Property & listing records', rentcast_property: 'Property record', rentcast_listing: 'Listing record',
  pasted_text: 'Listing you pasted', share_text: 'Shared listing', share_url: 'Listing link', typed_address: 'Typed address',
});

export function evidenceSourceLabel(capture) {
  if (!capture) return 'Listing';
  const source = capture.source === 'legacy_snapshot' ? capture.legacyOrigin : capture.source;
  return EVIDENCE_SOURCE_LABELS[source] || 'Listing';
}

const captureDate = (capture) => capture?.capturedAt || capture?.addedAt || null;

/**
 * Conflicts between this property's captures on a saved home (§3.2), read from
 * the stored evidence each time (no storage of its own, any order of captures).
 * Only captures for this home's address count (evidenceForAddress), so another
 * property's evidence never makes or settles a conflict.
 *  - state 'unknown': the field is empty and stays Unknown until a member chooses;
 *  - state 'kept': the field holds a value nobody chose here; it stays;
 *  - state 'chosen': a member chose the current value in this conflict.
 * Also returns `statedTwice`: one listing stating two values (read-only, with quotes).
 */
export function savedConflicts(home) {
  const listingImport = home?.listingImport;
  if (!listingImport || typeof listingImport !== 'object') return { conflicts: [], statedTwice: [] };
  const evidence = evidenceForAddress(listingImport, home?.address);
  const captures = new Map(evidence.captures.map((capture) => [capture.id, capture]));
  const byField = new Map();
  for (const item of evidence.items) {
    if (item.matchUse !== MATCH_USE.APPLIED || !CONFLICTABLE.has(item.concept)) continue;
    for (const id of item.captureIds || []) {
      const capture = captures.get(id);
      if (!capture || !captureFamily(capture)) continue;
      const values = byField.get(item.concept) || [];
      let option = values.find((entry) => sameFieldValue(item.concept, entry.value, item.value));
      if (!option) { option = { value: item.value, sources: [] }; values.push(option); }
      if (!option.sources.some((source) => source.captureId === id)) {
        option.sources.push({ captureId: id, label: evidenceSourceLabel(capture), date: captureDate(capture), quote: item.quotesByCapture?.[id] || null });
      }
      byField.set(item.concept, values);
    }
  }
  const conflicts = [];
  for (const field of CONFLICT_FIELDS) {
    const values = byField.get(field);
    if (!values || values.length < 2) continue;
    const current = home?.[field];
    const record = attributionFor(listingImport, field, current);
    const state = record?.action === 'chose_in_conflict' ? 'chosen' : isBlankValue(current) ? 'unknown' : 'kept';
    conflicts.push({
      field,
      label: CONFLICT_FIELD_LABELS[field] || field,
      current,
      state,
      options: values.map((entry, index) => ({ key: `${field}:${index}`, value: entry.value, sources: entry.sources })),
    });
  }
  const statedTwice = evidence.conflicts
    .filter((conflict) => conflict.quotes?.length)
    .map((conflict) => {
      const capture = captures.get((conflict.captureIds || [])[0]);
      return { concept: conflict.concept, label: CONFLICT_FIELD_LABELS[conflict.concept] || conflict.concept, quotes: conflict.quotes, source: evidenceSourceLabel(capture), date: captureDate(capture) };
    });
  return { conflicts, statedTwice };
}

/* ----------------------------- Confirm-only offers ---------------------------- */

const LAYOUT_BY_STORIES = Object.freeze({ 1: 'Ranch / Single Story', 2: 'Two Story' });
const hasLayout = (value) => (Array.isArray(value) ? value.length > 0 : !isBlankValue(value));
function feeAmount(value) {
  if (isBlankValue(value)) return null;
  const n = Number(String(value).replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** This property's statements of one concept, each with its capture. */
function statementsOf(evidence, concept, family = null) {
  const captures = new Map(evidence.captures.map((capture) => [capture.id, capture]));
  const out = [];
  for (const item of evidence.items) {
    if (item.concept !== concept) continue;
    for (const id of item.captureIds || []) {
      const capture = captures.get(id);
      if (!capture || (family && captureFamily(capture) !== family)) continue;
      out.push({ value: item.value, kind: item.kind, capture, quote: item.quotesByCapture?.[id] || item.quote || null });
    }
  }
  return out;
}

/** What the property record (RentCast) stated about a listing fact, for this home's address. */
export function recordFact(home, key) {
  const listingImport = home?.listingImport;
  if (!listingImport || typeof listingImport !== 'object') return null;
  const evidence = evidenceForAddress(listingImport, home?.address);
  const found = statementsOf(evidence, `listingFact:${key}`, 'record')[0];
  return found ? { value: found.value, capture: found.capture } : null;
}

/** Stories from the property record for this home, or null (1–9 only). */
export function recordStories(home) {
  const fact = recordFact(home, 'stories');
  const stories = Number(fact?.value);
  return fact && Number.isInteger(stories) && stories > 0 && stories < 10 ? { stories, capture: fact.capture } : null;
}

/** The property record lists a garage (a flag or a garage kind, never a carport). */
export function recordGarage(home) {
  const fact = recordFact(home, 'garageType');
  if (!fact) return null;
  const value = fact.value;
  const says = value === true || (typeof value === 'string' && /\bgarage\b/i.test(value) && !/\b(?:carport|none|no)\b/i.test(value));
  return says ? { value, capture: fact.capture } : null;
}

/**
 * Shared facts offered for a member to confirm (§3.3, §10). Nothing here is
 * written until a member answers; "No" and "Not sure" leave the fact Unknown.
 *  - No HOA: listing text stating "No HOA" / "Has HOA: No", for a home to buy
 *    whose HOA status is Unknown. A fee above $0 anywhere for this property
 *    makes it a conflict instead (noHoaReading already reads that as Unknown).
 *  - Layout: the property record's stories, for an empty layout: 1 → Ranch /
 *    Single Story, 2 → Two Story; never Split Level. An inferred suggestion.
 * @returns {{ offers: object[], hoaConflict: object|null }}
 */
export function sharedFactOffers(home, { rental = false } = {}) {
  const offers = [];
  let hoaConflict = null;
  const listingImport = home?.listingImport;
  if (!listingImport || typeof listingImport !== 'object') return { offers, hoaConflict };
  const evidence = evidenceForAddress(listingImport, home?.address);

  if (!rental && home?.hasHoa !== true && home?.hasHoa !== false) {
    const none = statementsOf(evidence, 'hasHoa', 'text').find((entry) => entry.value === false || entry.value === 'false');
    if (none) {
      const fees = [
        ...(feeAmount(home?.hoaFeeMonthly) > 0 ? [{ amount: feeAmount(home.hoaFeeMonthly), source: 'HOA fee on this home', date: null }] : []),
        ...statementsOf(evidence, 'hoaFeeMonthly').filter((entry) => feeAmount(entry.value) > 0)
          .map((entry) => ({ amount: feeAmount(entry.value), source: evidenceSourceLabel(entry.capture), date: captureDate(entry.capture) })),
      ];
      const evidenceNote = { source: evidenceSourceLabel(none.capture), date: captureDate(none.capture), quote: none.quote };
      if (fees.length) {
        hoaConflict = { field: 'hasHoa', none: evidenceNote, fee: fees[0] };
      } else {
        offers.push({ id: 'hasHoa:false', field: 'hasHoa', patch: { hasHoa: false }, question: 'Is there no HOA?', answerLabel: 'No HOA', kind: 'reported_fact', ...evidenceNote });
      }
    }
  }

  if (!hasLayout(home?.homeLayout)) {
    const record = recordStories(home);
    const layout = record && LAYOUT_BY_STORIES[record.stories];
    if (layout) {
      offers.push({
        id: `homeLayout:${layout}`, field: 'homeLayout', patch: { homeLayout: [layout] },
        question: record.stories === 1 ? 'Is this a single-story home?' : 'Is this a two-story home?',
        answerLabel: record.stories === 1 ? 'Ranch / single story' : 'Two-story',
        kind: 'inferred_suggestion', source: evidenceSourceLabel(record.capture), date: captureDate(record.capture),
        quote: `${record.stories} ${record.stories === 1 ? 'story' : 'stories'}`,
      });
    }
  }
  return { offers, hoaConflict };
}

/* --------------------- What a member's choice rests on --------------------- */

/**
 * Package 5b review: the evidence a member's choice or confirmation was made
 * on, as the home stands now. `claim` is what the member saw:
 *  - { type: 'conflict', field, value }: this property's sources still
 *    disagree on `field`, and one of them states `value`;
 *  - { type: 'offer', id, rental }: the same offer is still made;
 *  - { type: 'hoa', key, rental }: the No HOA / fee disagreement still stands.
 * Read for the home's CURRENT address only, so evidence for another property
 * (the address was changed since the member's view) never supports it.
 */
export function evidenceSupports(home, claim) {
  if (!claim || typeof claim !== 'object') return false;
  if (claim.type === 'conflict') {
    const conflict = savedConflicts(home).conflicts.find((entry) => entry.field === claim.field);
    return !!conflict && conflict.options.some((option) => sameFieldValue(claim.field, option.value, claim.value));
  }
  const { offers, hoaConflict } = sharedFactOffers(home, { rental: !!claim.rental });
  if (claim.type === 'offer') return offers.some((offer) => offer.id === claim.id);
  if (claim.type === 'hoa') return !!hoaConflict;
  return false;
}

/** The home fields evidenceSupports reads for `claim` (besides address and the snapshot). */
export function evidenceClaimFields(claim) {
  if (claim?.type === 'conflict') return CONFLICTABLE.has(claim.field) ? [claim.field] : [];
  return ['hasHoa', 'hoaFeeMonthly', 'homeLayout'];
}

// Pinned in 5a: extracted facts are never applied without a member's action.
export const AUTO_APPLIES_EXTRACTED_FACTS = EXTRACTED_FACTS_AUTO_APPLY;
