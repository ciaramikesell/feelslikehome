// Home Discovery V9 — work package C: private destinations in the Home
// Profile, under concurrency and failure (docs/home-discovery-v9/work-package-c.md §3).
// Pure rules (mergeImportantDestinations) and the save / cancel state machine
// against an in-memory stand-in with the same rules as the database path. The
// same cases run against real PostgreSQL in test/home-profile-db.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createHomeDiscoveryDraft, isProfileEditDraft, normalizeHomeDiscoveryDraft, planHomeDiscoveryConfirmation, selectPreset,
  setImportantDestinations, setSearchEssential,
} from '../src/lib/homeDiscoveryDraft.js';
import { conflictValueText } from '../src/lib/homeDiscoveryFlow.js';
import {
  CONFLICTS_UNRESOLVED, DRAFT_CONFLICT, PROFILE_SAVE_OUTCOMES, applyDestinationChoices, discoveryDraftKind, hasUnfinishedDiscovery,
  mergeImportantDestinations, planProfileEdit, runProfileSave, settleProfileEditOnCancel, startProfileEdit,
} from '../src/lib/homeProfile.js';
import { defaultPriorities } from '../src/lib/constants.js';
import { computeMatch } from '../src/lib/matching.js';

const clone = (value) => JSON.parse(JSON.stringify(value));
const doc = () => ({ ...defaultPriorities(), searchType: 'purchase', onboardingSearchType: 'home_buy', budget: { value: '650000', tier: 'must' } });
const WORK = { label: 'Work', address: '200 Main Street', maxDriveMinutes: 30 };
const FAMILY = { label: 'Family', address: 'Maple Grove', maxDriveMinutes: 20 };
const GYM = { label: 'Gym', address: '5 Elm Road', maxDriveMinutes: null };
const SCHOOL = { label: 'School', address: '12 Oak Lane', maxDriveMinutes: 15 };
const BASE = [WORK, FAMILY];
const labels = (list) => list.map((entry) => entry.label);

/* ------------------------------ the merge itself ----------------------------- */

test('merge: nothing changed elsewhere → the edit as it is', () => {
  const mine = [WORK, FAMILY, SCHOOL];
  const merge = mergeImportantDestinations(BASE, mine, BASE);
  assert.deepEqual(merge.merged, mine);
  assert.deepEqual(merge.conflicts, []);
});

test('merge: two devices add different destinations → both kept', () => {
  const merge = mergeImportantDestinations(BASE, [WORK, FAMILY, SCHOOL], [WORK, FAMILY, GYM]);
  assert.deepEqual(labels(merge.merged), ['Work', 'Family', 'Gym', 'School']);
  assert.deepEqual(merge.conflicts, []);
});

test('merge: the same destination added on both → once', () => {
  const merge = mergeImportantDestinations(BASE, [WORK, FAMILY, GYM], [WORK, FAMILY, GYM]);
  assert.deepEqual(labels(merge.merged), ['Work', 'Family', 'Gym']);
});

test('merge: an edit here and an unrelated edit elsewhere → both kept', () => {
  const mine = [{ ...WORK, maxDriveMinutes: 45 }, FAMILY];
  const theirs = [WORK, { ...FAMILY, maxDriveMinutes: 10 }];
  const merge = mergeImportantDestinations(BASE, mine, theirs);
  assert.deepEqual(merge.merged, [{ ...WORK, maxDriveMinutes: 45 }, { ...FAMILY, maxDriveMinutes: 10 }]);
  assert.deepEqual(merge.conflicts, []);
});

test('merge: a removal here and an unrelated change elsewhere → both kept', () => {
  const merge = mergeImportantDestinations(BASE, [WORK], [WORK, FAMILY, GYM]);
  assert.deepEqual(labels(merge.merged), ['Work', 'Gym']);
});

