// Pure functions for turning RentCast API responses into the exact field shape
// HomeModal/emptyHome already uses. No network calls live here — see
// src/app/api/import-listing/route.js for the (server-only) fetch calls.
//
// RentCast separates two kinds of data for the same address:
//   - a property RECORD (structural facts: beds, baths, sqft, lot size, year built,
//     coordinates, HOA fee, tax history — these barely change and exist whether or
//     not the home is currently listed)
//   - a current LISTING (price, days on market, listed date, status — only exists
//     while the home is actively for sale/rent, and is more current for anything
//     price- or market-related)
// We prefer listing values where both exist, and fill gaps from the property record.
//
// Only fields that already exist on the `homes` table are ever produced here, and
// only from fields RentCast documents (Property Data Schema / Property Listings
// Schema; see docs/rentcast-import-accuracy.md). A provider key that is not in
// the documented schema is never mapped, even if a response happens to carry it.

import { EVIDENCE_STRENGTH, findingsFromFields, resolveImport } from './importDomain.js';
import { fact } from './listingFacts.js';

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function formatPrice(v) {
  const n = num(v);
  return n === null ? null : String(Math.round(n));
}

function formatLotSize(v) {
  // RentCast reports lot size in square feet.
  const n = num(v);
  if (n === null) return null;
  if (n >= 43560) return `${(n / 43560).toFixed(2)} acres`;
  return `${Math.round(n)} sq ft`;
}

function formatInt(v) {
  const n = num(v);
  return n === null ? null : String(Math.round(n));
}

function formatDecimal(v) {
  const n = num(v);
  return n === null ? null : String(n);
}

function canonicalPropertyType(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase().replace(/[ _-]+/g, ' ');
  return ({
    apartment: 'apartment',
    'single family': 'house',
    house: 'house',
    townhouse: 'townhome',
    townhome: 'townhome',
    condo: 'condo',
    condominium: 'condo',
    'multi family': 'multifamily',
    multifamily: 'multifamily',
    other: 'other',
  })[normalized] || null;
}

// RentCast's `propertyTaxes` field is an OBJECT keyed by year (e.g. { "2023": {...},
// "2024": {...} }), not an array — their docs describe it as "tax history" without
// guaranteeing key or property iteration order. Rather than trust insertion order,
// this explicitly reads each entry's own `year`/`total` fields and picks the entry
// with the numerically highest year, so we always select the true most-recent value
// regardless of how the object happens to enumerate.
function mostRecentPropertyTax(propertyTaxes) {
  if (!propertyTaxes || typeof propertyTaxes !== 'object') return null;
  let best = null;
  Object.values(propertyTaxes).forEach((entry) => {
    const year = num(entry?.year);
    const total = num(entry?.total);
    if (year === null || total === null || !Number.isInteger(year) || year < 1900 || year > new Date().getFullYear() + 1 || total < 0) return;
    if (!best || year > best.year) best = { year, total };
  });
  return best;
}

// Basement and laundry wording helpers. RentCast's documented schema has no
// basement or laundry field, so the RentCast import no longer calls these; they
// stay for a future source that documents one.
export function canonicalBasementNotes(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().replace(/\s+/g, ' ');
  if (!normalized || /^(?:yes|true|basement)$/i.test(normalized)) return null;
  if (/\bpart(?:ial|ially|ly)[ -]?finished\b/i.test(normalized)) return 'Partially finished';
  if (/\bfinished\b/i.test(normalized) && !/\bunfinished\b/i.test(normalized)) return 'Finished';
  if (/\bunfinished\b/i.test(normalized)) return 'Unfinished';
  if (/\bwalk[ -]?out\b/i.test(normalized)) return 'Walkout';
  return null;
}

