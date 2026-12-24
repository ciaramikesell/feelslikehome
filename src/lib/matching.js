import { TIER_META, MULTISELECT_CATEGORIES, SINGLESELECT_CATEGORIES, getItemlistCategories, effectiveTier, isExperientialCriterion, isYesNoCriterion, isRetiredPurchaseBuiltIn, foldLegacyCheckAliases, TOUR_RESPONSE, tourResponseLabel, criterionDisplayLabel } from './constants.js';
import { normalizeSearchIntent } from './searchIntent.js';
import { EVIDENCE_STRENGTH, findingsFromFields } from './importDomain.js';
import { lotSizeAcres } from './lotSize.js';
import { extractAddressFromListingUrl } from './listingUrl.js';
import { findListingAddress, fullerListedAddress, labeledListingFields, labelledConceptOf, listingLinks, listingReadingText, normalizeListingText, sameListedAddress } from './listingExtraction.js';
import { garageCapacityAnswer, garageCapacityReading, garagePreferenceOf, garageSpacesCount, homeFactContext, resolveCriterionAnswer } from './homeFactCriteria.js';

export function parseNum(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(String(v).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function fmtMoney(v) {
  const n = parseNum(v);
  return n === null ? '—' : '$' + n.toLocaleString();
}

export function avgRating(ratings) {
  const vals = Object.values(ratings || {}).filter((v) => v > 0);
  if (!vals.length) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

export function trueCheckLabels(home) {
  return Object.entries(home.checks || {}).filter(([, v]) => v).map(([k]) => k.slice(k.indexOf(':') + 1));
}

export function homeStyleSummary(home) {
  return (home.homeLayout || []).join(', ');
}

// Splits a category's items into core rows, still-available suggestion chips, and user-added custom rows.
export function splitCategoryItems(def, priorities) {
  const catState = priorities[def.key] || { customItems: [], tiers: {}, order: [], hiddenCore: [] };
  const hidden = new Set(catState.hiddenCore || []);
  const core = def.coreItems.filter((i) => !hidden.has(i.label));
  const knownLabels = new Set([...def.coreItems, ...def.suggestedItems, ...(catState.customItems || [])].map((item) => item.label));
  // A removed suggestion remains renderable when a legacy participant selected
  // it. Its stored identity/tier is never rewritten or silently dropped.
  const legacySelected = Object.keys(catState.tiers || {})
    .filter((label) => !knownLabels.has(label) && catState.tiers[label] !== 'dontcare')
    .map((label) => ({ label, kind: ['Commute', 'Proximity to Family / Friends', 'Lease Terms', 'Maintenance Responsibility'].includes(label) ? 'rating' : 'check' }));
  const custom = [...(catState.customItems || []), ...legacySelected];
  const customLabels = new Set(custom.map((i) => i.label));
  const restorable = def.coreItems.filter((i) => hidden.has(i.label) && !customLabels.has(i.label));
  const suggestions = [...def.suggestedItems.filter((i) => !customLabels.has(i.label) && !hidden.has(i.label)), ...restorable];
  return { catState, core, suggestions, custom };
}

// Core/custom items already have a durable identity. A suggested item must be
// promoted when selected so it can leave the bank and render on the priority
// board instead of remaining a chip whose stored tier is otherwise invisible.
export function selectPriorityItem(catState, def, item, tier) {
  const customItems = catState.customItems || [];
  const isDurableItem = def.coreItems.some(({ label }) => label === item.label)
    || customItems.some(({ label }) => label === item.label);

  return {
    ...catState,
    customItems: isDurableItem ? customItems : [...customItems, item],
    tiers: { ...(catState.tiers || {}), [item.label]: tier },
  };
}

// Orders items by a saved label order; anything not yet in the order keeps its natural position at the end.
export function applyOrder(items, order) {
  if (!order || !order.length) return items;
  const idx = new Map(order.map((label, i) => [label, i]));
  const known = items.filter((i) => idx.has(i.label)).sort((a, b) => idx.get(a.label) - idx.get(b.label));
  const unknown = items.filter((i) => !idx.has(i.label));
  return [...known, ...unknown];
}

// The ordered set of a category's items the user has actually selected (tier !== 'dontcare') —
// this is both what shows in "Your priorities" on My Search, and what the home form asks about.
export function selectedOrderedItems(def, priorities) {
  const { catState, core, custom } = splitCategoryItems(def, priorities);
  const ordered = applyOrder([...core, ...custom], catState.order || []);
  return ordered.filter((item) => !isRetiredPurchaseBuiltIn(def.key, item, priorities.searchType)
    && effectiveTier(def.key, item.label, priorities, catState.tiers?.[item.label]) !== 'dontcare');
}

// Backwards-compatible alias.
export const visibleOrderedItems = selectedOrderedItems;

// A criterion's `kind` already distinguishes "objectively observable from a listing"
// (check — Garage, Basement, Fireplace...) from "can only really be judged in person"
// (rating — Natural Light, Privacy, Layout/Flow...). These two helpers reuse that
// existing distinction to drive *when* a selected subjective criterion is surfaced —
// they don't change what's selected, how it's scored, or any stored data.

// True if the user has selected (tier !== 'dontcare') at least one subjective
// (star-rating) criterion anywhere — used to decide whether a Toured home has
// anything worth a "How did it feel?" prompt.
export function hasSelectedSubjectiveCriteria(priorities) {
  if (!priorities) return false;
  return getItemlistCategories(priorities.searchType).some((def) =>
    selectedOrderedItems(def, priorities).some((item) => isExperientialCriterion(def.key, item.label))
  );
}

// The flat, ordered list of the user's selected subjective (star-rating) criteria
// across every category — this is exactly what the post-tour "How did it feel?"
// flow asks about, since these are the ones that can't be reliably judged pre-tour.
export function selectedSubjectiveCriteria(priorities) {
  if (!priorities) return [];
  return getItemlistCategories(priorities.searchType).flatMap((def) =>
    selectedOrderedItems(def, priorities)
      .filter((item) => isExperientialCriterion(def.key, item.label))
      .map((item) => ({ ...item, categoryKey: def.key }))
  );
}

// A short, curated set of rating-kind criteria worth offering a meticulous post-tour
// user even when they weren't selected as a search priority. Pulled only from labels
// that already exist somewhere in the app's own criterion set for this search type —
// never invented — and always excludes anything already shown as a selected priority
// so nothing is offered twice. Rating something here that isn't a selected priority
// has zero effect on Match (computeMatch only scores items with a set, non-'dontcare'
// tier), so this is purely a memory aid, not a hidden scoring input.
const CURATED_TOUR_LABELS = [
  'Natural Light', 'Privacy', 'Layout / Flow', 'Room Sizes', 'Immediate Street / Surroundings',
  'Character / Charm', 'Openness / Ceiling Height', 'Overall Condition', 'Exterior Condition',
  'Neighborhood', 'Noise Level',
];

export function curatedAdditionalSubjectiveCriteria(priorities) {
  if (!priorities) return [];
  const selectedKeys = new Set(selectedSubjectiveCriteria(priorities).map((i) => `${i.categoryKey}:${i.label}`));
  const seen = new Set();
  const out = [];
  getItemlistCategories(priorities.searchType).forEach((def) => {
    [...def.coreItems, ...def.suggestedItems].forEach((item) => {
      if (item.kind !== 'rating' || !CURATED_TOUR_LABELS.includes(item.label)) return;
      const key = `${def.key}:${item.label}`;
      if (selectedKeys.has(key) || seen.has(key)) return;
      seen.add(key);
      out.push({ ...item, categoryKey: def.key });
    });
  });
  return out;
}

/* ----------------------------- listing text parser ----------------------------- */

function listingDate(year, month, day) {
  const y = Number(year); const m = Number(month); const d = Number(day);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function parseExplicitAvailability(text) {
  let m = text.match(/\bavailable(?:\s+on)?\s*[:\-]?\s*((?:19|20)\d{2})-(\d{1,2})-(\d{1,2})\b/i);
  if (m) return listingDate(m[1], m[2], m[3]);
  m = text.match(/\bavailable(?:\s+on)?\s*[:\-]?\s*(\d{1,2})\/(\d{1,2})\/((?:19|20)\d{2})\b/i);
  if (m) return listingDate(m[3], m[1], m[2]);
  m = text.match(/\bavailable(?:\s+on)?\s*[:\-]?\s*(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?[,]?\s+((?:19|20)\d{2})\b/i);
  if (!m) return null;
  const month = ['january','february','march','april','may','june','july','august','september','october','november','december'].indexOf(m[1].toLowerCase()) + 1;
  return listingDate(m[3], month, m[2]);
}

function parseExplicitPropertyType(text) {
  const labelled = text.match(/\b(?:property|home)\s+type\s*[:\-]\s*(apartment|house|townhome|townhouse|condo(?:minium)?|multi[ -]?family|other)\b/i);
  const explicitRental = text.match(/\b(apartment|house|townhome|townhouse|condo(?:minium)?|multi[ -]?family)\s+for\s+rent\b/i);
  const standaloneMultifamily = text.match(/^\s*multi[ -]?family\s*$/im);
  const raw = labelled?.[1] || explicitRental?.[1] || standaloneMultifamily?.[0];
  if (!raw) return null;
  const normalized = raw.toLowerCase().replace(/[ -]/g, '');
  return ({ townhouse: 'townhome', condominium: 'condo', multifamily: 'multifamily' })[normalized] || normalized;
}

/** Parse pasted listing text in the context of its search intent. */
// Rental facts stored on the shared home, which Match reads directly (Pets
// Allowed, Utilities Included, In-Unit Laundry). Each sentence is read on its
// own; a fact is set only when the text states it and nothing contradicts it:
//   - a question, hedged or optional wording proves nothing ("Pets allowed?",
//     "In-unit laundry possible");
//   - laundry hookups are where a washer could go, not working laundry;
//   - a No in the same sentence wins ("Pets allowed: no"); a Yes and a No in
//     different sentences is a conflict and stays Unknown;
//   - only some utilities, or all but one, is not "utilities included";
//   - a pet limit ("no pets over 25 lbs") is not a ban, and a pet-friendly park
//     nearby says nothing about the home.
const RENTAL_UNCERTAIN = /\?|\b(?:possible|possibly|potential(?:ly)?|optional|may be|might|could|can be|upon request|on request|tbd|to be determined)\b/i;
const STATED_NO_AFTER = String.raw`\s*[:\-\u2013\u2014]\s*(?:no|none|n\/a)\b`;
const RENTAL_FACT_RULES = Object.freeze({
  petsAllowed: {
    no: [/\bno pets\b(?!\s+(?:over|under|larger|heavier|bigger|above|exceeding|more than|weighing)\b)/i, /\bpets (?:are )?not allowed\b/i, new RegExp(`\\bpets?(?: allowed)?${STATED_NO_AFTER}`, 'i')],
    yes: [/\bpets (?:are )?allowed\b/i, /\bpet[- ]friendly\b(?!\s+(?:parks?|trails?|neighborhoods?|area|restaurants?|cafes?|beach(?:es)?|downtown|patios?)\b)/i, /\bdogs and cats (?:are )?allowed\b/i],
    notYes: [],
  },
  utilitiesIncluded: {
    no: [/\butilities (?:are )?not included\b/i, /\btenant (?:is responsible for|pays)(?: for)? (?:all )?utilities\b/i, /\bno utilities(?: are)? included\b/i, new RegExp(`\\butilities(?: included)?${STATED_NO_AFTER}`, 'i')],
    yes: [/\b(?:all )?utilities (?:are )?included\b/i],
    notYes: [/\bsome utilities\b/i, /\b(?:water|sewer|trash|gas|heat|electric(?:ity)?|internet|cable|basic|most|certain|select)\b[^.\n]{0,40}\butilities (?:are )?included\b/i,
      /\butilities (?:are )?included,?\s*(?:except|excluding|but|other than|minus)\b/i],
  },
  inUnitLaundry: {
    no: [/\b(?:no|without) in-unit laundry\b/i, /\bshared laundry only\b/i, /\blaundry room in (?:the )?building[^.\n]*(?:no in-unit|no washer)\b/i,
      /\bin-unit laundry(?: is)? (?:not available|not included|unavailable)\b/i, new RegExp(`\\bin-unit laundry${STATED_NO_AFTER}`, 'i')],
    yes: [/\bin-unit laundry\b/i, /\bwasher\s*(?:\/|and)\s*dryer in (?:the )?unit\b/i, /\bin-unit washer\s*(?:\/|and)\s*dryer\b/i],
    notYes: [/\bhook[ -]?ups?\b/i, /\bfor an? (?:additional|extra) (?:fee|charge|cost)\b/i, /\b(?:not included|not provided|excluded|unavailable|not available|not working|broken|removed)\b/i],
  },
});

export function parseRentalSharedFacts(text) {
  const sentences = String(text || '').split(/\n+|(?<=[.!?;])\s+/).map((part) => part.trim()).filter(Boolean);
  const out = {};
  Object.entries(RENTAL_FACT_RULES).forEach(([field, rule]) => {
    let yes = false; let no = false;
    for (const sentence of sentences) {
      if (RENTAL_UNCERTAIN.test(sentence)) continue;
      const saysNo = rule.no.some((pattern) => pattern.test(sentence));
      if (saysNo) no = true;
      else if (rule.yes.some((pattern) => pattern.test(sentence)) && !rule.notYes.some((pattern) => pattern.test(sentence))) yes = true;
    }
    if (yes !== no) out[field] = yes;
  });
  return out;
}

// Extraction v2 (listingExtraction.js): the text is normalised first, and the
// parts of a listing page that describe something else — price / sale / tax
// history, other homes (even when their cards carry their own "Facts and
// features"), payment calculators, portal estimates, agent details — are set
// aside before any value is read, so "Sold 2019 $250,000" or a similar home's
// "3 bd" never becomes this home's price or beds. Labelled facts ("Bedrooms:
// 4", "Full bathrooms: 2", "Home type: Single Family") are read by their own
// reader; the inline readers below read the rest. Two different values for one
// field, a range ("3–4 bedrooms") or alternatives ("3 or 4") leave the field
// Unknown and are reported as conflicts; a hedged value ("approximately 4
// bedrooms") is not read at all.

// Words that make a stated number something other than the fact.
const INLINE_HEDGE = /\b(?:approx(?:imately|\.)?|about|around|roughly|nearly|almost|up to|at least|over|under|more than|less than|estimated|est\.|possibl[ey]|potential(?:ly)?|could|may|might|room for|space for|plus|\+)\s*$/i;
// A count of part of the home ("3 bedrooms upstairs and 1 on the main floor").
const PARTIAL_AFTER = /^\s*(?:are\s+|is\s+)?(?:up(?:stairs)?|down(?:stairs)?|on\s+the\b|on\s+(?:each|every|one|this)\b|in\s+the\b|in\s+(?:the\s+)?(?:basement|lower|upper|main|guest|adu|casita)|per\s+(?:floor|level|unit)|each\b|plus\b|\+|upper\b|lower\b|main\b)/i;
const PARTIAL_BEFORE = /\b(?:additional|extra|another|other|guest|upstairs|downstairs|basement|lower[ -]level|upper[ -]level|main[ -](?:floor|level)|en[ -]suite|each)\s*$/i;
// Amounts that are not the price of the home.
const NOT_PRICE = /\b(?:hoa|association|dues|condo fee|fees?|assessments?|tax(?:es)?|insurance|rent(?:al)?|deposit|per (?:month|year|mo|yr)|monthly|annual(?:ly)?|yearly|\/\s*(?:mo|yr|month|year)|utilities|earnest|credit|closing costs?|price (?:cut|reduced|drop)|reduced by|down payment|sold|zestimate|estimate)\b/i;

// A price label and the amount it states.
const PRICE_LABEL = /(?:^|[^a-z])((?:list(?:ing)?|asking|sale|sales|purchase|offered at)?\s*price|offered at)\s*[:\-]?\s*\$?\s?(\d[\d,]{3,9})/gim;
// Words before an amount, on its line, that make it something other than the
// purchase price now ("HOA fee", "Annual tax", "Original list price").
const NOT_PRICE_BEFORE = /\b(?:hoa|association|dues|condo fee|fees?|assessments?|tax(?:es)?|insurance|rent(?:al)?|deposit|monthly|annual(?:ly)?|yearly|utilities|earnest|credit|closing|down payment|payment|sold|zestimate|estimate[ds]?|original|previous(?:ly)?|prior|was|last|reduced|cut|drop(?:ped)?|per)\b[^$\d]{0,40}$/i;
// Words right after an amount that make it a rate, not a price ("/mo", "per year", "annually").
const NOT_PRICE_AFTER = /^[ \t]*(?:\/\s*(?:mo|month|yr|year|wk|week|sq|sf|ft)|per\s+(?:mo|month|yr|year|week|sq|square)|a\s+(?:month|year)|monthly|annually|yearly|in\s+(?:hoa|fees|taxes)|(?:hoa|fees?|dues|rent|deposit|tax(?:es)?)\b)/i;
// A second amount offered beside the first ("$400,000 or $425,000", "$400,000 – $425,000").
const PRICE_ALTERNATIVE = /^[ \t]*(?:or|to|–|—|-|\/)[ \t]*\$?[ \t]?\d[\d,]{3,}/i;
// Words right after a rent that make it something other than a monthly rent.
const NOT_MONTHLY_AFTER = /^[ \t]*(?:\/\s*(?:yr|year|wk|week|day|night|sq|sf|ft)|per\s+(?:year|yr|annum|week|wk|day|night|sq|square)|a\s+(?:year|week|day|night)|annual(?:ly)?|yearly|weekly|nightly|daily)\b/i;
// A rent stated per month that is a fee, deposit or charge, not the rent.
const NOT_RENT_BEFORE = /\b(?:hoa|association|dues|fees?|deposit|tax(?:es)?|insurance|utilities|pet|parking|storage|application|admin(?:istration)?)\b[^$\d]{0,40}$/i;

const lineBefore = (t, index) => t.slice(t.lastIndexOf('\n', index - 1) + 1, index);
const lineAt = (t, index) => { const end = t.indexOf('\n', index); return t.slice(t.lastIndexOf('\n', index - 1) + 1, end < 0 ? t.length : end).trim(); };

// The purchase price an amount at `index` states, or null: at least $10,000,
// with nothing before it on its line, after it, or in its clause that makes it
// a fee, a tax, a rent, a payment, a rate or a past price.
function purchaseAmountAt(t, index, raw) {
  const amount = Number(String(raw).replace(/,/g, ''));
  if (!(amount >= 10000)) return null;
  if (NOT_PRICE_BEFORE.test(lineBefore(t, index).replace(/\$\s*$/, ''))) return null;
  if (NOT_PRICE_AFTER.test(t.slice(index + raw.length))) return null;
  if (NOT_PRICE.test(clauseAt(t, index, raw.length))) return null;
  return amount;
}

// The clause a match sits in: the text from the previous clause break to the next.
function clauseAt(t, index, length) {
  const before = t.slice(0, index);
  const start = Math.max(before.lastIndexOf('\n'), before.lastIndexOf('. '), before.lastIndexOf(';'), before.lastIndexOf('|')) + 1;
  const after = t.slice(index + length);
  const stops = ['\n', '. ', ';', '|'].map((s) => after.indexOf(s)).filter((i) => i >= 0);
  return t.slice(start, index + length + (stops.length ? Math.min(...stops) : after.length));
}

// Every inline statement of one count ("4 bd", "4-bedroom", "3 or 4 bedrooms").
// Ranges and alternatives are conflicts; hedged and partial counts are skipped.
function inlineValues(t, unit) {
  const N = '\\d{1,3}(?:,\\d{3})+|\\d+(?:\\.\\d+)?';
  const re = new RegExp(`(?<![\\d,.])(?:(${N})\\s*(?:or|to|–|—|-|/|&|and)\\s*)?(${N})[ \\t]*-?[ \\t]*(?:${unit})\\b`, 'gi');
  const values = []; const ranges = []; const lines = [];
  for (const m of t.matchAll(re)) {
    const lineStart = t.lastIndexOf('\n', m.index) + 1;
    const lineEnd = t.indexOf('\n', m.index);
    const line = t.slice(lineStart, lineEnd < 0 ? t.length : lineEnd).trim();
    // A labelled line ("Bedrooms: 4", "Garage spaces: 2 bedrooms") has its own reader.
    if (OWN_READER.has(labelledConceptOf(line))) continue;
    const before = t.slice(lineStart, m.index);
    const after = t.slice(m.index + m[0].length);
    if (INLINE_HEDGE.test(before) || PARTIAL_BEFORE.test(before) || PARTIAL_AFTER.test(after)) continue;
    const num = (v) => Number(String(v).replace(/,/g, ''));
    if (m[1] !== undefined && num(m[1]) !== num(m[2])) { ranges.push(line); continue; }
    values.push(String(num(m[2]))); lines.push(line);
  }
  return { values, ranges, lines };
}
const OWN_READER = new Set(['beds', 'baths', 'fullBaths', 'halfBaths', 'sqft', 'garage', 'garageSpaces', 'parking', 'hoa', 'yearBuilt', 'lotSize', 'stories', 'daysOnMarket']);

/**
 * The listing fields pasted or shared text states, with what it contradicts.
 * @returns {{ fields: Record<string,string>, conflicts: Record<string,string[]>,
 *   address: { status: 'found'|'conflict'|'none', value: string|null, candidates: object[] } }}
 */
export function parseListingTextDetailed(text, searchType = null, { urlAddress = null } = {}) {
  const original = text || '';
  const t = listingReadingText(original);
  const out = {};
  const conflicts = {};
  const conflict = (field, lines = []) => { conflicts[field] = [...new Set([...(conflicts[field] || []), ...lines.filter(Boolean)])]; delete out[field]; };
  const isRental = normalizeSearchIntent(typeof searchType === 'object' ? searchType?.searchType : searchType) === 'rental';

  // Counts and their units must share a line ("4 bd"); a number on one line and
  // a label on the next ("4" / "Bathrooms: 2") is not a count. Units on their
  // own line are joined first (listingExtraction.js).
  let m;
  if (isRental) {
    // The monthly rent: "$2,400/mo", "Rent: $2,400". A fee, deposit or HOA
    // amount stated per month is never the rent.
    // An annual, weekly or per-square-foot rent ("Rent: $28,800 per year") is
    // never the monthly rent; two different monthly rents stay Unknown.
    const rents = [...t.matchAll(/\$\s?([\d,]{3,7})\s*(?:\/\s*(?:mo(?:nth)?|month)|per\s+month)\b/gi), ...t.matchAll(/\brent\s*[:\-]\s*\$\s?([\d,]{3,7})\b/gi)]
      .filter((r) => !NOT_RENT_BEFORE.test(lineBefore(t, r.index)) && !NOT_MONTHLY_AFTER.test(t.slice(r.index + r[0].length)));
    const monthly = [...new Set(rents.map((r) => Number(r[1].replace(/,/g, ''))))];
    if (monthly.length === 1) out.price = String(monthly[0]);
    else if (monthly.length > 1) conflict('price', rents.map((r) => lineAt(t, r.index)));
  } else {
    // The purchase price. Every candidate, labelled ("List price: $425,000")
    // or not, passes the same amount-context check (purchaseAmountAt): a
    // monthly or annual amount, an HOA fee, a tax, a payment, a rent, a past
    // or reduced price is never the price. Two different stated prices, or a
    // price given as alternatives ("$400,000 or $425,000"), stay Unknown.
    const labelled = [];
    const used = [];
    for (const l of t.matchAll(PRICE_LABEL)) {
      const at = l.index + l[0].length - l[2].length;
      used.push([l.index, l.index + l[0].length]);
      const amount = purchaseAmountAt(t, at, l[2]);
      if (amount === null) continue;
      if (PRICE_ALTERNATIVE.test(t.slice(at + l[2].length))) { conflict('price', [lineAt(t, at)]); continue; }
      labelled.push({ amount, line: lineAt(t, at) });
    }
    // Every plausible unlabelled amount is a candidate, not only the first:
    // "$425,000" in the header and "$450,000" further down are two prices.
    const unlabelled = [];
    for (const x of t.matchAll(/\$\s?([\d,]{4,10})/g)) {
      const at = x.index + x[0].length - x[1].length;
      if (used.some(([from, to]) => at >= from && at < to)) continue;
      const amount = purchaseAmountAt(t, at, x[1]);
      if (amount === null) continue;
      if (PRICE_ALTERNATIVE.test(t.slice(at + x[1].length))) { conflict('price', [lineAt(t, at)]); continue; }
      unlabelled.push({ amount, line: lineAt(t, at) });
    }
    if (!conflicts.price) {
      const stated = [...labelled, ...unlabelled];
      const distinct = [...new Set(stated.map((item) => item.amount))];
      if (distinct.length === 1) out.price = String(distinct[0]);
      else if (distinct.length > 1) conflict('price', stated.map((item) => item.line));
    }
    for (const p of [...t.matchAll(/\$\s?([\d,]{3,7})\s*\/\s*mo/gi), ...t.matchAll(/(?:est\.?\s*(?:payment|monthly)|monthly payment)\s*[:\-]?\s*\$?\s?([\d,]{3,7})/gi)]) {
      if (/\b(?:hoa|association|dues|rent|tax(?:es)?|insurance|fee)\b/i.test(clauseAt(t, p.index, p[0].length))) continue;
      out.estMonthly = p[1].replace(/,/g, ''); break;
    }
  }

  // One field, many inline statements: one distinct value is the fact; two
  // are a contradiction ("3 bd" in the header, "4 bedroom home" below).
  const counted = (field, unit, { prefer = null, keep = (v) => v } = {}) => {
    const { values, ranges, lines } = inlineValues(t, unit);
    if (ranges.length) { conflict(field, ranges); return; }
    const distinct = [...new Set(values.map(Number))];
    if (!distinct.length) return;
    if (distinct.length === 1) { out[field] = keep(values[0]); return; }
    const chosen = prefer && prefer(distinct);
    if (chosen !== null && chosen !== undefined) { out[field] = keep(String(chosen)); return; }
    conflict(field, lines);
  };
  counted('beds', 'bed(?:room)?s?|bds?|br');
  // "3 ba" in a header and "2.5 baths" below are one home counted two ways
  // (portals round a half bath up); any other pair is a contradiction.
  counted('baths', '(?:full\\s+|half\\s+)?bath(?:room)?s?|bas?', {
    prefer: (d) => (d.length === 2 && Math.ceil(Math.min(...d)) === Math.max(...d) && !Number.isInteger(Math.min(...d)) ? Math.min(...d) : null),
  });
  // Full / half inline ("2 full baths") are parts, not totals.
  if (/\b\d+\s*(?:full|half)\s+bath/i.test(t)) {
    const parts = inlineValues(t, '(?:full|half)\\s+bath(?:room)?s?');
    if (parts.values.length && out.baths !== undefined) {
      const totals = inlineValues(t, 'bath(?:room)?s?|bas?').lines.filter((l) => !/\b(?:full|half)\s+bath/i.test(l));
      if (!totals.length) delete out.baths;
    }
  }
  {
    const lot = /\blot\b|\bland\b|\bacre/i;
    const sq = inlineValues(t, 'sq\\.?\\s?ft|sqft|square feet|square foot');
    const keep = sq.lines.map((line, i) => [line, sq.values[i]]).filter(([line]) => !lot.test(line));
    const distinct = [...new Set(keep.map(([, v]) => Number(String(v).replace(/,/g, ''))))];
    if (sq.ranges.some((l) => !lot.test(l))) conflict('sqft', sq.ranges);
    else if (distinct.length === 1) out.sqft = String(distinct[0]);
    else if (distinct.length > 1) conflict('sqft', keep.map(([l]) => l));
  }
  m = t.match(/([\d.,]+\s*acres?)\b/i) || t.match(/lot(?:\s*size)?\s*[:\-]?\s*([\d.,]+\s*(?:acres?|sq\.?\s?ft))/i);
  if (m) out.lotSize = m[1].trim();

  m = t.match(/(\d+)\s*(?:-|\s)?car\s*garage/i) || t.match(/garage\s*[:\-]?\s*(\d+)(?!\s*(?:bed|bath|bd|ba|br)\w*)\b/i);
  if (m && !NUMBER_ALTERNATIVES_INLINE.test(t.slice(Math.max(0, m.index - 6), m.index + m[0].length))) out.garageSpaces = m[1];

  m = t.match(/(?:built\s*(?:in)?|year built)\s*[:\-]?\s*((?:19|20)\d{2})/i);
  if (m) out.yearBuilt = m[1];

  m = t.match(/(\d+)\s*days?\s*on\s*(?:market|zillow|site|realtor)/i);
  if (m) out.daysOnMarket = m[1];

  const propertyType = parseExplicitPropertyType(t);
  if (propertyType) out.propertyType = propertyType;

  if (isRental) {
    const availableOn = parseExplicitAvailability(t);
    if (availableOn) out.availableOn = availableOn; // "Available now" intentionally stays unknown.

    Object.assign(out, parseRentalSharedFacts(t));
  }

  // A labelled value fills a field the inline readers left empty; a labelled
  // value that disagrees with the inline one leaves the field Unknown.
  const labeled = labeledListingFields(t);
  for (const field of labeled.conflicts) conflict(field, labeled.conflictEvidence[field]);
  for (const [field, value] of Object.entries(labeled.fields)) {
    if (conflicts[field]) continue;
    if (out[field] === undefined) { out[field] = value; continue; }
    if (field === 'baths' && Number(out.baths) !== Number(value)) {
      // Portals count a half bath as a whole one ("3 ba" for 2 full + 1 half).
      // Full and half counts stated separately are exact, and the header must
      // be that exact count or full + half; "8 ba" against 2 full + 1 half is
      // a contradiction. A labelled total that only rounds the inline count
      // up agrees with it.
      const { full, half } = labeled.bathParts;
      const inline = Number(out.baths);
      if (labeled.bathsExact) {
        if (inline === Number(value) || inline === (full || 0) + (half || 0)) out.baths = value;
        else conflict('baths', [labeled.evidence.baths, ...inlineValues(t, 'bath(?:room)?s?|bas?').lines]);
      } else if (Math.ceil(inline) !== Number(value)) conflict('baths', [labeled.evidence.baths, ...inlineValues(t, 'bath(?:room)?s?|bas?').lines]);
      continue;
    }
    if (String(out[field]).toLowerCase() !== String(value).toLowerCase() && Number(out[field]) !== Number(value)) {
      conflict(field, [labeled.evidence[field]]);
    }
  }

  // A street address only: a street number, a name and a street suffix or a
  // "City, ST 12345" tail. Stats lines ("4 bd 2.5 ba 2,140 sqft") never count.
  // Two different addresses, or a readable listing link that names another
  // property, leave the address for the buyer and are reported.
  const links = listingLinks(original);
  const linkAddresses = [...new Set(links.map((u) => extractAddressFromListingUrl(u)?.address).filter(Boolean))];
  const linkAddress = urlAddress || linkAddresses[0] || null;
  let address = findListingAddress(original, { urlAddress: linkAddress });
  if (address.status !== 'conflict' && linkAddresses.length > 1
    && linkAddresses.some((a) => !sameListedAddress(a, linkAddresses[0]))) {
    address = { status: 'conflict', value: null, candidates: [...address.candidates, ...linkAddresses.map((value) => ({ value, score: 0, source: 'link' }))] };
  }
  if (urlAddress && linkAddresses.some((a) => !sameListedAddress(a, urlAddress)) && address.status !== 'conflict') {
    address = { status: 'conflict', value: null, candidates: [...address.candidates, ...linkAddresses.map((value) => ({ value, score: 0, source: 'link' }))] };
  }
  // A partial address in the text and a fuller one in its own listing link
  // ("12 Main St" and ".../12-Main-St-Springfield-IL-62701") are one
  // property: the fuller identity is kept, so its locality and unit are not lost.
  if (address.status === 'found' && linkAddress) {
    const fuller = fullerListedAddress(address.value, linkAddress);
    if (fuller) address = { ...address, value: fuller };
  }
  if (address.status === 'found') out.address = address.value;
  if (address.status === 'conflict') conflicts.address = address.candidates.map((c) => c.value);

  // A link in this home's part of the text can be the listing's own page; a
  // link in another home's card, a history table or an agent's block never
  // is. An image link never becomes the home's photo: listing photos belong
  // to the listing site, and FLH never fetches, copies or hotlinks them. A
  // photo is only ever one the buyer uploads or deliberately enters. Image
  // links are also never taken as the listing URL. When the text names more
  // than one property, no link is taken.
  const isImage = (u) => /\.(jpg|jpeg|png|webp|avif|gif|heic)(\?|#|$)/i.test(u);
  const otherUrl = links.find((u) => !isImage(u));
  if (otherUrl && address.status !== 'conflict') out.listingUrl = otherUrl;

  return { fields: out, conflicts, address };
}
const NUMBER_ALTERNATIVES_INLINE = /\d\s*(?:or|to|–|—|\/)\s*\d+\s*(?:-|\s)?car/i;

export function parseListingText(text, searchType = null, options = {}) {
  return parseListingTextDetailed(text, searchType, options).fields;
}

/**
 * Which property pasted or shared text is about, before anything is read from
 * it into a draft: 'found' (one address), 'link' (only a readable listing link
 * names it), 'conflict' (the text, or its text and its link, name more than
 * one property) or 'none'.
 */
export function listingTextIdentity(text) {
  const { address } = parseListingTextDetailed(text);
  if (address.status === 'found') return { status: 'found', address: address.value };
  if (address.status === 'conflict') return { status: 'conflict', address: null, candidates: address.candidates.map((c) => c.value) };
  const link = listingLinks(text).map((u) => extractAddressFromListingUrl(u)?.address).find(Boolean);
  if (link) return { status: 'link', address: link };
  return { status: 'none', address: null };
}

/**
 * Whether pasted text may fill the draft for draftAddress: 'fits' when the
 * draft has no property yet, the text names none, or both are the same
 * property; 'other' when the text is about another home; 'conflict' when the
 * text names more than one.
 */
export function pastedTextFits(draftAddress, identity) {
  if (!identity || identity.status === 'none') return 'fits';
  if (identity.status === 'conflict') return 'conflict';
  const draft = String(draftAddress || '').trim();
  if (!draft) return 'fits';
  return sameListedAddress(draft, identity.address) ? 'fits' : 'other';
}

// Rental facts stored on the shared home (one answer per property, visible to
// everyone in the search) rather than in each person's own Yes/No checks.
// Match reads only these fields for these criteria, so every surface that
// records an answer for them must write the field (see sharedFactAnswer).
export const SHARED_BOOLEAN_FACT_FIELDS = Object.freeze({
  'features:Pets Allowed': 'petsAllowed',
  'features:Utilities Included': 'utilitiesIncluded',
  'features:In-Unit Laundry': 'inUnitLaundry',
});

// The shared field as the editor's Yes / No / Unknown answer (true / 'no' /
// undefined), and back. Only true and false are answers; null, undefined and
// anything else stay Unknown, which Match never counts as a miss.
export function sharedFactAnswer(home, key) {
  const value = home?.[SHARED_BOOLEAN_FACT_FIELDS[key]];
  if (value === true) return true;
  if (value === false) return 'no';
  return undefined;
}
export function sharedFactValue(answer) {
  if (answer === true) return true;
  if (answer === 'no') return false;
  return null;
}

/** Adapt explicit raw listing text facts to the shared import-domain contract. */
export function parseListingTextFindings(text, searchType = null) {
  return findingsFromFields(parseListingText(text, searchType), {
    sourceType: 'listing_prose',
    sourceProvider: 'user_paste',
    evidenceStrength: EVIDENCE_STRENGTH.EXPLICIT,
  });
}

/* -------------------------------- match scoring --------------------------------
 * MATCH 2.0 — "unknown is not failure."
 *
 * Every criterion the user selected (tier !== 'dontcare') is tracked as one of three
 * states: evaluated-and-satisfied, evaluated-and-missed, or not yet evaluated. The
 * percentage is computed only from evaluated criteria — unknowns are excluded from
 * both the numerator and denominator, never counted against the home. Must-Have
 * counts follow the same rule and are reported honestly (e.g. "2/3 met, 1 not
 * evaluated") rather than silently treating an unknown Must-Have as missing.
 *
 * A criterion is "evaluated" only when we have a real, non-inferred answer:
 *   - threshold/objective fields (budget, beds, baths, sqft, lot size): evaluated
 *     once both a target AND the home's actual value are known.
 *   - Home Layout / Home Condition / bedroom location: evaluated once the home has
 *     a non-empty value — an empty value can only mean "not indicated yet," since
 *     there's no way to affirmatively record "this home has no layout."
 *   - check-kind criteria (Garage, Basement, Fireplace, etc.): a genuine three-state
 *     model — Yes (`true`), No (`'no'`), or Unknown (absent, or historical `false`).
 *     See the note just above the check-kind branch below for why `false` and `'no'`
 *     are deliberately NOT the same value.
 *   - star-rating criteria: evaluated only when rated (> 0); an unrated criterion
 *     is excluded entirely, never scored as a 0.
 *
 * Home Facts answer some check criteria exactly (src/lib/homeFactCriteria.js):
 * Garage from garage type and spaces, read for the buyer's own Any / Attached /
 * Detached qualifier ("0" or None is a real No, empty is Unknown), Finished
 * and Walkout basement, first/second-floor laundry, First-Floor Primary, No
 * HOA (HOA status and fee) and Central Air (Cooling). The buyer's own explicit Yes / No overrides the fact; without either the
 * criterion stays Unknown. This is the "objective auto-data should feed Match
 * when reliable" case, with no extra question asked.
 * ---------------------------------------------------------------------------------- */

// The detail line for a check answer. Garage read from Home Facts keeps its
// established wording ("2-car garage" / "No garage") and names the kind when
// Home Facts records it ("2-car attached garage", "Detached garage — you
// want attached").
const GARAGE_KIND = Object.freeze({ attached: 'attached', detached: 'detached' });
export function garageAnswerDetail(home, yes, garagePreference = 'any') {
  const spaces = garageSpacesCount(home?.garageSpaces);
  const kind = GARAGE_KIND[home?.garageType] || null;
  if (!yes && (home?.garageType === 'none' || spaces === 0)) return 'No garage';
  const words = [spaces > 0 ? `${spaces}-car` : null, kind, 'garage'].filter(Boolean).join(' ');
  const text = words.charAt(0).toUpperCase() + words.slice(1);
  return yes ? text : `${text} — you want ${garagePreference}`;
}
function answerDetail(key, yes, source, home, priorities) {
  if (source === 'home_facts' && key === 'exterior:Garage') return garageAnswerDetail(home, yes, garagePreferenceOf(priorities));
  if (source === 'home_facts' && key === 'exterior:No Garage') return yes ? 'No garage' : garageAnswerDetail(home, true);
  if (source === 'home_facts' && key === 'features:No Basement') return yes ? 'No basement' : 'Has a basement';
  return yes ? 'Yes' : 'No';
}

const TIER_RANK = Object.freeze({ nice: 1, important: 2, must: 3 });

// The buyer's minimum garage spaces, when they have one: { min, tier } or null.
export function garageCapacityRequirement(priorities) {
  const requirement = priorities?.garageSpacesMin;
  if (!requirement?.value || !TIER_RANK[requirement.tier]) return null;
  const min = parseNum(requirement.value);
  return min > 0 ? { min, tier: requirement.tier } : null;
}

// Garage presence is counted once. A minimum number of garage spaces already
// requires a garage, so a Garage criterion with no type preference (Any) says
// nothing more when the capacity requirement is at least as important: it is
// not scored separately. A Garage criterion that matters MORE than the
// capacity keeps its own line (a garage is essential, its size less so), and
// an Attached / Detached Garage is a type requirement, scored as always. The
// co-buyer Compare scorer applies the same rule.
export function garageCriterionSubsumed(priorities, garageTier) {
  const capacity = garageCapacityRequirement(priorities);
  return Boolean(capacity) && garagePreferenceOf(priorities) === 'any' && TIER_RANK[capacity.tier] >= (TIER_RANK[garageTier] || 0);
}

function garageCapacityDetail(home, min, met) {
  const reading = garageCapacityReading(home);
  if (reading.spaces === 0) return `No garage (wanted ${min}+ spaces)`;
  const spaces = `${reading.spaces}${reading.atLeast ? '+' : ''} garage ${reading.spaces === 1 && !reading.atLeast ? 'space' : 'spaces'}`;
  return met ? spaces : `${spaces} of ${min} wanted`;
}

export function computeMatch(home, priorities, routeEvaluation = null) {
  if (!priorities) return null;
  // Route results arrive either as the legacy Commute evaluation or, from
  // evaluateDestinations (personalDestinations.js), as { commute, destinations }:
  // the same Commute evaluation plus this buyer's own per-destination criteria.
  const combined = Boolean(routeEvaluation && Array.isArray(routeEvaluation.destinations));
  const commuteEvaluation = combined ? routeEvaluation.commute : routeEvaluation;
  const destinationResults = combined ? routeEvaluation.destinations : [];
  // See foldLegacyCheckAliases: a home fact recorded under a pre-taxonomy-unification
  // legacy label (e.g. 'features:Home Office') still counts once the search's own
  // priority has folded onto the canonical label — never silently forgotten.
  const checks = foldLegacyCheckAliases(home.checks, priorities.searchType);
  // This buyer's own fact context (their Garage qualifier), never another's.
  const factContext = homeFactContext(priorities);
  const all = []; // every priority the user actually selected, evaluated or not
  const push = (key, label, tier, evaluated, score, met, detail, objective, source) => {
    all.push({ key, label, tier, evaluated, score, met, detail, objective, ...(source ? { source } : {}) });
  };
  const notEvaluated = (key, label, tier, objective) => push(key, label, tier, false, null, null, 'Not evaluated yet', objective);

  const propertyTypes = priorities.preferredPropertyTypes;
  if (propertyTypes?.values?.length && propertyTypes.tier !== 'dontcare') {
    if (!home.propertyType) notEvaluated('preferredPropertyTypes', 'Preferred property type', propertyTypes.tier, true);
    else {
      const met = propertyTypes.values.includes(home.propertyType);
      push('preferredPropertyTypes', 'Preferred property type', propertyTypes.tier, true, met ? 1 : 0, met,
        met ? home.propertyType : `${home.propertyType} is not on your preferred list`, true);
    }
  }

  if (priorities.budget?.value && priorities.budget.tier !== 'dontcare') {
    const target = parseNum(priorities.budget.value);
    const price = parseNum(home.price);
    if (target && price !== null) {
      if (price <= target) push('budget', 'Within budget', priorities.budget.tier, true, 1, true, `$${(target - price).toLocaleString()} under budget`, true);
      else { const over = price - target; push('budget', 'Within budget', priorities.budget.tier, true, Math.max(0, 1 - over / target), false, `$${over.toLocaleString()} over budget`, true); }
    } else {
      notEvaluated('budget', 'Within budget', priorities.budget.tier, true);
    }
  }
  if (priorities.sqftTarget?.value && priorities.sqftTarget.tier !== 'dontcare') {
    const target = parseNum(priorities.sqftTarget.value);
    const actual = parseNum(home.sqft);
    if (target && actual !== null) {
      const met = actual >= target;
      push('sqft', 'Target square footage', priorities.sqftTarget.tier, true, met ? 1 : Math.max(0, actual / target), met, met ? `${(actual - target).toLocaleString()} sqft over target` : `${(target - actual).toLocaleString()} sqft under target`, true);
    } else {
      notEvaluated('sqft', 'Target square footage', priorities.sqftTarget.tier, true);
    }
  }
  if (priorities.lotSizeTarget?.value && priorities.lotSizeTarget.tier !== 'dontcare') {
    const target = parseNum(priorities.lotSizeTarget.value);
    // The target is acres; the home's lot size is read with its stored unit.
    const actual = lotSizeAcres(home.lotSize);
    if (target && actual !== null) {
      const met = actual >= target;
      const acres = `${Number(actual.toFixed(actual >= 0.01 ? 2 : 4))} acres`;
      push('lotSize', 'Lot size', priorities.lotSizeTarget.tier, true, met ? 1 : Math.max(0, actual / target), met, met ? `${acres} (wanted ${target}+)` : `${acres} below target ${target}`, true);
    } else {
      notEvaluated('lotSize', 'Lot size', priorities.lotSizeTarget.tier, true);
    }
  }
  if (priorities.bedsMin?.value && priorities.bedsMin.tier !== 'dontcare') {
    const min = parseNum(priorities.bedsMin.value);
    const actual = parseNum(home.beds);
    if (min && actual !== null) {
      const met = actual >= min;
      push('beds', 'Minimum bedrooms', priorities.bedsMin.tier, true, met ? 1 : actual / min, met, met ? `${actual} bed(s)` : `${actual} of ${min} desired beds`, true);
    } else {
      notEvaluated('beds', 'Minimum bedrooms', priorities.bedsMin.tier, true);
    }
  }
  if (priorities.bathsMin?.value && priorities.bathsMin.tier !== 'dontcare') {
    const min = parseNum(priorities.bathsMin.value);
    const actual = parseNum(home.baths);
    if (min && actual !== null) {
      const met = actual >= min;
      push('baths', 'Minimum bathrooms', priorities.bathsMin.tier, true, met ? 1 : actual / min, met, met ? `${actual} bath(s)` : `${actual} of ${min} desired baths`, true);
    } else {
      notEvaluated('baths', 'Minimum bathrooms', priorities.bathsMin.tier, true);
    }
  }
  const garageCapacity = garageCapacityRequirement(priorities);
  if (garageCapacity) {
    // Known capacity at or above the minimum meets it; known below misses it
    // (0 confirmed spaces scores 0); Unknown stays Unknown (homeFactCriteria.js).
    const answer = garageCapacityAnswer(home, garageCapacity.min);
    if (answer === undefined) notEvaluated('garageSpacesMin', 'Minimum garage spaces', garageCapacity.tier, true);
    else {
      const met = answer === true;
      const { spaces } = garageCapacityReading(home);
      push('garageSpacesMin', 'Minimum garage spaces', garageCapacity.tier, true, met ? 1 : spaces / garageCapacity.min, met, garageCapacityDetail(home, garageCapacity.min, met), true);
    }
  }

  MULTISELECT_CATEGORIES.forEach(({ key, title }) => {
    const pref = priorities[key];
    if (!pref || pref.tier === 'dontcare' || !pref.values?.length) return;
    const homeVals = home[key] || [];
    if (!homeVals.length) { notEvaluated(key, title, pref.tier, true); return; }
    const overlap = homeVals.filter((v) => pref.values.includes(v));
    push(key, title, pref.tier, true, overlap.length ? 1 : 0, overlap.length > 0, overlap.length ? overlap.join(', ') : 'No match on your list', true);
  });

  SINGLESELECT_CATEGORIES.forEach(({ key, title }) => {
    const pref = priorities[key];
    if (!pref || pref.tier === 'dontcare' || !pref.value) return;
    const actual = home[key];
    if (!actual) { notEvaluated(key, title, pref.tier, true); return; }
    const met = actual === pref.value;
    push(key, title, pref.tier, true, met ? 1 : 0, met, met ? pref.value : `${actual} (wanted ${pref.value})`, true);
  });

  getItemlistCategories(priorities.searchType).forEach((def) => {
    const { catState, core, custom } = splitCategoryItems(def, priorities);
    [...core, ...custom].forEach((item) => {
      if (isRetiredPurchaseBuiltIn(def.key, item, priorities.searchType)) return;
      const tier = effectiveTier(def.key, item.label, priorities, catState.tiers?.[item.label]);
      if (tier === 'dontcare') return;
      const ns = `${def.key}:${item.label}`;
      if (ns === 'exterior:Garage' && garageCriterionSubsumed(priorities, tier)) return;

      // Thresholded destinations replace the old subjective Commute rating with
      // exactly one objective criterion. The caller supplies runtime-only route
      // evaluation; missing/unavailable route data remains unknown.
      if (def.key === 'location' && item.label === 'Commute' && commuteEvaluation) {
        if (!commuteEvaluation.evaluated) notEvaluated(ns, item.label, tier, true);
        else push(ns, item.label, tier, true, commuteEvaluation.score, commuteEvaluation.met, commuteEvaluation.detail, true);
        return;
      }

      if (!isYesNoCriterion(def.key, item)) {
        const val = home.ratings?.[ns] || 0;
        if (isExperientialCriterion(def.key, item.label) && typeof val === 'string') {
          if (val === TOUR_RESPONSE.POSITIVE) push(ns, item.label, tier, true, 1, true, tourResponseLabel(def.key, item.label, val), false);
          else if (val === TOUR_RESPONSE.NEGATIVE) push(ns, item.label, tier, true, 0, false, tourResponseLabel(def.key, item.label, val), false);
          else if (val === TOUR_RESPONSE.NEUTRAL) push(ns, item.label, tier, true, null, null, tourResponseLabel(def.key, item.label, val), false);
          else notEvaluated(ns, item.label, tier, false);
        } else if (typeof val === 'number' && val > 0) {
          // Backward compatibility: historical 1–5 ratings keep their established score.
          push(ns, item.label, tier, true, val / 5, val >= 3, `${val}/5`, false);
        } else notEvaluated(ns, item.label, tier, false);
        return;
      }

      const sharedBooleanField = SHARED_BOOLEAN_FACT_FIELDS[ns];
      if (sharedBooleanField) {
        const actual = home[sharedBooleanField];
        if (actual === true) push(ns, item.label, tier, true, 1, true, 'Yes', true);
        else if (actual === false) push(ns, item.label, tier, true, 0, false, 'No', true);
        else notEvaluated(ns, item.label, tier, true);
        return;
      }

      // Other check-kind criteria: three real states now. `true` continues to
      // mean Yes exactly as it always has (zero behavior change for existing
      // data). The string 'no' is the ONLY value that produces a confirmed
      // Missing — it can only ever be written by the new explicit Yes/No
      // control (see HomeModal's YesNoRow), never by historical data.
      // Historical boolean `false` (an artifact of the old blind-toggle chip,
      // which never let a user distinguish "confirmed absent" from "never
      // touched" — both rendered identically) is deliberately still treated
      // as Unknown here, preserving today's exact Match behavior for every
      // home that predates this UI. UNKNOWN MUST NOT PRODUCE MISSING.
      //
      // A Home Fact can answer some of these exactly (homeFactCriteria.js:
      // Garage from type and spaces (with the buyer's qualifier), No Garage, No Basement,
      // Finished / Walkout basement, laundry floor,
      // First-Floor Primary, No HOA, Central Air). The buyer's own Yes / No always wins;
      // otherwise the fact answers; otherwise Unknown. The fact is read here,
      // never copied into anyone's checks.
      //
      // A buyer's own typed priority stored as `rating` (isYesNoCriterion) is
      // answered here too. A 1–5 rating it may hold from before keeps its score
      // until the buyer answers Yes or No (criterionAnswerPatch replaces it),
      // in the same order the SQL Compare scorer reads ratings, then checks.
      const legacyRating = item.kind === 'rating' ? home.ratings?.[ns] : undefined;
      if (typeof legacyRating === 'number' && legacyRating > 0) { push(ns, item.label, tier, true, legacyRating / 5, legacyRating >= 3, `${legacyRating}/5`, true, 'earlier_rating'); return; }
      const answer = resolveCriterionAnswer(home, ns, checks, factContext);
      const source = answer.source === 'home_facts' ? 'home_facts' : undefined;
      if (answer.value === true) { push(ns, item.label, tier, true, 1, true, answerDetail(ns, true, answer.source, home, priorities), true, source); return; }
      if (answer.value === 'no') { push(ns, item.label, tier, true, 0, false, answerDetail(ns, false, answer.source, home, priorities), true, source); return; }
      notEvaluated(ns, item.label, tier, true);
    });
  });

  // Package 6: each confirmed destination with a maximum drive time is its own
  // Important criterion, computed here and never stored. Known minutes within
  // the limit meet it; over the limit misses it; anything else is Unknown.
  destinationResults.forEach((item) => {
    if (item.status === 'met' || item.status === 'not_met') {
      const met = item.status === 'met';
      push(item.key, item.label, 'important', true, met ? 1 : 0, met, `${item.minutes} min · limit ${item.limit} min`, true);
    } else push(item.key, item.label, 'important', false, null, null, item.status === 'pending' ? 'Calculating drive time' : 'Drive time unavailable', true);
  });

  if (!all.length) return null; // nothing selected at all — genuinely nothing to show

  const evaluated = all.filter((c) => c.evaluated);
  const selectedCount = all.length;
  const evaluatedCount = evaluated.length;

  // Neutral is deliberately evaluated but unscored in V1: it is displayed and no
  // longer counted Unknown, yet cannot be coerced into either a pass or a failure.
  const scorable = evaluated.filter((c) => typeof c.score === 'number');
  const totalWeight = scorable.reduce((s, c) => s + TIER_META[c.tier].weight, 0);
  const weightedSum = scorable.reduce((s, c) => s + c.score * TIER_META[c.tier].weight, 0);
  const pct = scorable.length > 0 && totalWeight > 0 ? Math.round((weightedSum / totalWeight) * 100) : null;

  const mustAll = all.filter((c) => c.tier === 'must');
  const mustEvaluated = mustAll.filter((c) => c.evaluated);

  const missing = evaluated.filter((c) => c.objective && c.met === false && (c.tier === 'must' || c.tier === 'important')).sort((a, b) => TIER_META[b.tier].weight - TIER_META[a.tier].weight);
  const satisfied = evaluated.filter((c) => c.objective && c.met === true && (c.tier === 'must' || c.tier === 'important')).sort((a, b) => TIER_META[b.tier].weight - TIER_META[a.tier].weight);

  return {
    pct,
    selectedCount,
    evaluatedCount,
    mustTotal: mustAll.length,
    mustEvaluated: mustEvaluated.length,
    mustMet: mustEvaluated.filter((c) => c.met).length,
    missing,
    satisfied,
    criteria: evaluated,
    // Every selected priority, evaluated or not — additive, for consumers (like
    // Compare) that need to show "Not evaluated yet" rows rather than only the
    // evaluated subset `criteria` exposes. Never a second scoring path — same `all`
    // array the percentage itself is derived from.
    allSelected: all,
  };
}

// Phase 3 Home Card summary: matches/missing/not-confirmed across ALL tiers
// (Must Have, Important, and Nice to Have), sorted by importance, for the
// dedicated card tradeoff display. Distinct from the existing `missing`/
// `satisfied` arrays on the Match result (deliberately restricted to must/
// important for the compact "fulfilled criteria" line elsewhere) — this
// reuses the exact same `allSelected` computation underneath; there is no
// second scoring path. UNKNOWN criteria always land in notConfirmed, never
// missing — this only ever reads computeMatch's own evaluated/met flags.
export function summarizeForCard(match) {
  if (!match) return { matches: [], missing: [], notConfirmed: [], preTourUnknown: [], afterTour: [] };
  const tierRank = { must: 0, important: 1, nice: 2, dontcare: 3 };
  const byTier = (a, b) => (tierRank[a.tier] ?? 3) - (tierRank[b.tier] ?? 3);
  const notConfirmed = match.allSelected.filter((c) => !c.evaluated).sort(byTier);
  const afterTour = notConfirmed.filter((criterion) => {
    const separator = criterion.key.indexOf(':');
    return separator > 0 && isExperientialCriterion(criterion.key.slice(0, separator), criterion.label);
  });
  const afterTourKeys = new Set(afterTour.map((criterion) => criterion.key));
  return {
    matches: match.allSelected.filter((c) => c.evaluated && c.met).sort(byTier),
    missing: match.allSelected.filter((c) => c.evaluated && c.met === false).sort(byTier),
    notConfirmed,
    preTourUnknown: notConfirmed.filter((criterion) => !afterTourKeys.has(criterion.key)),
    afterTour,
  };
}

// The Homes card derives its complete Must Have list and its Matches / Doesn't
// match / Unknown breakdown of every selected criterion from the canonical,
// participant-owned Match result. No counts are stored.
export function selectHomeCardCriteria(match) {
  if (!match) return { mustHaves: [], criteriaSummary: null };
  // One entry per criterion key, in computeMatch's order (allSelected never
  // repeats a key; this only guards the card against a malformed result).
  const seen = new Set();
  const source = (match.allSelected || []).filter((criterion) => !seen.has(criterion.key) && seen.add(criterion.key));
  const indexed = source.map((criterion, order) => ({ criterion, order }));
  const stateRank = (criterion) => criterion.evaluated ? (criterion.met === false ? 0 : 2) : 1;
  // Every Must Have, whatever its category (location, features, exterior, a
  // custom priority, a baseline like budget, or an after-tour criterion) — the
  // same set mustHaveStatus, Home Detail, and the "No Must-Haves missing" filter
  // read. No preview limit: the card lists them all (misses first, then
  // unknown, then met or neutral), so it grows with the buyer's own list.
  const mustHaves = indexed
    .filter(({ criterion }) => criterion.tier === 'must')
    .sort((a, b) => stateRank(a.criterion) - stateRank(b.criterion) || a.order - b.order)
    .map(({ criterion }) => criterion);

  // The Matches / Doesn't match / Unknown breakdown covers EVERY selected
  // criterion in this participant's own computeMatch result, Must Haves
  // included (they appear in the list above too, by design), ordered Must Have,
  // Important, Nice to Have, then Match's own order.
  const tierRank = { must: 0, important: 1, nice: 2, dontcare: 3 };
  const all = indexed
    .sort((a, b) => (tierRank[a.criterion.tier] ?? 3) - (tierRank[b.criterion.tier] ?? 3) || a.order - b.order)
    .map(({ criterion }) => criterion);

  const matches = all.filter((criterion) => criterion.evaluated && criterion.met === true);
  const mismatches = all.filter((criterion) => criterion.evaluated && criterion.met === false);
  // Unknown is never a mismatch: an unevaluated criterion is only ever here.
  const unknown = all.filter((criterion) => !criterion.evaluated);
  // A neutral tour response is evaluated but deliberately neither a match nor a
  // miss (see computeMatch). It is reported as its own group, never folded into
  // any of the three, so total = matches + mismatches + unknown + neutral.
  const neutral = all.filter((criterion) => criterion.evaluated && criterion.met === null);

  return {
    mustHaves,
    criteriaSummary: {
      total: all.length,
      evaluated: matches.length + mismatches.length,
      matches,
      mismatches,
      unknown,
      neutral,
    },
  };
}

// The name a participant sees for a criterion on every surface (card, Home
// Detail, Compare): the display label for a category criterion, the evaluated
// label otherwise (e.g. "Within budget").
export function criterionLabel(criterion) {
  const separator = criterion?.key?.indexOf(':') ?? -1;
  return separator > 0 ? criterionDisplayLabel(criterion.key.slice(0, separator), criterion.label) : criterion?.label;
}

// The one canonical reading of a home's Must Haves, shared by My Homes' "No
// Must-Haves missing" filter, Home Detail's Match panel, and matchFactualSummary.
// Only a CONFIRMED miss (evaluated, met === false) is missing. Unknown is not
// failure, and a neutral tour response is evaluated but neither met nor missed.
export function mustHaveStatus(match) {
  const all = (match?.allSelected || []).filter((criterion) => criterion.tier === 'must');
  return {
    all,
    total: all.length,
    met: all.filter((criterion) => criterion.evaluated && criterion.met === true).length,
    missed: all.filter((criterion) => criterion.evaluated && criterion.met === false).length,
    neutral: all.filter((criterion) => criterion.evaluated && criterion.met === null).length,
    unknown: all.filter((criterion) => !criterion.evaluated).length,
  };
}

export function hasNoMustHaveMisses(match) {
  return mustHaveStatus(match).missed === 0;
}

// Home Detail's concise hero summary — a deterministic sentence built only
// from computeMatch's own aggregate counts (mustTotal/mustEvaluated/mustMet,
// allSelected), never a qualitative/emotional claim like "Excellent fit for
// your family." A missing Must-Have is always reported, never smoothed over
// by a positive percentage; an unevaluated Must-Have is reported as unknown,
// never silently treated as met. No second scoring path — this only reads
// values computeMatch already produced.
export function matchFactualSummary(match) {
  if (!match || match.pct == null) return null;

  // Confirmed misses only (see mustHaveStatus): a neutral tour response is
  // evaluated but is not a miss, so it must never be reported as "missing".
  const { missed: mustMissing, unknown: mustUnknown } = mustHaveStatus(match);
  let mustClause = null;
  if (match.mustTotal > 0) {
    if (mustMissing > 0) mustClause = `${mustMissing} Must-Have${mustMissing > 1 ? 's' : ''} missing`;
    else if (mustUnknown > 0) mustClause = `${mustUnknown} Must-Have${mustUnknown > 1 ? 's' : ''} still unknown`;
    else mustClause = 'All Must-Haves met';
  }

  const important = match.allSelected.filter((c) => c.tier === 'important');
  const importantEvaluated = important.filter((c) => c.evaluated);
  const importantMet = importantEvaluated.filter((c) => c.met).length;
  const importantMissed = importantEvaluated.filter((c) => c.met === false).length;
  let importantSentence = null;
  if (importantEvaluated.length > 0) {
    importantSentence = `${importantMet} of ${importantEvaluated.length} Important preference${importantEvaluated.length > 1 ? 's' : ''} match.`
      + (importantMissed > 0 ? ` ${importantMissed} doesn't match.` : '');
  }

  return { mustClause, importantSentence };
}

export function matchColor(pct) {
  if (pct === null || pct === undefined) return 'var(--ink-soft)';
  if (pct >= 80) return 'var(--moss)';
  if (pct >= 60) return 'var(--flh-color-warning)';
  return 'var(--negative)';
}

export function matchTint(pct) {
  if (pct === null || pct === undefined) return 'var(--flh-color-unknown-soft)';
  if (pct >= 80) return 'var(--flh-color-positive-soft)';
  if (pct >= 60) return 'var(--flh-color-warning-soft)';
  return 'var(--flh-color-negative-soft)';
}
