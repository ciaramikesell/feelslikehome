// Home Discovery V9 — Work package B: the three-step journey against a real
// Postgres (docs/database-tests.md, docs/home-discovery-v9/work-package-b.md).
// The draft built step by step is saved, reviewed and confirmed through the
// same functions the screens use; neighborhood settings land as unscored
// context; destinations stay private; the approved budget conflict resolves
// either way; an already-onboarded co-buyer completes their own setup on a
// shared search. Skips unless FLH_TEST_PGHOST is set.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';
import { computeMatch } from '../src/lib/matching.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';
import {
  addCustomFeature, moveCollectionItem, relaxFirmRequirement, removeCollectionItem, selectPreset, setAmenitiesNoPreference,
  setDiscoveryStep, setImportantDestinations, setNearbyAmenities, setNeighborhoodSettings, setSearchEssential, undoCollectionRemoval,
} from '../src/lib/homeDiscoveryDraft.js';
import { amenityForText } from '../src/lib/homeDiscoveryFlow.js';
import { CONFIRMATION_OUTCOMES, runDiscoveryConfirmation } from '../src/lib/homeDiscoveryConfirmation.js';

register('./support/aliasHooks.mjs', import.meta.url);
const { acceptInvitation, createInvitation, needsSharedSearchSetup, resolvePriorities, savePriorities } = await import('../src/lib/supabase/collaboration.js');
const {
  confirmHomeDiscoveryDraft, CONFLICTS_UNRESOLVED, homeDiscoveryConfirmationStatus, loadPrivateDiscoveryContext, openHomeDiscoveryDraft, resolveHomeDiscoveryConflict,
  reviewHomeDiscoveryConfirmation, updateHomeDiscoveryDraft,
} = await import('../src/lib/supabase/homeDiscoveryDrafts.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);

let db;
before(() => { if (DB_TESTS_ENABLED) db = createTestDatabase(); });
after(() => db?.drop());

let seq = 0;
const as = (user) => db.clientFor(user);
async function household({ coBuyerOnboarded = false } = {}) {
  seq += 1;
  const user = (name) => db.createUser({ email: `${name}.j${seq}@example.com`, firstName: name });
  const people = { owner: user('owner'), coBuyer: user('cobuyer') };
  people.search = db.admin(`select id from public.searches where user_id = '${people.owner}'`)[0].id;
  if (coBuyerOnboarded) db.exec(`update public.profiles set onboarding_complete = true where id = '${people.coBuyer}'`);
  const email = db.admin(`select email from auth.users where id = '${people.coBuyer}'`)[0].email;
  const invitation = await createInvitation(as(people.owner), people.search, people.owner, email, 'co_buyer');
  assert.equal((await acceptInvitation(as(people.coBuyer), invitation.token)).success, true);
  return people;
}
const storedPriorities = (search, user) => db.admin(`select priorities from public.search_member_priorities where search_id = '${search}' and user_id = '${user}'`)[0]?.priorities ?? null;
const storedStatus = (search, user) => db.admin(`select status from public.home_discovery_drafts where search_id = '${search}' and user_id = '${user}'`)[0]?.status ?? null;
const tiersOf = (priorities, category) => normalizePriorities(priorities)[category].tiers;
const run = async (client, search, user, ops) => { for (const op of ops) await updateHomeDiscoveryDraft(client, search, user, op); };

// The steps, as the screens apply them.
const JOURNEY = [
  (d) => setDiscoveryStep(d, 1),
  (d) => setSearchEssential(d, 'budget', { value: '650000', firm: true }),
  (d) => setSearchEssential(d, 'bedsMin', { value: '3' }),
  (d) => setSearchEssential(d, 'garageSpacesMin', { value: '2' }),
  (d) => setDiscoveryStep(d, 1),
  (d) => setNeighborhoodSettings(d, ['small_town', 'rural']),
  (d) => setAmenitiesNoPreference(d, true),
  (d) => setNearbyAmenities(d, [{ key: 'parks_trails', label: 'Parks and walking trails' }, amenityForText('A good bakery').amenity]),
  (d) => setImportantDestinations(d, [{ label: 'Work', address: '100 Main Street, Springfield', maxDriveMinutes: 30 }]),
  (d) => setDiscoveryStep(d, 2),
  (d) => selectPreset(d, 'kitchen.countertop-seating'),
  (d) => selectPreset(d, 'kitchen.walk-in-pantry'),
  (d) => moveCollectionItem(d, 'features:Walk-in Pantry', 'must'),
  (d) => addCustomFeature(d, 'Coffee bar'),
  (d) => addCustomFeature(d, 'coffee  BAR'),
  (d) => moveCollectionItem(d, 'features:Coffee bar', 'nice'),
  (d) => setDiscoveryStep(d, 2),
  (d) => selectPreset(d, 'additional.attached-garage'),
  (d) => selectPreset(d, 'additional.detached-garage'),
  (d) => selectPreset(d, 'functionality.single-floor-living'),
  (d) => setDiscoveryStep(d, 3, 'dealbreakers'),
  (d) => selectPreset(d, 'outdoor.patio-deck'),
  (d) => selectPreset(d, 'architectural.fireplace'),
  (d) => removeCollectionItem(d, 'features:Fireplace'),
  (d) => undoCollectionRemoval(d, 'features:Fireplace'),
  (d) => selectPreset(d, 'outdoor.swimming-pool'),
  (d) => removeCollectionItem(d, 'exterior:Pool'),
  (d) => setDiscoveryStep(d, 3, 'review'),
];

dbTest('new buyer: the three-step journey confirms once, exactly as reviewed', async () => {
  const p = await household();
  const client = as(p.owner);
  await openHomeDiscoveryDraft(client, p.search, p.owner);
  await run(client, p.search, p.owner, JOURNEY);
  const before = storedPriorities(p.search, p.owner);
  const review = await reviewHomeDiscoveryConfirmation(client, p.search, p.owner);
  assert.deepEqual(review.conflicts, []);
  assert.deepEqual(storedPriorities(p.search, p.owner), before, 'reviewing writes nothing');

  const confirmationId = randomUUID();
  const done = await confirmHomeDiscoveryDraft(client, p.search, p.owner, { reviewedRevision: review.reviewedRevision, confirmationId });
  assert.equal(done.outcome, 'confirmed');
  const confirmed = storedPriorities(p.search, p.owner);
  const features = tiersOf(confirmed, 'features');
  const exterior = tiersOf(confirmed, 'exterior');
  // Unsorted Fresh Picks → Important; sorted levels kept; custom wording kept once.
  assert.equal(features['Countertop Seating'], 'important');
  assert.equal(features['Walk-in Pantry'], 'must');
  assert.equal(features['Coffee bar'], 'nice');
  assert.equal(Object.keys(features).filter((label) => /coffee bar/i.test(label)).length, 1);
  assert.equal(features.Fireplace, 'important', 'undone removal is back');
  assert.equal(exterior.Pool, undefined, 'a removed pick is not a dislike');
  // Garage: one criterion, either type; capacity a separate essential.
  assert.equal(confirmed.exterior.garagePreference, 'any');
  assert.equal(String(confirmed.garageSpacesMin.value), '2');
  assert.deepEqual([confirmed.budget.value, confirmed.budget.tier], ['650000', 'must']);
  // Location: settings and amenities as context; the destination private.
  assert.deepEqual(confirmed.discoveryContext.neighborhoodSettings, ['small_town', 'rural']);
  assert.deepEqual(confirmed.discoveryContext.nearbyAmenities.map((entry) => entry.label), ['Parks and walking trails', 'A good bakery']);
  assert.ok(!JSON.stringify(confirmed).includes('Main Street'));
  const own = await loadPrivateDiscoveryContext(client, p.search, p.owner);
  assert.equal(own.importantDestinations[0].label, 'Work');
  assert.equal((await loadPrivateDiscoveryContext(as(p.coBuyer), p.search, p.owner))?.importantDestinations?.length ?? 0, 0, 'the co-buyer cannot read it');
  // Settings never change Match.
  const home = { price: 600000, beds: 3, garage_spaces: 2, garage_type: 'detached' };
  const withoutContext = { ...confirmed, discoveryContext: {} };
  assert.deepEqual(computeMatch(home, normalizePriorities(confirmed)), computeMatch(home, normalizePriorities(withoutContext)));

  // A retry with the same id (a lost response) is a no-op; the draft is closed.
  const again = await confirmHomeDiscoveryDraft(client, p.search, p.owner, { reviewedRevision: review.reviewedRevision, confirmationId });
  assert.notEqual(again.outcome, 'confirmed');
  assert.deepEqual(storedPriorities(p.search, p.owner), confirmed);
  assert.equal(storedStatus(p.search, p.owner), 'confirmed');
});

dbTest('returning buyer: the approved budget conflict is resolved by the buyer, never silently', async () => {
  const p = await household();
  const client = as(p.owner);
  let start = normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });
  start = addCriterion(start, { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, 'must');
  await savePriorities(client, { id: p.search }, p.owner, { ...start, budget: { value: '600000', tier: 'must' } });
  await openHomeDiscoveryDraft(client, p.search, p.owner);
  await run(client, p.search, p.owner, [
    (d) => setSearchEssential(d, 'budget', { value: '700000' }),
    (d) => relaxFirmRequirement(d, 'budget'),
    (d) => selectPreset(d, 'outdoor.patio-deck'),
  ]);
  // Meanwhile, My Search changes the budget to $650,000.
  await savePriorities(as(p.owner), { id: p.search }, p.owner, { ...start, budget: { value: '650000', tier: 'must' } });
  const meanwhile = storedPriorities(p.search, p.owner);

  const review = await reviewHomeDiscoveryConfirmation(client, p.search, p.owner);
  assert.equal(review.conflicts.length, 1);
  assert.deepEqual(review.conflicts[0].current, { value: '650000', tier: 'must' });
  assert.deepEqual(review.conflicts[0].discovery, { value: '700000', tier: 'important' });
  await assert.rejects(
    confirmHomeDiscoveryDraft(client, p.search, p.owner, { reviewedRevision: review.reviewedRevision, confirmationId: randomUUID() }),
    (error) => error.code === CONFLICTS_UNRESOLVED,
  );
  assert.deepEqual(storedPriorities(p.search, p.owner), meanwhile, 'nothing written while unresolved');

  await resolveHomeDiscoveryConflict(client, p.search, p.owner, review.conflicts[0].id, 'keep_current');
  const after = await reviewHomeDiscoveryConfirmation(client, p.search, p.owner);
  assert.deepEqual(after.conflicts, []);
  await confirmHomeDiscoveryDraft(client, p.search, p.owner, { reviewedRevision: after.reviewedRevision, confirmationId: randomUUID() });
  const confirmed = storedPriorities(p.search, p.owner);
  assert.deepEqual([confirmed.budget.value, confirmed.budget.tier], ['650000', 'must']);
  assert.equal(tiersOf(confirmed, 'features').Fireplace, 'must', 'confirmed levels preserved');
  assert.equal(tiersOf(confirmed, 'exterior')['Patio / deck'], 'important');
});

