// Package 5b on real Postgres: the save and confirmation journeys, through the
// same client functions the pages call (saveHomePersonalAndShared for Add
// Home, saveHomeSharedFields for a choice or confirmation on Home Facts,
// saveHomePersonalState for a member's own answer), with two members, races,
// legacy snapshots and property identity. Match is read by both scorers: the
// buyer's own JS Match and the co-buyer Compare projection (SQL).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';

register('./support/aliasHooks.mjs', import.meta.url);
const S = await import('./support/addHomeSession.mjs');
const D = await import('./support/rentcastDocumentedShapes.js');
const {
  acceptInvitation, createInvitation, getHomesForUser, resolveCoBuyerComparePerspectives, resolvePriorities, savePriorities,
  saveHomePersonalAndShared, saveHomePersonalState, saveHomeSharedFields, SHARED_FACT_CHANGED,
} = await import('../src/lib/supabase/collaboration.js');
const C = await import('../src/lib/evidenceConflicts.js');
const ev = await import('../src/lib/propertyEvidence.js');
const { recordPresenceAnswers } = await import('../src/lib/listingTextAnswers.js');
const { fieldProvenanceTag, ATTRIBUTION_LABELS } = await import('../src/lib/homeProvenance.js');
const { computeMatch } = await import('../src/lib/matching.js');
const { emptyHome, normalizePriorities } = await import('../src/lib/constants.js');
const { addCriterion, setGaragePreference } = await import('../src/lib/searchProfile.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
let db;
const ids = {};
before(async () => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase();
  ids.owner = db.createUser({ email: 'owner.evidence5b@example.com' });
  ids.coBuyer = db.createUser({ email: 'cobuyer.evidence5b@example.com' });
  ids.search = db.admin(`select id from public.searches where user_id = '${ids.owner}'`)[0].id;
  const invitation = await createInvitation(db.clientFor(ids.owner), ids.search, ids.owner, 'cobuyer.evidence5b@example.com', 'co_buyer');
  assert.equal((await acceptInvitation(db.clientFor(ids.coBuyer), invitation.token)).success, true);
  // Owner: Garage (Any), First-Floor Primary, No HOA. Co-buyer: Garage (Attached only), No HOA.
  await savePriorities(db.clientFor(ids.owner), { id: ids.search }, ids.owner, buyer({ preference: 'any', primary: true }));
  await savePriorities(db.clientFor(ids.coBuyer), { id: ids.search }, ids.coBuyer, buyer({ preference: 'attached' }));
});
after(() => db?.drop());

function buyer({ preference, primary = false }) {
  let priorities = normalizePriorities({ searchType: 'purchase' });
  priorities.budget = { value: '500000', tier: 'important' };
  priorities = setGaragePreference(addCriterion(priorities, { categoryKey: 'exterior', label: 'Garage', kind: 'check' }, 'must'), preference);
  priorities = addCriterion(priorities, { categoryKey: 'location', label: 'No HOA', kind: 'check' }, 'important');
  if (primary) priorities = addCriterion(priorities, { categoryKey: 'features', label: 'First-Floor Primary', kind: 'check' }, 'must');
  return priorities;
}

const rowOf = (homeId) => db.admin(`select * from public.homes where id = '${homeId}'`)[0];
const homeAs = async (user, homeId) => (await getHomesForUser(db.clientFor(user), user, ids.search)).find((item) => item.id === homeId);
const prioritiesOf = async (user) => normalizePriorities(await resolvePriorities(db.clientFor(user), { id: ids.search }, user));
const jsonb = (value) => `$flh$${JSON.stringify(value)}$flh$::jsonb`;

// Both scorers for `subject` on one home: their own JS Match, and the SQL
// projection the other member's Compare view reads. They must agree.
async function bothScorers(subject, viewer, homeId) {
  const own = computeMatch(await homeAs(subject, homeId), await prioritiesOf(subject));
  const projected = (await resolveCoBuyerComparePerspectives(db.clientFor(viewer), { id: ids.search }, [homeId])).get(homeId).match;
  assert.deepEqual([projected.pct, projected.selectedCount, projected.evaluatedCount], [own.pct, own.selectedCount, own.evaluatedCount], 'JS and SQL agree');
  return own;
}
const met = (match, key) => match.allSelected.find((item) => item.key === key)?.met ?? null;

