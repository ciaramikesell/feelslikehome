// What Add Home persists from a RentCast import, and when the imported map
// point can be trusted. Pure, so the save path and the tests share it.
//
// homes.listing_import (jsonb, no migration) keeps the snapshot that proves what
// came "From listing" (homeProvenance). Alongside the imported fields it records
// where they came from and how fresh the listing was, so a later reader can tell
// property-record facts, listing facts and the buyer's own edits apart.

import { addressFingerprint, normalizeAddress, validMapPoint } from './commute.js';
import { ATTRIBUTION_ACTIONS, capturesFromImportResult, emptyEvidence, mergeCapture, sameValue } from './propertyEvidence.js';

// The evidence a new snapshot carries (Package 5a, propertyEvidence.js): the
// same import result read as captures and items, plus who added it. The
// top-level keys stay exactly as before, so every existing reader is unchanged.
function snapshotEvidence(importResult, importedAt, { addedBy = null, address = null } = {}) {
  return capturesFromImportResult(importResult, { addedBy, addedAt: importedAt, address })
    .reduce((evidence, entry) => mergeCapture(evidence, entry), emptyEvidence());
}

/**
 * Package 5d review: the endpoint checks this Add Home draft holds for its
 * property ({ address, checks }: checks as rentcastParts.endpointChecks gives
 * them) joined to what is saved, so the saved home keeps each endpoint's own
 * answer and request time. That includes "no record": a lookup that found
 * nothing, or found nothing on one endpoint while the other failed, still
 * leaves its no-record checks on the home, so neither is paid for again
 * (§5.5, §5.6). An error is never a check and is never saved. Checks for
 * another property than the draft's are dropped.
 */
const CHECK_STATES = new Set(['ok', 'mismatch', 'empty']);
export function withEndpointChecks(importResult, draft = null, { address = '', same = null } = {}) {
  const checks = Object.fromEntries(Object.entries(draft?.checks || {})
    .filter(([part, check]) => ['property', 'listing'].includes(part) && check && CHECK_STATES.has(check.status))
    .map(([part, check]) => [part, { status: check.status, requestedAt: typeof check.requestedAt === 'string' ? check.requestedAt : null }]));
  if (!Object.keys(checks).length || !draft?.address) return importResult;
  if (address && typeof same === 'function' && !same(address, draft.address)) return importResult;
  const joined = { endpointChecks: checks, checkedAddress: draft.address };
  if (importResult) return { ...importResult, ...joined };
  // Nothing found and nothing pasted: a snapshot that holds only the checks.
  return {
    source: 'rentcast', fields: {}, listingFacts: [], descriptionFeatures: [], listing: null, searchedAddress: draft.address,
    sources: Object.fromEntries(Object.entries(checks).map(([part, check]) => [part, check.status])),
    ...joined,
  };
}

export function listingImportSnapshot(importResult, importedAt = new Date().toISOString(), { addedBy = null, address = null } = {}) {
  if (!importResult) return null;
  const evidence = snapshotEvidence(importResult, importedAt, { addedBy, address });
  const snapshot = {
    fields: importResult.fields || {},
    listingFacts: importResult.listingFacts || [],
    descriptionFeatures: importResult.descriptionFeatures || [],
    // Home Facts the buyer chose to use from pasted listing text, each with the
    // sentence that stated it (listingTextHomeFacts.js). Their values are also in
    // `fields`, which is what makes Home Facts show them as From listing.
    ...(Array.isArray(importResult.pastedFacts) && importResult.pastedFacts.length ? { pastedFacts: importResult.pastedFacts } : {}),
    // Home Facts the text offered that the buyer didn't add before saving, kept
    // for a later review in Home Facts (listingTextHomeFacts.js). Never a value.
    ...(Array.isArray(importResult.offeredFacts) && importResult.offeredFacts.length ? { offeredFacts: importResult.offeredFacts } : {}),
    // Basics pasted text filled beside a property lookup (which fields came from the text).
    ...(Array.isArray(importResult.pastedFields) && importResult.pastedFields.length ? { pastedFields: importResult.pastedFields } : {}),
  };
  // Pasted listing text is the buyer's own material, not a provider lookup.
  if (importResult.source === 'raw-text') return { ...snapshot, source: 'pasted_text', importedAt, evidence };
  return {
    ...snapshot,
    source: 'rentcast',
    importedAt,
    ...(importResult.listing ? { listing: importResult.listing } : {}),
    ...(importResult.sources ? { sources: importResult.sources } : {}),
    evidence,
  };
}

// The importer only emits coordinates from a RentCast result whose address
// matched the looked-up address (normalizeRentCastFields). They become the
// home's resolved location only while that is still true at save time: same
// address, and the point is still the imported one. Otherwise nothing changes
// and the commute route geocodes the address exactly as before.
export async function importedCoordinatePatch(form, importResult) {
  const fields = importResult?.fields || {};
  if (importResult?.source === 'raw-text' || !importResult?.searchedAddress) return {};
  const point = validMapPoint({ lat: fields.latitude, lng: fields.longitude });
  if (!point || form?.latitude !== fields.latitude || form?.longitude !== fields.longitude) return {};
  if (!form?.address || normalizeAddress(form.address) !== normalizeAddress(importResult.searchedAddress)) return {};
  if (form.coordinateStatus === 'resolved') return {};
  try {
    return {
      coordinateStatus: 'resolved',
      coordinateSource: 'rentcast',
      coordinateAddressFingerprint: await addressFingerprint(form.address),
    };
  } catch {
    // No Web Crypto (an insecure context): never block saving; the geocoder
    // resolves the address later, as it always has.
    return {};
  }
}

// The actions behind an Add Home save, from what this session recorded, never
// from comparing values with the listing: `applied` is { field: value } the
// import itself wrote into the form (lookupSession appliedImportFields), and
// `usedFacts` holds the Home Facts the buyer tapped Use on. A field still
// holding the value the import wrote was saved from the listing; a used Home
// Fact still holding its value was confirmed from it. Anything else the buyer
// saved defaults to "entered" (see recordAttribution).
// Package 5b: `chosen` holds { field: value } the buyer kept in a conflict
// between sources (ConflictChoice); still holding that value, it was chosen.
export function importAttributionActions(form = {}, applied = {}, usedFacts = {}, chosen = {}) {
  const actions = {};
  for (const [field, value] of Object.entries(applied || {})) {
    if (sameValue(form?.[field], value)) actions[field] = ATTRIBUTION_ACTIONS.FILLED_FROM_LISTING;
  }
  for (const item of Object.values(usedFacts || {})) {
    if (item?.field && sameValue(form?.[item.field], item.value)) actions[item.field] = ATTRIBUTION_ACTIONS.CONFIRMED_FROM_LISTING;
  }
  for (const [field, value] of Object.entries(chosen || {})) {
    if (sameValue(form?.[field], value)) actions[field] = ATTRIBUTION_ACTIONS.CHOSE_IN_CONFLICT;
  }
  return actions;
}
