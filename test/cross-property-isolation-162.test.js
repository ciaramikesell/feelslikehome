// Issue #162: a second address lookup in one Add Home session must never save
// the first property's facts, provenance, snapshot or map point on the second.
//
// - A → B with nothing the buyer entered: a fresh draft; B's own facts and
//   provenance, and Unknown (never A's value) wherever B's lookup is silent.
// - A → (buyer edits) → B, "Bring them along": every value A's lookup wrote
//   and nobody touched is cleared; the buyer's own values (0 and No included)
//   are kept, named on B, and never overwritten by B's lookup; "Remove them"
//   hands those fields back to B's lookup.
// - An address changed after a lookup: that lookup's untouched details,
//   snapshot and map point are never saved silently on the new address.
// - Async: late, repeated, failed and abandoned lookups, and closing/reopening
//   Add Home (source checks; the browser QA runs them for real).
// - Real Postgres: B saved and reopened holds only B, with B's provenance and
//   map point, the buyer's kept values and answers, and the same Match.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { listingContent } from '../src/lib/propertyEvidence.js';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';
import { documentedProperty, documentedSaleListing } from './support/rentcastDocumentedShapes.js';

register('./support/aliasHooks.mjs', import.meta.url);
const { normalizeRentCastFields } = await import('../src/lib/rentcast.js');
const {
  appliedImportFields, carriedStillHeld, carriedValueText, carryOverDraft, clearLookupFields, draftBuyerContent,
  findSwitchPlan, freshDraft, lookupIsStale, removeCarriedValues, staleLookupFields,
} = await import('../src/lib/lookupSession.js');
const { mergeImportFields } = await import('../src/lib/importDomain.js');
const { importedCoordinatePatch, listingImportSnapshot } = await import('../src/lib/importSnapshot.js');
const { fieldProvenance } = await import('../src/lib/homeProvenance.js');
const { emptyHome, normalizePriorities } = await import('../src/lib/constants.js');
const { computeMatch } = await import('../src/lib/matching.js');
const { applySearchChoice } = await import('../src/lib/onboarding.js');
const { addCriterion } = await import('../src/lib/searchProfile.js');
const { getHomesForUser, saveHomePersonalAndShared } = await import('../src/lib/supabase/collaboration.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const modal = read('src/components/HomeModal.jsx');
const board = read('src/components/HomesBoard.jsx');

/* ---------------------------------- fixtures ---------------------------------- */

const A = '100 Example Ln, Testville, MI 48000';
const B = '200 Other Rd, Testville, MI 48000';
// A: a full record, HOA a confirmed $0, taxes, heating and so on.
const lookupA = () => ({
  ...normalizeRentCastFields(documentedProperty({ formattedAddress: A }), documentedSaleListing({ formattedAddress: A }), { requestedAddress: A }),
  searchedAddress: A,
});
// B: a different house whose record is silent on year built, HOA, taxes,
// heating, cooling, exterior, roof and garage, at another map point.
const lookupB = () => {
  const facts = { formattedAddress: B, bedrooms: 4, bathrooms: 3, squareFootage: 2400, yearBuilt: null, hoa: null, latitude: 42.61, longitude: -83.2 };
  return {
    ...normalizeRentCastFields(
      documentedProperty({ ...facts, propertyTaxes: null, features: { heating: false } }),
      documentedSaleListing({ ...facts, price: 410000, mlsNumber: '20269999999' }),
      { requestedAddress: B },
    ),
    searchedAddress: B,
  };
};
// The draft after a lookup, as lookupAddress builds it: address set, then the merge.
function lookedUp(address, lookup, start = emptyHome()) {
  const before = { ...start, address };
  const form = mergeImportFields(before, lookup.fields);
  return { form, applied: appliedImportFields(before, form), lookup };
}
// What Add Home's submit() persists for a draft: the form, the coordinate
// status (only while the point still matches the lookup) and the snapshot.
async function addHomeRecord(form, importResult) {
  const coordinates = importResult ? await importedCoordinatePatch(form, importResult) : {};
  return { ...form, ...coordinates, ...(importResult ? { listingImport: listingImportSnapshot(importResult, 'x') } : {}) };
}
const A_ONLY = ['1978', 4125, 2024, 'Forced Air', 'Central', 'Vinyl Siding', 'Asphalt', '289000', '1650', '20260000001', 42.5001, -83.1002];
const FACT_FIELDS = ['price', 'beds', 'baths', 'sqft', 'lotSize', 'yearBuilt', 'hoaFeeMonthly', 'propertyTaxAnnual', 'propertyTaxYear', 'heating', 'cooling', 'exterior', 'roof', 'garageType', 'garageSpaces', 'listingId', 'latitude', 'longitude'];
const buyer = () => addCriterion(addCriterion(applySearchChoice(normalizePriorities({}), 'home_buy'), { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, 'must'), { categoryKey: 'exterior', label: 'Garage', kind: 'check' }, 'nice');

function assertOnlyB(record, { kept = {} } = {}) {
  const b = lookupB();
  for (const field of FACT_FIELDS) {
    if (field in kept) { assert.deepEqual(record[field], kept[field], `${field}: the buyer's kept value`); continue; }
    if (field in b.fields) assert.deepEqual(record[field], b.fields[field], `${field}: B's value`);
    else assert.deepEqual(record[field], emptyHome()[field], `${field}: Unknown, never A's`);
  }
  for (const [field, value] of Object.entries(record)) {
    if (field in kept || field === 'listingImport') continue;
    if (A_ONLY.some((trace) => trace === value)) assert.fail(`${field} still holds A's ${value}`);
  }
}

/* ---------------------------- A → B, nothing entered ---------------------------- */

test('A → B with nothing the buyer entered: a fresh draft holding B’s facts, B’s provenance, and Unknown where B is silent', async () => {
  const a = lookedUp(A, lookupA());
  assert.equal(a.form.hoaFeeMonthly, 0, 'A’s HOA is a confirmed $0');
  const plan = findSwitchPlan(a.form.address, B, draftBuyerContent({ form: a.form, applied: a.applied }));
  assert.equal(plan, 'fresh', 'only lookup data: no question');
  const b = lookedUp(B, lookupB(), freshDraft(a.form));
  const record = await addHomeRecord(b.form, b.lookup);
  assertOnlyB(record);
  // B's record is silent on these: Unknown, not A's values and not "No" / $0.
  for (const field of ['yearBuilt', 'heating', 'roof']) assert.ok(record[field] === '' || record[field] === null, field);
  assert.equal(record.hoaFeeMonthly, null, 'HOA Unknown on B, never A’s $0');
  // Provenance and snapshot describe B only.
  for (const field of Object.keys(b.lookup.fields).filter((key) => FACT_FIELDS.includes(key))) {
    assert.equal(fieldProvenance(record[field], record.listingImport, field), 'listing', field);
  }
  assert.equal(fieldProvenance(record.yearBuilt, record.listingImport, 'yearBuilt'), 'unknown');
  assert.ok(!JSON.stringify(record.listingImport).includes('100 Example'), 'no A in B’s snapshot');
  assert.equal(record.listingImport.fields.address, B);
  // The map point is B's, and resolved for B.
  assert.deepEqual([record.latitude, record.longitude, record.coordinateStatus, record.coordinateSource], [42.61, -83.2, 'resolved', 'rentcast']);
});

/* ------------------------ A → buyer edits → B, kept ------------------------ */

function editedA() {
  const a = lookedUp(A, lookupA());
  // Between lookups the buyer corrects beds, replaces A's $0 HOA with a real
  // fee, marks pets No, clears A's cooling (back to Unknown), adds a note and
  // answers two Match questions; a third answer was confirmed from A's pasted text.
  const form = {
    ...a.form, beds: '5', hoaFeeMonthly: 150, petsAllowed: false, cooling: null, notes: 'Measure the garage',
    checks: { 'features:Fireplace': 'no', 'exterior:Garage': true, 'features:Pool': true }, ratings: { 'tour:overall': 4 },
  };
  return { ...a, form, confirmedAnswers: { 'features:Pool': true } };
}

test('A → edits → B, Bring them along: A’s untouched facts are cleared, the buyer’s values and answers stay and are named', async () => {
  const a = editedA();
  const content = draftBuyerContent({ form: a.form, applied: a.applied });
  assert.deepEqual(content, ['notes', 'answers', 'details']);
  assert.equal(findSwitchPlan(A, B, content), 'confirm', 'the buyer is asked first');
  const carry = carryOverDraft(a.form, { applied: a.applied, confirmedAnswers: a.confirmedAnswers });
  // In form order, as the notice lists them.
  assert.deepEqual(carry.kept.map((entry) => entry.field), ['beds', 'notes', 'hoaFeeMonthly', 'petsAllowed', 'checks', 'ratings']);
  assert.equal(carry.draft.id, null);
  assert.equal(carry.draft.address, '', 'the address is B’s, set by the lookup');
  assert.equal(carry.draft.cooling, null, 'a cleared value is Unknown, so B may fill it');
  assert.deepEqual(carry.draft.checks, { 'features:Fireplace': 'no', 'exterior:Garage': true }, 'an answer confirmed from A’s pasted text stays behind');
  const b = lookedUp(B, lookupB(), carry.draft);
  const record = await addHomeRecord(b.form, b.lookup);
  assertOnlyB(record, { kept: { beds: '5', hoaFeeMonthly: 150 } });
  assert.equal(record.petsAllowed, false, 'No stays No');
  assert.equal(record.notes, 'Measure the garage');
  // B's lookup never overwrote the buyer's beds; provenance says whose each value is.
  assert.equal(fieldProvenance(record.beds, record.listingImport, 'beds'), 'you');
  assert.equal(fieldProvenance(record.baths, record.listingImport, 'baths'), 'listing');
  assert.equal(fieldProvenance(record.hoaFeeMonthly, record.listingImport, 'hoaFeeMonthly'), 'you');
  // The notice lists exactly what still holds the carried value.
  assert.deepEqual(carriedStillHeld(b.form, carry.kept).map((entry) => entry.field), ['beds', 'notes', 'hoaFeeMonthly', 'petsAllowed', 'checks', 'ratings']);
  assert.equal(carriedValueText('hoaFeeMonthly', 0), '$0', '$0 reads as a value');
  assert.equal(carriedValueText('petsAllowed', false), 'No');
  // Match is what B's facts plus the buyer's own answers give: nothing of A's.
  const priorities = buyer();
  const direct = mergeImportFields({ ...emptyHome(), address: B, beds: '5', hoaFeeMonthly: 150, petsAllowed: false, notes: 'Measure the garage', checks: carry.draft.checks, ratings: carry.draft.ratings }, lookupB().fields);
  assert.deepEqual(computeMatch(b.form, priorities), computeMatch(direct, priorities));
});

test('Remove them: each kept value still unchanged goes back, and B’s own lookup fills it; edited ones stay', () => {
  const a = editedA();
  const carry = carryOverDraft(a.form, { applied: a.applied, confirmedAnswers: a.confirmedAnswers });
  const b = lookedUp(B, lookupB(), carry.draft);
  // After switching, the buyer changed notes again: that is a new value of theirs.
  const form = { ...b.form, notes: 'Measure the garage at 200 Other' };
  const removed = mergeImportFields(removeCarriedValues(form, carry.kept), lookupB().fields);
  assert.equal(removed.beds, '4', 'B’s beds once the carried 5 is removed');
  assert.equal(removed.hoaFeeMonthly, null, 'B is silent on HOA: Unknown');
  assert.equal(removed.petsAllowed, null);
  assert.equal(removed.notes, 'Measure the garage at 200 Other', 'changed after the switch: kept');
  assert.deepEqual(removed.checks, {});
  assert.deepEqual(removed.ratings, {});
  assert.deepEqual(carriedStillHeld(removed, carry.kept), []);
});

test('carry-over rules: only what the buyer typed or changed; listing material and identity never carry', () => {
  const a = lookedUp(A, lookupA());
  // Untouched lookup data only: nothing to carry.
  assert.deepEqual(carryOverDraft(a.form, { applied: a.applied }).kept, []);
  // A shared fact added from A's pasted listing is A's listing material.
  const withFact = { ...a.form, basementStyle: 'walkout' };
  assert.deepEqual(carryOverDraft(withFact, { applied: a.applied, usedFacts: { f: { field: 'basementStyle', value: 'walkout' } } }).kept, []);
  // …unless the buyer changed it afterwards.
  assert.deepEqual(carryOverDraft({ ...withFact, basementStyle: 'traditional' }, { applied: a.applied, usedFacts: { f: { field: 'basementStyle', value: 'walkout' } } }).kept, [{ field: 'basementStyle', value: 'traditional' }]);
  // A value the buyer set back to exactly what A's lookup said is A's, not theirs.
  assert.deepEqual(carryOverDraft({ ...a.form, beds: '3' }, { applied: a.applied }).kept, []);
  // The buyer's $0 where A's lookup had a fee is a value: kept.
  const zero = lookedUp(A, { ...lookupA(), fields: { ...lookupA().fields, hoaFeeMonthly: 95 } });
  assert.deepEqual(carryOverDraft({ ...zero.form, hoaFeeMonthly: 0 }, { applied: zero.applied }).kept, [{ field: 'hoaFeeMonthly', value: 0 }]);
  // Identity, link, coordinates, partial-save id and the snapshot never carry; the stage does.
  const { draft } = carryOverDraft({ ...a.form, id: 'partial-A', status: 'Want to Tour', listingUrl: 'https://example.test/a', listingImport: { fields: {} } }, { applied: a.applied });
  assert.deepEqual([draft.id, draft.address, draft.listingUrl, draft.latitude, draft.longitude, draft.coordinateStatus, draft.status, 'listingImport' in draft],
    [null, '', '', null, null, 'unresolved', 'Want to Tour', false]);
  // An apartment search keeps its property type, as a fresh draft does.
  assert.equal(carryOverDraft({ ...emptyHome(), propertyType: 'apartment' }, { apartment: true }).draft.propertyType, 'apartment');
});

/* ----------------------- address changed after the lookup ----------------------- */

test('an address edited after a lookup: that lookup is stale; its untouched details and map point are found and cleared', () => {
  const a = lookedUp(A, lookupA());
  assert.equal(lookupIsStale(a.form, a.lookup), false);
  assert.equal(lookupIsStale({ ...a.form, address: '100 Example Lane, Testville, MI 48000-1234' }, a.lookup), false, 'the same property spelled another way');
  assert.equal(lookupIsStale({ ...a.form, address: B }, a.lookup), true);
  assert.equal(lookupIsStale({ ...a.form, address: B }, { ...a.lookup, source: 'raw-text' }), false, 'pasted text names no property');
  assert.equal(lookupIsStale({ address: B }, null), false);
  const edited = { ...a.form, address: B, beds: '4' };
  const stale = staleLookupFields(edited, a.lookup.fields, a.applied);
  assert.ok(!stale.includes('address') && !stale.includes('beds'), 'the buyer’s address and edit are theirs');
  assert.ok(['price', 'yearBuilt', 'hoaFeeMonthly', 'latitude', 'longitude'].every((field) => stale.includes(field)), stale.join());
  const cleared = clearLookupFields(edited, stale);
  assert.equal(cleared.beds, '4');
  assert.equal(cleared.hoaFeeMonthly, null, 'Unknown, not $0');
  assert.deepEqual([cleared.latitude, cleared.longitude, cleared.coordinateStatus, cleared.coordinateSource], [null, null, 'unresolved', null]);
  assert.deepEqual(clearLookupFields(edited, ['latitude']).price, '289000', 'only the named fields');
});

/* ---------------------------- HomeModal wiring (async) ---------------------------- */

test('HomeModal: a lookup answer lands only on the draft it was asked for', () => {
  const lookup = modal.match(/const lookupAddress = async \(rawAddress, opts = \{\}\) => \{[\s\S]*?\n {2}\};/)[0];
  const at = (needle) => lookup.indexOf(needle);
  // Each lookup takes a generation; a later lookup, a switch or Enter manually supersedes it.
  assert.match(lookup, /const seq = \+\+lookupSeq\.current;/);
  assert.match(lookup, /const stillCurrent = \(\) => mounted\.current && seq === lookupSeq\.current\s*&& \(!awaited \|\| isSameProperty\(formRef\.current\.address, address\)\);/);
  // Checked after the network and before anything is written: success, failure and "not found" alike.
  assert.ok(at('if (!stillCurrent()) { dropAnswer(); return; }') > at("fetch('/api/import-listing'"));
  assert.ok(at('if (!stillCurrent()) { dropAnswer(); return; }') < at('setLastLookupAddress(address);'));
  assert.ok(at('if (!stillCurrent()) { dropAnswer(); return; }') < at('if (!data.found) {'));
  assert.match(lookup, /if \(stillCurrent\(\)\) lookupFailed\(body\.reason, address, previousLookup\); else dropAnswer\(\);/);
  assert.match(lookup, /if \(stillCurrent\(\)\) lookupFailed\('unavailable', address, previousLookup\); else dropAnswer\(\);/);
  // The merge itself re-checks the draft as it really is.
  // Package 5b: through the frozen allowlist and the visible-conflict rule.
  assert.match(lookup, /if \(awaited && !isSameProperty\(f\.address, address\)\) return f;[\s\S]{0,200}const applied = applyRecordFields\(f, data\.fields \|\| \{\}, \{ applied: importApplied\.current, textFields: textOwnRef\.current, noHoa: pastedNoHoa\(\) \}\);/);
  // A dropped answer never leaves "Finding…" up.
  assert.match(lookup, /const dropAnswer = \(\) => \{ if \(mounted\.current && seq === lookupSeq\.current\) setImportPhase\(\(phase\) => \(phase === 'loading' \? 'empty' : phase\)\); \};/);
  // Text pasted for this draft while the lookup ran stays on the snapshot.
  assert.match(lookup, /keepAfterLookup\(address, previousLookup, lookup\);/);
  // Enter manually during a lookup abandons it; so does every switch.
  assert.match(modal, /onClick=\{\(\) => \{ abandonLookup\(\); setImportPhase\('empty'\); \}\}>Enter manually<\/button>/);
  assert.match(modal, /const abandonLookup = \(\) => \{\s*if \(!lookupInFlight\.current && importPhase !== 'loading'\) return;\s*lookupSeq\.current \+= 1;\s*lookupInFlight\.current = false;\s*\};/);
  assert.match(modal, /formRef\.current = form;/);
  assert.match(modal, /useEffect\(\(\) => \{ mounted\.current = true; return \(\) => \{ mounted\.current = false; \}; \}, \[\]\);/);
});

test('HomeModal: the switch question, the Kept notice and the held save', () => {
  const confirm = modal.match(/function SwitchPropertyConfirm[\s\S]*?\n\}/)[0];
  assert.match(confirm, /Switch to a different \{vocabulary\.singularLower\}\?/);
  assert.match(confirm, /Nothing FLH found for \{from\} carries over\{pasted \? ', and neither do the listing details you pasted' : ''\}/);
  assert.match(confirm, />Bring them along<\/button>/);
  assert.match(confirm, />Start fresh<\/button>/);
  assert.match(confirm, />Keep \{from\}<\/button>/);
  const notice = modal.match(/function CarriedNotice[\s\S]*?\n\}/)[0];
  assert.match(notice, /Kept from \{carried\.from\}/);
  assert.match(notice, /they may describe \{carried\.from\}, not this \{vocabulary\.singularLower\}\. Check them before you save\./);
  assert.match(notice, /lookup says \$\{listingText\}/, 'where B’s lookup differs, both are shown');
  assert.match(notice, />Remove them<\/button>/);
  assert.match(modal, /\{!pendingSwitch && carried && importPhase !== 'loading' && <CarriedNotice /);
  // Save: another property's lookup or pasted material, or its link, is held
  // (or let go when only its map point is left) before the double-save guard,
  // which stays the very next thing (details: cross-property-isolation-162-review).
  const submit = modal.match(/const submit = async \(options\) => \{[\s\S]*?savingRef\.current = true;/)[0];
  assert.match(submit, /const stale = staleNow\(\);[\s\S]*?setStaleHold\(\{ quickSave \}\);[\s\S]*?else \{ detachListing\(\); setQueuedSave\(\{ quickSave \}\); \}\s*return;\s*\}\s*\}\s*if \(!form\.address\.trim\(\) \|\| savingRef\.current\) return;\s*savingRef\.current = true;/);
  // Both answers let the material go (no snapshot, no map point); Keep saves through the one save path.
  assert.match(modal, /onRemove=\{\(\) => resolveStale\(\{ clearValues: true \}\)\} onKeep=\{\(\) => resolveStale\(\)\}/);
  assert.match(modal, /else if \(!clearValues\) setQueuedSave\(\{ quickSave: !!hold\.quickSave \}\);/);
  assert.match(modal, /setProviderResult\(null\); setImportResult\(null\); setLastLookupAddress\(''\); bindPasted\(''\);/);
  assert.match(modal, /answerReview=\{answerReview\} factReview=\{factReview\} notice=\{staleNotice\}/);
  assert.match(modal, /photo=\{foundPhoto\} notice=\{staleNotice\} noCurrentListing=\{/);
});

test('HomesBoard: every Add / Edit open is its own session', () => {
  assert.match(board, /setModalSession\(\(session\) => session \+ 1\);\s*setModalHome\(home\);/);
  assert.equal((board.match(/<HomeModal\s+key=\{modalSession\}/g) || []).length, 2);
});

/* --------------------------------- real Postgres --------------------------------- */

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
let db;
const ids = {};
before(() => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase();
  ids.owner = db.createUser({ email: 'owner.isolation162@example.com' });
  ids.search = db.admin(`select id from public.searches where user_id = '${ids.owner}'`)[0].id;
});
after(() => db?.drop());

