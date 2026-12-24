// Home Discovery V9.0 private drafts against a real Postgres
// (docs/database-tests.md, docs/home-discovery-v9/drafts-and-collection.md):
// persistence and resumption across devices, per-search and per-participant
// privacy, refusal for Realtors and outsiders, Match isolation before
// confirmation, and an atomic, idempotent confirmation that survives
// concurrent edits and never partially applies. Skips unless FLH_TEST_PGHOST is set.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { register } from 'node:module';
import { withoutPersonalPlaces } from '../src/lib/personalPlacesPrivacy.js';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion, setGaragePreference } from '../src/lib/searchProfile.js';
import {
  addCustomFeature, homeCollectionView, moveCollectionItem, presetSelectionsForStep, removeCollectionItem, selectPreset,
  setDiscoveryStep, setImportantDestinations, setNearbyAmenities, setSearchEssential, undoCollectionRemoval,
} from '../src/lib/homeDiscoveryDraft.js';

register('./support/aliasHooks.mjs', import.meta.url);
const {
  acceptInvitation, createInvitation, getHomesForUser, needsSharedSearchSetup, removeMember, resolveCoBuyerComparePerspectives,
  resolvePriorities, savePriorities,
} = await import('../src/lib/supabase/collaboration.js');
const {
  confirmHomeDiscoveryDraft, discardHomeDiscoveryDraft, HomeDiscoveryConflictError, loadHomeDiscoveryDraft, loadPrivateDiscoveryContext,
  openHomeDiscoveryDraft, resolveHomeDiscoveryConflict, reviewHomeDiscoveryConfirmation, saveHomeDiscoveryDraft, updateHomeDiscoveryDraft,
} = await import('../src/lib/supabase/homeDiscoveryDrafts.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);

let db;
before(() => { if (DB_TESTS_ENABLED) db = createTestDatabase(); });
after(() => db?.drop());

let seq = 0;
const as = (user) => db.clientFor(user);
async function household() {
  seq += 1;
  const user = (name) => db.createUser({ email: `${name}.${seq}@example.com`, firstName: name });
  const people = { owner: user('owner'), coBuyer: user('cobuyer'), realtor: user('realtor'), outsider: user('outsider') };
  people.search = db.admin(`select id from public.searches where user_id = '${people.owner}'`)[0].id;
  for (const [member, role] of [[people.coBuyer, 'co_buyer'], [people.realtor, 'realtor']]) {
    const email = db.admin(`select email from auth.users where id = '${member}'`)[0].email;
    const invitation = await createInvitation(as(people.owner), people.search, people.owner, email, role);
    assert.equal((await acceptInvitation(as(member), invitation.token)).success, true);
  }
  return people;
}
function existingPriorities() {
  let p = normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });
  p = addCriterion(p, { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, 'must');
  p = addCriterion(p, { categoryKey: 'features', label: 'Home office', kind: 'check' }, 'nice');
  p = setGaragePreference(addCriterion(p, { categoryKey: 'exterior', label: 'Garage', kind: 'check' }, 'important'), 'attached');
  return { ...p, budget: { value: '600000', tier: 'important' } };
}
const storedPriorities = (search, user) => db.admin(`select priorities from public.search_member_priorities where search_id = '${search}' and user_id = '${user}'`)[0]?.priorities ?? null;
const storedDraft = (search, user) => db.admin(`select status, revision, draft from public.home_discovery_drafts where search_id = '${search}' and user_id = '${user}'`)[0] ?? null;
const labels = (draft) => Object.fromEntries(homeCollectionView(draft).map((bucket) => [bucket.key, bucket.items.map((item) => item.displayLabel)]));
const rejectsWith = async (promise, code) => assert.rejects(promise, (error) => error.code === code);

async function addHome(people, extra = {}) {
  const inserted = await as(people.owner).from('homes').insert({ user_id: people.owner, search_id: people.search, address: `${seq} Elm St, Ferndale, MI`, price: '550000', garage_spaces: '2', garage_type: 'attached', ...extra }).select('id').single();
  assert.equal(inserted.error, null);
  return inserted.data.id;
}

/* ----------------------------- create, persist, resume ----------------------------- */

