// Package 5d (spec §5.1, §5.2): a RentCast lookup in parts. The property
// record (/v1/properties) and the listing (/v1/listings/…) are requested,
// cached and paid for separately, and one pure function turns whichever parts
// there are into the import response. The route uses it for what it fetched;
// Add Home uses it to combine a part fetched now with one it already holds for
// the same property this session. Both read the same records the same way, so
// a lookup split over two requests gives exactly what one request gives.
//
// Pure: no network, no key, nothing stored. Client-safe.

import { normalizeRentCastFields } from './rentcast.js';

export const LOOKUP_PARTS = Object.freeze(['property', 'listing']);

/**
 * The parts a request asks for: a valid, non-empty subset of LOOKUP_PARTS in
 * canonical order, or null when the value is not one. `undefined` means both,
 * as every caller before 5d sends nothing.
 */
export function lookupParts(value) {
  if (value === undefined) return [...LOOKUP_PARTS];
  if (!Array.isArray(value) || !value.length || value.length > LOOKUP_PARTS.length) return null;
  if (value.some((part) => !LOOKUP_PARTS.includes(part)) || new Set(value).size !== value.length) return null;
  return LOOKUP_PARTS.filter((part) => value.includes(part));
}

// Only the documented keys normalizeRentCastFields reads: the record a
// response carries back for the session cache, nothing else of the payload.
const PROPERTY_KEYS = ['formattedAddress', 'bedrooms', 'bathrooms', 'squareFootage', 'lotSize', 'yearBuilt', 'propertyType', 'features', 'hoa', 'propertyTaxes', 'latitude', 'longitude', 'subdivision'];
const LISTING_KEYS = ['formattedAddress', 'status', 'price', 'bedrooms', 'bathrooms', 'squareFootage', 'lotSize', 'propertyType', 'mlsNumber', 'mlsName', 'daysOnMarket', 'latitude', 'longitude', 'hoa', 'listedDate', 'removedDate', 'lastSeenDate', 'listingType', 'history'];

export function rentCastRecord(raw, part) {
  if (!raw || typeof raw !== 'object') return null;
  const keys = part === 'listing' ? LISTING_KEYS : PROPERTY_KEYS;
  return Object.fromEntries(keys.filter((key) => raw[key] !== undefined).map((key) => [key, raw[key]]));
}

/**
 * One part's outcome as the response carries it (and the session caches it):
 * { status: 'ok', record, requestedAt } | { status: 'empty', requestedAt } (no
 * record: cached, so the same 404 is not paid for twice) | { status: 'error',
 * reason } | { status: 'skipped' } (not requested).
 */
export function partOutcome(result, part, requestedAt) {
  if (!result) return { status: 'skipped' };
  if (result.status === 'ok') return { status: 'ok', record: rentCastRecord(result.data, part), requestedAt };
  if (result.status === 'empty') return { status: 'empty', requestedAt };
  if (result.status === 'error') return { status: 'error', reason: result.reason || 'unavailable' };
  return { status: 'skipped' };
}

export const FAILURE_MESSAGES = Object.freeze({
  rate_limited: 'Property lookups are busy right now. Try again in a few minutes.',
  timeout: 'The property lookup took too long. Try again in a moment.',
  invalid_address: "We couldn't look up that address. Check it, or enter the details yourself.",
  unavailable: 'Property lookup is temporarily unavailable.',
});
const FAILURE_STATUS = Object.freeze({ rate_limited: 429, timeout: 504, invalid_address: 422, unavailable: 502 });

/**
 * Package 5d review: each endpoint's own answer, with the time it was
 * requested, for the evidence a saved home keeps. Only an answer is a check:
 * a record (ok, or for another address: mismatch) or no record (empty). An
 * error or a part not asked is never one, so it is never saved and never
 * stops a later request.
 */
