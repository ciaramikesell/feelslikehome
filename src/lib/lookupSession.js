// Add Home V3, phase 4 (docs/add-home-v3-lookup-efficiency.md): keeping
// property lookups cheap and keeping two properties' data apart. Pure helpers
// for HomeModal and the import route; nothing here makes a request or stores
// anything outside the caller.

import { emptyHome } from './constants.js';
import { propertyAddressKey } from './rentcast.js';

// Network lookups one Add Home session may make before the buyer is asked to
// add the home by address instead (each lookup was 2 RentCast requests).
export const SESSION_LOOKUP_LIMIT = 8;
// Package 5d (spec §5.2): the session limit counts RentCast REQUESTS: 16, the
// same ceiling as 8 two-request lookups. A one-endpoint lookup takes one.
export const SESSION_REQUEST_LIMIT = SESSION_LOOKUP_LIMIT * 2;
// After the provider or FLH says "busy" (HTTP 429), no request for this long.
export const BUSY_COOLDOWN_MS = 60 * 1000;

/**
 * The session cache key for a lookup: the listing kind plus the property's
 * strict address identity. An address FLH can't identify strictly keys on its
 * exact normalized text, so two different addresses never share a result.
 */
export function lookupCacheKey(address, mode = 'sale', part = null) {
  const kind = mode === 'apartment' || mode === 'rental' ? mode : 'sale';
  const key = propertyAddressKey(address);
  const base = `${kind}|${key ? `addr:${key}` : `text:${String(address || '').trim().replace(/\s+/g, ' ').toLowerCase()}`}`;
  // Package 5d: one entry per endpoint, `kind|addr|part`.
  return part ? `${base}|${part}` : base;
}

/* ---------------- Package 5d: the session cache, one entry per endpoint ---------------- */

const PARTS = ['property', 'listing'];

/** What this session already holds for each endpoint of this property: { property, listing } (null when nothing). */
export function sessionParts(cache, address, mode = 'sale') {
  return Object.fromEntries(PARTS.map((part) => [part, cache?.get?.(lookupCacheKey(address, mode, part)) || null]));
}

/**
 * Keep a successful response's parts for the session. As before 5d, a 200
 * answer is kept whole, so the half of a partial answer that failed is not
 * asked again in this session (requests never exceed what the lookup before
 * 5d made); a failed response (not 200) keeps nothing. Each part is kept
 * under its own key: a no-record answer too, so the same 404 is never paid
 * for twice. An error is never saved as evidence.
 */
export function rememberParts(cache, address, mode, records = {}) {
  for (const part of PARTS) {
    const entry = records?.[part];
    if (entry && entry.status !== 'skipped') cache.set(lookupCacheKey(address, mode, part), entry);
  }
}

/**
 * A failed request (not 200) for only SOME of the parts: kept for the session
 * as that failure, so it is not asked again in this Add Home. The lookup
 * before 5d asked both parts at once and kept the whole answer whenever the
 * other part came back, so it never asked a failed half twice either; this is
 * what keeps 5d's requests at or below it (spec §5.2, AC-R4). A request for
 * every part that fails keeps nothing and can be retried, exactly as before.
 * Never saved as evidence.
 */
export function rememberFailure(cache, address, mode, parts = [], reason = 'unavailable') {
  if (!parts.length || parts.length >= PARTS.length) return;
  for (const part of parts) cache.set(lookupCacheKey(address, mode, part), { status: 'error', reason: reason || 'unavailable' });
}

/** The parts the session can combine now: what it holds, else not asked. */
export function sessionEntries(held = {}) {
  return Object.fromEntries(PARTS.map((part) => [part, held?.[part] || { status: 'skipped' }]));
}

/**
 * The session's own limits, before any request: busy (a 429 cooldown) or
 * the session's request limit. `parts` is what this lookup would request.
 * Returns the reason a request may not be made, or null.
 */
export function sessionGate({ parts = [], requestsMade = 0, cooldownUntil = 0, now = Date.now() } = {}) {
  if (!parts.length) return null;
  if (now < cooldownUntil) return 'cooldown';
  if (requestsMade + parts.length > SESSION_REQUEST_LIMIT) return 'session_limit';
  return null;
}

