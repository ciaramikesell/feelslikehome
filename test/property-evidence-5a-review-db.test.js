// Package 5a review corrections, on real Postgres through the real save paths
// (docs/property-evidence-match-spec.md §2.3, §6, §12.1):
//  1. Add Home's pasted text persists the full Extraction V2 evidence (facts,
//     claims, conflicts, status, provenance, bounded quotes), never the raw
//     text, and Match is unchanged;
//  2. property identity holds on capture creation, insert, snapshot
//     replacement, merge and append; a supplied address never overrides the
//     evidence's own identity; address changes and mixed captures are covered;
//  3. the 256 KB limit refuses every evidence write visibly and keeps what is stored;
//  4. a home added by hand (attribution only) renders its authors and is never
//     treated as a listing import.
// Every save here goes through saveHomePersonalAndShared, saveHomeSharedFields
// or appendListingEvidence as a signed-in member, as the app does.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';

register('./support/aliasHooks.mjs', import.meta.url);
const { acceptInvitation, appendListingEvidence, createInvitation, getHomesForUser, saveHomePersonalAndShared, saveHomeSharedFields } = await import('../src/lib/supabase/collaboration.js');
const ev = await import('../src/lib/propertyEvidence.js');
const { extractListingEvidence } = await import('../src/lib/extractListing.js');
const { listingImportSnapshot } = await import('../src/lib/importSnapshot.js');
const { parseListingTextFindings, computeMatch } = await import('../src/lib/matching.js');
const { mergeImportFields, resolveImport } = await import('../src/lib/importDomain.js');
const { combineImportResults, importResultWithHomeFacts, importResultWithOfferedFacts } = await import('../src/lib/listingTextHomeFacts.js');
const { listingTextEvidence } = await import('../src/lib/listingTextAnswers.js');
const { fieldProvenanceTag, hasImportSnapshot, ATTRIBUTION_LABELS } = await import('../src/lib/homeProvenance.js');
const { homeFactSections, homeFactsWelcome } = await import('../src/lib/homeFacts.js');
const { emptyHome, normalizePriorities } = await import('../src/lib/constants.js');
const { applySearchChoice } = await import('../src/lib/onboarding.js');
const { addCriterion } = await import('../src/lib/searchProfile.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
let db;
const ids = {};
before(async () => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase();
  ids.owner = db.createUser({ email: 'owner.review5a@example.com' });
  ids.coBuyer = db.createUser({ email: 'cobuyer.review5a@example.com' });
  ids.search = db.admin(`select id from public.searches where user_id = '${ids.owner}'`)[0].id;
  const invitation = await createInvitation(db.clientFor(ids.owner), ids.search, ids.owner, 'cobuyer.review5a@example.com', 'co_buyer');
  assert.equal((await acceptInvitation(db.clientFor(ids.coBuyer), invitation.token)).success, true);
});
after(() => db?.drop());

const jsonb = (value) => `$flh$${JSON.stringify(value)}$flh$::jsonb`;
const rowOf = (homeId) => db.admin(`select * from public.homes where id = '${homeId}'`)[0];
const homesAt = (address) => db.admin(`select count(*)::int as n from public.homes where address = '${address.replace(/'/g, "''")}'`)[0].n;
const homeAs = async (user, homeId) => (await getHomesForUser(db.clientFor(user), user, ids.search)).find((item) => item.id === homeId);
const SENTINEL = 'ZZ-REVIEW-RAW-SENTINEL-4410';

