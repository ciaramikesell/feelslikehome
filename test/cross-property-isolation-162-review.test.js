// Issue #162, review follow-up: two isolation gaps after an address change.
//
// 1. A listing link FLH set for property A (a link lookup, including one
//    abandoned for manual entry) is never saved on another address. A link
//    FLH could read no address from goes with the address the buyer gives it
//    (the intended fallback), and a link the buyer typed is theirs.
// 2. Pasted listing text for A (the basics it filled, the shared facts added
//    from it, the Match answers confirmed from it, its evidence) never
//    survives an address change unasked, and a snapshot is never rebuilt from
//    it once let go. Pasted and provider values that disagree, whichever
//    arrives first, are all A's.
// What the buyer typed or changed themselves, 0 and No included, stays theirs.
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
  appliedImportFields, boundElsewhere, carryOverDraft, draftProperty, findSwitchPlan, draftBuyerContent, freshDraft, clearListingMaterial, heldListingMaterial, linkIsStale,
  staleListingCheck, staleLookupFields,
} = await import('../src/lib/lookupSession.js');
const { mergeImportFields, resolveImport } = await import('../src/lib/importDomain.js');
const { parseListingTextFindings } = await import('../src/lib/matching.js');
const { applyHomeFactSuggestion, combineImportResults, importResultWithHomeFacts, importResultWithOfferedFacts, offeredHomeFacts, resuggestHomeFacts } = await import('../src/lib/listingTextHomeFacts.js');
const { applyListingAnswer, resuggestListingAnswers } = await import('../src/lib/listingTextAnswers.js');
const { importedCoordinatePatch, listingImportSnapshot } = await import('../src/lib/importSnapshot.js');
const { fieldProvenance } = await import('../src/lib/homeProvenance.js');
const { emptyHome, normalizePriorities } = await import('../src/lib/constants.js');
const { applySearchChoice } = await import('../src/lib/onboarding.js');
const { addCriterion } = await import('../src/lib/searchProfile.js');
const { getHomesForUser, saveHomePersonalAndShared } = await import('../src/lib/supabase/collaboration.js');

const modal = readFileSync(new URL('../src/components/HomeModal.jsx', import.meta.url), 'utf8');

/* ---------------------------------- fixtures ---------------------------------- */