// Structured basement wording -> the Home Facts basement condition / style. A
// bare "yes" or "basement" says nothing about either, so it maps to nothing.
export function canonicalBasementFacts(value) {
  const notes = canonicalBasementNotes(value);
  const raw = typeof value === 'string' ? value : '';
  const condition = notes === 'Partially finished' ? 'partially_finished' : notes === 'Finished' ? 'finished' : notes === 'Unfinished' ? 'unfinished' : null;
  const style = /\bwalk[ -]?out\b/i.test(raw) ? 'walkout' : null;
  return { basementCondition: condition, basementStyle: style };
}

// Attached / Detached only when the garage is unambiguously one of them.
// RentCast's garageType can list several kinds separated by slashes ("Attached/
// Carport"). A carport or parking structure is not a garage, so those parts are
// set aside ("Detached Carport" says nothing about a garage); of what remains,
// exactly one of Attached / Detached must be named. A bare "Garage" stays Unknown.
const NOT_A_GARAGE = /\b(?:carport|parking|structure|driveway|street|covered|none)\b/i;
export function canonicalGarageType(value) {
  if (typeof value !== 'string') return null;
  const parts = value.split(/[\/,;]|\band\b|&/i).map((part) => part.trim()).filter((part) => part && !NOT_A_GARAGE.test(part));
  const text = parts.join(' ');
  const attached = /\battached\b/i.test(text);
  const detached = /\bdetached\b/i.test(text);
  if (attached === detached) return null;
  return attached ? 'attached' : 'detached';
}

// Where the laundry is, only when the provider names exactly one location
// ("Basement", "First Floor", "Second Floor" …). Several locations, a bare
// yes/no, hookups, or anything else stays Unknown: a basement existing, or
// "laundry hookups", says nothing about where the laundry is.
const LAUNDRY_LOCATIONS = [
  ['basement', /\b(?:basement|lower level)\b/i],
  ['first_floor', /\b(?:first|1st|main|ground)[ -]?(?:floor|level)\b/i],
  // "Upper level" / "upstairs" are not necessarily the second floor.
  ['second_floor', /\b(?:second|2nd)[ -]?(?:floor|level)\b/i],
];
export function canonicalLaundryLocation(value) {
  const text = Array.isArray(value) ? value.filter((item) => typeof item === 'string').join(', ') : typeof value === 'string' ? value : '';
  // "Hookups in basement" is where a washer could go, not where the laundry is.
  if (!text.trim() || /\bhook[ -]?ups?\b/i.test(text)) return null;
  const named = LAUNDRY_LOCATIONS.filter(([, pattern]) => pattern.test(text)).map(([key]) => key);
  return named.length === 1 ? named[0] : null;
}

// A descriptive system/material value ("Forced Air", "Vinyl Siding"). Booleans
// ("has heating: true") say nothing about the kind, so they are not values.
function descriptiveText(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(/\s+/g, ' ');
  return text && !/^(?:yes|no|true|false|none|unknown|n\/a)$/i.test(text) ? text.slice(0, 120) : null;
}


/* ----------------------------- Address matching ----------------------------- */
// RentCast answers an address query with its closest record, and we read only
// the first result. A record for a different house must never fill this home's
// facts, so each result is checked against the address we asked for.
//
// Formatting variants are normalized: "Street" / "St", "North" / "N" (before or
// after the name), "Apt 4" / "Apt #4" / "#4" / "Unit 4", ZIP+4, punctuation,
// "Saint" / "St", "First" / "1st", a trailing "USA". After that, any definite
// difference is a mismatch: house number, street name, street suffix (St vs Ave),
// direction (N vs S), unit, ZIP, state, or — when either side has no ZIP — city.
// A part missing on one side (no unit, no ZIP, no direction) is not a conflict.

