// Suggested Match answers from listing text a buyer pasted. Pure: no network,
// no storage. Nothing here writes an answer; a buyer confirms each suggestion
// (applyListingAnswer) before it becomes their own Yes or No.
//
// Two steps:
//   1. classifyListingText(text) reads the text once, independent of anyone's
//      priorities, and returns the explicit evidence it found per concept
//      ("fireplace": yes / no, with the sentence that says so). This is listing
//      evidence, so it can be kept on the shared import snapshot.
//   2. suggestListingAnswers(text, priorities, checks) maps that evidence onto
//      the viewing buyer's own selected check criteria, under exactly the key
//      Match reads, and leaves out anything they already answered.
//
// The text decides only when it is explicit. Per sentence:
//   - affirmative ("Private in-ground pool")        → suggest Yes
//   - explicit negation ("No fireplace", "Does not
//     have a finished basement", "Unfenced yard")   → suggest No
//   - hedged, hypothetical or optional ("Room for a
//     pool", "Optional first-floor guest suite",
//     "Decorative fireplace only", "Partially
//     fenced")                                      → nothing (Unknown)
//   - shared or community ("Community pool")         → nothing (Unknown)
//   - Yes and No both stated                         → nothing (conflict)
// A concept the text never mentions is Unknown, never No.

import { foldLegacyCheckAliases, getItemlistCategories, isExperientialCriterion } from './constants.js';
import { SHARED_BOOLEAN_FACT_FIELDS, visibleOrderedItems } from './matching.js';
import { countyRecordContext } from './listingContext.js';
import { captureFamily, recordGarage, recordStories } from './evidenceConflicts.js';
import { evidenceForAddress, evidenceView, quote as evidenceQuote } from './propertyEvidence.js';
import { garagePreferenceOf, homeFactAnswer, homeFactContext } from './homeFactCriteria.js';
import { labeledFeatureEvidence, listingReadingText, mergeFeatureEvidence, proseReadingText } from './listingExtraction.js';

const FLOOR1 = '(?:first|1st|main|ground|entry)[ -]?(?:floor|level)';
const UPPER = '(?:second|2nd|upper)[ -]?(?:floor|level)';
// "basement" naming a room or unit in it, not the basement itself.
const NOT_BASEMENT_ITSELF = '(?![ -](?:bedroom|bath|bathroom|apartment|unit|entrance|access|door|window|stairs|storage|laundry))';
const BASEMENT = `(?:basement|lower[ -]level)${NOT_BASEMENT_ITSELF}`;
const PRIMARY = "(?:primary|master|owner'?s?)(?: bed(?:room)?| suite| retreat| bedroom suite)?";
// Up to a few words between a room and its floor ("primary suite with private
// bath on the main level"), never across "and" ("primary suite and laundry on
// the main level" doesn't place the suite).
const GAP = '(?:(?!\\band\\b)[^.,;\\n]){0,40}?';
const BEDROOM = '(?:bedroom(?: suite)?|guest (?:bed)?room|guest suite)s?';
const YARD = '(?:back ?yard|yard|rear yard|front yard|side yard|lot)';
const LAUNDRY = '\\blaundry(?: room| area| closet)?(?: is)?(?: located)?';
const ELSEWHERE = `(?:basement|lower[ -]level|${UPPER}|upstairs)`;
const rx = (source) => new RegExp(source, 'i');