const rowAt = (address) => db.admin(`select * from public.homes where search_id = '${ids.search}' and address = '${address.replace(/'/g, "''")}'`);
const reopen = async (id) => (await getHomesForUser(db.clientFor(ids.owner), ids.owner, ids.search)).find((home) => home.id === id);
const persist = async (form, importResult) => saveHomePersonalAndShared(db.clientFor(ids.owner), await addHomeRecord(form, importResult), ids.owner, ids.search);

dbTest('A → B saved and reopened: only B’s facts, B’s snapshot and map point, B’s provenance; A was never saved', async () => {
  const a = lookedUp(A, lookupA());
  const b = lookedUp(B, lookupB(), freshDraft(a.form));
  const saved = await persist(b.form, b.lookup);
  const [row] = rowAt(B);
  assert.equal(row.id, saved.id);
  assert.deepEqual([row.beds, row.baths, row.sqft, row.price, row.year_built, row.hoa_fee_monthly, row.property_tax_annual, row.heating, row.roof],
    ['4', '3', '2400', '410000', '', null, null, null, null], 'B’s values, Unknown where B is silent');
  assert.deepEqual([Number(row.latitude), Number(row.longitude), row.coordinate_status, row.coordinate_source], [42.61, -83.2, 'resolved', 'rentcast']);
  assert.ok(!JSON.stringify(row.listing_import).includes('100 Example'), 'no A in the stored snapshot');
  assert.equal(rowAt(A).length, 0);
  const home = await reopen(saved.id);
  assertOnlyB(home);
  for (const field of ['beds', 'baths', 'sqft', 'price']) assert.equal(fieldProvenance(home[field], home.listingImport, field), 'listing', field);
  for (const field of ['yearBuilt', 'hoaFeeMonthly', 'heating']) assert.equal(fieldProvenance(home[field], home.listingImport, field), 'unknown', field);
});