// The import Add Home's paste builds (HomeModal runAutofill), from the same
// helpers: the basics it applies, the text evidence and the Extraction V2
// reading, beside an optional property lookup.
function pastedImport(text, { address = '', providerResult = null, capturedAt = '2026-12-20T10:00:00.000Z' } = {}) {
  const findings = parseListingTextFindings(text, 'purchase').filter((finding) => finding.concept !== 'garageSpaces');
  const base = { ...emptyHome(), address };
  const result = resolveImport(findings, base);
  const form = mergeImportFields(base, result.fieldPatch);
  const extraction = extractListingEvidence(text, { capturedAt, searchType: 'purchase' });
  const importResult = combineImportResults(providerResult, { ...result, fields: result.fieldPatch, suggestions: [], descriptionFeatures: listingTextEvidence(text), source: 'raw-text', extraction });
  return { form, importResult };
}
// The snapshot Add Home's Save builds from it (HomeModal submit).
const snapshotFor = (form, importResult, { addedBy, importedAt = '2026-12-20T10:00:05.000Z' } = {}) => listingImportSnapshot(
  importResultWithOfferedFacts(importResultWithHomeFacts(importResult, {}, form), []), importedAt, { addedBy, address: form.address },
);

const listingText = (address, extra = []) => [
  address,
  'Status: Active',
  '$450,000',
  '4 bd 2.5 ba 2,140 sqft',
  'Basement: Finished',
  'Fireplace: None',
  'Has HOA: No',
  'HOA: Yes',
  'Move-in ready and full of charm.',
  `Private remark ${SENTINEL} that is never stored.`,
  ...extra,
].join('\n');

function priorities() {
  let next = applySearchChoice(normalizePriorities({}), 'home_buy');
  for (const [label, tier] of [['Fireplace', 'must'], ['Finished basement', 'important']]) next = addCriterion(next, { categoryKey: 'features', label, kind: 'check' }, tier);
  return next;
}

// A valid capture big enough to push a snapshot past the hard limit.
function hugeEntry(address, capturedAt = '2026-12-22T00:00:00.000Z') {
  const facts = Array.from({ length: 2500 }, (_, i) => ({ concept: `c${i}`, value: `v${i}`, kind: 'reported_fact', matchUse: 'after_confirmation', evidence: 'x'.repeat(200) }));
  return ev.captureFromExtraction({ source: 'pasted_text', capturedAt, facts, claims: [], conflicts: [] }, { address });
}

/* ------------------------- 1. Add Home paste persistence ------------------------- */

dbTest('Add Home pasted text persists the full Extraction V2 evidence, never the raw text, and Match is unchanged', async () => {
  const address = '412 Birch Ave, Testville, MI 48000';
  const { form, importResult } = pastedImport(listingText(address));
  assert.ok(importResult.extraction, 'the paste keeps its Extraction V2 reading with the import');
  const listingImport = snapshotFor(form, importResult, { addedBy: ids.owner });
  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...form, listingImport }, ids.owner, ids.search);

  const row = rowOf(saved.id);
  const stored = row.listing_import;
  assert.ok(!JSON.stringify(row).includes(SENTINEL), 'the raw text is not stored anywhere on the row');
  assert.equal('extraction' in stored, false, 'the in-memory reading itself is never stored');
  const [capture] = stored.evidence.captures;
  assert.equal(stored.evidence.captures.length, 1, 'one capture for one paste');
  assert.equal(capture.source, 'pasted_text');
  assert.equal(capture.extractionVersion, 2);
  assert.equal(capture.capturedAt, '2026-12-20T10:00:00.000Z');
  assert.equal(capture.addedBy, ids.owner);
  assert.equal(capture.addressKey, '412|birch|ave|||48000');
  assert.deepEqual(capture.listingStatus, { value: 'active', capturedAt: '2026-12-20T10:00:00.000Z', quote: 'Status: Active' });
  const item = (concept) => stored.evidence.items.find((entry) => entry.concept === concept);
  // Reported facts, with their kind, Match use, strength, source and quote.
  assert.deepEqual(['fireplace', 'finishedBasement', 'basementCondition'].map((concept) => [item(concept)?.kind, item(concept)?.matchUse]),
    [['reported_fact', 'after_confirmation'], ['reported_fact', 'after_confirmation'], ['reported_fact', 'after_confirmation']]);
  assert.equal(item('fireplace').quote, 'Fireplace: None');
  assert.equal(item('beds').matchUse, 'applied_field');
  assert.deepEqual(item('beds').captureIds, [capture.id]);
  // Subjective claims: kept as the listing's words, never Match.
  const claim = item('subjectiveClaim');
  assert.deepEqual([claim.kind, claim.matchUse, claim.quote], ['subjective_claim', 'never', 'Move-in ready and full of charm.']);
  // The conflict is kept with its quotes, and the contradicted concept is never a fact.
  const conflict = stored.evidence.conflicts.find((entry) => entry.concept === 'hasHoa');
  assert.deepEqual(conflict.quotes.slice().sort(), ['HOA: Yes', 'Has HOA: No']);
  assert.equal(item('hasHoa'), undefined);
  assert.ok(stored.evidence.items.every((entry) => entry.quote === null || entry.quote.length <= ev.QUOTE_MAX));

  // Match: nothing beyond today's applied basics was applied. A co-buyer's and
  // the owner's Match equal the same home with no evidence at all.
  assert.equal(row.has_hoa, null);
  assert.equal(db.admin(`select count(*)::int as n from public.home_member_state where home_id = '${saved.id}' and checks <> '{}'::jsonb`)[0].n, 0);
  const asCoBuyer = await homeAs(ids.coBuyer, saved.id);
  assert.deepEqual(computeMatch(asCoBuyer, priorities()), computeMatch({ ...asCoBuyer, listingImport: null }, priorities()));
  assert.equal(computeMatch(asCoBuyer, priorities()).score, computeMatch({ ...asCoBuyer, listingImport: null }, priorities()).score);
});