dbTest('an already-onboarded co-buyer completes their own setup on the shared search through Discovery', async () => {
  const p = await household({ coBuyerOnboarded: true });
  const coBuyer = as(p.coBuyer);
  const search = { id: p.search, user_id: p.owner };
  assert.equal(await needsSharedSearchSetup(coBuyer, p.coBuyer, search, false), true);
  // The owner has a private destination; it is never visible to the co-buyer.
  await openHomeDiscoveryDraft(as(p.owner), p.search, p.owner);
  await run(as(p.owner), p.search, p.owner, [(d) => setImportantDestinations(d, [{ label: 'Owner work', address: '9 Private Lane', maxDriveMinutes: 20 }])]);
  const ownerReview = await reviewHomeDiscoveryConfirmation(as(p.owner), p.search, p.owner);
  await confirmHomeDiscoveryDraft(as(p.owner), p.search, p.owner, { reviewedRevision: ownerReview.reviewedRevision, confirmationId: randomUUID() });
  const ownerBefore = storedPriorities(p.search, p.owner);

  const opened = await openHomeDiscoveryDraft(coBuyer, p.search, p.coBuyer);
  assert.ok(!JSON.stringify(opened).includes('Private Lane'));
  await run(coBuyer, p.search, p.coBuyer, [(d) => selectPreset(d, 'kitchen.eat-in-kitchen'), (d) => setNeighborhoodSettings(d, ['urban'])]);
  const review = await reviewHomeDiscoveryConfirmation(coBuyer, p.search, p.coBuyer);
  await confirmHomeDiscoveryDraft(coBuyer, p.search, p.coBuyer, { reviewedRevision: review.reviewedRevision, confirmationId: randomUUID() });

  assert.equal(await needsSharedSearchSetup(coBuyer, p.coBuyer, search, false), false, 'setup is complete');
  const own = await resolvePriorities(coBuyer, search, p.coBuyer);
  assert.deepEqual(normalizePriorities(own).discoveryContext?.neighborhoodSettings, ['urban']);
  assert.deepEqual(storedPriorities(p.search, p.owner), ownerBefore, 'the owner is untouched');
  assert.equal((await loadPrivateDiscoveryContext(coBuyer, p.search, p.owner))?.importantDestinations?.length ?? 0, 0);
});