dbTest('a new buyer’s draft is created, persists every change, and resumes on another device', async () => {
  const p = await household();
  const phone = as(p.owner);
  const opened = await openHomeDiscoveryDraft(phone, p.search, p.owner);
  assert.equal(opened.revision, 1);
  assert.equal(opened.confirmed, null, 'a new buyer has no confirmed preferences');
  assert.deepEqual(labels(opened.draft), { fresh_picks: [], must: [], important: [], nice: [] });

  for (const op of [(d) => setDiscoveryStep(d, 3), (d) => selectPreset(d, 'kitchen.peninsula-island'), (d) => selectPreset(d, 'lifestyle.home-office'),
    (d) => moveCollectionItem(d, 'features:Kitchen Island', 'must'), (d) => addCustomFeature(d, 'Sunroom'),
    (d) => setSearchEssential(d, 'budget', { value: '650000', firm: true })]) {
    await updateHomeDiscoveryDraft(phone, p.search, p.owner, op);
  }

  // A refresh, or the laptop: the same draft, the same screen, the same picks.
  const laptop = await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  assert.equal(laptop.revision, 7);
  assert.equal(laptop.draft.progress.step, 3);
  assert.deepEqual(labels(laptop.draft), { fresh_picks: ['Home office', 'Sunroom'], must: ['Peninsula / island'], important: [], nice: [] });
  assert.deepEqual(presetSelectionsForStep(laptop.draft, 3).filter((entry) => entry.selected).map((entry) => [entry.id, entry.bucket]),
    [['kitchen.peninsula-island', 'must'], ['lifestyle.home-office', 'fresh_picks']]);
  assert.deepEqual(laptop.draft.essentials.budget, { value: '650000', firm: true });
  assert.equal(storedPriorities(p.search, p.owner), null, 'nothing confirmed yet');
});

dbTest('an existing buyer resumes with their confirmed priorities already sorted; discarding leaves them untouched', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, existingPriorities());
  const before = storedPriorities(p.search, p.owner);
  const opened = await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  assert.deepEqual(labels(opened.draft), { fresh_picks: [], must: ['Fireplace'], important: ['Garage'], nice: ['Home office'] });
  await updateHomeDiscoveryDraft(as(p.owner), p.search, p.owner, (d) => removeCollectionItem(d, 'features:Fireplace'));
  // Reopening is idempotent: no extra write when nothing changed elsewhere.
  const again = await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  assert.equal(again.revision, 2);
  assert.deepEqual(labels(again.draft).must, []);
  await discardHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  assert.equal(storedDraft(p.search, p.owner), null);
  assert.deepEqual(storedPriorities(p.search, p.owner), before);
});

/* ------------------------------- privacy and isolation ------------------------------- */

dbTest('drafts are private to their participant and their search: co-buyers, Realtors and outsiders see nothing', async () => {
  const p = await household();
  await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  await updateHomeDiscoveryDraft(as(p.owner), p.search, p.owner, (d) => selectPreset(d, 'outdoor.swimming-pool'));
  await openHomeDiscoveryDraft(as(p.coBuyer), p.search, p.coBuyer);
  await updateHomeDiscoveryDraft(as(p.coBuyer), p.search, p.coBuyer, (d) => selectPreset(d, 'outdoor.fenced-yard'));

  for (const viewer of [p.coBuyer, p.realtor, p.outsider]) {
    const { data, error } = await as(viewer).from('home_discovery_drafts').select('user_id,draft').eq('user_id', p.owner);
    assert.equal(error, null);
    assert.deepEqual(data, [], 'no one else can read the owner’s draft');
  }
  const { data: realtorView } = await as(p.realtor).from('home_discovery_drafts').select('user_id').eq('search_id', p.search);
  assert.deepEqual(realtorView, []);
  // Each buyer reads only their own, and their drafts are independent.
  assert.deepEqual(labels((await loadHomeDiscoveryDraft(as(p.owner), p.search, p.owner)).draft).fresh_picks, ['Swimming pool']);
  assert.deepEqual(labels((await loadHomeDiscoveryDraft(as(p.coBuyer), p.search, p.coBuyer)).draft).fresh_picks, ['Fenced yard']);
  assert.equal(await loadHomeDiscoveryDraft(as(p.coBuyer), p.search, p.owner), null);

  // Per search: the co-buyer's own search has a separate draft.
  const coBuyerOwnSearch = db.admin(`select id from public.searches where user_id = '${p.coBuyer}'`)[0].id;
  const own = await openHomeDiscoveryDraft(as(p.coBuyer), coBuyerOwnSearch, p.coBuyer);
  assert.deepEqual(labels(own.draft).fresh_picks, []);
  assert.equal(db.admin(`select count(*)::int as n from public.home_discovery_drafts where user_id = '${p.coBuyer}'`)[0].n, 2);
});

