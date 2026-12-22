// Package 5b: conflicts, the frozen allowlist and confirm-only evidence
// (docs/property-evidence-match-spec.md §3, §6, §9, §10). Pure tests over the
// helpers Add Home and Home Facts call; HomeModal's calls to them are pinned
// at the end, so these are the page's own journeys.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('./support/aliasHooks.mjs', import.meta.url);
const S = await import('./support/addHomeSession.mjs');
const D = await import('./support/rentcastDocumentedShapes.js');
const C = await import('../src/lib/evidenceConflicts.js');
const ev = await import('../src/lib/propertyEvidence.js');
const { mergeImportFields, resolveImport } = await import('../src/lib/importDomain.js');
const { parseListingTextFindings, computeMatch } = await import('../src/lib/matching.js');
const { recordListingAnswers, recordPresenceAnswers } = await import('../src/lib/listingTextAnswers.js');
const { fieldProvenanceTag, ATTRIBUTION_LABELS } = await import('../src/lib/homeProvenance.js');
const { listingImportSnapshot } = await import('../src/lib/importSnapshot.js');
const { emptyHome, normalizePriorities } = await import('../src/lib/constants.js');
const { addCriterion, setGaragePreference } = await import('../src/lib/searchProfile.js');
const { homeFactAnswer, homeFactContext } = await import('../src/lib/homeFactCriteria.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const ADDRESS = D.DOC_ADDRESS;
const OTHER = '200 Other Rd, Testville, MI 48000';
const features = (extra = {}) => ({ ...D.documentedProperty().features, ...extra });
const recordAnswer = ({ property = {}, listing = {}, feature = {} } = {}) => S.lookupAnswer(
  D.documentedProperty({ ...property, features: features(feature) }), D.documentedSaleListing(listing), ADDRESS,
);
// The documented record: 3 bd, 2 ba, 1,650 sq ft, $289,000, 8,712 sq ft lot, 1978.
const listingText = (lines = []) => [ADDRESS, '$289,000', '3 bd 2 ba 1,650 sqft', ...lines].join('\n');
const fourBeds = (lines = []) => [ADDRESS, '$289,000', '4 bd 2 ba 1,650 sqft', ...lines].join('\n');

function buyer({ garage = null, preference = 'any', primary = false, noHoa = false } = {}) {
  let priorities = normalizePriorities({ searchType: 'purchase' });
  priorities.budget = { value: '500000', tier: 'important' };
  if (garage) priorities = setGaragePreference(addCriterion(priorities, { categoryKey: 'exterior', label: 'Garage', kind: 'check' }, garage), preference);
  if (primary) priorities = addCriterion(priorities, { categoryKey: 'features', label: 'First-Floor Primary', kind: 'check' }, 'must');
  if (noHoa) priorities = addCriterion(priorities, { categoryKey: 'location', label: 'No HOA', kind: 'check' }, 'important');
  return priorities;
}
const savedHome = (session, { addedBy = 'user-a', id = 'h1' } = {}) => {
  const { home } = S.saveArgs(session, { addedBy });
  return { ...home, id, checks: {} };
};

/* ------------------------------ Frozen allowlist ------------------------------ */

test('AC-A1: the allowlist is frozen per source and nothing outside it is ever filled', () => {
  assert.ok(Object.isFrozen(C.APPLIED_FROM_PROPERTY_RECORD) && Object.isFrozen(C.APPLIED_FROM_TEXT));
  for (const confirmOnly of ['hasHoa', 'homeLayout', 'primaryBedroomLocation', 'basementCondition', 'basementStyle', 'laundryLocation', 'basementNotes', 'schoolsNotes', 'checks', 'notes']) {
    assert.ok(!C.APPLIED_FROM_PROPERTY_RECORD.includes(confirmOnly) && !C.APPLIED_FROM_TEXT.includes(confirmOnly), confirmOnly);
  }
  // Garage spaces from text were a Home Facts suggestion on main, never a fill.
  assert.ok(!C.APPLIED_FROM_TEXT.includes('garageSpaces'));
  const patch = { beds: '3', homeLayout: ['Two Story'], hasHoa: false, basementNotes: 'Finished', garageSpaces: '2' };
  assert.deepEqual(C.allowlistedPatch(patch, 'text'), { beds: '3' });
  assert.deepEqual(C.allowlistedPatch(patch, 'record'), { beds: '3', garageSpaces: '2' });
  assert.deepEqual(C.allowlistedPatch(patch, 'anything else'), {});
  assert.equal(ev.EXTRACTED_FACTS_AUTO_APPLY, false);
  assert.equal(C.AUTO_APPLIES_EXTRACTED_FACTS, false);
});

test('AC-A1 golden: with one source, allowlisted basics fill empty fields exactly as main did', () => {
  const texts = [
    listingText(['Built in 1978', 'Lot: 0.2 acres', '29 days on market', 'Home type: Single Family']),
    [ADDRESS, 'List price: $425,000', 'Bedrooms: 4', 'Full bathrooms: 2', 'Half bathrooms: 1', 'Square feet: 2,140'].join('\n'),
    ['12 Elm St, Springfield, IL 62701', '$2,150/mo', '2 bd 1 ba', 'Pets allowed. Utilities included. In-unit laundry.', 'Available 2027-01-15'].join('\n'),
    [ADDRESS, '3 or 4 bedrooms', '2 ba'].join('\n'),
    'Charming home with a big yard.',
  ];
  for (const [index, text] of texts.entries()) {
    for (const searchType of ['purchase', 'rental']) {
      for (const start of [{ ...emptyHome() }, { ...emptyHome(), beds: '5', price: '1' }]) {
        const findings = parseListingTextFindings(text, searchType).filter((finding) => finding.concept !== 'garageSpaces');
        const onMain = mergeImportFields(start, resolveImport(findings, start).fieldPatch);
        assert.deepEqual(C.applyPastedFields(start, findings).form, onMain, `text ${index} ${searchType}`);
      }
    }
  }
  const shapes = [
    [D.documentedProperty(), D.documentedSaleListing()],
    [D.documentedPropertyWithFeatures(), D.documentedSaleListingWithHistory()],
    [D.documentedProperty(), null],
    [null, D.documentedSaleListing({ status: 'Inactive' })],
  ];
  for (const [property, listing] of shapes) {
    const answer = S.lookupAnswer(property, listing, ADDRESS);
    for (const start of [{ ...emptyHome(), address: ADDRESS }, { ...emptyHome(), address: ADDRESS, beds: '7', garageSpaces: '0' }]) {
      assert.deepEqual(C.applyRecordFields(start, answer.fields).form, mergeImportFields(start, answer.fields));
    }
  }
});

/* ------------------------------ Visible conflicts ------------------------------ */

test('AC-A2: a disagreement on an empty field stays Unknown in either order, both shown, nothing preselected', () => {
  const pasteFirst = S.lookup(S.paste(S.newSession(ADDRESS), fourBeds()), recordAnswer());
  const lookupFirst = S.paste(S.lookup(S.newSession(ADDRESS), recordAnswer()), fourBeds());
  for (const session of [pasteFirst, lookupFirst]) {
    assert.equal(session.form.beds, '', 'neither source fills, whatever its strength');
    assert.ok(!('beds' in session.applied));
    const conflicts = S.conflictsOf(session);
    assert.deepEqual(conflicts.map((conflict) => [conflict.field, conflict.state]), [['beds', 'unknown']]);
    assert.deepEqual(conflicts[0].options.map((option) => [option.source, option.value]), [['property_record', '3'], ['pasted_text', '4']]);
    // What they agree on still fills, exactly as before.
    assert.equal(session.form.baths, '2');
    assert.equal(session.form.price, '289000');
  }
  assert.deepEqual(S.conflictsOf(pasteFirst), S.conflictsOf(lookupFirst));
  // The ConflictChoice starts with nothing chosen (Design Foundation).
  assert.match(read('src/components/foundation/Foundation.jsx'), /export function ConflictChoice[\s\S]*?const \[choice, setChoice\] = useState\(null\);/);
});

test('AC-A2/AC-A4: a value the buyer entered is kept and the disagreement shown beside it', () => {
  for (const order of ['paste first', 'lookup first']) {
    const session = S.newSession(ADDRESS);
    session.form.beds = '5';
    if (order === 'paste first') S.lookup(S.paste(session, fourBeds()), recordAnswer());
    else S.paste(S.lookup(session, recordAnswer()), fourBeds());
    assert.equal(session.form.beds, '5', order);
    assert.deepEqual(S.conflictsOf(session).map((conflict) => [conflict.field, conflict.state, conflict.current]), [['beds', 'kept', '5']]);
  }
});

test('lot sizes compare in acres; a few percent apart is a conflict (PI-0)', () => {
  assert.ok(C.sameFieldValue('lotSize', '0.2 acres', '8712 sq ft'));
  assert.ok(C.sameFieldValue('lotSize', '1.25 acres', '54450 sq ft'));
  assert.ok(!C.sameFieldValue('lotSize', '0.2 acres', '9000 sq ft'), 'about 3% apart');
  assert.ok(C.sameFieldValue('price', '$289,000', '289000'));
  assert.ok(!C.sameFieldValue('baths', '1', '1.5'));
  const session = S.lookup(S.paste(S.newSession(ADDRESS), listingText(['Lot: 0.2 acres'])), recordAnswer());
  assert.deepEqual(S.conflictsOf(session), []);
  assert.equal(session.form.lotSize, '0.2 acres', 'the first source filled it; the second agrees');
});

test('Keep this one: the chosen value is saved as chose_in_conflict; Decide later leaves it Unknown', () => {
  const session = S.lookup(S.paste(S.newSession(ADDRESS), fourBeds()), recordAnswer());
  const later = S.saveArgs(session, { addedBy: 'user-a' });
  assert.equal(later.home.beds, '');
  assert.ok(!('beds' in later.actions));
  S.keep(session, 'beds', '4');
  assert.deepEqual(S.conflictsOf(session), []);
  const { home, actions } = S.saveArgs(session, { addedBy: 'user-a' });
  assert.equal(home.beds, '4');
  assert.equal(actions.beds, 'chose_in_conflict');
  assert.equal(actions.baths, 'filled_from_listing');
  // The snapshot no longer picks a side: the disputed field is in neither's place.
  assert.ok(!('beds' in home.listingImport.fields));
  // Changed again by hand before saving, it is the buyer's own entry.
  S.keep(session, 'beds', '4').form.beds = '6';
  assert.ok(!('beds' in S.saveArgs(session, { addedBy: 'user-a' }).actions));
});

/* ------------------------- Saved home: stored evidence ------------------------- */

test('a saved home shows its conflict from stored evidence, with each source and capture date', () => {
  const home = savedHome(S.lookup(S.paste(S.newSession(ADDRESS), fourBeds()), recordAnswer()));
  const { conflicts } = C.savedConflicts(home);
  assert.equal(conflicts.length, 1);
  const [beds] = conflicts;
  assert.equal(beds.field, 'beds');
  assert.equal(beds.state, 'unknown');
  const bySource = Object.fromEntries(beds.options.map((option) => [option.sources[0].label, [option.value, option.sources[0].date]]));
  assert.deepEqual(bySource['Listing you pasted'], ['4', '2026-12-20T10:00:00.000Z']);
  assert.deepEqual(bySource['Property & listing records'], ['3', '2026-12-20T10:00:05.000Z']);
  // A member's choice settles it (recorded action, still holding that value).
  const chosen = { ...home, beds: '3', listingImport: ev.recordAttribution(home.listingImport, { beds: '3' }, { userId: 'user-b', actions: { beds: 'chose_in_conflict' } }) };
  assert.equal(C.savedConflicts(chosen).conflicts[0].state, 'chosen');
  // Typed over later, the record no longer matches: the choice is open again, kept.
  assert.equal(C.savedConflicts({ ...chosen, beds: '5' }).conflicts[0].state, 'kept');
});

test('property identity: evidence for another address never makes or settles a conflict or an offer', () => {
  const home = savedHome(S.lookup(S.paste(S.newSession(ADDRESS), fourBeds(['No HOA.'])), recordAnswer({ feature: { floorCount: 1 } })));
  assert.equal(C.savedConflicts(home).conflicts.length, 1);
  assert.equal(C.sharedFactOffers(home).offers.length, 2);
  const moved = { ...home, address: OTHER };
  assert.deepEqual(C.savedConflicts(moved), { conflicts: [], statedTwice: [] });
  assert.deepEqual(C.sharedFactOffers(moved), { offers: [], hoaConflict: null });
  assert.equal(C.recordStories(moved), null);
  const priorities = buyer({ garage: 'must', primary: true });
  assert.deepEqual(recordPresenceAnswers(moved, priorities, {}), []);
  const fireplace = savedHome(S.lookup(S.newSession(ADDRESS), S.lookupAnswer(D.documentedPropertyWithFeatures(), D.documentedSaleListing(), ADDRESS)));
  const withFireplace = buyer();
  const firePriorities = addCriterion(withFireplace, { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, 'must');
  assert.equal(recordListingAnswers(fireplace.listingImport, firePriorities, {}, { address: ADDRESS }).length, 1);
  assert.deepEqual(recordListingAnswers(fireplace.listingImport, firePriorities, {}, { address: OTHER }), []);
});

test('legacy snapshots: no invented conflict, nothing lost, record offers still read for the same property', () => {
  const legacy = {
    source: 'rentcast', importedAt: '2026-10-01T00:00:00.000Z', searchedAddress: ADDRESS,
    fields: { address: ADDRESS, beds: '3', baths: '2', price: '289000' }, pastedFields: ['price'],
    listingFacts: [{ key: 'stories', label: 'Stories / levels', value: 2, group: 'structure' }],
  };
  const home = { ...emptyHome(), id: 'legacy', address: ADDRESS, beds: '3', baths: '2', price: '289000', listingImport: legacy, checks: {} };
  assert.deepEqual(C.savedConflicts(home).conflicts, []);
  const { offers } = C.sharedFactOffers(home);
  assert.deepEqual(offers.map((offer) => [offer.field, offer.patch.homeLayout?.[0]]), [['homeLayout', 'Two Story']]);
  assert.equal(offers[0].source, 'Property & listing records');
  // Its two legacy captures (text and record) stay apart, so the record's stories are the record's.
  assert.equal(new Set(ev.evidenceView(legacy).captures.map((capture) => capture.id)).size, 2);
  // Reading changed nothing.
  assert.deepEqual(home.listingImport, legacy);
});

/* --------------------------- Confirm-only shared facts --------------------------- */

test('No HOA: offered for confirmation, never applied; against a fee above $0 it is a conflict', () => {
  const session = S.lookup(S.paste(S.newSession(ADDRESS), listingText(['No HOA.'])), recordAnswer());
  assert.equal(session.form.hasHoa ?? null, null, 'nothing applied');
  const home = savedHome(session);
  const { offers, hoaConflict } = C.sharedFactOffers(home);
  const offer = offers.find((item) => item.field === 'hasHoa');
  assert.deepEqual(offer.patch, { hasHoa: false });
  assert.equal(offer.source, 'Listing you pasted');
  assert.equal(offer.date, '2026-12-20T10:00:00.000Z');
  assert.equal(offer.quote, 'No HOA.');
  assert.equal(hoaConflict, null);
  // Unknown stays neutral: an unconfirmed offer changes no Match.
  const priorities = buyer({ noHoa: true });
  assert.deepEqual(computeMatch(home, priorities), computeMatch({ ...home, listingImport: null }, priorities));
  // A fee above $0 on the home, or stated by any source: shown as a conflict, not offered.
  const charged = C.sharedFactOffers({ ...home, hoaFeeMonthly: 85 });
  assert.equal(charged.offers.some((item) => item.field === 'hasHoa'), false);
  assert.equal(charged.hoaConflict.fee.amount, 85);
  const feeRecord = savedHome(S.lookup(S.paste(S.newSession(ADDRESS), listingText(['No HOA.'])), recordAnswer({ property: { hoa: { fee: 120 } }, listing: { hoa: { fee: 120 } } })));
  assert.equal(C.sharedFactOffers(feeRecord).hoaConflict?.fee.amount, 120);
  // Already answered, or a rental: no offer.
  assert.deepEqual(C.sharedFactOffers({ ...home, hasHoa: true }).offers.filter((item) => item.field === 'hasHoa'), []);
  assert.deepEqual(C.sharedFactOffers(home, { rental: true }).offers.filter((item) => item.field === 'hasHoa'), []);
});

test('stories → layout: an inferred suggestion from the record, 1 or 2 only, never Split Level, never over a layout', () => {
  const layoutFor = (floorCount) => C.sharedFactOffers(savedHome(S.lookup(S.newSession(ADDRESS), recordAnswer({ feature: { floorCount } })))).offers.find((offer) => offer.field === 'homeLayout');
  assert.deepEqual(layoutFor(1).patch, { homeLayout: ['Ranch / Single Story'] });
  assert.equal(layoutFor(1).kind, 'inferred_suggestion');
  assert.deepEqual(layoutFor(2).patch, { homeLayout: ['Two Story'] });
  for (const floorCount of [3, 0, null, 'split']) assert.equal(layoutFor(floorCount), undefined, String(floorCount));
  const home = savedHome(S.lookup(S.newSession(ADDRESS), recordAnswer({ feature: { floorCount: 1 } })));
  assert.equal(home.homeLayout?.length ?? 0, 0, 'nothing applied');
  assert.equal(C.sharedFactOffers({ ...home, homeLayout: ['Split Level'] }).offers.some((offer) => offer.field === 'homeLayout'), false);
  assert.ok(!JSON.stringify(C.sharedFactOffers(home)).includes('Split Level'));
});

/* ------------------------- Confirm-only personal answers ------------------------- */

test('garage presence: offered only to an Any-garage member, as their own answer; never with a known count or type', () => {
  const answer = recordAnswer({ feature: { garage: true, garageType: 'Garage', garageSpaces: undefined } });
  const home = savedHome(S.lookup(S.newSession(ADDRESS), answer));
  assert.equal(home.garageSpaces, '');
  assert.equal(home.garageType ?? '', '', '"Garage" is not a readable type: nothing applied');
  const any = buyer({ garage: 'must', preference: 'any' });
  const [offer] = recordPresenceAnswers(home, any, {});
  assert.deepEqual([offer.key, offer.answer, offer.sourceType], ['exterior:Garage', true, 'county_record']);
  assert.equal(offer.capturedAt, '2026-12-20T10:00:05.000Z');
  for (const preference of ['attached', 'detached']) assert.deepEqual(recordPresenceAnswers(home, buyer({ garage: 'must', preference }), {}), [], preference);
  assert.deepEqual(recordPresenceAnswers(home, buyer(), {}), [], 'not a criterion of theirs');
  assert.deepEqual(recordPresenceAnswers(home, any, { 'exterior:Garage': 'no' }), [], 'already answered');
  assert.deepEqual(recordPresenceAnswers({ ...home, garageSpaces: '2' }, any, {}), [], 'a count answers it');
  assert.deepEqual(recordPresenceAnswers({ ...home, garageType: 'detached' }, any, {}), [], 'a type answers it');
  const carport = savedHome(S.lookup(S.newSession(ADDRESS), recordAnswer({ feature: { garage: true, garageType: 'Carport', garageSpaces: undefined } })));
  assert.deepEqual(recordPresenceAnswers(carport, any, {}), []);
  // Unconfirmed it changes nothing; confirmed, it is this member's own Yes.
  assert.equal(homeFactAnswer(home, 'exterior:Garage', homeFactContext(any)), undefined);
  const before = computeMatch(home, any);
  const confirmed = computeMatch({ ...home, checks: { 'exterior:Garage': true } }, any);
  assert.equal(before.allSelected.find((item) => item.key === 'exterior:Garage').met, null);
  assert.equal(confirmed.allSelected.find((item) => item.key === 'exterior:Garage').met, true);
});

test('First-Floor Primary: suggested to the member only when the record lists 1 story and the floor is Unknown', () => {
  const priorities = buyer({ primary: true });
  const one = savedHome(S.lookup(S.newSession(ADDRESS), recordAnswer({ feature: { floorCount: 1 } })));
  assert.deepEqual(recordPresenceAnswers(one, priorities, {}).map((item) => item.key), ['features:First-Floor Primary']);
  const two = savedHome(S.lookup(S.newSession(ADDRESS), recordAnswer({ feature: { floorCount: 2 } })));
  assert.deepEqual(recordPresenceAnswers(two, priorities, {}), []);
  assert.deepEqual(recordPresenceAnswers({ ...one, primaryBedroomLocation: 'Upstairs' }, priorities, {}), []);
  assert.deepEqual(recordPresenceAnswers(one, priorities, { 'features:First-Floor Primary': true }), []);
});

test('AC-P3 (I-1): unconfirmed evidence, conflicts and offers never change any Match', () => {
  const home = savedHome(S.lookup(S.paste(S.newSession(ADDRESS), fourBeds(['No HOA.'])), recordAnswer({ feature: { floorCount: 1, garage: true, garageType: 'Garage', garageSpaces: undefined } })));
  for (const priorities of [buyer({ garage: 'must', primary: true, noHoa: true }), buyer({ garage: 'nice', preference: 'attached' })]) {
    const stripped = { ...home, listingImport: null };
    assert.deepEqual(computeMatch(home, priorities), computeMatch(stripped, priorities));
  }
});

/* ------------------------------- Provenance (§6) ------------------------------- */

test('provenance: a chosen value names who chose it; a typed value the listing agrees with names its author', () => {
  const session = S.lookup(S.paste(S.newSession(ADDRESS), fourBeds()), recordAnswer());
  S.keep(session, 'beds', '4');
  const { home, actions } = S.saveArgs(session, { addedBy: 'user-a' });
  const saved = { ...home, listingImport: ev.recordAttribution(home.listingImport, { beds: '4', baths: '2' }, { userId: 'user-a', actions }) };
  const tag = (field, viewerId) => fieldProvenanceTag({ field, value: saved[field], initialValue: saved[field], snapshot: saved.listingImport, savedSnapshot: saved.listingImport, viewerId });
  assert.equal(tag('beds', 'user-a').label, ATTRIBUTION_LABELS.choseYou);
  assert.equal(tag('beds', 'user-b').label, ATTRIBUTION_LABELS.choseMember);
  assert.equal(tag('baths', 'user-b').label, 'From listing', 'filled from the listing stays From listing');
  // A member typed exactly what the listing states: theirs, with the listing agreeing.
  const typed = { ...saved, listingImport: ev.recordAttribution(saved.listingImport, { baths: '2.5' }, { userId: 'user-b' }) };
  const retyped = { ...typed, baths: '2', listingImport: ev.recordAttribution(typed.listingImport, { baths: '2' }, { userId: 'user-b' }) };
  const t = fieldProvenanceTag({ field: 'baths', value: '2', initialValue: '2', snapshot: retyped.listingImport, savedSnapshot: retyped.listingImport, viewerId: 'user-a' });
  assert.deepEqual([t.label, t.note], [ATTRIBUTION_LABELS.member, 'Listing says the same']);
  // No record at all (legacy): From listing, as on main.
  assert.equal(fieldProvenanceTag({ field: 'baths', value: '2', initialValue: '2', snapshot: { fields: { baths: '2' } }, viewerId: 'user-a' }).label, 'From listing');
});

/* ------------------------------ Wiring (static) ------------------------------ */

test('Add Home and Home Facts call these helpers; buyer-facing UI uses the Design Foundation', () => {
  const modal = read('src/components/HomeModal.jsx');
  assert.match(modal, /const pasted = applyPastedFields\(facts\.home, findings, \{ applied: importApplied\.current, recordFields: providerResult\?\.fields \|\| null, noHoa \}\);/);
  assert.match(modal, /importApplied\.current = nextAppliedFields\(importApplied\.current, facts\.home, merged, pasted\.cleared\);/);
  assert.match(modal, /sourceFields: \{ text: pasted\.own, \.\.\.\(noHoa \? \{ textNoHoa: true \} : \{\}\) \}/);
  assert.match(modal, /const applied = applyRecordFields\(f, data\.fields \|\| \{\}, \{ applied: importApplied\.current, textFields: textOwnRef\.current, noHoa: pastedNoHoa\(\) \}\);/);
  assert.match(modal, /const applied = applyRecordFields\(cleared, lookupFields, \{ applied: importApplied\.current, textFields: textOwnRef\.current, noHoa: pastedNoHoa\(\) \}\);/);
  assert.match(modal, /importAttributionActions\(form, importApplied\.current, usedFacts, conflictChoices\)/);
  // 5b review: every lookup outcome (found, nothing found, failed) keeps the pasted text and an earlier answer for this property.
  assert.match(modal, /const kept = importAfterLookup\(\{ address, pasted: pastedResultRef\.current, previous, answer \}\);/);
  assert.match(modal, /keepAfterLookup\(address, previousLookup, lookup\);/);
  assert.match(modal, /const kept = keepAfterLookup\(address, previousLookup, \{ found: false \}\);/);
  // 5d: an unclear address, the session's own limits (one gate), a refused or failed request, and a combined failure.
  assert.equal((modal.match(/lookupFailed\([^)]*, address, previousLookup\)/g) || []).length, 5);
  assert.match(modal, /textOwnRef\.current = pastedResultRef\.current\?\.sourceFields\?\.text \|\| null;/);
  assert.doesNotMatch(modal, /current\?\.source === 'raw-text' \? combineImportResults/);
  assert.match(modal, /draftConflicts\(\{ recordFields: allowlistedPatch\(providerResult\?\.fields \|\| \{\}, 'record'\), textFields: textOwnRef\.current \|\| \{\}, form, chosen: conflictChoices \}\)/);
  assert.doesNotMatch(modal, /mergeImportFields\(/, 'every import fill goes through the frozen allowlist');
  assert.match(modal, /<ConflictChoice[\s\S]*?<EvidenceBadge source=\{CONFLICT_SOURCE_LABELS\[option\.source\]\}/);
  // Conflict values are kept apart per field; the session forgets them with the listing.
  assert.match(modal, /importApplied\.current = \{\};\s*setConflictChoices\(\{\}\); setConflictsLater\(\[\]\);/);
  const review = read('src/components/PropertyEvidenceReview.jsx');
  assert.match(review, /from '@\/components\/foundation\/Foundation'/);
  assert.match(review, /actions: \{ \[conflict\.field\]: 'chose_in_conflict' \},\s*unchanged: \{ \[conflict\.field\]: conflict\.current \?\? null \},\s*claim: \{ type: 'conflict', field: conflict\.field, value: option\.value \}/);
  assert.match(review, /actions: \{ \[offer\.field\]: 'confirmed_from_listing' \},\s*unchanged: \{ \[offer\.field\]: home\[offer\.field\] \?\? null \},\s*claim: \{ type: 'offer', id: offer\.id, rental \}/);
  // 5c: No declines the suggestion on this device and Not sure sets it aside; neither writes.
  assert.match(review, /if \(answer !== 'yes'\) \{ if \(answer === 'no'\) dismiss\(item\); else setAside\(item\.key\); return; \}/, 'No and Not sure write nothing');
  // 5b review: every write names the property and evidence it rests on.
  assert.match(review, /await onChoose\(patch, \{ actions, unchanged, basis: \{ address: home\.address, claim \} \}\)/);
  const facts = read('src/components/HomeFacts.jsx');
  assert.equal((facts.match(/<PropertyEvidenceReview home=\{home\} rental=\{showsRentalFacts\}/g) || []).length, 2);
  const overlay = read('src/components/HomeOverlay.jsx');
  assert.match(overlay, /saveHomeSharedFields\(createClient\(\), serverHome\.id, patch, \{ userId, actions, unchanged, basis \}\)/);
  // Styles: tokens only.
  const css = read('src/styles/property-evidence.css');
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-f]{3,6}\b|\b\d+px\b|rgba?\(/i);
});

test('I-3: no write of checks or a shared fact from evidence without a member action (static)', () => {
  const lib = read('src/lib/evidenceConflicts.js');
  assert.doesNotMatch(lib, /supabase|fetch\(|saveHome|localStorage/);
  const review = read('src/components/PropertyEvidenceReview.jsx');
  // onChoose is called only from the three member actions.
  assert.equal((review.match(/onChoose\(/g) || []).length, 1);
  assert.equal((review.match(/\bwrite\(/g) || []).length, 4, 'four member actions (5c: an offered Home Fact)');
  const answers = read('src/lib/listingTextAnswers.js');
  assert.match(answers, /export function recordPresenceAnswers[\s\S]*?answer: true, evidence, sourceType: 'county_record'/);
  assert.doesNotMatch(answers.slice(answers.indexOf('export function recordPresenceAnswers'), answers.indexOf('const isBlankText')), /checks\[[^\]]+\]\s*=|saveHome/);
});
