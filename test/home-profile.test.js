// Home Discovery V9 — work package C: the permanent Home Profile.
// docs/home-discovery-v9/work-package-c.md
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { register } from 'node:module';
import {
  FRESH_PICKS, createHomeDiscoveryDraft, homeCollectionView, moveCollectionItem, planHomeDiscoveryConfirmation, removeCollectionItem,
  resolveConfirmationConflict, selectPreset, setImportantDestinations, setNeighborhoodSettings, setNearbyAmenities, setSearchEssential,
  relaxFirmRequirement, undoCollectionRemoval,
} from '../src/lib/homeDiscoveryDraft.js';
import { HOME_DISCOVERY_PRESETS, presetIdentityKey } from '../src/lib/homeDiscoveryCatalog.js';
import {
  PROFILE_FALLBACK, PROFILE_REVEAL_HREF, PROFILE_SAVE_OUTCOMES, PROFILE_THEME_OF, PROFILE_THEMES, addProfileCustomFeature, addProfilePreset,
  homeProfilePersonalization, homeProfileView, planProfileEdit, profileCatalogView, profileEditHasChanges, removeProfilePreset, runProfileSave,
  searchTeamView, startProfileEdit, DRAFT_CONFLICT, CONFLICTS_UNRESOLVED,
} from '../src/lib/homeProfile.js';
import { DISCOVERY_COMPLETION } from '../src/lib/homeDiscoveryFlow.js';
import { computeMatch } from '../src/lib/matching.js';
import { defaultPriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';
import { homeDiscoveryEnabled } from '../src/lib/featureFlags.js';

register('./support/aliasHooks.mjs', import.meta.url);
const drafts = await import('../src/lib/supabase/homeDiscoveryDrafts.js');

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const clone = (value) => JSON.parse(JSON.stringify(value));
const tiers = (priorities, category) => priorities[category]?.tiers || {};

// A returning buyer's confirmed document.
function buyer(extra = []) {
  let p = { ...defaultPriorities(), searchType: 'purchase', onboardingSearchType: 'home_buy' };
  p.budget = { value: '650000', tier: 'must' };
  p.bedsMin = { value: '3', tier: 'important' };
  const add = (categoryKey, label, tier) => { p = addCriterion(p, { categoryKey, label, kind: 'check' }, tier); };
  [['features', 'Home office', 'must'], ['features', 'Primary ensuite', 'must'], ['features', 'Fireplace', 'important'],
    ['exterior', 'Fenced yard', 'important'], ['features', 'Formal Dining Room', 'nice'], ...extra].forEach((entry) => add(...entry));
  return clone(p);
}
const edit = (confirmed, ...ops) => ops.reduce((draft, op) => op(draft), startProfileEdit(confirmed));
const saved = (confirmed, draft) => planProfileEdit(draft, confirmed).priorities;

/* ------------------------------ personalization ------------------------------ */

test('personalization: every catalog identity belongs to exactly one published theme', () => {
  const identities = new Set(HOME_DISCOVERY_PRESETS.map(presetIdentityKey));
  assert.deepEqual([...identities].sort(), Object.keys(PROFILE_THEME_OF).sort());
  const themeKeys = PROFILE_THEMES.map((theme) => theme.key);
  for (const theme of Object.values(PROFILE_THEME_OF)) assert.ok(themeKeys.includes(theme), theme);
});

test('personalization: deterministic, weighted by level, with a transparent basis', () => {
  const doc = buyer();
  const first = homeProfilePersonalization(doc);
  assert.deepEqual(homeProfilePersonalization(clone(doc)), first, 'the same preferences always give the same result');
  // retreat: Private primary bathroom (3) + Fireplace (2) = 5; work 3; outdoors 2; gather 1.
  assert.equal(first.name, 'The everyday retreat');
  assert.equal(first.description, 'A home with room to unwind, work and enjoy the outdoors.');
  assert.equal(first.fallback, false);
  assert.deepEqual(first.themes.map((theme) => [theme.key, theme.score]), [['retreat', 5], ['work', 3], ['outdoors', 2]]);
  assert.deepEqual(first.themes[0].features, ['Private primary bathroom', 'Fireplace']);
  // Moving the dining room to Must Have raises gather from 1 to 3: a tie with
  // work, which keeps the published order (gather before work).
  const moved = homeProfilePersonalization(saved(doc, edit(doc, (d) => moveCollectionItem(d, 'features:Formal Dining Room', 'must'))));
  assert.equal(moved.name, 'The everyday retreat');
  assert.equal(moved.description, 'A home with room to unwind, gather and work.');
});

test('personalization: ties keep the published order; no percentages or invented traits', () => {
  const doc = buyer();
  const p = homeProfilePersonalization(doc);
  assert.ok(!/%|\d/.test(p.name + p.description), 'no numbers or percentages');
  for (const theme of PROFILE_THEMES) assert.ok(!/\b(family|kids|children|couple|single|retired|young|wealthy|luxury)\b/i.test(theme.name + theme.phrase), theme.key);
});

test('personalization: reads only the Home Collection — not budget, size, location or destinations', () => {
  const doc = buyer();
  const changed = saved(doc, edit(doc,
    (d) => setSearchEssential(d, 'budget', { value: '2000000', firm: true }),
    (d) => setSearchEssential(d, 'bedsMin', { value: '6' }),
    (d) => setNeighborhoodSettings(d, ['urban']),
    (d) => setNearbyAmenities(d, [{ key: 'playgrounds_family', label: 'Playgrounds and family activities' }])));
  assert.deepEqual(homeProfilePersonalization(changed), homeProfilePersonalization(doc));
});

test('personalization: custom features are never interpreted; few features use the neutral wording', () => {
  const few = saved(null, edit(null, (d) => addProfilePreset(d, 'lifestyle.home-office'), (d) => addProfileCustomFeature(d, 'A cozy fireplace nook')));
  const p = homeProfilePersonalization(few);
  assert.equal(p.fallback, true);
  assert.equal(p.name, PROFILE_FALLBACK.name);
  assert.equal(p.description, PROFILE_FALLBACK.description);
  assert.deepEqual(homeProfilePersonalization(null), { ...PROFILE_FALLBACK, fallback: true, themes: [] });
});

test('personalization: names and themes never change Match', () => {
  const doc = buyer();
  const home = { price: 600000, beds: 3, checks: { 'features:Home office': 'yes' } };
  const before = computeMatch(home, doc);
  homeProfilePersonalization(doc);
  homeProfileView(doc, null);
  assert.deepEqual(computeMatch(home, doc), before);
  assert.ok(!/personalization|profileName|PROFILE_THEME/.test(read('src/lib/matching.js')));
});

/* ---------------------------------- view ---------------------------------- */

test('view: confirmed preferences only; Fresh Picks never shown; an empty profile is graceful', () => {
  const doc = buyer();
  const view = homeProfileView(doc, { importantDestinations: [{ label: 'Work', address: '1 Main St', maxDriveMinutes: 30 }] });
  assert.deepEqual(view.collection.map((bucket) => bucket.key), ['must', 'important', 'nice']);
  assert.equal(view.featureCount, 5);
  assert.deepEqual(view.essentials.slice(0, 2).map((entry) => [entry.display, entry.firmness]), [['$650,000', 'Firm'], ['3 beds', 'Flexible']]);
  assert.equal(view.essentials[2].display, 'Not set');
  assert.deepEqual(view.location.destinations.map((entry) => entry.label), ['Work']);
  const empty = homeProfileView({ ...defaultPriorities(), searchType: 'purchase' }, null);
  assert.equal(empty.isEmpty, true);
  assert.equal(empty.personalization.fallback, true);
  assert.equal(homeProfileView(null, null).isEmpty, true);
});

/* --------------------------------- essentials --------------------------------- */

test('essentials: Firm makes a Must Have, Flexible lowers it explicitly, blank creates no requirement', () => {
  const doc = buyer();
  assert.equal(profileEditHasChanges(startProfileEdit(doc), doc), false, 'opening an editor changes nothing');
  const firm = saved(doc, edit(doc, (d) => setSearchEssential(d, 'bathsMin', { value: '2.5', firm: true })));
  assert.deepEqual(firm.bathsMin, { value: '2.5', tier: 'must' });
  const flexible = saved(doc, edit(doc, (d) => relaxFirmRequirement(d, 'budget')));
  assert.deepEqual(flexible.budget, { value: '650000', tier: 'important' });
  const cleared = saved(doc, edit(doc, (d) => setSearchEssential(d, 'bedsMin', { value: '' })));
  assert.equal(cleared.bedsMin.value, '');
  // A blank minimum is no requirement: a one-bedroom home scores as if beds were never asked.
  const home = { price: 600000, beds: 1 };
  const never = { ...cleared, bedsMin: { value: '', tier: 'dontcare' } };
  assert.equal(computeMatch(home, cleared)?.score, computeMatch(home, never)?.score);
});

test('essentials: a new flexible lot size starts at Nice to Have; garage capacity keeps its existing storage', () => {
  const doc = buyer();
  const lot = saved(doc, edit(doc, (d) => setSearchEssential(d, 'lotSizeTarget', { value: '0.25' })));
  assert.deepEqual(lot.lotSizeTarget, { ...(doc.lotSizeTarget || {}), value: '0.25', tier: 'nice' });
  const garage = saved(doc, edit(doc, (d) => setSearchEssential(d, 'garageSpacesMin', { value: '2' })));
  assert.equal(garage.garageSpacesMin.value, '2');
});

test('essentials: cancel is discarding the in-memory draft — the confirmed document is untouched', () => {
  const doc = buyer();
  const frozen = clone(doc);
  const draft = edit(doc, (d) => setSearchEssential(d, 'budget', { value: '1' }));
  assert.equal(profileEditHasChanges(draft, doc), true);
  assert.deepEqual(doc, frozen, 'editing never mutates what was confirmed');
});

test('Match/Compare parity: a profile edit gives exactly the document Discovery would confirm', () => {
  const doc = buyer();
  const ops = [(d) => setSearchEssential(d, 'budget', { value: '700000', firm: true }), (d) => moveCollectionItem(d, 'features:Fireplace', 'must')];
  const viaProfile = saved(doc, edit(doc, ...ops));
  const viaDiscovery = planHomeDiscoveryConfirmation(ops.reduce((d, op) => op(d), createHomeDiscoveryDraft(doc)), doc).priorities;
  assert.deepEqual(viaProfile, viaDiscovery);
  const home = { price: 690000, beds: 3, checks: { 'features:Fireplace': 'yes' } };
  assert.deepEqual(computeMatch(home, viaProfile), computeMatch(home, viaDiscovery));
});

/* ---------------------------------- location ---------------------------------- */

test('location: settings and amenities stay unscored context; destinations are private', () => {
  const doc = buyer([['location', 'Cul-de-Sac', 'important']]);
  const draft = edit(doc,
    (d) => setNeighborhoodSettings(d, ['urban', 'rural']),
    (d) => setNearbyAmenities(d, [{ key: 'parks_trails', label: 'Parks and walking trails' }, { key: 'custom:a dog park', label: 'A dog park' }]),
    (d) => setImportantDestinations(d, [{ label: 'Work', address: '200 Main Street', maxDriveMinutes: 30 }]));
  const plan = planProfileEdit(draft, doc, { importantDestinations: [] });
  assert.deepEqual(plan.priorities.discoveryContext.neighborhoodSettings, ['urban', 'rural']);
  assert.deepEqual(tiers(plan.priorities, 'location'), tiers(doc, 'location'), 'confirmed scored location criteria preserved; nothing added');
  assert.ok(!JSON.stringify(plan.priorities).includes('200 Main Street'), 'destinations never enter the shared document');
  assert.deepEqual(plan.privateContext.importantDestinations, [{ label: 'Work', address: '200 Main Street', maxDriveMinutes: 30 }]);
  const home = { price: 600000, beds: 3 };
  assert.deepEqual(computeMatch(home, plan.priorities), computeMatch(home, doc));
  // Unchanged destinations are not re-sent.
  assert.equal(planProfileEdit(draft, doc, { importantDestinations: [{ label: 'Work', address: '200 Main Street', maxDriveMinutes: 30 }] }).privateContext, null);
});

/* ------------------------------- Home Collection ------------------------------- */

test('collection: added features join Important (three levels, no Fresh Picks); restored ones keep their level', () => {
  const doc = buyer();
  let draft = edit(doc, (d) => addProfilePreset(d, 'kitchen.walk-in-pantry'));
  assert.equal(draft.collection['features:Walk-in Pantry'].bucket, 'important');
  assert.ok(!homeCollectionView(draft).find((b) => b.key === FRESH_PICKS).items.length);
  draft = removeCollectionItem(draft, 'features:Home office');
  draft = addProfilePreset(draft, 'lifestyle.home-office');
  assert.equal(draft.collection['features:Home office'].bucket, 'must', 'a confirmed Must Have comes back as one');
  assert.equal(saved(doc, draft).features.tiers['Walk-in Pantry'], 'important');
});

test('collection: exact-match dedupe and custom wording kept as typed', () => {
  const doc = buyer();
  let draft = edit(doc, (d) => addProfileCustomFeature(d, '  home OFFICE. '));
  assert.equal(Object.keys(draft.collection).length, 5, 'names an existing feature: no duplicate');
  draft = addProfileCustomFeature(draft, 'Walk in pantry');
  assert.ok(draft.collection['features:Walk in pantry'], 'hyphen vs space is not folded: kept as the buyer’s own');
  draft = addProfileCustomFeature(draft, 'Room for a long family table and extra chairs');
  const item = draft.collection['features:Room for a long family table and extra chairs'];
  assert.equal(item.source, 'custom');
  assert.equal(item.bucket, 'important');
});

test('collection: removal is never a negative preference, and undo restores the level', () => {
  const doc = buyer();
  let draft = edit(doc, (d) => removeCollectionItem(d, 'features:Fireplace'));
  const doc2 = saved(doc, draft);
  assert.equal(doc2.features.tiers.Fireplace, 'dontcare', 'not selected — not "avoid"');
  assert.ok(!JSON.stringify(doc2).match(/avoid|dislike|negative/i));
  draft = undoCollectionRemoval(draft, 'features:Fireplace');
  assert.equal(profileEditHasChanges(draft, doc), false);
});

test('collection: garage alternatives stay one criterion; gated presets stay unavailable', () => {
  let draft = edit(null, (d) => addProfilePreset(d, 'additional.attached-garage'), (d) => addProfilePreset(d, 'additional.detached-garage'));
  assert.equal(saved(null, draft).exterior.garagePreference, 'any');
  draft = removeProfilePreset(draft, 'additional.detached-garage');
  assert.equal(saved(null, draft).exterior.garagePreference, 'attached');
  const catalog = profileCatalogView(draft).flatMap((section) => section.presets);
  assert.equal(catalog.find((preset) => preset.id === 'lifestyle.mudroom').available, false);
  assert.throws(() => addProfilePreset(draft, 'lifestyle.mudroom'), /./);
  assert.equal(catalog.find((preset) => preset.id === 'additional.attached-garage').selected, true);
  assert.equal(catalog.find((preset) => preset.id === 'additional.detached-garage').selected, false);
});

test('collection: 30+ features and long names survive a round trip', () => {
  let draft = startProfileEdit(null);
  for (const preset of HOME_DISCOVERY_PRESETS.filter((entry) => entry.availability.status === 'available')) draft = addProfilePreset(draft, preset.id);
  for (let i = 0; i < 6; i += 1) draft = addProfileCustomFeature(draft, `A very long feature description number ${i} that keeps going for a while`);
  const doc = saved(null, draft);
  const view = homeProfileView(doc, null);
  assert.ok(view.featureCount >= 36, String(view.featureCount));
  assert.equal(profileEditHasChanges(startProfileEdit(doc), doc), false);
});

/* ---------------------------------- saving ---------------------------------- */

// A stand-in for the participant's rows: a compare-and-swap document, the
// private context and the Discovery draft row, with the same rules as
// writeConfirmedPrioritiesIfUnchanged and confirm_home_discovery_draft.
function fakeStore(confirmed, { discovery = null, privateContext = { importantDestinations: [] } } = {}) {
  const db = {
    confirmed: clone(confirmed), version: 1, privateContext, discovery, confirmationId: null, writes: 0,
    loseNext: false, failWrites: false, failLoad: false, beforeWrite: null, loseConfirm: false, statusFails: false,
  };
  const services = {
    async load() {
      if (db.failLoad) throw new TypeError('Failed to fetch');
      return { confirmed: clone(db.confirmed), updatedAt: `v${db.version}`, privateContext: clone(db.privateContext), discovery: db.discovery && clone(db.discovery) };
    },
    async writePriorities({ priorities, expectedUpdatedAt }) {
      if (db.beforeWrite) { const hook = db.beforeWrite; db.beforeWrite = null; hook(db); }
      if (db.failWrites) throw new TypeError('Failed to fetch');
      if (`v${db.version}` !== expectedUpdatedAt) return { saved: false };
      db.confirmed = clone(priorities); db.version += 1; db.writes += 1;
      if (db.loseNext) { db.loseNext = false; throw new TypeError('Failed to fetch (response lost)'); }
      return { saved: true, updatedAt: `v${db.version}` };
    },
    async saveDraft(draft, expected) {
      if ((db.discovery?.revision || 0) !== expected) throw Object.assign(new Error('conflict'), { code: DRAFT_CONFLICT });
      db.discovery = { status: 'in_progress', revision: expected + 1, draft: clone(draft) };
      return { revision: db.discovery.revision };
    },
    async confirm({ reviewedRevision, confirmationId }) {
      if (db.failWrites) throw new TypeError('Failed to fetch');
      if (db.discovery.status === 'confirmed') {
        if (db.confirmationId === confirmationId) return { outcome: 'already_confirmed' };
        throw Object.assign(new Error('closed'), { code: DRAFT_CONFLICT });
      }
      if (db.discovery.revision !== reviewedRevision) throw Object.assign(new Error('changed'), { code: DRAFT_CONFLICT });
      const plan = planHomeDiscoveryConfirmation(db.discovery.draft, db.confirmed);
      if (plan.conflicts.length) throw Object.assign(new Error('conflicts'), { code: CONFLICTS_UNRESOLVED, conflicts: plan.conflicts });
      db.confirmed = plan.priorities; db.version += 1; db.writes += 1;
      if (plan.privateContext) db.privateContext = plan.privateContext;
      db.discovery = { ...db.discovery, status: 'confirmed', revision: db.discovery.revision + 1 };
      db.confirmationId = confirmationId;
      if (db.loseConfirm) { db.loseConfirm = false; throw new TypeError('Failed to fetch (response lost)'); }
      return { outcome: 'confirmed' };
    },
    async confirmationStatus(id) {
      if (db.statusFails) throw new TypeError('Failed to fetch');
      if (!db.discovery) return 'none';
      if (db.discovery.status === 'confirmed') return db.confirmationId === id ? 'confirmed' : 'other';
      return 'in_progress';
    },
  };
  return { db, services };
}

test('save: a compare-and-swap write of the participant’s own document', async () => {
  const doc = buyer();
  const { db, services } = fakeStore(doc);
  const draft = edit(doc, (d) => setSearchEssential(d, 'budget', { value: '700000' }));
  const result = await runProfileSave({ services, editDraft: draft, attempt: {} });
  assert.equal(result.outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(db.writes, 1);
  assert.deepEqual(db.confirmed.budget, { value: '700000', tier: 'must' });
});

test('save: nothing changed writes nothing', async () => {
  const doc = buyer();
  const { db, services } = fakeStore(doc);
  const result = await runProfileSave({ services, editDraft: startProfileEdit(doc), attempt: {} });
  assert.equal(result.outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(db.writes, 0);
});

test('concurrent edits: a non-competing save elsewhere is merged, never overwritten', async () => {
  const doc = buyer();
  const { db, services } = fakeStore(doc);
  db.beforeWrite = (store) => { store.confirmed = addCriterion(store.confirmed, { categoryKey: 'exterior', label: 'Pool', kind: 'check' }, 'nice'); store.version += 1; };
  const draft = edit(doc, (d) => setSearchEssential(d, 'budget', { value: '700000' }));
  const result = await runProfileSave({ services, editDraft: draft, attempt: {} });
  assert.equal(result.outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(db.confirmed.exterior.tiers.Pool, 'nice', 'the other tab’s change survives');
  assert.equal(db.confirmed.budget.value, '700000');
});

test('concurrent edits: a competing save elsewhere is a conflict for the buyer; nothing is written', async () => {
  const doc = buyer();
  const { db, services } = fakeStore(doc);
  db.beforeWrite = (store) => { store.confirmed = { ...store.confirmed, budget: { value: '720000', tier: 'important' } }; store.version += 1; };
  const draft = edit(doc, (d) => setSearchEssential(d, 'budget', { value: '700000' }));
  const result = await runProfileSave({ services, editDraft: draft, attempt: {} });
  assert.equal(result.outcome, PROFILE_SAVE_OUTCOMES.CONFLICTS);
  assert.deepEqual(result.conflicts.map((c) => c.id), ['essential:budget']);
  assert.equal(db.writes, 0);
  assert.equal(db.confirmed.budget.value, '720000');
  // Keeping the edit: the buyer chose; it then saves.
  const kept = resolveConfirmationConflict(draft, 'essential:budget', 'use_discovery', result.latest.confirmed);
  assert.equal((await runProfileSave({ services, editDraft: kept, attempt: {} })).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(db.confirmed.budget.value, '700000');
  // Keeping the other: the edit drops its change.
  const dropped = resolveConfirmationConflict(draft, 'essential:budget', 'keep_current', result.latest.confirmed);
  assert.equal(planProfileEdit(dropped, result.latest.confirmed).changed, false);
});

test('failed saves preserve work and claim nothing; a retry after a lost response never writes twice', async () => {
  const doc = buyer();
  const { db, services } = fakeStore(doc);
  const draft = edit(doc, (d) => moveCollectionItem(d, 'features:Fireplace', 'must'));
  db.failLoad = true;
  assert.equal((await runProfileSave({ services, editDraft: draft, attempt: {} })).outcome, PROFILE_SAVE_OUTCOMES.FAILED);
  db.failLoad = false;
  db.failWrites = true;
  const attempt = {};
  assert.equal((await runProfileSave({ services, editDraft: draft, attempt })).outcome, PROFILE_SAVE_OUTCOMES.UNKNOWN, 'a write that got no answer is never called failed');
  assert.equal(db.writes, 0);
  db.failWrites = false;
  db.loseNext = true;
  const lost = await runProfileSave({ services, editDraft: draft, attempt });
  assert.equal(lost.outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(lost.recovered, true, 'found already saved');
  assert.equal(db.writes, 1);
  const again = await runProfileSave({ services, editDraft: draft, attempt });
  assert.equal(again.outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(db.writes, 1, 'retrying again writes nothing');
});

test('destinations: saved through the existing atomic confirmation, with lost-response recovery', async () => {
  const doc = buyer();
  const { db, services } = fakeStore(doc, { discovery: { status: 'confirmed', revision: 4, draft: createHomeDiscoveryDraft(doc) } });
  const draft = edit(doc, (d) => setImportantDestinations(d, [{ label: 'Family', address: 'Maple Grove', maxDriveMinutes: 20 }]));
  db.loseConfirm = true;
  const attempt = {};
  const first = await runProfileSave({ services, editDraft: draft, attempt, makeId: () => 'id-1' });
  assert.equal(first.outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(first.recovered, true);
  assert.equal(db.writes, 1);
  assert.deepEqual(db.privateContext.importantDestinations, [{ label: 'Family', address: 'Maple Grove', maxDriveMinutes: 20 }]);
  assert.ok(!JSON.stringify(db.confirmed).includes('Maple Grove'));
  const again = await runProfileSave({ services, editDraft: draft, attempt, makeId: () => 'id-2' });
  assert.equal(again.outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(db.writes, 1);
});

test('destinations: an unfinished Discovery of the participant’s own is never replaced', async () => {
  const doc = buyer();
  const unfinished = selectPreset(createHomeDiscoveryDraft(doc), 'lifestyle.playroom');
  const { db, services } = fakeStore(doc, { discovery: { status: 'in_progress', revision: 7, draft: unfinished } });
  const draft = edit(doc, (d) => setImportantDestinations(d, [{ label: 'Work', address: '1 Main', maxDriveMinutes: null }]));
  const result = await runProfileSave({ services, editDraft: draft, attempt: {} });
  assert.equal(result.outcome, PROFILE_SAVE_OUTCOMES.DISCOVERY_IN_PROGRESS);
  assert.equal(db.discovery.revision, 7);
  assert.deepEqual(db.discovery.draft, clone(unfinished));
  // Other sections still save, and the unfinished draft is untouched.
  const essentials = edit(doc, (d) => setSearchEssential(d, 'budget', { value: '600000' }));
  assert.equal((await runProfileSave({ services, editDraft: essentials, attempt: {} })).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.deepEqual([db.discovery.status, db.discovery.revision], ['in_progress', 7]);
});

test('destinations: a confirmation that failed outright reports failure; the retry reuses the saved edit', async () => {
  const doc = buyer();
  const { db, services } = fakeStore(doc);
  const draft = edit(doc, (d) => setImportantDestinations(d, [{ label: 'Work', address: '1 Main', maxDriveMinutes: 30 }]));
  db.failWrites = true;
  const attempt = {};
  assert.equal((await runProfileSave({ services, editDraft: draft, attempt, makeId: () => 'a' })).outcome, PROFILE_SAVE_OUTCOMES.FAILED);
  assert.equal(db.writes, 0);
  db.failWrites = false;
  assert.equal((await runProfileSave({ services, editDraft: draft, attempt, makeId: () => 'b' })).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(db.writes, 1);
});

test('the save error codes match the persistence module', () => {
  assert.equal(DRAFT_CONFLICT, drafts.DRAFT_CONFLICT);
  assert.equal(CONFLICTS_UNRESOLVED, drafts.CONFLICTS_UNRESOLVED);
});

/* ---------------------------------- the team ---------------------------------- */

test('team: built from the existing participant data only; nothing invented', () => {
  assert.equal(searchTeamView(null), null);
  const solo = searchTeamView([{ userId: 'me', role: 'owner', isYou: true }], []);
  assert.deepEqual(solo, { coBuyer: { state: 'none' }, realtor: { state: 'none', requests: 0 } });
  const pending = searchTeamView([{ userId: 'me', role: 'owner', isYou: true }], [{ direction: 'buyer_to_realtor', status: 'pending' }]);
  assert.equal(pending.realtor.state, 'pending');
  const full = searchTeamView([
    { userId: 'me', role: 'co_buyer', isYou: true, displayName: 'Me' },
    { userId: 'o', role: 'owner', isYou: false, displayName: 'Jordan' },
    { userId: 'r', role: 'realtor', isYou: false, displayName: 'Alex' },
  ], []);
  assert.deepEqual(full.coBuyer, { state: 'joined', names: ['Jordan'], role: 'owner' });
  assert.deepEqual(full.realtor, { state: 'joined', names: ['Alex'] });
});

/* --------------------------- the route and its gating --------------------------- */

test('flag: off by default; the route is a 404 while it is off, and entry points render only with it', () => {
  assert.equal(homeDiscoveryEnabled({}), false);
  const page = read('src/app/profile/page.js');
  assert.match(page, /if \(!homeDiscoveryEnabled\(\)\) notFound\(\);/);
  assert.match(page, /if \(!homeDiscoveryV9Enabled\(\)\) redirect\('\/search'\);/, 'V9’s own profile still needs V9’s own flag');
  assert.ok(page.indexOf('notFound()') < page.indexOf('createClient()'), 'nothing runs before the flag check');
  assert.match(read('src/app/dev/profile/page.js'), /if \(process\.env\.NODE_ENV === 'production'\) notFound\(\);/);
  const shell = read('src/components/AppShell.jsx');
  assert.match(shell, /const showHomeProfile = homeProfileEnabled && workspace === 'buyer' && searchIntent === 'purchase';/);
  assert.match(shell, /homeProfileEnabled = false, exploringFirst = false, look = null \}\) \{/, 'off unless the layout passes it');
  assert.match(read('src/app/(app)/layout.js'), /const homeProfileEnabled = homeDiscoveryEnabled\(\);/);
  const mySearch = read('src/components/MySearchPanel.jsx');
  assert.match(mySearch, /homeProfileEnabled = false \}\) \{/);
  assert.match(mySearch, /const showHomeProfile = homeProfileEnabled && normalizeSearchIntent\(priorities\.searchType\) === 'purchase';/);
});

test('route: the selected search, this participant only; Realtors and renters are sent elsewhere', () => {
  const page = read('src/app/profile/page.js');
  assert.match(page, /resolveActiveSearch\(supabase, user\.id\)/);
  assert.match(page, /if \(membership\?\.role !== 'co_buyer'\) redirect\('\/homes'\);/, 'a Realtor has no Home Profile in a client search');
  assert.match(page, /needsSharedSearchSetup\(supabase, user\.id, search, isOwner\)/);
  assert.match(page, /if \(intent && intent !== 'purchase'\) redirect\('\/search'\);/, 'renters keep My Search');
  assert.match(page, /loadHomeProfileState\(supabase, search\.id, user\.id\)/);
  // The co-buyer path reads only the owner's intent, never their preferences.
  const client = page.slice(page.indexOf('<ProfileApp'));
  assert.ok(!/collaborator/.test(client));
});

test('persistence: compare-and-swap on the existing updated_at; no new table, column or migration', () => {
  const source = read('src/lib/supabase/homeProfile.js');
  assert.match(source, /\.eq\('updated_at', expectedUpdatedAt\)/);
  assert.match(source, /from\('search_member_priorities'\)/);
  assert.ok(!/rpc\(|create table|alter table/i.test(source));
  // Later migrations belong to other packages (Touring D1 adds home_tour_reflections);
  // none of them touches the Home Profile's table.
  const migrations = readdirSync(new URL('supabase/migrations/', ROOT)).filter((name) => name > '2026-12-10-garage-capacity-match.sql');
  assert.deepEqual(migrations, ['2026-12-11-home-tour-reflections.sql', '2026-12-12-home-tour-reflections-guard-conflict-errcode.sql',
    '2026-12-13-home-discovery-drafts-conflict-errcode.sql', '2026-12-14-home-discovery-drafts-conflict-errcode-atomic.sql',
    '2026-12-24-personal-places-privacy.sql', '2026-12-25-no-garage-no-basement-match.sql', '2026-12-26-home-discovery-vision.sql',
    '2026-12-27-home-discovery-draft-version-guard.sql', '2026-12-31-home-to-buy-commute.sql']);
  // The drafts conflict fix (both forms) restates confirm_home_discovery_draft,
  // whose body writes the participant's own row exactly as before; neither
  // changes a table, policy, trigger or grant
  // (test/home-discovery-v9-drafts-conflict-fix-db.test.js).
  const CONFLICT_FIXES = ['2026-12-13-home-discovery-drafts-conflict-errcode.sql', '2026-12-14-home-discovery-drafts-conflict-errcode-atomic.sql'];
  // Places privacy narrows who can READ the table to the row's own person. It
  // changes no row, column, trigger or write policy (personal-places-privacy-db.test.js).
  const PLACES_PRIVACY = '2026-12-24-personal-places-privacy.sql';
  const privacy = read(`supabase/migrations/${PLACES_PRIVACY}`).replace(/--.*$/gm, '');
  assert.ok(!/\b(alter|create|drop)\s+(table|trigger)\b|\bfor\s+(insert|update|delete|all)\b|\b(insert\s+into|delete\s+from)\b|\bupdate\s+public\./i.test(privacy), 'reads only');
  // The Compare scorer reads the table and writes nothing.
  const SCORERS = ['2026-12-25-no-garage-no-basement-match.sql', '2026-12-31-home-to-buy-commute.sql'];
  for (const SCORER of SCORERS) assert.ok(!/\b(alter|create|drop)\s+(table|policy|trigger)\b|\b(insert\s+into|delete\s+from)\b|\bupdate\s+public\./i.test(read(`supabase/migrations/${SCORER}`).replace(/--.*$/gm, '')), 'reads only');
  // VNext's private storage reads a search's type and writes nothing to the table.
  const VISION = '2026-12-26-home-discovery-vision.sql';
  assert.ok(!/(alter\s+table|insert\s+into|delete\s+from|update|\bon)\s+(only\s+)?public\.search_member_priorities/i.test(read(`supabase/migrations/${VISION}`).replace(/--.*$/gm, '')), 'reads only');
  for (const name of migrations.filter((n) => ![...CONFLICT_FIXES, PLACES_PRIVACY, ...SCORERS, VISION].includes(n))) assert.ok(!/search_member_priorities/.test(read(`supabase/migrations/${name}`)), `${name} leaves the Home Profile table alone`);
  for (const name of CONFLICT_FIXES) assert.ok(!/\b(alter|create|drop)\s+(table|policy|trigger)\b|\bgrant\s+\w+\s+on\b|\brevoke\b/i.test(read(`supabase/migrations/${name}`)), `${name} changes no table, policy, trigger or grant`);
});

test('Discovery opens the Home Profile as its reveal once confirmed', () => {
  assert.equal(DISCOVERY_COMPLETION.href, PROFILE_REVEAL_HREF);
  const flow = read('src/components/discovery/HomeDiscovery.jsx');
  assert.match(flow, /if \(!confirmedView \|\| !onboarding\.done \|\| revealed\.current\) return;/, 'only after account onboarding is finished');
});

test('screen: approved structure; no dead buttons for sharing or the touring guide', () => {
  const screen = read('src/components/profile/HomeProfile.jsx');
  for (const text of ['Your Home Profile', 'Save a home', 'Search essentials', 'Location preferences', 'Your search team', 'A little inspiration for your search. This home is not a listing.']) {
    assert.ok(screen.includes(text), text);
  }
  assert.ok(!/<button[^>]*>\s*(My touring guide|Share my Home Profile)/.test(screen), 'not presented as working buttons');
  assert.match(screen, /aria-label="Share my Home Profile: coming later"/);
  assert.match(screen, /Your destinations, addresses and private notes are never included\./);
  assert.match(screen, /src: '\/images\/Warm Cottage\.png'/, 'the existing licensed photograph');
});