dbTest('Realtors and outsiders cannot create, edit, confirm or delete drafts, or change preferences through them', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, existingPriorities());
  const ownerPriorities = storedPriorities(p.search, p.owner);
  await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  const ownerDraft = storedDraft(p.search, p.owner);

  for (const intruder of [p.realtor, p.outsider]) {
    await rejectsWith(saveHomeDiscoveryDraft(as(intruder), p.search, {}, 0), '42501');
    await rejectsWith(saveHomeDiscoveryDraft(as(intruder), p.search, {}, 1), '42501');
    const confirm = await as(intruder).rpc('confirm_home_discovery_draft', { p_search_id: p.search, p_draft_revision: 1, p_confirmation_id: randomUUID(), p_expected_priorities: ownerPriorities, p_priorities: { searchType: 'purchase' } });
    assert.equal(confirm.error?.code, '42501');
    for (const write of [
      as(intruder).from('home_discovery_drafts').insert({ search_id: p.search, user_id: intruder, draft: {} }),
      as(intruder).from('home_discovery_drafts').insert({ search_id: p.search, user_id: p.owner, draft: {} }),
      as(intruder).from('home_discovery_drafts').update({ draft: { hacked: true } }).eq('user_id', p.owner),
    ]) assert.equal((await write).error?.code, '42501');
    await as(intruder).from('home_discovery_drafts').delete().eq('user_id', p.owner);
  }
  // Even the owner and co-buyer cannot write the table directly: only the RPCs, only their own row.
  assert.equal((await as(p.coBuyer).from('home_discovery_drafts').update({ draft: {} }).eq('user_id', p.owner)).error?.code, '42501');
  await as(p.coBuyer).from('home_discovery_drafts').delete().eq('user_id', p.owner);
  assert.equal((await as(p.owner).from('home_discovery_drafts').update({ revision: 99 }).eq('user_id', p.owner)).error?.code, '42501');

  assert.deepEqual(storedDraft(p.search, p.owner), ownerDraft);
  assert.deepEqual(storedPriorities(p.search, p.owner), ownerPriorities);
  assert.equal(db.admin(`select count(*)::int as n from public.home_discovery_drafts where user_id in ('${p.realtor}', '${p.outsider}')`)[0].n, 0);
  // Realtors keep reading confirmed buyer criteria exactly as before.
  assert.deepEqual((await as(p.realtor).rpc('resolve_realtor_buyer_priorities', { p_search_ids: [p.search] })).data.find((row) => row.user_id === p.owner).priorities, withoutPersonalPlaces(ownerPriorities));
  assert.deepEqual((await as(p.realtor).from('search_member_priorities').select('priorities').eq('user_id', p.owner)).data, []);
});

dbTest('a co-buyer who leaves the search loses access to their draft there', async () => {
  const p = await household();
  await openHomeDiscoveryDraft(as(p.coBuyer), p.search, p.coBuyer);
  await removeMember(as(p.owner), p.search, p.coBuyer);
  assert.equal(await loadHomeDiscoveryDraft(as(p.coBuyer), p.search, p.coBuyer), null);
  await rejectsWith(updateHomeDiscoveryDraft(as(p.coBuyer), p.search, p.coBuyer, (d) => selectPreset(d, 'outdoor.swimming-pool')), 'home_discovery_draft_conflict');
  await rejectsWith(saveHomeDiscoveryDraft(as(p.coBuyer), p.search, {}, 1), '42501');
});

/* ---------------------------------- Match isolation ---------------------------------- */

