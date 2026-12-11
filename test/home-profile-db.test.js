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
import { PROFILE_SAVE_OUTCOMES, addProfilePreset, homeProfileView, runProfileSave, startProfileEdit } from '../src/lib/homeProfile.js';

register('./support/aliasHooks.mjs', import.meta.url);
const { acceptInvitation, createInvitation, savePriorities } = await import('../src/lib/supabase/collaboration.js');
const {
  confirmHomeDiscoveryDraft, homeDiscoveryConfirmationStatus, openHomeDiscoveryDraft, saveHomeDiscoveryDraft, updateHomeDiscoveryDraft,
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