dbTest('A → edits → B with the buyer’s values kept: reopened B holds them as the buyer’s, B elsewhere, and the same Match', async () => {
  const A2 = '300 Third St, Testville, MI 48000';
  const B2 = '400 Fourth Ave, Testville, MI 48000';
  // A's record has a $95 HOA; the buyer knows it is actually $0.
  const la = { ...lookupA(), fields: { ...lookupA().fields, address: A2, hoaFeeMonthly: 95 }, searchedAddress: A2 };
  const lb = { ...lookupB(), fields: { ...lookupB().fields, address: B2 }, searchedAddress: B2 };
  const a = lookedUp(A2, la);
  const edited = { ...a.form, beds: '5', hoaFeeMonthly: 0, petsAllowed: false, notes: 'Bring a tape measure', checks: { 'features:Fireplace': 'no', 'exterior:Garage': true } };
  const carry = carryOverDraft(edited, { applied: a.applied });
  const b = lookedUp(B2, lb, carry.draft);
  const priorities = buyer();
  const before = computeMatch(b.form, priorities);
  const saved = await persist(b.form, b.lookup);
  const [row] = rowAt(B2);
  assert.deepEqual([row.beds, row.hoa_fee_monthly === null ? null : Number(row.hoa_fee_monthly), row.pets_allowed, row.notes, row.baths, row.year_built, row.price],
    ['5', 0, false, 'Bring a tape measure', '3', '', '410000'], 'kept: 5 beds, a $0 HOA, No pets; B: baths and price; Unknown: year built');
  const home = await reopen(saved.id);
  assert.equal(fieldProvenance(home.beds, home.listingImport, 'beds'), 'you');
  assert.equal(fieldProvenance(home.hoaFeeMonthly, home.listingImport, 'hoaFeeMonthly'), 'you', '$0 is a value, the buyer’s');
  assert.equal(fieldProvenance(home.baths, home.listingImport, 'baths'), 'listing');
  assert.deepEqual(home.checks, { 'features:Fireplace': 'no', 'exterior:Garage': true }, 'answers saved as given: No stays No');
  assert.deepEqual(computeMatch(home, priorities), before, 'Match after reopening is the Match before saving');
  assert.equal(rowAt(A2).length, 0);
});