test('merge: the same destination edited differently on two devices → a conflict, nothing decided silently', () => {
  const merge = mergeImportantDestinations(BASE, [{ ...WORK, maxDriveMinutes: 45 }, FAMILY], [{ ...WORK, maxDriveMinutes: 60 }, FAMILY]);
  assert.equal(merge.conflicts.length, 1);
  const [conflict] = merge.conflicts;
  assert.deepEqual([conflict.type, conflict.label, conflict.current.maxDriveMinutes, conflict.discovery.maxDriveMinutes], ['destination', 'Work', 60, 45]);
  assert.equal(merge.merged[0].maxDriveMinutes, 60, 'until answered, what is stored now stands');
  assert.equal(applyDestinationChoices(merge.slots, { [conflict.id]: 'use_discovery' })[0].maxDriveMinutes, 45);
  assert.equal(applyDestinationChoices(merge.slots, { [conflict.id]: 'keep_current' })[0].maxDriveMinutes, 60);
});

test('merge: the same edit on both devices is not a conflict', () => {
  const edited = { ...WORK, maxDriveMinutes: 45 };
  const merge = mergeImportantDestinations(BASE, [edited, FAMILY], [edited, FAMILY]);
  assert.deepEqual(merge.conflicts, []);
  assert.deepEqual(merge.merged, [edited, FAMILY]);
});

test('merge: removed on one device while edited on another → a conflict either way round', () => {
  const edited = { ...WORK, address: '210 Main Street' };
  const removedHere = mergeImportantDestinations(BASE, [FAMILY], [edited, FAMILY]);
  assert.equal(removedHere.conflicts.length, 1);
  assert.deepEqual([removedHere.conflicts[0].current, removedHere.conflicts[0].discovery], [edited, null]);
  assert.deepEqual(applyDestinationChoices(removedHere.slots, { [removedHere.conflicts[0].id]: 'use_discovery' }), [FAMILY]);
  const removedThere = mergeImportantDestinations(BASE, [edited, FAMILY], [FAMILY]);
  assert.deepEqual([removedThere.conflicts[0].current, removedThere.conflicts[0].discovery], [null, edited]);
  assert.deepEqual(applyDestinationChoices(removedThere.slots, {}), [FAMILY], 'kept removed until answered');
  assert.deepEqual(applyDestinationChoices(removedThere.slots, { [removedThere.conflicts[0].id]: 'use_discovery' }), [edited, FAMILY]);
});

test('merge: removed on both devices → gone, no conflict', () => {
  const merge = mergeImportantDestinations(BASE, [FAMILY], [FAMILY]);
  assert.deepEqual(merge.merged, [FAMILY]);
  assert.deepEqual(merge.conflicts, []);
});

test('merge: two devices add a destination with the same name but a different place → a conflict', () => {
  const merge = mergeImportantDestinations([], [{ label: 'Work', address: 'A Street' }], [{ label: 'work', address: 'B Street' }]);
  assert.equal(merge.conflicts.length, 1);
  assert.equal(merge.merged.length, 1);
});

test('merge: more than ten destinations across devices is flagged, never truncated silently', () => {
  const many = (prefix, n) => Array.from({ length: n }, (_, i) => ({ label: `${prefix}${i}`, address: `${prefix} ${i} Road`, maxDriveMinutes: null }));
  const merge = mergeImportantDestinations([], many('A', 6), many('B', 6));
  assert.equal(merge.overLimit, true);
});

test('a destination conflict shows each side in words, only to its owner', () => {
  const conflict = { type: 'destination', label: 'Work' };
  assert.equal(conflictValueText(conflict, WORK), 'Work · 200 Main Street · within 30 minutes');
  assert.equal(conflictValueText(conflict, null), 'Removed');
});

test('plan: an essentials-only edit never re-sends destinations, whatever changed elsewhere', () => {
  const confirmed = doc();
  const draft = setSearchEssential(startProfileEdit(confirmed), 'budget', { value: '700000' });
  const plan = planProfileEdit(draft, confirmed, { importantDestinations: [WORK, GYM] }, { importantDestinations: BASE });
  assert.equal(plan.privateContext, null);
  assert.equal(plan.destinationMerge, null);
  assert.equal(plan.changed, true);
});

