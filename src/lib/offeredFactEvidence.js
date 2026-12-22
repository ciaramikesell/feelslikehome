// Package 5c review: a Home Fact the pasted listing offered when the home was
// added (homes.listing_import.offeredFacts) is offered again only for the
// property it was read for, and only with the evidence that stated it.
//
//  - Stored evidence (5a and later): the fact needs its own statement on a
//    pasted-text capture for THIS address: the same concept (its field), the
//    same value, and, when the offer kept its sentence, that capture's quote
//    is that sentence. Its source and date are that capture's. Another
//    property's capture (or an unrelated capture for this one) never vouches
//    for it.
//  - A legacy snapshot (no stored captures, or stored evidence holding only
//    attribution) is read through its legacy captures, as savedListingAnswers
//    reads it: kept while one fits the address (or there are none at all,
//    nothing to contradict), never once the address names another property.
//
// The same reading is the save-time basis for confirming one (claim
// { type: 'fact', field, value }), checked by saveHomeSharedFields on the row
// as read inside its guarded loop: property identity, evidence basis, and the
// field still empty (the `unchanged` guard).
import { HOME_FACT_SUGGESTION_FIELDS, pendingOfferedFacts } from './listingTextHomeFacts.js';
import { captureFamily, evidenceClaimFields, evidenceSourceLabel, evidenceSupports } from './evidenceConflicts.js';
import { comparableValue, evidenceForAddress, evidenceView } from './propertyEvidence.js';

const captureDate = (capture) => capture?.capturedAt || capture?.addedAt || null;
const same = (a, b) => comparableValue(a) === comparableValue(b);

// Stored captures, or (none, or only attribution) the legacy reading.
function readEvidence(listingImport, address) {
  if (!listingImport || typeof listingImport !== 'object') return { legacy: true, evidence: evidenceForAddress(null, address), all: 0 };
  const stored = listingImport.evidence ? evidenceView(listingImport).captures.length : 0;
  if (stored) return { legacy: false, evidence: evidenceForAddress(listingImport, address), all: stored };
  const { evidence: _attributionOnly, ...legacyImport } = listingImport;
  return { legacy: true, evidence: evidenceForAddress(legacyImport, address), all: evidenceView(legacyImport).captures.length };
}

/**
 * The offered facts still open on this home, for this property only, each
 * with the capture that states it: [{ ...fact, captureId, source, date, quote }].
 */
export function offeredFactsHere(home) {
  const offered = pendingOfferedFacts(home);
  if (!offered.length) return [];
  const { legacy, evidence, all } = readEvidence(home?.listingImport, home?.address);
  const captures = new Map(evidence.captures.map((capture) => [capture.id, capture]));
  if (legacy) {
    // Nothing to check a legacy offer against but the property its captures name.
    if (all && !evidence.captures.length) return [];
    const capture = evidence.captures.find((entry) => captureFamily(entry) === 'text') || null;
    return offered.map((fact) => ({
      ...fact, captureId: capture?.id || null,
      source: 'Listing you pasted', date: captureDate(capture) || home?.listingImport?.importedAt || null, quote: fact.evidence || null,
    }));
  }
  const out = [];
  for (const fact of offered) {
    let best = null;
    for (const item of evidence.items) {
      if (item.concept !== fact.field || !same(item.value, fact.value)) continue;
      for (const id of item.captureIds || []) {
        const capture = captures.get(id);
        if (captureFamily(capture) !== 'text') continue;
        const quote = item.quotesByCapture?.[id] || null;
        if (fact.evidence && quote !== fact.evidence) continue;
        if (!best || String(captureDate(capture) || '') > String(captureDate(best.capture) || '')) best = { capture, quote };
      }
    }
    if (best) out.push({ ...fact, captureId: best.capture.id, source: evidenceSourceLabel(best.capture), date: captureDate(best.capture), quote: best.quote || fact.evidence || null });
  }
  return out;
}

/** Whether `claim` still holds on `home` as read now (every confirmation type). */
export function evidenceBasisHolds(home, claim) {
  if (claim?.type === 'fact') {
    return offeredFactsHere(home).some((fact) => fact.field === claim.field && same(fact.value, claim.value));
  }
  return evidenceSupports(home, claim);
}

/** The home fields evidenceBasisHolds reads for `claim` (besides address and the snapshot). */
export function evidenceBasisFields(claim) {
  // A basement offer is checked against the other basement field too.
  if (claim?.type === 'fact') return HOME_FACT_SUGGESTION_FIELDS.includes(claim.field) ? [...new Set([claim.field, 'basementCondition', 'basementStyle'])] : [];
  return evidenceClaimFields(claim);
}
