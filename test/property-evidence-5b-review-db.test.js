// Package 5b independent review on real Postgres: the four corrections through
// the same client functions the pages call (saveHomePersonalAndShared for Add
// Home, saveHomeSharedFields for a choice or confirmation on Home Facts), with
// two members and stale views. Match is read by both scorers (JS and SQL).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';

register('./support/aliasHooks.mjs', import.meta.url);
const S = await import('./support/addHomeSession.mjs');
const D = await import('./support/rentcastDocumentedShapes.js');
const {
  acceptInvitation, createInvitation, getHomesForUser, resolveCoBuyerComparePerspectives, resolvePriorities, savePriorities,
  saveHomePersonalAndShared, saveHomeSharedFields, EVIDENCE_BASIS_CHANGED, SHARED_FACT_CHANGED,
} = await import('../src/lib/supabase/collaboration.js');
const C = await import('../src/lib/evidenceConflicts.js');
const { computeMatch } = await import('../src/lib/matching.js');
const { normalizePriorities } = await import('../src/lib/constants.js');
const { addCriterion } = await import('../src/lib/searchProfile.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
let db;
const ids = {};
before(async () => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase();
  ids.owner = db.createUser({ email: 'owner.review5b@example.com' });
  ids.coBuyer = db.createUser({ email: 'cobuyer.review5b@example.com' });
  ids.search = db.admin(`select id from public.searches where user_id = '${ids.owner}'`)[0].id;
  const invitation = await createInvitation(db.clientFor(ids.owner), ids.search, ids.owner, 'cobuyer.review5b@example.com', 'co_buyer');
  assert.equal((await acceptInvitation(db.clientFor(ids.coBuyer), invitation.token)).success, true);
  for (const user of [ids.owner, ids.coBuyer]) await savePriorities(db.clientFor(user), { id: ids.search }, user, buyer());
});
after(() => db?.drop());

function buyer() {
  const priorities = normalizePriorities({ searchType: 'purchase' });
  priorities.budget = { value: '500000', tier: 'important' };
  return addCriterion(priorities, { categoryKey: 'location', label: 'No HOA', kind: 'check' }, 'important');
}
const rowOf = (homeId) => db.admin(`select * from public.homes where id = '${homeId}'`)[0];
const homeAs = async (user, homeId) => (await getHomesForUser(db.clientFor(user), user, ids.search)).find((item) => item.id === homeId);
const prioritiesOf = async (user) => normalizePriorities(await resolvePriorities(db.clientFor(user), { id: ids.search }, user));
const jsonb = (value) => `$flh$${JSON.stringify(value)}$flh$::jsonb`;
async function noHoaBoth(subject, viewer, homeId) {
  const own = computeMatch(await homeAs(subject, homeId), await prioritiesOf(subject));
  const projected = (await resolveCoBuyerComparePerspectives(db.clientFor(viewer), { id: ids.search }, [homeId])).get(homeId).match;
  assert.deepEqual([projected.pct, projected.selectedCount, projected.evaluatedCount], [own.pct, own.selectedCount, own.evaluatedCount], 'JS and SQL agree');
  return own.allSelected.find((item) => item.key === 'location:No HOA')?.met ?? null;
}

let streetNo = 300;
const freshAddress = () => `${streetNo += 1} Example Ln, Testville, MI 48000`;
const recordFor = (address, property = {}) => S.lookupAnswer(
  D.documentedProperty({ formattedAddress: address, ...property }), D.documentedSaleListing({ formattedAddress: address, ...(property.hoa ? { hoa: property.hoa } : {}) }), address,
);
const text = (address, beds = 4, lines = []) => [address, '$289,000', `${beds} bd 2 ba 1,650 sqft`, ...lines].join('\n');
async function addHome(session, user = ids.owner) {
  const { home, actions } = S.saveArgs(session, { addedBy: user });
  return saveHomePersonalAndShared(db.clientFor(user), { ...home, attributionActions: actions }, user, ids.search);
}
const choose = (user, homeId, patch, { actions, unchanged, address, claim }) => saveHomeSharedFields(db.clientFor(user), homeId, patch, { userId: user, actions, unchanged, basis: { address, claim } });

