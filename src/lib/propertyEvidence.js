// Property Evidence store, Package 5a (docs/property-evidence-match-spec.md §2, §6).
//
// Pure helpers: nothing here reads or writes the database. The evidence lives
// in the existing homes.listing_import snapshot under one additive key,
// `evidence` (no migration). It records:
//   - captures: where evidence came from and when (pasted text, a RentCast lookup);
//   - items: what each capture stated, with its kind and a short quote;
//   - conflicts: concepts a capture contradicted itself on;
//   - attribution: which member performed which recorded action on a shared fact.
//
// Rules this module keeps:
//   - Evidence never changes Match by itself. Package 5a stores and reads it; it
//     applies nothing. EXTRACTED_FACTS_AUTO_APPLY stays false (founder decision F-4).
//   - Raw listing text is never stored: only a quote of at most QUOTE_MAX characters
//     per item.
//   - Captures are append-only. Repeats merge (dedup); nothing is dropped to fit.
//     A snapshot over the hard limit is refused as a whole, visibly.
//   - Authorship is never inferred. `attribution` holds only actions a client
//     helper recorded at the moment of the write. A value that merely equals a
//     captured value says nothing about who entered it.

import { propertyAddressKey } from './rentcast.js';

export const EVIDENCE_VERSION = 1;
export const QUOTE_MAX = 240;
// Above this, an append is refused (never truncated): see appendCapture.
export const EVIDENCE_HARD_LIMIT_BYTES = 256 * 1024;
// Confirm-first is mandatory until real-device validation and a separate
// founder approval (F-4). This is a code constant, not a runtime flag.
export const EXTRACTED_FACTS_AUTO_APPLY = false;

// The same values as extractListing.js (a test checks they stay equal). Kept
// here so the save path doesn't pull the extraction engine into its bundle.
export const EVIDENCE_KIND = Object.freeze({
  REPORTED_FACT: 'reported_fact',
  INFERRED_SUGGESTION: 'inferred_suggestion',
  SUBJECTIVE_CLAIM: 'subjective_claim',
  PERSONAL_OBSERVATION: 'personal_observation',
});
export const MATCH_USE = Object.freeze({ APPLIED: 'applied_field', AFTER_CONFIRMATION: 'after_confirmation', NEVER: 'never' });
export const EVIDENCE_STRENGTH = Object.freeze({ AUTHORITATIVE: 'authoritative', EXPLICIT: 'explicit', CANDIDATE: 'candidate' });
export const CAPTURE_SOURCES = Object.freeze([
  'pasted_text', 'share_url', 'share_text', 'typed_address',
  'rentcast_property', 'rentcast_listing',
  // Today's lookup asks both RentCast endpoints at once and merges them; until
  // Package 5d splits the request, its capture names both endpoints.
  'rentcast',
  // Derived from a snapshot saved before Package 5a (never written as new).
  'legacy_snapshot',
]);
// Personal observations (answers, ratings, dismissals) belong to one member and
// are never stored in shared evidence.
const SHARED_KINDS = new Set([EVIDENCE_KIND.REPORTED_FACT, EVIDENCE_KIND.INFERRED_SUGGESTION, EVIDENCE_KIND.SUBJECTIVE_CLAIM]);

export const ATTRIBUTION_ACTIONS = Object.freeze({
  ENTERED: 'entered',                       // a member typed or chose the value
  FILLED_FROM_LISTING: 'filled_from_listing', // the import filled an empty field and the member saved it unchanged
  CONFIRMED_FROM_LISTING: 'confirmed_from_listing', // the member tapped Use / Confirm on listing evidence
  CHOSE_IN_CONFLICT: 'chose_in_conflict',   // the member picked one of conflicting values
});
const ACTIONS = new Set(Object.values(ATTRIBUTION_ACTIONS));

// Shared property facts whose author is recorded. Free text (notes, pros, cons)
// has its own conflict guard, and coordinates and photos are not facts a member
// states, so they are left out.
export const ATTRIBUTED_FIELDS = Object.freeze([
  'address', 'crossroads', 'listingUrl', 'price', 'estMonthly', 'sqft', 'beds', 'baths', 'lotSize',
  'garageSpaces', 'yearBuilt', 'daysOnMarket', 'homeLayout', 'homeCondition',
  'primaryBedroomLocation', 'secondaryBedroomLocation', 'hoaFeeMonthly', 'propertyTaxAnnual',
  'propertyTaxYear', 'basementNotes', 'schoolsNotes', 'conditionNotes', 'propertyType', 'availableOn',
  'petsAllowed', 'utilitiesIncluded', 'inUnitLaundry', 'propertyName', 'selectedFloorPlanName',
  'selectedUnitLabel', 'listingId', 'heating', 'cooling', 'exterior', 'roof', 'garageType',
  'basementStyle', 'basementCondition', 'schoolDistrict', 'elementarySchool', 'middleSchool',
  'highSchool', 'laundryLocation', 'hasHoa',
]);
const ATTRIBUTED = new Set(ATTRIBUTED_FIELDS);

