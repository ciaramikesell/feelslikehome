// Deterministic listing extraction, v2 (Share Once plan §R5, delivery package 4).
// Pure: no network, no storage, no Match scoring, no AI. Works the same on text
// a buyer pasted, text shared from another app, and (later) on-device OCR text.
//
// What it adds to the readers in matching.js, listingTextAnswers.js and
// listingTextHomeFacts.js:
//   - a normaliser for pasted / OCR text (bullets, separators, odd spaces);
//   - a segmenter that sets aside the parts of a listing page that are about
//     something else: price / tax / sale history, other homes ("Similar homes",
//     "Nearby homes"), payment calculators, portal estimates, agent contacts;
//   - an address finder that needs a real street address (the "4 bd 2.5 ba
//     2,140 sqft" bug) and reports two different addresses as a conflict;
//   - a facts-list reader for portal-style "Label: Value" lines, independent of
//     any site's markup, with explicit negatives ("Basement: None") and hedged
//     values ("Pool: Possible") kept apart;
//   - listing status, kept with the time it was captured;
//   - subjective marketing claims, kept as "the listing says" (never Match).
//
// Rules shared with the existing readers:
//   - Unknown is not a mismatch: a concept the text never mentions is absent,
//     never No. Only an explicit negative is a No.
//   - Hedged, possible, historical or shared wording proves nothing.
//   - Two different explicit values for one thing are a conflict, and neither
//     value is used.
//   - Nothing here writes a buyer answer or a Home Fact. Callers decide what
//     is applied (only empty fields) and what is offered for confirmation.

import { STREET_SUFFIXES } from './listingUrl.js';
import { rentCastAddressMatch } from './rentcast.js';

export const EXTRACTION_VERSION = 2;

/* --------------------------------- Normalise --------------------------------- */

const ZERO_WIDTH = /[​-‍⁠﻿]/g;
const ODD_SPACES = /[  -   　]/g;

/** Pasted or OCR text in one predictable shape: one item per line, plain spaces,
 * plain colons and dashes. The words themselves are never changed. */
export function normalizeListingText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(ZERO_WIDTH, '')
    .replace(ODD_SPACES, ' ')
    .replace(/[：︓]/g, ':')
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    // Bullets and middle dots separate items on portal pages and in OCR output.
    .replace(/\s*[•▪●◦·]\s*/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
}

/* ---------------------------------- Segment ---------------------------------- */
// A heading line switches the kind of the lines after it, until the next
// heading. A heading must be the whole line (an optional trailing colon), so a
// sentence that merely mentions "price history" is never one.