dbTest('a paste after a property lookup keeps both captures; a later paste in Edit Home merges into the stored evidence', async () => {
  const address = '415 Birch Ave, Testville, MI 48000';
  const providerResult = { searchedAddress: address, fields: { address, yearBuilt: '1988' }, sources: { property: 'ok', listing: 'none' }, listingFacts: [], descriptionFeatures: [] };
  const { form, importResult } = pastedImport(listingText(address), { address, providerResult });
  assert.ok(importResult.extraction, 'combineImportResults carries the text reading beside the lookup');
  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...form, listingImport: snapshotFor(form, importResult, { addedBy: ids.owner }) }, ids.owner, ids.search);
  const first = rowOf(saved.id).listing_import.evidence;
  assert.deepEqual(first.captures.map((capture) => capture.source).sort(), ['pasted_text', 'rentcast_property']);
  assert.equal(first.captures.find((capture) => capture.source === 'pasted_text').extractionVersion, 2);

  // Edit Home: the co-buyer pastes newer text for the same home and saves.
  const copy = await homeAs(ids.coBuyer, saved.id);
  const later = pastedImport(`${address}\nStatus: Pending\nRoof: Asphalt shingle, 2019`, { address, capturedAt: '2026-12-23T08:00:00.000Z' });
  const listingImport = listingImportSnapshot(later.importResult, '2026-12-23T08:00:05.000Z', { addedBy: ids.coBuyer, address });
  await saveHomePersonalAndShared(db.clientFor(ids.coBuyer), { ...copy, listingImport }, ids.coBuyer, ids.search);
  const merged = rowOf(saved.id).listing_import.evidence;
  assert.equal(merged.captures.length, 3, 'nothing stored is lost');
  for (const capture of first.captures) assert.ok(merged.captures.some((entry) => entry.id === capture.id));
  assert.equal(merged.captures.find((capture) => capture.addedBy === ids.coBuyer).listingStatus.value, 'pending');
  assert.ok(merged.conflicts.some((conflict) => conflict.concept === 'hasHoa'), 'the earlier conflict is kept');
});

/* -------------------------------- 2. identity -------------------------------- */

