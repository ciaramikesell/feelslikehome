// Package 5b independent review: regression tests for the four corrections.
//  1. Property identity is checked again when a choice or confirmation is
//     saved (evidenceSupports, the `basis` of saveHomeSharedFields); the DB
//     journeys are in property-evidence-5b-review-db.test.js.
//  2. Pasted evidence and unresolved conflicts survive repeated lookups,
//     including lookups that find nothing or fail (importAfterLookup).
//  3. An explicit choice is recorded even when it keeps the value already
//     there (Add Home here; the saved-home write in the DB file).
//  4. A newly imported, unresolved No HOA / HOA fee disagreement is neutral in
//     Match until resolved; confirmed values and fee-only imports are unchanged.
// Journeys go through test/support/addHomeSession.mjs, which mirrors
// HomeModal's calls (pinned in property-evidence-5b.test.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('./support/aliasHooks.mjs', import.meta.url);
const S = await import('./support/addHomeSession.mjs');
const D = await import('./support/rentcastDocumentedShapes.js');
const C = await import('../src/lib/evidenceConflicts.js');
const { importAfterLookup } = await import('../src/lib/listingTextHomeFacts.js');
const { computeMatch } = await import('../src/lib/matching.js');
const { noHoaReading } = await import('../src/lib/homeFactCriteria.js');
const { normalizePriorities } = await import('../src/lib/constants.js');
const { addCriterion } = await import('../src/lib/searchProfile.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const ADDRESS = D.DOC_ADDRESS;
const OTHER = '200 Other Rd, Testville, MI 48000';
const recordAnswer = ({ property = {}, listing = {}, address = ADDRESS } = {}) => S.lookupAnswer(
  D.documentedProperty({ ...property, ...(address !== ADDRESS ? { formattedAddress: address } : {}) }),
  D.documentedSaleListing({ ...listing, ...(address !== ADDRESS ? { formattedAddress: address } : {}) }), address,
);
const withFee = (fee) => recordAnswer({ property: { hoa: { fee } }, listing: { hoa: { fee } } });
// The documented record states 3 bedrooms; this text states 4.
const fourBeds = (lines = []) => [ADDRESS, '$289,000', '4 bd 2 ba 1,650 sqft', ...lines].join('\n');
const threeBeds = (lines = []) => [ADDRESS, '$289,000', '3 bd 2 ba 1,650 sqft', ...lines].join('\n');
const savedHome = (session, { addedBy = 'user-a', id = 'h1' } = {}) => ({ ...S.saveArgs(session, { addedBy }).home, id, checks: {} });
const textCaptures = (home) => (home.listingImport?.evidence?.captures || []).filter((capture) => capture.source === 'pasted_text');
const conflictShape = (session) => S.conflictsOf(session).map((conflict) => [conflict.field, conflict.state, conflict.options.map((option) => option.value)]);
const noHoaBuyer = () => {
  const priorities = normalizePriorities({ searchType: 'purchase' });
  priorities.budget = { value: '500000', tier: 'important' };
  return addCriterion(priorities, { categoryKey: 'location', label: 'No HOA', kind: 'check' }, 'important');
};
const noHoaMet = (home) => computeMatch(home, noHoaBuyer()).allSelected.find((item) => item.key === 'location:No HOA')?.met ?? null;

/* --------------------- 2. Repeated, empty and failed lookups --------------------- */

test('review #2: a repeat lookup keeps the pasted evidence and the unresolved conflict, and never fills the disputed field', () => {
  for (const order of ['paste, lookup, lookup', 'lookup, paste, lookup']) {
    const session = S.newSession(ADDRESS);
    if (order.startsWith('paste')) S.lookup(S.paste(session, fourBeds()), recordAnswer());
    else S.paste(S.lookup(session, recordAnswer()), fourBeds());
    assert.deepEqual(conflictShape(session), [['beds', 'unknown', ['3', '4']]], order);
    S.lookup(session, recordAnswer());
    assert.equal(session.form.beds, '', `${order}: the record never wins by asking again`);
    assert.deepEqual(conflictShape(session), [['beds', 'unknown', ['3', '4']]], `${order}: still shown`);
    assert.ok(session.importResult.extraction, `${order}: the text's reading stays with the import`);
    assert.deepEqual(session.importResult.sourceFields.text.beds, '4');
    const home = savedHome(session);
    assert.equal(textCaptures(home).length, 1, `${order}: the pasted text's evidence is saved`);
    assert.deepEqual(C.savedConflicts(home).conflicts.map((conflict) => [conflict.field, conflict.state]), [['beds', 'unknown']]);
    assert.ok(!('beds' in home.listingImport.fields), 'no side silently chosen in the snapshot');
  }
});

test('review #2: a lookup that finds nothing keeps the pasted text and the earlier answer for this property', () => {
  const session = S.lookup(S.paste(S.newSession(ADDRESS), fourBeds()), recordAnswer());
  const before = conflictShape(session);
  S.lookup(session, { found: false });
  assert.deepEqual(conflictShape(session), before);
  assert.equal(session.providerResult.searchedAddress, ADDRESS);
  assert.equal(session.form.beds, '');
  const home = savedHome(session);
  assert.equal(textCaptures(home).length, 1);
  assert.equal(C.savedConflicts(home).conflicts.length, 1);
});

test('review #2: a failed lookup keeps the pasted text and the earlier answer; with no earlier answer, the text alone', () => {
  const session = S.lookup(S.paste(S.newSession(ADDRESS), fourBeds()), recordAnswer());
  S.lookup(session, { failed: true });
  assert.deepEqual(conflictShape(session), [['beds', 'unknown', ['3', '4']]]);
  assert.equal(C.savedConflicts(savedHome(session)).conflicts.length, 1);

  // Pasted first, then the only lookup fails or finds nothing: the text and its evidence stay.
  for (const answer of [{ failed: true }, { found: false }]) {
    const alone = S.lookup(S.paste(S.newSession(ADDRESS), fourBeds()), answer);
    assert.equal(alone.providerResult, null);
    assert.equal(alone.importResult, alone.pasted, 'the pasted result, not null');
    assert.equal(alone.form.beds, '4', 'with no other source, the text fills as before');
    const home = savedHome(alone);
    assert.equal(textCaptures(home).length, 1, JSON.stringify(answer));
    // A later successful lookup still meets the text and shows the disagreement.
    S.lookup(alone, recordAnswer());
    assert.deepEqual(conflictShape(alone), [['beds', 'unknown', ['3', '4']]], 'the text’s untouched 4 goes back to Unknown');
    assert.equal(alone.form.beds, '');
  }
});

test('review #2: an earlier answer for another property is never kept; only the pasted text for this draft stays', () => {
  const previous = { ...recordAnswer({ address: OTHER }), searchedAddress: OTHER };
  const pasted = { source: 'raw-text', fields: { beds: '4' }, sourceFields: { text: { beds: '4' } } };
  for (const answer of [{ failed: true }, { found: false }]) {
    const kept = importAfterLookup({ address: ADDRESS, pasted, previous, answer });
    assert.equal(kept.providerResult, null);
    assert.equal(kept.importResult, pasted);
  }
  const same = importAfterLookup({ address: ADDRESS, pasted, previous: recordAnswer(), answer: { failed: true } });
  assert.equal(same.providerResult.searchedAddress, ADDRESS);
  assert.deepEqual(same.importResult.sourceFields.text, { beds: '4' });
  assert.deepEqual(importAfterLookup({ address: ADDRESS, answer: { found: false } }), { providerResult: null, importResult: null });
});

/* ------------------- 3. An explicit choice of the saved value ------------------- */

test('review #3: keeping the value already in the draft is still recorded as the buyer’s choice', () => {
  const session = S.newSession(ADDRESS);
  session.form.beds = '4';
  S.lookup(S.paste(session, fourBeds()), recordAnswer());
  assert.deepEqual(conflictShape(session), [['beds', 'kept', ['3', '4']]]);
  S.keep(session, 'beds', '4');
  assert.deepEqual(S.conflictsOf(session), []);
  const { home, actions } = S.saveArgs(session, { addedBy: 'user-a' });
  assert.equal(home.beds, '4');
  assert.equal(actions.beds, 'chose_in_conflict');
});

/* --------------------- 4. HOA disagreement neutral in Match --------------------- */

test('review #4: "No HOA" text against a record fee above $0 fills no fee, in either order; Match stays neutral until resolved', () => {
  const pasteFirst = S.lookup(S.paste(S.newSession(ADDRESS), threeBeds(['No HOA.'])), withFee(140));
  const lookupFirst = S.paste(S.lookup(S.newSession(ADDRESS), withFee(140)), threeBeds(['No HOA.']));
  for (const [name, session] of [['paste first', pasteFirst], ['lookup first', lookupFirst]]) {
    assert.equal(session.form.hoaFeeMonthly ?? '', '', `${name}: the fee is held back`);
    assert.ok(!('hoaFeeMonthly' in session.applied), name);
    assert.equal(session.form.hasHoa ?? null, null, `${name}: No HOA is never applied`);
    const home = savedHome(session);
    assert.ok(!('hoaFeeMonthly' in (home.listingImport.fields || {})), `${name}: neither side in the snapshot's fields`);
    assert.equal(noHoaReading(home), undefined, `${name}: Unknown`);
    assert.equal(noHoaMet(home), null, `${name}: neutral in Match`);
    // Still shown for a member to settle, with the fee from the record's evidence.
    const { offers, hoaConflict } = C.sharedFactOffers(home);
    assert.equal(hoaConflict.fee.amount, 140, name);
    assert.equal(offers.some((offer) => offer.field === 'hasHoa'), false);
    // Resolved either way, Match reads it (PropertyEvidenceReview's patches).
    assert.equal(noHoaMet({ ...home, hasHoa: true, hoaFeeMonthly: 140 }), false);
    assert.equal(noHoaMet({ ...home, hasHoa: false, hoaFeeMonthly: null }), true);
  }
});

test('review #4: a fee-only import is unchanged, and so are a fee the buyer typed and an HOA status already confirmed', () => {
  // No "No HOA" statement anywhere: the record's fee fills, and a fee above $0 says No, as before.
  const feeOnly = S.lookup(S.paste(S.newSession(ADDRESS), threeBeds()), withFee(140));
  assert.equal(Number(feeOnly.form.hoaFeeMonthly), 140);
  assert.equal(noHoaMet(savedHome(feeOnly)), false);
  assert.equal(C.sharedFactOffers(savedHome(feeOnly)).hoaConflict, null);
  // The buyer typed a fee: it stays (a person's value is never cleared), in either order.
  for (const order of ['paste first', 'lookup first']) {
    const typed = S.newSession(ADDRESS);
    typed.form.hoaFeeMonthly = '95';
    if (order === 'paste first') S.lookup(S.paste(typed, threeBeds(['No HOA.'])), withFee(140));
    else S.paste(S.lookup(typed, withFee(140)), threeBeds(['No HOA.']));
    assert.equal(typed.form.hoaFeeMonthly, '95', order);
  }
  // HOA already confirmed (a carried or confirmed Yes): the fee fills as an ordinary fee.
  const confirmed = S.newSession(ADDRESS);
  confirmed.form.hasHoa = true;
  S.lookup(S.paste(confirmed, threeBeds(['No HOA.'])), withFee(140));
  assert.equal(Number(confirmed.form.hoaFeeMonthly), 140);
  assert.equal(confirmed.form.hasHoa, true);
  // A $0 fee is no disagreement.
  const zero = S.lookup(S.paste(S.newSession(ADDRESS), threeBeds(['No HOA.'])), withFee(0));
  assert.equal(noHoaMet(savedHome(zero)), null, 'still Unknown until a member confirms No HOA');
  assert.equal(C.sharedFactOffers(savedHome(zero)).hoaConflict, null);
});

test('review #4: keeping the HOA fills the held-back fee; keeping No HOA clears it (Home Facts patches)', () => {
  const review = read('src/components/PropertyEvidenceReview.jsx');
  assert.match(review, /const patch = key === 'none' \? \{ hasHoa: false, hoaFeeMonthly: null \}\s*: \{ hasHoa: true, \.\.\.\(feeBlank && hoa\?\.fee\?\.amount > 0 \? \{ hoaFeeMonthly: hoa\.fee\.amount \} : \{\}\) \};/);
  assert.match(review, /claim: \{ type: 'hoa', key, rental \}/);
});

/* --------------- 1. What a choice rests on (evidenceSupports) --------------- */

test('review #1: a choice is supported only by this property’s current evidence', () => {
  const home = savedHome(S.lookup(S.paste(S.newSession(ADDRESS), fourBeds(['No HOA.'])), recordAnswer({ property: { features: { ...D.documentedProperty().features, floorCount: 1 } } })));
  const conflict = { type: 'conflict', field: 'beds', value: '4' };
  const offer = { type: 'offer', id: 'hasHoa:false' };
  const layout = { type: 'offer', id: 'homeLayout:Ranch / Single Story' };
  assert.equal(C.evidenceSupports(home, conflict), true);
  assert.equal(C.evidenceSupports(home, { ...conflict, value: '3' }), true);
  assert.equal(C.evidenceSupports(home, { ...conflict, value: '5' }), false, 'a value no source states');
  assert.equal(C.evidenceSupports(home, offer), true);
  assert.equal(C.evidenceSupports(home, layout), true);
  // The address now names another property: its old evidence supports nothing.
  const moved = { ...home, address: OTHER };
  for (const claim of [conflict, offer, layout]) assert.equal(C.evidenceSupports(moved, claim), false, JSON.stringify(claim));
  // Same property, written differently: still supported.
  assert.equal(C.evidenceSupports({ ...home, address: ADDRESS.replace(/\bLn\b/, 'Lane') }, conflict), true);
  // The offer is no longer made (answered meanwhile, or the evidence changed).
  assert.equal(C.evidenceSupports({ ...home, hasHoa: false }, offer), false);
  assert.equal(C.evidenceSupports({ ...home, listingImport: null }, conflict), false);
  assert.equal(C.evidenceSupports(home, { type: 'hoa' }), false, 'no HOA disagreement here');
  assert.equal(C.evidenceSupports(home, null), false);
  assert.deepEqual(C.evidenceClaimFields(conflict), ['beds']);
  assert.deepEqual(C.evidenceClaimFields(offer), ['hasHoa', 'hoaFeeMonthly', 'homeLayout']);
});

test('review #1: Home Facts sends the property and evidence with every write, and a refusal is shown, never a save', () => {
  const review = read('src/components/PropertyEvidenceReview.jsx');
  assert.match(review, /await onChoose\(patch, \{ actions, unchanged, basis: \{ address: home\.address, claim \} \}\)/);
  assert.equal((review.match(/claim: \{ type: '(conflict|offer|hoa|fact)'/g) || []).length, 4, 'every write names its claim (5c adds offered facts)');
  assert.match(review, /error\?\.code === BASIS_CHANGED/);
  const overlay = read('src/components/HomeOverlay.jsx');
  assert.match(overlay, /error\?\.code === EVIDENCE_BASIS_CHANGED\) && error\.current\) applyLocal\(error\.current\)/);
  const collaboration = read('src/lib/supabase/collaboration.js');
  // Checked on the row as read, inside the updated_at-guarded loop, before anything is written.
  assert.match(collaboration, /if \(based\.length\) \{\s*const home = rowToHomeWithOwner\(current\);\s*const reason = !sameProperty\(home\.address, basis\.address\) \? 'property' : !evidenceBasisHolds\(home, basis\.claim\) \? 'evidence' : null;\s*if \(reason\) throw new EvidenceBasisChangedError/);
});

/* --------- Re-review: saved suggestions read this property's own evidence --------- */

const { savedListingAnswers, recordListingAnswers } = await import('../src/lib/listingTextAnswers.js');
const { normalizeRentCastFields } = await import('../src/lib/rentcast.js');
const { listingImportSnapshot } = await import('../src/lib/importSnapshot.js');
const ev = await import('../src/lib/propertyEvidence.js');
const { applySearchChoice } = await import('../src/lib/onboarding.js');
const featureBuyer = (...labels) => labels.reduce((next, [categoryKey, label]) => addCriterion(next, { categoryKey, label, kind: 'check' }, 'important'), applySearchChoice(normalizePriorities({}), 'home_buy'));
const keys = (answers) => answers.map((item) => item.key);

test('re-review #1: "Fireplace: Yes" pasted for A is not suggested after the saved home’s address becomes B', () => {
  const home = savedHome(S.paste(S.newSession(ADDRESS), threeBeds(['Fireplace: Yes'])));
  const owner = featureBuyer(['features', 'Fireplace']);
  assert.ok(home.listingImport.descriptionFeatures.some((item) => item.concept === 'fireplace' && item.sourceProvider === 'user_paste'), 'the reproduced snapshot');
  // Same property: suggested exactly as before, with its quote.
  assert.deepEqual(savedListingAnswers(home.listingImport, owner, {}, { address: ADDRESS }).map((item) => [item.key, item.answer, item.evidence]), [['features:Fireplace', true, 'Fireplace: Yes']]);
  assert.deepEqual(savedListingAnswers(home.listingImport, owner, {}, { address: ADDRESS }), savedListingAnswers(home.listingImport, owner, {}));
  // The address now names another property: no capture fits, so nothing is suggested.
  assert.equal(ev.evidenceForAddress(home.listingImport, OTHER).captures.length, 0);
  assert.deepEqual(savedListingAnswers(home.listingImport, owner, {}, { address: OTHER }), []);
  // The capture itself is kept (history), and reads again for its own property.
  assert.ok(ev.evidenceView(home.listingImport).captures.some((capture) => capture.source === 'pasted_text'));
  // HomeOverlay passes the current address.
  assert.match(read('src/components/HomeOverlay.jsx'), /savedListingAnswers\(home\.listingImport, priorities, home\.checks, \{ address: home\.address \}\)/);
});

test('re-review #1: a pasted feature needs this property’s own quote; a legacy snapshot reads as before', () => {
  const owner = featureBuyer(['features', 'Fireplace']);
  // B's text capture appended later does not make A's top-level "Fireplace: Yes" B's.
  const home = savedHome(S.paste(S.newSession(ADDRESS), threeBeds(['Fireplace: Yes'])));
  const textForB = ev.capturesFromImportResult({ source: 'raw-text', fields: { address: OTHER, beds: '2' }, descriptionFeatures: [{ concept: 'pool', stated: 'yes', evidence: 'Private in-ground pool.', sourceProvider: 'user_paste', sourceType: 'listing_text' }] }, { address: OTHER, addedAt: '2026-12-21T09:00:00.000Z' })[0];
  const both = ev.appendCapture(home.listingImport, textForB, { homeAddress: OTHER });
  assert.deepEqual(savedListingAnswers(both, owner, {}, { address: OTHER }), []);
  assert.deepEqual(keys(savedListingAnswers(both, owner, {}, { address: ADDRESS })), ['features:Fireplace']);
  // A legacy snapshot (no evidence of its own) for this property suggests exactly as before;
  // still so once it has gained only attribution; never for another property it names.
  const legacy = { source: 'raw-text', importedAt: '2026-10-01T00:00:00.000Z', fields: { address: ADDRESS, beds: '3' },
    descriptionFeatures: [{ concept: 'fireplace', stated: 'yes', evidence: 'Cozy wood-burning fireplace.', sourceProvider: 'user_paste', sourceType: 'listing_text' }] };
  const before = savedListingAnswers(legacy, owner, {});
  assert.deepEqual(keys(before), ['features:Fireplace']);
  assert.deepEqual(savedListingAnswers(legacy, owner, {}, { address: ADDRESS }), before);
  const attributed = ev.recordAttribution(legacy, { homeLayout: ['Two Story'] }, { userId: 'user-b', at: '2026-12-01T00:00:00.000Z' });
  assert.deepEqual(savedListingAnswers(attributed, owner, {}, { address: ADDRESS }), before);
  assert.deepEqual(savedListingAnswers(legacy, owner, {}, { address: OTHER }), []);
  assert.deepEqual(savedListingAnswers(attributed, owner, {}, { address: OTHER }), []);
});

test('re-review #2: A’s record fireplace is never suggested on B beside a later pool capture for B', () => {
  const owner = featureBuyer(['features', 'Fireplace'], ['exterior', 'Pool']);
  // Property A's record lists a fireplace (Masonry) and no pool.
  const recordA = normalizeRentCastFields(D.documentedPropertyWithFeatures({ features: { ...D.documentedPropertyWithFeatures().features, pool: false } }), null, { requestedAddress: ADDRESS });
  const snapshot = listingImportSnapshot({ ...recordA, searchedAddress: ADDRESS }, '2026-10-18T12:00:00.000Z', { address: ADDRESS });
  assert.deepEqual(keys(recordListingAnswers(snapshot, owner, {}, { address: ADDRESS })), ['features:Fireplace']);
  // The home now names B, and a record capture for B lists a pool (no fireplace).
  const recordB = normalizeRentCastFields(D.documentedPropertyWithFeatures({ formattedAddress: OTHER, features: { ...D.documentedPropertyWithFeatures().features, fireplace: false } }), null, { requestedAddress: OTHER });
  const entry = ev.capturesFromImportResult({ ...recordB, source: 'rentcast', searchedAddress: OTHER }, { address: OTHER, addedAt: '2026-12-21T09:00:00.000Z' })
    .find((item) => item.capture.source !== 'pasted_text');
  const appended = ev.appendCapture(snapshot, entry, { homeAddress: OTHER });
  // The reproduced snapshot: A's fireplace is still in the top-level listing facts.
  assert.ok(appended.listingFacts.some((item) => item.key === 'fireplace' && item.value));
  const onB = recordListingAnswers(appended, owner, {}, { address: OTHER });
  assert.deepEqual(onB.map((item) => [item.key, item.evidence]), [['exterior:Pool', 'County records list a pool (Concrete).']], 'only B’s own pool');
  // Read for A, only A's fireplace (B's pool is not A's).
  assert.deepEqual(keys(recordListingAnswers(appended, owner, {}, { address: ADDRESS })), ['features:Fireplace']);
  // A legacy record (no evidence of its own) for this property reads as before; never for another.
  const legacy = { ...snapshot };
  delete legacy.evidence;
  assert.deepEqual(recordListingAnswers(legacy, owner, {}, { address: ADDRESS }), recordListingAnswers(legacy, owner, {}));
  assert.deepEqual(recordListingAnswers(legacy, owner, {}, { address: OTHER }), []);
});

test('re-review: a kept HOA fee is described as what Match reads now; only a held-back fee is Unknown', () => {
  const review = read('src/components/PropertyEvidenceReview.jsx');
  assert.match(review, /const hoaEffect = Number\.isFinite\(savedFee\) && savedFee > 0\s*\? `The saved HOA fee of \$\{formatCurrencyDisplay\(savedFee\)\}\/mo stays, so Match counts No HOA as not met until \$\{until\}\.`\s*: `No HOA stays Unknown in Match until \$\{until\}\.`;/);
  assert.match(review, /lead=\{`The listing says there’s no HOA, but an HOA fee is stated\. \$\{hoaEffect\}`\}/);
  assert.doesNotMatch(review, /HOA fee is stated\. No HOA stays Unknown in Match until you choose\."/);
  // And that is what Match does: a typed fee kept beside "No HOA" text says No; held back, Unknown.
  const typed = S.newSession(ADDRESS);
  typed.form.hoaFeeMonthly = '95';
  const kept = savedHome(S.lookup(S.paste(typed, threeBeds(['No HOA.'])), withFee(140)));
  assert.ok(C.sharedFactOffers(kept).hoaConflict);
  assert.equal(noHoaMet(kept), false);
  assert.equal(noHoaMet(savedHome(S.lookup(S.paste(S.newSession(ADDRESS), threeBeds(['No HOA.'])), withFee(140)))), null);
});