const HEADINGS = [
  ['history', /^(?:price|sale|sales|listing|tax|property|transaction|event)\s+history$|^(?:public )?tax (?:records?|assessments?)$|^date\s+event\s+price/i],
  ['other_homes', /^(?:similar|nearby|comparable|other|more) (?:homes|listings|properties|rentals)(?: for (?:sale|rent))?(?: nearby)?$|^homes (?:for (?:sale|rent) )?near(?:by)?(?: .*)?$|^(?:recently )?sold (?:homes )?nearby$|^comparable sales$|^you might also like$|^more homes like this$/i],
  ['calculator', /^(?:mortgage|payment|affordability) (?:calculator|breakdown|estimate)$|^(?:estimated|est\.?) (?:monthly )?payment$|^monthly (?:payment|cost)s?$|^payment calculator$|^financing$|^get pre-?(?:qualified|approved)$/i],
  ['estimate', /^(?:zestimate|rent zestimate|redfin estimate|home value|estimated (?:home )?value|market value|value estimate)(?:\s*\(?\s*®?\)?)?$/i],
  ['agent', /^(?:listed by|listing (?:agent|provided by|courtesy of)|contact (?:an )?agent|agent|brokerage|listing office|source|mls(?:#| number)?|attribution|ask a question|request (?:a )?tour)$/i],
  ['location_context', /^(?:nearby )?schools?(?: information| rating)?$|^neighborhood(?: overview| details)?$|^getting around$|^(?:climate|flood|fire|heat|wind) (?:risk|factor)s?$|^(?:transit|walk|bike) scores?$|^commute$|^nearby (?:places|amenities)$/i],
  ['facts', /^(?:facts (?:and|&) features|property details|home details|features|interior|interior features|exterior|exterior features|overview|key details|home facts|property information|details|amenities|building|community|hoa|parking|utilities|lot|construction|appliances|heating (?:and|&) cooling|basement|rooms|bedrooms (?:and|&) bathrooms|kitchen|financial(?: details)?)$/i],
  ['description', /^(?:about (?:this|the) (?:home|property|listing)|description|what's special|overview of the home|property description|listing description|remarks|public remarks|home description)$/i],
];
// Kinds whose lines never describe this home and are left out of reading.
const SET_ASIDE = new Set(['history', 'other_homes', 'calculator', 'estimate', 'agent']);

function headingKind(line) {
  const bare = line.replace(/[:\s]+$/, '').trim();
  if (bare.length > 48) return null;
  const found = HEADINGS.find(([, pattern]) => pattern.test(bare));
  return found ? found[0] : null;
}

/** The text's lines, each labelled with the kind of block it sits in.
 * @returns {{ line: string, kind: string, heading: boolean }[]} */
// Single lines that are about something else wherever they appear: a portal's
// own estimate ("Zestimate: $430,100") or a past sale or tax figure.
const ESTIMATE_LINE = /\b(?:zestimate|rent zestimate|redfin estimate|realtor\.com estimate|estimated (?:home )?value|home value estimate|value estimate)\b/i;
const HISTORY_LINE = /^(?:last sold|sold for|sold price|previously (?:sold|listed)|last (?:sale|listed)|tax(?:es)? assessed|assessed value|tax assessment|annual tax amount|property taxes? \(?(?:19|20)\d{2})\b/i;

// The same normalisation as normalizeListingText, keeping which lines were
// bullet items (a bulleted line is a list entry, never a label or its value).
function normalizedLines(text) {
  const out = [];
  const base = String(text || '')
    .replace(/\r\n?/g, '\n').replace(ZERO_WIDTH, '').replace(ODD_SPACES, ' ')
    .replace(/[\uFF1A\uFE13]/g, ':').replace(/[\u2018\u2019\u02BC]/g, "'").replace(/[\u201C\u201D]/g, '"');
  for (const raw of base.split('\n')) {
    const parts = raw.split(/\s*[•▪●◦·]\s*/);
    parts.forEach((part, index) => {
      const line = part.replace(/[ \t]+/g, ' ').trim();
      if (line) out.push({ line, bulleted: parts.length > 1 && (index > 0 || /^\s*[•▪●◦·]/.test(raw)) });
    });
  }
  return out;
}

/* ------------------------------ Multiline pairing ------------------------------ */
// Screenshot OCR returns a facts table in reading order, so a label and its
// value often land on separate lines ("Fireplace" / "None"). Before anything
// is read:
//   - a known label alone on its line, followed by one value-like line, is
//     read as "Label: Value" (so "Fireplace" / "None" is a stated No);
//   - a known label alone with no clear value is dropped: a bare feature
//     label never states that the home has the feature;
//   - two or more bare labels in a row (a two-column table read as all labels,
//     then all values) are never paired: which value belongs to which label is
//     unknowable from the text, so all of them stay Unknown;
//   - a lone number followed by a stats unit ("4" / "bd") or by a street line
//     ("1234" / "Example Ln") is joined.
// A bare label that is also a section heading ("Basement", "Appliances") is
// kept as a heading when it has no value line after it.

const STAT_UNIT = /^(?:bds?|beds?|bedrooms?|br|bas?|baths?|bathrooms?|sq\.?\s?ft\.?|sqft|square (?:feet|foot)|acres?)$/i;
const SENTENCE = /[.!?]\s+\S|[.!?]$/;

function bareLabel(item) {
  if (!item || item.bulleted) return false;
  const text = item.line.replace(/\s*:\s*$/, '');
  if (/:/.test(text)) return false;
  return LABEL_INDEX.has(labelKey(text));
}

function valueLike(item) {
  if (!item || item.bulleted) return false;
  const { line } = item;
  if (line.length > 48 || /:/.test(line)) return false;
  // A stats line ("3 ba", "2,140 sqft") is its own fact, never another label's value.
  if (/\b(?:bds?|bas?|baths?|beds?|sq\.?\s?ft|sqft)\b/i.test(line) && !STAT_UNIT.test(line)) return false;
  if (bareLabel(item) || headingKind(line)) return false;
  // A sentence ("Fully fenced backyard.") is prose, not a table value.
  if (SENTENCE.test(line) && line.split(/\s+/).length >= 3) return false;
  if (scoreAddress(line)) return false;
  return true;
}

function pairLines(items) {
  const out = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const next = items[i + 1];
    // "4" / "bd", "2,140" / "sqft"
    if (/^\$?\d[\d,]*(?:\.\d+)?$/.test(item.line) && next && STAT_UNIT.test(next.line)) {
      out.push({ line: `${item.line} ${next.line}`, bulleted: item.bulleted }); i += 1; continue;
    }
    // "1234" / "Example Ln"
    if (/^\d{1,6}[A-Za-z]?$/.test(item.line) && next && scoreAddress(`${item.line} ${next.line}`)) {
      out.push({ line: `${item.line} ${next.line}`, bulleted: item.bulleted }); i += 1; continue;
    }
    if (item.bulleted && bareLabel({ ...item, bulleted: false })) continue; // "• Deck": a bare label, never a fact
    if (!bareLabel(item)) { out.push(item); continue; }
    const previousBare = bareLabel(items[i - 1]) && !(out.length && out[out.length - 1].paired);
    const inRun = previousBare || bareLabel(next);
    if (!item.bulleted && !inRun && valueLike(next)) {
      out.push({ line: `${item.line.replace(/\s*:\s*$/, '')}: ${next.line}`, bulleted: false, paired: true });
      i += 1;
      continue;
    }
    // Unpaired: a heading stays a heading; anything else is dropped.
    if (headingKind(item.line)) out.push(item);
  }
  return out;
}

// Inside another home's block (similar or nearby homes) a card's own
// sub-headings ("Facts and features", "Details", "Description") still describe
// that other home, so they never end the block. Only a heading of another kind
// (history, schools, agent…) does. Facts after a similar-homes block are left
// Unknown rather than risk reading another home's.
const STICKY_INSIDE = { other_homes: new Set(['facts', 'description']) };

export function segmentListingText(text) {
  let kind = 'header';
  return pairLines(normalizedLines(text)).map(({ line }) => {
    const heading = headingKind(line);
    if (heading && STICKY_INSIDE[kind]?.has(heading)) return { line, kind, heading: true };
    if (heading) { kind = heading; return { line, kind, heading: true }; }
    if (ESTIMATE_LINE.test(line)) return { line, kind: 'estimate', heading: false };
    if (HISTORY_LINE.test(line)) return { line, kind: 'history', heading: false };
    return { line, kind, heading: false };
  });
}

/** The lines that describe this home (history, other homes, calculators,
 * portal estimates and agent details set aside), joined back into text. When
 * the text has no headings at all this is the normalised text itself. */
export function listingReadingText(text) {
  return segmentListingText(text).filter((item) => !item.heading && !SET_ASIDE.has(item.kind)).map((item) => item.line).join('\n');
}

/** The reading text for prose readers. In a "Label: Value" line whose label
 * FLH knows, only the value is prose: the label word ("Fireplace: Hardwood
 * floors") is never a mention of the feature. The labelled-facts reader alone
 * decides what a labelled value means. */
// Labels whose values the labelled readers interpret in full (negation,
// sharing, alternatives, hedges): their values are not read again as prose,
// where "Not fully fenced" or "Shared, in building basement" would read as a
// fenced yard or a basement.
const LABEL_ONLY = new Set(['fireplace', 'pool', 'basement', 'cooling', 'heating', 'laundry', 'garage', 'garageSpaces', 'parking', 'fencing', 'patio', 'primaryBedroom', 'hoa', 'beds', 'baths', 'fullBaths', 'halfBaths', 'sqft', 'yearBuilt', 'lotSize', 'stories', 'daysOnMarket', 'status', 'address']);
export function proseReadingText(text) {
  return listingReadingText(text).split('\n').map((line) => {
    const m = line.match(LABELLED_LINE);
    const concept = m && LABEL_INDEX.get(labelKey(m[1]));
    if (!concept) return line;
    return LABEL_ONLY.has(concept) ? '' : m[2].trim();
  }).filter(Boolean).join('\n');
}

/** The labelled concept a "Label: Value" line states, or null. */
export function labelledConceptOf(line) {
  const m = String(line || '').match(LABELLED_LINE);
  return m ? LABEL_INDEX.get(labelKey(m[1])) || null : null;
}

/** Links in the lines that describe this home: never one from another home's
 * card, a history table or an agent's or brokerage's block. */
export function listingLinks(text) {
  return segmentListingText(text).filter((item) => !SET_ASIDE.has(item.kind))
    .flatMap((item) => item.line.match(/https?:\/\/\S+/g) || []).map((url) => url.replace(/[),.]+$/, ''));
}

/** Which kinds of material were set aside, with line counts only (no content). */
export function setAsideSummary(text) {
  const counts = {};
  for (const item of segmentListingText(text)) {
    if (!item.heading && SET_ASIDE.has(item.kind)) counts[item.kind] = (counts[item.kind] || 0) + 1;
  }
  return counts;
}

/* ---------------------------------- Address ---------------------------------- */

const EXTRA_SUFFIXES = ['hts', 'heights', 'pt', 'point', 'xing', 'crossing', 'cv', 'cove', 'aly', 'alley', 'pike', 'tpke', 'turnpike', 'ext', 'est', 'estates', 'mnr', 'manor', 'grv', 'grove', 'holw', 'hollow', 'vw', 'view', 'rdg', 'ridge', 'trce', 'trace', 'bnd', 'bend', 'cres', 'crescent', 'expy', 'fwy', 'plz', 'plaza', 'ave.', 'st.', 'rd.', 'dr.', 'ln.', 'ct.', 'blvd.'];
const SUFFIXES = new Set([...STREET_SUFFIXES, ...EXTRA_SUFFIXES].map((s) => s.replace(/\.$/, '')));
const STATE = '(?:A[KLRZ]|C[AOT]|D[CE]|FL|GA|HI|I[ADLN]|K[SY]|LA|M[ADEINOST]|N[CDEHJMVY]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[AT]|W[AIVY]|PR)';
const CITY_STATE_ZIP = new RegExp(`(?:^|,\\s*|\\s)([A-Za-z][A-Za-z .'-]{1,40}),?\\s+${STATE}\\s*(\\d{5})(?:-\\d{4})?\\s*$`);
const STATE_ZIP_TAIL = new RegExp(`\\b${STATE}\\s+\\d{5}(?:-\\d{4})?\\s*$`);
// Words that make a numbered line a stats line, a price, a count or a date,
// never an address ("4 bd 2.5 ba 2,140 sqft", "2 car garage", "45 days on market").
const STATS = /\$|%|\b(?:bds?|beds?|bedrooms?|bas?|baths?|bathrooms?|sq\.?\s?ft|sqft|square (?:feet|foot)|acres?|ac|car|cars|days?|hours?|minutes?|mins?|stories|photos?|saves?|units? (?:available|left)|year|years|yrs?|built|garage|spaces?|stalls?|reviews?)\b/i;
const PHONE = /\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/;
const ADDRESS_LABEL = /^(?:property |street )?address\s*:\s*/i;
const ADDRESS_START = /^(\d{1,6}[A-Za-z]?(?:-\d{1,5})?)\s+([A-Za-z0-9].*)$/;

function hasSuffix(rest) {
  // A suffix word, followed by the end, a comma, a unit marker or a direction.
  // The first word is the street's name ("Court Street"), so it never counts.
  const words = rest.split(/[\s,]+/).filter(Boolean);
  return words.slice(1).some((word) => SUFFIXES.has(word.toLowerCase().replace(/\.$/, '')));
}

/**
 * Whether two addresses stated in or with a listing can be the same property:
 * the same house number and street, and every other part that both state
 * (street suffix, direction, unit, city, state, ZIP) agreeing once normalised
 * (Street = St, North = N). A part only one of them states is tolerated, so
 * "12 Main St" and "12 Main Street, Springfield, IL 62701" are one property,
 * while two units, directions, suffixes, cities or ZIPs never are. This is
 * #211's tolerant comparison (rentCastAddressMatch); its strict key
 * (propertyAddressKey) stays the rule for recognising a saved home.
 */
export function sameListedAddress(a, b) {
  return rentCastAddressMatch(String(a || ''), String(b || '')) === 'match';
}

// What an address states beyond its street: a unit, a city, a state, a ZIP.
const UNIT_PART = /(?:\b(?:unit|apt|apartment|suite|ste|bldg|building|lot|space|spc)\b\.?\s*[A-Za-z0-9-]+|#\s*[A-Za-z0-9-]+)/i;
const STATE_PART = new RegExp(`\\b(${STATE})\\b`);
// An address taken apart: its street (without a unit), unit, city, state and ZIP.
function addressComponents(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  const unit = (text.match(UNIT_PART)?.[0] || '').trim();
  const comma = text.indexOf(',');
  const street = (comma < 0 ? text : text.slice(0, comma)).replace(UNIT_PART, '').replace(/\s+/g, ' ').trim();
  let tail = comma < 0 ? '' : text.slice(comma + 1).replace(UNIT_PART, ' ');
  const zip = tail.match(/\b\d{5}(?:-\d{4})?\b/)?.[0] || '';
  tail = tail.replace(zip, ' ');
  // The state is the last state code in the tail, so a city never loses a word to it.
  const states = [...tail.matchAll(new RegExp(STATE_PART.source, 'g'))];
  const state = states.length ? states[states.length - 1][1] : '';
  if (state) tail = tail.slice(0, states[states.length - 1].index) + tail.slice(states[states.length - 1].index + state.length);
  const city = tail.replace(/[,\s]+/g, ' ').trim();
  return { street, unit, city: /[A-Za-z]{2,}/.test(city) ? city : '', state, zip };
}
const PARTS = ['unit', 'city', 'state', 'zip'];

/**
 * One property stated two ways (the text's address and its listing link's,
 * say): one wording that keeps every identity component either states. When
 * one already states all the other does, it is returned as written;
 * otherwise the street, unit, city, state and ZIP are each taken from
 * whichever states them ("12 Main St Unit 4, Springfield, IL" and "12 Main
 * St, IL 62701" are "12 Main St Unit 4, Springfield, IL 62701"). Returns null
 * when the two are not the same property, and '' when neither is given.
 */
export function fullerListedAddress(a, b) {
  const [x, y] = [String(a || '').trim(), String(b || '').trim()];
  if (!x || !y) return x || y;
  if (!sameListedAddress(x, y)) return null;
  const [cx, cy] = [addressComponents(x), addressComponents(y)];
  const covers = (p, q) => PARTS.every((key) => p[key] || !q[key]);
  if (covers(cx, cy)) return x;
  if (covers(cy, cx)) return y;
  // The street with more words (a direction only one states), else the first's.
  const words = (street) => street.split(' ').length;
  const street = words(cy.street) > words(cx.street) ? cy.street : cx.street;
  const pick = (key) => cx[key] || cy[key];
  const region = [pick('state'), pick('zip')].filter(Boolean).join(' ');
  const place = [pick('city'), region].filter(Boolean).join(', ');
  const joined = `${street}${pick('unit') ? ` ${pick('unit')}` : ''}${place ? `, ${place}` : ''}`;
  // The joined wording must still be the same property as both; it is by
  // construction, and is checked so a wording the matcher reads differently
  // is never returned as if it were.
  return sameListedAddress(joined, x) && sameListedAddress(joined, y) ? joined : null;
}

function streetPart(value) {
  return String(value).split(',')[0].trim();
}

function scoreAddress(line) {
  const text = line.replace(ADDRESS_LABEL, '').replace(/\s+/g, ' ').trim();
  const m = text.match(ADDRESS_START);
  if (!m || text.length > 100) return null;
  if (PHONE.test(text)) return null;
  const street = streetPart(text);
  // The stats guard reads the street part only, so a city name never trips it.
  if (STATS.test(street)) return null;
  const suffix = hasSuffix(` ${street.slice(m[1].length).trim()}`);
  const tail = CITY_STATE_ZIP.test(text) || STATE_ZIP_TAIL.test(text);
  if (!suffix && !tail) return null;
  // A street name needs letters.
  if (!/[A-Za-z]{2,}/.test(street.slice(m[1].length))) return null;
  return { value: text.replace(/[.,;]+$/, ''), score: (suffix ? 3 : 0) + (tail ? 3 : 0) };
}

/**
 * The street address the text states, if one stands out. Only lines outside
 * history / other homes / agent blocks count. A street line followed by a
 * "City, ST 12345" line is read as one address.
 * @param {string} text
 * @param {{ urlAddress?: string|null }} [options] the address in the listing link's path, when known
 * @returns {{ status: 'found'|'conflict'|'none', value: string|null, candidates: { value: string, score: number }[] }}
 */
export function findListingAddress(text, { urlAddress = null } = {}) {
  const lines = segmentListingText(text).filter((item) => !item.heading && !SET_ASIDE.has(item.kind) && item.kind !== 'location_context').map((item) => item.line);
  const found = [];
  lines.forEach((line, index) => {
    const scored = scoreAddress(line);
    if (!scored) return;
    let { value, score } = scored;
    const next = lines[index + 1];
    if (!CITY_STATE_ZIP.test(value) && next && CITY_STATE_ZIP.test(next) && !ADDRESS_START.test(next) && next.length < 60) {
      value = `${value}, ${next.replace(/^,\s*/, '')}`;
      score += 3;
    }
    found.push({ value, score });
  });
  // One entry per property: wordings that can be the same property (every
  // part both state agrees) are one, and the fullest wording stands for it.
  const groups = [];
  for (const item of found) {
    const group = groups.find((members) => members.every((member) => sameListedAddress(member.value, item.value)));
    if (group) group.push(item); else groups.push([item]);
  }
  const candidates = groups.map((members) => members.reduce((best, item) => (item.score > best.score
    || (item.score === best.score && item.value.length > best.value.length) ? item : best))).sort((a, b) => b.score - a.score);
  if (!candidates.length) return { status: 'none', value: null, candidates };
  // A readable listing link names a property too: the text must agree with it.
  if (urlAddress && !candidates.some((item) => sameListedAddress(item.value, urlAddress))) {
    return { status: 'conflict', value: null, candidates: [...candidates, { value: urlAddress, score: 0, source: 'link' }] };
  }
  if (candidates.length > 1) return { status: 'conflict', value: null, candidates };
  return { status: 'found', value: candidates[0].value, candidates };
}

/* -------------------------------- Facts list --------------------------------- */
// "Label: Value" lines, read by label meaning, not by any site's markup. Labels
// follow the RESO Data Dictionary names where one exists (Bedrooms, Bathrooms
// Full / Half, Basement, Cooling, Laundry Features, Garage Spaces, Fencing…).

const LABELS = Object.freeze({
  beds: ['bedrooms', 'beds', 'bedrooms total', 'total bedrooms', 'bedroom count', 'bedrooms total integer'],
  baths: ['bathrooms', 'baths', 'total bathrooms', 'bathrooms total', 'total baths', 'bathrooms total integer'],
  fullBaths: ['full bathrooms', 'full baths', 'bathrooms full'],
  halfBaths: ['half bathrooms', 'half baths', '1/2 bathrooms', '1/2 baths', 'partial bathrooms', 'bathrooms half', 'powder rooms'],
  sqft: ['living area', 'finished area', 'total interior livable area', 'interior livable area', 'square feet', 'sqft', 'sq ft', 'above grade finished area', 'finished square feet', 'living area sqft', 'total finished sqft'],
  yearBuilt: ['year built', 'built in', 'built'],
  lotSize: ['lot size', 'lot', 'lot area', 'lot size acres', 'lot size square feet', 'lot sqft', 'lot size area'],
  propertyType: ['home type', 'property type', 'property subtype', 'type', 'structure type', 'property sub type'],
  stories: ['stories', 'levels', 'number of stories', 'stories total', 'floors', 'story'],
  basement: ['basement', 'basement features', 'basement type', 'has basement', 'basement description', 'lower level'],
  cooling: ['cooling', 'cooling features', 'air conditioning', 'ac', 'a/c', 'has cooling', 'cooling type'],
  heating: ['heating', 'heating features', 'heat type', 'heating type', 'heating fuel'],
  laundry: ['laundry', 'laundry features', 'laundry location', 'washer/dryer', 'washer dryer', 'laundry room', 'in unit laundry', 'in-unit laundry'],
  garage: ['garage', 'garage type', 'has garage', 'has attached garage', 'attached garage', 'garage description'],
  garageSpaces: ['garage spaces', 'garage capacity', 'garage stalls', 'garage parking spaces', 'number of garage spaces', 'attached garage spaces'],
  parking: ['parking', 'parking features', 'parking type', 'parking description'],
  fireplace: ['fireplace', 'fireplaces', 'fireplace features', 'has fireplace', 'number of fireplaces', 'total fireplaces', 'fireplaces total', 'fireplace description'],
  pool: ['pool', 'pool features', 'has pool', 'private pool', 'has private pool', 'pool type', 'pool description'],
  fencing: ['fencing', 'fence', 'fence type', 'fencing features', 'fenced yard', 'fenced'],
  patio: ['patio and porch', 'patio and porch details', 'patio and porch features', 'patio', 'deck', 'patio features', 'porch and patio', 'outdoor living'],
  hoa: ['has hoa', 'hoa', 'association', 'has association', 'hoa yn', 'association yn'],
  appliances: ['appliances', 'appliances included', 'included appliances', 'kitchen appliances'],
  interior: ['interior features', 'features', 'interior', 'other interior features', 'room features', 'kitchen features', 'kitchen', 'rooms', 'special features', 'bathroom features', 'primary bathroom features', 'closet features'],
  flooring: ['flooring', 'flooring type', 'floors', 'floor covering', 'floor coverings'],
  accessibility: ['accessibility', 'accessibility features', 'building features', 'building amenities'],
  view: ['view', 'view description', 'has view'],
  style: ['architectural style', 'style', 'architecture'],
  status: ['status', 'listing status', 'sale status', 'mls status'],
  daysOnMarket: ['days on market', 'days on zillow', 'days on redfin', 'days on realtor.com', 'time on market', 'days on site', 'dom', 'cumulative days on market'],
  primaryBedroom: ['primary bedroom level', 'master bedroom level', 'primary bedroom location', 'master bedroom location', 'primary suite level', 'main level primary'],
  address: ['address', 'property address', 'street address'],
});
const LABEL_INDEX = new Map(Object.entries(LABELS).flatMap(([concept, labels]) => labels.map((label) => [label, concept])));

function labelKey(raw) {
  return String(raw).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9/.\- ]+/g, ' ').replace(/[.]+$/, '').replace(/\s+/g, ' ').trim();
}

const LABELLED_LINE = /^([A-Za-z1/][A-Za-z0-9 &/'().#-]{0,44}?)\s*:\s*(.+)$/;
const NEGATIVE_VALUE = /^(?:none|no|n\/a|na|0|not included|not applicable|false|none\/?\s*no)$/i;
const YES_VALUE = /^(?:yes|y|true)$/i;
// Wording that makes a stated value uncertain, optional, planned, past or not
// working. Any of it in the value leaves the label Unknown.
const UNCERTAIN_VALUE = /\b(?:possible|possibly|potential(?:ly)?|could|may|might|option(?:al)?|planned|proposed|future|room for|space for|ready for|tbd|to be determined|unknown|see (?:remarks|description|agent)|call|verify|buyer to verify|unverified|approx(?:imately)?|est(?:imated)?|reportedly|per (?:seller|owner)|as[ -]is|decorative|non[ -]?functional|inoperable|not working|non[ -]?working|former(?:ly)?|previously|removed|filled[ -]in|stubbed|rough(?:ed)?[ -]in|plumbed for|hook[ -]?ups? only|converted|conversion|virtual(?:ly)? staged)\b|\?/i;
const SHARED_VALUE = /\b(?:community|association|shared|common|clubhouse|hoa|complex|building|neighborhood|subdivision|resident)\b/i;
// "Not fully fenced", "not completely finished": partly, which says neither Yes nor No.
const PARTIAL_VALUE = /\b(?:not|isn'?t)\s+(?:fully|completely|entirely|all)\b|\bnot (?:functional|operational|in use)\b/i;
// A value that is itself a negation ("Not central", "No central air", "Without basement").
const NEGATED_PART = /^(?:no|not|non|none|without|never)\b/i;
// Two values offered as alternatives: "3 or 4", "3–4", "3 to 4", "Main or upper".
const NUMBER_ALTERNATIVES = /\d(?:[\d,.]*)\s*(?:or|to|–|—|-|\/|&|and)\s*\d/i;
const WORD_ALTERNATIVES = /\b(?:or|and\/or|either)\b/i;

function splitValues(value) {
  return value.split(/\s*(?:,|;|\s\/\s|\s\|\s)\s*/).map((part) => part.trim()).filter(Boolean);
}

function firstNumber(value) {
  const m = String(value).replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}

const WORD_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, single: 1, double: 2, triple: 3 };
function countOf(value) {
  const n = firstNumber(value);
  if (n !== null) return n;
  const word = String(value).toLowerCase().match(/\b(one|two|three|four|five|single|double|triple)\b/);
  return word ? WORD_NUMBERS[word[1]] : null;
}

/**
 * Every "Label: Value" line whose label FLH knows, outside set-aside blocks.
 * @returns {{ concept: string, label: string, value: string, values: string[],
 *   negative: boolean, uncertain: boolean, shared: boolean, line: string }[]}
 */
export function readLabeledFacts(text) {
  const out = [];
  for (const item of segmentListingText(text)) {
    if (item.heading || SET_ASIDE.has(item.kind)) continue;
    const m = item.line.match(LABELLED_LINE);
    if (!m) continue;
    const label = labelKey(m[1]);
    const concept = LABEL_INDEX.get(label);
    if (!concept) continue;
    const value = m[2].trim();
    if (!value) continue;
    const values = splitValues(value);
    const partial = PARTIAL_VALUE.test(value);
    out.push({
      concept, label: m[1].trim(), value, values,
      // The parts that state something, and the parts that deny it ("Window units, no central").
      positive: values.filter((part) => !NEGATED_PART.test(part)),
      negated: values.filter((part) => NEGATED_PART.test(part)),
      negative: !partial && (NEGATIVE_VALUE.test(value.replace(/[.\s]+$/, '')) || values.every((part) => NEGATED_PART.test(part))),
      uncertain: partial || UNCERTAIN_VALUE.test(value),
      alternatives: NUMBER_ALTERNATIVES.test(value) || WORD_ALTERNATIVES.test(value),
      shared: SHARED_VALUE.test(value),
      line: item.line.length > 200 ? `${item.line.slice(0, 197)}…` : item.line,
    });
  }
  return out;
}

/* --------------------- Facts list → listing fields (explicit) -------------------- */

const PROPERTY_TYPES = [
  [/^(?:single[ -]?family(?: residence| home| detached)?|house|detached|single family residential|sfr|residential)$/i, 'house'],
  [/^(?:condo(?:minium)?|condo\/co-?op|co-?op)$/i, 'condo'],
  [/^(?:town ?house|town ?home|townhouse\/row ?house|row ?house|attached single family)$/i, 'townhome'],
  [/^(?:multi[ -]?family|duplex|triplex|fourplex|quadplex|2-4 units|multi-family \(2-4 units\))$/i, 'multifamily'],
  [/^(?:apartment|apt)$/i, 'apartment'],
];

function propertyTypeOf(value) {
  const bare = value.replace(/[.\s]+$/, '').trim();
  const found = PROPERTY_TYPES.find(([pattern]) => pattern.test(bare));
  return found ? found[1] : null;
}

// What a count label's value may look like: the number alone, or with its own
// unit. "2-car garage" under "Bedrooms" (an OCR'd table read out of order) is
// another fact, never a bedroom count.
const COUNT_VALUE = {
  beds: /^(\d{1,2})\s*(?:bed(?:room)?s?|bds?|br)?$/i,
  baths: /^(\d{1,2}(?:\.\d{1,2})?)\s*(?:total\s+)?(?:bath(?:room)?s?|bas?)?$/i,
  fullBaths: /^(\d{1,2})\s*(?:full\s+)?(?:bath(?:room)?s?|bas?)?$/i,
  halfBaths: /^(\d{1,2})\s*(?:half\s+|partial\s+)?(?:bath(?:room)?s?|bas?)?$/i,
};
const countValue = (concept, value) => {
  const m = String(value).replace(/[.\s]+$/, '').trim().match(COUNT_VALUE[concept]);
  return m ? Number(m[1]) : null;
};

/**
 * Listing fields stated on labelled lines: the same fields pasted text already
 * fills (beds, baths, sqft, year built, lot size, property type, days on market).
 * Hedged or uncertain values are left out. A value that offers alternatives
 * ("3 or 4", "3–4"), a label stated twice with two values, and bathroom
 * totals that disagree with full and half counts are conflicts: the field is
 * left out and named in `conflicts`, with the lines in `conflictEvidence`.
 * @returns {{ fields: Record<string, string>, evidence: Record<string, string>, conflicts: string[],
 *   conflictEvidence: Record<string, string[]>, bathsExact: boolean, bathParts: { full: number|null, half: number|null } }}
 */
export function labeledListingFields(text) {
  const facts = readLabeledFacts(text);
  const seen = new Map();
  const conflicts = new Map();
  const conflict = (field, ...lines) => conflicts.set(field, [...new Set([...(conflicts.get(field) || []), ...lines.filter(Boolean)])]);
  const put = (field, value, line) => {
    if (value === null || value === undefined || value === '') return;
    const v = String(value);
    if (seen.has(field) && Number(seen.get(field).value) !== Number(v) && seen.get(field).value !== v) { conflict(field, seen.get(field).line, line); return; }
    if (!seen.has(field)) seen.set(field, { value: v, line });
  };
  const fulls = new Map(); const halves = new Map();
  const NUMERIC = new Set(['beds', 'baths', 'fullBaths', 'halfBaths', 'sqft', 'yearBuilt', 'lotSize', 'daysOnMarket']);
  const FIELD = { baths: 'baths', fullBaths: 'baths', halfBaths: 'baths' };
  for (const fact of facts) {
    if (fact.uncertain) continue;
    // "3 or 4", "1,800–2,000 sqft": two values offered, neither is the fact.
    if (NUMERIC.has(fact.concept) && NUMBER_ALTERNATIVES.test(fact.value)) { conflict(FIELD[fact.concept] || fact.concept, fact.line); continue; }
    if (fact.negative) {
      if (fact.concept === 'halfBaths') halves.set(0, fact.line);
      continue;
    }
    const n = firstNumber(fact.value);
    switch (fact.concept) {
      case 'beds': { const c = countValue('beds', fact.value); if (c !== null && c > 0 && c < 50) put('beds', c, fact.line); break; }
      case 'baths': { const c = countValue('baths', fact.value); if (c !== null && c > 0 && c < 50) put('bathsTotal', c, fact.line); break; }
      case 'fullBaths': { const c = countValue('fullBaths', fact.value); if (c !== null && c < 50) fulls.set(c, fact.line); break; }
      case 'halfBaths': { const c = countValue('halfBaths', fact.value); if (c !== null && c < 50) halves.set(c, fact.line); break; }
      case 'sqft': if (n !== null && n >= 100 && n < 100000 && /\b(?:sq\.?\s?ft|sqft|square|sf)\b|^\s*[\d,]+\s*$/i.test(fact.value)) put('sqft', Math.round(n), fact.line); break;
      case 'yearBuilt': if (n !== null && n >= 1700 && n <= 2100 && Number.isInteger(n)) put('yearBuilt', n, fact.line); break;
      case 'lotSize': {
        const m = fact.value.match(/([\d.,]+)\s*(acres?|ac|sq\.?\s?ft|sqft|square feet)\b/i);
        if (m) put('lotSize', `${m[1]} ${/^ac/i.test(m[2]) ? (m[2].toLowerCase() === 'ac' ? 'acres' : m[2].toLowerCase()) : 'sqft'}`, fact.line);
        break;
      }
      case 'propertyType': { const type = propertyTypeOf(fact.value); if (type) put('propertyType', type, fact.line); break; }
      case 'daysOnMarket': if (n !== null && Number.isInteger(n) && n >= 0 && n < 5000) put('daysOnMarket', n, fact.line); break;
      default: break;
    }
  }
  // Full or half counts stated twice, differently: the bathroom count is unknowable.
  if (fulls.size > 1) conflict('baths', ...fulls.values());
  if (halves.size > 1) conflict('baths', ...halves.values());
  const full = fulls.size === 1 ? [...fulls.keys()][0] : null;
  const half = halves.size === 1 ? [...halves.keys()][0] : null;
  const fullLine = full !== null ? fulls.get(full) : ''; const halfLine = half !== null ? halves.get(half) : '';
  // Full and half bathrooms stated separately give the exact count (2 full + 1
  // half = 2.5), which is FLH's convention. A total that portals count as "3"
  // for the same home (full + half) agrees with it; any other total conflicts.
  const exactKnown = !conflicts.has('baths') && full !== null && full > 0;
  if (exactKnown) put('baths', full + (half || 0) * 0.5, half !== null ? `${fullLine} · ${halfLine}` : fullLine);
  const total = seen.get('bathsTotal');
  if (conflicts.has('bathsTotal')) { conflict('baths', ...conflicts.get('bathsTotal')); conflicts.delete('bathsTotal'); }
  if (total) {
    const baths = seen.get('baths');
    if (!baths) seen.set('baths', total);
    else if (Number(total.value) !== Number(baths.value) && Number(total.value) !== full + (half || 0)) conflict('baths', total.line, baths.line);
    seen.delete('bathsTotal');
  }
  const fields = {}; const evidence = {};
  for (const [field, { value, line }] of seen) {
    if (conflicts.has(field)) continue;
    fields[field] = value; evidence[field] = line;
  }
  // bathsExact: the count came from full and half bathrooms stated separately.
  return {
    fields, evidence, conflicts: [...conflicts.keys()], conflictEvidence: Object.fromEntries(conflicts),
    bathsExact: exactKnown && fields.baths !== undefined, bathParts: { full, half },
  };
}

/* ---------------- Facts list → feature evidence (listingTextAnswers) ---------------- */
// The same shape classifyListingText returns: a concept, the stated answer and
// the line that says it. Callers merge it with prose readings; a Yes and a No
// for one concept is a conflict.

const has = (values, pattern) => values.some((value) => pattern.test(value));

// Main and upper (or a main-level and a lower-level spot) offered as
// alternatives: "Main or upper" says neither.
const MAIN_LEVEL = /\b(?:main|first|1st|entry|ground)\b/i;
const UPPER_LEVEL = /\b(?:upper|second|2nd|upstairs)\b/i;
function levelOf(value) {
  const main = MAIN_LEVEL.test(value); const upper = UPPER_LEVEL.test(value);
  if (main === upper || WORD_ALTERNATIVES.test(value)) return null;
  return main ? 'main' : 'upper';
}
// A fireplace count: the number alone or with its own noun ("2", "2 fireplaces").
const FIREPLACE_COUNT = /^(\d{1,2}|one|two|three|four|five)(?:\s+(?:fireplaces?|wood[ -]burning|gas))?$/i;
// "Central" about air, not "central heat" or "central vacuum".
const CENTRAL_AIR = /\bcentral(?!\s+(?:heat(?:ing)?|vac(?:uum)?|boiler|furnace))\b/i;

function featureReadings(fact) {
  const out = [];
  const yes = (concept) => out.push({ concept, answer: 'yes' });
  const no = (concept) => out.push({ concept, answer: 'no' });
  const { value } = fact;
  // Only the parts that state something count as a Yes ("Window units, no central").
  const values = fact.positive;
  // A denied part ("no central") is a No only when nothing else says Yes.
  const denies = (pattern) => fact.negated.some((part) => pattern.test(part));
  if (fact.uncertain) return out;
  switch (fact.concept) {
    case 'fireplace': {
      if (fact.shared) break; // "In clubhouse": not this home's.
      if (fact.negative) { no('fireplace'); break; }
      if (/\boutdoor\b/i.test(value) && !/\b(?:living|family|great|den|bedroom|gas|wood|insert|electric|indoor)\b/i.test(value)) break;
      const count = FIREPLACE_COUNT.test(value.replace(/[.\s]+$/, '').trim()) ? countOf(value) : null;
      if (YES_VALUE.test(value) || (count || 0) >= 1 || has(values, /\b(?:gas|wood|electric|insert|living room|family room|great room|den|masonry|stone|brick)\b/i)) yes('fireplace');
      break;
    }
    case 'pool': {
      if (fact.shared) break;
      if (fact.negative) { no('pool'); break; }
      if (/^(?:has )?private pool$/i.test(fact.label) && YES_VALUE.test(value)) { yes('pool'); break; }
      if (has(values, /\b(?:private|in[ -]?ground|above[ -]?ground|heated|salt[ -]?water|plunge|gunite|fiberglass|vinyl|screen(?:ed)? enclosure|lanai)\b/i)) yes('pool');
      break;
    }
    case 'basement': {
      if (fact.shared) break; // storage in a building's basement
      if (fact.negative) { no('basement'); break; }
      if (has(values, /^crawl ?space$|^slab$/i) && values.length === 1) break;
      const finished = has(values, /(?<!(?:un|partially |partly ))finished\b/i) && !has(values, /\b(?:un|partially |partly )finished\b/i);
      const unfinished = has(values, /\bunfinished\b/i);
      if (finished) yes('finishedBasement');
      if (unfinished && !finished) no('finishedBasement');
      if (has(values, /\bwalk[ -]?out\b/i)) yes('walkoutBasement');
      if (YES_VALUE.test(value) || finished || unfinished || has(values, /\b(?:full|partial(?:ly)?|walk[ -]?out|daylight|partly)\b/i)) yes('basement');
      break;
    }
    case 'cooling': {
      if (fact.shared) break;
      if (fact.negative) { no('centralAir'); break; }
      if (has(values, CENTRAL_AIR)) yes('centralAir');
      else if (denies(CENTRAL_AIR) || (values.length && values.every((v) => /\bwindow\b/i.test(v)))) no('centralAir');
      break;
    }
    case 'laundry': {
      if (fact.shared) break; // a shared or building laundry is not this home's location
      const main = has(values, /\b(?:main|first|1st|entry|ground)[ -]?(?:floor|level)\b/i);
      const upper = has(values, /\b(?:second|2nd|upper)[ -]?(?:floor|level)\b|\bupstairs\b/i);
      const lower = has(values, /\b(?:basement|lower[ -]level)\b/i);
      if (WORD_ALTERNATIVES.test(value) && (main + upper + lower) > 1) break;
      if (main && !upper && !lower) yes('firstFloorLaundry');
      if (!main && (upper || lower)) no('firstFloorLaundry');
      if (upper && !main && !lower && has(values, /\b(?:second|2nd)[ -]?(?:floor|level)\b/i)) yes('secondFloorLaundry');
      break;
    }
    case 'garage': case 'parking': {
      if (fact.concept === 'garage' && fact.negative) { no('attachedGarage'); break; }
      if (fact.shared) break; // a community or shared garage
      if (WORD_ALTERNATIVES.test(value) && has(values, /\battached\b/i) && has(values, /\bdetached\b/i)) break;
      if (has(values, /\battached\b/i) && !has(values, /\bdetached\b/i)) yes('attachedGarage');
      if (fact.concept === 'garage' && /attached garage/i.test(fact.label) && YES_VALUE.test(value)) yes('attachedGarage');
      if (has(values, /\bdriveway\b/i)) yes('driveway');
      if (fact.concept === 'parking' && values.length === 1 && /^(?:on[ -]?)?street(?: parking)?(?: only)?$/i.test(values[0])) no('driveway');
      break;
    }
    case 'fencing': {
      if (fact.negative) { no('fencedYard'); no('privacyFence'); break; }
      if (fact.shared || has(values, /\b(?:invisible|electric|underground|wireless|partial(?:ly)?|front)\b/i)) break;
      if (has(values, /\bprivacy\b/i)) yes('privacyFence');
      if (YES_VALUE.test(value) || has(values, /\b(?:full|fully|back ?yard|rear|yard|privacy|wood|vinyl|chain[ -]?link|wrought iron|aluminum|metal|fenced)\b/i)) yes('fencedYard');
      else if (denies(/\bfenc/i)) no('fencedYard');
      break;
    }
    case 'patio': {
      if (fact.negative) { no('patioDeck'); break; }
      if (fact.shared) break;
      if (has(values, /\b(?:deck|patio|terrace)s?\b/i)) yes('patioDeck');
      break;
    }
    case 'appliances': case 'interior': case 'accessibility': case 'flooring': {
      if (fact.negative) break; // "Appliances: None" says nothing about any one of them.
      if (has(values, /\bdishwasher\b/i)) yes('dishwasher');
      if (has(values, /\bwalk[ -]?in closets?\b/i)) yes('walkInCloset');
      if (has(values, /\bwalk[ -]?in pantry\b/i)) { yes('walkInPantry'); yes('pantry'); } else if (has(values, /^(?:kitchen |butler'?s? )?pantry$/i)) yes('pantry');
      if (has(values, /\bmud ?room\b/i)) yes('mudroom');
      if (has(values, /\belevators?\b/i) && !fact.shared) yes('elevator');
      if (has(values, /^(?:home )?office$|^study$|^den\/office$/i)) yes('homeOffice');
      break;
    }
    case 'primaryBedroom': {
      const level = levelOf(value);
      if (level === 'main') yes('firstFloorPrimary');
      else if (level === 'upper') no('firstFloorPrimary');
      break;
    }
    default: break;
  }
  return out;
}

/**
 * Feature evidence from labelled lines, in classifyListingText's shape.
 * @returns {{ concept: string, answer: 'yes'|'no'|'conflict', evidence: string[] }[]}
 */
export function labeledFeatureEvidence(text) {
  const byConcept = new Map();
  for (const fact of readLabeledFacts(text)) {
    for (const reading of featureReadings(fact)) {
      const entry = byConcept.get(reading.concept) || { yes: [], no: [] };
      entry[reading.answer].push(fact.line);
      byConcept.set(reading.concept, entry);
    }
  }
  return [...byConcept.entries()].map(([concept, { yes, no }]) => {
    const answer = yes.length && no.length ? 'conflict' : yes.length ? 'yes' : 'no';
    return { concept, answer, evidence: [...new Set(answer === 'no' ? no : answer === 'yes' ? yes : [...yes, ...no])] };
  });
}

/** Merge two classifyListingText-shaped lists. A Yes from one and a No from the
 * other is a conflict; evidence from both is kept. */
export function mergeFeatureEvidence(a = [], b = []) {
  const out = new Map(a.map((item) => [item.concept, { ...item, evidence: [...item.evidence] }]));
  for (const item of b) {
    const existing = out.get(item.concept);
    if (!existing) { out.set(item.concept, { ...item, evidence: [...item.evidence] }); continue; }
    const answer = existing.answer === item.answer ? existing.answer : 'conflict';
    out.set(item.concept, { concept: item.concept, answer, evidence: [...new Set([...existing.evidence, ...item.evidence])] });
  }
  return [...out.values()];
}

/* ------------------- Facts list → Home Facts candidates ------------------- */
// The same { field, value, evidence } shape listingTextHomeFacts.js reads.

/** @returns {{ field: string, value: string, evidence: string }[]} */
export function labeledHomeFactCandidates(text) {
  const out = [];
  const add = (field, value, evidence) => out.push({ field, value, evidence });
  for (const fact of readLabeledFacts(text)) {
    if (fact.uncertain) continue;
    const { line } = fact;
    const values = fact.positive;
    switch (fact.concept) {
      case 'basement': {
        if (fact.shared) break;
        if (fact.negative) { add('basementCondition', 'none', line); break; }
        if (has(values, /\b(?:partially|partly) finished\b|^partial(?:ly finished)?$/i)) add('basementCondition', 'partially_finished', line);
        else if (has(values, /\bunfinished\b/i)) add('basementCondition', 'unfinished', line);
        else if (has(values, /\bfinished\b/i)) add('basementCondition', 'finished', line);
        if (has(values, /\bwalk[ -]?out\b/i)) add('basementStyle', 'walkout', line);
        break;
      }
      case 'laundry': {
        if (fact.shared) break;
        const spots = new Set();
        if (has(values, /\b(?:main|first|1st|entry|ground)[ -]?(?:floor|level)\b/i)) spots.add('first_floor');
        if (has(values, /\b(?:second|2nd)[ -]?(?:floor|level)\b/i)) spots.add('second_floor');
        if (has(values, /\b(?:basement|lower[ -]level)\b/i)) spots.add('basement');
        if (spots.size === 1) add('laundryLocation', [...spots][0], line);
        break;
      }
      case 'garage': case 'parking': {
        if (fact.concept === 'garage' && fact.negative) { add('garageSpaces', '0', line); break; }
        if (fact.concept === 'garage' && /^has garage$/i.test(fact.label) && fact.negative) break;
        if (fact.shared) break;
        const attached = has(values, /\battached\b/i); const detached = has(values, /\bdetached\b/i);
        if (attached && !detached) add('garageType', 'attached', line);
        if (detached && !attached) add('garageType', 'detached', line);
        if (fact.concept === 'garage') {
          const count = countOf(fact.value);
          if (!fact.alternatives && count && count > 0 && count <= 10 && /\b(?:car|cars|spaces?|stalls?)\b|^\s*\d+\s*$/i.test(fact.value)) add('garageSpaces', String(count), line);
        }
        break;
      }
      case 'garageSpaces': {
        if (fact.negative) { add('garageSpaces', '0', line); break; }
        // The count alone or with a parking word: "2", "2 car", "Two spaces"; never "2 bedrooms" or "2 or 3".
        if (fact.alternatives || !/^(?:\d{1,2}|one|two|three|four|five|single|double|triple)(?:[ -](?:car|cars))?(?:\s+(?:car|cars|spaces?|stalls?|garage))?$/i.test(fact.value.replace(/[.\s]+$/, '').trim())) break;
        const count = countOf(fact.value);
        if (count !== null && count > 0 && count <= 10 && Number.isInteger(count)) add('garageSpaces', String(count), line);
        break;
      }
      case 'primaryBedroom': {
        const level = levelOf(fact.value);
        if (level === 'main') add('primaryBedroomLocation', 'Main Floor', line);
        else if (level === 'upper') add('primaryBedroomLocation', 'Upstairs', line);
        break;
      }
      default: break;
    }
  }
  return out;
}

/* ---------------------------------- Status ---------------------------------- */

const STATUSES = [
  ['coming_soon', /\bcoming soon\b/i],
  ['contingent', /\b(?:contingent|active under contract|active contingent)\b/i],
  ['under_contract', /\bunder contract\b/i],
  ['pending', /\bpending\b/i],
  ['sold', /\b(?:sold|closed)\b/i],
  ['off_market', /\b(?:off[ -]market|withdrawn|expired|cancell?ed|no longer (?:available|for sale)|delisted|temporarily off market)\b/i],
  ['active', /\b(?:active|for sale|for rent|new listing|price (?:cut|reduced|drop))\b/i],
];
const STATUS_LINE = /^(?:(?:status|listing status|sale status|mls status)\s*:\s*)?(?:for sale|for rent|active|pending|contingent|under contract|coming soon|sold|off[ -]market|withdrawn|expired|new listing|active under contract|active contingent|price (?:cut|reduced))\b[^.]{0,40}$/i;

/**
 * The listing status the text states, with the moment it was captured. Status
 * words in history blocks ("Sold · 3/2/2019") are history, not status.
 * @returns {{ value: string, evidence: string, capturedAt: string|null } | { value: 'conflict', evidence: string[], capturedAt: string|null } | null}
 */
export function readListingStatus(text, { capturedAt = null } = {}) {
  const found = new Map();
  for (const item of segmentListingText(text)) {
    if (item.heading || SET_ASIDE.has(item.kind)) continue;
    if (!STATUS_LINE.test(item.line)) continue;
    const status = STATUSES.find(([, pattern]) => pattern.test(item.line));
    if (status && !found.has(status[0])) found.set(status[0], item.line);
  }
  if (!found.size) return null;
  // "Price cut" or "New listing" beside a concrete status adds nothing.
  if (found.size > 1 && found.has('active')) found.delete('active');
  if (found.size > 1) return { value: 'conflict', evidence: [...found.values()], capturedAt };
  const [[value, evidence]] = [...found.entries()];
  return { value, evidence, capturedAt };
}

/* ----------------------------- Subjective claims ----------------------------- */
// Opinions and marketing ("stunning", "move-in ready", "great schools"). Kept
// so a review can show "The listing says…". Never an answer, never Match.

const CLAIMS = /\b(?:stunning|gorgeous|beautiful(?:ly)?|charming|cozy|spacious|immaculate|pristine|turn[ -]?key|move[ -]in ready|must see|won't last|dream home|perfect for|ideal for|lovingly maintained|well[ -]maintained|meticulously|quiet (?:street|neighborhood|location)|great (?:location|neighborhood|schools?|light)|top[ -]rated schools|highly rated schools|award[ -]winning schools|walkable|sought[ -]after|desirable|light[ -]filled|sun[ -]drenched|bright and airy|open and airy|entertainer'?s dream|luxurious|breathtaking|serene|tranquil|private oasis|oasis)\b/i;

/** @returns {{ kind: 'subjective_claim', evidence: string }[]} */
export function subjectiveClaims(text) {
  const out = [];
  const reading = listingReadingText(text);
  for (const sentence of reading.split(/\n+|(?<=[.!?])\s+/)) {
    const s = sentence.trim();
    if (s && CLAIMS.test(s)) out.push({ kind: 'subjective_claim', evidence: s.length > 200 ? `${s.slice(0, 197)}…` : s });
  }
  return out.slice(0, 12);
}

/* ------------------------------ Portal estimates ------------------------------ */
// Portal-proprietary values are never extracted. Only their presence is noted.
const PORTAL_ESTIMATE = /\b(?:zestimate|rent zestimate|redfin estimate|realtor\.com estimate|estimated value|home value estimate)\b/i;

export function mentionsPortalEstimate(text) {
  return PORTAL_ESTIMATE.test(String(text || ''));
}
