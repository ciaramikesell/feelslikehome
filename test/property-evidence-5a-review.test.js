// Package 5a review corrections, pure checks (the persistence paths are
// covered on real Postgres in property-evidence-5a-review-db.test.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('./support/aliasHooks.mjs', import.meta.url);
const ev = await import('../src/lib/propertyEvidence.js');
const { extractListingEvidence } = await import('../src/lib/extractListing.js');
const { listingImportSnapshot } = await import('../src/lib/importSnapshot.js');
const { combineImportResults } = await import('../src/lib/listingTextHomeFacts.js');
const { fieldProvenanceTag, ATTRIBUTION_LABELS } = await import('../src/lib/homeProvenance.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const ADDRESS = '412 Birch Ave, Testville, MI 48000';
const OTHER = '77 Elsewhere Rd, Testville, MI 48000';
const SENTINEL = 'ZZ-PURE-RAW-SENTINEL-1180';
const TEXT = [ADDRESS, 'Status: Active', '4 bd 2 ba', 'Has HOA: No', 'HOA: Yes', 'Sun-drenched and charming.', `Note ${SENTINEL}.`].join('\n');
const reading = (text = TEXT) => extractListingEvidence(text, { capturedAt: '2026-12-20T10:00:00.000Z', searchType: 'purchase' });

test('Add Home keeps the paste’s Extraction V2 reading with the import, and the snapshot stores only its evidence', () => {
  const modal = read('src/components/HomeModal.jsx');
  const autofill = modal.match(/const runAutofill = \(\) => \{[\s\S]*?\n {2}\};/)[0];
  assert.match(autofill, /const extraction = extractListingEvidence\(pasteText, \{ capturedAt: new Date\(\)\.toISOString\(\), searchType: priorities\.searchType \}\);/);
  // 5b review: the text's own result is kept apart (pastedResultRef) and combined with the lookup.
  assert.match(autofill, /const textResult = \{ \.\.\.result, [^\n]*source: 'raw-text', extraction \};/);
  assert.match(autofill, /setImportResult\(combineImportResults\(providerResult, textResult\)\);/);
  // The reading survives a later or earlier lookup being combined with it.
  const text = { source: 'raw-text', fields: { beds: '4' }, extraction: reading() };
  assert.equal(combineImportResults(null, text).extraction, text.extraction);
  const combined = combineImportResults({ searchedAddress: ADDRESS, fields: { address: ADDRESS }, sources: { property: 'ok', listing: 'none' } }, text);
  assert.equal(combined.extraction, text.extraction);
  // The snapshot: evidence only, no raw text, no reading object.
  const snapshot = listingImportSnapshot(combined, '2026-12-20T10:00:05.000Z', { addedBy: 'u1', address: ADDRESS });
  assert.equal('extraction' in snapshot, false);
  assert.ok(!JSON.stringify(snapshot).includes(SENTINEL));
  const pasted = snapshot.evidence.captures.find((capture) => capture.source === 'pasted_text');
  assert.equal(pasted.extractionVersion, 2);
  assert.equal(pasted.listingStatus.value, 'active');
  assert.ok(snapshot.evidence.conflicts.some((conflict) => conflict.concept === 'hasHoa'));
  assert.ok(snapshot.evidence.items.some((item) => item.kind === 'subjective_claim' && item.matchUse === 'never'));
  assert.equal(ev.EXTRACTED_FACTS_AUTO_APPLY, false);
});

test('identity: one property written two ways agrees; a different one contradicts; unknown is not a contradiction', () => {
  assert.equal(ev.addressesContradict('412 Birch Avenue, Testville, MI', ADDRESS), false);
  assert.equal(ev.addressesContradict(ADDRESS, OTHER), true);
  assert.equal(ev.addressesContradict('412 Birch Ave, Testville, MI 48001', ADDRESS), true, 'another ZIP');
  assert.equal(ev.addressesContradict('412 Birch Ave Unit 2, Testville, MI 48000', ADDRESS), false, 'a unit on one side only is not a contradiction');
  assert.equal(ev.addressesContradict('412 Birch Ave Unit 2, Testville, MI 48000', '412 Birch Ave Unit 3, Testville, MI 48000'), true);
  assert.equal(ev.addressesContradict(null, ADDRESS), false);
  // A capture saved with a key only (no address text) is compared part by part.
  const keyOnly = { addressKey: '412|birch|ave|||48000' };
  assert.equal(ev.captureContradictsAddress(keyOnly, '412 Birch Ave, Testville, MI'), false);
  assert.equal(ev.captureContradictsAddress(keyOnly, OTHER), true);
  // Text naming two properties is refused at creation.
  assert.throws(() => ev.captureFromExtraction({ ...reading(), address: { status: 'conflict', value: null, candidates: [] } }, { address: ADDRESS }), ev.EvidenceIdentityError);
  // The text's identity is kept even when the supplied address is partial.
  assert.equal(ev.captureFromExtraction(reading(), { address: '412 Birch Ave' }).capture.addressKey, '412|birch|ave|||48000');
});

test('merge and read: a newer snapshot for another property is refused; stored evidence for an earlier address is kept but not read', () => {
  const mine = listingImportSnapshot({ source: 'raw-text', fields: {}, extraction: reading() }, '2026-12-20T10:00:05.000Z', { address: ADDRESS });
  const theirsReading = reading(TEXT.replace(ADDRESS, OTHER));
  const theirs = listingImportSnapshot({ source: 'raw-text', fields: {}, extraction: theirsReading }, '2026-12-21T10:00:05.000Z', { address: OTHER });
  assert.throws(() => ev.mergeListingImport(mine, theirs, { address: ADDRESS }), ev.EvidenceIdentityError);
  assert.throws(() => ev.mergeListingImport(null, theirs, { address: ADDRESS }), ev.EvidenceIdentityError);
  assert.equal(ev.mergeListingImport(mine, { ...mine }, { address: OTHER }), mine, 'a stale copy is never checked or merged: the stored snapshot stands');
  const both = { ...mine, evidence: ev.mergeEvidence(mine.evidence, theirs.evidence) };
  assert.throws(() => ev.assertSnapshotIdentity(both, ADDRESS), ev.EvidenceIdentityError);
  assert.deepEqual(ev.evidenceForAddress(both, OTHER).captures.map((capture) => capture.id), theirs.evidence.captures.map((capture) => capture.id));
  assert.ok(ev.evidenceForAddress(both, OTHER).items.every((item) => item.captureIds.every((id) => id === theirs.evidence.captures[0].id)));
});

test('size: one rule for every write, refused whole and explained in the app’s own words', () => {
  const small = { evidence: ev.emptyEvidence() };
  assert.equal(ev.assertEvidenceFits(small), small);
  const big = { fields: { notes: 'x'.repeat(ev.EVIDENCE_HARD_LIMIT_BYTES) } };
  assert.throws(() => ev.assertEvidenceFits(big), ev.EvidenceTooLargeError);
  assert.match(ev.evidenceRefusalMessage(new ev.EvidenceTooLargeError(1)), /nothing was saved/);
  assert.match(ev.evidenceRefusalMessage(new ev.EvidenceIdentityError()), /different property/);
  assert.equal(ev.evidenceRefusalMessage({ code: '42501', message: 'row-level security' }), null);
  const collaboration = read('src/lib/supabase/collaboration.js');
  for (const name of ['saveHomePersonalAndShared', 'updateSharedHomeGuarded', 'saveHomeSharedFields']) {
    const body = collaboration.match(new RegExp(`(?:export )?async function ${name}\\([\\s\\S]*?\\n\\}`))[0];
    assert.match(body, /assertEvidenceFits\(/, name);
  }
  assert.match(read('src/lib/propertyEvidence.js'), /export function appendCapture[\s\S]*?return assertEvidenceFits\(/);
});

test('an attribution-only snapshot shows recorded authors and is never an import', () => {
  const manual = { evidence: { ...ev.emptyEvidence(), attribution: { beds: { userId: 'u1', at: 'x', action: 'entered', value: '3' } } } };
  const tag = (field, value, viewerId) => fieldProvenanceTag({ field, value, initialValue: value, snapshot: manual, savedSnapshot: manual, viewerId });
  assert.deepEqual(tag('beds', '3', 'u1'), { tone: 'you', label: ATTRIBUTION_LABELS.you });
  assert.deepEqual(tag('beds', '3', 'u2'), { tone: 'you', label: ATTRIBUTION_LABELS.member });
  assert.equal(tag('beds', '4', 'u1'), null, 'a record for another value names no one');
  assert.equal(tag('sqft', '1500', 'u1'), null, 'no record: nothing claimed, as for any home added by hand');
  assert.equal(tag('baths', '', 'u1').label, 'Unknown');
  assert.equal(ev.listingContent(manual), null);
  assert.match(read('src/components/HomeFactsPreview.jsx'), /added=\$\{hasImportSnapshot\(home\.listingImport\) \? 'import' : 'manual'\}/);
});

/* ---------------- second review: property identity through merging and reading ---------------- */

const UNIT2 = '412 Birch Ave Unit 2, Testville, MI 48000';
const UNIT3 = '412 Birch Ave Unit 3, Testville, MI 48000';
const B = '9 Corrected Ct, Testville, MI 48000';
const captureOf = (address, lines, capturedAt, supplied = address) => ev.captureFromExtraction(
  extractListingEvidence([address, ...lines].join('\n'), { capturedAt, searchType: 'purchase' }), { address: supplied },
);
const fireplaceItems = (evidence) => evidence.items.filter((item) => item.concept === 'fireplace');

test('reproduced: the same statement about two properties stays two items, and each reads only its own quote', () => {
  let evidence = ev.mergeCapture(ev.emptyEvidence(), captureOf(ADDRESS, ['Fireplace: None', 'Has HOA: No', 'HOA: Yes'], '2026-12-20T00:00:00.000Z'));
  evidence = ev.mergeCapture(evidence, captureOf(B, ['No fireplace here.', 'Has HOA: No', 'HOA: Yes, $40/mo'], '2026-12-21T00:00:00.000Z'));
  const [a, b] = evidence.captures;
  // Stored: one item per property, never merged across them.
  const items = fireplaceItems(evidence);
  assert.equal(items.length, 2);
  assert.deepEqual(items.map((item) => item.captureIds), [[a.id], [b.id]]);
  assert.notEqual(items[0].id, items[1].id);
  assert.equal(evidence.conflicts.filter((conflict) => conflict.concept === 'hasHoa').length, 2, 'a conflict per property');
  // Read for each property: only that property's quotes, with their capture.
  const forB = ev.evidenceForAddress({ evidence }, B);
  assert.deepEqual(fireplaceItems(forB).map((item) => [item.quote, item.quotesByCapture]), [['No fireplace here.', { [b.id]: 'No fireplace here.' }]]);
  assert.ok(!JSON.stringify(forB).includes('Fireplace: None'), 'no line of the first property is read as the second’s');
  assert.deepEqual(forB.conflicts.map((conflict) => conflict.quotes.slice().sort()), [['HOA: Yes, $40/mo', 'Has HOA: No']]);
  const forA = ev.evidenceForAddress({ evidence }, ADDRESS);
  assert.deepEqual(fireplaceItems(forA).map((item) => item.quote), ['Fireplace: None']);
  assert.ok(!JSON.stringify(forA).includes('No fireplace here.') && !JSON.stringify(forA).includes('$40/mo'));
  // Both properties' evidence is kept on the home.
  assert.equal(evidence.captures.length, 2);
});

test('same-property repeats still merge, each quote keeping the capture that stated it; older entries merge too', () => {
  const first = captureOf(ADDRESS, ['Fireplace: None'], '2026-12-20T00:00:00.000Z');
  // The same property, its address written another way.
  const again = captureOf('412 Birch Avenue, Testville, MI', ['Fireplace: none'], '2026-12-22T00:00:00.000Z', ADDRESS);
  assert.equal(again.capture.statedAddress, undefined, 'a stated address adding nothing is not kept beside the home’s');
  let evidence = ev.mergeCapture(ev.mergeCapture(ev.emptyEvidence(), first), again);
  const [item] = fireplaceItems(evidence);
  assert.equal(fireplaceItems(evidence).length, 1);
  assert.deepEqual(item.captureIds, [first.capture.id, again.capture.id]);
  assert.deepEqual(item.quotesByCapture, { [first.capture.id]: 'Fireplace: None', [again.capture.id]: 'Fireplace: none' });
  // Evidence stored before identity and quote provenance were recorded on each entry.
  const older = { ...evidence, items: evidence.items.map(({ property, quotesByCapture, ...rest }) => rest), conflicts: evidence.conflicts.map(({ property, quotesByCapture, ...rest }) => rest) };
  const later = captureOf(ADDRESS, ['Fireplace: None'], '2026-12-23T00:00:00.000Z');
  evidence = ev.mergeCapture(older, later);
  assert.equal(fireplaceItems(evidence).length, 1, 'an older entry and a new one about the same property merge');
  assert.equal(fireplaceItems(evidence)[0].captureIds.length, 3);
  assert.equal(fireplaceItems(ev.mergeCapture(older, captureOf(B, ['Fireplace: None'], '2026-12-23T00:00:00.000Z'))).length, 2, 'never with another property’s');
  assert.deepEqual(fireplaceItems(ev.evidenceForAddress({ evidence: older }, ADDRESS)).map((entry) => entry.quote), ['Fireplace: None'], 'older entries read with their quote');
});

test('reproduced: explicit Unit 2 evidence keeps its unit and is never eligible for Unit 3', () => {
  // A unit-less home address supplied, the text states Unit 2: the fuller identity is kept.
  const unit = captureOf(UNIT2, ['Fireplace: None'], '2026-12-20T00:00:00.000Z', ADDRESS);
  assert.equal(unit.capture.addressKey, '412|birch|ave||2|48000');
  assert.equal(ev.captureContradictsAddress(unit.capture, UNIT3), true);
  assert.equal(ev.captureContradictsAddress(unit.capture, UNIT2), false);
  assert.equal(ev.captureContradictsAddress(unit.capture, ADDRESS), false, 'still fits the unit-less address it was saved under');
  assert.throws(() => ev.appendCapture(null, unit, { homeAddress: UNIT3 }), ev.EvidenceIdentityError);
  assert.equal(ev.evidenceForAddress({ evidence: ev.mergeCapture(ev.emptyEvidence(), unit) }, UNIT3).captures.length, 0);
  // A street-only stated unit beside a full home address: kept as the stated address.
  const streetOnly = { ...reading(), address: { status: 'found', value: '412 Birch Ave Unit 2', candidates: [] } };
  const stated = ev.captureFromExtraction(streetOnly, { address: ADDRESS });
  assert.equal(stated.capture.statedAddress, '412 Birch Ave Unit 2');
  assert.equal(ev.captureContradictsAddress(stated.capture, UNIT3), true);
  assert.equal(ev.captureContradictsAddress(stated.capture, UNIT2), false);
  assert.throws(() => ev.appendCapture(null, stated, { homeAddress: UNIT3 }), ev.EvidenceIdentityError);
  // Unit 2, Unit 3 and unit-less evidence never merge with one another.
  const plain = captureOf(ADDRESS, ['Fireplace: None'], '2026-12-21T00:00:00.000Z');
  const three = captureOf(UNIT3, ['Fireplace: None'], '2026-12-22T00:00:00.000Z', ADDRESS);
  const evidence = [unit, plain, three].reduce((all, entry) => ev.mergeCapture(all, entry), ev.emptyEvidence());
  assert.equal(fireplaceItems(evidence).length, 3);
  assert.deepEqual(ev.evidenceForAddress({ evidence }, UNIT3).captures.map((capture) => capture.id).sort(), [plain.capture.id, three.capture.id].sort());
  // A lookup that searched Unit 2 for a unit-less draft keeps Unit 2 too.
  const lookup = listingImportSnapshot({ searchedAddress: UNIT2, fields: { beds: '2' }, sources: { property: 'ok', listing: 'none' } }, '2026-12-20T00:00:00.000Z', { address: ADDRESS });
  assert.equal(ev.captureContradictsAddress(lookup.evidence.captures[0], UNIT3), true);
});