/* ------------------------------- values ---------------------------------- */

export function isBlankValue(value) {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
    || (Array.isArray(value) && value.length === 0);
}

// One comparable form for a stored value: "$450,000" and 450000 agree; arrays
// compare as sets; booleans stay booleans (false is a value, not blank).
export function comparableValue(value) {
  if (isBlankValue(value)) return null;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Array.isArray(value)) return value.map((item) => String(item).trim().toLowerCase()).sort().join('|');
  const text = String(value).trim();
  const numeric = text.replace(/[$,\s]/g, '');
  return /^-?\d+(\.\d+)?$/.test(numeric) ? String(Number(numeric)) : text.toLowerCase();
}

export const sameValue = (a, b) => comparableValue(a) === comparableValue(b);

export function quote(text) {
  if (text === null || text === undefined) return null;
  const clean = String(text).replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  return clean.length > QUOTE_MAX ? `${clean.slice(0, QUOTE_MAX - 1)}…` : clean;
}

// A short, stable, non-cryptographic hash (FNV-1a) for ids. Never a security boundary.
function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}

/* ------------------------------ evidence --------------------------------- */

export function emptyEvidence() {
  return { version: EVIDENCE_VERSION, captures: [], items: [], conflicts: [], attribution: {} };
}

function cleanEvidence(raw) {
  const base = emptyEvidence();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  return {
    version: EVIDENCE_VERSION,
    captures: Array.isArray(raw.captures) ? raw.captures.filter((c) => c && typeof c.id === 'string') : [],
    items: Array.isArray(raw.items) ? raw.items.filter((i) => i && typeof i.concept === 'string') : [],
    conflicts: Array.isArray(raw.conflicts) ? raw.conflicts.filter((c) => c && typeof c.concept === 'string') : [],
    attribution: raw.attribution && typeof raw.attribution === 'object' && !Array.isArray(raw.attribution) ? { ...raw.attribution } : {},
  };
}

const itemKey = (item, source) => `${item.concept}|${comparableValue(item.value) ?? ''}|${source}`;

function makeItem({ concept, value, kind, matchUse, strength, quote: text, destination = null }, capture) {
  if (!concept || !SHARED_KINDS.has(kind)) return null;
  const item = {
    concept,
    value: value === undefined ? null : value,
    kind,
    matchUse: Object.values(MATCH_USE).includes(matchUse) ? matchUse : MATCH_USE.NEVER,
    evidenceStrength: Object.values(EVIDENCE_STRENGTH).includes(strength) ? strength : EVIDENCE_STRENGTH.EXPLICIT,
    quote: quote(text),
    source: capture.source,
    captureIds: [capture.id],
  };
  if (destination) item.destination = destination;
  item.id = `ev_${hash(itemKey(item, capture.source))}`;
  return item;
}

function makeCapture({ source, capturedAt, addedAt, addedBy, address, extractionVersion = null, extra = {} }) {
  const at = addedAt || new Date().toISOString();
  const addressKey = address ? propertyAddressKey(address) : null;
  const capture = {
    source: CAPTURE_SOURCES.includes(source) ? source : 'pasted_text',
    capturedAt: capturedAt || at,
    addedAt: at,
    addedBy: addedBy || null,
    addressKey,
    ...(extractionVersion ? { extractionVersion } : {}),
    ...extra,
  };
  capture.id = `cap_${hash(`${capture.source}|${capture.capturedAt}|${addressKey || ''}|${capture.addedBy || ''}`)}`;
  return capture;
}

/**
 * A capture from the Extraction V2 contract (extractListingEvidence). Kinds and
 * Match use are taken as given; a reported fact may later be downgraded to an
 * inferred suggestion, never the reverse (Package 5b classifies prose rules).
 */
