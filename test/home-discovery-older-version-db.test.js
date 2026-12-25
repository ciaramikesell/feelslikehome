// After a VNext confirmation, going back to the older (V9) Discovery or Home
// Profile and editing personal places keeps every confirmed VNext preference,
// its level, the private Your Life answers and the saved Home Personality.
// Only what the person changes, changes.
// (docs/home-discovery-vnext/foundations.md; the draft version guard lets a
// CONFIRMED version 4 draft be replaced, and this is why that is safe.)
// Skips unless FLH_TEST_PGHOST is set (docs/database-tests.md).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';
import { VNEXT_ABSENCES, VNEXT_FEATURES, VNEXT_LIFESTYLE } from '../src/lib/homeDiscoveryVNextCatalog.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';
import { moveCollectionItem, removeCollectionItem, setImportantDestinations, setSearchEssential } from '../src/lib/homeDiscoveryDraft.js';
import { PROFILE_SAVE_OUTCOMES, runProfileSave, startProfileEdit } from '../src/lib/homeProfile.js';

register('./support/aliasHooks.mjs', import.meta.url);
const D = await import('../src/lib/supabase/homeDiscoveryDrafts.js');
const { loadHomeProfileState, writeConfirmedPrioritiesIfUnchanged } = await import('../src/lib/supabase/homeProfile.js');
const { loadHomeVision } = await import('../src/lib/supabase/homeVision.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
let db;
before(() => { if (DB_TESTS_ENABLED) db = createTestDatabase(); });
after(() => db?.drop());

const LEVELS = ['must', 'important', 'nice'];
const split = (key) => [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
const PREFERENCES = [...VNEXT_FEATURES, ...VNEXT_ABSENCES].map((entry, i) => ({ key: entry.key, tier: LEVELS[i % 3] }));
const confirmedDocument = () => ({
  ...PREFERENCES.reduce((doc, { key, tier }) => {
    const [categoryKey, label] = split(key);
    return addCriterion(doc, { categoryKey, label, kind: 'check' }, tier);
  }, addCriterion(normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' }), { categoryKey: 'features', label: 'Reading nook', kind: 'check', source: 'custom' }, 'nice')),
  budget: { value: '650000', tier: 'must' }, bedsMin: { value: '3', tier: 'important' }, bathsMin: { value: '2', tier: 'nice' },
});
const WORK = { label: 'Work', address: '1 Main St, Detroit, MI', maxDriveMinutes: 30 };
const SCHOOL = { label: 'School', address: '9 Oak Ave, Ferndale, MI', maxDriveMinutes: null };
const VISION = {
  lifestyle: VNEXT_LIFESTYLE.map((entry) => entry.id), path: 'full',
  personality: { key: 'garden-keeper', themes: ['outdoors', 'retreat'], mentions: ['gardening'], ruleVersion: 1 },
};

let seq = 0;
async function confirmedInVNext() {
  seq += 1;
  const user = db.createUser({ email: `older.${seq}@example.com`, firstName: 'Buyer' });
  const search = db.admin(`select id from public.searches where user_id = '${user}'`)[0].id;
  const client = db.clientFor(user);
  assert.equal((await client.rpc('save_home_discovery_draft', { p_search_id: search, p_expected_revision: 0, p_draft: { version: 4, path: 'full', lifestyle: VISION.lifestyle } })).error, null);
  const { data, error } = await client.rpc('confirm_home_discovery_vnext', { p_search_id: search, p_draft_revision: 1, p_confirmation_id: randomUUID(), p_expected_priorities: null, p_priorities: confirmedDocument(),
    p_private_context: { importantDestinations: [WORK] }, p_vision_revision: 0, p_vision: VISION });
  assert.equal(error, null, error?.message);
  assert.equal(data[0].outcome, 'confirmed');
  return { user, search, client, args: [client, search, user] };
}
const documentOf = (p) => db.admin(`select priorities from public.search_member_priorities where search_id = '${p.search}' and user_id = '${p.user}'`)[0].priorities;
// Every private value except the places, exactly as stored (revision and calculated date too).
const visionOf = (p) => db.admin(`select lifestyle_answers, discovery_path, home_personality, personality_calculated_at, vision_revision from public.home_discovery_private_context where search_id = '${p.search}' and user_id = '${p.user}'`)[0];
const placesOf = (p) => db.admin(`select important_destinations from public.home_discovery_private_context where user_id = '${p.user}'`)[0].important_destinations;
const levels = (doc) => Object.fromEntries(PREFERENCES.map(({ key }) => { const [categoryKey, label] = split(key); return [key, doc[categoryKey]?.tiers?.[label] ?? null]; }));

// The two older ways to edit places, as the live screens do it.
const routes = {
  async 'older Discovery'(p, ...operations) {
    await D.openHomeDiscoveryDraft(...p.args);
    for (const operation of operations) await D.updateHomeDiscoveryDraft(...p.args, operation);
    const review = await D.reviewHomeDiscoveryConfirmation(...p.args);
    assert.deepEqual(review.conflicts, []);
    assert.equal((await D.confirmHomeDiscoveryDraft(...p.args, { reviewedRevision: review.reviewedRevision, confirmationId: randomUUID() })).outcome, 'confirmed');
    return review.changes;
  },
  async 'Home Profile'(p, ...operations) {
    const services = {
      load: () => loadHomeProfileState(...p.args),
      writePriorities: ({ priorities, expectedUpdatedAt }) => writeConfirmedPrioritiesIfUnchanged(...p.args, priorities, expectedUpdatedAt),
      saveDraft: (draft, expected) => D.saveHomeDiscoveryDraft(p.client, p.search, draft, expected),
      confirm: (args) => D.confirmHomeDiscoveryDraft(...p.args, args),
      confirmationStatus: (id) => D.homeDiscoveryConfirmationStatus(...p.args, id),
    };
    const editDraft = operations.reduce((draft, operation) => operation(draft), startProfileEdit((await services.load()).confirmed));
    assert.equal((await runProfileSave({ services, editDraft, attempt: {} })).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
    return null;
  },
};

for (const [name, edit] of Object.entries(routes)) {
  dbTest(`${name}: editing places after a VNext confirmation keeps every preference, level, answer and the Home Personality`, async () => {
    const p = await confirmedInVNext();
    const [doc, vision] = [documentOf(p), visionOf(p)];
    assert.deepEqual(levels(doc), Object.fromEntries(PREFERENCES.map(({ key, tier }) => [key, tier])), 'all 38 were confirmed at their levels');
    assert.equal(vision.lifestyle_answers.length, 20);
    assert.equal(vision.home_personality.key, 'garden-keeper');
    // Add a place, change one, then remove them all: three separate rounds.
    for (const places of [[WORK, SCHOOL], [{ ...WORK, maxDriveMinutes: 45 }, SCHOOL], []]) {
      const changes = await edit(p, (draft) => setImportantDestinations(draft, places));
      if (changes) assert.deepEqual(changes.filter((change) => change.type !== 'destinations' && change.key !== 'importantDestinations'), [], 'the review lists no preference change');
      assert.deepEqual(placesOf(p).map((place) => [place.label, place.maxDriveMinutes]), places.map((place) => [place.label, place.maxDriveMinutes]));
      assert.deepEqual(documentOf(p), doc, 'the whole confirmed document, unchanged');
      assert.deepEqual(visionOf(p), vision, 'answers, path, personality, its date and revision, unchanged');
    }
    const loaded = await loadHomeVision(...p.args);
    assert.deepEqual([loaded.lifestyle, loaded.path, loaded.personality.key], [VISION.lifestyle, 'full', 'garden-keeper']);
  });

  dbTest(`${name}: what the person does change, changes, and nothing else`, async () => {
    const p = await confirmedInVNext();
    const [doc, vision] = [documentOf(p), visionOf(p)];
    const moved = 'exterior:Garden Space', removed = 'features:Fireplace';
    assert.ok(levels(doc)[moved] && levels(doc)[removed]);
    const to = LEVELS.find((level) => level !== levels(doc)[moved]);
    await edit(p, (draft) => setImportantDestinations(draft, [SCHOOL]), (draft) => moveCollectionItem(draft, moved, to),
      (draft) => removeCollectionItem(draft, removed), (draft) => setSearchEssential(draft, 'budget', { value: '700000' }));
    const now = documentOf(p);
    assert.deepEqual({ ...levels(now), [removed]: null }, { ...levels(doc), [moved]: to, [removed]: null });
    assert.ok(!LEVELS.includes(levels(now)[removed]), 'removed');
    assert.equal(now.budget.value, '700000');
    for (const field of ['bedsMin', 'bathsMin', 'searchType', 'onboardingSearchType']) assert.deepEqual(now[field], doc[field]);
    assert.equal(now.features.tiers['Reading nook'], 'nice');
    assert.deepEqual(visionOf(p), vision, 'a changed preference never recalculates or clears the private answers');
    assert.deepEqual(placesOf(p).map((place) => place.label), ['School']);
  });
}
