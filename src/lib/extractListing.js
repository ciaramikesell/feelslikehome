// Extraction v2: one call that returns everything the deterministic readers
// found in one piece of listing text, each item labelled with what kind of
// evidence it is and whether Match may use it. Pure: no network, no storage,
// nothing written. This is the contract the Property Evidence package (5)
// consumes; today's Add Home flow keeps calling the individual readers.
//
// Evidence kinds (Share Once plan §R8):
//   reported_fact     the listing states it outright ("Bedrooms: 4", "No basement").
//                     Basic listing fields are applied to empty fields as today;
//                     features and Home Facts are offered for confirmation first.
//   subjective_claim  marketing or opinion ("move-in ready", "great schools").
//                     Shown as "the listing says", never an answer, never Match.
//   uncertain         hedged, possible, historical or shared wording. Not used.
//   conflict          the text states one thing two ways. Neither is used.
// This module never produces inferred_suggestion: nothing here guesses.
// personal_observation comes only from the buyer, never from listing text.
//
// Unknown is not a mismatch: anything the text does not state is simply absent.

import { parseListingText } from './matching.js';
import { classifyListingText } from './listingTextAnswers.js';
import { homeFactDisagreements, readHomeFactsFromText } from './listingTextHomeFacts.js';
import {
  EXTRACTION_VERSION, findListingAddress, labeledListingFields, listingReadingText, mentionsPortalEstimate,
  readLabeledFacts, readListingStatus, setAsideSummary, subjectiveClaims,
} from './listingExtraction.js';

export const EVIDENCE_KIND = Object.freeze({
  REPORTED_FACT: 'reported_fact',
  INFERRED_SUGGESTION: 'inferred_suggestion',
  SUBJECTIVE_CLAIM: 'subjective_claim',
  PERSONAL_OBSERVATION: 'personal_observation',
});

// How Match may use an item: directly once applied to the home (basic fields,
// as today), only after the buyer confirms it, or never.
export const MATCH_USE = Object.freeze({ APPLIED: 'applied_field', AFTER_CONFIRMATION: 'after_confirmation', NEVER: 'never' });

function hasHoaReading(text) {
  const readings = new Set();
  const evidence = [];
  for (const fact of readLabeledFacts(text)) {
    if (fact.concept !== 'hoa' || fact.uncertain) continue;
    if (fact.negative) { readings.add(false); evidence.push(fact.line); } else if (/^(?:yes|y|true)$/i.test(fact.value) || /\$\s?\d/.test(fact.value)) { readings.add(true); evidence.push(fact.line); }
  }
  for (const line of listingReadingText(text).split('\n')) {
    if (/\b(?:no hoa|no (?:homeowners'? )?association(?: fees?| dues)?|hoa fees?\s*:\s*(?:none|no))\b/i.test(line) && !/\?|\boptional\b|\bvoluntary\b/i.test(line)) { readings.add(false); evidence.push(line); }
  }
  if (!readings.size) return null;
  if (readings.size > 1) return { conflict: true, evidence };
  return { value: [...readings][0], evidence: evidence[0] };
}

/**
 * @param {string} text  pasted, shared or OCR text
 * @param {{ capturedAt?: string|null, searchType?: string|null, urlAddress?: string|null,
 *   source?: 'pasted_text'|'share_text'|'screenshot_ocr' }} [options]
 */
export function extractListingEvidence(text, { capturedAt = null, searchType = null, urlAddress = null, source = 'pasted_text' } = {}) {
  const raw = String(text || '');
  const provenance = { source, capturedAt };
  const empty = { version: EXTRACTION_VERSION, ...provenance, address: { status: 'none', value: null, candidates: [] }, status: null, facts: [], claims: [], conflicts: [], setAside: {}, portalEstimateMentioned: false };
  if (!raw.trim()) return empty;

  const reading = listingReadingText(raw);
  const address = findListingAddress(raw, { urlAddress });
  const fields = parseListingText(raw, searchType, { urlAddress });
  const labeled = labeledListingFields(reading);
  const facts = [];
  const conflicts = [];

  for (const [concept, value] of Object.entries(fields)) {
    if (concept === 'listingUrl') continue;
    facts.push({
      concept, value, kind: EVIDENCE_KIND.REPORTED_FACT, matchUse: MATCH_USE.APPLIED,
      evidence: concept === 'address' ? value : labeled.evidence[concept] || null, ...provenance,
    });
  }
  for (const item of classifyListingText(raw)) {
    if (item.answer === 'conflict') { conflicts.push({ concept: item.concept, evidence: item.evidence, ...provenance }); continue; }
    facts.push({ concept: item.concept, value: item.answer, kind: EVIDENCE_KIND.REPORTED_FACT, matchUse: MATCH_USE.AFTER_CONFIRMATION, evidence: item.evidence[0], ...provenance });
  }
  for (const item of readHomeFactsFromText(raw)) {
    facts.push({ concept: item.field, value: item.value, kind: EVIDENCE_KIND.REPORTED_FACT, matchUse: MATCH_USE.AFTER_CONFIRMATION, evidence: item.evidence, ...provenance });
  }
  for (const item of homeFactDisagreements(raw, {})) {
    if (item.kind === 'unclear') conflicts.push({ concept: item.field, evidence: [], ...provenance });
  }
  const hoa = hasHoaReading(raw);
  if (hoa?.conflict) conflicts.push({ concept: 'hasHoa', evidence: hoa.evidence, ...provenance });
  else if (hoa) facts.push({ concept: 'hasHoa', value: hoa.value, kind: EVIDENCE_KIND.REPORTED_FACT, matchUse: MATCH_USE.AFTER_CONFIRMATION, evidence: hoa.evidence, ...provenance });
  for (const field of labeled.conflicts) conflicts.push({ concept: field, evidence: [], ...provenance });
  if (address.status === 'conflict') conflicts.push({ concept: 'address', evidence: address.candidates.map((c) => c.value), ...provenance });

  const status = readListingStatus(raw, { capturedAt });
  if (status?.value === 'conflict') conflicts.push({ concept: 'listingStatus', evidence: status.evidence, ...provenance });

  return {
    version: EXTRACTION_VERSION,
    ...provenance,
    address,
    status: status && status.value !== 'conflict' ? status : null,
    facts,
    claims: subjectiveClaims(raw).map((claim) => ({ ...claim, matchUse: MATCH_USE.NEVER, ...provenance })),
    conflicts,
    // Counts only: which kinds of material were set aside, never their content.
    setAside: setAsideSummary(raw),
    // A portal's own estimate is never read; only its presence is noted.
    portalEstimateMentioned: mentionsPortalEstimate(raw),
  };
}