const DIRECTIONS = { n: 'n', north: 'n', s: 's', south: 's', e: 'e', east: 'e', w: 'w', west: 'w', ne: 'ne', northeast: 'ne', nw: 'nw', northwest: 'nw', se: 'se', southeast: 'se', sw: 'sw', southwest: 'sw' };
const STREET_SUFFIXES = {
  st: 'st', street: 'st', ave: 'ave', av: 'ave', avenue: 'ave', rd: 'rd', road: 'rd', dr: 'dr', drive: 'dr', ln: 'ln', lane: 'ln',
  ct: 'ct', court: 'ct', blvd: 'blvd', boulevard: 'blvd', pl: 'pl', place: 'pl', ter: 'ter', terrace: 'ter', cir: 'cir', circle: 'cir',
  pkwy: 'pkwy', parkway: 'pkwy', hwy: 'hwy', highway: 'hwy', trl: 'trl', trail: 'trl', sq: 'sq', square: 'sq', way: 'way', wy: 'way',
};
const NAME_WORDS = {
  saint: 'st', mount: 'mt', fort: 'ft', township: 'twp',
  first: '1st', second: '2nd', third: '3rd', fourth: '4th', fifth: '5th', sixth: '6th', seventh: '7th', eighth: '8th', ninth: '9th', tenth: '10th',
};
const UNIT_WORD = /^(?:apt|apartment|unit|ste|suite|#)$/;
const COUNTRY = /^(?:usa|us|united states(?: of america)?)$/;
const word = (token) => NAME_WORDS[token] || STREET_SUFFIXES[token] || DIRECTIONS[token] || token;

function parseAddress(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parts = value.toLowerCase().split(',')
    .map((part) => part.replace(/#/g, ' # ').replace(/[^a-z0-9\s#-]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((part) => part && !COUNTRY.test(part));
  if (!parts.length) return null;
  // Typed without commas ("100 Main St Springfield MI 48000"): the street ends
  // at its suffix (and a direction right after it); the rest is the region.
  if (parts.length === 1) {
    const words = parts[0].split(' ');
    const end = words.findIndex((token, i) => i >= 2 && STREET_SUFFIXES[token]);
    const cut = end < 0 ? -1 : end + (DIRECTIONS[words[end + 1]] && words.length > end + 2 ? 2 : 1);
    if (cut > 0 && cut < words.length && !UNIT_WORD.test(words[cut])) parts.splice(0, 1, words.slice(0, cut).join(' '), words.slice(cut).join(' '));
  }
  const unitOf = (tokens) => tokens.find((token) => !UNIT_WORD.test(token))?.replace(/-/g, '') || null;

  const tokens = parts[0].split(' ');
  const unitAt = tokens.findIndex((token) => UNIT_WORD.test(token));
  let unit = unitAt >= 0 ? unitOf(tokens.slice(unitAt)) : null;
  const street = unitAt >= 0 ? tokens.slice(0, unitAt) : tokens;
  const region = [];
  parts.slice(1).forEach((part) => {
    const words = part.split(' ');
    if (UNIT_WORD.test(words[0])) unit = unitOf(words); else region.push(part);
  });

  const number = /^\d+[a-z]?$/.test(street[0] || '') ? street[0] : null;
  const rest = street.slice(number ? 1 : 0);
  const directions = [];
  if (rest.length > 1 && DIRECTIONS[rest[0]]) directions.push(DIRECTIONS[rest.shift()]);
  if (rest.length > 1 && DIRECTIONS[rest[rest.length - 1]]) directions.push(DIRECTIONS[rest.pop()]);
  const suffix = rest.length > 1 && STREET_SUFFIXES[rest[rest.length - 1]] ? STREET_SUFFIXES[rest.pop()] : null;

  let zip = null; let state = null; let city = null;
  if (region.length) {
    const last = region[region.length - 1].split(' ');
    const zipAt = last.findIndex((token) => /^\d{5}(?:-\d{4})?$/.test(token));
    if (zipAt >= 0) zip = last.splice(zipAt, 1)[0].slice(0, 5);
    if (last.length && /^[a-z]{2}$/.test(last[last.length - 1])) state = last.pop();
    const cityText = last.length ? last.join(' ') : region.length > 1 ? region[region.length - 2] : '';
    city = cityText ? cityText.split(' ').map(word).join(' ') : null;
  }
  return { number, name: rest.map(word).join(' '), suffix, directions: directions.sort().join(' '), unit, zip, state, city };
}

/**
 * A strict identity for one property's address (Add Home V3, phase 4), or null
 * when the address can't be read well enough to identify a property. Unlike
 * rentCastAddressMatch (which tolerates a part missing on one side), every part
 * must be present-or-absent the same way, so two units, two ZIPs or a missing
 * house number never collapse into one key. Used only to recognize the same
 * property again (duplicates, the session lookup cache), never to fill data.
 */
export function propertyAddressKey(address) {
  const parsed = parseAddress(address);
  if (!parsed?.number || !parsed.name) return null;
  const place = parsed.zip || (parsed.city && parsed.state ? `${parsed.city}|${parsed.state}` : null);
  if (!place) return null;
  return [parsed.number, parsed.name, parsed.suffix || '', parsed.directions || '', parsed.unit || '', place].join('|');
}

/** @returns {'match'|'mismatch'|'unknown'} */
export function rentCastAddressMatch(requested, returned) {
  const a = parseAddress(requested);
  const b = parseAddress(returned);
  if (!a || !b || !a.number || !b.number) return 'unknown';
  const differs = (key) => !!a[key] && !!b[key] && a[key] !== b[key];
  if (a.number !== b.number || ['name', 'suffix', 'directions', 'unit', 'zip', 'state'].some(differs)) return 'mismatch';
  // With both ZIPs present the ZIP decides; postal city names vary within one.
  if (!(a.zip && b.zip) && differs('city')) return 'mismatch';
  return 'match';
}

/* ------------------------------- Coordinates -------------------------------- */
// Documented on both the property record and the listing. A point is used only
// when it is a real map position (not 0,0 "Null Island", not out of range) and,
// when both sources give one, when they agree to within ~250 m.
const COORDINATE_AGREEMENT_METERS = 250;

function validPoint(lat, lng) {
  const latitude = num(lat);
  const longitude = num(lng);
  if (latitude === null || longitude === null) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  if (latitude === 0 && longitude === 0) return null;
  return { latitude, longitude };
}

function metersBetween(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

export function rentCastCoordinates(property, listing) {
  const fromProperty = property ? validPoint(property.latitude, property.longitude) : null;
  const fromListing = listing ? validPoint(listing.latitude, listing.longitude) : null;
  if (fromProperty && fromListing && metersBetween(fromProperty, fromListing) > COORDINATE_AGREEMENT_METERS) return null;
  return fromProperty || fromListing;
}

/* ----------------------------- Listing freshness ---------------------------- */
// Documented listing status is "Active" or "Inactive". An inactive listing still
// carries its last known price, which is not a current asking price. Anything
// else (missing, unrecognized) is "unknown" and is never presented as active.
export function rentCastListingStatus(listing) {
  const status = typeof listing?.status === 'string' ? listing.status.trim().toLowerCase() : '';
  return status === 'active' ? 'active' : status === 'inactive' ? 'inactive' : 'unknown';
}

// Package 5d (spec §5.4, PI-0 §13): a listing RentCast last saw more than
// this long before the request is history, whatever its status says.
export const LISTING_FRESH_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a listing (raw or snapshot) is history only at `now`: Inactive, or
 * last seen more than LISTING_FRESH_DAYS before `now`. Without `now` only the
 * status decides (callers that predate 5d). An unreported status is not
 * current either, but it is not called history: it is simply not current.
 */
export function rentCastListingIsHistorical(listing, now = null) {
  if (!listing) return false;
  if (rentCastListingStatus(listing) === 'inactive') return true;
  const at = now === null || now === undefined ? null : new Date(now).getTime();
  const seen = typeof listing.lastSeenDate === 'string' ? new Date(listing.lastSeenDate).getTime() : NaN;
  return at !== null && Number.isFinite(at) && Number.isFinite(seen) && at - seen > LISTING_FRESH_DAYS * DAY_MS;
}

function isoDateOnly(value) {
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

// Documented listing types (Property Listings Schema; 2024-09 changelog).
// Anything else is not reported rather than guessed.
const LISTING_TYPES = Object.freeze({ standard: 'Standard', 'new construction': 'New Construction', foreclosure: 'Foreclosure', 'short sale': 'Short Sale' });
export function rentCastListingType(value) {
  if (typeof value !== 'string') return null;
  return LISTING_TYPES[value.trim().toLowerCase().replace(/[\s_-]+/g, ' ')] || null;
}

// The listing's `history`: documented as an object keyed by date (YYYY-MM-DD),
// one entry per listing PERIOD ({ event: 'Sale Listing' | 'Rental Listing',
// price, listingType, listedDate, removedDate, daysOnMarket }). An entry is a
// period on the market, not a price change, so no price drop or increase is
// ever derived from it. Only entries whose event matches this kind of listing
// and whose dates are real and in order are kept; anything malformed is
// dropped, never repaired. Each entry's price is kept as reported, but whether
// it is the period's first or last price is not documented, so nothing shows it.
const HISTORY_EVENTS = Object.freeze({ sale: 'Sale Listing', rental: 'Rental Listing' });
export function rentCastListingHistory(history, kind = 'sale') {
  if (!history || typeof history !== 'object' || Array.isArray(history)) return [];
  const event = HISTORY_EVENTS[kind] || HISTORY_EVENTS.sale;
  const seen = new Set();
  const out = [];
  for (const entry of Object.values(history)) {
    if (!entry || typeof entry !== 'object' || entry.event !== event) continue;
    const listedDate = isoDateOnly(entry.listedDate);
    if (!listedDate || seen.has(listedDate)) continue;
    const removedDate = entry.removedDate == null ? null : isoDateOnly(entry.removedDate);
    if (entry.removedDate != null && !removedDate) continue;
    if (removedDate && removedDate < listedDate) continue;
    const days = num(entry.daysOnMarket);
    const price = num(entry.price);
    seen.add(listedDate);
    out.push({
      listedDate,
      removedDate,
      daysOnMarket: days !== null && days >= 0 && Number.isInteger(days) ? days : null,
      price: price !== null && price > 0 ? price : null,
      listingType: rentCastListingType(entry.listingType),
    });
  }
  return out.sort((a, b) => (a.listedDate < b.listedDate ? 1 : -1)).slice(0, 10);
}

function listingSnapshot(listing, kind = 'sale', stale = false) {
  if (!listing) return null;
  const status = rentCastListingStatus(listing);
  const price = num(listing.price);
  const snapshot = {
    status,
    lastKnownPrice: price !== null && price >= 0 ? price : null,
    listedDate: isoDateOnly(listing.listedDate),
    removedDate: isoDateOnly(listing.removedDate),
    lastSeenDate: isoDateOnly(listing.lastSeenDate),
    daysOnMarket: num(listing.daysOnMarket),
    mlsName: descriptiveText(listing.mlsName),
    mlsNumber: listing.mlsNumber == null ? null : descriptiveText(String(listing.mlsNumber)),
  };
  const listingType = rentCastListingType(listing.listingType);
  if (listingType) snapshot.listingType = listingType;
  // 5d: an Active listing RentCast has not seen for over a week is history only.
  if (stale) snapshot.stale = true;
  const history = rentCastListingHistory(listing.history, kind);
  if (history.length) snapshot.history = history;
  return snapshot;
}

const LISTING_STATUS_LABELS = { active: 'Active', inactive: 'Inactive (no longer listed)', unknown: 'Not reported', stale: 'Not current (last seen over a week ago)' };

function formatUsd(value) {
  return `$${Math.round(value).toLocaleString('en-US')}`;
}

/**
 * @param {object|null} property - first result from /v1/properties, or null
 * @param {object|null} listing - first result from /v1/listings/sale or
 *   /v1/listings/rental/long-term, or null
 * @param {{ apartmentCommunity?: boolean, requestedAddress?: string }} options
 */
export function normalizeRentCastFields(rawProperty, rawListing, { apartmentCommunity = false, requestedAddress = '', listingKind = 'sale', now = null } = {}) {
  // A result for a different address is dropped, never merged.
  const addressCheck = {
    property: rawProperty ? rentCastAddressMatch(requestedAddress, rawProperty.formattedAddress) : null,
    listing: rawListing ? rentCastAddressMatch(requestedAddress, rawListing.formattedAddress) : null,
  };
  const property = addressCheck.property === 'mismatch' ? null : rawProperty;
  const listing = addressCheck.listing === 'mismatch' ? null : rawListing;
  const fields = {};
  // Package 5d review: which endpoint supplied each field ('property' or
  // 'listing'), so each endpoint's capture holds only its own statements.
  const fieldSources = {};
  const from = (key, source) => { if (fields[key] !== undefined && fields[key] !== null && fields[key] !== '') fieldSources[key] = source; };

  // A community address can return one arbitrary advertised unit. In apartment
  // mode that listing is not evidence about the option the user is considering.
  const optionListing = apartmentCommunity ? null : listing;
  const listingStatus = optionListing ? rentCastListingStatus(optionListing) : null;
  // Package 5d: `now` is the request time. An Active listing last seen more
  // than 7 days before it is history only, exactly like an Inactive one.
  const staleListing = listingStatus === 'active' && rentCastListingIsHistorical(optionListing, now);
  // Only a CURRENT listing (Active, and seen within the last week) supplies
  // anything applied: its asking price (or current rent), days on market, and
  // its statements about the home. An Inactive, stale or unreported listing is
  // history: it stays in the snapshot as dated context (status, last price,
  // dates, MLS number), never as a value, so it never reaches Home Facts or
  // Match. Values the county record supplied stay exactly as they are.
  const activeListing = listingStatus === 'active' && !staleListing ? optionListing : null;

  const listingAddress = apartmentCommunity ? listing?.formattedAddress : activeListing?.formattedAddress;
  const address = apartmentCommunity
    ? property?.formattedAddress || listingAddress
    : listingAddress || property?.formattedAddress;
  const addressFrom = apartmentCommunity ? (property?.formattedAddress ? 'property' : 'listing') : (listingAddress ? 'listing' : 'property');
  if (address) { fields.address = address; from('address', addressFrom); }

  const price = activeListing?.price;
  if (price !== undefined && price !== null) { fields.price = formatPrice(price); from('price', 'listing'); }

  // Size: a current listing first, then the property record. Apartment
  // communities take none of them.
  const sized = (key) => {
    if (apartmentCommunity) return [null, null];
    if (activeListing?.[key] !== undefined && activeListing?.[key] !== null) return [activeListing[key], 'listing'];
    return [property?.[key], 'property'];
  };
  const [beds, bedsFrom] = sized('bedrooms');
  if (beds !== undefined && beds !== null) { fields.beds = formatDecimal(beds); from('beds', bedsFrom); }

  const [baths, bathsFrom] = sized('bathrooms');
  if (baths !== undefined && baths !== null) { fields.baths = formatDecimal(baths); from('baths', bathsFrom); }

  const [sqft, sqftFrom] = sized('squareFootage');
  if (sqft !== undefined && sqft !== null) { fields.sqft = formatInt(sqft); from('sqft', sqftFrom); }

  // Documented in square feet. Zero or negative is not a lot size.
  const lotFromRecord = num(property?.lotSize);
  const lotSize = lotFromRecord ?? num(activeListing?.lotSize);
  if (lotSize !== null && lotSize > 0) { fields.lotSize = formatLotSize(lotSize); from('lotSize', lotFromRecord !== null ? 'property' : 'listing'); }

  const yearBuilt = property?.yearBuilt;
  if (yearBuilt !== undefined && yearBuilt !== null) { fields.yearBuilt = formatInt(yearBuilt); from('yearBuilt', 'property'); }

  const listingType = canonicalPropertyType(activeListing?.propertyType);
  const propertyType = listingType || canonicalPropertyType(property?.propertyType);
  if (propertyType) { fields.propertyType = propertyType; from('propertyType', listingType ? 'listing' : 'property'); }

  const features = (!apartmentCommunity && property?.features && typeof property.features === 'object') ? property.features : {};

  const garageSpaces = num(features.garageSpaces);
  if (garageSpaces !== null && garageSpaces >= 0) { fields.garageSpaces = formatInt(garageSpaces); from('garageSpaces', 'property'); }

  // Home Facts details: only the documented descriptive fields. The documented
  // features.heating / features.cooling are presence flags; a flag says nothing
  // about the kind of system, so it never becomes a heating or cooling value.
  const heating = descriptiveText(features.heatingType);
  if (heating) { fields.heating = heating; from('heating', 'property'); }
  const cooling = descriptiveText(features.coolingType);
  if (cooling) { fields.cooling = cooling; from('cooling', 'property'); }
  const exterior = descriptiveText(features.exteriorType);
  if (exterior) { fields.exterior = exterior; from('exterior', 'property'); }
  const roof = descriptiveText(features.roofType);
  if (roof) { fields.roof = roof; from('roof', 'property'); }
  const garageType = canonicalGarageType(features.garageType);
  if (garageType) { fields.garageType = garageType; from('garageType', 'property'); }

  // The MLS number is the listing's own ID; RentCast's internal record id is
  // not. A historical listing's number stays in its dated context only.
  const listingId = descriptiveText(activeListing?.mlsNumber == null ? null : String(activeListing.mlsNumber));
  if (listingId) { fields.listingId = listingId; from('listingId', 'listing'); }

  const daysOnMarket = activeListing?.daysOnMarket;
  if (daysOnMarket !== undefined && daysOnMarket !== null) { fields.daysOnMarket = formatInt(daysOnMarket); from('daysOnMarket', 'listing'); }

  // Coordinates only from a result whose address matched the one we asked for,
  // so the point can be trusted for this exact address (see HomeModal submit).
  // A historical listing supplies none.
  const coordinates = rentCastCoordinates(
    addressCheck.property === 'match' ? property : null,
    addressCheck.listing === 'match' ? activeListing : null,
  );
  if (coordinates) {
    fields.latitude = coordinates.latitude;
    fields.longitude = coordinates.longitude;
    const pointFrom = addressCheck.property === 'match' && rentCastCoordinates(property, null) ? 'property' : 'listing';
    from('latitude', pointFrom);
    from('longitude', pointFrom);
  }

  // HOA fee: documented on both the property record and the listing as the
  // MONTHLY fee. 0 is a confirmed $0/mo, not "no HOA"; absent stays Unknown.
  // Only a current listing's fee counts.
  const recordHoa = num(property?.hoa?.fee);
  const hoaFee = recordHoa ?? num(activeListing?.hoa?.fee);
  if (hoaFee !== null && hoaFee >= 0) { fields.hoaFeeMonthly = hoaFee; from('hoaFeeMonthly', recordHoa !== null ? 'property' : 'listing'); }

  // Property tax: factual annual amount only — never turned into a monthly/escrow
  // estimate, and always paired with the year it actually applies to.
  const recentTax = mostRecentPropertyTax(property?.propertyTaxes);
  if (recentTax) {
    fields.propertyTaxAnnual = recentTax.total;
    fields.propertyTaxYear = recentTax.year;
    from('propertyTaxAnnual', 'property');
    from('propertyTaxYear', 'property');
  }

  // Drop any keys that ended up null/empty after formatting.
  Object.keys(fields).forEach((k) => {
    if (fields[k] === null || fields[k] === undefined || fields[k] === '') { delete fields[k]; delete fieldSources[k]; }
  });

  const findings = findingsFromFields(fields, {
    sourceType: 'structured_listing',
    sourceProvider: 'rentcast',
    evidenceStrength: EVIDENCE_STRENGTH.AUTHORITATIVE,
  });
  const { resolutions, fieldPatch } = resolveImport(findings);
  const listingMeta = listingSnapshot(optionListing, listingKind, staleListing);
  // A presence flag is shown only when it says the system exists and no type
  // was given. false is not shown: it is not documented as "has none".
  const systemFact = (type, flag) => descriptiveText(type) || (flag === true ? true : null);
  // County-record features (Property Data Schema): only a flag that says the
  // feature EXISTS is a fact. false or missing says nothing (county records are
  // incomplete), so it is never reported, and never becomes a No.
  const presentFeature = (flag, type) => (flag === true ? (descriptiveText(type) || true) : null);
  const subdivision = apartmentCommunity ? null : descriptiveText(property?.subdivision);
  const listingFacts = [
    fact('stories', 'Stories / levels', features.floorCount, 'structure'),
    fact('architecture', 'Style', descriptiveText(features.architectureType), 'structure'),
    fact('exterior', 'Exterior', descriptiveText(features.exteriorType), 'structure'),
    fact('roof', 'Roof', descriptiveText(features.roofType), 'structure'),
    fact('foundation', 'Foundation', descriptiveText(features.foundationType), 'structure'),
    fact('garageType', 'Garage', descriptiveText(features.garageType) || (features.garage === true ? true : null), 'parking'),
    fact('subdivision', 'Subdivision', subdivision, 'structure'),
    fact('fireplace', 'Fireplace', presentFeature(features.fireplace, features.fireplaceType), 'features'),
    fact('pool', 'Pool', presentFeature(features.pool, features.poolType), 'features'),
    fact('viewType', 'View', descriptiveText(features.viewType), 'features'),
    fact('heating', 'Heating', systemFact(features.heatingType, features.heating), 'utilities'),
    fact('cooling', 'Cooling', systemFact(features.coolingType, features.cooling), 'utilities'),
    listingMeta && fact('status', 'Listing status', LISTING_STATUS_LABELS[listingMeta.stale ? 'stale' : listingMeta.status], 'listing'),
    listingMeta?.listingType && listingMeta.listingType !== 'Standard' && fact('listingType', 'Listing type', listingMeta.listingType, 'listing'),
    listingMeta && (listingMeta.status !== 'active' || listingMeta.stale) && listingMeta.lastKnownPrice !== null
      && fact('lastKnownPrice', 'Last listed price', `${formatUsd(listingMeta.lastKnownPrice)} (not a current asking price)`, 'listing'),
    listingMeta && fact('listedDate', 'Listed', listingMeta.listedDate, 'listing'),
    listingMeta && fact('removedDate', 'Removed from market', listingMeta.removedDate, 'listing'),
    listingMeta && fact('lastSeenDate', 'Listing last seen', listingMeta.lastSeenDate, 'listing'),
    listingMeta && fact('mls', 'Listing ID', listingMeta.mlsNumber, 'listing'),
    listingMeta && fact('mlsName', 'MLS', listingMeta.mlsName, 'listing'),
  ].filter(Boolean);
  // RentCast's documented listing schema has no description / remarks field, so
  // there is nothing to extract features from. (Pasted listing text still is.)
  const descriptionFeatures = [];
  return {
    fields: fieldPatch, findings, resolutions, listingFacts, descriptionFeatures,
    listing: listingMeta, addressCheck,
    fieldSources: Object.fromEntries(Object.keys(fieldPatch).filter((key) => fieldSources[key]).map((key) => [key, fieldSources[key]])),
    foundAny: Object.keys(fieldPatch).length > 0 || listingFacts.length > 0,
  };
}