let streetNo = 100;
const freshAddress = () => `${streetNo += 1} Example Ln, Testville, MI 48000`;
// The documented record for `address`: 3 bd, 2 ba, $289,000, and whatever features are asked for.
const recordFor = (address, feature = {}, property = {}) => S.lookupAnswer(
  D.documentedProperty({ formattedAddress: address, ...property, features: { ...D.documentedProperty().features, ...feature } }),
  D.documentedSaleListing({ formattedAddress: address }), address,
);
const fourBedText = (address, lines = []) => [address, '$289,000', '4 bd 2 ba 1,650 sqft', ...lines].join('\n');

async function addHome(session, user = ids.owner) {
  const { home, actions } = S.saveArgs(session, { addedBy: user });
  return saveHomePersonalAndShared(db.clientFor(user), { ...home, attributionActions: actions }, user, ids.search);
}

dbTest('Add Home journey: paste + lookup disagree, the buyer keeps one, and Save records it as chose_in_conflict', async () => {
  const address = freshAddress();
  const session = S.lookup(S.paste(S.newSession(address), fourBedText(address)), recordFor(address));
  assert.equal(session.form.beds, '');
  S.keep(session, 'beds', '4');
  const saved = await addHome(session);
  const row = rowOf(saved.id);
  assert.equal(row.beds, '4');
  assert.equal(row.listing_import.evidence.attribution.beds.action, 'chose_in_conflict');
  assert.equal(row.listing_import.evidence.attribution.beds.userId, ids.owner);
  assert.equal(row.listing_import.evidence.attribution.baths.action, 'filled_from_listing');
  assert.ok(!('beds' in row.listing_import.fields), 'no side silently chosen in the snapshot');
  // Both statements are stored, each with its own capture.
  const home = await homeAs(ids.coBuyer, saved.id);
  const [beds] = C.savedConflicts(home).conflicts;
  assert.deepEqual([beds.field, beds.state, beds.options.map((option) => option.value).sort()], ['beds', 'chosen', ['3', '4']]);
  const tag = (viewerId) => fieldProvenanceTag({ field: 'beds', value: home.beds, initialValue: home.beds, snapshot: home.listingImport, savedSnapshot: home.listingImport, viewerId }).label;
  assert.equal(tag(ids.owner), ATTRIBUTION_LABELS.choseYou);
  assert.equal(tag(ids.coBuyer), ATTRIBUTION_LABELS.choseMember);
});

dbTest('saved home journey: Decide later stays Unknown; a co-buyer chooses; a stale choice never overwrites theirs', async () => {
  const address = freshAddress();
  const saved = await addHome(S.paste(S.lookup(S.newSession(address), recordFor(address)), fourBedText(address)));
  assert.equal(rowOf(saved.id).beds ?? '', '', 'Unknown, whatever the sources');
  const ownerView = await homeAs(ids.owner, saved.id);
  const coBuyerView = await homeAs(ids.coBuyer, saved.id);
  assert.equal(C.savedConflicts(ownerView).conflicts[0].state, 'unknown');
  // Unknown is neutral: no member's Match counts bedrooms from it.
  assert.equal(ownerView.beds ?? '', '');

  // The co-buyer keeps the record's 3.
  await saveHomeSharedFields(db.clientFor(ids.coBuyer), saved.id, { beds: '3' }, { userId: ids.coBuyer, actions: { beds: 'chose_in_conflict' }, unchanged: { beds: coBuyerView.beds ?? null } });
  assert.equal(rowOf(saved.id).beds, '3');
  // The owner chooses 4 from the view they opened before that: refused, nothing written.
  await assert.rejects(
    saveHomeSharedFields(db.clientFor(ids.owner), saved.id, { beds: '4' }, { userId: ids.owner, actions: { beds: 'chose_in_conflict' }, unchanged: { beds: ownerView.beds ?? null } }),
    (error) => error.code === SHARED_FACT_CHANGED && Number(error.current.beds) === 3,
  );
  const row = rowOf(saved.id);
  assert.equal(row.beds, '3');
  assert.equal(row.listing_import.evidence.attribution.beds.userId, ids.coBuyer);
  const now = await homeAs(ids.owner, saved.id);
  assert.equal(C.savedConflicts(now).conflicts[0].state, 'chosen');
  // From the current view the owner may still change it: their own choice.
  await saveHomeSharedFields(db.clientFor(ids.owner), saved.id, { beds: '4' }, { userId: ids.owner, actions: { beds: 'chose_in_conflict' }, unchanged: { beds: now.beds } });
  assert.equal(rowOf(saved.id).beds, '4');
});

