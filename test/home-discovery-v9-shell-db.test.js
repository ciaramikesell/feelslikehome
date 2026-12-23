// Home Discovery V9 Work package A against a real Postgres (docs/database-tests.md):
// Step 1 as the screens drive it — the same operations, through the existing
// draft persistence (openHomeDiscoveryDraft / updateHomeDiscoveryDraft) — for
// a new buyer, a returning buyer and an invited co-buyer. Confirmed
// preferences and Match are untouched until confirmation; a draft saved under
// the seven-screen numbering resumes on the same screen. Skips unless
// FLH_TEST_PGHOST is set.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';
import { normalizePriorities } from '../src/lib/constants.js';
import {
  relaxFirmRequirement, setDiscoveryAnswers, setDiscoveryStep, setSearchEssential, searchEssentialsView,
} from '../src/lib/homeDiscoveryDraft.js';
import { parseEssentialInput } from '../src/lib/homeDiscoveryFlow.js';

register('./support/aliasHooks.mjs', import.meta.url);
const { acceptInvitation, createInvitation, savePriorities } = await import('../src/lib/supabase/collaboration.js');
const {
  confirmHomeDiscoveryDraft, loadHomeDiscoveryDraft, openHomeDiscoveryDraft, reviewHomeDiscoveryConfirmation, saveHomeDiscoveryDraft,
  updateHomeDiscoveryDraft,
} = await import('../src/lib/supabase/homeDiscoveryDrafts.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
let db;
before(() => { if (DB_TESTS_ENABLED) db = createTestDatabase(); });
after(() => db?.drop());

let seq = 0;
const as = (user) => db.clientFor(user);
function buyer(name = 'owner') {
  seq += 1;
  const id = db.createUser({ email: `${name}.${seq}@example.com`, firstName: name });
  return { id, search: db.admin(`select id from public.searches where user_id = '${id}'`)[0].id };
}
const stored = (search, user) => db.admin(`select priorities from public.search_member_priorities where search_id = '${search}' and user_id = '${user}'`)[0]?.priorities ?? null;
const value = (field, text) => parseEssentialInput(field, text).value;

// What Step 1 does for a buyer typing and choosing.
const step1 = [
  (d) => setDiscoveryStep(d, 1),
  (d) => setSearchEssential(d, 'budget', { value: value('budget', '$650,000') }),
  (d) => setSearchEssential(d, 'budget', { firm: true }),
  (d) => setSearchEssential(d, 'bedsMin', { value: value('bedsMin', '3') }),
  (d) => relaxFirmRequirement(d, 'bedsMin'),
  (d) => setSearchEssential(d, 'lotSizeTarget', { value: value('lotSizeTarget', '8,000') }),
  (d) => setSearchEssential(d, 'garageSpacesMin', { value: value('garageSpacesMin', '2') }),
  (d) => setSearchEssential(d, 'garageSpacesMin', { firm: true }),
  (d) => setDiscoveryAnswers(d, { participation: 'on_my_own', realtorInvolvement: 'not_yet' }),
];
const runAll = (ops) => (draft) => ops.reduce((current, op) => op(current), draft);

dbTest('new buyer: Step 1 saves to the private draft only, resumes elsewhere, and writes preferences only at confirmation', async () => {
  const p = buyer();
  const phone = as(p.id);
  const opened = await openHomeDiscoveryDraft(phone, p.search, p.id);
  assert.equal(opened.confirmed, null);
  assert.deepEqual(opened.draft.essentials, {}, 'nothing is preselected');
  await updateHomeDiscoveryDraft(phone, p.search, p.id, runAll(step1));
  await updateHomeDiscoveryDraft(phone, p.search, p.id, (d) => setDiscoveryStep(d, 2));
  assert.equal(stored(p.search, p.id), null, 'no confirmed document before confirmation');

  // Another device resumes on Step 2 with the same answers.
  const laptop = await openHomeDiscoveryDraft(as(p.id), p.search, p.id);
  assert.equal(laptop.draft.progress.step, 2);
  const view = Object.fromEntries(searchEssentialsView(laptop.draft, null).map((e) => [e.field, e]));
  assert.equal(view.budget.value, '650000');
  assert.equal(view.budget.tier, 'must');
  assert.equal(view.garageSpacesMin.value, '2');
  assert.equal(view.bathsMin.value, '', 'a blank field stays open');

  const review = await reviewHomeDiscoveryConfirmation(phone, p.search, p.id);
  assert.deepEqual(review.conflicts, []);
  const result = await confirmHomeDiscoveryDraft(phone, p.search, p.id, { reviewedRevision: review.reviewedRevision, confirmationId: crypto.randomUUID() });
  assert.equal(result.outcome, 'confirmed');
  const confirmed = normalizePriorities(stored(p.search, p.id));
  assert.deepEqual(confirmed.budget, { value: '650000', tier: 'must' });
  assert.deepEqual(confirmed.bedsMin, { value: '3', tier: 'important' });
  assert.deepEqual(confirmed.garageSpacesMin, { value: '2', tier: 'must' }, 'garage capacity persists');
  assert.ok(Math.abs(Number(confirmed.lotSizeTarget.value) * 43560 - 8000) < 0.5, 'lot size stored in acres');
  assert.equal(confirmed.lotSizeTarget.tier, 'important', 'a new number is Important by default');
  assert.equal(confirmed.bathsMin.value, '');
  assert.ok(!JSON.stringify(stored(p.search, p.id)).includes('on_my_own'), 'participation answers stay out of preferences');
});

const confirmThrough = async (client, p) => {
  const review = await reviewHomeDiscoveryConfirmation(client, p.search, p.id);
  assert.deepEqual(review.conflicts, []);
  const result = await confirmHomeDiscoveryDraft(client, p.search, p.id, { reviewedRevision: review.reviewedRevision, confirmationId: crypto.randomUUID() });
  assert.equal(result.outcome, 'confirmed');
  return normalizePriorities(stored(p.search, p.id));
};

dbTest('lot size: Firm → Must Have, Flexible → Nice to Have, blank → nothing, for new buyers', async () => {
  const cases = [
    ['firm', [(d) => setSearchEssential(d, 'lotSizeTarget', { value: value('lotSizeTarget', '10,000'), firm: true })], 'must'],
    ['flexible', [(d) => setSearchEssential(d, 'lotSizeTarget', { value: value('lotSizeTarget', '10,000') }), (d) => relaxFirmRequirement(d, 'lotSizeTarget')], 'important'],
    ['blank', [(d) => setSearchEssential(d, 'lotSizeTarget', { value: '' }), (d) => setSearchEssential(d, 'budget', { value: '500000' })], 'dontcare'],
  ];
  for (const [name, ops, tier] of cases) {
    const p = buyer(`lot-${name}`);
    const client = as(p.id);
    await openHomeDiscoveryDraft(client, p.search, p.id);
    await updateHomeDiscoveryDraft(client, p.search, p.id, runAll(ops));
    const confirmed = await confirmThrough(client, p);
    assert.equal(confirmed.lotSizeTarget.tier, tier, name);
    if (name === 'blank') assert.equal(confirmed.lotSizeTarget.value, '', 'blank stores no requirement');
  }
});

dbTest('lot size: a returning buyer keeps their level, and a confirmed Must Have is never silently demoted', async () => {
  const base = normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });
  // A stored number that never counted has no level to keep: a new number the
  // buyer types over it is Important, like any new number.
  for (const [tier, expected] of [['must', 'must'], ['important', 'important'], ['nice', 'nice'], ['dontcare', 'important']]) {
    const p = buyer(`lot-returning-${tier}`);
    const client = as(p.id);
    await savePriorities(client, { id: p.search }, p.id, { ...base, lotSizeTarget: { value: '0.25', tier } });
    await openHomeDiscoveryDraft(client, p.search, p.id);
    await updateHomeDiscoveryDraft(client, p.search, p.id, (d) => setSearchEssential(d, 'lotSizeTarget', { value: value('lotSizeTarget', '12,000') }));
    const confirmed = await confirmThrough(client, p);
    assert.equal(confirmed.lotSizeTarget.tier, expected, `existing ${tier}`);
    assert.ok(Math.abs(Number(confirmed.lotSizeTarget.value) * 43560 - 12000) < 0.5, 'the new number is saved');
  }
});