// The browser's services against the real database (as discoveryServices
// builds them), with a network that can drop a response after the database
// has committed, or be down for reads.
function browserServices(client, search, user) {
  const net = { loseNextConfirmResponse: false, down: false, calls: { review: 0, confirm: 0, status: 0 } };
  const offline = () => { if (net.down) throw new TypeError('Failed to fetch'); };
  net.services = {
    async review() { net.calls.review += 1; offline(); return reviewHomeDiscoveryConfirmation(client, search, user); },
    async confirm(args) {
      net.calls.confirm += 1; offline();
      const result = await confirmHomeDiscoveryDraft(client, search, user, args);
      if (net.loseNextConfirmResponse) { net.loseNextConfirmResponse = false; net.down = true; throw new TypeError('Failed to fetch'); }
      return result;
    },
    async confirmationStatus(id) { net.calls.status += 1; offline(); return homeDiscoveryConfirmationStatus(client, search, user, id); },
  };
  return net;
}
const confirmationRow = (search, user) => db.admin(`select status, revision, confirmation_id, confirmed_at from public.home_discovery_drafts where search_id = '${search}' and user_id = '${user}'`)[0];
const priorityUpdatedAt = (search, user) => db.admin(`select updated_at from public.search_member_priorities where search_id = '${search}' and user_id = '${user}'`)[0]?.updated_at ?? null;