export const CHECK_STATES = Object.freeze(['ok', 'mismatch', 'empty']);
export function endpointChecks(entries = {}, addressCheck = {}) {
  const out = {};
  for (const part of LOOKUP_PARTS) {
    const entry = entries?.[part];
    if (entry?.status === 'ok') out[part] = { status: addressCheck?.[part] === 'mismatch' ? 'mismatch' : 'ok', requestedAt: entry.requestedAt ?? null };
    else if (entry?.status === 'empty') out[part] = { status: 'empty', requestedAt: entry.requestedAt ?? null };
  }
  return out;
}

function failureResponse(outcomes, checks = {}) {
  const reasons = outcomes.filter((entry) => entry.status === 'error').map((entry) => entry.reason);
  const reason = ['rate_limited', 'timeout', 'invalid_address'].find((item) => reasons.includes(item)) || 'unavailable';
  // A part that did answer (no record) is still reported, so it is kept.
  return { status: FAILURE_STATUS[reason], body: { error: FAILURE_MESSAGES[reason], reason, ...(Object.keys(checks).length ? { checks } : {}) } };
}

/**
 * The import response for these parts, exactly as the two-request lookup
 * built it before 5d. `now` is when the listing was requested: a listing last
 * seen more than 7 days before it is history only (§5.4).
 */
export function lookupResponse({ property = { status: 'skipped' }, listing = { status: 'skipped' } } = {}, { address = '', mode = 'sale', now = null } = {}) {
  const asked = [property, listing].filter((entry) => entry.status !== 'skipped');
  const failed = asked.filter((entry) => entry.status === 'error');
  const succeeded = asked.filter((entry) => entry.status === 'ok');
  // Nothing came back and at least one part failed: that is not "no property
  // at this address" (we don't know), so it is reported as a failure.
  if (failed.length && !succeeded.length) return failureResponse(asked, endpointChecks({ property, listing }));

  const rental = mode === 'rental' || mode === 'apartment';
  const { fields, findings, resolutions, listingFacts, descriptionFeatures, listing: listingMeta, addressCheck, foundAny, fieldSources } = normalizeRentCastFields(
    property.status === 'ok' ? property.record : null,
    listing.status === 'ok' ? listing.record : null,
    { apartmentCommunity: mode === 'apartment', requestedAddress: address, listingKind: rental ? 'rental' : 'sale', now: now ?? listing.requestedAt ?? null },
  );
  // Whatever did come back didn't match this address, and another part
  // failed: still "we don't know", not "nothing here".
  const checks = endpointChecks({ property, listing }, addressCheck);
  if (!foundAny && failed.length) return failureResponse(asked, checks);
  const sourceStatus = (entry, check) => (entry.status === 'ok' && check === 'mismatch' ? 'mismatch' : entry.status);
  const sources = { property: sourceStatus(property, addressCheck.property), listing: sourceStatus(listing, addressCheck.listing) };
  // One part failed but the other found the home: keep the reliable part and
  // say which half is missing, without alarming anyone.
  const partial = foundAny && failed.length
    ? (property.status === 'error' ? 'property_unavailable' : 'listing_unavailable')
    : undefined;
  const mismatchOnly = !foundAny && Object.values(sources).includes('mismatch');
  // §5.4: no current listing on file (none, or history only). Add Home then
  // offers "Paste the listing". Only said when the listing part was asked.
  const noCurrentListing = listing.status === 'skipped' || listing.status === 'error' ? undefined
    : !listingMeta || listingMeta.status !== 'active' || !!listingMeta.stale;

  return { status: 200, body: {
    found: foundAny,
    fields,
    findings,
    resolutions,
    listingFacts,
    descriptionFeatures,
    listing: listingMeta,
    sources,
    // Package 5d review: which endpoint supplied each field, and each
    // endpoint's own answer and request time (separate captures on save).
    fieldSources,
    checks,
    partial,
    noCurrentListing,
    message: foundAny ? undefined : mismatchOnly
      ? "We couldn't match property records to that exact address — you can enter details manually."
      : 'No property data was found for that address — you can enter details manually.',
  } };
}
