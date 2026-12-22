// Package 5d (docs/property-evidence-match-spec.md §4, §5; AC-R1 – AC-R6):
// conditional RentCast enrichment. Fixtures only: every RentCast call here is
// a stubbed fetch, and nothing reaches the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { register } from 'node:module';
import { DOC_ADDRESS, documentedProperty, documentedSaleListing } from './support/rentcastDocumentedShapes.js';

register('./support/aliasHooks.mjs', import.meta.url);
const E = await import('../src/lib/rentcastEnrichment.js');
const P = await import('../src/lib/rentcastParts.js');
const B = await import('../src/lib/rentcastBudget.js');
const L = await import('../src/lib/lookupSession.js');
const { createLookupLimiter, USER_REQUEST_LIMIT, USER_LOOKUP_LIMIT } = await import('../src/lib/lookupRateLimit.js');
const { lookupRentCast } = await import('../src/lib/rentcastLookup.js');
const { isAddressEstablished, captureFromExtraction, capturesFromImportResult, evidenceForAddress, EXTRACTED_FACTS_AUTO_APPLY } = await import('../src/lib/propertyEvidence.js');
const { extractListingEvidence } = await import('../src/lib/extractListing.js');
const { addCriterion } = await import('../src/lib/searchProfile.js');
const { defaultPriorities, emptyHome } = await import('../src/lib/constants.js');
const { listingImportSnapshot } = await import('../src/lib/importSnapshot.js');
const { extractAddressFromListingUrl } = await import('../src/lib/listingUrl.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const modal = read('src/components/HomeModal.jsx');
const route = read('src/app/api/import-listing/route.js');

const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const ADDRESS = DOC_ADDRESS;
const LINK = 'https://www.zillow.com/homedetails/100-Example-Ln-Testville-MI-48000/123_zpid/';
const same = L.sameProperty;
const established = (address = ADDRESS) => isAddressEstablished({ address, confirmedByBuyer: true }, same);
const ALL_KNOWN = { beds: '3', baths: '2', sqft: '1650', lotSize: '8712', yearBuilt: '1978', propertyType: 'single_family', price: '289000' };

// Pasted listing text for the address, read through Extraction V2 at `at`.
function pasted(text, at = NOW) {
  const { capture, items } = captureFromExtraction(extractListingEvidence(`${ADDRESS}\n${text}`, { capturedAt: iso(at), searchType: 'purchase' }), { address: ADDRESS });
  return { captures: [capture], items };
}
const RICH = '$289,000\nStatus: Active\n3 bd 2 ba 1,650 sqft';
const plan = (input = {}) => E.enrichmentPlan({ address: ADDRESS, established: established(), now: NOW, ...input });

/* ------------------------------ AC-R1: the decision table ------------------------------ */

test('AC-R1: a link alone is not established; the import action naming its address is the confirmation (F-5)', () => {
  const fromLink = extractAddressFromListingUrl(LINK)?.address;
  assert.ok(fromLink, 'the link names an address');
  // Before the import action: nothing confirms the link's address, so 0 requests.
  const before = E.enrichmentPlan({ address: fromLink, established: isAddressEstablished({ address: fromLink, urlAddress: fromLink }, same), now: NOW, urlOnly: true });
  assert.equal(E.planRequests(before), 0);
  assert.deepEqual(before.reasons, { property: ['address_not_established'], listing: ['address_not_established'] });
  // Pressing the button that names it: 2, as today (plan A-R1).
  const after = E.enrichmentPlan({ address: fromLink, established: isAddressEstablished({ address: fromLink, confirmedByBuyer: true }, same), now: NOW, urlOnly: true });
  assert.deepEqual(after.parts, ['property', 'listing']);
  assert.ok(after.reasons.listing.includes('link_only'));
  // Two independent sources agreeing establish it without the press (§4).
  assert.equal(isAddressEstablished({ address: fromLink, urlAddress: fromLink, textAddress: fromLink }, same), true);
});

test('AC-R1: rich text with address, price and status within 7 days = 0–1 (the record only when a relevant field is missing)', () => {
  const evidence = pasted(RICH);
  const withGaps = plan({ known: { beds: '3', baths: '2', sqft: '1650', price: '289000' }, evidence });
  assert.deepEqual(withGaps.parts, ['property']);
  assert.deepEqual(withGaps.reasons.listing, ['fresh_price_and_status']);
  assert.deepEqual(withGaps.missing, ['lotSize', 'yearBuilt', 'propertyType']);
  const complete = plan({ known: ALL_KNOWN, evidence });
  assert.deepEqual(complete.parts, []);
  assert.deepEqual(complete.reasons, { property: ['relevant_fields_known'], listing: ['fresh_price_and_status'] });
});

test('AC-R1: a low-confidence or conflicting address = 0', () => {
  for (const address of ['Oak St', '12 Oak St', '12 Oak St, Testville']) {
    assert.equal(isAddressEstablished({ address, confirmedByBuyer: true }, same), false, address);
    assert.equal(E.planRequests(E.enrichmentPlan({ address, established: true, now: NOW })), 0, `${address}: never requested without a strict identity`);
  }
  assert.equal(isAddressEstablished({ address: ADDRESS, confirmedByBuyer: true, conflict: true }, same), false);
  assert.equal(E.planRequests(plan({ established: false })), 0);
});

/* --------------------------- AC-R2: each endpoint on its own --------------------------- */

const rentcastCapture = (endpoints, at, extra = {}) => ({ id: `cap_rc_${at}`, source: endpoints.listing === 'skipped' ? 'rentcast_property' : endpoints.property === 'skipped' ? 'rentcast_listing' : 'rentcast', capturedAt: iso(at), addedAt: iso(at), address: ADDRESS, endpoints, ...extra });

test('AC-R2: the property record and the listing are decided independently, with every skip reason', () => {
  // Session cache: each endpoint by its own entry (a no-record answer included).
  const session = plan({ session: { property: { status: 'empty', requestedAt: iso(NOW) }, listing: null } });
  assert.deepEqual(session.parts, ['listing']);
  assert.deepEqual(session.reasons.property, ['checked_this_session']);
  assert.deepEqual(plan({ session: { listing: { status: 'ok' } } }).parts, ['property']);
  // This property's evidence: a no-record property answer is reused (180 days).
  const noRecord = plan({ evidence: { captures: [rentcastCapture({ property: 'empty', listing: 'skipped' }, NOW - 100 * DAY)], items: [] } });
  assert.deepEqual(noRecord.reasons.property, ['record_on_file']);
  assert.deepEqual(noRecord.parts, ['listing']);
  // Saved-home dedup: a home in this search at the same address with a record.
  const saved = { id: 'h1', address: ADDRESS.replace('Ln', 'Lane'), listingImport: { evidence: { version: 1, captures: [rentcastCapture({ property: 'ok', listing: 'ok' }, NOW - 5 * DAY)], items: [], conflicts: [], attribution: {} } } };
  const dedup = plan({ savedHomes: [saved] });
  assert.deepEqual(dedup.reasons.property, ['saved_home_has_record']);
  assert.equal(plan({ savedHomes: [{ ...saved, address: '102 Example Ln, Testville, MI 48000' }] }).property, true, 'another property is not a duplicate');
  // A listing checked within 7 days (any non-error answer, history included) is not asked again.
  const listed = plan({ evidence: { captures: [rentcastCapture({ property: 'skipped', listing: 'empty' }, NOW - 3 * DAY)], items: [] } });
  assert.deepEqual(listed.reasons.listing, ['listing_checked_recently']);
  assert.equal(plan({ evidence: { captures: [rentcastCapture({ property: 'skipped', listing: 'ok' }, NOW - 8 * DAY)], items: [] } }).listing, true, 'older than 7 days: checked again');
  // An error is never an answer.
  assert.equal(plan({ evidence: { captures: [rentcastCapture({ property: 'error', listing: 'error' }, NOW - DAY)], items: [] } }).parts.length, 2);
});

test('AC-R2: the listing is asked only for missing or out-of-date price or status (D9, 7 days)', () => {
  assert.deepEqual(plan({ known: { price: '289000' } }).reasons.listing, ['status_missing']);
  assert.deepEqual(plan({ known: {}, evidence: pasted('Status: Active') }).reasons.listing, ['price_missing']);
  const old = pasted(RICH, NOW - 9 * DAY);
  assert.deepEqual(plan({ known: { price: '289000' }, evidence: old }).reasons.listing, ['price_out_of_date', 'status_out_of_date']);
  assert.deepEqual(plan({ known: { price: '289000' }, evidence: pasted(RICH, NOW - 6 * DAY) }).reasons.listing, ['fresh_price_and_status']);
  assert.ok(plan({ known: ALL_KNOWN, evidence: pasted(RICH), trigger: 'latest' }).listing, '"Check for the latest" asks for it');
  // A historical RentCast listing is never a current price or status.
  const historical = { captures: [rentcastCapture({ property: 'ok', listing: 'ok' }, NOW - 9 * DAY, { listingStatus: { value: 'inactive', capturedAt: iso(NOW - 9 * DAY) }, historicalListing: true })], items: [] };
  assert.equal(E.evidenceChecks(historical).status, null);
});

test('AC-R2: "relevant" is the requesting member’s own priorities; a co-buyer’s are never read', () => {
  const known = { ...ALL_KNOWN };
  assert.deepEqual(E.missingRecordNeeds(known, null), []);
  const garage = addCriterion(defaultPriorities(), { categoryKey: 'exterior', label: 'Garage', kind: 'check' }, 'important');
  const firstFloor = addCriterion(defaultPriorities(), { categoryKey: 'features', label: 'First-Floor Primary', kind: 'check' }, 'must');
  const budget = { ...defaultPriorities(), budget: { value: '350000', tier: 'must' } };
  assert.deepEqual(E.missingRecordNeeds(known, garage), ['garage']);
  assert.deepEqual(E.missingRecordNeeds(known, firstFloor), ['stories']);
  assert.deepEqual(E.missingRecordNeeds(known, budget), ['hoaFee', 'tax']);
  assert.deepEqual(E.missingRecordNeeds({ ...known, garageType: 'attached' }, garage), [], 'a known garage meets the need');
  // Two members, one home: each plan reads only the priorities it is given.
  const evidence = pasted(RICH);
  assert.deepEqual(plan({ known, evidence, priorities: garage }).parts, ['property'], 'member A (garage) needs the record');
  assert.deepEqual(plan({ known, evidence, priorities: defaultPriorities() }).parts, [], 'member B (no garage criterion) does not');
  // The plan's only priorities input is one member's; Add Home passes its own member's.
  assert.match(modal, /enrichmentPlan\(\{\s*address, established, known: opts\.fresh \? \{\} : formRef\.current, evidence: draftEvidenceFor\(address\), priorities,/);
});

/* ------------------------------ AC-R3: history only ------------------------------ */

const records = (property, listing, at = NOW) => ({
  property: property ? { status: 'ok', record: P.rentCastRecord(property, 'property'), requestedAt: iso(at) } : { status: 'skipped' },
  listing: listing ? { status: 'ok', record: P.rentCastRecord(listing, 'listing'), requestedAt: iso(at) } : { status: 'skipped' },
});

test('AC-R3: Inactive, or last seen over 7 days before the request, is history only: no current price or status; "Paste the listing" offered', () => {
  const fresh = P.lookupResponse(records(documentedProperty(), documentedSaleListing({ lastSeenDate: iso(NOW - 2 * DAY) })), { address: ADDRESS, now: NOW }).body;
  assert.equal(fresh.fields.price, '289000');
  assert.equal(fresh.noCurrentListing, false);
  for (const listing of [documentedSaleListing({ status: 'Inactive', lastSeenDate: iso(NOW - DAY) }), documentedSaleListing({ lastSeenDate: iso(NOW - 10 * DAY) })]) {
    const body = P.lookupResponse(records(documentedProperty(), listing), { address: ADDRESS, now: NOW }).body;
    assert.equal(body.fields.price, undefined, 'no current price');
    assert.equal(body.fields.daysOnMarket, undefined, 'no current days on market');
    assert.equal(body.noCurrentListing, true);
    assert.match(body.listingFacts.find((fact) => fact.key === 'lastKnownPrice')?.value || '', /not a current asking price/);
    assert.match(body.listingFacts.find((fact) => fact.key === 'status')?.value || '', /Inactive|Not current/);
    // The capture is marked history: it never counts as a current status.
    const [capture] = capturesFromImportResult({ ...body, source: 'rentcast', searchedAddress: ADDRESS }, { address: ADDRESS, addedAt: iso(NOW) });
    assert.equal(capture.capture.historicalListing, true);
    assert.ok(!capture.items.some((item) => item.concept === 'price'));
  }
  // No listing at all: the same plain message.
  assert.equal(P.lookupResponse({ property: records(documentedProperty(), null).property, listing: { status: 'empty', requestedAt: iso(NOW) } }, { address: ADDRESS, now: NOW }).body.noCurrentListing, true);
  // Not asked: nothing said about the listing.
  assert.equal(P.lookupResponse(records(documentedProperty(), null), { address: ADDRESS, now: NOW }).body.noCurrentListing, undefined);
  // Add Home says it plainly and offers the paste.
  assert.match(modal, /const NO_CURRENT_LISTING = 'There’s no current listing on file for this address\.';/);
  assert.match(modal, /<ClipboardPaste size=\{15\} aria-hidden="true" \/> Paste the listing<\/button>/);
  assert.match(modal, /setNoListingFor\(data\.noCurrentListing \? address : ''\);/);
});

/* --------------------- AC-R4: requests never exceed the lookup before 5d --------------------- */

test('AC-R4: the limits count requests: 40 per 10 minutes per user, 16 per Add Home session', () => {
  assert.equal(USER_REQUEST_LIMIT, 40);
  assert.equal(USER_LOOKUP_LIMIT * 2, USER_REQUEST_LIMIT);
  const limiter = createLookupLimiter();
  for (let i = 0; i < 19; i += 1) assert.equal(limiter.take('u', 1000, { units: 2 }).allowed, true);
  assert.equal(limiter.take('u', 1000, { units: 1 }).allowed, true, '39 of 40');
  assert.equal(limiter.take('u', 1000, { units: 2 }).allowed, false, 'never half a request');
  assert.equal(limiter.take('u', 1000, { units: 1 }).allowed, true, '40 of 40');
  assert.equal(limiter.take('u', 1000, { units: 1 }).allowed, false);
  assert.equal(L.SESSION_REQUEST_LIMIT, 16);
  assert.equal(L.sessionGate({ parts: ['property', 'listing'], requestsMade: 15 }), 'session_limit');
  assert.equal(L.sessionGate({ parts: ['listing'], requestsMade: 15 }), null);
  assert.equal(L.sessionGate({ parts: ['listing'], requestsMade: 0, cooldownUntil: 10, now: 5 }), 'cooldown');
  assert.equal(L.sessionGate({ parts: [], requestsMade: 99 }), null, 'nothing to request, nothing to refuse');
  assert.match(route, /limit: configured \* REQUESTS_PER_LOOKUP/);
});

// A seeded generator, so a failure is reproducible.
function random(seed) { let x = seed >>> 0; return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 2 ** 32; }; }

// Main is the lookup before 5d (both endpoints per network lookup; a 200 answer
// kept whole for the session; 8 lookups). 5d is the real plan, session cache,
// gate and failure rule. Both see the same endpoint answers at each step and the
// same import actions (Find of an address, with or without pasted text or a
// link). The busy cooldown is the same rule in both (a 429 answer starts it) and
// only ever removes requests, so it is left out of the model.
test('AC-R4: property test: over random Add Home sessions, requests under 5d never exceed main (at every step)', () => {
  const KEYS = ['100 Example Ln, Testville, MI 48000', '102 Example Ln, Testville, MI 48000', '104 Example Ln, Testville, MI 48000', '106 Example Ln, Testville, MI 48000'];
  const PASTES = [null, RICH, `${RICH}\nYear built: 1978\nLot: 8,712 sq ft\nSingle family home`, '$289,000'];
  const OUTCOMES = ['ok', 'ok', 'ok', 'empty', 'error'];
  let sessions = 0;
  for (let seed = 1; seed <= 400; seed += 1) {
    const rand = random(seed);
    const pick = (list) => list[Math.floor(rand() * list.length)];
    // main: one cache entry per property after any 200 answer; 8 network lookups; 2 requests each.
    const main = { cache: new Set(), lookups: 0, requests: 0, last: '' };
    // 5d: the real plan, session cache, gate and composer.
    const next = { cache: new Map(), requests: 0, last: '' };
    const priorities = pick([null, defaultPriorities(), addCriterion(defaultPriorities(), { categoryKey: 'exterior', label: 'Garage', kind: 'check' }, 'must')]);
    for (let step = 0; step < 14; step += 1) {
      const address = pick(KEYS);
      const paste = pick(PASTES);
      const urlOnly = rand() < 0.3;
      // The endpoints' answers at this step, the same for both.
      const answer = { property: pick(OUTCOMES), listing: pick(OUTCOMES) };
      // A response is a 200 unless a part failed and none found a record
      // (rentcastParts.lookupResponse; an empty answer is not a record). Main
      // and 5d use the same rule.
      const answered200 = (parts) => !(parts.some((part) => answer[part] === 'error') && !parts.some((part) => answer[part] === 'ok'));
      // main
      if (address !== main.last) {
        if (main.cache.has(address)) main.last = address;
        else if (main.lookups < 8) {
          main.lookups += 1; main.requests += 2;
          if (answered200(['property', 'listing'])) { main.cache.add(address); main.last = address; }
        }
      }
      // 5d
      if (address !== next.last) {
        const evidence = paste ? (() => { const { capture, items } = captureFromExtraction(extractListingEvidence(`${address}\n${paste}`, { capturedAt: iso(NOW), searchType: 'purchase' }), { address }); return { captures: [capture], items }; })() : null;
        const known = paste ? Object.fromEntries(evidence.items.filter((item) => item.matchUse === 'applied' || ['price', 'beds', 'baths', 'sqft', 'lotSize', 'yearBuilt', 'propertyType'].includes(item.concept)).map((item) => [item.concept, String(item.value)])) : {};
        const held = L.sessionParts(next.cache, address, 'sale');
        const p = E.enrichmentPlan({ address, established: established(address), known, evidence, priorities, session: held, now: NOW, urlOnly });
        if (!p.parts.length) next.last = address;
        else if (!L.sessionGate({ parts: p.parts, requestsMade: next.requests })) {
          next.requests += p.parts.length;
          if (!answered200(p.parts)) {
            // As HomeModal: a one-part failure is kept; from a failed response
            // only the parts that answered (no record) are kept, never an error.
            L.rememberFailure(next.cache, address, 'sale', p.parts, 'unavailable');
            L.rememberParts(next.cache, address, 'sale', Object.fromEntries(p.parts.filter((part) => answer[part] === 'empty').map((part) => [part, { status: 'empty', requestedAt: iso(NOW) }])));
          } else {
            L.rememberParts(next.cache, address, 'sale', Object.fromEntries(p.parts.map((part) => [part, answer[part] === 'error' ? { status: 'error', reason: 'unavailable' } : { status: answer[part], requestedAt: iso(NOW) }])));
            next.last = address;
          }
        }
      }
      assert.ok(next.requests <= main.requests, `seed ${seed} step ${step}: 5d ${next.requests} > main ${main.requests}`);
    }
    sessions += 1;
  }
  assert.equal(sessions, 400);
});

test('AC-R4: a lookup asks only the parts named; one part is one request; a split lookup combines exactly as one', async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(new URL(String(url)).pathname);
    return new Response(JSON.stringify(String(url).includes('/v1/properties') ? [documentedProperty()] : [documentedSaleListing({ lastSeenDate: iso(NOW - DAY) })]), { status: 200 });
  };
  try {
    const both = await lookupRentCast(ADDRESS, 'sale', 'k', { now: NOW });
    assert.deepEqual(calls.splice(0).sort(), ['/v1/listings/sale', '/v1/properties']);
    const property = await lookupRentCast(ADDRESS, 'sale', 'k', { parts: ['property'], now: NOW });
    assert.deepEqual(calls.splice(0), ['/v1/properties']);
    assert.equal(property.body.records.listing.status, 'skipped');
    assert.equal(property.body.sources.listing, 'skipped');
    const listing = await lookupRentCast(ADDRESS, 'sale', 'k', { parts: ['listing'], now: NOW });
    assert.deepEqual(calls.splice(0), ['/v1/listings/sale']);
    // Add Home holds the property part and fetches the listing later: the same answer as one lookup.
    const combined = P.lookupResponse({ property: property.body.records.property, listing: listing.body.records.listing }, { address: ADDRESS }).body;
    const { records: _r, requestedAt: _t, ...oneLookup } = both.body;
    assert.deepEqual(combined, oneLookup);
  } finally { globalThis.fetch = realFetch; }
  // The route accepts only a valid, non-empty subset; nothing named means both (earlier callers).
  assert.deepEqual(P.lookupParts(undefined), ['property', 'listing']);
  assert.deepEqual(P.lookupParts(['listing', 'property']), ['property', 'listing']);
  for (const bad of [[], ['property', 'property'], ['photos'], 'property', null, ['property', 'listing', 'x']]) assert.equal(P.lookupParts(bad), null, JSON.stringify(bad));
  assert.match(route, /const parts = lookupParts\(body\.parts\);\s*if \(!parts\) \{\s*return NextResponse\.json\(\{ error: 'Choose what to look up\.' \}, \{ status: 400 \}\);/);
  assert.match(modal, /body: JSON\.stringify\(\{ address, mode: lookupMode, parts: plan\.parts \}\)/);
});

test('AC-R4: the session cache is per endpoint (kind|addr|part); a no-record answer is kept, a failed response is not', () => {
  assert.equal(L.lookupCacheKey(ADDRESS, 'sale', 'property'), `${L.lookupCacheKey(ADDRESS, 'sale')}|property`);
  assert.notEqual(L.lookupCacheKey(ADDRESS, 'sale', 'property'), L.lookupCacheKey(ADDRESS, 'rental', 'property'));
  const cache = new Map();
  L.rememberParts(cache, ADDRESS, 'sale', { property: { status: 'empty', requestedAt: iso(NOW) }, listing: { status: 'skipped' } });
  assert.deepEqual(L.sessionParts(cache, ADDRESS.replace('Ln', 'Lane'), 'sale'), { property: { status: 'empty', requestedAt: iso(NOW) }, listing: null });
  // Package 5d review: from a failed response HomeModal keeps only the parts
  // that answered (no record included), never the failed part; without
  // per-part outcomes it keeps nothing and returns.
  const lookup = modal.match(/const lookupAddress = async \(rawAddress, opts = \{\}\) => \{[\s\S]*?\n {2}\};/)[0];
  const failed = lookup.slice(lookup.indexOf('if (!res.ok) {'), lookup.indexOf('// Kept per endpoint'));
  assert.match(failed, /const answered = Object\.fromEntries\(Object\.entries\(body\.records\)\.filter\(\(\[, entry\]\) => entry && entry\.status !== 'skipped' && entry\.status !== 'error'\)\);\n\s+rememberParts\(lookupCache\.current, address, lookupMode, answered\);/);
  assert.match(failed, /\} else \{\n\s+if \(stillCurrent\(\)\) lookupFailed\(body\.reason, address, previousLookup\); else dropAnswer\(\);\n\s+return;/);
  assert.equal((failed.match(/rememberParts\(/g) || []).length, 1);
});

test('AC-R4: Add Home makes no request until an import action, and none for what the session already holds', () => {
  const lookup = modal.match(/const lookupAddress = async \(rawAddress, opts = \{\}\) => \{[\s\S]*?\n {2}\};/)[0];
  const at = (needle) => lookup.indexOf(needle);
  for (const needle of ['findHomeByAddress(existingHomes, address)', 'isAddressEstablished(', 'sessionParts(', 'enrichmentPlan(', 'sessionGate(']) assert.ok(at(needle) > 0 && at(needle) < at("fetch('/api/import-listing'"), needle);
  assert.match(lookup, /if \(plan\.parts\.length\) \{/, 'a plan with nothing to ask makes no request');
  assert.equal((modal.match(/fetch\('\/api\/import-listing'/g) || []).length, 1);
  // The only callers are buyer actions: Find/Look up, and Use address.
  assert.equal((modal.match(/lookupAddress\(/g) || []).length, 3, 'three buyer actions: Find (link), Find (address), Use address');
  // A shared link opens Add Home with no request; the button names the address.
  assert.match(modal, /if \(autoFindOnMount && findInput\.trim\(\) && isLikelyListingUrl\(findInput\.trim\(\)\) && !extractAddressFromListingUrl\(findInput\.trim\(\)\)\?\.address\) handleFind\(\);/);
  assert.match(modal, /linkAddress \? `Look up \$\{splitAddressLines\(linkAddress\)\.line1 \|\| linkAddress\}` : `Find \$\{vocabulary\.singularLower\}`/);
  assert.match(modal, /From the link: <b>\{linkAddress\}<\/b>\. Looking it up confirms this is the address/);
});

/* ------------------------------ AC-R5: the budget guard ------------------------------ */

test('AC-R5: budgetDecision gives alert at ≥ 80% and stop at ≥ 100%; with used = null it is inert and documented as unenforced (F-1)', () => {
  assert.equal(B.budgetDecision({ used: 79, allowance: 100 }), 'ok');
  assert.equal(B.budgetDecision({ used: 80, allowance: 100 }), 'alert');
  assert.equal(B.budgetDecision({ used: 99, allowance: 100 }), 'alert');
  assert.equal(B.budgetDecision({ used: 100, allowance: 100 }), 'stop');
  assert.equal(B.budgetDecision({ used: 250, allowance: 100 }), 'stop');
  for (const input of [{}, { used: null, allowance: 100 }, { used: 500, allowance: null }, { used: 'x', allowance: 100 }, { used: 5, allowance: 0 }]) assert.equal(B.budgetDecision(input), 'ok', JSON.stringify(input));
  assert.deepEqual(B.currentRentCastUsage(), { used: null, allowance: null, enforced: false });
  assert.equal(B.budgetDecision(B.currentRentCastUsage()), 'ok', 'inert today');
  // Unenforced, in those words, in the code, the route and the spec.
  assert.match(read('src/lib/rentcastBudget.js'), /THE GUARD IS UNENFORCED\./);
  assert.match(route, /UNENFORCED: there is no durable usage\s+\/\/ counter/);
  assert.match(read('docs/property-evidence-match-spec.md'), /\*\*The guard is unenforced\.\*\*/);
  // A stop answers before any request (before the limiter too) and sends Add Home to the manual path.
  assert.ok(route.indexOf("budgetDecision(currentRentCastUsage()) === 'stop'") < route.indexOf('limiter.take('));
  assert.ok(route.indexOf("reason: 'budget'") < route.indexOf('await lookupRentCast('));
  assert.match(modal, /budget: 'Property lookups are paused right now\. Add this home by its address now/);
});

/* ------------------- AC-R6: the saved-home check (not activated, F-1) ------------------- */

function savedHome(captures, extra = {}) {
  return { ...emptyHome(), id: 'home-1', address: ADDRESS, ...ALL_KNOWN, listingImport: { evidence: { version: 1, captures, items: [], conflicts: [], attribution: {} } }, ...extra };
}

test('AC-R6: the saved-home check follows the same rules: 180 days for the record (F-3), 7 for the listing, decision-makers only', () => {
  const garage = addCriterion(defaultPriorities(), { categoryKey: 'exterior', label: 'Garage', kind: 'check' }, 'must');
  const at179 = savedHome([rentcastCapture({ property: 'empty', listing: 'skipped' }, NOW - 179 * DAY)]);
  const reuse = E.savedHomeLookupPlan({ home: at179, canEdit: true, priorities: garage, now: NOW });
  assert.deepEqual(reuse.reasons.property, ['record_on_file'], 'a no-record answer is reused for 180 days');
  const at181 = savedHome([rentcastCapture({ property: 'empty', listing: 'skipped' }, NOW - 181 * DAY)]);
  assert.deepEqual(E.savedHomeLookupPlan({ home: at181, canEdit: true, priorities: garage, now: NOW }).parts, ['property', 'listing']);
  assert.equal(E.PROPERTY_RECHECK_DAYS, 180);
  // Nothing missing and a fresh listing: disabled, with a reason.
  const upToDate = savedHome([rentcastCapture({ property: 'ok', listing: 'ok' }, NOW - 3 * DAY, { listingStatus: { value: 'active', capturedAt: iso(NOW - 3 * DAY) } })]);
  const none = E.savedHomeLookupPlan({ home: upToDate, canEdit: true, priorities: null, now: NOW });
  assert.equal(none.eligible, false);
  assert.equal(none.label, 'Checked 3 days ago');
  assert.match(none.disabledReason, /up to date/);
  // Record checked, listing old: "Property record checked on …; listing will be checked".
  const listingOld = savedHome([rentcastCapture({ property: 'ok', listing: 'ok' }, NOW - 18 * DAY, { listingStatus: { value: 'active', capturedAt: iso(NOW - 18 * DAY) } })], { price: '' });
  const label = E.savedHomeLookupPlan({ home: listingOld, canEdit: true, priorities: null, now: NOW });
  assert.deepEqual(label.parts, ['listing']);
  assert.equal(label.label, 'Property record checked on Dec 2; listing will be checked');
  // A co-buyer who cannot edit, or a realtor: never eligible.
  assert.equal(E.savedHomeLookupPlan({ home: listingOld, canEdit: false, now: NOW }).eligible, false);
});

const files = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url)).flatMap((name) => {
  const path = join(dir, name);
  return statSync(new URL(`../${path}`, import.meta.url)).isDirectory() ? files(path) : [path];
});

test('AC-R6: no control for a saved-home check ships (F-1); opening a home, Home Facts, a co-buyer or a realtor makes no request', () => {
  const source = files('src').filter((path) => /\.(jsx?|mjs)$/.test(path));
  // The only caller of the lookup route is Add Home's import action.
  const callers = source.filter((path) => read(path).includes("fetch('/api/import-listing'"));
  assert.deepEqual(callers, ['src/components/HomeModal.jsx']);
  // Nothing calls the saved-home plan, and no "Check property records" control exists.
  const users = source.filter((path) => path !== 'src/lib/rentcastEnrichment.js' && /savedHomeLookupPlan|from '[^']*rentcastEnrichment'/.test(read(path)));
  assert.deepEqual(users, ['src/components/HomeModal.jsx'], 'Add Home imports enrichmentPlan only');
  assert.doesNotMatch(modal, /savedHomeLookupPlan/);
  for (const path of source.filter((file) => !file.startsWith('src/lib/'))) assert.doesNotMatch(read(path), /Check property records/, path);
  for (const path of ['src/components/HomeOverlay.jsx', 'src/components/HomeFacts.jsx', 'src/components/PropertyEvidenceReview.jsx', 'src/components/MatchCriteria.jsx']) {
    try { assert.doesNotMatch(read(path), /import-listing|lookupRentCast|enrichmentPlan/, path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
});

test('AC-R6: no test or QA script can send a live RentCast request', () => {
  const scripts = [...files('test'), ...files('scripts/qa'), ...files('scripts/visual')].filter((path) => /\.(m?js)$/.test(path));
  for (const path of scripts) {
    const text = read(path);
    // A script may name the host only to intercept it (the QA fixture answers it in-process).
    if (/api\.rentcast\.io/.test(text) && !/rentcast-real-fixtures|rentcast-fixture\.mjs|property-evidence-5d\.test/.test(path)) assert.fail(`${path} names the RentCast host`);
  }
  assert.match(read('scripts/qa/rentcast-fixture.mjs'), /if \(url && url\.startsWith\('https:\/\/api\.rentcast\.io\/'\)\) \{/);
  // The visual QA answers the app route itself; nothing reaches the server's RentCast call.
  assert.match(read('scripts/visual/property-evidence-5d.mjs'), /page\.route\('\*\*\/api\/import-listing'/);
});

/* ------------------------------ 5a–5c safeguards kept ------------------------------ */

test('5a–5c safeguards: confirm-first stays (F-4); a lookup result becomes evidence through the same capture path', () => {
  assert.equal(EXTRACTED_FACTS_AUTO_APPLY, false);
  // A one-part lookup still becomes a capture, naming the endpoint it asked.
  const body = P.lookupResponse(records(documentedProperty(), null), { address: ADDRESS, now: NOW }).body;
  const snapshot = listingImportSnapshot({ ...body, source: 'rentcast', searchedAddress: ADDRESS }, iso(NOW), { addedBy: 'owner', address: ADDRESS });
  const evidence = evidenceForAddress(snapshot, ADDRESS);
  const capture = evidence.captures.find((entry) => entry.source === 'rentcast_property');
  assert.ok(capture, JSON.stringify(evidence.captures.map((entry) => entry.source)));
  assert.deepEqual(capture.endpoints, { property: 'ok', listing: 'skipped' });
  assert.equal(E.evidenceChecks(evidence).property, NOW);
  assert.equal(E.evidenceChecks(evidence).listing, null, 'a skipped listing is not a check');
});
