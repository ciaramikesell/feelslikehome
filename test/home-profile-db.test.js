// Home Discovery V9 — work package C: the Home Profile against a real
// Postgres (docs/database-tests.md, docs/home-discovery-v9/work-package-c.md).
// Every write goes through the same services the screen uses
// (src/components/profile/profileServices.js shape) on the participant's own
// rows: a compare-and-swap on the confirmed document, and the existing atomic
// Discovery confirmation for private destinations. No new table or migration.
// Skips unless FLH_TEST_PGHOST is set.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import {
  moveCollectionItem, removeCollectionItem, selectPreset, setDiscoveryStep, setImportantDestinations, setNeighborhoodSettings, setSearchEssential,
} from '../src/lib/homeDiscoveryDraft.js';
import {
  PROFILE_SAVE_OUTCOMES, addProfilePreset, applyDestinationChoices, discoveryDraftKind, hasUnfinishedDiscovery, homeProfileView, runProfileSave,
  settleProfileEditOnCancel, startProfileEdit,
} from '../src/lib/homeProfile.js';
import { isProfileEditDraft } from '../src/lib/homeDiscoveryDraft.js';

register('./support/aliasHooks.mjs', import.meta.url);
const { acceptInvitation, createInvitation, savePriorities } = await import('../src/lib/supabase/collaboration.js');
const {
  confirmHomeDiscoveryDraft, discardProfileEditDraft, homeDiscoveryConfirmationStatus, openHomeDiscoveryDraft, saveHomeDiscoveryDraft,
  updateHomeDiscoveryDraft,
} = await import('../src/lib/supabase/homeDiscoveryDrafts.js');
const { loadHomeProfileState, writeConfirmedPrioritiesIfUnchanged } = await import('../src/lib/supabase/homeProfile.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);

let db;
before(() => { if (DB_TESTS_ENABLED) db = createTestDatabase(); });
after(() => db?.drop());

let seq = 0;
const as = (user) => db.clientFor(user);
async function household() {
  seq += 1;
  const user = (name) => db.createUser({ email: `${name}.p${seq}@example.com`, firstName: name });
  const people = { owner: user('owner'), coBuyer: user('cobuyer'), realtor: user('realtor'), stranger: user('stranger') };
  people.search = db.admin(`select id from public.searches where user_id = '${people.owner}'`)[0].id;
  people.strangerSearch = db.admin(`select id from public.searches where user_id = '${people.stranger}'`)[0].id;
  const invite = async (who, role) => {
    const email = db.admin(`select email from auth.users where id = '${people[who]}'`)[0].email;
    const invitation = await createInvitation(as(people.owner), people.search, people.owner, email, role);
    assert.equal((await acceptInvitation(as(people[who]), invitation.token)).success, true);
  };
  await invite('coBuyer', 'co_buyer');
  return people;
}
const stored = (search, user) => db.admin(`select priorities from public.search_member_priorities where search_id = '${search}' and user_id = '${user}'`)[0]?.priorities ?? null;
const privateOf = (search, user) => db.admin(`select important_destinations from public.home_discovery_private_context where search_id = '${search}' and user_id = '${user}'`)[0]?.important_destinations ?? null;

// The screen's services, for one participant on one search.
const servicesFor = (user, search) => {
  const client = as(user);
  return {
    load: () => loadHomeProfileState(client, search, user),
    writePriorities: ({ priorities, expectedUpdatedAt }) => writeConfirmedPrioritiesIfUnchanged(client, search, user, priorities, expectedUpdatedAt),
    saveDraft: (draft, expected) => saveHomeDiscoveryDraft(client, search, draft, expected),
    confirm: ({ reviewedRevision, confirmationId }) => confirmHomeDiscoveryDraft(client, search, user, { reviewedRevision, confirmationId }),
    confirmationStatus: (id) => homeDiscoveryConfirmationStatus(client, search, user, id),
    discardDraft: (revision) => discardProfileEditDraft(client, search, user, revision),
  };
};
const buyerDoc = () => ({ searchType: 'purchase', onboardingSearchType: 'home_buy', budget: { value: '650000', tier: 'must' } });

async function edit(user, search, ...ops) {
  const services = servicesFor(user, search);
  const state = await services.load();
  const draft = ops.reduce((d, op) => op(d), startProfileEdit(state.confirmed));
  return runProfileSave({ services, editDraft: draft, attempt: {} });
}

dbTest('essentials and collection: saved on the participant’s own row, exactly as Discovery would', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, buyerDoc());
  const result = await edit(p.owner, p.search,
    (d) => setSearchEssential(d, 'bedsMin', { value: '3', firm: true }),
    (d) => addProfilePreset(d, 'kitchen.walk-in-pantry'),
    (d) => moveCollectionItem(d, 'features:Walk-in Pantry', 'must'));
  assert.equal(result.outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  const doc = normalizePriorities(stored(p.search, p.owner));
  assert.deepEqual(doc.bedsMin, { value: '3', tier: 'must' });
  assert.equal(doc.features.tiers['Walk-in Pantry'], 'must');
  assert.equal(stored(p.search, p.coBuyer), null, 'the co-buyer’s document is never touched');
  assert.equal(db.admin(`select count(*)::int as n from public.home_discovery_drafts where search_id = '${p.search}'`)[0].n, 0, 'no draft row for a priorities edit');
});