dbTest('before confirmation, neither buyer’s Match (JS or the SQL co-buyer scorer) sees the draft', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, existingPriorities());
  const homeId = await addHome(p);
  const [home] = await getHomesForUser(as(p.owner), p.owner, p.search);
  const matchNow = async () => ({
    own: computeMatch(home, normalizePriorities(await resolvePriorities(as(p.owner), { id: p.search }, p.owner))),
    compare: (await resolveCoBuyerComparePerspectives(as(p.coBuyer), { id: p.search }, [homeId])).get(homeId).match,
  });
  const before = await matchNow();

  await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  for (const op of [(d) => selectPreset(d, 'outdoor.swimming-pool'), (d) => moveCollectionItem(d, 'exterior:Pool', 'must'),
    (d) => removeCollectionItem(d, 'features:Fireplace'), (d) => setSearchEssential(d, 'budget', { value: '100000', firm: true })]) {
    await updateHomeDiscoveryDraft(as(p.owner), p.search, p.owner, op);
  }
  const during = await matchNow();
  assert.deepEqual([during.own.pct, during.own.selectedCount], [before.own.pct, before.own.selectedCount]);
  assert.deepEqual(during.compare, before.compare);

  const { revision } = await loadHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  await confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: revision, confirmationId: randomUUID() });
  const after = await matchNow();
  assert.ok(after.own.allSelected.some((item) => item.key === 'exterior:Pool' && item.tier === 'must'));
  assert.ok(!after.own.allSelected.some((item) => item.key === 'features:Fireplace'));
  assert.ok(after.own.allSelected.some((item) => item.key === 'budget' && item.tier === 'must'));
  // Both scorers agree on the newly confirmed document.
  assert.deepEqual([after.compare.pct, after.compare.selectedCount, after.compare.evaluatedCount], [after.own.pct, after.own.selectedCount, after.own.evaluatedCount]);
});

/* ----------------------------------- confirmation ----------------------------------- */

dbTest('confirmation is atomic and idempotent: one write, a closed draft, and repeats change nothing', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, existingPriorities());
  await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  for (const op of [(d) => selectPreset(d, 'kitchen.walk-in-pantry'), (d) => selectPreset(d, 'additional.detached-garage'),
    (d) => addCustomFeature(d, 'Sunroom'), (d) => moveCollectionItem(d, 'features:Home office', 'important')]) {
    await updateHomeDiscoveryDraft(as(p.owner), p.search, p.owner, op);
  }
  const { revision } = await loadHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  const confirmationId = randomUUID();
  const first = await confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: revision, confirmationId });
  assert.equal(first.outcome, 'confirmed');
  const confirmed = storedPriorities(p.search, p.owner);
  assert.deepEqual(confirmed.features.tiers, { Fireplace: 'must', 'Home office': 'important', 'Walk-in Pantry': 'important', Sunroom: 'important' });
  assert.equal(confirmed.exterior.garagePreference, 'any');
  assert.equal(storedDraft(p.search, p.owner).status, 'confirmed');

  // A retry of the same request (lost response), and a second tab confirming the same review.
  const retry = await confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: revision, confirmationId });
  const otherTab = await confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: revision, confirmationId: randomUUID() });
  assert.deepEqual([retry.outcome, otherTab.outcome], ['already_confirmed', 'already_confirmed']);
  assert.deepEqual(storedPriorities(p.search, p.owner), confirmed);
  const items = confirmed.features.customItems.map((item) => item.label);
  assert.deepEqual(items, [...new Set(items)], 'no duplicate criteria');

  // A later Discovery round starts from the confirmed document, already sorted.
  const next = await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  assert.equal(next.status, 'in_progress');
  assert.deepEqual(labels(next.draft).fresh_picks, []);
  assert.deepEqual(labels(next.draft).important.sort(), ['Garage', 'Home office', 'Sunroom', 'Walk-in pantry']);
  // A stale duplicate from before the new round is refused, not re-applied.
  await rejectsWith(confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: revision, confirmationId: randomUUID() }), 'home_discovery_draft_conflict');
});

