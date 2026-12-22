// Package 5d independent review (PR #230 at db92639): the two reproduced
// defects, fixed within 5d.
//  1. A historical listing (Inactive, or Active but last seen over 7 days
//     before the request) supplied applied fields: bedrooms, bathrooms, square
//     footage, lot size, property type, HOA fee. It now supplies none; county
//     record values stay; the listing stays as dated context only, never in
//     Match and never "current" in saved-home Listing Context.
//  2. A lookup in parts was saved as one combined capture dated at save, and a
//     lookup that found no record left nothing on the saved home. Each endpoint
//     that answered is now its own capture (rentcast_property,
//     rentcast_listing) with its own request time and its own statements, and
//     no-record answers are saved through the Add Home save path (both empty;
//     one empty while the other fails). Errors are never saved.
// Fixtures only (documented RentCast shapes); no request is made.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { DOC_ADDRESS, documentedProperty, documentedSaleListing } from './support/rentcastDocumentedShapes.js';

register('./support/aliasHooks.mjs', import.meta.url);
const S = await import('./support/addHomeSession.mjs');
const P = await import('../src/lib/rentcastParts.js');
const E = await import('../src/lib/rentcastEnrichment.js');
const { normalizeRentCastFields } = await import('../src/lib/rentcast.js');
const { capturesFromImportResult, evidenceForAddress, evidenceView, mergeListingImport, EvidenceIdentityError } = await import('../src/lib/propertyEvidence.js');
const { listingImportSnapshot, withEndpointChecks } = await import('../src/lib/importSnapshot.js');
const { listingSnapshotContext, listingSnapshotLines, listingContextSummary } = await import('../src/lib/listingContext.js');
const { computeMatch } = await import('../src/lib/matching.js');
const { defaultPriorities } = await import('../src/lib/constants.js');
const { addCriterion } = await import('../src/lib/searchProfile.js');
const { sameProperty } = await import('../src/lib/lookupSession.js');