dbTest('identity on creation and insert: a supplied address never overrides the evidence, and nothing is saved', async () => {
  const address = '420 Birch Ave, Testville, MI 48000';
  const other = '77 Elsewhere Rd, Testville, MI 48000';
  // Text naming another property, saved on this address: refused while the snapshot is built.
  const otherText = pastedImport(listingText(other), { address: other });
  assert.throws(() => snapshotFor({ ...otherText.form, address }, otherText.importResult, { addedBy: ids.owner }), ev.EvidenceIdentityError);
  // A lookup that searched another property: refused the same way.
  const lookup = { searchedAddress: other, fields: { beds: '3' }, sources: { property: 'ok', listing: 'none' }, listingFacts: [], descriptionFeatures: [] };
  assert.throws(() => listingImportSnapshot(lookup, '2026-12-20T10:00:00.000Z', { address }), ev.EvidenceIdentityError);
  // A lookup whose returned address contradicts its own search: refused.
  assert.throws(() => listingImportSnapshot({ ...lookup, searchedAddress: address, fields: { address: other } }, '2026-12-20T10:00:00.000Z', { address }), ev.EvidenceIdentityError);
  // The same property written two ways is one identity (ZIP against city and state).
  assert.doesNotThrow(() => listingImportSnapshot({ ...lookup, searchedAddress: '420 Birch Avenue, Testville, MI', fields: { address } }, '2026-12-20T10:00:00.000Z', { address }));

  // At insert, a snapshot built for another property is refused and no home is created.
  const forOther = snapshotFor(otherText.form, otherText.importResult, { addedBy: ids.owner });
  await assert.rejects(saveHomePersonalAndShared(db.clientFor(ids.owner), { ...emptyHome(), address, listingImport: forOther }, ids.owner, ids.search), ev.EvidenceIdentityError);
  assert.equal(homesAt(address), 0);
  // A mixed snapshot (one capture for this home, one for another) is refused as a whole.
  const mine = snapshotFor(pastedImport(listingText(address), { address }).form, pastedImport(listingText(address), { address }).importResult, { addedBy: ids.owner });
  const mixed = { ...mine, evidence: ev.mergeEvidence(mine.evidence, forOther.evidence) };
  assert.equal(mixed.evidence.captures.length, 2);
  await assert.rejects(saveHomePersonalAndShared(db.clientFor(ids.owner), { ...emptyHome(), address, listingImport: mixed }, ids.owner, ids.search), ev.EvidenceIdentityError);
  assert.equal(homesAt(address), 0);
  // An item pointing at a capture the snapshot doesn't hold is evidence of unknown origin: refused.
  const orphan = { ...mine, evidence: { ...mine.evidence, items: [...mine.evidence.items, { ...mine.evidence.items[0], id: 'ev_orphan', concept: 'roof', captureIds: ['cap_missing'] }] } };
  await assert.rejects(saveHomePersonalAndShared(db.clientFor(ids.owner), { ...emptyHome(), address, listingImport: orphan }, ids.owner, ids.search), ev.EvidenceIdentityError);
  assert.equal(homesAt(address), 0);
  // The matching snapshot saves.
  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...emptyHome(), address, listingImport: mine }, ids.owner, ids.search);
  assert.equal(rowOf(saved.id).listing_import.evidence.captures[0].addressKey, '420|birch|ave|||48000');
});