dbTest('a failed confirmation leaves preferences and the draft exactly as they were', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, existingPriorities());
  const before = storedPriorities(p.search, p.owner);
  await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  await updateHomeDiscoveryDraft(as(p.owner), p.search, p.owner, (d) => moveCollectionItem(selectPreset(d, 'outdoor.swimming-pool'), 'features:Fireplace', 'nice'));
  const draftBefore = storedDraft(p.search, p.owner);

  // Fail AFTER the preferences write, while closing the draft, in the same transaction.
  db.exec(`create function public.test_fail_close() returns trigger language plpgsql as $$ begin raise exception 'simulated failure'; end $$;
    create trigger test_fail_close before update on public.home_discovery_drafts for each row when (new.status = 'confirmed') execute function public.test_fail_close();`);
  try {
    await assert.rejects(confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: draftBefore.revision, confirmationId: randomUUID() }), (error) => error.message === 'simulated failure');
  } finally {
    db.exec('drop trigger test_fail_close on public.home_discovery_drafts; drop function public.test_fail_close();');
  }
  assert.deepEqual(storedPriorities(p.search, p.owner), before, 'no partial update');
  assert.deepEqual(storedDraft(p.search, p.owner), draftBefore);

  // Invalid input is refused before anything is written.
  const bad = await as(p.owner).rpc('confirm_home_discovery_draft', { p_search_id: p.search, p_draft_revision: draftBefore.revision, p_confirmation_id: randomUUID(), p_expected_priorities: before, p_priorities: '"not an object"' });
  assert.equal(bad.error?.code, '22023');
  // And it still confirms normally afterwards.
  const ok = await confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: draftBefore.revision, confirmationId: randomUUID() });
  assert.equal(ok.outcome, 'confirmed');
  assert.deepEqual(storedPriorities(p.search, p.owner).exterior.tiers, { Garage: 'important', Pool: 'important' });
});

dbTest('concurrent edits from two devices both persist; a stale raw save is refused', async () => {
  const p = await household();
  await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  const phone = await loadHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  const laptop = await loadHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  await saveHomeDiscoveryDraft(as(p.owner), p.search, selectPreset(phone.draft, 'outdoor.swimming-pool'), phone.revision);
  // The laptop's write, based on the same revision, would lose the pool: refused.
  await rejectsWith(saveHomeDiscoveryDraft(as(p.owner), p.search, selectPreset(laptop.draft, 'outdoor.fenced-yard'), laptop.revision), 'home_discovery_draft_conflict');
  // The update helper re-applies the laptop's change on top of the latest draft.
  await updateHomeDiscoveryDraft(as(p.owner), p.search, p.owner, (d) => selectPreset(d, 'outdoor.fenced-yard'));
  // Two creations racing: only one draft row, the loser is told to reload.
  const fresh = await household();
  await saveHomeDiscoveryDraft(as(fresh.owner), fresh.search, {}, 0);
  await rejectsWith(saveHomeDiscoveryDraft(as(fresh.owner), fresh.search, {}, 0), 'home_discovery_draft_conflict');

  const stored = await loadHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  assert.deepEqual(labels(stored.draft).fresh_picks, ['Swimming pool', 'Fenced yard']);
  assert.equal(stored.revision, 3);
});

dbTest('a stale draft is never confirmed, and a My Search edit made meanwhile is kept, not overwritten', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, existingPriorities());
  await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  await updateHomeDiscoveryDraft(as(p.owner), p.search, p.owner, (d) => selectPreset(d, 'outdoor.patio-deck'));
  const reviewed = await loadHomeDiscoveryDraft(as(p.owner), p.search, p.owner);

  // Another device changed the draft after the buyer's final review.
  await updateHomeDiscoveryDraft(as(p.owner), p.search, p.owner, (d) => selectPreset(d, 'outdoor.swimming-pool'));
  const before = storedPriorities(p.search, p.owner);
  await rejectsWith(confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: reviewed.revision, confirmationId: randomUUID() }), 'home_discovery_draft_conflict');
  assert.deepEqual(storedPriorities(p.search, p.owner), before);

  // My Search makes Home office a Must Have between the read and the confirmation.
  const current = await loadHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  await savePriorities(as(p.owner), { id: p.search }, p.owner, addCriterion(existingPriorities(), { categoryKey: 'features', label: 'Home office', kind: 'check' }, 'must'));
  // A raw confirmation computed from the old document is refused…
  const stale = await as(p.owner).rpc('confirm_home_discovery_draft', { p_search_id: p.search, p_draft_revision: current.revision, p_confirmation_id: randomUUID(), p_expected_priorities: before, p_priorities: before });
  assert.equal(stale.error?.code, 'PT409', 'non-retryable conflict (2026-12-13 conflict fix)');
  assert.match(stale.error.message, /home_discovery_priorities_changed/);
  // …and the helper recomputes on top of the latest document.
  const result = await confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: current.revision, confirmationId: randomUUID() });
  assert.equal(result.outcome, 'confirmed');
  const confirmed = storedPriorities(p.search, p.owner);
  assert.equal(confirmed.features.tiers['Home office'], 'must', 'the My Search edit stands');
  assert.deepEqual(confirmed.exterior.tiers, { Garage: 'important', 'Patio / deck': 'important', Pool: 'important' });
});

