// Package 5c (docs/property-evidence-match-spec.md §7): which of this home's
// evidence a member is asked about, and in what order. Pure: the order is
// worked out per member, every render, and never stored.
//
//  - Items (confirmationItems): this property's disagreements (5b), the No HOA
//    / fee disagreement, offered shared facts (No HOA, layout), the member's
//    own personal suggestions (pasted text, the property record, garage
//    presence, First-Floor Primary), useful evidence that asks nothing ("More
//    we found"), and the listing's subjective claims (kept apart, never asked).
//    Everything is read for this home's address only (evidenceForAddress).
//  - Order (orderConfirmations):
//      1. tier of the criterion the item can change: Must Have, Important,
//         Nice to Have (a disagreement sits in the tier of the criterion it
//         affects). An item that changes none of the member's selected
//         criteria goes to "More we found";
//      2. within a tier, the largest change in this member's Match score if
//         the item were answered (each possible answer, worked out with
//         computeMatch on a copy of the home: nothing is written and no
//         stored answer, evidence or scoring is touched);
//      3. ties: an item that could change whether a Must Have is met first,
//         then the criterion's catalogue order (computeMatch's own order),
//         then the kind of item, then its key. Deterministic.
//  - Three is a usability target, not a cap: the first three unresolved items
//    are "next"; every other relevant item is under "Review more (n)"; nothing
//    is dropped. Items this member dismissed on this device go to "Dismissed
//    (n)"; items set aside for this visit (Not sure, Decide later) go to the
//    end of Review more. Answered criteria are never asked again.

import { TIER_META, criterionDisplayLabel } from './constants.js';
import { computeMatch } from './matching.js';
import { criterionAnswerPatch } from './matchCriteria.js';
import { CONFLICT_FIELD_LABELS, captureFamily, evidenceSourceLabel, savedConflicts, sharedFactOffers } from './evidenceConflicts.js';
import { EVIDENCE_KIND, MATCH_USE, comparableValue, evidenceForAddress, evidenceView } from './propertyEvidence.js';
import { pendingOfferedFacts } from './listingTextHomeFacts.js';

export const NEXT_TARGET = 3;
export const TIER_ORDER = Object.freeze(['must', 'important', 'nice']);
const KIND_RANK = Object.freeze({ conflict: 0, hoa: 1, offer: 2, fact: 3, personal: 4 });
const EPSILON = 1e-9;

const captureDate = (capture) => capture?.capturedAt || capture?.addedAt || null;
// About the listing, not the property (status, dates, ids): the listing
// summary shows these already; they are not evidence to confirm.
const LISTING_METADATA = new Set(['status', 'listedDate', 'lastSeenDate', 'removedDate', 'mls', 'mlsName', 'listingType', 'listingId', 'daysOnMarket', 'history', 'agent', 'office', 'builder']);
const isListingMetadata = (concept) => typeof concept === 'string' && concept.startsWith('listingFact:') && LISTING_METADATA.has(concept.slice('listingFact:'.length));

/** The stable key a dismissal is stored under; a new disagreement (other values) gets a new key. */
export function conflictItemKey(field, values = []) {
  const parts = [...new Set(values.map((value) => comparableValue(value)))].sort();
  return `conflict:${field}:${parts.join('|')}`;
}

// The capture (source and date) behind a personal suggestion's quote.
function quotedCapture(evidence, concept, quote) {
  const captures = new Map(evidence.captures.map((capture) => [capture.id, capture]));
  for (const item of evidence.items) {
    if (concept && item.concept !== concept) continue;
    for (const [id, text] of Object.entries(item.quotesByCapture || {})) {
      if (text && quote && (text === quote || text.startsWith(String(quote).slice(0, 60)))) return captures.get(id) || null;
    }
  }
  return null;
}

/**
 * Every confirmation item for this member on this home.
 * `listingAnswers` are the member's own personal suggestions, as HomeOverlay
 * reads them (savedListingAnswers, recordListingAnswers, recordPresenceAnswers),
 * already limited to their selected, unanswered criteria.
 */