dbTest('identity on replacement and append: another property is refused and the stored evidence is untouched', async () => {
  const address = '430 Birch Ave, Testville, MI 48000';
  const other = '78 Elsewhere Rd, Testville, MI 48000';
  const start = pastedImport(listingText(address), { address });
  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...start.form, listingImport: snapshotFor(start.form, start.importResult, { addedBy: ids.owner }) }, ids.owner, ids.search);
  const before = rowOf(saved.id);

  // Edit Home with a newer snapshot about another property, on this address: the whole save is refused.
  const copy = await homeAs(ids.coBuyer, saved.id);
  const otherImport = pastedImport(listingText(other), { address: other, capturedAt: '2026-12-24T00:00:00.000Z' });
  const newerOther = snapshotFor(otherImport.form, otherImport.importResult, { addedBy: ids.coBuyer, importedAt: '2026-12-24T00:00:05.000Z' });
  await assert.rejects(saveHomePersonalAndShared(db.clientFor(ids.coBuyer), { ...copy, baths: '3', listingImport: newerOther }, ids.coBuyer, ids.search), ev.EvidenceIdentityError);
  const afterRefusal = rowOf(saved.id);
  assert.deepEqual(afterRefusal.listing_import, before.listing_import, 'stored evidence untouched');
  assert.equal(afterRefusal.baths, before.baths, 'nothing of the refused save was written');
  assert.equal(afterRefusal.updated_at, before.updated_at);

  // Append: a capture for another property, and an entry smuggling an item of another capture.
  const otherCapture = ev.captureFromExtraction(extractListingEvidence(`${other}\nRoof: Metal`, { capturedAt: '2026-12-24T01:00:00.000Z' }), { address: other });
  await assert.rejects(appendListingEvidence(db.clientFor(ids.owner), saved.id, otherCapture), ev.EvidenceIdentityError);
  const ownCapture = ev.captureFromExtraction(extractListingEvidence(`${address}\nRoof: Metal`, { capturedAt: '2026-12-24T02:00:00.000Z' }), { address });
  const smuggled = { ...ownCapture, items: [...ownCapture.items, { ...otherCapture.items[0] }] };
  await assert.rejects(appendListingEvidence(db.clientFor(ids.owner), saved.id, smuggled), ev.EvidenceIdentityError);
  // A supplied address can't relabel another property's text as this home's.
  assert.throws(() => ev.captureFromExtraction(extractListingEvidence(`${other}\nRoof: Metal`, { capturedAt: '2026-12-24T03:00:00.000Z' }), { address }), ev.EvidenceIdentityError);
  assert.deepEqual(rowOf(saved.id).listing_import, before.listing_import);
  // This home's own capture is accepted.
  await appendListingEvidence(db.clientFor(ids.owner), saved.id, ownCapture);
  assert.equal(rowOf(saved.id).listing_import.evidence.captures.length, 2);
});

dbTest('an address change keeps the earlier evidence on the home but never reads it as the new property’s', async () => {
  const first = '440 Birch Ave, Testville, MI 48000';
  const second = '9 Corrected Ct, Testville, MI 48000';
  const start = pastedImport(listingText(first), { address: first });
  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...start.form, listingImport: snapshotFor(start.form, start.importResult, { addedBy: ids.owner }) }, ids.owner, ids.search);
  const firstEvidence = rowOf(saved.id).listing_import.evidence;

  // Edit Home: the co-buyer corrects the address (their copy carries the stored snapshot, unchanged).
  const copy = await homeAs(ids.coBuyer, saved.id);
  await saveHomePersonalAndShared(db.clientFor(ids.coBuyer), { ...copy, address: second }, ids.coBuyer, ids.search);
  const moved = rowOf(saved.id);
  assert.equal(moved.address, second);
  assert.deepEqual(moved.listing_import.evidence.captures, firstEvidence.captures, 'kept, never lost');
  assert.equal(moved.listing_import.evidence.attribution.address.userId, ids.coBuyer);
  const forSecond = ev.evidenceForAddress(moved.listing_import, second);
  assert.deepEqual([forSecond.captures.length, forSecond.items.length, forSecond.conflicts.length], [0, 0, 0], 'nothing of the first property reads as the second’s');
  assert.equal(ev.evidenceForAddress(moved.listing_import, first).captures.length, 1);

  // Evidence for the old address can no longer be appended; the new one's can.
  const oldCapture = ev.captureFromExtraction(extractListingEvidence(`${first}\nRoof: Metal`, { capturedAt: '2026-12-25T00:00:00.000Z' }), { address: first });
  await assert.rejects(appendListingEvidence(db.clientFor(ids.owner), saved.id, oldCapture), ev.EvidenceIdentityError);
  const newCapture = ev.captureFromExtraction(extractListingEvidence(`${second}\nRoof: Metal`, { capturedAt: '2026-12-25T01:00:00.000Z' }), { address: second });
  await appendListingEvidence(db.clientFor(ids.owner), saved.id, newCapture);
  const mixed = rowOf(saved.id).listing_import;
  assert.deepEqual(ev.evidenceForAddress(mixed, second).captures.map((capture) => capture.id), [newCapture.capture.id]);
  assert.deepEqual(ev.evidenceForAddress(mixed, first).captures.map((capture) => capture.id), firstEvidence.captures.map((capture) => capture.id));

  // The Home Facts autosave path changes the address the same way: kept, filtered.
  await saveHomeSharedFields(db.clientFor(ids.owner), saved.id, { address: first }, { userId: ids.owner });
  const back = rowOf(saved.id).listing_import;
  assert.equal(back.evidence.captures.length, 2);
  assert.deepEqual(ev.evidenceForAddress(back, first).captures.map((capture) => capture.id), firstEvidence.captures.map((capture) => capture.id));
});

