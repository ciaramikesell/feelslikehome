// Package 5c on real Postgres: the ordered confirmation queue for two members
// sharing a search, and private dismissals. A dismissal lives only in this
// device's storage, so the database rows, the member's own JS Match and the
// co-buyer Compare projection (SQL) are byte-for-byte unchanged by it.
// Answers given from the queue go through the existing client functions.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';

register('./support/aliasHooks.mjs', import.meta.url);
const S = await import('./support/addHomeSession.mjs');
const D = await import('./support/rentcastDocumentedShapes.js');
const {
  acceptInvitation, createInvitation, getHomesForUser, resolveCoBuyerComparePerspectives, resolvePriorities, savePriorities,
  saveHomePersonalAndShared, saveHomePersonalState, saveHomeSharedFields,
  appendListingEvidence, EVIDENCE_BASIS_CHANGED, SHARED_FACT_CHANGED,
} = await import('../src/lib/supabase/collaboration.js');
const ev = await import('../src/lib/propertyEvidence.js');
const { extractListingEvidence } = await import('../src/lib/extractListing.js');
const { offeredFactsHere } = await import('../src/lib/offeredFactEvidence.js');
const O = await import('../src/lib/confirmationOrder.js');
const X = await import('../src/lib/evidenceDismissals.js');
const { savedListingAnswers, recordListingAnswers, recordPresenceAnswers } = await import('../src/lib/listingTextAnswers.js');
const { computeMatch } = await import('../src/lib/matching.js');
const { criterionAnswerPatch } = await import('../src/lib/matchCriteria.js');
const { normalizePriorities } = await import('../src/lib/constants.js');
const { addCriterion } = await import('../src/lib/searchProfile.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
let db;
const ids = {};
before(async () => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase();
  ids.owner = db.createUser({ email: 'owner.evidence5c@example.com' });
  ids.coBuyer = db.createUser({ email: 'cobuyer.evidence5c@example.com' });
  ids.search = db.admin(`select id from public.searches where user_id = '${ids.owner}'`)[0].id;
  const invitation = await createInvitation(db.clientFor(ids.owner), ids.search, ids.owner, 'cobuyer.evidence5c@example.com', 'co_buyer');
  assert.equal((await acceptInvitation(db.clientFor(ids.coBuyer), invitation.token)).success, true);
  // Owner: bedrooms are a Must Have. Co-buyer: No HOA and Fireplace are.
  await savePriorities(db.clientFor(ids.owner), { id: ids.search }, ids.owner, buyer({ beds: 'must', hoa: 'nice', fireplace: 'important' }));
  await savePriorities(db.clientFor(ids.coBuyer), { id: ids.search }, ids.coBuyer, buyer({ beds: 'nice', hoa: 'must', fireplace: 'must' }));
});
after(() => db?.drop());