dbTest('returning buyer: confirmed values are shown, and nothing changes until confirmation', async () => {
  const p = buyer('returning');
  const before = { ...normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' }), budget: { value: '600000', tier: 'must' }, bathsMin: { value: '2', tier: 'nice' } };
  await savePriorities(as(p.id), { id: p.search }, p.id, before);
  const snapshot = JSON.stringify(stored(p.search, p.id));
  const opened = await openHomeDiscoveryDraft(as(p.id), p.search, p.id);
  const view = Object.fromEntries(searchEssentialsView(opened.draft, opened.confirmed).map((e) => [e.field, e]));
  assert.deepEqual([view.budget.value, view.budget.tier, view.bathsMin.value, view.bathsMin.tier], ['600000', 'must', '2', 'nice']);
  await updateHomeDiscoveryDraft(as(p.id), p.search, p.id, (d) => relaxFirmRequirement(setSearchEssential(d, 'budget', { value: '700000' }), 'budget'));
  assert.equal(JSON.stringify(stored(p.search, p.id)), snapshot, 'Match reads the confirmed document, which is unchanged');
});

dbTest('invited co-buyer: their own draft on the shared search, private from the owner', async () => {
  const owner = buyer('owner');
  const co = buyer('cobuyer');
  const email = db.admin(`select email from auth.users where id = '${co.id}'`)[0].email;
  const invitation = await createInvitation(as(owner.id), owner.search, owner.id, email, 'co_buyer');
  assert.equal((await acceptInvitation(as(co.id), invitation.token)).success, true);
  const opened = await openHomeDiscoveryDraft(as(co.id), owner.search, co.id);
  assert.equal(opened.confirmed, null, 'a co-buyer starts from their own empty document');
  await updateHomeDiscoveryDraft(as(co.id), owner.search, co.id, runAll(step1));
  assert.equal(await loadHomeDiscoveryDraft(as(owner.id), owner.search, co.id), null, 'the owner cannot read it');
  assert.equal(stored(owner.search, co.id), null);
});

dbTest('restoration: a draft saved with the seven-screen numbering resumes at the same question', async () => {
  const p = buyer('legacy');
  const opened = await openHomeDiscoveryDraft(as(p.id), p.search, p.id);
  const legacy = { ...opened.draft, version: 1, progress: { step: 7, visited: [1, 2, 3, 4, 5, 6, 7] } };
  // Written as raw JSON, as a version 1 client would have.
  db.exec(`update public.home_discovery_drafts set draft = $j$${JSON.stringify(legacy)}$j$::jsonb where search_id = '${p.search}' and user_id = '${p.id}'`);
  const resumed = await openHomeDiscoveryDraft(as(p.id), p.search, p.id);
  assert.deepEqual(resumed.draft.progress, { step: 3, visited: [1, 2, 3] });
  assert.equal(resumed.draft.version, 3);
  // Saving from the resumed draft stores the current numbering.
  await saveHomeDiscoveryDraft(as(p.id), p.search, setDiscoveryStep(resumed.draft, 2), resumed.revision);
  assert.equal((await loadHomeDiscoveryDraft(as(p.id), p.search, p.id)).draft.progress.step, 2);
});