/* ----------------------- 1. Property identity at choice time ----------------------- */

dbTest('review #1: a stale view refuses to confirm or choose after a co-buyer moved the home to another property', async () => {
  const address = freshAddress();
  const saved = await addHome(S.lookup(S.paste(S.newSession(address), text(address, 4, ['No HOA.'])), recordFor(address)));
  const ownerView = await homeAs(ids.owner, saved.id);
  const offer = C.sharedFactOffers(ownerView).offers.find((item) => item.field === 'hasHoa');
  const [beds] = C.savedConflicts(ownerView).conflicts;
  assert.ok(offer && beds, 'both shown on the owner’s view');
  // The co-buyer changes the address to a different property.
  const other = freshAddress();
  await saveHomeSharedFields(db.clientFor(ids.coBuyer), saved.id, { address: other }, { userId: ids.coBuyer });
  const before = rowOf(saved.id);
  // The owner answers from the view they opened before: the facts they saw are
  // unchanged (has_hoa and beds still blank), but the property is not.
  await assert.rejects(
    choose(ids.owner, saved.id, offer.patch, { actions: { hasHoa: 'confirmed_from_listing' }, unchanged: { hasHoa: ownerView.hasHoa ?? null }, address: ownerView.address, claim: { type: 'offer', id: offer.id } }),
    (error) => error.code === EVIDENCE_BASIS_CHANGED && error.reason === 'property' && error.current.address === other,
  );
  await assert.rejects(
    choose(ids.owner, saved.id, { beds: '4' }, { actions: { beds: 'chose_in_conflict' }, unchanged: { beds: ownerView.beds ?? null }, address: ownerView.address, claim: { type: 'conflict', field: 'beds', value: '4' } }),
    (error) => error.code === EVIDENCE_BASIS_CHANGED && error.reason === 'property',
  );
  const row = rowOf(saved.id);
  assert.deepEqual([row.has_hoa, row.beds ?? '', row.updated_at], [null, '', before.updated_at], 'nothing written');
  assert.equal(row.listing_import.evidence.attribution?.hasHoa, undefined);
  assert.equal(await noHoaBoth(ids.owner, ids.coBuyer, saved.id), null, 'still Unknown in Match');
  // Even naming the new address, the old property's evidence supports nothing there.
  await assert.rejects(
    choose(ids.owner, saved.id, offer.patch, { actions: { hasHoa: 'confirmed_from_listing' }, unchanged: { hasHoa: null }, address: other, claim: { type: 'offer', id: offer.id } }),
    (error) => error.code === EVIDENCE_BASIS_CHANGED && error.reason === 'evidence',
  );
  assert.equal(rowOf(saved.id).has_hoa, null);
});

dbTest('review #1: the same property written differently still accepts the choice; changed evidence is refused', async () => {
  const address = freshAddress();
  const saved = await addHome(S.lookup(S.paste(S.newSession(address), text(address, 4, ['No HOA.'])), recordFor(address)));
  const view = await homeAs(ids.coBuyer, saved.id);
  // The owner rewrites the address of the same property ("Ln" → "Lane").
  const same = address.replace(/\bLn\b/, 'Lane');
  await saveHomeSharedFields(db.clientFor(ids.owner), saved.id, { address: same }, { userId: ids.owner });
  await choose(ids.coBuyer, saved.id, { beds: '3' }, { actions: { beds: 'chose_in_conflict' }, unchanged: { beds: null }, address: view.address, claim: { type: 'conflict', field: 'beds', value: '3' } });
  assert.equal(rowOf(saved.id).beds, '3');
  assert.equal(rowOf(saved.id).listing_import.evidence.attribution.beds.action, 'chose_in_conflict');

  // The stored evidence no longer states No HOA (a newer import replaced it):
  // the stale offer is refused and nothing is written.
  const stored = rowOf(saved.id).listing_import;
  const withoutHoa = { ...stored, evidence: { ...stored.evidence, items: stored.evidence.items.filter((item) => item.concept !== 'hasHoa') } };
  db.exec(`update public.homes set listing_import = ${jsonb(withoutHoa)} where id = '${saved.id}'`);
  await assert.rejects(
    choose(ids.coBuyer, saved.id, { hasHoa: false }, { actions: { hasHoa: 'confirmed_from_listing' }, unchanged: { hasHoa: null }, address: view.address, claim: { type: 'offer', id: 'hasHoa:false' } }),
    (error) => error.code === EVIDENCE_BASIS_CHANGED && error.reason === 'evidence',
  );
  assert.equal(rowOf(saved.id).has_hoa, null);
  // A value no source states is refused too.
  await assert.rejects(
    choose(ids.coBuyer, saved.id, { beds: '7' }, { actions: { beds: 'chose_in_conflict' }, unchanged: { beds: '3' }, address: same, claim: { type: 'conflict', field: 'beds', value: '7' } }),
    (error) => error.code === EVIDENCE_BASIS_CHANGED && error.reason === 'evidence',
  );
  assert.equal(rowOf(saved.id).beds, '3');
});