/* ------------------------------- 3. size limit ------------------------------- */

dbTest('the 256 KB limit refuses every evidence write visibly and keeps what is stored', async () => {
  const address = '450 Birch Ave, Testville, MI 48000';
  const start = pastedImport(listingText(address), { address });
  const snapshot = snapshotFor(start.form, start.importResult, { addedBy: ids.owner });
  const message = (error) => ev.evidenceRefusalMessage(error);

  // Insert: an oversized snapshot creates no home.
  const oversized = { ...snapshot, evidence: ev.mergeCapture(snapshot.evidence, hugeEntry(address)) };
  assert.ok(ev.evidenceBytes(oversized) > ev.EVIDENCE_HARD_LIMIT_BYTES);
  await assert.rejects(saveHomePersonalAndShared(db.clientFor(ids.owner), { ...start.form, listingImport: oversized }, ids.owner, ids.search),
    (error) => error instanceof ev.EvidenceTooLargeError && /nothing was saved/i.test(message(error)));
  assert.equal(homesAt(address), 0);

  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...start.form, listingImport: snapshot }, ids.owner, ids.search);
  const stored = rowOf(saved.id);

  // Edit Home: a newer, oversized import is refused; facts and evidence stay as stored.
  const copy = await homeAs(ids.coBuyer, saved.id);
  const newer = { ...oversized, importedAt: '2026-12-26T00:00:00.000Z' };
  await assert.rejects(saveHomePersonalAndShared(db.clientFor(ids.coBuyer), { ...copy, baths: '4', listingImport: newer }, ids.coBuyer, ids.search), ev.EvidenceTooLargeError);
  assert.deepEqual(rowOf(saved.id).listing_import, stored.listing_import);
  assert.equal(rowOf(saved.id).baths, stored.baths);

  // Append: refused, stored unchanged.
  await assert.rejects(appendListingEvidence(db.clientFor(ids.owner), saved.id, hugeEntry(address)), ev.EvidenceTooLargeError);
  assert.deepEqual(rowOf(saved.id).listing_import, stored.listing_import);

  // Home Facts autosave: a stored snapshot just under the limit, which the
  // author record would push over. Refused; the fact and the snapshot are unchanged.
  const near = { ...stored.listing_import, evidence: { ...stored.listing_import.evidence, captures: stored.listing_import.evidence.captures.map((capture, i) => (i === 0 ? { ...capture, padding: '' } : capture)) } };
  const room = ev.EVIDENCE_HARD_LIMIT_BYTES - ev.evidenceBytes(near) - 20;
  near.evidence.captures[0].padding = 'p'.repeat(room);
  db.exec(`update public.homes set listing_import = ${jsonb(near)} where id = '${saved.id}'`);
  const full = rowOf(saved.id);
  assert.ok(ev.evidenceBytes(full.listing_import) <= ev.EVIDENCE_HARD_LIMIT_BYTES);
  await assert.rejects(saveHomeSharedFields(db.clientFor(ids.owner), saved.id, { yearBuilt: '1990' }, { userId: ids.owner }), ev.EvidenceTooLargeError);
  assert.deepEqual(rowOf(saved.id).listing_import, full.listing_import);
  assert.equal(rowOf(saved.id).year_built, full.year_built);
  // The editor shows the refusal in its own words, never a database detail.
  assert.match(read('src/components/HomeModal.jsx'), /const refusal = evidenceRefusalMessage\(saveErr\);\n\s+if \(refusal\) setSaveErrorMsg\(refusal\);/);
  assert.equal(message(new Error('duplicate key value violates unique constraint')), null);
});