test('plan: destinations stay out of the shared document and out of Match', () => {
  const confirmed = doc();
  const draft = setImportantDestinations(startProfileEdit(confirmed), [WORK, FAMILY, SCHOOL]);
  const plan = planProfileEdit(draft, confirmed, { importantDestinations: [WORK, FAMILY, GYM] }, { importantDestinations: BASE });
  assert.deepEqual(labels(plan.privateContext.importantDestinations), ['Work', 'Family', 'Gym', 'School']);
  assert.ok(!JSON.stringify(plan.priorities).includes('Oak Lane'));
  assert.deepEqual(computeMatch({ price: 600000 }, plan.priorities), computeMatch({ price: 600000 }, confirmed));
});

/* ------------------------------- the draft marker ------------------------------- */

test('a profile edit’s draft is marked and never mistaken for a genuine Discovery', () => {
  const genuine = createHomeDiscoveryDraft(doc());
  assert.equal(isProfileEditDraft(genuine), false);
  assert.equal(discoveryDraftKind({ status: 'in_progress', draft: genuine }), 'discovery');
  assert.equal(hasUnfinishedDiscovery({ status: 'in_progress', draft: genuine }), true);
  const marked = normalizeHomeDiscoveryDraft({ ...genuine, profileEdit: { id: 'edit-1' } });
  assert.equal(isProfileEditDraft(marked), true, 'the marker survives normalization');
  assert.equal(discoveryDraftKind({ status: 'in_progress', draft: marked }), 'profile');
  assert.equal(hasUnfinishedDiscovery({ status: 'in_progress', draft: marked }), false);
  assert.equal(discoveryDraftKind({ status: 'confirmed', draft: genuine }), 'none');
  assert.equal(discoveryDraftKind(null), 'none');
});

/* ------------------------------ save and cancel ------------------------------ */

// The participant's rows, with the database's rules: a compare-and-swap
// document, the private context, and one Discovery draft row whose revision
// guards both save_home_discovery_draft and confirm_home_discovery_draft.
function store({ privateContext = { importantDestinations: BASE }, discovery = { status: 'confirmed', revision: 4, draft: createHomeDiscoveryDraft(doc()) } } = {}) {
  const db = {
    confirmed: doc(), version: 1, privateContext: clone(privateContext), discovery: clone(discovery), confirmationId: null,
    confirms: 0, draftSaves: 0, hooks: {},
  };
  const run = async (name) => { const hook = db.hooks[name]; if (hook) { delete db.hooks[name]; await hook(db); } };
  const services = {
    async load() {
      await run('load');
      if (db.offline) throw new TypeError('Failed to fetch');
      return { confirmed: clone(db.confirmed), updatedAt: `v${db.version}`, privateContext: clone(db.privateContext), discovery: db.discovery && clone(db.discovery) };
    },
    async writePriorities({ priorities, expectedUpdatedAt }) {
      await run('writePriorities');
      if (`v${db.version}` !== expectedUpdatedAt) return { saved: false };
      db.confirmed = clone(priorities); db.version += 1;
      return { saved: true, updatedAt: `v${db.version}` };
    },
    async saveDraft(draft, expected) {
      await run('saveDraft');
      if (db.offline) throw new TypeError('Failed to fetch');
      if ((db.discovery?.revision || 0) !== expected) throw Object.assign(new Error('conflict'), { code: DRAFT_CONFLICT });
      db.discovery = { status: 'in_progress', revision: expected + 1, draft: normalizeHomeDiscoveryDraft(draft) };
      db.draftSaves += 1;
      if (db.loseDraftSave) { db.loseDraftSave = false; throw new TypeError('Failed to fetch (response lost)'); }
      return { revision: db.discovery.revision };
    },
    async confirm({ reviewedRevision, confirmationId }) {
      await run('confirm');
      if (db.failConfirm) { db.failConfirm = false; throw new TypeError('Failed to fetch'); }
      if (db.discovery?.status === 'confirmed') {
        if (db.confirmationId === confirmationId) return { outcome: 'already_confirmed' };
        throw Object.assign(new Error('closed'), { code: DRAFT_CONFLICT });
      }
      if (!db.discovery || db.discovery.revision !== reviewedRevision) throw Object.assign(new Error('changed'), { code: DRAFT_CONFLICT });
      const plan = planHomeDiscoveryConfirmation(db.discovery.draft, db.confirmed);
      if (plan.conflicts.length) throw Object.assign(new Error('conflicts'), { code: CONFLICTS_UNRESOLVED, conflicts: plan.conflicts });
      db.confirmed = plan.priorities; db.version += 1;
      if (plan.privateContext) db.privateContext = clone(plan.privateContext);
      db.discovery = { ...db.discovery, status: 'confirmed', revision: db.discovery.revision + 1 };
      db.confirmationId = confirmationId;
      db.confirms += 1;
      if (db.loseConfirm) { db.loseConfirm = false; throw new TypeError('Failed to fetch (response lost)'); }
      return { outcome: 'confirmed' };
    },
    async confirmationStatus(id) {
      if (db.statusFails) throw new TypeError('Failed to fetch');
      if (!db.discovery) return 'none';
      if (db.discovery.status === 'confirmed') return db.confirmationId === id ? 'confirmed' : 'other';
      return 'in_progress';
    },
    async discardDraft(revision) {
      if (db.discovery?.status !== 'in_progress' || db.discovery.revision !== revision) return false;
      db.discovery = null;
      return true;
    },
  };
  return { db, services };
}