export function captureFromExtraction(extraction, { addedBy = null, addedAt = null, address = null } = {}) {
  if (!extraction || typeof extraction !== 'object') return null;
  const capture = makeCapture({
    source: extraction.source || 'pasted_text',
    capturedAt: extraction.capturedAt,
    addedAt,
    addedBy,
    address: address || extraction.address?.value || null,
    extractionVersion: extraction.version || null,
    extra: {
      ...(extraction.status ? { listingStatus: { value: extraction.status.value ?? null, capturedAt: extraction.status.capturedAt ?? extraction.capturedAt ?? null } } : {}),
      ...(extraction.setAside && Object.keys(extraction.setAside).length ? { setAside: { ...extraction.setAside } } : {}),
    },
  });
  const items = [
    ...(extraction.facts || []).map((fact) => makeItem({
      concept: fact.concept,
      value: fact.value,
      // As given; a personal observation is refused by makeItem (never shared evidence).
      kind: fact.kind || EVIDENCE_KIND.REPORTED_FACT,
      matchUse: fact.matchUse,
      strength: EVIDENCE_STRENGTH.EXPLICIT,
      quote: fact.evidence,
    }, capture)),
    // Each claim is its own item (its words are its value), shown as "the
    // listing describes it as…" and never used by Match.
    ...(extraction.claims || []).map((claim) => makeItem({
      concept: 'subjectiveClaim',
      value: quote(claim.evidence || claim.text),
      kind: EVIDENCE_KIND.SUBJECTIVE_CLAIM,
      matchUse: MATCH_USE.NEVER,
      strength: EVIDENCE_STRENGTH.CANDIDATE,
      quote: claim.evidence || claim.text,
    }, capture)),
  ].filter(Boolean);
  const conflicts = (extraction.conflicts || []).map((conflict) => ({
    concept: conflict.concept,
    values: [],
    quotes: (conflict.evidence || []).map(quote).filter(Boolean),
    captureIds: [capture.id],
  }));
  return { capture, items, conflicts };
}

const isRentCastResult = (result) => result && result.source !== 'raw-text';

function rentCastSource(result) {
  const sources = result?.sources || {};
  const property = sources.property === 'ok';
  const listing = sources.listing === 'ok';
  if (property && !listing) return 'rentcast_property';
  if (listing && !property) return 'rentcast_listing';
  return 'rentcast';
}

/**
 * The captures an Add Home import result holds, as items. This is also how a
 * snapshot saved before Package 5a is read (evidenceView), so old and new
 * snapshots describe the same evidence the same way.
 *  - `fields` the import filled (allowlisted basics) are reported facts used as
 *    applied fields, exactly as today.
 *  - Home Facts the buyer used (`pastedFacts`) and ones offered but not used
 *    (`offeredFacts`), and description features, are confirm-only.
 *  - RentCast `listingFacts` are context only (never Match by themselves).
 */