export function confirmationItems(home, { rental = false, listingAnswers = [] } = {}) {
  const items = [];
  const evidence = evidenceForAddress(home?.listingImport, home?.address);
  const { conflicts } = savedConflicts(home);
  for (const conflict of conflicts) {
    if (conflict.state === 'chosen') continue; // settled by a member's choice
    items.push({
      type: 'conflict', scope: 'shared', field: conflict.field, label: conflict.label, conflict,
      key: conflictItemKey(conflict.field, conflict.options.map((option) => option.value)),
      captureId: conflict.options[0]?.sources[0]?.captureId || null,
      candidates: conflict.options.map((option) => ({ shared: { [conflict.field]: option.value } })),
    });
  }
  const { offers, hoaConflict } = sharedFactOffers(home, { rental });
  if (hoaConflict) {
    const feeBlank = home?.hoaFeeMonthly === null || home?.hoaFeeMonthly === undefined || home?.hoaFeeMonthly === '';
    items.push({
      type: 'hoa', scope: 'shared', field: 'hasHoa', label: 'HOA status', hoa: hoaConflict,
      key: `hoa:none|${comparableValue(hoaConflict.fee.amount)}`, captureId: null,
      candidates: [
        { shared: { hasHoa: false, hoaFeeMonthly: null } },
        { shared: { hasHoa: true, ...(feeBlank ? { hoaFeeMonthly: hoaConflict.fee.amount } : {}) } },
      ],
    });
  }
  for (const offer of offers) {
    items.push({ type: 'offer', scope: 'shared', field: offer.field, label: offer.question, offer, key: `offer:${offer.id}`, captureId: null, candidates: [{ shared: offer.patch }] });
  }
  // Home Facts the pasted listing offered when the home was added that nobody
  // added yet (5c: in this one queue, not a separate checklist). Only for the
  // property the paste was for: a snapshot with captures needs a pasted-text
  // capture for this address; a legacy snapshot (no captures) keeps them.
  const textCaptures = evidence.captures.filter((capture) => captureFamily(capture) === 'text');
  const legacy = !evidenceView(home?.listingImport).captures.length;
  if (legacy || textCaptures.length) {
    const capture = textCaptures[textCaptures.length - 1] || null;
    for (const fact of pendingOfferedFacts(home)) {
      items.push({
        type: 'fact', scope: 'shared', field: fact.field, label: fact.label, fact,
        source: capture ? evidenceSourceLabel(capture) : 'Listing you pasted', date: captureDate(capture), quote: fact.evidence || null,
        key: `fact:${fact.field}:${comparableValue(fact.value)}`, captureId: capture?.id || null,
        candidates: [{ shared: { [fact.field]: fact.value } }],
      });
    }
  }
  for (const answer of listingAnswers || []) {
    if (!answer?.key) continue;
    const record = answer.sourceType === 'county_record';
    const capture = record ? null : quotedCapture(evidence, answer.concept, answer.evidence);
    items.push({
      type: 'personal', scope: 'personal', criterionKey: answer.key, concept: answer.concept || null,
      label: criterionDisplayLabel(answer.categoryKey, answer.label), suggestion: answer,
      source: record ? 'Property record' : (capture ? evidenceSourceLabel(capture) : 'Listing you pasted'),
      date: record ? (answer.capturedAt || null) : captureDate(capture),
      quote: answer.evidence || null,
      key: `personal:${answer.key}`, captureId: capture?.id || null,
      // Yes and No are this member's own explicit answers (their checks).
      answers: [true, 'no'],
    });
  }

  // Useful evidence that asks nothing, and the listing's own words (claims).
  const asked = new Set(items.flatMap((item) => [item.field, item.concept, item.type === 'offer' ? item.offer.field : null]).filter(Boolean));
  // A line a question card already quotes is not listed again under More we found.
  const quoted = new Set(items.map((item) => item.quote || item.offer?.quote).filter(Boolean));
  const captures = new Map(evidence.captures.map((capture) => [capture.id, capture]));
  const info = new Map();
  const claims = [];
  for (const item of evidence.items) {
    const captureId = (item.captureIds || []).find((id) => captures.has(id));
    const capture = captures.get(captureId);
    if (!capture) continue;
    if (item.kind === EVIDENCE_KIND.SUBJECTIVE_CLAIM) {
      const quote = item.quotesByCapture?.[captureId] || item.quote;
      if (quote) claims.push({ type: 'claim', key: `claim:${captureId}:${quote}`, quote, source: evidenceSourceLabel(capture), date: captureDate(capture) });
      continue;
    }
    // Applied basics are Home Facts already; a question item covers its own concept.
    const bare = String(item.concept || '').replace(/^listingFact:/, '');
    if (item.matchUse === MATCH_USE.APPLIED || asked.has(item.concept) || asked.has(bare) || isListingMetadata(item.concept)) continue;
    if (item.value === null || item.value === undefined || item.value === '' || item.value === false) continue;
    const key = `found:${item.concept}:${comparableValue(item.value)}`;
    if (info.has(key)) continue;
    const quote = item.quotesByCapture?.[captureId] || item.quote || null;
    if (quote && quoted.has(quote)) continue;
    info.set(key, {
      type: 'info', key, concept: item.concept, value: item.value,
      label: infoLabel(item.concept), quote, kind: item.kind,
      source: evidenceSourceLabel(capture), date: captureDate(capture), family: captureFamily(capture),
    });
  }
  return { items, info: [...info.values()], claims };
}

function infoLabel(concept) {
  const name = String(concept || '').replace(/^listingFact:/, '');
  if (CONFLICT_FIELD_LABELS[name]) return CONFLICT_FIELD_LABELS[name];
  return name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase());
}

// This member's Match as one exact number (the same weights computeMatch
// uses; read from its own rows, never a second scorer). null when nothing counts.
function exactScore(match) {
  if (!match) return null;
  let sum = 0;
  let weight = 0;
  for (const row of match.allSelected || []) {
    if (!row.evaluated || typeof row.score !== 'number') continue;
    const w = TIER_META[row.tier]?.weight || 0;
    sum += row.score * w;
    weight += w;
  }
  return weight > 0 ? sum / weight : null;
}