/**
 * A home this search already holds at exactly this property address (strict
 * identity; see propertyAddressKey), or null. A lookup for it would only fetch
 * what the saved home already has.
 */
export function findHomeByAddress(homes = [], address) {
  const key = propertyAddressKey(address);
  if (!key) return null;
  return (homes || []).find((home) => home?.id && propertyAddressKey(home.address) === key) || null;
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The fields a merge wrote: { field: value } for every field `after` changed. */
export function appliedImportFields(before = {}, after = {}) {
  return Object.fromEntries(Object.keys(after || {}).filter((key) => !same(before?.[key], after[key])).map((key) => [key, after[key]]));
}

const plainText = (address) => String(address || '').trim().replace(/[.,#]/g, ' ').replace(/\s+/g, ' ').toLowerCase();

/**
 * Whether two addresses name the same property: equal strict identities, or
 * (when either can't be identified strictly) the same text. An unknown target
 * (a link FLH can't read an address from) is never the same property.
 */
export function sameProperty(a, b) {
  if (!plainText(a) || !plainText(b)) return false;
  const [ka, kb] = [propertyAddressKey(a), propertyAddressKey(b)];
  if (ka && kb) return ka === kb;
  return plainText(a) === plainText(b);
}

// Fields that identify the draft or belong to the search, not the property's
// details; never counted as something the buyer entered for a property.
const IDENTITY_FIELDS = new Set(['id', 'address', 'listingUrl', 'status', 'propertyType', 'latitude', 'longitude', 'coordinateAddressFingerprint', 'coordinateStatus', 'coordinateSource']);
const OWN_GROUPS = new Set(['notes', 'pros', 'cons', 'photoUrl', 'checks', 'ratings']);

/**
 * What the buyer put into this unsaved draft for its property, by kind, in
 * display order: 'notes' (notes, pros, cons), 'photo', 'answers' (Match
 * answers or ratings), 'listing' (pasted listing text, or shared facts added
 * from it) and 'details' (any other field the buyer typed or changed). A
 * field still holding what a lookup or paste wrote (`applied`), or what an
 * added fact wrote, is not the buyer's.
 */
export function draftBuyerContent({ form = {}, applied = {}, usedFacts = {}, photoStaged = false, pasteText = '' } = {}) {
  const blank = emptyHome();
  const kinds = [];
  if (['notes', 'pros', 'cons'].some((key) => String(form?.[key] || '').trim())) kinds.push('notes');
  if (photoStaged || String(form?.photoUrl || '').trim()) kinds.push('photo');
  if (Object.keys(form?.checks || {}).length || Object.values(form?.ratings || {}).some(Boolean)) kinds.push('answers');
  const factFields = new Set(Object.values(usedFacts || {}).map((fact) => fact?.field).filter(Boolean));
  if (String(pasteText || '').trim() || factFields.size) kinds.push('listing');
  const edited = Object.keys(form || {}).some((key) => !IDENTITY_FIELDS.has(key) && !OWN_GROUPS.has(key) && !factFields.has(key)
    && !same(form[key], key in (applied || {}) ? applied[key] : (key in blank ? blank[key] : undefined)));
  if (edited) kinds.push('details');
  return kinds;
}

const CONTENT_LABELS = { notes: 'notes', photo: 'photo', answers: 'Match answers', listing: 'pasted listing details', details: 'details you edited' };
/** "notes, photo and Match answers" */
export function draftContentPhrase(kinds = []) {
  const labels = kinds.map((kind) => CONTENT_LABELS[kind]).filter(Boolean);
  return labels.length <= 1 ? (labels[0] || '') : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`;
}

/**
 * What a Find does to the unsaved draft:
 * - 'keep': no property yet, or the same property (another link or spelling
 *   for it). Everything, including the buyer's answers, stays.
 * - 'fresh': a different property and nothing the buyer entered; start a
 *   fresh draft (nothing from the previous property can be saved on this one).
 * - 'confirm': a different property and the draft holds the buyer's own
 *   content; ask before starting fresh.
 * `target` is null when the new input names no address FLH can read.
 */
export function findSwitchPlan(currentAddress, target, content = []) {
  if (!String(currentAddress || '').trim()) return 'keep';
  if (target && sameProperty(currentAddress, target)) return 'keep';
  return content.length ? 'confirm' : 'fresh';
}

/**
 * A fresh new-home draft: nothing from the previous property, not even its
 * partial-save id (that row stays the previous property's own home). Only
 * what belongs to the search carries over: the stage and, for an apartment
 * search, the apartment property type.
 */
export function freshDraft(previous = {}, { apartment = false } = {}) {
  return {
    ...emptyHome(),
    status: previous?.status || emptyHome().status,
    propertyType: apartment && previous?.propertyType === 'apartment' ? 'apartment' : null,
  };
}

/* ------------------------- issue #162: switching properties ------------------------- */

// Plain names for what a carried-over value is, in the "Kept from …" notice.
const CARRY_LABELS = Object.freeze({
  price: 'Price', estMonthly: 'Est. monthly payment', beds: 'Beds', baths: 'Baths', sqft: 'Sq ft', lotSize: 'Lot size',
  yearBuilt: 'Year built', garageSpaces: 'Garage spaces', daysOnMarket: 'Days on market', crossroads: 'Cross streets',
  hoaFeeMonthly: 'HOA fee', propertyTaxAnnual: 'Property taxes', propertyTaxYear: 'Tax year', listingId: 'Listing ID',
  heating: 'Heating', cooling: 'Cooling', exterior: 'Exterior', roof: 'Roof', garageType: 'Garage type',
  basementStyle: 'Basement', basementCondition: 'Basement finish', basementNotes: 'Basement notes', laundryLocation: 'Laundry',
  homeLayout: 'Home layout', homeCondition: 'Home condition', primaryBedroomLocation: 'Primary bedroom', secondaryBedroomLocation: 'Other bedrooms',
  schoolDistrict: 'School district', elementarySchool: 'Elementary school', middleSchool: 'Middle school', highSchool: 'High school',
  schoolsNotes: 'School notes', conditionNotes: 'Condition notes', propertyName: 'Property name',
  selectedFloorPlanName: 'Floor plan', selectedUnitLabel: 'Unit', availableOn: 'Available on', petsAllowed: 'Pets allowed',
  utilitiesIncluded: 'Utilities included', inUnitLaundry: 'In-unit laundry', notes: 'Notes', pros: 'Pros', cons: 'Cons',
  photoUrl: 'Photo', checks: 'Match answers', ratings: 'Ratings',
});
// Free text whose value isn't repeated in the notice (it can be long, and it is the buyer's own words).
const TEXT_ONLY = new Set(['notes', 'pros', 'cons', 'photoUrl', 'basementNotes', 'schoolsNotes', 'conditionNotes', 'checks', 'ratings']);
const MONEY = new Set(['price', 'estMonthly', 'hoaFeeMonthly', 'propertyTaxAnnual']);

export function carriedLabel(field) {
  return CARRY_LABELS[field] || String(field).replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

/** "Beds: 4", "HOA fee: $0", "Notes". Zero is a value; booleans read Yes / No. */
export function carriedValueText(field, value) {
  if (TEXT_ONLY.has(field)) return '';
  if (Array.isArray(value)) return value.join(', ');
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  if (MONEY.has(field) && /^-?\d+(?:\.\d+)?$/.test(String(value).trim())) return `$${Number(value).toLocaleString('en-US')}`;
  return String(value);
}

const blankOf = (blank, key) => (key in blank ? blank[key] : null);
const fromListingText = (key, value, usedFacts) => Object.values(usedFacts || {})
  .some((fact) => fact?.field === key && String(fact.value) === String(value));

/**
 * A different property, keeping what the buyer entered (issue #162). The new
 * draft is freshDraft() — nothing a lookup or a paste wrote for the previous
 * property, no coordinates, link, partial-save id or snapshot — plus each value
 * the buyer typed or changed. A value still holding what a lookup or paste
 * wrote (`applied`), a shared fact added from pasted text (`usedFacts`, the
 * previous listing's material) and an answer confirmed from that text
 * (`confirmedAnswers`) are the previous property's, so they are cleared.
 * Unknown stays Unknown; 0 and false the buyer chose are values and are kept.
 *
 * Returns { draft, kept }: kept lists { field, value } in form order, with the
 * buyer's own Match answers and ratings as `checks` / `ratings` maps.
 */
export function carryOverDraft(previous = {}, { applied = {}, usedFacts = {}, confirmedAnswers = {}, apartment = false } = {}) {
  const draft = freshDraft(previous, { apartment });
  const blank = emptyHome();
  const kept = [];
  for (const key of Object.keys(previous || {})) {
    if (IDENTITY_FIELDS.has(key) || key === 'checks' || key === 'ratings' || key === 'listingImport') continue;
    const value = previous[key];
    const base = key in (applied || {}) ? applied[key] : blankOf(blank, key);
    if (same(value, base) || same(value, blankOf(blank, key))) continue;
    if (fromListingText(key, value, usedFacts)) continue;
    draft[key] = value;
    kept.push({ field: key, value });
  }
  const checks = Object.fromEntries(Object.entries(previous?.checks || {})
    .filter(([key, value]) => value !== undefined && !(key in (confirmedAnswers || {}) && same(confirmedAnswers[key], value))));
  if (Object.keys(checks).length) { draft.checks = checks; kept.push({ field: 'checks', value: checks }); }
  const ratings = Object.fromEntries(Object.entries(previous?.ratings || {}).filter(([, value]) => Number(value) > 0));
  if (Object.keys(ratings).length) { draft.ratings = ratings; kept.push({ field: 'ratings', value: ratings }); }
  return { draft, kept };
}

const holdsMap = (current = {}, carried = {}) => Object.keys(carried).filter((key) => same(current?.[key], carried[key]));

/** The carried-over values the draft still holds unchanged (the buyer may have edited or cleared some since). */
export function carriedStillHeld(form = {}, kept = []) {
  return (kept || []).filter((entry) => (entry.field === 'checks' || entry.field === 'ratings')
    ? holdsMap(form?.[entry.field], entry.value).length > 0
    : same(form?.[entry.field], entry.value));
}

/** "Remove them": back to Unknown, only where the value is still the carried one. */
export function removeCarriedValues(form = {}, kept = []) {
  const blank = emptyHome();
  const next = { ...form };
  for (const entry of kept || []) {
    if (entry.field === 'checks' || entry.field === 'ratings') {
      const map = { ...(next[entry.field] || {}) };
      holdsMap(map, entry.value).forEach((key) => { delete map[key]; });
      next[entry.field] = map;
    } else if (same(next[entry.field], entry.value)) {
      next[entry.field] = blankOf(blank, entry.field);
    }
  }
  return next;
}

/**
 * A lookup whose property is no longer the draft's: the fields that still
 * hold exactly what that lookup wrote (`applied` ∩ its `fields`). The address
 * itself is the buyer's and is never one of them.
 */
export function staleLookupFields(form = {}, lookupFields = {}, applied = {}) {
  return Object.keys(applied || {}).filter((key) => key !== 'address' && key in (lookupFields || {})
    && same(form?.[key], applied[key]) && same(lookupFields[key], applied[key]));
}

/** Those fields back to Unknown, and the map point no longer claimed as resolved. */
export function clearLookupFields(form = {}, fields = []) {
  const blank = emptyHome();
  const next = { ...form };
  fields.forEach((key) => { next[key] = blankOf(blank, key); });
  if (fields.includes('latitude') || fields.includes('longitude')) {
    Object.assign(next, { latitude: null, longitude: null, coordinateStatus: 'unresolved', coordinateSource: null, coordinateAddressFingerprint: null });
  }
  return next;
}

/** Whether a lookup result describes another property than the draft's current address. */
export function lookupIsStale(form = {}, lookup = null) {
  const searched = lookup?.searchedAddress;
  if (!searched || lookup?.source === 'raw-text') return false;
  return !sameProperty(form?.address, searched);
}

/* ------------- issue #162, review: listing material and links belong to one property ------------- */

const COORDINATES = new Set(['latitude', 'longitude']);

/**
 * Whether something FLH produced for `boundTo` no longer fits `address`.
 * Nothing bound ('') goes with whatever address the buyer gives: a link FLH
 * could read no address from, or text pasted before there was an address.
 */
export function boundElsewhere(address, boundTo) {
  return !!String(boundTo || '').trim() && !!String(address || '').trim() && !sameProperty(address, boundTo);
}

/**
 * The property a draft's imported material really describes, whatever the
 * address field says now: the first of `sources` (the lookup's address, the
 * address pasted text was read for, the address a link names) that is not
 * the draft's address, including when the address field is empty; otherwise
 * the draft's address. Imported material is only ever combined with more
 * material for this same property.
 */
export function draftProperty(address, sources = []) {
  const current = String(address || '').trim();
  const other = (sources || []).map((item) => String(item || '').trim())
    .find((item) => item && !(current && sameProperty(current, item)));
  return other || current;
}

/**
 * The listing link FLH put on the draft (`link`, { url, address }, recorded
 * when FLH set form.listingUrl), when the draft's address now names another
 * property. A link the buyer typed themselves (no record, or another URL) is
 * theirs and never stale.
 */
export function linkIsStale(form = {}, link = null) {
  return !!String(form?.listingUrl || '').trim() && !!link && link.url === form.listingUrl && boundElsewhere(form?.address, link.address);
}

/**
 * Listing material the draft still holds unchanged: fields a lookup or a
 * paste wrote (`applied`, whichever source got there first when the two
 * disagree), shared facts added from pasted text (`usedFacts`) and Match
 * answers confirmed from it (`confirmedAnswers`). A value the buyer changed
 * since is theirs. The address and link are not material (see linkIsStale).
 */
export function heldListingMaterial(form = {}, { applied = {}, usedFacts = {}, confirmedAnswers = {} } = {}) {
  const blank = emptyHome();
  const fields = Object.keys(applied || {}).filter((key) => key !== 'address' && key !== 'listingUrl'
    && !same(applied[key], blankOf(blank, key)) && same(form?.[key], applied[key]));
  for (const fact of Object.values(usedFacts || {})) {
    const value = form?.[fact?.field];
    if (fact?.field && !fields.includes(fact.field) && value !== null && value !== undefined && value !== '' && String(value) === String(fact.value)) fields.push(fact.field);
  }
  const answers = Object.keys(confirmedAnswers || {}).filter((key) => form?.checks?.[key] !== undefined && same(form.checks[key], confirmedAnswers[key]));
  // A link the material itself wrote (a URL in pasted text) is the material's.
  const link = String(applied?.listingUrl || '').trim() && same(form?.listingUrl, applied.listingUrl) ? form.listingUrl : '';
  return { fields, answers, link };
}

/** Those back to Unknown: fields (the map point as clearLookupFields does) and answers. */
export function clearListingMaterial(form = {}, { fields = [], answers = [] } = {}) {
  const next = clearLookupFields(form, fields);
  if (answers.length) {
    const checks = { ...(next.checks || {}) };
    answers.forEach((key) => { delete checks[key]; });
    next.checks = checks;
  }
  return next;
}

/**
 * Before a save (or a paste): does the draft hold listing material or a link
 * for another property than its address now names?
 * - `material`: the lookup or pasted listing (`materialFor`, the address it
 *   was for) describes another property; nothing of it may be saved as a
 *   snapshot, evidence or map point here.
 * - `held`: what of it is still filled in unchanged; `count` the details and
 *   answers among them (the map point is never counted: it is just dropped).
 * - `link`: the listing link FLH set is for another property.
 */
export function staleListingCheck(form = {}, { materialFor = '', link = null, applied = {}, usedFacts = {}, confirmedAnswers = {} } = {}) {
  const material = boundElsewhere(form?.address, materialFor);
  const held = material ? heldListingMaterial(form, { applied, usedFacts, confirmedAnswers }) : { fields: [], answers: [], link: '' };
  const details = held.fields.filter((key) => !COORDINATES.has(key)).length;
  // A link FLH set for another property, or one the stale material wrote.
  const recorded = linkIsStale(form, link);
  const stale = recorded || !!held.link;
  return {
    material, held, details, answers: held.answers.length, count: details + held.answers.length,
    link: stale, linkUrl: stale ? form.listingUrl : '', linkAddress: recorded ? link.address : stale ? materialFor : '',
  };
}