dbTest('review #1: an address change racing a confirmation never leaves the old property’s evidence confirmed on the new one', async () => {
  for (let round = 0; round < 4; round += 1) {
    const address = freshAddress();
    const saved = await addHome(S.lookup(S.paste(S.newSession(address), text(address, 3, ['No HOA.'])), recordFor(address)));
    const view = await homeAs(ids.owner, saved.id);
    const other = freshAddress();
    const results = await Promise.allSettled([
      saveHomeSharedFields(db.clientFor(ids.coBuyer), saved.id, { address: other }, { userId: ids.coBuyer }),
      choose(ids.owner, saved.id, { hasHoa: false }, { actions: { hasHoa: 'confirmed_from_listing' }, unchanged: { hasHoa: null }, address: view.address, claim: { type: 'offer', id: 'hasHoa:false' } }),
    ]);
    assert.equal(results[0].status, 'fulfilled');
    const row = rowOf(saved.id);
    assert.equal(row.address, other);
    if (results[1].status === 'rejected') {
      assert.equal(results[1].reason.code, EVIDENCE_BASIS_CHANGED);
      assert.equal(row.has_hoa, null);
    } else {
      // It landed first, on the property it was made for (the guard reads the
      // row it writes, by updated_at); the address changed after.
      assert.equal(row.has_hoa, false);
      assert.equal(row.listing_import.evidence.attribution.hasHoa.action, 'confirmed_from_listing');
    }
  }
});

/* -------------- 2. Repeated, empty and failed lookups (saved through Add Home) -------------- */

dbTest('review #2: paste, lookup, a failed and an empty repeat lookup, then Save: the text evidence and the open conflict are saved', async () => {
  const address = freshAddress();
  const session = S.lookup(S.paste(S.newSession(address), text(address)), recordFor(address));
  S.lookup(session, { failed: true });
  S.lookup(session, { found: false });
  S.lookup(session, recordFor(address));
  assert.equal(session.form.beds, '');
  const saved = await addHome(session);
  const row = rowOf(saved.id);
  assert.equal(row.beds ?? '', '', 'Unknown: neither source silently chosen');
  assert.ok(row.listing_import.evidence.captures.some((capture) => capture.source === 'pasted_text'), 'the pasted text’s evidence is saved');
  const view = await homeAs(ids.coBuyer, saved.id);
  assert.deepEqual(C.savedConflicts(view).conflicts.map((conflict) => [conflict.field, conflict.state, conflict.options.map((option) => option.value).sort()]), [['beds', 'unknown', ['3', '4']]]);
});

/* -------------------- 3. Choosing the value already saved -------------------- */