/* ------------------------------------ co-buyers ------------------------------------ */

dbTest('an invited co-buyer’s Discovery confirms their own preferences only, and both scorers agree for each buyer', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, existingPriorities());
  const ownerBefore = storedPriorities(p.search, p.owner);
  assert.equal(await needsSharedSearchSetup(as(p.coBuyer), p.coBuyer, { id: p.search }, false), true);

  const opened = await openHomeDiscoveryDraft(as(p.coBuyer), p.search, p.coBuyer);
  assert.deepEqual(labels(opened.draft).must, [], 'the co-buyer starts from their own (empty) preferences, never the owner’s');
  for (const op of [(d) => selectPreset(d, 'outdoor.swimming-pool'), (d) => moveCollectionItem(d, 'exterior:Pool', 'must'),
    (d) => selectPreset(d, 'additional.attached-garage'), (d) => setSearchEssential(d, 'budget', { value: '500000', firm: true })]) {
    await updateHomeDiscoveryDraft(as(p.coBuyer), p.search, p.coBuyer, op);
  }
  assert.equal(await needsSharedSearchSetup(as(p.coBuyer), p.coBuyer, { id: p.search }, false), true, 'a draft is not a confirmed setup');
  const { revision } = await loadHomeDiscoveryDraft(as(p.coBuyer), p.search, p.coBuyer);
  const result = await confirmHomeDiscoveryDraft(as(p.coBuyer), p.search, p.coBuyer, { reviewedRevision: revision, confirmationId: randomUUID() });
  assert.equal(result.outcome, 'confirmed');
  assert.equal(await needsSharedSearchSetup(as(p.coBuyer), p.coBuyer, { id: p.search }, false), false);
  assert.deepEqual(storedPriorities(p.search, p.owner), ownerBefore, 'the owner’s preferences are untouched');
  const coBuyerPrefs = storedPriorities(p.search, p.coBuyer);
  assert.deepEqual(coBuyerPrefs.exterior.tiers, { Pool: 'must', Garage: 'important' });
  assert.equal(coBuyerPrefs.exterior.garagePreference, 'attached');
  assert.equal(coBuyerPrefs.features.tiers.Fireplace, undefined);

  const homeId = await addHome(p, { garage_type: 'detached' });
  for (const [viewer, subject] of [[p.owner, p.coBuyer], [p.coBuyer, p.owner]]) {
    const [home] = await getHomesForUser(as(subject), subject, p.search);
    const own = computeMatch(home, normalizePriorities(await resolvePriorities(as(subject), { id: p.search }, subject)));
    const projected = (await resolveCoBuyerComparePerspectives(as(viewer), { id: p.search }, [homeId])).get(homeId).match;
    assert.deepEqual([projected.pct, projected.selectedCount, projected.evaluatedCount], [own.pct, own.selectedCount, own.evaluatedCount], `${subject === p.owner ? 'owner' : 'co-buyer'} scored the same by both scorers`);
  }
});