export function capturesFromImportResult(result, { addedBy = null, addedAt = null, address = null, legacy = false } = {}) {
  if (!result || typeof result !== 'object') return [];
  const at = addedAt || result.importedAt || null;
  const out = [];
  const fields = result.fields && typeof result.fields === 'object' ? result.fields : {};
  const pastedFieldSet = new Set(Array.isArray(result.pastedFields) ? result.pastedFields : []);
  const pastedFactFields = new Set((result.pastedFacts || []).map((item) => item?.field));
  const text = !isRentCastResult(result) || result.source === 'pasted_text';
  const sourceOf = (base) => (legacy ? 'legacy_snapshot' : base);

  const textFields = Object.entries(fields).filter(([key]) => text || pastedFieldSet.has(key));
  const textFacts = [
    ...(result.pastedFacts || []).map((item) => ({ ...item, used: true })),
    ...(result.offeredFacts || []).map((item) => ({ ...item, used: false })),
  ].filter((item) => item && item.field);
  const textFeatures = (result.descriptionFeatures || []).filter((item) => item && (text || item.sourceType === 'listing_text'));

  if (textFields.length || textFacts.length || textFeatures.length) {
    const capture = makeCapture({ source: sourceOf('pasted_text'), capturedAt: at, addedAt: at, addedBy, address, extra: legacy ? { legacyOrigin: 'pasted_text' } : {} });
    const items = [
      ...textFields.filter(([key]) => !pastedFactFields.has(key)).map(([concept, value]) => makeItem({ concept, value, kind: EVIDENCE_KIND.REPORTED_FACT, matchUse: MATCH_USE.APPLIED, strength: EVIDENCE_STRENGTH.EXPLICIT, quote: null }, capture)),
      ...textFacts.map((item) => makeItem({ concept: item.field, value: item.value, kind: EVIDENCE_KIND.REPORTED_FACT, matchUse: MATCH_USE.AFTER_CONFIRMATION, strength: EVIDENCE_STRENGTH.EXPLICIT, quote: item.evidence, destination: { scope: 'shared', field: item.field } }, capture)),
      ...textFeatures.map((item) => makeItem({ concept: item.concept || item.key || item.id, value: item.stated ?? item.value ?? true, kind: EVIDENCE_KIND.REPORTED_FACT, matchUse: MATCH_USE.AFTER_CONFIRMATION, strength: EVIDENCE_STRENGTH.EXPLICIT, quote: item.evidence }, capture)),
    ].filter(Boolean);
    out.push({ capture, items, conflicts: [] });
  }

  if (isRentCastResult(result) && result.source !== 'pasted_text') {
    const providerFields = Object.entries(fields).filter(([key]) => !pastedFieldSet.has(key) && !pastedFactFields.has(key));
    const facts = (result.listingFacts || []).filter((item) => item && item.key);
    const features = (result.descriptionFeatures || []).filter((item) => item && item.sourceType !== 'listing_text');
    if (providerFields.length || facts.length || features.length || result.listing) {
      const listing = result.listing && typeof result.listing === 'object' ? result.listing : null;
      const capture = makeCapture({
        source: sourceOf(rentCastSource(result)),
        capturedAt: at,
        addedAt: at,
        addedBy,
        address: address || result.searchedAddress || null,
        extra: {
          ...(result.sources ? { endpoints: { ...result.sources } } : {}),
          ...(listing ? { listingStatus: { value: listing.status ?? null, capturedAt: at }, lastSeenDate: listing.lastSeenDate ?? null } : {}),
          ...(legacy ? { legacyOrigin: 'rentcast' } : {}),
        },
      });
      const items = [
        ...providerFields.map(([concept, value]) => makeItem({ concept, value, kind: EVIDENCE_KIND.REPORTED_FACT, matchUse: MATCH_USE.APPLIED, strength: EVIDENCE_STRENGTH.AUTHORITATIVE, quote: null }, capture)),
        ...facts.map((item) => makeItem({ concept: `listingFact:${item.key}`, value: item.value, kind: EVIDENCE_KIND.REPORTED_FACT, matchUse: MATCH_USE.NEVER, strength: EVIDENCE_STRENGTH.AUTHORITATIVE, quote: item.label ? `${item.label}: ${item.value}` : null }, capture)),
        ...features.map((item) => makeItem({ concept: item.concept || item.key || item.id, value: item.stated ?? item.value ?? true, kind: EVIDENCE_KIND.REPORTED_FACT, matchUse: MATCH_USE.AFTER_CONFIRMATION, strength: EVIDENCE_STRENGTH.AUTHORITATIVE, quote: item.evidence }, capture)),
      ].filter(Boolean);
      out.push({ capture, items, conflicts: [] });
    }
  }
  return out;
}

/**
 * One evidence view of any snapshot. A snapshot written by Package 5a carries
 * `evidence`; an older one is read through its legacy keys, without rewriting it.
 */
export function evidenceView(listingImport) {
  if (!listingImport || typeof listingImport !== 'object') return emptyEvidence();
  const stored = cleanEvidence(listingImport.evidence);
  if (listingImport.evidence) return stored;
  const legacy = capturesFromImportResult(listingImport, { addedAt: listingImport.importedAt || null, legacy: true });
  return legacy.reduce((evidence, capture) => mergeCapture(evidence, capture), stored);
}