dbTest('review #3: choosing the value already saved is recorded as that member’s choice and settles the conflict', async () => {
  const address = freshAddress();
  const saved = await addHome(S.lookup(S.paste(S.newSession(address), text(address)), recordFor(address)));
  // The co-buyer types 3 by hand (an entry, not a choice): the conflict stays open beside it.
  await saveHomeSharedFields(db.clientFor(ids.coBuyer), saved.id, { beds: '3' }, { userId: ids.coBuyer });
  let view = await homeAs(ids.owner, saved.id);
  assert.equal(C.savedConflicts(view).conflicts[0].state, 'kept');
  assert.equal(rowOf(saved.id).listing_import.evidence.attribution.beds.action, 'entered');
  // The owner keeps the record's 3: the same value.
  await choose(ids.owner, saved.id, { beds: '3' }, { actions: { beds: 'chose_in_conflict' }, unchanged: { beds: view.beds }, address: view.address, claim: { type: 'conflict', field: 'beds', value: '3' } });
  const record = rowOf(saved.id).listing_import.evidence.attribution.beds;
  assert.deepEqual([record.action, record.userId, record.value], ['chose_in_conflict', ids.owner, '3']);
  assert.equal(rowOf(saved.id).beds, '3');
  view = await homeAs(ids.coBuyer, saved.id);
  assert.equal(C.savedConflicts(view).conflicts[0].state, 'chosen');
  // A plain save of the same value records nothing new (no action named).
  await saveHomeSharedFields(db.clientFor(ids.coBuyer), saved.id, { beds: '3' }, { userId: ids.coBuyer });
  assert.equal(rowOf(saved.id).listing_import.evidence.attribution.beds.userId, ids.owner);
});

dbTest('review #3: a stale same-value choice is still refused when a co-buyer changed the fact', async () => {
  const address = freshAddress();
  const saved = await addHome(S.lookup(S.paste(S.newSession(address), text(address)), recordFor(address)));
  const view = await homeAs(ids.owner, saved.id);
  await saveHomeSharedFields(db.clientFor(ids.coBuyer), saved.id, { beds: '4' }, { userId: ids.coBuyer, actions: { beds: 'chose_in_conflict' }, unchanged: { beds: null }, basis: { address, claim: { type: 'conflict', field: 'beds', value: '4' } } });
  await assert.rejects(
    choose(ids.owner, saved.id, { beds: '4' }, { actions: { beds: 'chose_in_conflict' }, unchanged: { beds: view.beds ?? null }, address, claim: { type: 'conflict', field: 'beds', value: '4' } }),
    (error) => error.code === SHARED_FACT_CHANGED,
  );
  assert.equal(rowOf(saved.id).listing_import.evidence.attribution.beds.userId, ids.coBuyer);
});

/* ------------------- 4. HOA disagreement: neutral until resolved ------------------- */

dbTest('review #4: fee-only imports and a typed fee behave as before; the disagreement alone is neutral', async () => {
  // Fee only (no "No HOA" anywhere): filled, and a fee above $0 says No in both scorers.
  const feeOnly = freshAddress();
  const plain = await addHome(S.lookup(S.paste(S.newSession(feeOnly), text(feeOnly, 3)), recordFor(feeOnly, { hoa: { fee: 140 } })));
  assert.equal(Number(rowOf(plain.id).hoa_fee_monthly), 140);
  assert.equal(await noHoaBoth(ids.owner, ids.coBuyer, plain.id), false);
  assert.equal(await noHoaBoth(ids.coBuyer, ids.owner, plain.id), false);
  // A fee the buyer typed stays, whatever the text says.
  const typedAddress = freshAddress();
  const typed = S.newSession(typedAddress);
  typed.form.hoaFeeMonthly = '95';
  const kept = await addHome(S.lookup(S.paste(typed, text(typedAddress, 3, ['No HOA.'])), recordFor(typedAddress, { hoa: { fee: 140 } })));
  assert.equal(Number(rowOf(kept.id).hoa_fee_monthly), 95);
  // Lookup first, then the No HOA text: the import-filled fee goes back to Unknown; Match neutral for both.
  const lateAddress = freshAddress();
  const late = await addHome(S.paste(S.lookup(S.newSession(lateAddress), recordFor(lateAddress, { hoa: { fee: 140 } })), text(lateAddress, 3, ['No HOA.'])));
  assert.equal(rowOf(late.id).hoa_fee_monthly, null);
  assert.equal(await noHoaBoth(ids.owner, ids.coBuyer, late.id), null);
  assert.equal(await noHoaBoth(ids.coBuyer, ids.owner, late.id), null);
  assert.equal(C.sharedFactOffers(await homeAs(ids.owner, late.id)).hoaConflict.fee.amount, 140);
});