dbTest('compare-and-swap: a stale write changes nothing; a save elsewhere is merged, not overwritten', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, buyerDoc());
  const before = await loadHomeProfileState(as(p.owner), p.search, p.owner);
  // My Search saves in between (a different preference).
  await savePriorities(as(p.owner), { id: p.search }, p.owner, { ...buyerDoc(), bathsMin: { value: '2', tier: 'important' } });
  const stale = await writeConfirmedPrioritiesIfUnchanged(as(p.owner), p.search, p.owner, { ...buyerDoc(), budget: { value: '1', tier: 'must' } }, before.updatedAt);
  assert.deepEqual(stale, { saved: false });
  assert.equal(stored(p.search, p.owner).budget.value, '650000');
  // The profile save plans again on top of it.
  const services = servicesFor(p.owner, p.search);
  const draft = setSearchEssential(startProfileEdit(before.confirmed), 'budget', { value: '700000' });
  const result = await runProfileSave({ services, editDraft: draft, attempt: {} });
  assert.equal(result.outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  const doc = stored(p.search, p.owner);
  assert.equal(doc.budget.value, '700000');
  assert.equal(doc.bathsMin.value, '2', 'the other save survives');
});

dbTest('concurrent edits: a competing change elsewhere is a conflict, and nothing is written', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, buyerDoc());
  const before = await loadHomeProfileState(as(p.owner), p.search, p.owner);
  await savePriorities(as(p.owner), { id: p.search }, p.owner, { ...buyerDoc(), budget: { value: '720000', tier: 'important' } });
  const draft = setSearchEssential(startProfileEdit(before.confirmed), 'budget', { value: '700000' });
  const result = await runProfileSave({ services: servicesFor(p.owner, p.search), editDraft: draft, attempt: {} });
  assert.equal(result.outcome, PROFILE_SAVE_OUTCOMES.CONFLICTS);
  assert.equal(stored(p.search, p.owner).budget.value, '720000');
});

dbTest('destinations: private, saved atomically through the existing confirmation', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, buyerDoc());
  const result = await edit(p.owner, p.search,
    (d) => setNeighborhoodSettings(d, ['small_town']),
    (d) => setImportantDestinations(d, [{ label: 'Work', address: '100 Main Street', maxDriveMinutes: 30 }]));
  assert.equal(result.outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.deepEqual(privateOf(p.search, p.owner), [{ label: 'Work', address: '100 Main Street', maxDriveMinutes: 30 }]);
  const doc = stored(p.search, p.owner);
  assert.deepEqual(doc.discoveryContext.neighborhoodSettings, ['small_town']);
  assert.ok(!JSON.stringify(doc).includes('100 Main Street'), 'never in the shared document');
  // Nobody else can read them: not the co-buyer, not the Realtor.
  for (const other of [p.coBuyer, p.stranger]) {
    const { data } = await as(other).from('home_discovery_private_context').select('important_destinations').eq('search_id', p.search);
    assert.deepEqual(data, []);
  }
  // Settings stay unscored.
  const home = { price: 600000 };
  assert.deepEqual(computeMatch(home, doc), computeMatch(home, { ...doc, discoveryContext: {} }));
});

