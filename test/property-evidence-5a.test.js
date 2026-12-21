// Package 5a: Property Evidence store and attribution (docs/property-evidence-match-spec.md).
// Pure tests: evidence shape, kinds, dedup, legacy snapshots, stale copies,
// identity and size refusals, recorded (never inferred) attribution, the
// established-address rule (F-5) and Match staying unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('./support/aliasHooks.mjs', import.meta.url);
const ev = await import('../src/lib/propertyEvidence.js');
const extract = await import('../src/lib/extractListing.js');
const { listingImportSnapshot, importAttributionActions } = await import('../src/lib/importSnapshot.js');
const { fieldProvenance, fieldProvenanceTag, ATTRIBUTION_LABELS, PROVENANCE_LABELS } = await import('../src/lib/homeProvenance.js');
const { sameListedAddress } = await import('../src/lib/listingExtraction.js');
const { computeMatch } = await import('../src/lib/matching.js');
const { emptyHome, normalizePriorities } = await import('../src/lib/constants.js');
const { applySearchChoice } = await import('../src/lib/onboarding.js');
const { addCriterion } = await import('../src/lib/searchProfile.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const ADDRESS = '1234 Example Ln, Springfield, IL 62701';
const OTHER = '99 Other Rd, Springfield, IL 62701';
const SENTINEL = 'ZZ-RAW-TEXT-SENTINEL-7731';
const TEXT = [
  ADDRESS,
  '$450,000',
  '4 bd 2.5 ba 2,140 sqft',
  'Basement: Finished',
  'Has HOA: No',
  'Fireplace: None',
  'Move-in ready and full of charm.',
  `Private remark ${SENTINEL} that must never be stored.`,
].join('\n');

const extraction = () => extract.extractListingEvidence(TEXT, { capturedAt: '2026-12-20T10:00:00.000Z', searchType: 'purchase', source: 'pasted_text' });

test('the kind and Match-use vocabularies match the Extraction V2 contract; auto-apply stays off (F-4)', () => {
  assert.deepEqual(ev.EVIDENCE_KIND, extract.EVIDENCE_KIND);
  assert.deepEqual(ev.MATCH_USE, extract.MATCH_USE);
  assert.equal(ev.EXTRACTED_FACTS_AUTO_APPLY, false);
});

test('a capture from the extraction contract keeps kinds, quotes and provenance, and never the raw text', () => {
  const entry = ev.captureFromExtraction(extraction(), { addedBy: 'user-a', addedAt: '2026-12-20T10:00:05.000Z', address: ADDRESS });
  assert.equal(entry.capture.source, 'pasted_text');
  assert.equal(entry.capture.capturedAt, '2026-12-20T10:00:00.000Z');
  assert.equal(entry.capture.addedBy, 'user-a');
  assert.ok(entry.capture.addressKey);
  assert.ok(entry.items.length > 3);
  for (const item of entry.items) {
    assert.ok(['reported_fact', 'subjective_claim'].includes(item.kind), item.concept);
    assert.ok(item.quote === null || item.quote.length <= ev.QUOTE_MAX);
    assert.deepEqual(item.captureIds, [entry.capture.id]);
  }
  // Claims are separate items, never used by Match.
  const claims = entry.items.filter((item) => item.kind === 'subjective_claim');
  assert.ok(claims.length >= 1);
  assert.ok(claims.every((item) => item.matchUse === 'never'));
  // Features and Home Facts stay confirm-only.
  assert.ok(entry.items.filter((item) => item.concept === 'hasHoa').every((item) => item.matchUse === 'after_confirmation'));
  // The stored JSON never holds the whole text, and never this private line in full.
  const snapshot = ev.appendCapture(null, entry, { homeAddress: ADDRESS });
  const json = JSON.stringify(snapshot);
  assert.ok(!json.includes(TEXT), 'never the whole text');
  assert.ok(!json.includes(SENTINEL), 'a line that states no fact is not kept at all');
});

test('quotes are capped; personal observations and unknown kinds are never stored as shared evidence', () => {
  const long = 'Basement: Finished. '.repeat(40);
  assert.equal(ev.quote(long).length, ev.QUOTE_MAX);
  const entry = ev.captureFromExtraction({ source: 'pasted_text', capturedAt: 't', facts: [
    { concept: 'beds', value: '4', kind: 'personal_observation', matchUse: 'applied_field', evidence: 'I loved it' },
    { concept: 'baths', value: '2', kind: 'reported_fact', matchUse: 'applied_field', evidence: long },
  ], claims: [], conflicts: [] }, { address: ADDRESS });
  // A buyer's own observation is never shared evidence, even if handed in as a fact.
  assert.deepEqual(entry.items.map((item) => item.concept), ['baths']);
  assert.ok(entry.items.every((item) => !item.quote || item.quote.length <= ev.QUOTE_MAX));
});

test('repeats merge instead of piling up, and nothing is dropped', () => {
  const a = ev.captureFromExtraction(extraction(), { addedBy: 'u1', addedAt: '2026-12-20T10:00:05.000Z', address: ADDRESS });
  const b = ev.captureFromExtraction({ ...extraction(), capturedAt: '2026-12-21T09:00:00.000Z' }, { addedBy: 'u2', addedAt: '2026-12-21T09:00:05.000Z', address: ADDRESS });
  let evidence = ev.mergeCapture(ev.emptyEvidence(), a);
  evidence = ev.mergeCapture(evidence, a); // the same capture again
  assert.equal(evidence.captures.length, 1);
  const itemCount = evidence.items.length;
  evidence = ev.mergeCapture(evidence, b); // the same statements from a later paste
  assert.equal(evidence.captures.length, 2);
  assert.equal(evidence.items.length, itemCount, 'same concept, value and source merge');
  assert.ok(evidence.items.every((item) => item.captureIds.length === 2));
});

test('a new snapshot carries evidence equal to how an older snapshot of the same import is read', () => {
  const pasted = { source: 'raw-text', fields: { beds: '4', baths: '2.5' }, descriptionFeatures: [{ concept: 'fireplace', stated: 'no', sourceType: 'listing_text', evidence: 'Fireplace: None' }],
    pastedFacts: [{ field: 'basementCondition', value: 'finished', evidence: 'Basement: Finished' }], offeredFacts: [{ field: 'hasHoa', value: false, evidence: 'Has HOA: No' }] };
  const fresh = listingImportSnapshot(pasted, '2026-12-20T10:00:00.000Z', { addedBy: 'u1', address: ADDRESS });
  const { evidence, ...legacy } = fresh;
  const summary = (e) => e.items.map((item) => [item.concept, String(item.value), item.matchUse]).sort();
  assert.deepEqual(summary(ev.evidenceView(legacy)), summary(evidence));
  // Old top-level keys are untouched by the new key.
  assert.deepEqual(legacy.pastedFacts, pasted.pastedFacts);
  assert.deepEqual(legacy.offeredFacts, pasted.offeredFacts);
  assert.equal(ev.evidenceView(legacy).captures[0].source, 'legacy_snapshot');
  // Basics are applied fields; used and offered Home Facts are confirm-only.
  const byConcept = Object.fromEntries(evidence.items.map((item) => [item.concept, item]));
  assert.equal(byConcept.beds.matchUse, 'applied_field');
  assert.equal(byConcept.basementCondition.matchUse, 'after_confirmation');
  assert.equal(byConcept.hasHoa.matchUse, 'after_confirmation');
});

test('a RentCast import becomes one capture naming its endpoints; text beside it is its own capture', () => {
  const combined = { source: 'rentcast', fields: { beds: '3', yearBuilt: '1990' }, pastedFields: ['yearBuilt'], listingFacts: [{ key: 'stories', label: 'Stories / levels', value: 2, group: 'structure' }],
    descriptionFeatures: [], listing: { status: 'inactive', lastSeenDate: '2022-01-01' }, sources: { property: 'ok', listing: 'ok' }, searchedAddress: ADDRESS };
  const snapshot = listingImportSnapshot(combined, '2026-12-20T10:00:00.000Z', { addedBy: 'u1', address: ADDRESS });
  const sources = snapshot.evidence.captures.map((capture) => capture.source).sort();
  assert.deepEqual(sources, ['pasted_text', 'rentcast']);
  const rentcast = snapshot.evidence.captures.find((capture) => capture.source === 'rentcast');
  assert.deepEqual(rentcast.endpoints, { property: 'ok', listing: 'ok' });
  assert.equal(rentcast.lastSeenDate, '2022-01-01');
  const stories = snapshot.evidence.items.find((item) => item.concept === 'listingFact:stories');
  assert.equal(stories.matchUse, 'never', 'county context never changes Match by itself in 5a');
  assert.equal(snapshot.evidence.items.find((item) => item.concept === 'yearBuilt').source, 'pasted_text');
  assert.equal(snapshot.evidence.items.find((item) => item.concept === 'beds').evidenceStrength, 'authoritative');
});

test('a stale or absent incoming snapshot never replaces what is stored; a newer import keeps stored and legacy evidence', () => {
  const legacy = { source: 'pasted_text', importedAt: '2026-10-01T00:00:00.000Z', fields: { beds: '4' }, offeredFacts: [{ field: 'hasHoa', value: false, evidence: 'Has HOA: No' }] };
  const stored = ev.recordAttribution(legacy, { beds: '4' }, { userId: 'owner', at: '2026-10-01T00:00:01.000Z' });
  // An editor holding an older copy (or none) changes nothing.
  assert.equal(ev.mergeListingImport(stored, null), stored);
  assert.equal(ev.mergeListingImport(stored, legacy), stored);
  assert.equal(ev.mergeListingImport(stored, { ...legacy, importedAt: '2026-09-01T00:00:00.000Z' }), stored);
  assert.equal(ev.mergeListingImport(null, null), null);
  // A newer import replaces the top-level keys, as today, but keeps evidence and attribution.
  const newer = listingImportSnapshot({ source: 'raw-text', fields: { baths: '3' } }, '2026-12-20T00:00:00.000Z', { addedBy: 'cobuyer', address: ADDRESS });
  const merged = ev.mergeListingImport(stored, newer);
  assert.deepEqual(merged.fields, { baths: '3' });
  assert.equal(merged.evidence.attribution.beds.userId, 'owner');
  const concepts = merged.evidence.items.map((item) => item.concept);
  assert.ok(concepts.includes('beds') && concepts.includes('hasHoa') && concepts.includes('baths'), 'the legacy snapshot’s evidence survives the newer import');
});

test('evidence for another property is refused; an oversized result is refused, never trimmed', () => {
  // A supplied address never overrides the text's own identity: refused at creation.
  assert.throws(() => ev.captureFromExtraction(extraction(), { address: OTHER }), ev.EvidenceIdentityError);
  // Evidence made for another property is refused when appended to this home.
  const entry = ev.captureFromExtraction({ ...extraction(), address: { status: 'none', value: null, candidates: [] } }, { address: OTHER });
  assert.throws(() => ev.appendCapture(null, entry, { homeAddress: ADDRESS }), ev.EvidenceIdentityError);
  // A vague supplied address takes the text's own full identity, never the reverse.
  assert.equal(ev.captureFromExtraction(extraction(), { address: 'somewhere vague' }).capture.addressKey, ev.captureFromExtraction(extraction(), { address: ADDRESS }).capture.addressKey);
  // With no strict identity anywhere, a saved home never accepts the capture.
  const noKey = ev.captureFromExtraction({ ...extraction(), address: { status: 'none', value: null, candidates: [] } }, { address: 'somewhere vague' });
  assert.equal(noKey.capture.addressKey, null);
  assert.throws(() => ev.appendCapture(null, noKey, { homeAddress: ADDRESS }), ev.EvidenceIdentityError);
  const huge = ev.captureFromExtraction({ source: 'pasted_text', capturedAt: 'big', facts: Array.from({ length: 2500 }, (_, i) => ({ concept: `c${i}`, value: `v${i}`, kind: 'reported_fact', matchUse: 'after_confirmation', evidence: 'x'.repeat(200) })), claims: [], conflicts: [] }, { address: ADDRESS });
  const before = { fields: { beds: '4' } };
  assert.throws(() => ev.appendCapture(before, huge, { homeAddress: ADDRESS }), ev.EvidenceTooLargeError);
  assert.deepEqual(before, { fields: { beds: '4' } }, 'the stored snapshot is not modified');
  // Ten rich captures stay well inside the limit.
  let snapshot = null;
  for (let i = 0; i < 10; i += 1) snapshot = ev.appendCapture(snapshot, ev.captureFromExtraction({ ...extraction(), capturedAt: `2026-12-${10 + i}T00:00:00.000Z` }, { address: ADDRESS, addedBy: `u${i}` }), { homeAddress: ADDRESS });
  assert.equal(snapshot.evidence.captures.length, 10);
  assert.ok(ev.evidenceBytes(snapshot) < 128 * 1024, `${ev.evidenceBytes(snapshot)} bytes`);
});

test('attribution records actions; a record counts only while the value is unchanged, and is never inferred', () => {
  let snapshot = ev.recordAttribution(null, { beds: '4', price: '$450,000', notes: 'ignored' }, { userId: 'owner', at: 't1', actions: { price: 'filled_from_listing' } });
  assert.deepEqual(Object.keys(snapshot.evidence.attribution).sort(), ['beds', 'price'], 'free text carries no author');
  assert.equal(snapshot.evidence.attribution.price.action, 'filled_from_listing');
  assert.equal(snapshot.evidence.attribution.beds.action, 'entered');
  assert.equal(ev.attributionFor(snapshot, 'price', '450000').userId, 'owner', '$ and commas compare equal');
  assert.equal(ev.attributionFor(snapshot, 'beds', '5'), null, 'another value since: no author');
  assert.equal(ev.attributionFor(snapshot, 'beds', ''), null);
  // Clearing removes; unknown actions fall back to entered; no user records nothing.
  snapshot = ev.recordAttribution(snapshot, { beds: '' }, { userId: 'cobuyer', at: 't2' });
  assert.equal(snapshot.evidence.attribution.beds, undefined);
  assert.equal(ev.recordAttribution(snapshot, { baths: '2' }, { userId: 'x', actions: { baths: 'guessed' } }).evidence.attribution.baths.action, 'entered');
  assert.equal(ev.recordAttribution(snapshot, { baths: '2' }, {}), snapshot);
  // Only changed fields count.
  assert.deepEqual(ev.attributedChanges({ beds: '4', baths: '' , hasHoa: null }, { beds: '4', baths: '2', hasHoa: false, notes: 'x' }), { baths: '2', hasHoa: false });
  // A value equal to a captured value names nobody.
  const imported = listingImportSnapshot({ source: 'raw-text', fields: { beds: '4' } }, 'x', { address: ADDRESS });
  assert.equal(ev.attributionFor(imported, 'beds', '4'), null);
});

test('Add Home records filled and confirmed actions from the session, never from comparing values', () => {
  const form = { price: '450000', beds: '5', basementCondition: 'finished', baths: '2' };
  const applied = { price: '450000', beds: '4' };
  const used = { b: { field: 'basementCondition', value: 'finished' } };
  assert.deepEqual(importAttributionActions(form, applied, used), { price: 'filled_from_listing', basementCondition: 'confirmed_from_listing' });
  // beds was filled with 4 then typed as 5: entered (the default). baths was never filled: entered.
});

test('the Edit Home tag names an author only from a recorded action', () => {
  const snapshot = ev.recordAttribution(listingImportSnapshot({ source: 'raw-text', fields: { beds: '4' } }, 'x', { address: ADDRESS }),
    { baths: '3', sqft: '2100' }, { userId: 'cobuyer', at: 't' });
  const tag = (field, value, initialValue = value, viewerId = 'owner') => fieldProvenanceTag({ field, value, initialValue, snapshot, viewerId });
  assert.deepEqual(tag('beds', '4'), { tone: 'listing', label: PROVENANCE_LABELS.listing });
  assert.deepEqual(tag('lotSize', ''), { tone: 'unknown', label: PROVENANCE_LABELS.unknown });
  assert.equal(tag('baths', '3').label, ATTRIBUTION_LABELS.member, 'recorded by the co-buyer');
  assert.equal(tag('baths', '3', '3', 'cobuyer').label, ATTRIBUTION_LABELS.you, 'the co-buyer sees their own');
  assert.equal(tag('yearBuilt', '1990').label, ATTRIBUTION_LABELS.manual, 'no record: no name, not even "you"');
  assert.equal(tag('yearBuilt', '1991', '1990').label, ATTRIBUTION_LABELS.you, 'typed in this editor');
  assert.equal(tag('baths', '4', '3').label, ATTRIBUTION_LABELS.you, 'changed here');
  // fieldProvenance itself is unchanged.
  assert.equal(fieldProvenance('3', snapshot, 'baths'), 'you');
  assert.equal(fieldProvenanceTag({ field: 'beds', value: '4', snapshot: null }), null, 'no snapshot: nothing claimed');
});

test('an address is established by the buyer or by two agreeing sources; one listing link alone is not (F-5)', () => {
  const same = sameListedAddress;
  assert.equal(ev.isAddressEstablished({ address: ADDRESS, saved: true }, same), true);
  assert.equal(ev.isAddressEstablished({ address: ADDRESS, confirmedByBuyer: true }, same), true);
  assert.equal(ev.isAddressEstablished({ address: ADDRESS, urlAddress: ADDRESS }, same), false, 'single-source listing link');
  assert.equal(ev.isAddressEstablished({ address: ADDRESS, textAddress: ADDRESS }, same), false, 'single-source text');
  assert.equal(ev.isAddressEstablished({ address: ADDRESS, textAddress: ADDRESS, urlAddress: '1234 Example Lane, Springfield, IL 62701' }, same), true);
  assert.equal(ev.isAddressEstablished({ address: ADDRESS, textAddress: ADDRESS, autocompleteAddress: ADDRESS }, same), true);
  assert.equal(ev.isAddressEstablished({ address: ADDRESS, textAddress: ADDRESS, urlAddress: OTHER }, same), false);
  assert.equal(ev.isAddressEstablished({ address: ADDRESS, textAddress: ADDRESS, urlAddress: ADDRESS, conflict: true }, same), false);
  assert.equal(ev.isAddressEstablished({ address: 'Springfield, IL', saved: true }, same), false, 'no strict identity');
});

test('evidence on a home never changes Match: Unknown stays Unknown', () => {
  let priorities = applySearchChoice(normalizePriorities({}), 'home_buy');
  for (const [label, tier] of [['Fireplace', 'must'], ['Finished basement', 'important'], ['Pool', 'nice']]) {
    priorities = addCriterion(priorities, { categoryKey: 'features', label, kind: 'check' }, tier);
  }
  const home = { ...emptyHome(), address: ADDRESS, price: '450000' };
  const withEvidence = { ...home, listingImport: ev.appendCapture(null, ev.captureFromExtraction(extraction(), { address: ADDRESS }), { homeAddress: ADDRESS }) };
  assert.deepEqual(computeMatch(withEvidence, priorities), computeMatch(home, priorities));
});

test('5a stays inside its scope: no migration, no RentCast or Match change, saves never send the editor’s snapshot', () => {
  const evidence = read('src/lib/propertyEvidence.js');
  assert.doesNotMatch(evidence, /fetch\(|supabase|computeMatch|home_member_state|checks\[/);
  const collaboration = read('src/lib/supabase/collaboration.js');
  const update = collaboration.match(/async function updateSharedHomeGuarded\([\s\S]*?\n\}/)[0];
  assert.match(update, /mergeListingImport\(stored, home\.listingImport \|\| null, \{ address: home\.address \?\? current\.address \}\)/);
  assert.doesNotMatch(update, /listing_import: home\.listingImport/);
  const save = collaboration.match(/export async function saveHomePersonalAndShared\([\s\S]*?\n\}/)[0];
  assert.match(save, /listing_import: _snapshot, \.\.\.sharedFacts/);
  assert.match(save, /const actions = homeId \? \{\} : \(home\.attributionActions \|\| \{\}\);/);
  // The extraction contract and RentCast are untouched by this package.
  assert.doesNotMatch(read('src/app/api/import-listing/route.js'), /propertyEvidence/);
});