dbTest('undo survives a refresh, and an untouched draft confirms without changing anything', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, existingPriorities());
  const before = storedPriorities(p.search, p.owner);
  await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  await updateHomeDiscoveryDraft(as(p.owner), p.search, p.owner, (d) => removeCollectionItem(d, 'features:Fireplace'));
  const resumed = await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  await updateHomeDiscoveryDraft(as(p.owner), p.search, p.owner, (d) => undoCollectionRemoval(d));
  const { revision, draft } = await loadHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  assert.equal(resumed.draft.removed['features:Fireplace'].item.label, 'Fireplace');
  assert.deepEqual(labels(draft).must, ['Fireplace']);
  const result = await confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: revision, confirmationId: randomUUID() });
  assert.deepEqual(result.changes, []);
  assert.deepEqual(storedPriorities(p.search, p.owner), before);
});

dbTest('Discovery confirmation is refused for a rental search; nothing is written', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, { ...normalizePriorities({}), searchType: 'rental', onboardingSearchType: 'home_rent' });
  const before = storedPriorities(p.search, p.owner);
  await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  const { revision } = await loadHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  await rejectsWith(confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: revision, confirmationId: randomUUID() }), 'not_home_buy');
  assert.deepEqual(storedPriorities(p.search, p.owner), before);
  assert.equal(storedDraft(p.search, p.owner).status, 'in_progress');
  assert.ok(HomeDiscoveryConflictError);
});

/* ------------------------------ private destinations ------------------------------ */

dbTest('important destinations are confirmed privately: only their participant can read them, and no address reaches shared preferences', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, existingPriorities());
  await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  await updateHomeDiscoveryDraft(as(p.owner), p.search, p.owner, (d) => setImportantDestinations(setNearbyAmenities(d, [{ key: 'parks', label: 'Parks' }]),
    [{ label: 'Work', address: '77 Private Office Rd', maxDriveMinutes: 25 }]));
  const { revision } = await loadHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  const result = await confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: revision, confirmationId: randomUUID() });
  assert.equal(result.outcome, 'confirmed');

  assert.deepEqual(await loadPrivateDiscoveryContext(as(p.owner), p.search, p.owner), { importantDestinations: [{ label: 'Work', address: '77 Private Office Rd', maxDriveMinutes: 25 }] });
  for (const viewer of [p.coBuyer, p.realtor, p.outsider]) {
    assert.deepEqual((await as(viewer).from('home_discovery_private_context').select('important_destinations').eq('search_id', p.search)).data, [], 'no one else reads it');
    const shared = (await as(viewer).from('search_member_priorities').select('priorities').eq('search_id', p.search)).data;
    assert.ok(!JSON.stringify(shared).includes('Private Office'), 'no address in any preferences document a collaborator can read');
  }
  const confirmed = storedPriorities(p.search, p.owner);
  assert.deepEqual(confirmed.discoveryContext, { nearbyAmenities: [{ key: 'parks', label: 'Parks' }] }, 'general amenity categories only');
  // The co-buyer’s Compare projection of the owner carries no address either.
  const homeId = await addHome(p);
  assert.ok(!JSON.stringify([...(await resolveCoBuyerComparePerspectives(as(p.coBuyer), { id: p.search }, [homeId])).values()]).includes('Private Office'));
  // No direct writes, by anyone; invalid input is refused before anything is written.
  for (const user of [p.owner, p.realtor]) {
    assert.equal((await as(user).from('home_discovery_private_context').insert({ search_id: p.search, user_id: user, important_destinations: [] })).error?.code, '42501');
    assert.equal((await as(user).from('home_discovery_private_context').update({ important_destinations: [] }).eq('user_id', p.owner)).error?.code, '42501');
  }
  await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  const next = await loadHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  const bad = await as(p.owner).rpc('confirm_home_discovery_draft', { p_search_id: p.search, p_draft_revision: next.revision, p_confirmation_id: randomUUID(), p_expected_priorities: confirmed, p_priorities: confirmed, p_private_context: { importantDestinations: 'Work at 77 Private Office Rd' } });
  assert.equal(bad.error?.code, '22023');
  // A later confirmation that does not touch destinations leaves them as they are.
  await confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: next.revision, confirmationId: randomUUID() });
  assert.equal((await loadPrivateDiscoveryContext(as(p.owner), p.search, p.owner)).importantDestinations.length, 1);
  // A co-buyer’s private context is theirs alone too; leaving the search hides it.
  await openHomeDiscoveryDraft(as(p.coBuyer), p.search, p.coBuyer);
  await updateHomeDiscoveryDraft(as(p.coBuyer), p.search, p.coBuyer, (d) => setImportantDestinations(d, [{ label: 'School', address: '5 Hidden Ave' }]));
  const coDraft = await loadHomeDiscoveryDraft(as(p.coBuyer), p.search, p.coBuyer);
  await confirmHomeDiscoveryDraft(as(p.coBuyer), p.search, p.coBuyer, { reviewedRevision: coDraft.revision, confirmationId: randomUUID() });
  assert.deepEqual((await as(p.owner).from('home_discovery_private_context').select('user_id').eq('user_id', p.coBuyer)).data, []);
  await removeMember(as(p.owner), p.search, p.coBuyer);
  assert.deepEqual(await loadPrivateDiscoveryContext(as(p.coBuyer), p.search, p.coBuyer), { importantDestinations: [] });
});