dbTest('an unfinished Discovery is never replaced; other sections still save', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, buyerDoc());
  await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  await updateHomeDiscoveryDraft(as(p.owner), p.search, p.owner, (d) => setDiscoveryStep(selectPreset(d, 'lifestyle.playroom'), 3));
  const draftBefore = db.admin(`select revision, draft from public.home_discovery_drafts where search_id = '${p.search}' and user_id = '${p.owner}'`)[0];
  const blocked = await edit(p.owner, p.search, (d) => setImportantDestinations(d, [{ label: 'Gym', address: '5 Elm', maxDriveMinutes: null }]));
  assert.equal(blocked.outcome, PROFILE_SAVE_OUTCOMES.DISCOVERY_IN_PROGRESS);
  const ok = await edit(p.owner, p.search, (d) => removeCollectionItem(addProfilePreset(d, 'architectural.fireplace'), 'features:Fireplace'), (d) => setSearchEssential(d, 'budget', { value: '600000' }));
  assert.equal(ok.outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  const draftAfter = db.admin(`select status, revision, draft from public.home_discovery_drafts where search_id = '${p.search}' and user_id = '${p.owner}'`)[0];
  assert.deepEqual([draftAfter.status, draftAfter.revision], ['in_progress', draftBefore.revision]);
  assert.deepEqual(draftAfter.draft, draftBefore.draft);
  assert.equal(privateOf(p.search, p.owner), null);
});

dbTest('co-buyers are independent; a Realtor and a stranger cannot write a buyer’s preferences', async () => {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, buyerDoc());
  await savePriorities(as(p.coBuyer), { id: p.search }, p.coBuyer, { ...buyerDoc(), budget: { value: '500000', tier: 'important' } });
  const result = await edit(p.coBuyer, p.search, (d) => setSearchEssential(d, 'budget', { value: '550000' }));
  assert.equal(result.outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(stored(p.search, p.coBuyer).budget.value, '550000');
  assert.equal(stored(p.search, p.owner).budget.value, '650000', 'no blending, no cross-write');
  // A stranger (and so a Realtor, who holds no decision-maker policy) writes nothing.
  const owner = await loadHomeProfileState(as(p.owner), p.search, p.owner);
  const attack = await writeConfirmedPrioritiesIfUnchanged(as(p.stranger), p.search, p.owner, { ...buyerDoc(), budget: { value: '1', tier: 'must' } }, owner.updatedAt);
  assert.deepEqual(attack, { saved: false });
  assert.equal(stored(p.search, p.owner).budget.value, '650000');
  await assert.rejects(writeConfirmedPrioritiesIfUnchanged(as(p.stranger), p.search, p.stranger, buyerDoc(), null));
});

dbTest('search-specific: one participant’s profile in one search never reads another search', async () => {
  const p = await household();
  await savePriorities(as(p.stranger), { id: p.strangerSearch }, p.stranger, { ...buyerDoc(), budget: { value: '999999', tier: 'must' } });
  const state = await loadHomeProfileState(as(p.owner), p.strangerSearch, p.stranger);
  assert.equal(state.confirmed, null, 'RLS returns nothing of another search');
  const own = await loadHomeProfileState(as(p.stranger), p.strangerSearch, p.stranger);
  assert.equal(homeProfileView(own.confirmed, own.privateContext).essentials[0].display, '$999,999');
});

/* ------------------- private destinations: two devices, failures ------------------- */

const WORK = { label: 'Work', address: '200 Main Street', maxDriveMinutes: 30 };
const FAMILY = { label: 'Family', address: 'Maple Grove', maxDriveMinutes: 20 };
const GYM = { label: 'Gym', address: '5 Elm Road', maxDriveMinutes: null };
const SCHOOL = { label: 'School', address: '12 Oak Lane', maxDriveMinutes: 15 };
const labelsOf = (list) => (list || []).map((entry) => entry.label);
const draftRow = (search, user) => db.admin(`select status, revision, draft from public.home_discovery_drafts where search_id = '${search}' and user_id = '${user}'`)[0] || null;
const confirmations = (search, user) => db.admin(`select confirmation_id from public.home_discovery_drafts where search_id = '${search}' and user_id = '${user}'`)[0]?.confirmation_id ?? null;