/* ------------------------ 4. attribution-only snapshots ------------------------ */

dbTest('a home added by hand shows its recorded authors and is never treated as a listing import', async () => {
  const address = '460 Birch Ave, Testville, MI 48000';
  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...emptyHome(), address, beds: '3', price: '410000' }, ids.owner, ids.search);
  const asOwner = await homeAs(ids.owner, saved.id);
  const asCoBuyer = await homeAs(ids.coBuyer, saved.id);
  // The snapshot holds only who entered what.
  assert.deepEqual(Object.keys(asOwner.listingImport), ['evidence']);
  assert.equal(ev.listingContent(asOwner.listingImport), null);
  assert.equal(hasImportSnapshot(asOwner.listingImport), false);
  assert.equal(homeFactsWelcome(asOwner, 'import').title, 'Your home is saved.', 'never welcomed as an imported home');

  // Edit Home tags, as each member sees them.
  const tag = (home, field, viewerId, value = home[field]) => fieldProvenanceTag({ field, value, initialValue: home[field], snapshot: home.listingImport, savedSnapshot: home.listingImport, viewerId });
  assert.deepEqual(tag(asOwner, 'beds', ids.owner), { tone: 'you', label: ATTRIBUTION_LABELS.you });
  assert.deepEqual(tag(asCoBuyer, 'beds', ids.coBuyer), { tone: 'you', label: ATTRIBUTION_LABELS.member });
  assert.equal(tag(asOwner, 'baths', ids.owner)?.label, 'Unknown');
  // A co-buyer's later entry is theirs, through the autosave path.
  await saveHomeSharedFields(db.clientFor(ids.coBuyer), saved.id, { baths: '2' }, { userId: ids.coBuyer });
  const updated = await homeAs(ids.owner, saved.id);
  assert.deepEqual(tag(updated, 'baths', ids.owner), { tone: 'you', label: ATTRIBUTION_LABELS.member });
  assert.deepEqual(tag(await homeAs(ids.coBuyer, saved.id), 'baths', ids.coBuyer), { tone: 'you', label: ATTRIBUTION_LABELS.you });
  // A value written without a record (an untracked path) claims no author, as before.
  db.exec(`update public.homes set sqft = '1500' where id = '${saved.id}'`);
  const untracked = await homeAs(ids.owner, saved.id);
  assert.equal(tag(untracked, 'sqft', ids.owner), null);
  // Never "From listing", anywhere it is read.
  for (const field of ['beds', 'price', 'baths', 'sqft']) assert.notEqual(tag(untracked, field, ids.owner)?.tone, 'listing');
  const provenances = homeFactSections(untracked, priorities()).flatMap((section) => section.rows || []).map((row) => row.provenance);
  assert.ok(!provenances.includes('listing'));
});

/* -------- second review: property identity through merging and reading, on real saves -------- */