dbTest('concurrent choices: two members choosing at once, exactly one lands and the other is refused', async () => {
  const address = freshAddress();
  const saved = await addHome(S.lookup(S.paste(S.newSession(address), fourBedText(address)), recordFor(address)));
  const choose = (user, value) => saveHomeSharedFields(db.clientFor(user), saved.id, { beds: value }, { userId: user, actions: { beds: 'chose_in_conflict' }, unchanged: { beds: null } });
  const results = await Promise.allSettled([choose(ids.owner, '4'), choose(ids.coBuyer, '3')]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  const refused = results.find((result) => result.status === 'rejected');
  assert.equal(refused.reason.code, SHARED_FACT_CHANGED);
  const row = rowOf(saved.id);
  const winner = results[0].status === 'fulfilled' ? [ids.owner, '4'] : [ids.coBuyer, '3'];
  assert.deepEqual([row.listing_import.evidence.attribution.beds.userId, row.beds], winner);
});

dbTest('confirm-only shared facts: No HOA and layout change Match only after a member confirms, for both members, in both scorers', async () => {
  const address = freshAddress();
  const saved = await addHome(S.lookup(S.paste(S.newSession(address), [address, '$289,000', '3 bd 2 ba 1,650 sqft', 'No HOA.'].join('\n')), recordFor(address, { floorCount: 2 })));
  let row = rowOf(saved.id);
  assert.equal(row.has_hoa, null, 'nothing applied');
  assert.deepEqual(row.home_layout ?? [], []);
  const before = { owner: await bothScorers(ids.owner, ids.coBuyer, saved.id), coBuyer: await bothScorers(ids.coBuyer, ids.owner, saved.id) };
  assert.equal(met(before.owner, 'location:No HOA'), null);
  const view = await homeAs(ids.coBuyer, saved.id);
  const { offers } = C.sharedFactOffers(view);
  assert.deepEqual(offers.map((offer) => offer.field).sort(), ['hasHoa', 'homeLayout']);
  // The co-buyer confirms No HOA (ConfirmCard → Yes).
  const noHoa = offers.find((offer) => offer.field === 'hasHoa');
  await saveHomeSharedFields(db.clientFor(ids.coBuyer), saved.id, noHoa.patch, { userId: ids.coBuyer, actions: { hasHoa: 'confirmed_from_listing' }, unchanged: { hasHoa: view.hasHoa ?? null } });
  row = rowOf(saved.id);
  assert.equal(row.has_hoa, false);
  assert.equal(row.listing_import.evidence.attribution.hasHoa.action, 'confirmed_from_listing');
  const after = { owner: await bothScorers(ids.owner, ids.coBuyer, saved.id), coBuyer: await bothScorers(ids.coBuyer, ids.owner, saved.id) };
  // A shared fact: each member's own No HOA criterion reads it.
  assert.equal(met(after.owner, 'location:No HOA'), true);
  assert.equal(met(after.coBuyer, 'location:No HOA'), true);
  assert.deepEqual(C.sharedFactOffers(await homeAs(ids.owner, saved.id)).offers.map((offer) => offer.field), ['homeLayout']);
  // The layout offer, confirmed, is the layout; it never becomes Split Level.
  const layout = offers.find((offer) => offer.field === 'homeLayout');
  await saveHomeSharedFields(db.clientFor(ids.owner), saved.id, layout.patch, { userId: ids.owner, actions: { homeLayout: 'confirmed_from_listing' }, unchanged: { homeLayout: [] } });
  assert.deepEqual(rowOf(saved.id).home_layout, ['Two Story']);
});

dbTest('No HOA against an HOA fee above $0 is a conflict, neutral in Match until chosen; choosing No HOA clears the fee, choosing HOA keeps it', async () => {
  const address = freshAddress();
  const saved = await addHome(S.lookup(S.paste(S.newSession(address), [address, '$289,000', '3 bd 2 ba', 'No HOA.'].join('\n')), recordFor(address, {}, { hoa: { fee: 140 } })));
  const view = await homeAs(ids.owner, saved.id);
  // 5b review #4: the record's fee is held back while the text says No HOA.
  assert.equal(rowOf(saved.id).hoa_fee_monthly, null, 'the disputed fee fills nothing');
  const { offers, hoaConflict } = C.sharedFactOffers(view);
  assert.equal(offers.some((offer) => offer.field === 'hasHoa'), false);
  assert.equal(hoaConflict.fee.amount, 140, 'the fee is still shown, from the record');
  assert.equal(met(await bothScorers(ids.owner, ids.coBuyer, saved.id), 'location:No HOA'), null, 'Unknown: neutral in both scorers');
  assert.equal(met(await bothScorers(ids.coBuyer, ids.owner, saved.id), 'location:No HOA'), null);
  // Keep the HOA (PropertyEvidenceReview: the held-back fee is filled with it).
  await saveHomeSharedFields(db.clientFor(ids.owner), saved.id, { hasHoa: true, hoaFeeMonthly: 140 }, { userId: ids.owner, actions: { hasHoa: 'chose_in_conflict', hoaFeeMonthly: 'chose_in_conflict' }, unchanged: { hasHoa: null, hoaFeeMonthly: view.hoaFeeMonthly }, basis: { address, claim: { type: 'hoa', key: 'hoa' } } });
  assert.equal(rowOf(saved.id).has_hoa, true);
  assert.equal(Number(rowOf(saved.id).hoa_fee_monthly), 140);
  assert.equal(rowOf(saved.id).listing_import.evidence.attribution.hasHoa.action, 'chose_in_conflict');
  assert.equal(C.sharedFactOffers(await homeAs(ids.owner, saved.id)).hoaConflict, null);
  assert.equal(met(await bothScorers(ids.owner, ids.coBuyer, saved.id), 'location:No HOA'), false);

  // The same disagreement on another home, settled the other way.
  const second = freshAddress();
  const other = await addHome(S.lookup(S.paste(S.newSession(second), [second, '$289,000', '3 bd 2 ba', 'No HOA.'].join('\n')), recordFor(second, {}, { hoa: { fee: 140 } })));
  const otherView = await homeAs(ids.coBuyer, other.id);
  await saveHomeSharedFields(db.clientFor(ids.coBuyer), other.id, { hasHoa: false, hoaFeeMonthly: null }, { userId: ids.coBuyer, actions: { hasHoa: 'chose_in_conflict' }, unchanged: { hasHoa: null, hoaFeeMonthly: otherView.hoaFeeMonthly }, basis: { address: second, claim: { type: 'hoa', key: 'none' } } });
  const settled = rowOf(other.id);
  assert.deepEqual([settled.has_hoa, settled.hoa_fee_monthly], [false, null]);
  assert.equal(met(await bothScorers(ids.owner, ids.coBuyer, other.id), 'location:No HOA'), true);
  assert.equal(met(await bothScorers(ids.coBuyer, ids.owner, other.id), 'location:No HOA'), true);
});

dbTest('AC-P4: garage presence confirmed by one member is their own answer; JS and SQL agree; the co-buyer is unchanged', async () => {
  const address = freshAddress();
  const saved = await addHome(S.lookup(S.newSession(address), recordFor(address, { garage: true, garageType: 'Garage', garageSpaces: undefined, floorCount: 1 })));
  const row = rowOf(saved.id);
  assert.equal(row.garage_spaces ?? '', '');
  assert.equal(row.garage_type ?? '', '');
  const ownerHome = await homeAs(ids.owner, saved.id);
  const coBuyerHome = await homeAs(ids.coBuyer, saved.id);
  // Offered to the Any-garage owner (and First-Floor Primary, 1 story); never to the Attached-only co-buyer.
  assert.deepEqual(recordPresenceAnswers(ownerHome, await prioritiesOf(ids.owner), ownerHome.checks).map((item) => item.key).sort(), ['exterior:Garage', 'features:First-Floor Primary']);
  assert.deepEqual(recordPresenceAnswers(coBuyerHome, await prioritiesOf(ids.coBuyer), coBuyerHome.checks), []);
  const before = { owner: await bothScorers(ids.owner, ids.coBuyer, saved.id), coBuyer: await bothScorers(ids.coBuyer, ids.owner, saved.id) };
  assert.equal(met(before.owner, 'exterior:Garage'), null);
  // The owner answers Yes on their Garage row (MatchCriteria → saveHomePersonalState).
  await saveHomePersonalState(db.clientFor(ids.owner), { ...ownerHome, checks: { ...ownerHome.checks, 'exterior:Garage': true } }, ids.owner, ids.search);
  const after = { owner: await bothScorers(ids.owner, ids.coBuyer, saved.id), coBuyer: await bothScorers(ids.coBuyer, ids.owner, saved.id) };
  assert.equal(met(after.owner, 'exterior:Garage'), true);
  assert.deepEqual(after.coBuyer, before.coBuyer, 'the co-buyer’s Match is unchanged');
  assert.equal((await homeAs(ids.coBuyer, saved.id)).checks['exterior:Garage'], undefined, 'never copied');
  assert.deepEqual(recordPresenceAnswers(await homeAs(ids.owner, saved.id), await prioritiesOf(ids.owner), { 'exterior:Garage': true }).map((item) => item.key), ['features:First-Floor Primary']);
});

dbTest('legacy snapshot: read without rewriting; confirming an offer keeps every legacy key and adds only attribution', async () => {
  const address = freshAddress();
  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...emptyHome(), address, beds: '3', baths: '2' }, ids.owner, ids.search);
  const legacy = {
    source: 'rentcast', importedAt: '2026-10-01T00:00:00.000Z', searchedAddress: address,
    fields: { address, beds: '3', baths: '2' }, listingFacts: [{ key: 'stories', label: 'Stories / levels', value: 1, group: 'structure' }],
  };
  db.exec(`update public.homes set listing_import = ${jsonb(legacy)} where id = '${saved.id}'`);
  const view = await homeAs(ids.coBuyer, saved.id);
  assert.deepEqual(C.savedConflicts(view).conflicts, []);
  const [layout] = C.sharedFactOffers(view).offers;
  assert.deepEqual(layout.patch, { homeLayout: ['Ranch / Single Story'] });
  assert.deepEqual(rowOf(saved.id).listing_import, legacy, 'reading rewrote nothing');
  await saveHomeSharedFields(db.clientFor(ids.coBuyer), saved.id, layout.patch, { userId: ids.coBuyer, actions: { homeLayout: 'confirmed_from_listing' }, unchanged: { homeLayout: view.homeLayout } });
  const stored = rowOf(saved.id).listing_import;
  for (const key of Object.keys(legacy)) assert.deepEqual(stored[key], legacy[key], key);
  assert.equal(stored.evidence.attribution.homeLayout.action, 'confirmed_from_listing');
  assert.deepEqual(C.sharedFactOffers(await homeAs(ids.owner, saved.id)).offers, []);
});