let ids = 0;
const makeId = () => `id-${(ids += 1)}`;
// One device's edit: what it loaded, and its changes on top.
async function device(services, change) {
  const state = await services.load();
  return { draft: change(startProfileEdit(state.confirmed), state), attempt: {}, basePrivate: state.privateContext };
}
const destinations = (list) => (draft) => setImportantDestinations(draft, list);
const save = (services, edit) => runProfileSave({ services, editDraft: edit.draft, attempt: edit.attempt, basePrivate: edit.basePrivate, makeId });

test('two devices add different destinations: both kept, each confirmed once', async () => {
  const { db, services } = store();
  const a = await device(services, destinations([WORK, FAMILY, SCHOOL]));
  const b = await device(services, destinations([WORK, FAMILY, GYM]));
  assert.equal((await save(services, b)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal((await save(services, a)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.deepEqual(labels(db.privateContext.importantDestinations), ['Work', 'Family', 'Gym', 'School']);
  assert.equal(db.confirms, 2);
});

test('two devices confirm at the same moment: the second is planned again, never overwrites', async () => {
  const { db, services } = store();
  const a = await device(services, destinations([WORK, FAMILY, SCHOOL]));
  const b = await device(services, destinations([WORK, FAMILY, GYM]));
  // B saves its draft and confirms between A's draft save and A's confirmation.
  db.hooks.confirm = async () => { assert.equal((await save(services, b)).outcome, PROFILE_SAVE_OUTCOMES.SAVED); };
  assert.equal((await save(services, a)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.deepEqual(labels(db.privateContext.importantDestinations), ['Work', 'Family', 'Gym', 'School']);
});

test('two devices edit the same destination: the second sees a conflict and nothing is written until it chooses', async () => {
  const { db, services } = store();
  const a = await device(services, destinations([{ ...WORK, maxDriveMinutes: 45 }, FAMILY]));
  const b = await device(services, destinations([{ ...WORK, maxDriveMinutes: 60 }, FAMILY]));
  await save(services, b);
  const before = clone(db.privateContext);
  const result = await save(services, a);
  assert.equal(result.outcome, PROFILE_SAVE_OUTCOMES.CONFLICTS);
  assert.equal(result.conflicts[0].type, 'destination');
  assert.deepEqual(db.privateContext, before, 'nothing written');
  // The buyer keeps their edit; the next save is a plain update on top.
  const latest = await services.load();
  a.draft = setImportantDestinations(a.draft, applyDestinationChoices(result.destinationMerge.slots, { [result.conflicts[0].id]: 'use_discovery' }));
  a.basePrivate = latest.privateContext;
  assert.equal((await save(services, a)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(db.privateContext.importantDestinations[0].maxDriveMinutes, 45);
});

test('one device removes a destination while another edits it: a conflict', async () => {
  const { db, services } = store();
  const a = await device(services, destinations([FAMILY]));
  const b = await device(services, destinations([{ ...WORK, maxDriveMinutes: 60 }, FAMILY]));
  await save(services, b);
  const result = await save(services, a);
  assert.equal(result.outcome, PROFILE_SAVE_OUTCOMES.CONFLICTS);
  assert.deepEqual([result.conflicts[0].current.maxDriveMinutes, result.conflicts[0].discovery], [60, null]);
  assert.equal(db.privateContext.importantDestinations.length, 2, 'the edited destination is still there');
});

test('an essentials edit while destinations change elsewhere: saved, the other device’s destinations kept', async () => {
  const { db, services } = store();
  const a = await device(services, (draft) => setSearchEssential(draft, 'budget', { value: '700000' }));
  const b = await device(services, destinations([WORK, FAMILY, GYM]));
  await save(services, b);
  const confirms = db.confirms;
  assert.equal((await save(services, a)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(db.confirmed.budget.value, '700000');
  assert.deepEqual(labels(db.privateContext.importantDestinations), ['Work', 'Family', 'Gym']);
  assert.equal(db.confirms, confirms, 'no confirmation: destinations untouched');
});

test('a failed confirmation, then Cancel: no unfinished draft is left behind', async () => {
  const { db, services } = store();
  const a = await device(services, destinations([WORK]));
  db.failConfirm = true;
  assert.equal((await save(services, a)).outcome, PROFILE_SAVE_OUTCOMES.FAILED);
  assert.equal(discoveryDraftKind(db.discovery), 'profile', 'the edit’s draft, marked as such');
  const settled = await settleProfileEditOnCancel({ services, editDraft: a.draft, attempt: a.attempt, basePrivate: a.basePrivate });
  assert.equal(settled.status, 'discarded');
  assert.equal(db.discovery, null, 'removed');
  assert.deepEqual(labels(db.privateContext.importantDestinations), ['Work', 'Family'], 'nothing saved');
});

test('a failed confirmation, then retry: the same draft is confirmed once', async () => {
  const { db, services } = store();
  const a = await device(services, destinations([WORK]));
  db.failConfirm = true;
  await save(services, a);
  const saves = db.draftSaves;
  assert.equal((await save(services, a)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(db.draftSaves, saves, 'the saved draft is reused');
  assert.equal(db.confirms, 1);
});

test('a lost draft-save answer: recognised as this edit’s draft and confirmed, written once', async () => {
  const { db, services } = store();
  const a = await device(services, destinations([WORK, FAMILY, SCHOOL]));
  db.loseDraftSave = true;
  assert.equal((await save(services, a)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(db.draftSaves, 1, 'not saved twice');
  assert.equal(db.confirms, 1);
  assert.deepEqual(labels(db.privateContext.importantDestinations), ['Work', 'Family', 'School']);
});

test('a lost confirmation answer: recovered without confirming twice', async () => {
  const { db, services } = store();
  const a = await device(services, destinations([WORK, FAMILY, SCHOOL]));
  db.loseConfirm = true;
  const first = await save(services, a);
  assert.deepEqual([first.outcome, first.recovered], [PROFILE_SAVE_OUTCOMES.SAVED, true]);
  assert.equal((await save(services, a)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(db.confirms, 1);
});

test('a lost confirmation answer and no status: "unknown"; Cancel then never claims it was discarded', async () => {
  const { db, services } = store();
  const a = await device(services, destinations([WORK, FAMILY, SCHOOL]));
  db.loseConfirm = true;
  db.statusFails = true;
  assert.equal((await save(services, a)).outcome, PROFILE_SAVE_OUTCOMES.UNKNOWN);
  assert.equal((await settleProfileEditOnCancel({ services, editDraft: a.draft, attempt: a.attempt, basePrivate: a.basePrivate })).status, 'unknown');
  db.statusFails = false;
  assert.equal((await settleProfileEditOnCancel({ services, editDraft: a.draft, attempt: a.attempt, basePrivate: a.basePrivate })).status, 'saved',
    'once it can be checked, it says the change went through');
  assert.equal(db.confirms, 1);
});

test('a lost priorities answer, then Cancel: reports "saved" when the change is there', async () => {
  const { db, services } = store();
  const a = await device(services, (draft) => setSearchEssential(draft, 'budget', { value: '710000' }));
  db.hooks.writePriorities = async () => { db.hooks.load = async () => { db.offline = true; }; };
  const original = services.writePriorities;
  services.writePriorities = async (args) => { const result = await original(args); throw Object.assign(new TypeError('lost'), { result }); };
  assert.equal((await save(services, a)).outcome, PROFILE_SAVE_OUTCOMES.UNKNOWN);
  db.offline = false;
  services.writePriorities = original;
  assert.equal((await settleProfileEditOnCancel({ services, editDraft: a.draft, attempt: a.attempt, basePrivate: a.basePrivate })).status, 'saved');
});

test('a genuine unfinished Discovery is never overwritten, removed or mistaken for this edit — even with identical content', async () => {
  const confirmed = doc();
  const edited = setImportantDestinations(startProfileEdit(confirmed), [WORK]);
  // A Discovery the buyer started that happens to hold exactly the same answers.
  const genuine = normalizeHomeDiscoveryDraft(edited);
  const { db, services } = store({ discovery: { status: 'in_progress', revision: 7, draft: genuine } });
  const a = { draft: edited, attempt: {}, basePrivate: { importantDestinations: BASE } };
  assert.equal((await save(services, a)).outcome, PROFILE_SAVE_OUTCOMES.DISCOVERY_IN_PROGRESS);
  assert.equal((await settleProfileEditOnCancel({ services, editDraft: a.draft, attempt: a.attempt, basePrivate: a.basePrivate })).status, 'discarded');
  assert.deepEqual([db.discovery.status, db.discovery.revision], ['in_progress', 7]);
  assert.deepEqual(db.discovery.draft, genuine);
  assert.equal(db.confirms, 0);
  // Other sections still save.
  const b = await device(services, (draft) => setSearchEssential(draft, 'bedsMin', { value: '4' }));
  assert.equal((await save(services, b)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.deepEqual([db.discovery.status, db.discovery.revision], ['in_progress', 7]);
});

test('Cancel removes only this edit’s draft: a newer draft from another tab is left alone', async () => {
  const { db, services } = store();
  const a = await device(services, destinations([WORK]));
  db.failConfirm = true;
  await save(services, a);
  // Another tab's profile edit replaces A's unconfirmed draft.
  const b = await device(services, destinations([WORK, FAMILY, GYM]));
  db.failConfirm = true;
  await save(services, b);
  const theirs = clone(db.discovery);
  await settleProfileEditOnCancel({ services, editDraft: a.draft, attempt: a.attempt, basePrivate: a.basePrivate });
  assert.deepEqual(db.discovery, theirs);
});

test('a stray profile draft (a closed tab) is replaced by the next profile save, never confirmed as it stands', async () => {
  const { db, services } = store();
  const a = await device(services, destinations([WORK]));
  db.failConfirm = true;
  await save(services, a); // the tab is then closed: its draft stays, inert
  const b = await device(services, destinations([WORK, FAMILY, GYM]));
  assert.equal(hasUnfinishedDiscovery((await services.load()).discovery), false, 'not shown as a Discovery');
  assert.equal((await save(services, b)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.deepEqual(labels(db.privateContext.importantDestinations), ['Work', 'Family', 'Gym'], 'the closed tab’s removal of Family was never confirmed');
});

test('Cancel with nothing ever sent: discarded without touching anything', async () => {
  const { db, services } = store();
  const before = clone(db);
  assert.equal((await settleProfileEditOnCancel({ services, editDraft: startProfileEdit(doc()), attempt: {}, basePrivate: null })).status, 'discarded');
  assert.deepEqual({ ...db, hooks: {} }, { ...before, hooks: {} });
});

test('another preset change in the same destination save still merges with priorities saved elsewhere', async () => {
  const { db, services } = store();
  const a = await device(services, (draft) => setImportantDestinations(selectPreset(draft, 'lifestyle.playroom'), [WORK, FAMILY, SCHOOL]));
  const b = await device(services, (draft) => setSearchEssential(draft, 'bedsMin', { value: '4' }));
  await save(services, b);
  assert.equal((await save(services, a)).outcome, PROFILE_SAVE_OUTCOMES.SAVED);
  assert.equal(db.confirmed.bedsMin.value, '4');
  assert.ok(db.confirmed.features.tiers.Playroom);
  assert.deepEqual(labels(db.privateContext.importantDestinations), ['Work', 'Family', 'School']);
});