/** Adds one capture; a repeat of the same concept, value and source merges. */
export function mergeCapture(evidence, { capture, items = [], conflicts = [] }) {
  const next = cleanEvidence(evidence);
  if (!capture?.id) return next;
  if (!next.captures.some((c) => c.id === capture.id)) next.captures = [...next.captures, capture];
  const byKey = new Map(next.items.map((item) => [itemKey(item, item.source), item]));
  for (const item of items) {
    if (!item) continue;
    const key = itemKey(item, item.source);
    const existing = byKey.get(key);
    if (existing) {
      byKey.set(key, {
        ...existing,
        captureIds: [...new Set([...(existing.captureIds || []), ...(item.captureIds || [])])],
        quote: existing.quote || item.quote,
      });
    } else {
      byKey.set(key, item);
    }
  }
  next.items = [...byKey.values()];
  const byConcept = new Map(next.conflicts.map((conflict) => [conflict.concept, conflict]));
  for (const conflict of conflicts) {
    const existing = byConcept.get(conflict.concept);
    byConcept.set(conflict.concept, existing ? {
      ...existing,
      quotes: [...new Set([...(existing.quotes || []), ...(conflict.quotes || [])])],
      captureIds: [...new Set([...(existing.captureIds || []), ...(conflict.captureIds || [])])],
    } : conflict);
  }
  next.conflicts = [...byConcept.values()];
  return next;
}

/** Merges two evidence objects (stored and incoming). Nothing is dropped. */
export function mergeEvidence(current, incoming) {
  const a = cleanEvidence(current);
  const b = cleanEvidence(incoming);
  let merged = { ...a, attribution: { ...a.attribution } };
  for (const capture of b.captures) {
    merged = mergeCapture(merged, {
      capture,
      items: b.items.filter((item) => (item.captureIds || []).includes(capture.id)),
      conflicts: b.conflicts.filter((conflict) => (conflict.captureIds || []).includes(capture.id)),
    });
  }
  // Attribution: the later recorded action for a field wins.
  for (const [field, record] of Object.entries(b.attribution)) {
    const prior = merged.attribution[field];
    if (!prior || String(record?.at || '') >= String(prior?.at || '')) merged.attribution[field] = record;
  }
  return merged;
}

export function evidenceBytes(listingImport) {
  return new TextEncoder().encode(JSON.stringify(listingImport ?? null)).length;
}

export class EvidenceTooLargeError extends Error {
  constructor(bytes) {
    super("We couldn't keep everything from this listing on the home. Nothing was changed.");
    this.name = 'EvidenceTooLargeError';
    this.code = 'FLH_EVIDENCE_TOO_LARGE';
    this.bytes = bytes;
  }
}

export class EvidenceIdentityError extends Error {
  constructor() {
    super('This evidence is about a different property, so it was not added to this home.');
    this.name = 'EvidenceIdentityError';
    this.code = 'FLH_EVIDENCE_IDENTITY';
  }
}

/**
 * A capture belongs to a home only when both addresses have a strict identity
 * (#211 propertyAddressKey) and the identities are equal. Anything else is refused.
 */
export function captureFitsHome(capture, homeAddress) {
  const homeKey = propertyAddressKey(homeAddress || '');
  return !!(homeKey && capture?.addressKey && capture.addressKey === homeKey);
}

/**
 * The snapshot after appending one capture to a saved home. Refuses a capture
 * for another property and a result over the hard size limit; never trims.
 */
export function appendCapture(listingImport, entry, { homeAddress } = {}) {
  if (!entry?.capture) return listingImport ?? null;
  if (!captureFitsHome(entry.capture, homeAddress)) throw new EvidenceIdentityError();
  const base = listingImport && typeof listingImport === 'object' ? listingImport : {};
  const next = { ...base, evidence: mergeCapture(evidenceView(base), entry) };
  const bytes = evidenceBytes(next);
  if (bytes > EVIDENCE_HARD_LIMIT_BYTES) throw new EvidenceTooLargeError(bytes);
  return next;
}

/**
 * The snapshot to store when a save carries a snapshot of its own.
 *  - No incoming snapshot, or one that is not newer than what is stored (an
 *    editor's stale copy): the stored snapshot stands untouched.
 *  - A newer import (later importedAt): its top-level keys replace the stored
 *    ones, as today, but the stored evidence, including evidence derived from a
 *    legacy snapshot, and attribution are kept and merged, so nothing is lost.
 */
export function mergeListingImport(stored, incoming) {
  const hasStored = stored && typeof stored === 'object';
  if (!incoming || typeof incoming !== 'object') return hasStored ? stored : null;
  if (!hasStored) return incoming;
  const newer = typeof incoming.importedAt === 'string' && (!stored.importedAt || incoming.importedAt > stored.importedAt);
  if (!newer) return stored;
  const evidence = mergeEvidence(evidenceView(stored), evidenceView(incoming));
  return { ...incoming, evidence };
}

/**
 * What a snapshot says about the listing, without the recorded attribution:
 * null when it holds nothing listing-derived (a home added by hand whose
 * snapshot only records who entered its facts). This is how "no snapshot from
 * that property" and "the listing snapshot is unchanged" are checked now that
 * attribution shares the column.
 */