// Each concept: `yes` patterns state it; `no` patterns state its absence
// outright; `mention` is any reference, used to read a negation right before it
// ("no pool", "does not have a finished basement"). `shareable` concepts can be
// a community amenity, so community / shared wording makes them Unknown.
export const LISTING_TEXT_CONCEPTS = Object.freeze({
  fireplace: { yesLabel: 'Fireplace', noLabel: 'No fireplace', shareable: true,
    yes: [/\bfireplaces?\b/i], mention: /\bfireplaces?\b/i, blockers: [/\boutdoor\b/i] },
  centralAir: { yesLabel: 'Central air', noLabel: 'No central air',
    yes: [/\bcentral (?:air|a\/?c|air conditioning|cooling)\b/i],
    no: [/\bwindow (?:a\/?c )?units? only\b/i],
    mention: /\b(?:central (?:air|a\/?c|air conditioning|cooling)|air conditioning|a\/c)\b/i },
  homeOffice: { yesLabel: 'Home office', noLabel: 'No home office',
    yes: [/\bhome office\b/i, /\b(?:dedicated|private|separate) (?:home )?(?:office|study)\b/i],
    mention: /\b(?:home office|office|study)\b/i, blockers: [/\bflex\b/i, /\bused as\b/i] },
  primaryEnsuite: { yesLabel: 'Primary ensuite', noLabel: 'No primary ensuite',
    yes: [/\b(?:primary|master|owner'?s?)\b[^.,;\n]{0,40}?\b(?:en[ -]?suite|private (?:full )?bath(?:room)?|attached (?:full )?bath(?:room)?)\b/i],
    mention: /\ben[ -]?suite\b/i, blockers: [/\bjack[ -]and[ -]jill\b/i, /\bshared bath/i, /\bhall bath/i] },
  firstFloorLaundry: { yesLabel: 'First-floor laundry', noLabel: 'Laundry not on the first floor', shareable: true,
    yes: [rx(`\\b${FLOOR1} laundry\\b`), rx(`${LAUNDRY} on (?:the )?${FLOOR1}\\b`)],
    no: [rx(`${LAUNDRY} (?:in|on) (?:the )?${ELSEWHERE}\\b`), rx(`\\b${ELSEWHERE} laundry\\b`)],
    mention: rx(`\\b${FLOOR1} laundry\\b`) },
  secondFloorLaundry: { yesLabel: 'Second-floor laundry', noLabel: 'No second-floor laundry', shareable: true,
    yes: [rx(`\\b(?:${UPPER}|upstairs) laundry\\b`), rx(`${LAUNDRY} (?:on (?:the )?${UPPER}|upstairs)\\b`)],
    mention: rx(`\\b(?:${UPPER}|upstairs) laundry\\b`) },
  firstFloorBedroom: { yesLabel: 'Bedroom on the main level', noLabel: 'No bedroom on the main level',
    yes: [rx(`\\b${BEDROOM}${GAP} on (?:the )?${FLOOR1}\\b`), rx(`\\b${FLOOR1} ${BEDROOM}\\b`),
      rx(`\\b${PRIMARY}${GAP} on (?:the )?${FLOOR1}\\b`), rx(`\\b${FLOOR1} ${PRIMARY}\\b`)],
    no: [rx(`\\ball(?: \\w+)? bedrooms(?: are)? (?:located )?(?:upstairs|on (?:the )?${UPPER})\\b`)],
    mention: rx(`\\b${FLOOR1} ${BEDROOM}\\b`), blockers: [/\bflex\b/i, /\bused as\b/i] },
  firstFloorPrimary: { yesLabel: 'Primary bedroom on the main level', noLabel: 'Primary bedroom not on the main level',
    yes: [rx(`\\b${PRIMARY}${GAP} on (?:the )?${FLOOR1}\\b`), rx(`\\b${FLOOR1} ${PRIMARY}\\b`)],
    no: [rx(`\\b${PRIMARY}(?: is)? (?:located )?(?:upstairs|on (?:the )?${UPPER})\\b`),
      rx(`\\ball(?: \\w+)? bedrooms(?: are)? (?:located )?(?:upstairs|on (?:the )?${UPPER})\\b`)],
    mention: rx(`\\b${FLOOR1} ${PRIMARY}\\b`) },
  guestBedroom: { yesLabel: 'Guest bedroom', noLabel: 'No guest bedroom',
    yes: [/\bguest (?:bed)?room\b/i, /\bguest suite\b/i], mention: /\bguest (?:bed)?room\b|\bguest suite\b/i,
    blockers: [/\bflex\b/i, /\bused as\b/i] },
  guestSuite: { yesLabel: 'Guest or in-law suite', noLabel: 'No guest or in-law suite',
    yes: [/\bguest suite\b/i, /\b(?:mother[ -])?in[ -]law (?:suite|apartment|quarters|unit)\b/i, /\bguest (?:quarters|apartment)\b/i],
    mention: /\bguest suite\b|\bin[ -]law (?:suite|apartment|quarters|unit)\b/i, blockers: [/\bflex\b/i, /\bused as\b/i] },
  finishedBasement: { yesLabel: 'Finished basement', noLabel: 'Basement not finished',
    yes: [/\bfinished (?:basement|lower[ -]level)\b/i, /\bbasement(?: is)? (?:fully |completely )?finished\b/i, /\bfinished walk[ -]?out (?:basement|lower[ -]level)\b/i],
    no: [/\bunfinished (?:basement|lower[ -]level)\b/i, /\bbasement(?: is)? unfinished\b/i, /\bbasement (?:is not|isn't|is not yet|isn't yet) finished\b/i],
    mention: rx(`\\b(?:finished )?${BASEMENT}`), blockers: [/\bcrawl ?space\b/i] },
  walkoutBasement: { yesLabel: 'Walkout basement', noLabel: 'No walkout basement',
    yes: [/\bwalk[ -]?out (?:basement|lower[ -]level)\b/i, /\b(?:basement|lower[ -]level)[^.,;\n]{0,30}\bwalks? out\b/i,
      /\bbasement[^.,;\n]{0,35}\b(?:exterior (?:door|entrance|egress)|separate (?:exterior )?entrance)\b/i],
    mention: rx(`\\bwalk[ -]?out\\b|\\b${BASEMENT}`), blockers: [/\bcrawl ?space\b/i] },
  basement: { yesLabel: 'Basement', noLabel: 'No basement',
    yes: [rx(`\\bbasement${NOT_BASEMENT_ITSELF}`)], mention: rx(`\\bbasement${NOT_BASEMENT_ITSELF}`),
    blockers: [/\bcrawl ?space\b/i, /\bunit\b/i, /\bapartment\b/i, /\bstorage\b/i] },
  walkInPantry: { yesLabel: 'Walk-in pantry', noLabel: 'No pantry',
    yes: [/\bwalk[ -]?in pantry\b/i], mention: /\bpantry\b/i },
  pantry: { yesLabel: 'Pantry', noLabel: 'No pantry',
    yes: [/\b(?:walk[ -]?in|kitchen|butler'?s?) pantry\b/i], mention: /\bpantry\b/i },
  mudroom: { yesLabel: 'Mudroom', noLabel: 'No mudroom', yes: [/\bmud ?room\b/i], mention: /\bmud ?room\b/i },
  walkInCloset: { yesLabel: 'Walk-in closet', noLabel: 'No walk-in closet',
    yes: [/\bwalk[ -]?in closets?\b/i], mention: /\bwalk[ -]?in closets?\b/i },
  dishwasher: { yesLabel: 'Dishwasher', noLabel: 'No dishwasher',
    yes: [/\bdishwasher\b/i], no: [/\bdishwasher(?: is)? (?:not included|excluded)\b/i], mention: /\bdishwasher\b/i },
  additionalLivingSpace: { yesLabel: 'Additional living space', noLabel: 'No additional living space',
    yes: [/\b(?:bonus|family|recreation|rec) room\b/i, /\bsecond living (?:room|area|space)\b/i],
    no: [/\bno additional living space\b/i], mention: /\badditional living space\b/i },
  separateUtilities: { yesLabel: 'Separately metered utilities', noLabel: 'Utilities not separately metered',
    yes: [/\b(?:separately metered utilities|separate utility meters|tenants? pay(?:s)? (?:their )?own utilities)\b/i],
    no: [/\butilities (?:are )?not separately metered\b/i] },
  patioDeck: { yesLabel: 'Patio or deck', noLabel: 'No patio or deck', shareable: true,
    yes: [/\b(?:deck|patio|terrace)s?\b/i], mention: /\b(?:deck|patio|terrace|outdoor space)s?\b/i,
    blockers: [/\bpatio (?:doors?|slider|home|furniture)\b/i] },
  pool: { yesLabel: 'Private pool', noLabel: 'No pool', shareable: true,
    // A bare "pool" is often a community amenity, so Yes needs it to be the home's own.
    yes: [/\b(?:private|in-?ground|above-?ground|backyard|heated|salt-?water|plunge|own) (?:swimming )?pool\b/i],
    mention: /\b(?:swimming )?pool\b(?! table| hall)/i, blockers: [/\bpool table\b/i, /\bcar ?pool\b/i] },
  fencedYard: { yesLabel: 'Fenced yard', noLabel: 'Yard not fenced', shareable: true,
    yes: [rx(`\\b(?:(?:fully|completely|entirely|privacy)[ -])?fenced(?:[ -]in)? ${YARD}\\b`), rx(`\\b${YARD}(?: is)? (?:fully |completely |entirely )?fenced\\b`)],
    no: [/\bunfenced\b/i, /\b(?:back ?yard|yard)(?: is)? not fenced\b/i],
    mention: /\bfenc(?:e|ed|ing)\b/i, blockers: [/\b(?:invisible|electric|underground|wireless) (?:pet )?fenc/i] },
  privacyFence: { yesLabel: 'Privacy fence', noLabel: 'No privacy fence', shareable: true,
    yes: [/\bprivacy[ -]fenc(?:e|ed|ing)\b/i], mention: /\bprivacy[ -]fenc(?:e|ed|ing)\b/i },
  attachedGarage: { yesLabel: 'Attached garage', noLabel: 'No attached garage',
    yes: [/\battached (?:\d[ -]car )?garage\b/i, /\b\d[ -]car attached garage\b/i], no: [/\bdetached garage only\b/i],
    mention: /\bgarage\b(?! door| opener| sale)/i },
  driveway: { yesLabel: 'Driveway or off-street parking', noLabel: 'Street parking only',
    yes: [/\bdriveway\b/i, /\b(?:private|assigned|deeded|dedicated) off[ -]street parking\b/i],
    no: [/\bstreet parking only\b/i, /\bonly street parking\b/i], mention: /\bdriveway\b|\boff[ -]street parking\b/i },
  parking: { yesLabel: 'Parking included', noLabel: 'No parking',
    yes: [/\b(?:included|assigned|on[ -]?site|deeded|reserved|dedicated|covered) parking\b/i, /\bparking (?:is )?included\b/i],
    mention: /\bparking\b/i, blockers: [/\bnearby\b/i] },
  elevator: { yesLabel: 'Elevator', noLabel: 'No elevator (walk-up)',
    yes: [/\belevators?\b/i], no: [/\bwalk[ -]?up\b/i], mention: /\belevators?\b/i },
});

// Which concept answers a selected criterion. Labels are compared without case,
// so the current canonical label ('Fenced yard'), its older purchase alias
// ('Fenced Yard') and the rental / investment catalog label all map to the same
// concept; the suggestion is keyed by the label the buyer actually selected.
// `invert` turns the concept's answer around ('Unfenced Yard').
const CRITERION_CONCEPTS = Object.freeze({
  features: {
    fireplace: 'fireplace', 'central air': 'centralAir', 'home office': 'homeOffice', 'primary ensuite': 'primaryEnsuite',
    'first-floor laundry': 'firstFloorLaundry', 'second-floor laundry': 'secondFloorLaundry',
    'first-floor bedroom': 'firstFloorBedroom', 'first-floor primary': 'firstFloorPrimary',
    'guest bedroom': 'guestBedroom', 'guest / in-law suite': 'guestSuite', 'guest suite': 'guestSuite',
    'finished basement': 'finishedBasement', 'walkout basement': 'walkoutBasement', basement: 'basement',
    'walk-in pantry': 'walkInPantry', pantry: 'pantry', mudroom: 'mudroom', 'walk-in closet': 'walkInCloset',
    dishwasher: 'dishwasher', 'additional living space': 'additionalLivingSpace', 'separate utilities': 'separateUtilities',
  },
  exterior: {
    'patio / deck': 'patioDeck', 'patio / deck / outdoor living': 'patioDeck', pool: 'pool',
    'fenced yard': 'fencedYard', 'privacy fencing': 'privacyFence', 'unfenced yard': { concept: 'fencedYard', invert: true },
    'attached garage': 'attachedGarage', 'driveway / off-street parking': 'driveway', parking: 'parking', elevator: 'elevator',
  },
});

export function criterionConcept(categoryKey, label) {
  const entry = CRITERION_CONCEPTS[categoryKey]?.[String(label || '').trim().toLowerCase()];
  if (!entry) return null;
  return typeof entry === 'string' ? { concept: entry, invert: false } : entry;
}

/* -------------------------------- Reading text ------------------------------- */

// Wording that makes a statement hypothetical, optional, uncertain, partial,
// past, or not functional. Any of it near a mention leaves that mention Unknown.
const HEDGE = /\b(?:could|would|might|may (?:be|have|need|include|require|not)|can be|can accommodate|possible|possibly|possibility|potential(?:ly)?|option(?:al|s)?|opportunity|room for|space for|ready for|plans? (?:for|to)|planned|proposed|future|imagine|envision|dream|bring your|make it your own|if desired|with approval|subject to|allowed|permitted|buyer to verify|verify|unverified|reportedly|believed|appears?|seems?|as[ -]is|decorative|non[ -]?functional|inoperable|non[ -]?working|sealed|faux|cosmetic|partial(?:ly)?|partly|semi[ -]|rough(?:ed)?[ -]in|stubbed|plumbed for|pre[ -]?wired for|hook[ -]?ups?|convert(?:ed|ible)?|conversion|former(?:ly)?|previously|used to|removed|originally|once (?:had|was|were|housed)|filled[ -]in|torn out|demolished|was (?:converted|enclosed)|virtual(?:ly)? staged|rendering|flex)\b|\b(?:fireplace|pool|fence|deck|patio|basement|office|laundry|bath(?:room)?)[ -]ready\b/i;
// Community or shared wording: the amenity may not be the home's own. Amenity
// words reach across the whole sentence ("Amenities: clubhouse, heated pool");
// proximity words only within their own clause ("Quiet neighborhood, fenced
// yard" still says the yard is fenced).
const SHARED = /\b(?:community|shared|common area|subdivision|hoa|association|clubhouse|amenit(?:y|ies)|residents?|complex)\b/i;
const NEARBY = /\b(?:neighborhood|nearby|access to|walk(?:ing)? (?:distance )?to|close to|steps (?:from|to|away)|across the street|down the street|minutes? (?:from|to|away))\b/i;
const NEGATION = /\b(?:no|not|never|without|lacks?|lacking|none|nor|neither)\b|n't\b/i;
// A negation that governs the mention right after it: "no fireplace", "does not
// have a finished basement", "without a fenced yard". Only connecting words may
// sit between them, so "no carpet in the basement" is not "no basement".
const FILLER = "(?:a|an|any|the|have|has|had|include|includes|included|feature|features|offer|offers|come|comes|with|there|is|are|been|real|actual|working|functional|dedicated|separate|private|true|its|own|primary|master|owner'?s?)";
const TIGHT_NEGATION = new RegExp(`(?:\\bno longer(?:\\s+(?:has|have|had|includes?|features?|offers?))?|\\bno|\\bnot|n't|\\bwithout|\\blacks?|\\blacking|\\bnever|\\bnor)(?:\\s+${FILLER})*\\s+$`, 'i');
// "Fireplace: none", "Pool - no", "Fireplaces: 0".
const TRAILING_NEGATION = /^\s*(?:[:\-–—]\s*)?(?:none|no|n\/a|not included|not available|0)\b/i;
// Contrast words end the reach of a negation or hedge ("No HOA, but a private pool").
const SCOPE_BREAK = /\b(?:but|however|although|though|whereas|while|except)\b/i;
const CLAUSE_BREAK = /[,:()–—]|\s-\s/;

function sentenceScopes(text) {
  return String(text || '')
    .split(/\n+|(?<=[.!?])\s+|[;•·|]/)
    .flatMap((sentence) => sentence.split(SCOPE_BREAK))
    .map((scope) => scope.trim())
    .filter(Boolean);
}

// The rest of the clause a match sits in ("Fireplace is decorative only"), and
// the part of its clause before it.
function clauseBefore(scope, start) {
  const before = scope.slice(0, start);
  const parts = before.split(new RegExp(CLAUSE_BREAK.source, 'g'));
  return parts[parts.length - 1];
}

function clauseAfter(scope, end) {
  const rest = scope.slice(end);
  // A labelled value belongs to its label ("Fireplace: Decorative",
  // "Basement features: Buyer to verify"), so the colon does not end the clause.
  const label = rest.match(/^(?:\s+(?:features?|type|description|details))?\s*:\s*/i);
  const tail = label ? rest.slice(label[0].length) : rest;
  const cut = tail.search(CLAUSE_BREAK);
  return (label ? label[0] : '') + (cut < 0 ? tail : tail.slice(0, cut));
}

function matches(pattern, scope) {
  const global = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
  return [...scope.matchAll(global)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}

// Is a mention at [start, end) made uncertain by its surroundings? The text
// before it anywhere in the scope, or after it in the same clause.
function hedged(scope, { start, end }, rule) {
  const before = scope.slice(0, start);
  const after = clauseAfter(scope, end);
  const around = `${clauseBefore(scope, start)}${scope.slice(start, end)}${after}`;
  // A rule whose own wording is a qualifier ("partially finished basement")
  // still rejects hedges around it, just not inside the matched words.
  if (HEDGE.test(before) || HEDGE.test(after) || (!rule.allowHedgeInMatch && HEDGE.test(scope.slice(start, end)))) return true;
  if (rule.shareable && (SHARED.test(before) || SHARED.test(after) || NEARBY.test(clauseBefore(scope, start)) || NEARBY.test(after))) return true;
  return (rule.blockers || []).some((pattern) => pattern.test(around));
}

function readScope(scope, rule) {
  const found = { yes: false, no: false };
  for (const pattern of rule.no || []) {
    if (matches(pattern, scope).some((m) => !hedged(scope, m, rule))) found.no = true;
  }
  if (rule.mention) {
    for (const m of matches(rule.mention, scope)) {
      if (hedged(scope, m, rule)) continue;
      if (TIGHT_NEGATION.test(scope.slice(0, m.start)) || TRAILING_NEGATION.test(scope.slice(m.end))) found.no = true;
    }
  }
  for (const pattern of rule.yes) {
    for (const m of matches(pattern, scope)) {
      // Any negation earlier in the sentence, or later in the clause, makes the
      // statement unclear ("No HOA, finished basement"; "Fireplace does not work").
      if (NEGATION.test(scope.slice(0, m.start)) || NEGATION.test(clauseAfter(scope, m.end)) || TRAILING_NEGATION.test(scope.slice(m.end))) continue;
      if (hedged(scope, m, rule)) continue;
      found.yes = true;
    }
  }
  return found;
}

function excerpt(scope) {
  const text = scope.replace(/\s+/g, ' ').trim();
  return text.length > 200 ? `${text.slice(0, 197)}…` : text;
}

/**
 * Explicit evidence per concept, independent of anyone's priorities.
 * @returns {{ concept: string, answer: 'yes'|'no'|'conflict', evidence: string[] }[]}
 */
export function classifyListingText(text) {
  // Extraction v2: history, other homes, calculators, estimates and agent
  // details are set aside first; portal "Label: Value" lines are read by label
  // meaning and merged (a Yes and a No for one concept is a conflict).
  const reading = listingReadingText(text);
  const scopes = sentenceScopes(proseReadingText(text));
  const prose = Object.entries(LISTING_TEXT_CONCEPTS).map(([concept, rule]) => {
    const found = readRuleInScopes(scopes, rule);
    return found ? { concept, ...found } : null;
  }).filter(Boolean);
  const labeled = labeledFeatureEvidence(reading).filter((item) => LISTING_TEXT_CONCEPTS[item.concept]);
  const order = Object.keys(LISTING_TEXT_CONCEPTS);
  return mergeFeatureEvidence(prose, labeled).sort((a, b) => order.indexOf(a.concept) - order.indexOf(b.concept));
}

function readRuleInScopes(scopes, rule) {
  const yes = []; const no = [];
  for (const scope of scopes) {
    const found = readScope(scope, rule);
    if (found.yes && !found.no) yes.push(excerpt(scope));
    else if (found.no && !found.yes) no.push(excerpt(scope));
    else if (found.yes && found.no) { yes.push(excerpt(scope)); no.push(excerpt(scope)); }
  }
  if (!yes.length && !no.length) return null;
  const answer = yes.length && no.length ? 'conflict' : yes.length ? 'yes' : 'no';
  return { answer, evidence: [...new Set(answer === 'no' ? no : answer === 'yes' ? yes : [...yes, ...no])] };
}

/* ------------- Shared readers (used by listingTextHomeFacts.js) -------------- */
// The same sentence splitting, negation and hedge guards as the concepts above,
// for readers that suggest shared Home Facts instead of a buyer's own answers.

/** One rule ({ yes, no?, mention?, blockers?, shareable?, allowHedgeInMatch? }) read
 * across the text. @returns {{ answer: 'yes'|'no'|'conflict', evidence: string[] } | null} */
export function readListingRule(text, rule) {
  return readRuleInScopes(sentenceScopes(text), rule);
}

/** The text's sentence / clause scopes, as every reader here splits it. */
export function listingTextScopes(text) {
  return sentenceScopes(text);
}

/** Is the match at [start, end) of a scope negated or hedged? */
export function isUnclearMention(scope, start, end, rule = {}) {
  return NEGATION.test(scope.slice(0, start)) || NEGATION.test(clauseAfter(scope, end)) || hedged(scope, { start, end }, rule);
}

/** Hedged only (no negation check): for statements whose negation is the point ("No garage"). */
export function isHedgedMention(scope, start, end, rule = {}) {
  return hedged(scope, { start, end }, rule);
}

/** A scope as stored evidence (whitespace folded, at most 200 characters). */
export function listingEvidenceExcerpt(scope) {
  return excerpt(scope);
}

/* ------------------------------ Buyer suggestions ----------------------------- */

const PARKING_KEYS = new Set(['exterior:Parking', 'exterior:Driveway / Off-Street Parking']);

function stableId(parts) {
  let hash = 2166136261;
  for (const char of parts.join('|')) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
  return `listing-answer-${(hash >>> 0).toString(36)}`;
}

// A buyer's existing Yes or No under this key (or an older alias of it).
// Historical `false` is Unknown, exactly as Match reads it.
export function hasRecordedAnswer(checks, key, searchType) {
  const value = foldLegacyCheckAliases(checks || {}, searchType)[key];
  return value === true || value === 'no';
}

// The viewing buyer's selected criteria whose answer is a personal check:
// selected, check-kind, not in-person, not a shared home fact (Pets, Utilities,
// In-Unit Laundry), not Garage (scored from garage spaces), never a criterion
// the buyer typed themselves.
function personalCheckCriteria(priorities) {
  return getItemlistCategories(priorities?.searchType).flatMap((category) => visibleOrderedItems(category, priorities)
    .filter((item) => item.kind === 'check' && item.source !== 'custom' && !isExperientialCriterion(category.key, item.label))
    .map((item) => ({ categoryKey: category.key, label: item.label, key: `${category.key}:${item.label}` }))
    .filter(({ key }) => !SHARED_BOOLEAN_FACT_FIELDS[key] && key !== 'exterior:Garage'));
}

// One suggestion per selected, unanswered personal criterion the evidence
// speaks to. `evidence` maps a concept to { answer: 'yes'|'no', evidence: [sentence] }.
function suggestionsFromEvidence(evidence, priorities, checks = {}) {
  const suggestions = [];
  for (const criterion of personalCheckCriteria(priorities)) {
    const mapping = criterionConcept(criterion.categoryKey, criterion.label);
    const found = mapping && evidence.get(mapping.concept);
    if (!found || hasRecordedAnswer(checks, criterion.key, priorities.searchType)) continue;
    const yes = (found.answer === 'yes') !== mapping.invert;
    suggestions.push({
      id: stableId([criterion.key, yes ? 'yes' : 'no', found.evidence[0]]),
      key: criterion.key, categoryKey: criterion.categoryKey, label: criterion.label, concept: mapping.concept,
      answer: yes ? true : 'no', evidence: found.evidence[0],
      sourceType: 'listing_text', sourceProvider: 'user_paste',
    });
  }
  return suggestions;
}

/**
 * Possible answers for the viewing buyer from listing text pasted earlier,
 * read back from the saved snapshot (homes.listing_import.descriptionFeatures)
 * so nobody has to paste again after saving. Same rules as suggestListingAnswers:
 * only this buyer's selected, unanswered personal criteria; nothing is written.
 * The snapshot keeps one stated Yes / No per concept and never a conflict
 * (listingTextEvidence). Without the full text the garage/driveway check below
 * can't run, so a No is never offered for Parking from saved evidence.
 *
 * With `address` (the home's current address; Package 5b review), a feature is
 * read only when this property's own evidence states it: a capture that fits
 * the address (evidenceForAddress) holds the same concept with the same quote.
 * Text pasted for another property (the address was changed since) suggests
 * nothing, though its capture is kept. A legacy snapshot is read through its
 * own legacy captures, so it suggests exactly as before for its property.
 */
export function savedListingAnswers(listingImport, priorities, checks = {}, { address } = {}) {
  const features = Array.isArray(listingImport?.descriptionFeatures) ? listingImport.descriptionFeatures : [];
  if (!priorities || !features.length) return [];
  const stated = address === undefined ? null : quotedHere(listingImport, address);
  const evidence = new Map();
  for (const item of features) {
    if (item?.sourceProvider !== 'user_paste' || !LISTING_TEXT_CONCEPTS[item.concept]) continue;
    if (stated && !stated.has(`${item.concept}|${evidenceQuote(item.evidence)}`)) continue;
    if ((item.stated !== 'yes' && item.stated !== 'no') || typeof item.evidence !== 'string' || !item.evidence.trim()) continue;
    if (evidence.has(item.concept) && evidence.get(item.concept).answer !== item.stated) { evidence.set(item.concept, null); continue; }
    if (!evidence.has(item.concept)) evidence.set(item.concept, { answer: item.stated, evidence: [item.evidence] });
  }
  for (const [concept, value] of evidence) if (!value) evidence.delete(concept);
  return suggestionsFromEvidence(evidence, priorities, checks).filter((item) => !(PARKING_KEYS.has(item.key) && item.answer === 'no'));
}

// This property's evidence. A legacy snapshot that has since gained only
// attribution (no captures of its own) is still read through its legacy keys,
// as it was before any attribution was recorded; those captures carry the
// address the legacy import was for, so another property's never fit.
function evidenceHere(listingImport, address) {
  if (!listingImport || typeof listingImport !== 'object') return evidenceForAddress(null, address);
  if (!listingImport.evidence || evidenceView(listingImport).captures.length) return evidenceForAddress(listingImport, address);
  const { evidence: _attributionOnly, ...legacy } = listingImport;
  return evidenceForAddress(legacy, address);
}

// concept|quote for every quote this property's own captures hold.
function quotedHere(listingImport, address) {
  const out = new Set();
  for (const item of evidenceHere(listingImport, address).items) {
    for (const text of Object.values(item.quotesByCapture || {})) if (text) out.add(`${item.concept}|${text}`);
  }
  return out;
}

// A county-record feature of this property, as countyRecordContext reads it:
// true (it exists) or its kind as text; false or anything else says nothing.
// Read from a property-record capture that fits the address, fact by fact.
function recordFeatureHere(listingImport, address, key) {
  const evidence = evidenceHere(listingImport, address);
  const captures = new Map(evidence.captures.map((capture) => [capture.id, capture]));
  for (const item of evidence.items) {
    if (item.concept !== `listingFact:${key}`) continue;
    if (!(item.captureIds || []).some((id) => captureFamily(captures.get(id)) === 'record')) continue;
    if (item.value === true) return { type: null };
    if (typeof item.value === 'string' && item.value.trim()) return { type: item.value.trim() };
  }
  return null;
}

/**
 * Possible answers for the viewing buyer from the county record the RentCast
 * lookup returned when the home was added (Add Home V3, phase 3): only a
 * fireplace or pool the record says EXISTS, and only Yes. false or missing in
 * a county record says nothing, so it never suggests No. Same rules as the
 * text readers: this buyer's selected, unanswered personal criteria only, and
 * nothing is ever written.
 */
export function recordListingAnswers(listingImport, priorities, checks = {}, { address = null } = {}) {
  if (!priorities) return [];
  // Package 5b: with the home's address, each fact is read only from a
  // property record for this property (evidence that fits the address), on
  // its own: a record saved before the address changed says nothing, even
  // beside a later record for this property that states the other fact.
  const record = address
    ? { fireplace: recordFeatureHere(listingImport, address, 'fireplace'), pool: recordFeatureHere(listingImport, address, 'pool') }
    : countyRecordContext(listingImport);
  const evidence = new Map();
  if (record.fireplace) evidence.set('fireplace', { answer: 'yes', evidence: [`County records list a fireplace${record.fireplace.type ? ` (${record.fireplace.type})` : ''}.`] });
  if (record.pool) evidence.set('pool', { answer: 'yes', evidence: [`County records list a pool${record.pool.type ? ` (${record.pool.type})` : ''}.`] });
  if (!evidence.size) return [];
  return suggestionsFromEvidence(evidence, priorities, checks)
    .filter((item) => item.answer === true)
    .map((item) => ({ ...item, sourceType: 'county_record', sourceProvider: 'rentcast' }));
}

/**
 * Package 5b (spec §10): personal answers the property record suggests for
 * shared-fact criteria, offered to this member only and never written until
 * they answer. Each is an inferred suggestion:
 *  - Garage: the record lists a garage (flag or kind, never a carport) and
 *    gives no spaces or type FLH can read, offered only to a member whose
 *    garage preference is Any (attached / detached stay Unknown). Their Yes is
 *    their own checks['exterior:Garage'] = true; the SQL scorer already falls
 *    back to checks when garage spaces are empty, so both scorers agree.
 *  - First-Floor Primary: the record lists 1 story and the primary bedroom's
 *    floor is Unknown.
 * Never for a criterion the member already answered or didn't select, or one
 * a shared fact already answers.
 * @returns {{ id, key, categoryKey, label, concept, answer: true, evidence, sourceType: 'county_record', capturedAt }[]}
 */
export function recordPresenceAnswers(home, priorities, checks = {}) {
  if (!priorities || !home) return [];
  const selected = new Map(getItemlistCategories(priorities.searchType).flatMap((category) => visibleOrderedItems(category, priorities)
    .filter((item) => item.kind === 'check' && item.source !== 'custom')
    .map((item) => [`${category.key}:${item.label}`, { categoryKey: category.key, label: item.label }])));
  const context = homeFactContext(priorities);
  const out = [];
  const offer = (key, concept, evidence, capture) => {
    const criterion = selected.get(key);
    if (!criterion || hasRecordedAnswer(checks, key, priorities.searchType)) return;
    if (homeFactAnswer(home, key, context) !== undefined) return;
    out.push({
      id: stableId([key, 'yes', evidence]), key, categoryKey: criterion.categoryKey, label: criterion.label, concept,
      answer: true, evidence, sourceType: 'county_record', sourceProvider: 'rentcast',
      capturedAt: capture?.capturedAt || capture?.addedAt || null,
    });
  };
  const garage = recordGarage(home);
  const garageUnknown = isBlankText(home.garageSpaces) && isBlankText(home.garageType);
  if (garage && garageUnknown && garagePreferenceOf(priorities) === 'any') {
    offer('exterior:Garage', 'garage', `The property record lists a garage${typeof garage.value === 'string' && garage.value.toLowerCase() !== 'garage' ? ` (${garage.value})` : ''}.`, garage.capture);
  }
  const stories = recordStories(home);
  if (stories?.stories === 1 && isBlankText(home.primaryBedroomLocation)) {
    offer('features:First-Floor Primary', 'firstFloorPrimary', 'The property record lists 1 story, so every bedroom would be on the main floor.', stories.capture);
  }
  return out;
}

const isBlankText = (value) => value === null || value === undefined || String(value).trim() === '';

/**
 * Suggested answers for the viewing buyer. Never includes a criterion they
 * already answered, didn't select, or that Match reads from a shared fact.
 * @returns {{ id, key, categoryKey, label, concept, answer: true|'no', evidence: string,
 *   sourceType: 'listing_text', sourceProvider: 'user_paste' }[]}
 */
export function suggestListingAnswers(text, priorities, checks = {}) {
  if (!priorities || !String(text || '').trim()) return [];
  const evidence = new Map(classifyListingText(text).filter((item) => item.answer !== 'conflict').map((item) => [item.concept, item]));
  const suggestions = suggestionsFromEvidence(evidence, priorities, checks);
  // A garage or driveway is parking: text that mentions one never suggests No
  // for Parking or Off-street parking ("2-car garage. Street parking only.").
  const hasParkingStructure = sentenceScopes(text).some((scope) => (/\bgarage\b/i.test(scope) && !/\b(?:no|without(?: a)?) garage\b/i.test(scope))
    || (/\bdriveway\b/i.test(scope) && !/\b(?:no|without(?: a)?) driveway\b/i.test(scope)));
  return suggestions.filter((item) => !(hasParkingStructure && PARKING_KEYS.has(item.key) && item.answer === 'no'));
}

/**
 * The buyer confirmed a suggestion: their own checks with that answer, or the
 * same checks unchanged when they already hold an answer for it. Only this
 * buyer's checks object is read or returned; nothing else is touched.
 */
export function applyListingAnswer(checks, suggestion, searchType) {
  const current = checks || {};
  if (!suggestion?.key || (suggestion.answer !== true && suggestion.answer !== 'no')) return current;
  if (hasRecordedAnswer(current, suggestion.key, searchType)) return current;
  return { ...current, [suggestion.key]: suggestion.answer };
}

// Undo a confirmation made in this session: only while the answer is still the
// one the suggestion wrote, so a later change by the buyer is never reverted.
export function undoListingAnswer(checks, suggestion) {
  const current = checks || {};
  if (!suggestion?.key || current[suggestion.key] !== suggestion.answer) return current;
  const next = { ...current };
  delete next[suggestion.key];
  return next;
}

/**
 * The listing evidence to keep on the shared import snapshot
 * (homes.listing_import.descriptionFeatures). Derived from the text alone, so it
 * says nothing about which criteria any buyer selected or how they answered.
 */
export function listingTextEvidence(text) {
  return classifyListingText(text).filter((item) => item.answer !== 'conflict').map((item) => {
    const rule = LISTING_TEXT_CONCEPTS[item.concept];
    return {
      id: `listing-text-${item.concept}`,
      label: item.answer === 'yes' ? rule.yesLabel : rule.noLabel,
      concept: item.concept,
      stated: item.answer,
      sourceType: 'listing_text',
      sourceProvider: 'user_paste',
      evidence: item.evidence[0],
    };
  });
}

/**
 * Rerunning extraction after the buyer confirmed suggestions in this session.
 * `confirmed` maps a check key to the answer a Confirm wrote ({ key: true|'no' });
 * it holds only answers that came from a suggestion and that the buyer hasn't
 * since changed by hand (an entry whose current value differs is ignored).
 * `previous` is the suggestion list shown before, so a kept answer keeps the
 * row (and the sentence) it was confirmed from.
 *
 * A confirmed answer is the buyer's explicit choice, so new text never changes
 * it (Add Home V3 review):
 *   - the new text suggests the same answer → kept, shown as confirmed (Undo works)
 *   - it says nothing about it → kept, shown as confirmed (Undo works)
 *   - it suggests the other answer → kept; the confirmed row carries the new
 *     sentence as information only (`newer`), and no competing Confirm is offered
 * Only the buyer's own Undo, or their own Yes / No / Unknown, changes it.
 * Manual answers (anything not in `confirmed`) and every other check are left
 * exactly as they are, and still never receive a suggestion.
 * @returns {{ suggestions, checks, confirmed, decisions, cleared: string[] }}
 *   `cleared` is always empty; it is kept so callers need no change.
 */
export function resuggestListingAnswers(text, priorities, checks = {}, confirmed = {}, previous = []) {
  const current = checks || {};
  const live = Object.entries(confirmed || {}).filter(([key, answer]) => current[key] === answer);
  // Read the text as if the confirmed answers were still Unknown, only to learn what it now says about them.
  const base = { ...current };
  for (const [key] of live) delete base[key];
  const fresh = suggestListingAnswers(text, priorities, base);
  const keptKeys = new Set(live.map(([key]) => key));
  const suggestions = fresh.filter((item) => !keptKeys.has(item.key));
  const decisions = {};
  for (const [key, answer] of live) {
    const same = fresh.find((item) => item.key === key && item.answer === answer);
    const other = fresh.find((item) => item.key === key && item.answer !== answer);
    const before = (previous || []).find((item) => item.key === key && item.answer === answer);
    const row = same || (before ? { ...before } : null);
    if (!row) continue; // nothing to show it with; the answer itself is kept below either way
    if (other) row.newer = { answer: other.answer, evidence: other.evidence };
    else delete row.newer;
    suggestions.push(row);
    decisions[row.id] = 'confirmed';
  }
  return { suggestions, checks: { ...current }, confirmed: Object.fromEntries(live), decisions, cleared: [] };
}