dbTest('property identity: after the address changes to another property, its old evidence offers and settles nothing', async () => {
  const address = freshAddress();
  const saved = await addHome(S.lookup(S.paste(S.newSession(address), fourBedText(address, ['No HOA.'])), recordFor(address, { floorCount: 1, garage: true, garageType: 'Garage', garageSpaces: undefined })));
  const before = await homeAs(ids.owner, saved.id);
  assert.equal(C.savedConflicts(before).conflicts.length, 1);
  assert.equal(C.sharedFactOffers(before).offers.length, 2);
  const other = freshAddress();
  await saveHomeSharedFields(db.clientFor(ids.owner), saved.id, { address: other }, { userId: ids.owner });
  const moved = await homeAs(ids.coBuyer, saved.id);
  assert.equal(moved.address, other);
  assert.deepEqual(C.savedConflicts(moved), { conflicts: [], statedTwice: [] });
  assert.deepEqual(C.sharedFactOffers(moved), { offers: [], hoaConflict: null });
  assert.deepEqual(recordPresenceAnswers(moved, await prioritiesOf(ids.owner), {}), []);
  // The evidence itself is kept (history), not deleted.
  assert.ok(rowOf(saved.id).listing_import.evidence.captures.length >= 2);
});

dbTest('a realtor-free search: an unrelated user can neither read nor choose', async () => {
  const stranger = db.createUser({ email: 'stranger.evidence5b@example.com' });
  const address = freshAddress();
  const saved = await addHome(S.lookup(S.paste(S.newSession(address), fourBedText(address)), recordFor(address)));
  await assert.rejects(saveHomeSharedFields(db.clientFor(stranger), saved.id, { beds: '4' }, { userId: stranger, actions: { beds: 'chose_in_conflict' }, unchanged: { beds: null } }));
  assert.equal(rowOf(saved.id).beds ?? '', '');
});