export function listingContent(listingImport) {
  if (!listingImport || typeof listingImport !== 'object') return null;
  const { evidence, ...rest } = listingImport;
  if (!evidence || typeof evidence !== 'object') return Object.keys(rest).length ? listingImport : null;
  const { attribution: _attribution, ...evidenceRest } = evidence;
  // Evidence derived from a legacy snapshot's own keys restates those keys, so
  // it is not compared again: a legacy snapshot reads back as it was written.
  const own = (list) => (Array.isArray(list) ? list.filter((entry) => entry?.source !== 'legacy_snapshot') : list);
  const kept = { ...evidenceRest, captures: own(evidenceRest.captures), items: own(evidenceRest.items) };
  const listed = ['captures', 'items', 'conflicts'].some((key) => Array.isArray(kept[key]) && kept[key].length);
  if (!Object.keys(rest).length && !listed) return null;
  return listed ? { ...rest, evidence: kept } : rest;
}

/* ----------------------------- attribution ------------------------------- */

/**
 * Records the action a member performed on each changed field. `changes` is
 * { field: newValue }; `actions` optionally names a non-default action per
 * field (default: entered). Unknown fields and actions are ignored. Clearing a
 * field removes its attribution: a blank value has no author.
 */
export function recordAttribution(listingImport, changes = {}, { userId, at = new Date().toISOString(), actions = {} } = {}) {
  if (!userId) return listingImport ?? null;
  const fields = Object.keys(changes).filter((field) => ATTRIBUTED.has(field));
  if (!fields.length) return listingImport ?? null;
  const base = listingImport && typeof listingImport === 'object' ? listingImport : {};
  const evidence = evidenceView(base);
  const attribution = { ...evidence.attribution };
  for (const field of fields) {
    const value = changes[field];
    if (isBlankValue(value)) { delete attribution[field]; continue; }
    const action = ACTIONS.has(actions[field]) ? actions[field] : ATTRIBUTION_ACTIONS.ENTERED;
    attribution[field] = { userId, at, action, value };
  }
  return { ...base, evidence: { ...evidence, attribution } };
}

/**
 * The recorded action behind a field's current value, or null. A record counts
 * only while the field still holds exactly the value that was recorded; any
 * other write since then (another path, another member) voids it.
 */
export function attributionFor(listingImport, field, currentValue) {
  const record = listingImport?.evidence?.attribution?.[field];
  if (!record || !record.userId || !ACTIONS.has(record.action)) return null;
  if (isBlankValue(currentValue) || !sameValue(record.value, currentValue)) return null;
  return record;
}

/**
 * The fields a save changes, compared with the stored values: { field: value }.
 * `current` and `next` are home-shaped objects (camelCase).
 */
export function attributedChanges(current = {}, next = {}) {
  const out = {};
  for (const field of ATTRIBUTED_FIELDS) {
    if (!(field in (next || {}))) continue;
    if (next[field] === undefined) continue;
    if (!sameValue(current?.[field], next[field])) out[field] = next[field];
  }
  return out;
}

/* --------------------------- address established ------------------------- */

/**
 * Plan §R9, with founder decision F-5: an address is established when
 *  - the buyer confirmed it (chose it from Places Autocomplete, confirmed it in
 *    the import action, or it is a saved home's address); or
 *  - two independent sources agree on it (text and listing link, or either one
 *    and the Autocomplete choice).
 * A single source, including a structured high-confidence listing link, is not
 * enough. An address in conflict, or text naming two homes, never is.
 *
 * @param {{ address?: string, confirmedByBuyer?: boolean, saved?: boolean,
 *   textAddress?: string|null, urlAddress?: string|null, autocompleteAddress?: string|null,
 *   conflict?: boolean }} input
 * @param {(a: string, b: string) => boolean} same  strict comparison (sameListedAddress)
 */
export function isAddressEstablished(input = {}, same) {
  const address = String(input.address || '').trim();
  if (!address || input.conflict) return false;
  if (!propertyAddressKey(address)) return false;
  if (input.saved || input.confirmedByBuyer) return true;
  const agree = (value) => !!(value && typeof same === 'function' && same(value, address));
  // Each independent source that names this same property. Two are needed.
  return [input.textAddress, input.urlAddress, input.autocompleteAddress].filter(agree).length >= 2;
}
