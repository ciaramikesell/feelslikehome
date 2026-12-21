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
  assert.match(autofill, /setImportResult\(combineImportResults\(providerResult, \{ \.\.\.result, [^\n]*source: 'raw-text', extraction \}\)\);/);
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
