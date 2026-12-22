// Package 5d (docs/property-evidence-match-spec.md §5): conditional RentCast
// enrichment. Pure: no network, nothing stored, nothing read but its inputs.
//
//  - enrichmentPlan decides the property record (/v1/properties) and the
//    listing (/v1/listings/…) separately, for one established address (§4).
//    Neither is requested for an address that is not established, for one
//    already checked (this session, this property's evidence, or a saved home
//    with the same address key, a no-record answer included), or when the
//    evidence already gives what that endpoint would add.
//  - Relevance for the property record is the REQUESTING member's own
//    priorities only. A co-buyer's priorities are never an input.
//  - savedHomeLookupPlan is the eligibility of "Check property records" on a
//    saved home (§5.6). It is NOT ACTIVATED (founder decision F-1): no
//    component calls it, and no control can make a request from a saved home
//    until a reliable budget guard is separately approved. A test pins that.
//
// The plan can only ask for fewer requests than the lookup before 5d made
// (both endpoints, every time); the route and Add Home still apply the
// per-user, session, busy and budget limits on top (§5.2, §5.3).

import { LOOKUP_PARTS } from './rentcastParts.js';
import { LISTING_FRESH_DAYS, propertyAddressKey } from './rentcast.js';
import { evidenceForAddress } from './propertyEvidence.js';
import { isCriterionSelected } from './searchProfile.js';

export { LISTING_FRESH_DAYS };
// Founder decision F-3: a saved property-record answer (a no-record answer
// included) is reused for 180 days before it may be checked again.
export const PROPERTY_RECHECK_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

const blank = (value) => value === null || value === undefined || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length);
const time = (value) => { const at = value === null || value === undefined ? NaN : new Date(value).getTime(); return Number.isFinite(at) ? at : null; };
const within = (at, now, days) => at !== null && now - at <= days * DAY_MS;

// The card essentials the property record can supply: always relevant.
export const RECORD_ESSENTIALS = Object.freeze(['beds', 'baths', 'sqft', 'lotSize', 'yearBuilt', 'propertyType']);

const tierOn = (entry) => !!entry && entry.tier !== 'dontcare';
/**
 * The fields the property record can supply that matter to this member: the
 * essentials, plus stories (as the layout) for a layout, single-floor or
 * first-floor-primary criterion, garage for a garage criterion, and HOA fee
 * and tax for Budget or No HOA. Each entry is { need, fields }: the need is
 * met when any of its fields is known.
 */
export function relevantRecordNeeds(priorities = null) {
  const needs = RECORD_ESSENTIALS.map((field) => ({ need: field, fields: [field] }));
  const p = priorities && typeof priorities === 'object' ? priorities : null;
  if (!p) return needs;
  const selected = (category, label) => { try { return isCriterionSelected(p, category, label); } catch { return false; } };
  const layout = (tierOn(p.homeLayout) && (p.homeLayout.values || []).some((value) => value && value !== 'No Preference'))
    || (tierOn(p.primaryBedroomLocation) && !blank(p.primaryBedroomLocation.value))
    || selected('features', 'First-Floor Primary');
  if (layout) needs.push({ need: 'stories', fields: ['homeLayout'] });
  if (selected('exterior', 'Garage') || !blank(p.garageSpacesMin?.value)) needs.push({ need: 'garage', fields: ['garageSpaces', 'garageType'] });
  if ((tierOn(p.budget) && !blank(p.budget?.value)) || selected('location', 'No HOA')) {
    needs.push({ need: 'hoaFee', fields: ['hoaFeeMonthly'] }, { need: 'tax', fields: ['propertyTaxAnnual'] });
  }
  return needs;
}

/** The relevant needs the known values do not meet yet. */
export function missingRecordNeeds(known = {}, priorities = null) {
  return relevantRecordNeeds(priorities).filter(({ fields }) => fields.every((field) => blank(known?.[field]))).map(({ need }) => need);
}