dbTest('lost response: the database confirms, the response never arrives, and the retry recovers without a second write', async () => {
  const p = await household();
  const client = as(p.owner);
  await openHomeDiscoveryDraft(client, p.search, p.owner);
  await run(client, p.search, p.owner, [(d) => selectPreset(d, 'kitchen.walk-in-pantry'), (d) => setSearchEssential(d, 'budget', { value: '650000', firm: true })]);
  const net = browserServices(client, p.search, p.owner);
  const attempt = {};

  // Attempt 1: the commit happens, then the connection drops (status reads fail too).
  net.loseNextConfirmResponse = true;
  const first = await runDiscoveryConfirmation({ services: net.services, flush: async () => true, attempt });
  assert.equal(first.outcome, CONFIRMATION_OUTCOMES.UNKNOWN, 'not "nothing changed", not a false success');
  const committed = confirmationRow(p.search, p.owner);
  assert.equal(committed.status, 'confirmed');
  assert.equal(committed.confirmation_id, attempt.id);
  const confirmedDoc = storedPriorities(p.search, p.owner);
  const confirmedStamp = priorityUpdatedAt(p.search, p.owner);
  assert.ok(confirmedStamp, 'the preferences row has a write timestamp');
  assert.equal(tiersOf(confirmedDoc, 'features')['Walk-in Pantry'], 'important');

  // The connection is back. Reviewing the closed draft — what the browser did
  // before this fix — is refused.
  net.down = false;
  await assert.rejects(reviewHomeDiscoveryConfirmation(client, p.search, p.owner));

  // Attempt 2: the retry finds its own confirmation and stops there.
  const before = { ...net.calls };
  const retry = await runDiscoveryConfirmation({ services: net.services, flush: async () => { throw new Error('must not save a closed draft'); }, attempt });
  assert.deepEqual(retry, { outcome: CONFIRMATION_OUTCOMES.CONFIRMED, recovered: true });
  assert.equal(net.calls.review, before.review, 'no review');
  assert.equal(net.calls.confirm, before.confirm, 'no second confirmation call');
  assert.deepEqual(confirmationRow(p.search, p.owner), committed, 'the draft row is unchanged');
  assert.deepEqual(storedPriorities(p.search, p.owner), confirmedDoc);
  assert.equal(priorityUpdatedAt(p.search, p.owner), confirmedStamp, 'preferences were written once');
});

dbTest('a genuinely failed confirmation leaves everything as it was, and the retry confirms once', async () => {
  const p = await household();
  const client = as(p.owner);
  await openHomeDiscoveryDraft(client, p.search, p.owner);
  await run(client, p.search, p.owner, [(d) => selectPreset(d, 'outdoor.patio-deck')]);
  const before = storedPriorities(p.search, p.owner);
  const net = browserServices(client, p.search, p.owner);
  const attempt = {};
  // The request never reaches the database.
  const realConfirm = net.services.confirm;
  net.services.confirm = async () => { throw new TypeError('Failed to fetch'); };
  const first = await runDiscoveryConfirmation({ services: net.services, flush: async () => true, attempt });
  assert.equal(first.outcome, CONFIRMATION_OUTCOMES.FAILED);
  assert.equal(confirmationRow(p.search, p.owner).status, 'in_progress');
  assert.deepEqual(storedPriorities(p.search, p.owner), before);
  const firstId = attempt.id;
  net.services.confirm = realConfirm;
  const retry = await runDiscoveryConfirmation({ services: net.services, flush: async () => true, attempt });
  assert.equal(retry.outcome, CONFIRMATION_OUTCOMES.CONFIRMED);
  assert.equal(attempt.id, firstId);
  assert.equal(confirmationRow(p.search, p.owner).confirmation_id, firstId);
});