const modal = readFileSync(new URL('../src/components/HomeModal.jsx', import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const ADDRESS = DOC_ADDRESS;

// A listing that disagrees with the county record on every field it could
// supply, so anything it fills is visible.
const LISTING_VALUES = { bedrooms: 5, bathrooms: 3.5, squareFootage: 2400, lotSize: 20000, propertyType: 'Condo', hoa: { fee: 275 }, mlsNumber: 'MLS-OLD-1', latitude: 42.5003, longitude: -83.1004, formattedAddress: '100 Example Lane, Testville, MI 48000' };
const INACTIVE = documentedSaleListing({ ...LISTING_VALUES, status: 'Inactive', removedDate: iso(NOW - 200 * DAY), lastSeenDate: iso(NOW - 200 * DAY) });
const STALE = documentedSaleListing({ ...LISTING_VALUES, status: 'Active', lastSeenDate: iso(NOW - 30 * DAY) });
const CURRENT = documentedSaleListing({ ...LISTING_VALUES, status: 'Active', lastSeenDate: iso(NOW - DAY) });
const LISTING_FIELDS = ['price', 'beds', 'baths', 'sqft', 'lotSize', 'propertyType', 'hoaFeeMonthly', 'listingId', 'daysOnMarket'];

const ok = (raw, part, at = NOW) => ({ status: 'ok', record: P.rentCastRecord(raw, part), requestedAt: iso(at) });
const empty = (at = NOW) => ({ status: 'empty', requestedAt: iso(at) });
const failed = (reason = 'unavailable') => ({ status: 'error', reason });
const skipped = { status: 'skipped' };
const compose = (entries, now = NOW) => P.lookupResponse(entries, { address: ADDRESS, now }).body;

// One Add Home draft, through the same helpers HomeModal's lookup and Save use.
function addHome(entries, { paste = null } = {}) {
  let session = S.newSession(ADDRESS);
  if (paste) session = S.paste(session, `${ADDRESS}\n${paste}`, { capturedAt: iso(NOW) });
  const { session: looked, response } = S.lookupEntries(session, entries, { address: ADDRESS, lookedUpAt: iso(NOW) });
  const { home } = S.saveArgs(looked, { addedBy: 'owner', importedAt: iso(NOW + 60 * 1000) });
  return { home, session: looked, response };
}
const capturesOf = (home) => evidenceForAddress(home.listingImport, home.address).captures;
const itemsOf = (home, capture) => evidenceForAddress(home.listingImport, home.address).items.filter((item) => (item.captureIds || []).includes(capture.id));

/* ------------------------- 1. historical listings apply nothing ------------------------- */

test('review 1 (reproduced): an Inactive or stale listing supplies no applied field, with or without a county record', () => {
  const record = normalizeRentCastFields(documentedProperty(), null, { requestedAddress: ADDRESS, now: NOW });
  for (const [name, listing] of [['inactive', INACTIVE], ['stale', STALE]]) {
    const mixed = normalizeRentCastFields(documentedProperty(), listing, { requestedAddress: ADDRESS, now: NOW });
    // Exactly the county record's fields: nothing added, nothing replaced.
    assert.deepEqual(mixed.fields, record.fields, `${name}: county values only`);
    for (const key of ['beds', 'baths', 'sqft', 'lotSize', 'propertyType', 'hoaFeeMonthly']) assert.ok(Object.values(mixed.fieldSources).length && mixed.fieldSources[key] === 'property', `${name}: ${key} from the record`);
    // Alone, it fills nothing at all.
    const alone = normalizeRentCastFields(null, listing, { requestedAddress: ADDRESS, now: NOW });
    assert.deepEqual(alone.fields, {}, `${name}: no field from history`);
    assert.deepEqual(alone.fieldSources, {});
    // It stays as dated context.
    assert.match(alone.listingFacts.find((fact) => fact.key === 'status').value, /Inactive|Not current/);
    assert.match(alone.listingFacts.find((fact) => fact.key === 'lastKnownPrice').value, /not a current asking price/);
    assert.equal(alone.listingFacts.find((fact) => fact.key === 'mls').value, 'MLS-OLD-1');
  }
  // Control: a current listing still supplies its own values, named as the listing's.
  const current = normalizeRentCastFields(documentedProperty(), CURRENT, { requestedAddress: ADDRESS, now: NOW });
  assert.equal(current.fields.beds, '5');
  assert.equal(current.fields.price, '289000');
  assert.equal(current.fieldSources.beds, 'listing');
  assert.equal(current.fieldSources.yearBuilt, 'property');
});

test('review 1: a county record with gaps is never completed from history; Unknown stays Unknown', () => {
  const sparse = documentedProperty({ bedrooms: undefined, bathrooms: undefined, squareFootage: undefined, lotSize: undefined, propertyType: undefined, hoa: undefined });
  const body = compose({ property: ok(sparse, 'property'), listing: ok(INACTIVE, 'listing') });
  for (const key of LISTING_FIELDS) assert.equal(body.fields[key], undefined, key);
  assert.equal(body.fields.yearBuilt, '1978', 'what the record did state is kept');
  assert.equal(body.noCurrentListing, true);
});

test('review 1: through Add Home and Save, history fills no Home Fact and never moves Match', () => {
  const countyOnly = addHome({ property: ok(documentedProperty(), 'property'), listing: empty() }).home;
  for (const listing of [INACTIVE, STALE]) {
    const { home } = addHome({ property: ok(documentedProperty(), 'property'), listing: ok(listing, 'listing') });
    for (const key of ['beds', 'baths', 'sqft', 'lotSize', 'propertyType', 'hoaFeeMonthly', 'price', 'listingId']) assert.equal(home[key], countyOnly[key], key);
    // No applied item comes from the listing's capture; its facts are context (never Match).
    const listingCapture = capturesOf(home).find((capture) => capture.source === 'rentcast_listing');
    assert.equal(listingCapture.historicalListing, true);
    assert.ok(itemsOf(home, listingCapture).every((item) => item.matchUse === 'never'), 'history is context only');
    // Match: exactly as with the county record alone, for a buyer whose criteria history would answer.
    let priorities = { ...defaultPriorities(), budget: { value: '300000', tier: 'must' }, bedsMin: { value: '4', tier: 'must' }, bathsMin: { value: '3', tier: 'important' } };
    priorities = addCriterion(priorities, { categoryKey: 'location', label: 'No HOA', kind: 'check' }, 'must');
    assert.deepEqual(computeMatch(home, priorities), computeMatch(countyOnly, priorities));
    // History alone: nothing filled, every listing field Unknown.
    const alone = addHome({ property: empty(), listing: ok(listing, 'listing') }).home;
    for (const key of LISTING_FIELDS) assert.ok(alone[key] === '' || alone[key] === null || alone[key] === undefined, key);
  }
});

test('review 1: saved-home Listing Context never shows a stale listing as current or fresh', () => {
  const { home } = addHome({ property: ok(documentedProperty(), 'property'), listing: ok(STALE, 'listing') });
  const context = listingSnapshotContext(home.listingImport);
  assert.equal(context.status, 'stale');
  assert.equal(context.daysOnMarket, null, 'no days on market for history');
  const lines = listingSnapshotLines(context).join('\n');
  assert.match(lines, /Not current \(last seen Nov 20, 2026\)/);
  assert.doesNotMatch(lines, /\bActive\b|days on market/);
  assert.match(listingContextSummary(context), /Not current/);
  assert.doesNotMatch(listingContextSummary(context), /Active/);
  // Inactive reads as before; a current listing still reads Active.
  assert.equal(listingSnapshotContext(addHome({ property: skipped, listing: ok(INACTIVE, 'listing') }).home.listingImport).status, 'inactive');
  assert.equal(listingSnapshotContext(addHome({ property: skipped, listing: ok(CURRENT, 'listing') }).home.listingImport).status, 'active');
  // Add Home's found card treats a stale listing as no longer listed.
  assert.match(modal, /const listingStatusNow = \(listing\) => \(listing\?\.status === 'active' && listing\.stale \? 'inactive' : listing\?\.status\);/);
  assert.match(modal, /listingStatus: listingStatusNow\(providerResult\?\.listing\)/);
});

/* ------------------- 2. per-endpoint captures and no-record persistence ------------------- */

test('review 2 (reproduced): each endpoint is its own capture, dated when it was requested, holding its own statements', () => {
  const recordAt = NOW - 3 * 60 * 1000;
  const listingAt = NOW;
  // The record was held from an earlier request in this session; the listing asked now.
  const { home } = addHome({ property: ok(documentedProperty(), 'property', recordAt), listing: ok(CURRENT, 'listing', listingAt) });
  const captures = capturesOf(home);
  assert.deepEqual(captures.map((capture) => capture.source).sort(), ['rentcast_listing', 'rentcast_property']);
  assert.ok(!captures.some((capture) => capture.source === 'rentcast'), 'no combined capture for a new lookup');
  const record = captures.find((capture) => capture.source === 'rentcast_property');
  const listing = captures.find((capture) => capture.source === 'rentcast_listing');
  assert.equal(record.capturedAt, iso(recordAt));
  assert.equal(listing.capturedAt, iso(listingAt));
  assert.notEqual(record.capturedAt, home.listingImport.importedAt, 'not the save time');
  assert.deepEqual(record.endpoints, { property: 'ok' });
  assert.deepEqual(listing.endpoints, { listing: 'ok' });
  const recordItems = itemsOf(home, record).map((item) => item.concept);
  const listingItems = itemsOf(home, listing).map((item) => item.concept);
  for (const concept of ['yearBuilt', 'garageSpaces', 'propertyTaxAnnual', 'listingFact:foundation']) assert.ok(recordItems.includes(concept), concept);
  for (const concept of ['price', 'beds', 'daysOnMarket', 'listingFact:status', 'listingFact:mls']) assert.ok(listingItems.includes(concept), concept);
  assert.ok(!recordItems.includes('price') && !recordItems.includes('listingFact:status'), 'the record never holds the listing’s statements');
  assert.ok(!listingItems.includes('yearBuilt') && !listingItems.includes('listingFact:foundation'), 'the listing never holds the record’s');
  // Each answered at its own time.
  const checks = E.evidenceChecks(evidenceForAddress(home.listingImport, home.address));
  assert.equal(checks.property, recordAt);
  assert.equal(checks.listing, listingAt);
  assert.equal(checks.price, listingAt);
});

test('review 2 (reproduced): both endpoints with no record are saved and reopened as checks, not lost', () => {
  const { home, response, session } = addHome({ property: empty(NOW - 1000), listing: empty(NOW) });
  assert.equal(response.found, false);
  assert.equal(session.importResult, null, 'nothing found, nothing pasted');
  assert.ok(home.listingImport, 'a snapshot holds the checks');
  assert.deepEqual(home.listingImport.fields, {});
  const captures = capturesOf(home);
  assert.deepEqual(captures.map((capture) => [capture.source, capture.endpoints, capture.noRecord, capture.capturedAt]).sort(), [
    ['rentcast_listing', { listing: 'empty' }, true, iso(NOW)],
    ['rentcast_property', { property: 'empty' }, true, iso(NOW - 1000)],
  ]);
  assert.equal(evidenceForAddress(home.listingImport, home.address).items.length, 0, 'no record is not a value');
  // Reopened (as the saved row is read back): neither is asked again in its window.
  const reopened = { ...JSON.parse(JSON.stringify(home)), id: 'home-1' };
  const plan = E.savedHomeLookupPlan({ home: reopened, canEdit: true, priorities: defaultPriorities(), now: NOW + 3 * DAY });
  assert.deepEqual(plan.reasons.property, ['record_on_file']);
  assert.deepEqual(plan.reasons.listing, ['listing_checked_recently']);
  assert.deepEqual(E.enrichmentPlan({ address: ADDRESS, established: true, savedHomes: [reopened], now: NOW }).reasons.property, ['saved_home_has_record']);
});

test('review 2 (reproduced): one endpoint with no record while the other fails keeps the no-record check, never the error', () => {
  for (const [entries, kept] of [
    [{ property: empty(), listing: failed('timeout') }, 'property'],
    [{ property: failed('unavailable'), listing: empty() }, 'listing'],
  ]) {
    const { home, response } = addHome(entries);
    assert.ok(response.error, 'Add Home reports the failure');
    assert.deepEqual(response.checks, { [kept]: { status: 'empty', requestedAt: iso(NOW) } });
    const captures = capturesOf(home);
    assert.deepEqual(captures.map((capture) => capture.source), [`rentcast_${kept}`]);
    assert.deepEqual(captures[0].endpoints, { [kept]: 'empty' });
    assert.ok(!JSON.stringify(home.listingImport).includes('error'), 'no error is saved');
    const checks = E.evidenceChecks(evidenceForAddress(home.listingImport, home.address));
    const other = kept === 'property' ? 'listing' : 'property';
    assert.equal(checks[kept], NOW);
    assert.equal(checks[other], null, 'the failed endpoint can be asked again');
  }
  // The route sends each part's outcome with the failure; Add Home keeps only the answered parts.
  assert.match(readFileSync(new URL('../src/lib/rentcastLookup.js', import.meta.url), 'utf8'), /return \{ status: response\.status, body: \{ \.\.\.response\.body, records, requestedAt \} \};/);
});

test('review 2: errors are never saved and never cached as evidence; a found part beside a failed one is kept', () => {
  const { home } = addHome({ property: ok(documentedProperty(), 'property'), listing: failed('timeout') });
  const captures = capturesOf(home);
  assert.deepEqual(captures.map((capture) => capture.source), ['rentcast_property']);
  assert.equal(home.listingImport.sources.listing, 'error', 'the import says what was unavailable');
  assert.equal(E.evidenceChecks(evidenceForAddress(home.listingImport, home.address)).listing, null);
  // withEndpointChecks itself drops anything that is not an answer.
  const joined = withEndpointChecks(null, { address: ADDRESS, checks: { property: { status: 'error', requestedAt: iso(NOW) }, listing: { status: 'skipped' } } });
  assert.equal(joined, null);
  // Both failed: nothing to save.
  assert.equal(addHome({ property: failed(), listing: failed() }).home.listingImport, null);
});

test('review 2: checks are only ever saved on their own property', () => {
  const draft = { address: ADDRESS, checks: { property: { status: 'empty', requestedAt: iso(NOW) } } };
  // Another property in the form: the draft's checks are not joined.
  assert.equal(withEndpointChecks(null, draft, { address: '200 Other St, Testville, MI 48000', same: sameProperty }), null);
  assert.ok(withEndpointChecks(null, draft, { address: '100 Example Lane, Testville, MI 48000', same: sameProperty }));
  // A result naming another property than the home is refused, as every capture is.
  assert.throws(() => capturesFromImportResult({ source: 'rentcast', fields: {}, endpointChecks: draft.checks, checkedAddress: ADDRESS }, { address: '200 Other St, Testville, MI 48000' }), EvidenceIdentityError);
  // Add Home clears them for another property and joins them at Save.
  assert.match(modal, /pastedResultRef\.current = null;\n\s+draftChecks\.current = null;/);
  assert.match(modal, /const snapshotSource = withEndpointChecks\(importResultWithOfferedFacts\(importResultWithHomeFacts\(importResult, usedFacts, form\), offeredHomeFacts\(factSuggestions, usedFacts, form\)\), draftChecks\.current, \{ address: form\.address, same: isSameProperty \}\);/);
  assert.match(modal, /if \(stillCurrent\(\)\) draftChecks\.current = \{ address, checks: combined\.body\.checks \|\| \{\} \};/);
  assert.match(modal, /fieldSources: data\.fieldSources \|\| null, partial:/);
});

test('review 2: pasted text with no record keeps both the text and the no-record checks', () => {
  const { home } = addHome({ property: empty(), listing: empty() }, { paste: '$289,000\nStatus: Active\n3 bd 2 ba 1,650 sqft' });
  assert.equal(home.listingImport.source, 'pasted_text');
  const sources = capturesOf(home).map((capture) => capture.source).sort();
  assert.deepEqual(sources, ['pasted_text', 'rentcast_listing', 'rentcast_property']);
  assert.equal(home.price, '289000', 'the text still fills what it states');
});

test('review 2: legacy combined captures and existing evidence are preserved', () => {
  // A snapshot saved before 5d (no evidence): read as one combined capture, unchanged.
  const legacy = { source: 'rentcast', importedAt: iso(NOW - 400 * DAY), fields: { beds: '3', yearBuilt: '1978' }, listingFacts: [], sources: { property: 'ok', listing: 'none' } };
  const view = evidenceView(legacy);
  assert.deepEqual(view.captures.map((capture) => capture.source), ['legacy_snapshot']);
  assert.equal(E.evidenceChecks(view).property, NOW - 400 * DAY, 'a legacy capture still answered both');
  // A 5a–5c snapshot with a combined 'rentcast' capture: kept as it is when the home is saved again.
  const combined = listingImportSnapshot({ ...compose({ property: ok(documentedProperty(), 'property'), listing: ok(CURRENT, 'listing') }), source: 'rentcast', searchedAddress: ADDRESS }, iso(NOW - 30 * DAY), { addedBy: 'owner', address: ADDRESS });
  assert.deepEqual(combined.evidence.captures.map((capture) => capture.source), ['rentcast'], 'a result without endpoint checks reads as before');
  const merged = mergeListingImport(combined, null, { address: ADDRESS });
  assert.deepEqual(merged.evidence, combined.evidence);
  // And a new per-endpoint lookup saved beside it adds to it; nothing is replaced.
  const next = addHome({ property: ok(documentedProperty(), 'property'), listing: ok(CURRENT, 'listing') }).home.listingImport;
  const both = mergeListingImport(combined, next, { address: ADDRESS });
  assert.deepEqual(both.evidence.captures.map((capture) => capture.source).sort(), ['rentcast', 'rentcast_listing', 'rentcast_property']);
  for (const item of combined.evidence.items) assert.ok(both.evidence.items.some((entry) => entry.concept === item.concept && (entry.captureIds || []).some((id) => item.captureIds.includes(id))), item.concept);
});

test('review: request counts are unchanged by persistence (the session keeps no-record answers, never errors)', () => {
  // Kept from a failed response: the answered part only.
  assert.match(modal, /const answered = Object\.fromEntries\(Object\.entries\(body\.records\)\.filter\(\(\[, entry\]\) => entry && entry\.status !== 'skipped' && entry\.status !== 'error'\)\);/);
  // An error never hides an answer this session holds.
  assert.match(modal, /!\(entry\.status === 'error' && entries\[part\] && entries\[part\]\.status !== 'error'\)/);
  // Saving the checks makes no request: only HomeModal's one fetch exists.
  assert.equal((modal.match(/fetch\('\/api\/import-listing'/g) || []).length, 1);
});