const RENTCAST = new Set(['rentcast', 'rentcast_property', 'rentcast_listing']);
const fromRentCast = (capture) => RENTCAST.has(capture?.source) || (capture?.source === 'legacy_snapshot' && capture?.legacyOrigin === 'rentcast');
const CHECKED = new Set(['ok', 'empty', 'mismatch']);
// Which endpoints a capture's lookup answered (an error is never an answer).
// A legacy capture predating `endpoints` asked both at once.
function answered(capture, part) {
  if (!fromRentCast(capture)) return false;
  const state = capture.endpoints?.[part];
  if (state === undefined) return capture.source === 'rentcast' || capture.source === 'legacy_snapshot' || capture.source === `rentcast_${part}`;
  return CHECKED.has(state);
}

/**
 * When this property's evidence last had each endpoint answered, and the
 * newest current price and listing status (a historical listing never counts
 * as current, §5.4). Times are epoch ms or null.
 */
export function evidenceChecks(evidence = {}) {
  const captures = Array.isArray(evidence?.captures) ? evidence.captures : [];
  const byId = new Map(captures.map((capture) => [capture.id, capture]));
  const latest = (list) => list.reduce((best, at) => (at !== null && (best === null || at > best) ? at : best), null);
  const atOf = (capture) => time(capture?.capturedAt || capture?.addedAt);
  const property = latest(captures.filter((capture) => answered(capture, 'property')).map(atOf));
  const listing = latest(captures.filter((capture) => answered(capture, 'listing')).map(atOf));
  const current = (capture) => !capture?.historicalListing && !(fromRentCast(capture) && capture?.listingStatus?.value !== 'active');
  const status = latest(captures.filter((capture) => capture?.listingStatus?.value && current(capture))
    .map((capture) => time(capture.listingStatus.capturedAt) ?? atOf(capture)));
  const price = latest((Array.isArray(evidence?.items) ? evidence.items : [])
    .filter((item) => item?.concept === 'price' && !blank(item.value))
    .flatMap((item) => (item.captureIds || []).map((id) => byId.get(id)).filter((capture) => capture && current(capture)).map(atOf)));
  return { property, listing, status, price };
}

/** A saved home in this search that already has the property record for this address. */
export function savedHomeWithRecord(savedHomes = [], address = '') {
  const key = propertyAddressKey(address);
  if (!key) return null;
  return (savedHomes || []).find((home) => home && propertyAddressKey(home.address) === key
    && evidenceChecks(evidenceForAddress(home.listingImport ?? null, home.address)).property !== null) || null;
}

/**
 * Whether to request each endpoint for this address now.
 *
 * @param {object} input
 * @param {string} input.address
 * @param {boolean} input.established - isAddressEstablished (§4): saved,
 *   chosen or confirmed by the import action, or two sources agreeing.
 * @param {object} input.known - the draft's or home's current values.
 * @param {object} input.evidence - this property's evidence ({ captures, items }).
 * @param {object|null} input.priorities - the requesting member's own.
 * @param {object} input.session - this Add Home session's outcome per part
 *   ({ property, listing }: { status, requestedAt } or null).
 * @param {Array} input.savedHomes - the search's saved homes (dedup).
 * @param {'import'|'manual'|'latest'} input.trigger
 * @param {boolean} input.urlOnly - a listing link and no listing text.
 * @returns {{ established, property, listing, parts, reasons: { property, listing }, missing }}
 */