/* ------------------------------ conflicting edits ------------------------------ */

dbTest('a competing My Search edit blocks confirmation until the buyer resolves it; nothing is overwritten silently', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, existingPriorities());
  await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  await updateHomeDiscoveryDraft(as(p.owner), p.search, p.owner, (d) => moveCollectionItem(d, 'features:Home office', 'important'));
  // Meanwhile My Search makes Home office a Must Have.
  const meanwhile = addCriterion(existingPriorities(), { categoryKey: 'features', label: 'Home office', kind: 'check' }, 'must');
  await savePriorities(as(p.owner), { id: p.search }, p.owner, meanwhile);
  const edited = storedPriorities(p.search, p.owner);

  const review = await reviewHomeDiscoveryConfirmation(as(p.owner), p.search, p.owner);
  assert.deepEqual(review.conflicts.map((c) => [c.id, c.before, c.current, c.discovery]), [['collection:features:Home office', 'nice', 'must', 'important']]);
  await assert.rejects(confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: review.reviewedRevision, confirmationId: randomUUID() }),
    (error) => error.code === 'home_discovery_conflicts_unresolved' && error.conflicts.length === 1);
  assert.deepEqual(storedPriorities(p.search, p.owner), edited, 'nothing written');
  assert.equal(storedDraft(p.search, p.owner).status, 'in_progress');

  // The buyer keeps their Discovery choice; the revision moves on, so they review again.
  await resolveHomeDiscoveryConflict(as(p.owner), p.search, p.owner, 'collection:features:Home office', 'use_discovery');
  await rejectsWith(confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: review.reviewedRevision, confirmationId: randomUUID() }), 'home_discovery_draft_conflict');
  const again = await reviewHomeDiscoveryConfirmation(as(p.owner), p.search, p.owner);
  assert.deepEqual(again.conflicts, []);

  // A competing edit that lands between the final review and the write is caught too.
  let raced = false;
  const client = as(p.owner);
  const racing = {
    ...client,
    rpc: async (fn, args) => {
      if (fn === 'confirm_home_discovery_draft' && !raced) {
        raced = true;
        await savePriorities(as(p.owner), { id: p.search }, p.owner, addCriterion(meanwhile, { categoryKey: 'features', label: 'Home office', kind: 'check' }, 'nice'));
      }
      return client.rpc(fn, args);
    },
  };
  const racedEdit = () => storedPriorities(p.search, p.owner);
  await assert.rejects(confirmHomeDiscoveryDraft(racing, p.search, p.owner, { reviewedRevision: again.reviewedRevision, confirmationId: randomUUID() }),
    (error) => error.code === 'home_discovery_conflicts_unresolved' && error.conflicts[0].current === 'nice');
  assert.equal(racedEdit().features.tiers['Home office'], 'nice', 'the competing edit stands');

  // Keeping the current value resolves it, and confirmation goes through without overriding it.
  await resolveHomeDiscoveryConflict(as(p.owner), p.search, p.owner, 'collection:features:Home office', 'keep_current');
  const final = await reviewHomeDiscoveryConfirmation(as(p.owner), p.search, p.owner);
  assert.deepEqual(final.conflicts, []);
  const result = await confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: final.reviewedRevision, confirmationId: randomUUID() });
  assert.equal(result.outcome, 'confirmed');
  assert.equal(storedPriorities(p.search, p.owner).features.tiers['Home office'], 'nice');
});
