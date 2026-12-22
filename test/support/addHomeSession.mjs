// Package 5b test support: one Add Home session, driven through the same pure
// helpers HomeModal's runAutofill, lookup handler, conflict choice and Save
// call (src/lib/evidenceConflicts.js, listingTextHomeFacts.js,
// importSnapshot.js), in the same order. test/property-evidence-5b*.test.js
// pin HomeModal's calls to these helpers, so the journeys tested here are the
// ones the page runs. No network: lookups are documented RentCast shapes.
import { register } from 'node:module';

register('./aliasHooks.mjs', import.meta.url);
const { parseListingTextFindings } = await import('../../src/lib/matching.js');
const { resolveImport } = await import('../../src/lib/importDomain.js');
const { allowlistedPatch, applyPastedFields, applyRecordFields, draftConflicts, nextAppliedFields, textStatesNoHoa } = await import('../../src/lib/evidenceConflicts.js');
const { combineImportResults, importAfterLookup, importResultWithHomeFacts, importResultWithOfferedFacts } = await import('../../src/lib/listingTextHomeFacts.js');
const { listingTextEvidence } = await import('../../src/lib/listingTextAnswers.js');
const { extractListingEvidence } = await import('../../src/lib/extractListing.js');
const { importAttributionActions, listingImportSnapshot, withEndpointChecks } = await import('../../src/lib/importSnapshot.js');
const { lookupResponse } = await import('../../src/lib/rentcastParts.js');
const { sameProperty } = await import('../../src/lib/lookupSession.js');
const { normalizeRentCastFields } = await import('../../src/lib/rentcast.js');
const { emptyHome } = await import('../../src/lib/constants.js');

export function newSession(address = '', searchType = 'purchase') {
  return { form: { ...emptyHome(), address }, applied: {}, chosen: {}, providerResult: null, importResult: null, pasted: null, searchType };
}

/** The lookup answer the API route returns for a documented RentCast property and listing. */
export function lookupAnswer(property, listing, address) {
  const data = normalizeRentCastFields(property, listing, { requestedAddress: address, listingKind: 'sale' });
  return {
    fields: data.fields || {}, findings: data.findings || [], resolutions: data.resolutions || [], listingFacts: data.listingFacts || [],
    descriptionFeatures: data.descriptionFeatures || [], listing: data.listing || null,
    sources: { property: property ? 'ok' : 'none', listing: listing ? 'ok' : 'none' }, partial: null, searchedAddress: address,
  };
}

/** runAutofill: pasted text applied to the draft. */
export function paste(session, text, { capturedAt = '2026-12-20T10:00:00.000Z' } = {}) {
  const findings = parseListingTextFindings(text, session.searchType).filter((finding) => finding.concept !== 'garageSpaces');
  const before = session.form;
  const result = resolveImport(findings, before);
  const extraction = extractListingEvidence(text, { capturedAt, searchType: session.searchType });
  const noHoa = textStatesNoHoa(extraction);
  const pasted = applyPastedFields(before, findings, { applied: session.applied, recordFields: session.providerResult?.fields || null, noHoa });
  session.applied = nextAppliedFields(session.applied, before, pasted.form, pasted.cleared);
  session.form = { ...pasted.form, address: String(pasted.form.address || '').trim() || before.address };
  const textApplied = Object.fromEntries(Object.entries(allowlistedPatch(result.fieldPatch, 'text')).filter(([field]) => !pasted.conflicts.includes(field)));
  session.pasted = {
    ...result, fields: textApplied, sourceFields: { text: pasted.own, ...(noHoa ? { textNoHoa: true } : {}) }, suggestions: [],
    descriptionFeatures: listingTextEvidence(text), source: 'raw-text', extraction,
  };
  session.importResult = combineImportResults(session.providerResult, session.pasted);
  return session;
}

/**
 * The lookup handler: a property lookup's answer applied to the draft.
 * `answer` may be { found: false } (nothing found) or { failed: true } (the
 * request failed): the pasted text and an earlier answer for this property stay.
 */
export function lookup(session, answer, address = session.form.address) {
  const textFields = session.pasted?.sourceFields?.text || null;
  const kept = importAfterLookup({ address, pasted: session.pasted, previous: session.providerResult, answer });
  session.providerResult = kept.providerResult;
  session.importResult = kept.importResult;
  if (answer?.found === false || answer?.failed) return session;
  const before = session.form;
  const applied = applyRecordFields(before, answer.fields || {}, { applied: session.applied, textFields, noHoa: !!session.pasted?.sourceFields?.textNoHoa });
  session.applied = nextAppliedFields(session.applied, before, applied.form, applied.cleared);
  session.form = applied.form;
  return session;
}

/**
 * Package 5d: HomeModal lookupAddress after the network, from the per-part
 * entries it holds (session cache plus this response): combined by the same
 * composer, the endpoint checks kept for Save, then the answer, nothing found,
 * or the failure, exactly as HomeModal routes them.
 * `entries`: { property, listing } as rentcastParts.partOutcome gives them.
 */
export function lookupEntries(session, entries, { address = session.form.address, mode = 'sale', lookedUpAt = '2026-12-20T10:00:01.000Z' } = {}) {
  const combined = lookupResponse(entries, { address, mode });
  session.checks = { address, checks: combined.body.checks || {} };
  if (combined.status !== 200) return { session: lookup(session, { failed: true }, address), response: combined.body, status: combined.status };
  const data = combined.body;
  if (!data.found) return { session: lookup(session, { found: false }, address), response: data, status: 200 };
  const answer = { lookedUpAt, fields: data.fields || {}, findings: data.findings || [], resolutions: data.resolutions || [], listingFacts: data.listingFacts || [], descriptionFeatures: data.descriptionFeatures || [], listing: data.listing || null, sources: data.sources || null, fieldSources: data.fieldSources || null, partial: data.partial || null, searchedAddress: address };
  return { session: lookup(session, answer, address), response: data, status: 200 };
}

/** The conflicts Add Home shows (conflictReview). */
export function conflictsOf(session) {
  return draftConflicts({
    recordFields: allowlistedPatch(session.providerResult?.fields || {}, 'record'),
    textFields: session.pasted?.sourceFields?.text || {},
    form: session.form,
    chosen: session.chosen,
  }).filter((conflict) => conflict.state !== 'chosen');
}

/** ConflictChoice → Keep this one. */
export function keep(session, field, value) {
  session.form = { ...session.form, [field]: value };
  session.chosen = { ...session.chosen, [field]: value };
  const next = { ...session.applied }; delete next[field]; session.applied = next;
  return session;
}

/** What Save sends: the form, its snapshot and the recorded actions. */
export function saveArgs(session, { addedBy, importedAt = '2026-12-20T10:00:05.000Z' } = {}) {
  // HomeModal submit: with this property's endpoint checks (Package 5d review).
  const source = withEndpointChecks(importResultWithOfferedFacts(importResultWithHomeFacts(session.importResult, {}, session.form), []), session.checks || null, { address: session.form.address, same: sameProperty });
  const snapshot = source ? listingImportSnapshot(source, importedAt, { addedBy, address: session.form.address }) : null;
  return { home: { ...session.form, listingImport: snapshot }, actions: importAttributionActions(session.form, session.applied, {}, session.chosen) };
}