dbTest('reproduced on real saves: after an address change, the new property’s evidence never merges with or reads the old one’s', async () => {
  const first = '470 Birch Ave, Testville, MI 48000';
  const second = '11 Corrected Ct, Testville, MI 48000';
  const start = pastedImport(listingText(first), { address: first });
  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...start.form, listingImport: snapshotFor(start.form, start.importResult, { addedBy: ids.owner }) }, ids.owner, ids.search);
  const copy = await homeAs(ids.coBuyer, saved.id);
  await saveHomePersonalAndShared(db.clientFor(ids.coBuyer), { ...copy, address: second }, ids.coBuyer, ids.search);
  // Edit Home on the corrected address: a newer paste stating the same facts in other words.
  const now = await homeAs(ids.coBuyer, saved.id);
  const later = pastedImport(`${second}\nNo fireplace here.\nHas HOA: No\nHOA: Yes, $40/mo`, { address: second, capturedAt: '2026-12-27T00:00:00.000Z' });
  await saveHomePersonalAndShared(db.clientFor(ids.coBuyer), { ...now, listingImport: listingImportSnapshot(later.importResult, '2026-12-27T00:00:05.000Z', { addedBy: ids.coBuyer, address: second }) }, ids.coBuyer, ids.search);
  const stored = rowOf(saved.id).listing_import;
  const fireplace = (evidence) => evidence.items.filter((item) => item.concept === 'fireplace');
  assert.equal(fireplace(stored.evidence).length, 2, 'one item per property, both kept');
  assert.equal(stored.evidence.conflicts.filter((conflict) => conflict.concept === 'hasHoa').length, 2);
  const forSecond = ev.evidenceForAddress(stored, second);
  assert.deepEqual(fireplace(forSecond).map((item) => item.quote), ['No fireplace here.']);
  assert.ok(!JSON.stringify(forSecond).includes('Fireplace: None') && !JSON.stringify(forSecond).includes('HOA: Yes"'), 'nothing the first listing stated reads as the second property’s');
  assert.deepEqual(forSecond.conflicts.map((conflict) => conflict.quotes.slice().sort()), [['HOA: Yes, $40/mo', 'Has HOA: No']]);
  assert.deepEqual(fireplace(ev.evidenceForAddress(stored, first)).map((item) => item.quote), ['Fireplace: None'], 'the first property’s evidence is kept and reads as before');
});

dbTest('reproduced on real saves: a paste stating Unit 2 keeps its unit and its evidence never becomes Unit 3’s', async () => {
  const building = '480 Birch Ave, Testville, MI 48000';
  const unit2 = '480 Birch Ave Unit 2, Testville, MI 48000';
  const unit3 = '480 Birch Ave Unit 3, Testville, MI 48000';
  // Add Home: the draft names the building, the pasted listing names Unit 2.
  const start = pastedImport(listingText(unit2), { address: building });
  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...start.form, address: building, listingImport: snapshotFor({ ...start.form, address: building }, start.importResult, { addedBy: ids.owner }) }, ids.owner, ids.search);
  const [capture] = rowOf(saved.id).listing_import.evidence.captures;
  assert.equal(capture.addressKey, '480|birch|ave||2|48000', 'the fuller identity (Unit 2) is kept');
  // The address is changed to Unit 3: the Unit 2 evidence stays, and is never read as Unit 3's.
  await saveHomeSharedFields(db.clientFor(ids.owner), saved.id, { address: unit3 }, { userId: ids.owner });
  const moved = rowOf(saved.id).listing_import;
  assert.equal(moved.evidence.captures.length, 1);
  const forUnit3 = ev.evidenceForAddress(moved, unit3);
  assert.deepEqual([forUnit3.captures.length, forUnit3.items.length, forUnit3.conflicts.length], [0, 0, 0]);
  // More Unit 2 evidence can't be added to the Unit 3 home; Unit 3's own can.
  const more2 = ev.captureFromExtraction(extractListingEvidence(`${unit2}\nRoof: Metal`, { capturedAt: '2026-12-28T00:00:00.000Z' }), { address: building });
  await assert.rejects(appendListingEvidence(db.clientFor(ids.owner), saved.id, more2), ev.EvidenceIdentityError);
  const own3 = ev.captureFromExtraction(extractListingEvidence(`${unit3}\nRoof: Metal`, { capturedAt: '2026-12-28T01:00:00.000Z' }), { address: unit3 });
  await appendListingEvidence(db.clientFor(ids.owner), saved.id, own3);
  assert.deepEqual(ev.evidenceForAddress(rowOf(saved.id).listing_import, unit3).captures.map((entry) => entry.id), [own3.capture.id]);
  assert.deepEqual(ev.evidenceForAddress(rowOf(saved.id).listing_import, unit2).captures.map((entry) => entry.id), [capture.id]);
});