export function enrichmentPlan({
  address = '', established = false, known = {}, evidence = null, priorities = null,
  session = {}, savedHomes = [], now = Date.now(), trigger = 'import', urlOnly = false,
} = {}) {
  const at = time(now) ?? Date.now();
  const checks = evidenceChecks(evidence || {});
  const missing = missingRecordNeeds(known, priorities);
  const reasons = { property: [], listing: [] };

  if (!established || !propertyAddressKey(address)) {
    reasons.property.push('address_not_established');
    reasons.listing.push('address_not_established');
    return { established: false, property: false, listing: false, parts: [], reasons, missing };
  }

  // The county record: one per property, reused (a no-record answer too).
  if (session?.property) reasons.property.push('checked_this_session');
  else if (within(checks.property, at, PROPERTY_RECHECK_DAYS)) reasons.property.push('record_on_file');
  else if (savedHomeWithRecord(savedHomes, address)) reasons.property.push('saved_home_has_record');
  else if (!missing.length) reasons.property.push('relevant_fields_known');
  else reasons.property.push(...missing.map((need) => `missing:${need}`));

  // The listing: only when price or status is missing or out of date (D9).
  const freshPrice = !blank(known?.price) && (checks.price === null || within(checks.price, at, LISTING_FRESH_DAYS));
  const freshStatus = within(checks.status, at, LISTING_FRESH_DAYS);
  if (session?.listing) reasons.listing.push('checked_this_session');
  else if (within(checks.listing, at, LISTING_FRESH_DAYS)) reasons.listing.push('listing_checked_recently');
  else {
    if (blank(known?.price)) reasons.listing.push('price_missing');
    else if (!freshPrice) reasons.listing.push('price_out_of_date');
    if (checks.status === null) reasons.listing.push('status_missing');
    else if (!freshStatus) reasons.listing.push('status_out_of_date');
    if (urlOnly) reasons.listing.push('link_only');
    if (trigger === 'latest') reasons.listing.push('asked_for_latest');
    if (!reasons.listing.length) reasons.listing.push('fresh_price_and_status');
  }

  const property = reasons.property.every((reason) => reason.startsWith('missing:'));
  const listing = !['checked_this_session', 'listing_checked_recently', 'fresh_price_and_status'].includes(reasons.listing[0]);
  return { established: true, property, listing, parts: LOOKUP_PARTS.filter((part) => (part === 'property' ? property : listing)), reasons, missing };
}

/** RentCast requests a plan makes: one per part. */
export const planRequests = (plan) => (plan?.parts || []).length;

const shortDate = (at) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const ago = (at, now) => {
  const days = Math.max(0, Math.floor((now - at) / DAY_MS));
  return days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
};

/**
 * "Check property records" on a saved home (§5.6): NOT ACTIVATED (F-1).
 * The same rules as Add Home: the saved address is established, the same
 * plan, with the property record reused for 180 days and the listing for 7.
 * Only a decision-maker (the `homes` update policy) may check; opening a
 * home, Home Facts, a co-buyer viewing or a realtor never triggers one.
 *
 * @returns {{ eligible, parts, reasons, label, disabledReason }}
 */
export function savedHomeLookupPlan({ home = null, canEdit = false, priorities = null, now = Date.now(), trigger = 'manual' } = {}) {
  const at = time(now) ?? Date.now();
  if (!home?.id || !canEdit) {
    return { eligible: false, parts: [], reasons: { property: ['not_decision_maker'], listing: ['not_decision_maker'] }, label: '', disabledReason: 'Only someone who can edit this home can check its records.' };
  }
  const evidence = evidenceForAddress(home.listingImport ?? null, home.address);
  const plan = enrichmentPlan({ address: home.address, established: !!propertyAddressKey(home.address), known: home, evidence, priorities, session: {}, savedHomes: [], now: at, trigger });
  const checks = evidenceChecks(evidence);
  let label = '';
  if (plan.property && plan.listing) label = checks.property === null ? 'Property record and listing will be checked' : `Last checked ${ago(checks.property, at)}`;
  else if (!plan.property && plan.listing) label = checks.property !== null ? `Property record checked on ${shortDate(checks.property)}; listing will be checked` : 'Listing will be checked';
  else if (plan.property && !plan.listing) label = checks.listing !== null ? `Listing checked ${ago(checks.listing, at)}; property record will be checked` : 'Property record will be checked';
  else label = checks.property !== null ? `Checked ${ago(Math.max(checks.property, checks.listing ?? 0), at)}` : '';
  const disabledReason = plan.parts.length ? '' : !plan.established
    ? 'Add the full address (street, city and state or ZIP) to check records.'
    : 'Nothing to check yet: the property record and listing are up to date for what matters to you.';
  return { eligible: plan.parts.length > 0, parts: plan.parts, reasons: plan.reasons, label, disabledReason };
}