dbTest('an address changed after the lookup and “Remove details”: the saved row has none of the looked-up property', async () => {
  const A3 = '500 Fifth Ct, Testville, MI 48000';
  const B3 = '600 Sixth Way, Testville, MI 48000';
  const la = { ...lookupA(), fields: { ...lookupA().fields, address: A3 }, searchedAddress: A3 };
  const a = lookedUp(A3, la);
  const edited = { ...a.form, address: B3, beds: '2' };
  assert.equal(lookupIsStale(edited, la), true, 'the save is held');
  // "Remove details from …": the untouched details and map point go; the lookup is forgotten (no snapshot).
  const form = clearLookupFields(edited, staleLookupFields(edited, la.fields, a.applied));
  const saved = await persist(form, null);
  const [row] = rowAt(B3);
  assert.equal(row.id, saved.id);
  assert.deepEqual([row.beds, row.price, row.year_built, row.hoa_fee_monthly, row.latitude, row.longitude, row.coordinate_status, listingContent(row.listing_import)],
    ['2', '', '', null, null, null, 'unresolved', null]);
});

dbTest('an address changed after the lookup and “Keep them”: the values are saved as the buyer’s, without that property’s snapshot or map point', async () => {
  const A4 = '700 Seventh Pl, Testville, MI 48000';
  const B4 = '701 Seventh Pl, Testville, MI 48000';
  const la = { ...lookupA(), fields: { ...lookupA().fields, address: A4 }, searchedAddress: A4 };
  const a = lookedUp(A4, la);
  const edited = { ...a.form, address: B4 };
  // "Keep them": only the map point is taken back, and the lookup is forgotten.
  const form = clearLookupFields(edited, staleLookupFields(edited, la.fields, a.applied).filter((key) => key === 'latitude' || key === 'longitude'));
  const saved = await persist(form, null);
  const home = await reopen(saved.id);
  assert.deepEqual([home.beds, home.yearBuilt, home.hoaFeeMonthly], ['3', '1978', 0], 'kept knowingly');
  assert.deepEqual([home.latitude, home.longitude, home.coordinateStatus], [null, null, 'unresolved'], 'never A’s point on B');
  assert.equal(listingContent(home.listingImport), null, 'no snapshot claiming B’s listing said so');
  assert.equal(fieldProvenance(home.beds, home.listingImport, 'beds'), null, 'no provenance is invented');
});