const rowState = (row) => (row ? `${row.evaluated ? 1 : 0}|${row.met}|${row.score}` : 'none');

// A copy of the home with one possible answer applied (never written).
function applied(home, candidate, searchType) {
  if (candidate.shared) return { ...home, ...candidate.shared };
  if (candidate.personal) return { ...home, ...candidate.personal };
  if (candidate.answer !== undefined) {
    const patch = criterionAnswerPatch(home, candidate.key, candidate.answer, searchType);
    return { ...home, ...(patch.shared || {}), ...(patch.personal || {}) };
  }
  return home;
}

/**
 * What answering `item` could do to this member's Match: the tier it belongs
 * to (null: it changes none of their selected criteria), the largest change in
 * their Match score, whether a Must Have could change, and the catalogue
 * position of the first criterion it changes.
 */
export function confirmationImpact(item, home, priorities, base = computeMatch(home, priorities)) {
  const candidates = item.type === 'personal'
    ? item.answers.map((answer) => ({ key: item.criterionKey, answer }))
    : item.candidates || [];
  const baseRows = new Map((base?.allSelected || []).map((row, index) => [row.key, { row, index }]));
  const baseScore = exactScore(base);
  let impact = 0;
  let mustChange = false;
  let catalogue = Infinity;
  let tierIndex = Infinity;
  for (const candidate of candidates) {
    const match = computeMatch(applied(home, candidate, priorities?.searchType), priorities);
    const score = exactScore(match);
    // Unknown counts as nothing: from no score to 100% is a change of 100%.
    impact = Math.max(impact, Math.abs((score ?? 0) - (baseScore ?? 0)));
    for (const row of match?.allSelected || []) {
      const before = baseRows.get(row.key);
      if (rowState(before?.row) === rowState(row)) continue;
      const tier = TIER_ORDER.indexOf(row.tier);
      if (tier < 0) continue;
      tierIndex = Math.min(tierIndex, tier);
      catalogue = Math.min(catalogue, before ? before.index : Infinity);
      if (row.tier === 'must' && before?.row?.met !== row.met) mustChange = true;
    }
  }
  return {
    tier: Number.isFinite(tierIndex) ? TIER_ORDER[tierIndex] : null,
    impact: Math.round(impact * 1e6) / 1e6,
    mustChange,
    catalogue,
  };
}

export function compareConfirmations(a, b) {
  const tier = TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier);
  if (tier) return tier;
  if (Math.abs(a.impact - b.impact) > EPSILON) return b.impact - a.impact;
  if (a.mustChange !== b.mustChange) return a.mustChange ? -1 : 1;
  if (a.catalogue !== b.catalogue) return a.catalogue - b.catalogue;
  const kind = (KIND_RANK[a.type] ?? 9) - (KIND_RANK[b.type] ?? 9);
  if (kind) return kind;
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

/**
 * The member's confirmations, ordered. Pure; nothing is stored.
 * @param {{ home, priorities, items, info?, claims?, dismissed?: object, setAside?: string[], target?: number }} input
 *   `dismissed`: { [itemKey]: entry } from this member's device (evidenceDismissals.js).
 *   `setAside`: keys answered "Not sure" / "Decide later" during this visit.
 * @returns {{ next, review, found, info, claims, dismissed, ranked }}
 *   next + review: relevant items (a selected criterion can change), next is
 *   the first `target`; found: items that change no selected criterion, plus
 *   `info` (evidence that asks nothing); claims kept apart; dismissed with
 *   their entry. Every item given comes out in exactly one list.
 */
export function orderConfirmations({ home, priorities, items = [], info = [], claims = [], dismissed = {}, setAside = [], target = NEXT_TARGET } = {}) {
  const base = computeMatch(home, priorities);
  const aside = new Set(setAside);
  const ranked = items.map((item) => ({ ...item, ...confirmationImpact(item, home, priorities, base) }));
  const out = { next: [], review: [], found: [], info: [...info], claims: [...claims], dismissed: [], ranked: [] };
  const relevant = [];
  for (const item of ranked) {
    if (dismissed && dismissed[item.key]) out.dismissed.push({ ...item, dismissal: dismissed[item.key] });
    else if (item.tier) relevant.push(item);
    else out.found.push(item);
  }
  relevant.sort(compareConfirmations);
  out.ranked = relevant;
  // Set aside for this visit: still listed, after the rest.
  const ready = relevant.filter((item) => !aside.has(item.key));
  const later = relevant.filter((item) => aside.has(item.key));
  out.next = ready.slice(0, Math.max(0, target));
  out.review = [...ready.slice(out.next.length), ...later];
  out.found.sort((a, b) => (KIND_RANK[a.type] ?? 9) - (KIND_RANK[b.type] ?? 9) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  out.dismissed.sort((a, b) => compareConfirmations({ ...a, tier: a.tier || 'nice' }, { ...b, tier: b.tier || 'nice' }));
  return out;
}

/** How many confirmations a member is asked (next + Review more), for A-U3 reporting. */
export function confirmationCount(ordered) {
  return ordered.next.length + ordered.review.length;
}