function buyer({ beds, hoa, fireplace }) {
  let p = normalizePriorities({ searchType: 'purchase' });
  p.bedsMin = { value: 4, tier: beds };
  p = addCriterion(p, { categoryKey: 'location', label: 'No HOA', kind: 'check' }, hoa);
  p = addCriterion(p, { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, fireplace);
  return p;
}

const rowOf = (homeId) => db.admin(`select * from public.homes where id = '${homeId}'`)[0];
const stateRows = (homeId) => db.admin(`select user_id, checks, ratings, status from public.home_member_state where home_id = '${homeId}' order by user_id`);
const homeAs = async (user, homeId) => (await getHomesForUser(db.clientFor(user), user, ids.search)).find((item) => item.id === homeId);
const prioritiesOf = async (user) => normalizePriorities(await resolvePriorities(db.clientFor(user), { id: ids.search }, user));
async function bothScorers(subject, viewer, homeId) {
  const own = computeMatch(await homeAs(subject, homeId), await prioritiesOf(subject));
  const projected = (await resolveCoBuyerComparePerspectives(db.clientFor(viewer), { id: ids.search }, [homeId])).get(homeId).match;
  assert.deepEqual([projected.pct, projected.selectedCount, projected.evaluatedCount], [own.pct, own.selectedCount, own.evaluatedCount], 'JS and SQL agree');
  return { own, projected };
}
// The queue as HomeOverlay + PropertyEvidenceReview build it for `user`.
async function queueOf(user, homeId, dismissed = {}) {
  const home = await homeAs(user, homeId);
  const priorities = await prioritiesOf(user);
  const pasted = savedListingAnswers(home.listingImport, priorities, home.checks, { address: home.address });
  const record = [...recordListingAnswers(home.listingImport, priorities, home.checks, { address: home.address }), ...recordPresenceAnswers(home, priorities, home.checks)];
  const listingAnswers = [...pasted, ...record.filter((item) => !pasted.some((p) => p.key === item.key))];
  const built = O.confirmationItems(home, { listingAnswers });
  return { home, priorities, built, ordered: O.orderConfirmations({ home, priorities, ...built, dismissed }) };
}
function memoryStorage() {
  const map = new Map();
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
}

let streetNo = 500;
const freshAddress = () => `${streetNo += 1} Example Ln, Testville, MI 48000`;
const recordFor = (address) => S.lookupAnswer(D.documentedProperty({ formattedAddress: address }), D.documentedSaleListing({ formattedAddress: address }), address);
const listingText = (address) => [address, '$289,000', '4 bd 2 ba 1,650 sqft', 'No HOA. Gorgeous sun-filled kitchen.', 'Fireplace: Yes'].join('\n');
async function addHome(address) {
  const session = S.lookup(S.paste(S.newSession(address), listingText(address)), recordFor(address));
  const { home, actions } = S.saveArgs(session, { addedBy: ids.owner });
  return saveHomePersonalAndShared(db.clientFor(ids.owner), { ...home, attributionActions: actions }, ids.owner, ids.search);
}

dbTest('two members sharing a search: the same saved home, each in their own order', async () => {
  const saved = await addHome(freshAddress());
  const owner = await queueOf(ids.owner, saved.id);
  const coBuyer = await queueOf(ids.coBuyer, saved.id);
  assert.equal(owner.ordered.next[0].key, 'conflict:beds:3|4', 'bedrooms first for the owner');
  assert.equal(coBuyer.ordered.next[0].tier, 'must');
  assert.notEqual(coBuyer.ordered.next[0].key, 'conflict:beds:3|4', 'the co-buyer’s Must Haves first');
  assert.notDeepEqual(owner.ordered.ranked.map((item) => item.key), coBuyer.ordered.ranked.map((item) => item.key));
  // Every item is reachable for each (AC-O2) and Unknown stays neutral in both scorers.
  for (const { built, ordered } of [owner, coBuyer]) {
    assert.equal(ordered.next.length + ordered.review.length + ordered.found.length + ordered.dismissed.length, built.items.length);
  }
  const ownerScores = await bothScorers(ids.owner, ids.coBuyer, saved.id);
  assert.equal(ownerScores.own.allSelected.find((row) => row.key === 'beds').evaluated, false, 'disputed bedrooms are Unknown, not a mismatch');
  await bothScorers(ids.coBuyer, ids.owner, saved.id);
});

dbTest('a dismissal changes nothing stored and neither scorer; it is invisible to the co-buyer; undo restores the list', async () => {
  const saved = await addHome(freshAddress());
  const rowBefore = JSON.stringify(rowOf(saved.id));
  const stateBefore = JSON.stringify(stateRows(saved.id));
  const ownerBefore = await bothScorers(ids.owner, ids.coBuyer, saved.id);
  const coBefore = await bothScorers(ids.coBuyer, ids.owner, saved.id);
  const coQueueBefore = (await queueOf(ids.coBuyer, saved.id)).ordered;

  // The owner dismisses every item on this device (same device as the co-buyer, too).
  const storage = memoryStorage();
  const { home, built } = await queueOf(ids.owner, saved.id);
  for (const item of built.items) assert.equal(X.dismissItem({ userId: ids.owner, homeId: saved.id, address: home.address, itemKey: item.key, storage }).ok, true);
  const ownerDismissed = X.readDismissals({ userId: ids.owner, homeId: saved.id, address: home.address, storage }).entries;
  const ownerQueue = (await queueOf(ids.owner, saved.id, ownerDismissed)).ordered;
  assert.equal(ownerQueue.next.length + ownerQueue.review.length, 0);
  assert.equal(ownerQueue.dismissed.length, built.items.length);

  // Nothing reached the database: rows identical; both scorers identical for both members.
  assert.equal(JSON.stringify(rowOf(saved.id)), rowBefore);
  assert.equal(JSON.stringify(stateRows(saved.id)), stateBefore);
  assert.deepEqual((await bothScorers(ids.owner, ids.coBuyer, saved.id)).own, ownerBefore.own);
  assert.deepEqual((await bothScorers(ids.coBuyer, ids.owner, saved.id)).own, coBefore.own);
  assert.equal(JSON.stringify(rowOf(saved.id).listing_import).includes('evidence-dismissals'), false);

  // The co-buyer on the same device sees none of the owner's dismissals.
  const coDismissed = X.readDismissals({ userId: ids.coBuyer, homeId: saved.id, address: home.address, storage }).entries;
  assert.deepEqual(coDismissed, {});
  assert.deepEqual((await queueOf(ids.coBuyer, saved.id, coDismissed)).ordered.ranked.map((item) => item.key), coQueueBefore.ranked.map((item) => item.key));

  // Undo: back in the owner's list.
  for (const item of built.items) X.undoDismissal({ userId: ids.owner, homeId: saved.id, address: home.address, itemKey: item.key, storage });
  assert.deepEqual(X.readDismissals({ userId: ids.owner, homeId: saved.id, address: home.address, storage }).entries, {});
  assert.equal(storage.map.size, 0);
});

dbTest('answering from the queue: a personal answer is the member’s own; a shared choice settles it for both; Match follows in JS and SQL', async () => {
  const saved = await addHome(freshAddress());
  // Co-buyer answers Fireplace (their Must Have) from their queue: their checks only.
  const co = await queueOf(ids.coBuyer, saved.id);
  const fire = co.ordered.ranked.find((item) => item.type === 'personal' && item.criterionKey === 'features:Fireplace');
  assert.ok(fire, 'the co-buyer is asked about Fireplace');
  const patch = criterionAnswerPatch(co.home, fire.criterionKey, true, co.priorities.searchType);
  await saveHomePersonalState(db.clientFor(ids.coBuyer), { ...co.home, ...patch.personal }, ids.coBuyer, ids.search);
  const ownerAfter = await queueOf(ids.owner, saved.id);
  assert.equal((await homeAs(ids.owner, saved.id)).checks['features:Fireplace'], undefined, 'the owner’s answers are untouched');
  assert.ok(ownerAfter.ordered.ranked.some((item) => item.criterionKey === 'features:Fireplace'), 'the owner is still asked');
  assert.ok(!(await queueOf(ids.coBuyer, saved.id)).ordered.ranked.some((item) => item.criterionKey === 'features:Fireplace'), 'never asked again');
  const coScores = await bothScorers(ids.coBuyer, ids.owner, saved.id);
  assert.equal(coScores.own.allSelected.find((row) => row.key === 'features:Fireplace').met, true);

  // The owner keeps 4 bedrooms from the queue's disagreement: settled for both.
  const beds = ownerAfter.ordered.next.find((item) => item.type === 'conflict');
  await saveHomeSharedFields(db.clientFor(ids.owner), saved.id, { beds: '4' }, {
    userId: ids.owner, actions: { beds: 'chose_in_conflict' }, unchanged: { beds: beds.conflict.current ?? null },
    basis: { address: ownerAfter.home.address, claim: { type: 'conflict', field: 'beds', value: '4' } },
  });
  for (const user of [ids.owner, ids.coBuyer]) {
    assert.ok(!(await queueOf(user, saved.id)).ordered.ranked.some((item) => item.type === 'conflict'), 'settled for everyone');
  }
  await bothScorers(ids.owner, ids.coBuyer, saved.id);
  await bothScorers(ids.coBuyer, ids.owner, saved.id);
});

dbTest('saved-home identity: draft dismissals are written under the saved home only for the property saved', async () => {
  const address = freshAddress();
  const storage = memoryStorage();
  let draft = X.createDraftDismissals().add({ itemKey: O.conflictItemKey('beds', ['3', '4']), address });
  draft = draft.add({ itemKey: 'conflict:beds:3|5', address: OTHER_ADDRESS });
  const saved = await addHome(address);
  draft.persist({ userId: ids.owner, homeId: saved.id, address, storage });
  const entries = X.readDismissals({ userId: ids.owner, homeId: saved.id, address, storage }).entries;
  assert.deepEqual(Object.keys(entries), ['conflict:beds:3|4']);
  const { ordered } = await queueOf(ids.owner, saved.id, entries);
  assert.deepEqual(ordered.dismissed.map((item) => item.key), ['conflict:beds:3|4']);
  // The home's address later names another property: the dismissal no longer applies.
  await saveHomeSharedFields(db.clientFor(ids.owner), saved.id, { address: OTHER_ADDRESS }, { userId: ids.owner });
  assert.deepEqual(X.readDismissals({ userId: ids.owner, homeId: saved.id, address: OTHER_ADDRESS, storage }).entries, {});
});
const OTHER_ADDRESS = '999 Different Rd, Othertown, MI 48001';

/* ------- Review: offered facts, provenance and the guarded confirmation ------- */

const LAUNDRY = { field: 'laundryLocation', value: 'basement', label: 'Laundry', display: 'Basement', evidence: 'Laundry: Basement', sourceProvider: 'user_paste' };
const pastedCapture = (address, text, at, user) => ev.captureFromExtraction(extractListingEvidence(text, { capturedAt: at, searchType: 'purchase', source: 'pasted_text' }), { address, addedBy: user, addedAt: at });
// Property A saved with "Laundry: Basement" pasted and offered, not added (as Add Home's Save stores it).
async function addLaundryHome(address) {
  const session = S.paste(S.newSession(address), [address, '$289,000', '3 bd 2 ba', 'Laundry: Basement'].join('\n'));
  const { home, actions } = S.saveArgs(session, { addedBy: ids.owner });
  return saveHomePersonalAndShared(db.clientFor(ids.owner), { ...home, laundryLocation: null, listingImport: { ...home.listingImport, offeredFacts: [LAUNDRY] }, attributionActions: actions }, ids.owner, ids.search);
}
const confirmLaundry = (user, homeId, view) => saveHomeSharedFields(db.clientFor(user), homeId, { laundryLocation: 'basement' }, {
  userId: user, actions: { laundryLocation: 'confirmed_from_listing' }, unchanged: { laundryLocation: view.laundryLocation ?? null },
  basis: { address: view.address, claim: { type: 'fact', field: 'laundryLocation', value: 'basement' } },
});

dbTest('offered fact: confirmed through the guarded path, persisted with the confirming member’s action, settled for both', async () => {
  const saved = await addLaundryHome(freshAddress());
  const view = await homeAs(ids.coBuyer, saved.id);
  assert.deepEqual(offeredFactsHere(view).map((fact) => fact.field), ['laundryLocation']);
  await confirmLaundry(ids.coBuyer, saved.id, view);
  const row = rowOf(saved.id);
  assert.equal(row.laundry_location, 'basement');
  const record = row.listing_import.evidence.attribution.laundryLocation;
  assert.deepEqual([record.action, record.userId], ['confirmed_from_listing', ids.coBuyer]);
  for (const user of [ids.owner, ids.coBuyer]) {
    assert.ok(!(await queueOf(user, saved.id)).built.items.some((item) => item.type === 'fact'), 'not offered again');
  }
  await bothScorers(ids.owner, ids.coBuyer, saved.id);
});

dbTest('offered fact: a concurrent address change to another property refuses the stale confirmation; nothing written', async () => {
  const saved = await addLaundryHome(freshAddress());
  const stale = await homeAs(ids.owner, saved.id);
  // The co-buyer moves the home to another property first.
  const other = freshAddress().replace('Example Ln', 'Other Rd');
  await saveHomeSharedFields(db.clientFor(ids.coBuyer), saved.id, { address: other }, { userId: ids.coBuyer });
  await assert.rejects(confirmLaundry(ids.owner, saved.id, stale), (error) => error.code === EVIDENCE_BASIS_CHANGED && error.reason === 'property' && error.current.address === other);
  const row = rowOf(saved.id);
  assert.equal(row.laundry_location ?? null, null);
  assert.equal(row.listing_import.evidence.attribution.laundryLocation, undefined, 'no action recorded');
  // Even naming the new property, A's offer has no evidence there.
  await assert.rejects(confirmLaundry(ids.owner, saved.id, { ...stale, address: other }), (error) => error.code === EVIDENCE_BASIS_CHANGED && error.reason === 'evidence');
  assert.deepEqual(offeredFactsHere(await homeAs(ids.owner, saved.id)), []);
});

dbTest('offered fact: a concurrent change of the field refuses the stale confirmation; the newer value stands', async () => {
  const saved = await addLaundryHome(freshAddress());
  const stale = await homeAs(ids.owner, saved.id);
  await saveHomeSharedFields(db.clientFor(ids.coBuyer), saved.id, { laundryLocation: 'first_floor' }, { userId: ids.coBuyer });
  await assert.rejects(confirmLaundry(ids.owner, saved.id, stale), (error) => error.code === SHARED_FACT_CHANGED && error.current.laundryLocation === 'first_floor');
  const row = rowOf(saved.id);
  assert.equal(row.laundry_location, 'first_floor');
  assert.equal(row.listing_import.evidence.attribution.laundryLocation.userId, ids.coBuyer);
});

dbTest('reviewer reproduction on Postgres: A → B with a new pasted capture for B; A’s offer is not restored and cannot be saved', async () => {
  const addressA = freshAddress();
  const saved = await addLaundryHome(addressA);
  const addressB = freshAddress().replace('Example Ln', 'Second St');
  await saveHomeSharedFields(db.clientFor(ids.owner), saved.id, { address: addressB }, { userId: ids.owner });
  await appendListingEvidence(db.clientFor(ids.owner), saved.id, pastedCapture(addressB, `${addressB}\nFireplace: Yes`, '2026-12-22T09:00:00.000Z', ids.owner));
  for (const user of [ids.owner, ids.coBuyer]) {
    const { built } = await queueOf(user, saved.id);
    assert.ok(!built.items.some((item) => item.type === 'fact'), 'A’s offer restored on B');
    assert.ok(!built.info.some((item) => item.quote === 'Laundry: Basement'), 'A’s quote shown as B’s');
  }
  const onB = await homeAs(ids.owner, saved.id);
  await assert.rejects(confirmLaundry(ids.owner, saved.id, onB), (error) => error.code === EVIDENCE_BASIS_CHANGED && error.reason === 'evidence');
  assert.equal(rowOf(saved.id).laundry_location ?? null, null);
  // History is kept: A's capture and quote are still stored.
  assert.ok(JSON.stringify(rowOf(saved.id).listing_import.evidence).includes('Laundry: Basement'));
});