const A = '100 Example Ln, Testville, MI 48000';
const B = '200 Other Rd, Testville, MI 48000';
const URL_A = 'https://www.zillow.com/homedetails/100-Example-Ln-Testville-MI-48000/123_zpid/';
const priorities = addCriterion(applySearchChoice(normalizePriorities({}), 'home_buy'), { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, 'must');
// A's listing text: 4 beds (A's record says 3), basement, laundry, HOA, a fireplace.
const TEXT_A = '4 beds, 2 baths, 1,650 sq ft. Walkout basement with a wet bar. Gas fireplace in the den. HOA $120/month. Laundry in the basement.';
const lookupA = () => ({
  ...normalizeRentCastFields(documentedProperty({ formattedAddress: A }), documentedSaleListing({ formattedAddress: A }), { requestedAddress: A }),
  searchedAddress: A,
});

// What lookupAddress does when its answer lands: fill only empty fields.
function lookupLands(state, lookup) {
  const form = mergeImportFields(state.form, lookup.fields);
  return { ...state, form, applied: { ...state.applied, ...appliedImportFields(state.form, form) }, provider: lookup, importResult: state.importResult?.source === 'raw-text' ? combineImportResults(lookup, state.importResult) : lookup };
}
// What runAutofill does, then "Add N facts" and confirming every suggested answer.
function pasteLands(state, text) {
  const findings = parseListingTextFindings(text, priorities.searchType).filter((finding) => finding.concept !== 'garageSpaces');
  const facts = resuggestHomeFacts(text, state.form, {});
  const result = resolveImport(findings, facts.home);
  const merged = mergeImportFields(facts.home, result.fieldPatch);
  const applied = { ...state.applied, ...appliedImportFields(facts.home, merged) };
  let form = merged;
  const usedFacts = {};
  for (const suggestion of facts.suggestions) {
    const next = applyHomeFactSuggestion(form, suggestion);
    if (next !== form) { form = next; usedFacts[suggestion.id] = suggestion; }
  }
  const rerun = resuggestListingAnswers(text, priorities, form.checks, {}, []);
  const confirmedAnswers = {};
  for (const suggestion of rerun.suggestions) {
    form = { ...form, checks: applyListingAnswer(form.checks, suggestion, priorities.searchType) };
    confirmedAnswers[suggestion.key] = suggestion.answer;
  }
  const textResult = { ...result, fields: result.fieldPatch, source: 'raw-text', factSuggestions: facts.suggestions };
  // runAutofill: the text is read for the draft's property (or the address it
  // brings), and a URL it wrote is a link for that same property.
  const readFor = state.pastedFor || String(form.address || '').trim();
  const link = applied.listingUrl && applied.listingUrl !== state.applied.listingUrl ? { url: applied.listingUrl, address: readFor } : state.link || null;
  return { ...state, form, applied, usedFacts, confirmedAnswers, importResult: combineImportResults(state.provider, textResult), pastedFor: readFor, link };
}
const start = (address = A) => ({ form: { ...emptyHome(), address }, applied: {}, usedFacts: {}, confirmedAnswers: {}, provider: null, importResult: null, pastedFor: '' });
// HomeModal's staleNow: each source keeps its own property (draftProperty).
const check = (state, link = state.link || null) => staleListingCheck(state.form, { materialFor: draftProperty(state.form.address, [state.provider?.searchedAddress, state.pastedFor]), link, applied: state.applied, usedFacts: state.usedFacts, confirmedAnswers: state.confirmedAnswers });
// detachListing, as pure data: Remove (clearValues) or Keep. Either way the
// material is let go (no snapshot source, no used facts, no confirmed answers).
function detach(state, link, { clearValues }) {
  const stale = check(state, link);
  let form = state.form;
  if (stale.material) form = clearListingMaterial(form, clearValues ? stale.held : { fields: stale.held.fields.filter((key) => key === 'latitude' || key === 'longitude'), answers: [] });
  if (stale.link) form = { ...form, listingUrl: '' };
  return stale.material ? { ...start(form.address), form } : { ...state, form };
}
// What submit() saves: the snapshot from the import result plus the facts used from text.
const snapshotSource = (state) => importResultWithOfferedFacts(importResultWithHomeFacts(state.importResult, state.usedFacts, state.form), offeredHomeFacts([], state.usedFacts, state.form));

/* ------------------------------ 1. listing links ------------------------------ */

test('a listing link FLH set is stale once the address names another property; respellings, unread links and typed links are not', () => {
  const link = { url: URL_A, address: A };
  assert.equal(linkIsStale({ address: A, listingUrl: URL_A }, link), false);
  assert.equal(linkIsStale({ address: '100 Example Lane, Testville, MI 48000-1234', listingUrl: URL_A }, link), false, 'the same property spelled another way');
  assert.equal(linkIsStale({ address: B, listingUrl: URL_A }, link), true);
  assert.equal(linkIsStale({ address: B, listingUrl: URL_A }, { url: URL_A, address: '' }), false, 'a link FLH read no address from goes with the address the buyer gives (fallback)');
  assert.equal(linkIsStale({ address: B, listingUrl: 'https://example.com/mine' }, link), false, 'a link the buyer typed is theirs');
  assert.equal(linkIsStale({ address: B, listingUrl: URL_A }, null), false, 'no record: typed by the buyer');
  assert.equal(linkIsStale({ address: '', listingUrl: URL_A }, link), false, 'no address yet');
  assert.equal(boundElsewhere(B, ''), false);
});

test('a link lookup abandoned for manual entry: another address saves without A’s link; only the link is affected', () => {
  // lookupAddress(A, { listingUrl }) set the address and link, then Enter manually; nothing landed.
  const state = { ...start(A), form: { ...emptyHome(), address: A, listingUrl: URL_A } };
  const link = { url: URL_A, address: A };
  const typed = { ...state, form: { ...state.form, address: B, beds: '2', notes: 'Seen from the street' } };
  const stale = check(typed, link);
  assert.deepEqual([stale.link, stale.material, stale.count], [true, false, 0], 'held for the link alone');
  const saved = detach(typed, link, { clearValues: false });
  assert.deepEqual([saved.form.address, saved.form.listingUrl, saved.form.beds, saved.form.notes], [B, '', '2', 'Seen from the street']);
  // Kept on A (the buyer only finished the address A's link gave): nothing is held.
  const same = { ...state, form: { ...state.form, address: '100 Example Lane, Testville, MI 48000' } };
  assert.equal(check(same, link).link, false);
});

/* --------------------------- 2. pasted listing material --------------------------- */

test('pasted text for A, then the address changed: its basics, added facts and confirmed answers are held; the buyer’s own values are not', () => {
  let state = pasteLands(start(A), TEXT_A);
  assert.equal(state.pastedFor, A);
  assert.ok(['beds', 'baths', 'sqft', 'basementStyle', 'laundryLocation', 'hoaFeeMonthly'].every((key) => state.form[key] !== emptyHome()[key]), 'the paste filled them');
  assert.equal(state.form.checks['features:Fireplace'], true, 'an answer confirmed from the text');
  // The buyer then changes one value and answers something of their own, then types B.
  state = { ...state, form: { ...state.form, address: B, sqft: '1700', petsAllowed: false, hoaFeeMonthly: state.form.hoaFeeMonthly, checks: { ...state.form.checks, 'exterior:Garage': 'no' } } };
  const stale = check(state);
  assert.equal(stale.material, true);
  assert.deepEqual(new Set(stale.held.fields), new Set(['beds', 'baths', 'basementStyle', 'laundryLocation', 'hoaFeeMonthly']), stale.held.fields.join());
  assert.deepEqual(stale.held.answers, ['features:Fireplace']);
  assert.equal(stale.count, 6);
  // Remove details from A.
  const removed = detach(state, null, { clearValues: true }).form;
  for (const key of ['beds', 'baths', 'basementStyle', 'laundryLocation', 'hoaFeeMonthly']) assert.deepEqual(removed[key], emptyHome()[key] ?? null, `${key}: Unknown`);
  assert.deepEqual(removed.checks, { 'exterior:Garage': 'no' }, 'the confirmed answer goes; the buyer’s own No stays');
  assert.deepEqual([removed.sqft, removed.petsAllowed, removed.address], ['1700', false, B], 'the buyer’s values, No included');
  // Keep them: the values stay as the buyer's, but nothing of A's listing is saved as such.
  const kept = detach(state, null, { clearValues: false });
  assert.deepEqual([kept.form.beds, kept.form.hoaFeeMonthly, kept.form.checks['features:Fireplace']], ['4', 120, true]);
  assert.equal(snapshotSource(kept), null, 'no snapshot, evidence or offered facts from A');
});

test('a detached snapshot is never rebuilt from facts used from A’s text (the gap)', () => {
  const state = { ...pasteLands(start(A), TEXT_A) };
  const moved = { ...state, form: { ...state.form, address: B } };
  // Before the fix, letting the lookup go cleared importResult only: the facts
  // used from A's text then rebuilt a raw-text snapshot on save.
  const rebuilt = importResultWithHomeFacts(null, moved.usedFacts, moved.form);
  assert.ok(rebuilt?.pastedFacts?.length, 'the old path rebuilds a snapshot from usedFacts');
  for (const clearValues of [true, false]) {
    const after = detach(moved, null, { clearValues });
    assert.equal(snapshotSource(after), null, `${clearValues ? 'Remove' : 'Keep'}: nothing to rebuild from`);
    assert.deepEqual([after.usedFacts, after.confirmedAnswers, after.applied, after.pastedFor], [{}, {}, {}, '']);
  }
});

test('pasted and provider values that disagree, whichever arrives first, are all A’s after the address changes', () => {
  // Paste first (4 beds), then A's lookup (3 beds) lands: the paste's 4 stays.
  const pasteFirst = lookupLands(pasteLands(start(A), TEXT_A), lookupA());
  assert.equal(pasteFirst.form.beds, '4');
  assert.equal(pasteFirst.importResult.fields.beds, '3', 'the snapshot keeps the provider’s value beside it');
  // Lookup first (3 beds), then the paste (4 beds) fills only what is empty.
  const lookupFirst = pasteLands(lookupLands(start(A), lookupA()), TEXT_A);
  assert.equal(lookupFirst.form.beds, '3');
  for (const [label, state] of [['paste first', pasteFirst], ['lookup first', lookupFirst]]) {
    const moved = { ...state, form: { ...state.form, address: B } };
    const stale = check(moved);
    assert.equal(stale.material, true, label);
    for (const key of ['beds', 'baths', 'yearBuilt', 'price', 'basementStyle', 'laundryLocation', 'latitude']) assert.ok(stale.held.fields.includes(key), `${label}: ${key} held`);
    const removed = detach(moved, null, { clearValues: true }).form;
    for (const key of ['beds', 'baths', 'yearBuilt', 'price', 'basementStyle', 'laundryLocation', 'hoaFeeMonthly', 'latitude', 'longitude']) assert.deepEqual(removed[key], emptyHome()[key] ?? null, `${label}: ${key} Unknown`);
    assert.equal(removed.checks['features:Fireplace'], undefined, `${label}: confirmed answer gone`);
  }
  // The lookup-only check (before the fix) missed the paste's beds where the provider disagreed.
  const moved = { ...pasteFirst, form: { ...pasteFirst.form, address: B } };
  assert.ok(!staleLookupFields(moved.form, moved.provider.fields, moved.applied).includes('beds'));
});

test('the address changed after the paste and before A’s lookup answers: the answer is dropped, the paste is still A’s', () => {
  const pasted = pasteLands(start(A), TEXT_A);
  const moved = { ...pasted, form: { ...pasted.form, address: B } };
  // lookupAddress drops the answer (stillCurrent: the draft no longer names A); the paste stays bound to A.
  const stale = check(moved);
  assert.equal(stale.material, true);
  assert.ok(stale.count > 0);
  assert.equal(detach(moved, null, { clearValues: true }).form.beds, '');
});

test('nothing changes for the same property, unbound pasted text, or the intended carry-over', () => {
  const pasted = pasteLands(start(A), TEXT_A);
  assert.equal(check({ ...pasted, form: { ...pasted.form, address: '100 Example Lane, Testville, MI 48000' } }).material, false, 'the same property');
  // Text pasted before there was an address goes with the address the buyer gives.
  const unbound = pasteLands(start(''), TEXT_A);
  assert.equal(unbound.pastedFor, '');
  assert.equal(check({ ...unbound, form: { ...unbound.form, address: B } }).material, false);
  // Bring them along (a switch) keeps only the buyer's own values: never the link or the paste's.
  const edited = { ...pasted.form, listingUrl: URL_A, sqft: '1700', notes: 'Corner lot' };
  const { draft } = carryOverDraft(edited, { applied: pasted.applied, usedFacts: pasted.usedFacts, confirmedAnswers: pasted.confirmedAnswers });
  assert.deepEqual([draft.sqft, draft.notes, draft.listingUrl, draft.beds, draft.basementStyle, draft.checks?.['features:Fireplace']], ['1700', 'Corner lot', '', '', null, undefined]);
  assert.deepEqual(heldListingMaterial({}, {}), { fields: [], answers: [], link: '' });
});

/* ---------------------------- HomeModal wiring ---------------------------- */

test('HomeModal: links are recorded with the property they name, and a typed link is the buyer’s', () => {
  assert.match(modal, /const set = \(k, v\) => \{ if \(k === 'listingUrl'\) setLinkFor\(null\); setForm\(\(f\) => \(\{ \.\.\.f, \[k\]: v \}\)\); \};/);
  assert.match(modal, /if \(opts\.listingUrl !== undefined\) setLinkFor\(opts\.listingUrl \? \{ url: opts\.listingUrl, address \} : null\);/);
  assert.match(modal, /setLinkFor\(\{ url: raw, address: '' \}\);\s*setForm\(\(current\) => \(\{\s*\.\.\.current,\s*listingUrl: raw,/);
  assert.match(modal, /bindPasted\(''\); setLinkFor\(null\);\s*importApplied\.current = \{\};/, 'a switch forgets both');
  assert.match(modal, /const existing = linkIsStale\(form, linkFor\) \? null : findHomeByListingUrl\(existingHomes, form\.listingUrl\);/);
  // The fallback (a link with no address): the buyer's address becomes the link's.
  assert.match(modal, /lookupAddress\(address, \{ listingUrl: form\.listingUrl \}\);/);
});

test('HomeModal: save and paste are held for another property’s material or link; letting go clears every source', () => {
  assert.match(modal, /const materialFor = draftProperty\(form\.address, \[providerResult\?\.searchedAddress, pastedFor\]\);/);
  assert.match(modal, /const staleNow = \(\) => staleListingCheck\(form, \{ materialFor, link: linkFor, applied: importApplied\.current, usedFacts, confirmedAnswers \}\);/);
  const submit = modal.match(/const submit = async \(options\) => \{[\s\S]*?savingRef\.current = true;/)[0];
  assert.match(submit, /if \(!savingRef\.current && form\.address\.trim\(\)\) \{\s*const stale = staleNow\(\);\s*if \(stale\.material \|\| stale\.link\) \{\s*if \(stale\.count > 0 \|\| stale\.link\) setStaleHold\(\{ quickSave \}\);\s*else \{ detachListing\(\); setQueuedSave\(\{ quickSave \}\); \}\s*return;\s*\}\s*\}\s*if \(!form\.address\.trim\(\) \|\| savingRef\.current\) return;\s*savingRef\.current = true;/);
  const detachFn = modal.match(/const detachListing = [\s\S]*?\n {2}\};/)[0];
  for (const needle of ['importApplied.current = {};', "setProviderResult(null); setImportResult(null); setLastLookupAddress(''); bindPasted('');",
    'setConfirmedAnswers({});', 'setFactSuggestions([]); setFactDecisions({}); setUsedFacts({}); setAcceptedSuggestionIds([]);', 'setAnswerSuggestions([]);',
    "setForm((f) => (f.listingUrl === url ? { ...f, listingUrl: '' } : f));", 'setLinkFor(null);', 'setStaleHold(false);']) assert.ok(detachFn.includes(needle), needle);
  // Keep never keeps the link; Remove clears answers too.
  assert.match(detachFn, /clearListingMaterial\(f, clearValues \? held : \{ fields: held\.fields\.filter\(\(key\) => COORDINATE_FIELDS\.includes\(key\)\), answers: \[\] \}\)/);
  const autofill = modal.match(/const runAutofill = \(\) => \{[\s\S]*?\/\/ Garage spaces/)[0];
  assert.match(autofill, /const stale = staleNow\(\);\s*if \(stale\.material\) \{\s*if \(stale\.count > 0\) setStaleHold\(\{ paste: true \}\);\s*else \{ detachListing\(\{ keepText: true \}\); setQueuedSave\(\{ paste: true \}\); \}\s*return;\s*\}/);
  assert.match(modal, /const readFor = \(textFor && fullerListedAddress\(draftFor, textFor\)\) \|\| pastedForRef\.current \|\| String\(merged\.address \|\| ''\)\.trim\(\);/);
  assert.match(modal, /bindPasted\(readFor\);/);
  assert.match(modal, /if \(queuedSave\.paste\) runAutofill\(\); else submit\(queuedSave\);/);
  const notice = modal.match(/function StaleLookupNotice[\s\S]*?\n\}/)[0];
  assert.match(notice, /The listing link is for \$\{short\(link\)\}, so it won’t be saved with this \$\{home\}\./);
  assert.match(notice, />Save without the link<\/button>/);
  assert.match(notice, /This isn’t the address of the listing you pasted/);
  assert.match(notice, /Match answers?/);
});

/* --------------------------------- real Postgres --------------------------------- */

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
let db;
const ids = {};
before(() => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase();
  ids.owner = db.createUser({ email: 'owner.isolation162review@example.com' });
  ids.search = db.admin(`select id from public.searches where user_id = '${ids.owner}'`)[0].id;
});
after(() => db?.drop());
const rowAt = (address) => db.admin(`select * from public.homes where search_id = '${ids.search}' and address = '${address.replace(/'/g, "''")}'`);
const reopen = async (id) => (await getHomesForUser(db.clientFor(ids.owner), ids.owner, ids.search)).find((home) => home.id === id);
async function persist(state) {
  const source = snapshotSource(state);
  const coordinates = state.importResult ? await importedCoordinatePatch(state.form, state.importResult) : {};
  return saveHomePersonalAndShared(db.clientFor(ids.owner), { ...state.form, ...coordinates, ...(source ? { listingImport: listingImportSnapshot(source, 'x') } : {}) }, ids.owner, ids.search);
}

dbTest('abandoned link lookup, another address typed: saved without A’s link, the buyer’s values kept', async () => {
  const b = '210 Other Rd, Testville, MI 48000';
  const state = { ...start(A), form: { ...emptyHome(), address: b, listingUrl: URL_A, beds: '2' } };
  const saved = await persist(detach(state, { url: URL_A, address: A }, { clearValues: false }));
  const [row] = rowAt(b);
  assert.equal(row.id, saved.id);
  assert.ok(!row.listing_url, `no link: ${row.listing_url}`);
  // (Package 5a: attribution of the buyer's own entries may share the column; listingContent is everything listing-derived.)
  assert.deepEqual([row.beds, listingContent(row.listing_import)], ['2', null]);
});

dbTest('paste and lookup for A, address changed: Remove saves none of A; Keep saves the values as the buyer’s, no snapshot, evidence or point', async () => {
  for (const [address, clearValues] of [['220 Other Rd, Testville, MI 48000', true], ['230 Other Rd, Testville, MI 48000', false]]) {
    const state = lookupLands(pasteLands(start(A), TEXT_A), lookupA());
    const moved = { ...state, form: { ...state.form, address, listingUrl: URL_A, notes: 'Our notes', petsAllowed: false } };
    const saved = await persist(detach(moved, { url: URL_A, address: A }, { clearValues }));
    const [row] = rowAt(address);
    assert.equal(row.id, saved.id);
    assert.deepEqual([listingContent(row.listing_import), row.latitude, row.longitude, row.coordinate_status, !!row.listing_url], [null, null, null, 'unresolved', false]);
    assert.deepEqual([row.notes, row.pets_allowed], ['Our notes', false], 'the buyer’s own values');
    const home = await reopen(saved.id);
    if (clearValues) {
      assert.deepEqual([home.beds, home.yearBuilt, home.basementStyle, home.hoaFeeMonthly, home.checks?.['features:Fireplace']], ['', '', null, null, undefined]);
    } else {
      assert.deepEqual([home.beds, home.basementStyle, home.hoaFeeMonthly], ['4', 'walkout', 120]);
      assert.equal(fieldProvenance(home.beds, home.listingImport, 'beds'), null, 'no listing provenance invented for B');
    }
  }
  assert.equal(rowAt(A).length, 0);
});

dbTest('the same property keeps everything: paste and lookup saved on A with their snapshot', async () => {
  const state = lookupLands(pasteLands(start(A), TEXT_A), lookupA());
  assert.equal(check(state, { url: URL_A, address: A }).material, false);
  const saved = await persist({ ...state, form: { ...state.form, listingUrl: URL_A } });
  const home = await reopen(saved.id);
  assert.equal(home.listingUrl, URL_A);
  assert.ok(home.listingImport?.pastedFacts?.length, 'the pasted facts sit on A’s snapshot');
  assert.equal(fieldProvenance(home.yearBuilt, home.listingImport, 'yearBuilt'), 'listing');
});

/* ------------------ review 2: identity before any material is combined ------------------ */

const TEXT_A_LINKED = `${A}\n${URL_A}\n${TEXT_A}`;

test('journey 1: a listing URL in pasted text is A’s link; after the address changes, Remove and Keep both drop it', () => {
  const pasted = pasteLands(start(A), TEXT_A_LINKED);
  assert.equal(pasted.form.listingUrl, URL_A, 'the paste wrote the link');
  assert.deepEqual(pasted.link, { url: URL_A, address: A }, 'runAutofill records it for the property the text was read for');
  const moved = { ...pasted, form: { ...pasted.form, address: B } };
  const stale = check(moved);
  assert.deepEqual([stale.material, stale.link, stale.linkUrl], [true, true, URL_A]);
  assert.equal(stale.held.link, URL_A, 'held as material even without the record');
  assert.equal(staleListingCheck(moved.form, { materialFor: A, applied: moved.applied, usedFacts: moved.usedFacts, confirmedAnswers: moved.confirmedAnswers }).link, true, 'no record: still the material’s link');
  for (const clearValues of [true, false]) assert.equal(detach(moved, null, { clearValues }).form.listingUrl, '', clearValues ? 'Remove' : 'Keep');
  // Before review 2: heldListingMaterial excluded listingUrl and no link was recorded, so Remove kept A's URL.
  const before = clearListingMaterial(moved.form, { fields: check(moved).held.fields, answers: check(moved).held.answers });
  assert.equal(before.listingUrl, URL_A, 'clearing the fields alone keeps the URL (the gap)');
});

test('journey 1, kept as before: the same property keeps the pasted link; text pasted before any address goes with the buyer’s', () => {
  const pasted = pasteLands(start(A), TEXT_A_LINKED);
  assert.equal(check({ ...pasted, form: { ...pasted.form, address: '100 Example Lane, Testville, MI 48000' } }).link, false);
  // A link the buyer typed over the pasted one is theirs.
  assert.equal(check({ ...pasted, form: { ...pasted.form, address: B, listingUrl: 'https://example.com/mine' } }, null).link, false);
  // Unreadable-link fallback: the link FLH could read no address from goes with the address the buyer gives.
  assert.equal(linkIsStale({ address: B, listingUrl: 'https://example-realty.com/listing/1' }, { url: 'https://example-realty.com/listing/1', address: '' }), false);
});

test('journey 2: paste A, type B, Find B is a switch from A; B’s lookup never lands on A’s material', () => {
  const pasted = pasteLands(start(A), TEXT_A);
  const typedB = { ...pasted, form: { ...pasted.form, address: B, sqft: '1700' } };
  const content = draftBuyerContent({ form: typedB.form, applied: typedB.applied, usedFacts: typedB.usedFacts, pasteText: TEXT_A });
  // Before review 2: the plan compared B with B and merged B's lookup onto A's facts.
  assert.equal(findSwitchPlan(typedB.form.address, B, content), 'keep', 'the gap');
  // Now the draft's property is what its material describes.
  const current = draftProperty(typedB.form.address, [typedB.provider?.searchedAddress, typedB.pastedFor]);
  assert.equal(current, A);
  assert.equal(findSwitchPlan(current, B, content), 'confirm', 'asked: Bring them along / Start fresh / Keep');
  // Bring them along: the buyer's sqft only; then B's lookup on the fresh draft.
  const { draft } = carryOverDraft(typedB.form, { applied: typedB.applied, usedFacts: typedB.usedFacts, confirmedAnswers: typedB.confirmedAnswers });
  const lookupB = { fields: { address: B, beds: '3', baths: '1', yearBuilt: '1955' }, searchedAddress: B };
  const landed = lookupLands({ ...start(B), form: { ...draft, address: B } }, lookupB);
  assert.deepEqual([landed.form.beds, landed.form.baths, landed.form.sqft, landed.form.basementStyle, landed.form.hoaFeeMonthly, landed.form.checks?.['features:Fireplace']],
    ['3', '1', '1700', null, null, undefined], 'B’s facts, the buyer’s sqft, none of A’s text');
  assert.equal(snapshotSource(landed).pastedFacts, undefined, 'no pasted facts from A on B’s snapshot');
  // Start fresh: nothing at all.
  assert.deepEqual(freshDraft(typedB.form).sqft, emptyHome().sqft);
});

test('journey 2, identity: a lookup’s address never stands in for text pasted for another property', () => {
  assert.equal(draftProperty(B, [B, A]), A, 'B’s lookup does not make A’s paste B’s');
  assert.equal(draftProperty(B, [A, '']), A);
  assert.equal(draftProperty(A, [A, '100 Example Lane, Testville, MI 48000']), A, 'the same property');
  assert.equal(draftProperty('', [null, A]), A, 'an emptied address field still holds A’s material');
  assert.equal(draftProperty(B, [null, '']), B, 'nothing bound: the address field');
  // The stale check therefore holds A's paste even beside a lookup for B.
  const mixed = { ...pasteLands(start(A), TEXT_A), provider: { searchedAddress: B, fields: {} } };
  assert.equal(check({ ...mixed, form: { ...mixed.form, address: B } }).material, true);
});

test('HomeModal: identity is enforced before Find, a lookup answer and a paste combine anything', () => {
  const find = modal.match(/const handleFind = [\s\S]*?\n {2}\};/)[0];
  assert.match(find, /const current = draftProperty\(form\.address, \[providerResult\?\.searchedAddress, pastedFor, linkFor\?\.url === form\.listingUrl \? linkFor\?\.address : ''\]\);/);
  assert.match(find, /const plan = findSwitchPlan\(current, target, content\);/);
  assert.match(find, /setPendingSwitch\(\{ input: raw, from: current, to: target \|\| raw, content \}\);/);
  assert.match(find, /else startFresh\(current, \{ keep \}\);/);
  const lookup = modal.match(/const lookupAddress = async \(rawAddress, opts = \{\}\) => \{[\s\S]*?\n {2}\};/)[0];
  const at = (needle) => lookup.indexOf(needle);
  assert.ok(at('if (boundElsewhere(address, pastedForRef.current)) { dropAnswer(); return; }') > at('if (!stillCurrent()) { dropAnswer(); return; }'));
  assert.ok(at('if (boundElsewhere(address, pastedForRef.current)) { dropAnswer(); return; }') < at('keepAfterLookup(address, previousLookup, lookup);'));
  assert.match(modal, /const bindPasted = \(address\) => \{ pastedForRef\.current = address; setPastedFor\(address\); \};/);
  assert.match(modal, /if \(String\(pastedFields\.listingUrl \|\| ''\)\.trim\(\)\) setLinkFor\(\{ url: pastedFields\.listingUrl, address: readFor \}\);/);
  assert.match(modal, /const url = stale\.linkUrl;/);
});

dbTest('journey 1 saved: Remove after the address changed saves no pasted link of A', async () => {
  const address = '240 Other Rd, Testville, MI 48000';
  const pasted = pasteLands(start(A), TEXT_A_LINKED);
  const saved = await persist(detach({ ...pasted, form: { ...pasted.form, address } }, null, { clearValues: true }));
  const [row] = rowAt(address);
  assert.equal(row.id, saved.id);
  assert.deepEqual([!!row.listing_url, listingContent(row.listing_import), row.beds], [false, null, '']);
});

dbTest('journey 2 saved: Bring them along then B’s lookup: B’s row holds B’s facts and the buyer’s value, none of A’s text', async () => {
  const address = '250 Other Rd, Testville, MI 48000';
  const pasted = pasteLands(start(A), TEXT_A_LINKED);
  const typed = { ...pasted.form, address, sqft: '1700' };
  const { draft } = carryOverDraft(typed, { applied: pasted.applied, usedFacts: pasted.usedFacts, confirmedAnswers: pasted.confirmedAnswers });
  const landed = lookupLands({ ...start(address), form: { ...draft, address } }, { fields: { address, beds: '3', baths: '1' }, searchedAddress: address });
  const saved = await persist(landed);
  const home = await reopen(saved.id);
  assert.deepEqual([home.beds, home.baths, home.sqft, home.basementStyle, home.hoaFeeMonthly, home.listingUrl || ''], ['3', '1', '1700', null, null, '']);
  assert.ok(!JSON.stringify(home.listingImport).includes('wet bar'), 'no evidence from A’s text');
  assert.equal(fieldProvenance(home.sqft, home.listingImport, 'sqft'), 'you');
});