// A buyer with two confirmed destinations, saved through the real path.
async function buyerWithDestinations() {
  const p = await household();
  await savePriorities(as(p.owner), { id: p.search }, p.owner, buyerDoc());
  const result = await edit(p.owner, p.search, (d) => setImportantDestinations(d, [WORK, FAMILY]));
  assert.equal(result.outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  return p;
}
// One device of the buyer: its own client, its own edit from what it loaded.
async function device(p, change, wrap = (services) => services) {
  const services = wrap(servicesFor(p.owner, p.search));
  const state = await services.load();
  const draft = change(startProfileEdit(state.confirmed));
  return { services, draft, attempt: {}, basePrivate: state.privateContext };
}
const saveOn = (d) => runProfileSave({ services: d.services, editDraft: d.draft, attempt: d.attempt, basePrivate: d.basePrivate });
const destinationsTo = (list) => (d) => setImportantDestinations(d, list);

dbTest('two devices add different destinations: both kept', async () => {
  const p = await buyerWithDestinations();
  const a = await device(p, destinationsTo([WORK, FAMILY, SCHOOL]));
  const b = await device(p, destinationsTo([WORK, FAMILY, GYM]));
  assert.equal((await saveOn(b)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal((await saveOn(a)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.deepEqual(labelsOf(privateOf(p.search, p.owner)), ['Work', 'Family', 'Gym', 'School']);
});

dbTest('two devices confirm at the same moment: the draft revision serialises them; nothing is overwritten', async () => {
  const p = await buyerWithDestinations();
  const b = await device(p, destinationsTo([WORK, FAMILY, GYM]));
  // A's confirmation is held until B has saved and confirmed in between.
  const a = await device(p, destinationsTo([WORK, FAMILY, SCHOOL]), (services) => {
    let once = true;
    return { ...services, confirm: async (args) => { if (once) { once = false; assert.equal((await saveOn(b)).outcome, PROFILE_SAVE_OUTCOMES.SAVED); } return services.confirm(args); } };
  });
  assert.equal((await saveOn(a)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.deepEqual(labelsOf(privateOf(p.search, p.owner)), ['Work', 'Family', 'Gym', 'School']);
  assert.ok(!JSON.stringify(stored(p.search, p.owner)).includes('Oak Lane'), 'never in the shared document');
});

dbTest('two devices edit the same destination: a conflict; nothing written until the buyer chooses', async () => {
  const p = await buyerWithDestinations();
  const a = await device(p, destinationsTo([{ ...WORK, maxDriveMinutes: 45 }, FAMILY]));
  const b = await device(p, destinationsTo([{ ...WORK, maxDriveMinutes: 60 }, FAMILY]));
  await saveOn(b);
  const result = await saveOn(a);
  assert.equal(result.outcome, PROFILE_SAVE_OUTCOMES.CONFLICTS);
  assert.deepEqual([result.conflicts[0].type, result.conflicts[0].current.maxDriveMinutes, result.conflicts[0].discovery.maxDriveMinutes], ['destination', 60, 45]);
  assert.equal(privateOf(p.search, p.owner)[0].maxDriveMinutes, 60);
  const latest = await a.services.load();
  a.draft = setImportantDestinations(a.draft, applyDestinationChoices(result.destinationMerge.slots, { [result.conflicts[0].id]: 'use_discovery' }));
  a.basePrivate = latest.privateContext;
  assert.equal((await saveOn(a)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(privateOf(p.search, p.owner)[0].maxDriveMinutes, 45);
});

dbTest('one device removes a destination while another edits it: a conflict, the edit not lost', async () => {
  const p = await buyerWithDestinations();
  const a = await device(p, destinationsTo([FAMILY]));
  const b = await device(p, destinationsTo([{ ...WORK, address: '210 Main Street' }, FAMILY]));
  await saveOn(b);
  const result = await saveOn(a);
  assert.equal(result.outcome, PROFILE_SAVE_OUTCOMES.CONFLICTS);
  assert.equal(result.conflicts[0].discovery, null);
  assert.equal(privateOf(p.search, p.owner)[0].address, '210 Main Street');
});

dbTest('an essentials edit while destinations change elsewhere: saved; the other device’s destinations kept', async () => {
  const p = await buyerWithDestinations();
  const a = await device(p, (d) => setSearchEssential(d, 'budget', { value: '700000' }));
  const b = await device(p, destinationsTo([WORK, FAMILY, GYM]));
  await saveOn(b);
  const before = confirmations(p.search, p.owner);
  assert.equal((await saveOn(a)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(stored(p.search, p.owner).budget.value, '700000');
  assert.deepEqual(labelsOf(privateOf(p.search, p.owner)), ['Work', 'Family', 'Gym']);
  assert.equal(confirmations(p.search, p.owner), before, 'no confirmation ran');
});

dbTest('a failed confirmation, then Cancel: no unfinished draft is left; Discovery starts fresh', async () => {
  const p = await buyerWithDestinations();
  const a = await device(p, destinationsTo([WORK]), (services) => ({ ...services, confirm: async () => { throw new TypeError('Failed to fetch'); } }));
  assert.equal((await saveOn(a)).outcome, PROFILE_SAVE_OUTCOMES.FAILED);
  const left = draftRow(p.search, p.owner);
  assert.equal(left.status, 'in_progress');
  assert.equal(isProfileEditDraft(left.draft), true, 'marked as this profile edit’s');
  assert.equal(hasUnfinishedDiscovery((await a.services.load()).discovery), false, 'never shown as an unfinished Discovery');
  const settled = await settleProfileEditOnCancel({ services: a.services, editDraft: a.draft, attempt: a.attempt, basePrivate: a.basePrivate });
  assert.equal(settled.status, 'discarded');
  assert.equal(draftRow(p.search, p.owner), null, 'removed');
  assert.deepEqual(labelsOf(privateOf(p.search, p.owner)), ['Work', 'Family'], 'nothing saved');
});

dbTest('a leftover profile draft (tab closed) is never resumed as a Discovery, nor edited by one', async () => {
  const p = await buyerWithDestinations();
  const a = await device(p, destinationsTo([WORK]), (services) => ({ ...services, confirm: async () => { throw new TypeError('Failed to fetch'); } }));
  await saveOn(a);
  await assert.rejects(updateHomeDiscoveryDraft(as(p.owner), p.search, p.owner, (d) => selectPreset(d, 'lifestyle.playroom')), /no Discovery in progress/);
  const opened = await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  assert.equal(isProfileEditDraft(opened.draft), false, 'a fresh round from the confirmed document');
  assert.deepEqual(opened.draft.location.importantDestinations, undefined, 'the abandoned destination edit is not carried in');
  assert.deepEqual(labelsOf(privateOf(p.search, p.owner)), ['Work', 'Family']);
});

dbTest('a lost draft-save answer: recognised as this edit’s draft and confirmed once', async () => {
  const p = await buyerWithDestinations();
  let saves = 0;
  const a = await device(p, destinationsTo([WORK, FAMILY, SCHOOL]), (services) => ({
    ...services,
    saveDraft: async (...args) => { saves += 1; const result = await services.saveDraft(...args); if (saves === 1) throw new TypeError('Failed to fetch (response lost)'); return result; },
  }));
  const revision = draftRow(p.search, p.owner).revision;
  assert.equal((await saveOn(a)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(saves, 1, 'the draft was not saved twice');
  assert.equal(draftRow(p.search, p.owner).revision, revision + 2, 'one draft save and one confirmation');
  assert.deepEqual(labelsOf(privateOf(p.search, p.owner)), ['Work', 'Family', 'School']);
});

dbTest('a lost confirmation answer: recovered; the confirmation ran once', async () => {
  const p = await buyerWithDestinations();
  let confirms = 0;
  const a = await device(p, destinationsTo([WORK, FAMILY, SCHOOL]), (services) => ({
    ...services,
    confirm: async (args) => { confirms += 1; await services.confirm(args); throw new TypeError('Failed to fetch (response lost)'); },
  }));
  const result = await saveOn(a);
  assert.deepEqual([result.outcome, result.recovered], [PROFILE_SAVE_OUTCOMES.SAVED, true]);
  assert.equal(confirms, 1);
  const revision = draftRow(p.search, p.owner).revision;
  assert.equal((await saveOn(a)).outcome, PROFILE_SAVE_OUTCOMES.SAVED, 'a retry is a no-op');
  assert.equal(confirms, 1);
  assert.equal(draftRow(p.search, p.owner).revision, revision);
});

dbTest('a lost confirmation answer with no way to check: "unknown"; Cancel does not claim anything was discarded', async () => {
  const p = await buyerWithDestinations();
  let statusDown = true;
  const a = await device(p, destinationsTo([WORK, FAMILY, SCHOOL]), (services) => ({
    ...services,
    confirm: async (args) => { await services.confirm(args); throw new TypeError('Failed to fetch (response lost)'); },
    confirmationStatus: async (id) => { if (statusDown) throw new TypeError('Failed to fetch'); return services.confirmationStatus(id); },
  }));
  // The status check fails, and so does the next load.
  const original = a.services.load;
  let loads = 0;
  a.services.load = async () => { loads += 1; if (loads > 1 && statusDown) throw new TypeError('Failed to fetch'); return original(); };
  assert.equal((await saveOn(a)).outcome, PROFILE_SAVE_OUTCOMES.UNKNOWN);
  assert.equal((await settleProfileEditOnCancel({ services: a.services, editDraft: a.draft, attempt: a.attempt, basePrivate: a.basePrivate })).status, 'unknown');
  statusDown = false;
  assert.equal((await settleProfileEditOnCancel({ services: a.services, editDraft: a.draft, attempt: a.attempt, basePrivate: a.basePrivate })).status, 'saved');
  assert.deepEqual(labelsOf(privateOf(p.search, p.owner)), ['Work', 'Family', 'School']);
});

dbTest('a genuine Discovery draft is never overwritten, removed or mistaken for a profile edit', async () => {
  const p = await buyerWithDestinations();
  await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  await updateHomeDiscoveryDraft(as(p.owner), p.search, p.owner, (d) => setImportantDestinations(d, [WORK]));
  const genuine = draftRow(p.search, p.owner);
  assert.equal(discoveryDraftKind({ status: genuine.status, draft: genuine.draft }), 'discovery');
  // A profile edit with exactly the same destinations as the genuine draft.
  const a = await device(p, destinationsTo([WORK]));
  assert.equal((await saveOn(a)).outcome, PROFILE_SAVE_OUTCOMES.DISCOVERY_IN_PROGRESS);
  assert.equal((await settleProfileEditOnCancel({ services: a.services, editDraft: a.draft, attempt: a.attempt, basePrivate: a.basePrivate })).status, 'discarded');
  // Removal is refused at any other revision, and a genuine draft is never at the profile's.
  assert.equal(await discardProfileEditDraft(as(p.owner), p.search, p.owner, genuine.revision - 1), false);
  assert.deepEqual(draftRow(p.search, p.owner), genuine);
  assert.deepEqual(labelsOf(privateOf(p.search, p.owner)), ['Work', 'Family']);
});

dbTest('discardProfileEditDraft removes only the caller’s own row', async () => {
  const p = await buyerWithDestinations();
  const a = await device(p, destinationsTo([WORK]), (services) => ({ ...services, confirm: async () => { throw new TypeError('Failed to fetch'); } }));
  await saveOn(a);
  const row = draftRow(p.search, p.owner);
  assert.equal(await discardProfileEditDraft(as(p.coBuyer), p.search, p.owner, row.revision), false, 'RLS: never someone else’s');
  assert.equal(await discardProfileEditDraft(as(p.stranger), p.search, p.owner, row.revision), false);
  assert.deepEqual(draftRow(p.search, p.owner), row);
});
