// Touring Experience D2 — Post-Tour Reflections
// (docs/touring-experience/d2-implementation.md): the flag matrix, strip and
// entry copy, reflection operations and outcomes, the optional answers step,
// item-level sharing, conditional personal writes and the legacy retirement.
// The database half is touring-d2-db.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { homeDiscoveryV9Enabled, touringExperienceEnabled, tourReflectionsEnabled } from '../src/lib/featureFlags.js';
import {
  boardTourRecord, favoriteExcerpt, FEELINGS, feelingLabel, isFeeling, notesExcerpt, NOTES_LIMIT, reflectHref, reflectionEntry,
  REFLECTION_ENTRY_LABELS, REFLECTION_FAVORITES_EMPTY, REFLECTION_TUTORIAL_LINE, tourStripCopy,
} from '../src/lib/touringLifecycle.js';
import {
  answerCandidates, createReflectionOperation, OUTCOME_COPY, reflectionOperationFor, reflectionOutcome, runReflectionOperation,
  runSharingChange, sharingSummary, validateReflectionDraft,
} from '../src/lib/tourReflectionFlow.js';
import {
  answersToWrite, archiveOwnHome, personalAnswerPatch, personalFieldsFromRow, savePostTourAnswers, updateOwnPersonalStateIf, PERSONAL_WRITE_ATTEMPTS,
} from '../src/lib/supabase/personalAnswers.js';
import { TourReflectionError, TOUR_RESULTS } from '../src/lib/supabase/tourReflections.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { addCriterion } from '../src/lib/searchProfile.js';
import { computeMatch } from '../src/lib/matching.js';

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');

/* ------------------------------------ flags ------------------------------------ */

test('flags: Reflections needs Touring as well; every combination; Home Discovery V9 independent', () => {
  const matrix = [
    [{}, false, false],
    [{ FLH_TOURING_EXPERIENCE: 'on' }, true, false],
    [{ FLH_TOUR_REFLECTIONS: 'on' }, false, false],
    [{ FLH_TOURING_EXPERIENCE: 'on', FLH_TOUR_REFLECTIONS: 'on' }, true, true],
  ];
  for (const [env, touring, reflections] of matrix) {
    assert.equal(touringExperienceEnabled(env), touring, JSON.stringify(env));
    assert.equal(tourReflectionsEnabled(env), reflections, JSON.stringify(env));
    assert.equal(homeDiscoveryV9Enabled(env), false, 'V9 untouched by touring flags');
  }
  assert.equal(tourReflectionsEnabled({ FLH_TOURING_EXPERIENCE: 'on', FLH_TOUR_REFLECTIONS: 'off' }), false);
  assert.equal(homeDiscoveryV9Enabled({ FLH_HOME_DISCOVERY_V9: 'on' }), true);
  assert.equal(tourReflectionsEnabled({ FLH_HOME_DISCOVERY_V9: 'on' }), false);
});

test('flags: the reflect route is a 404 before any work unless both flags and eligibility hold', () => {
  const page = read('src/app/(app)/tour/[homeId]/reflect/page.js');
  assert.match(page, /if \(!tourReflectionsEnabled\(\)\) notFound\(\);/);
  assert.ok(page.indexOf('notFound()') < page.indexOf('createClient()'));
  assert.match(page, /if \(!access\?\.reflections\) notFound\(\);/);
  const access = read('src/lib/supabase/touringAccess.js');
  assert.match(access, /return \{ role, searchId: search\.id, reflections: tourReflectionsEnabled\(\) \};/);
  assert.match(access, /if \(!touringExperienceEnabled\(\) \|\| !search\?\.id \|\| !userId\) return null;/);
});

/* ------------------------------- strip and entry ------------------------------- */

const reflected = { tourStartedAt: '2026-12-10T15:00:00Z', reflectedAt: '2026-12-10T16:00:00Z', revision: 3, feeling: 'home', notes: 'Loved the morning light.\nKitchen small.' };

test('strip: D1 copy unchanged with reflections off; reflections add the action and a Favorite excerpt', () => {
  for (const state of ['standard', 'want', 'started', 'favorite', 'toured', 'archived']) {
    assert.deepEqual(tourStripCopy(state, reflected), tourStripCopy(state, reflected, { reflections: false }));
    const { label, action, excerpt } = tourStripCopy(state, reflected);
    assert.equal(excerpt, undefined);
    assert.doesNotMatch(`${label} ${action}`, /impression|share|notes|“/i);
  }
  assert.equal(tourStripCopy('started', null, { reflections: true }).action, 'Share your impressions');
  const fav = tourStripCopy('favorite', reflected, { reflections: true });
  assert.match(fav.label, /^Favorite · Toured /);
  assert.equal(fav.excerpt, '“Loved the morning light.”');
  assert.equal(tourStripCopy('favorite', { ...reflected, notes: '' }, { reflections: true }).excerpt, 'Yes, I could see myself here.');
  assert.deepEqual(tourStripCopy('favorite', null, { reflections: true }), { label: 'Favorite', action: null }, 'a legacy Favorite has no reflection to show');
});

test('feelings, excerpts and the board record never carry full notes', () => {
  assert.deepEqual(FEELINGS.map((f) => f.value ?? f.key ?? f), ['home', 'unsure', 'not_home']);
  for (const value of ['home', 'unsure', 'not_home']) assert.equal(isFeeling(value), true);
  for (const value of ['', null, 'love', 'HOME']) assert.equal(isFeeling(value), false);
  assert.equal(feelingLabel('home'), 'Yes, I could see myself here.');
  assert.equal(feelingLabel('unsure'), 'I’m still thinking about it.');
  assert.equal(feelingLabel('not_home'), 'It didn’t feel like home.');
  assert.equal(NOTES_LIMIT, 4000);
  assert.equal(notesExcerpt('\n\n  first line  \nsecond'), 'first line');
  assert.equal(notesExcerpt(''), null);
  const long = notesExcerpt('x'.repeat(500));
  assert.ok(long.length <= 90 && long.endsWith('…'));
  assert.equal(favoriteExcerpt({ ...reflected, reflectedAt: null }), null);

  assert.deepEqual(boardTourRecord(reflected), { tourStartedAt: reflected.tourStartedAt, reflectedAt: reflected.reflectedAt, revision: 3 }, 'D1 shape exactly');
  const d2 = boardTourRecord(reflected, { reflections: true });
  assert.equal(d2.feeling, 'home');
  assert.equal(d2.excerpt, 'Loved the morning light.');
  assert.equal('notes' in d2, false);
  assert.equal(boardTourRecord(d2, { reflections: true }).excerpt, d2.excerpt, 'idempotent on an already trimmed record');
});

test('entry points: edit with a reflection, share after a visit, nothing before one', () => {
  assert.equal(reflectionEntry({ status: 'Saved' }, reflected), 'edit');
  assert.equal(reflectionEntry({ status: 'Saved', touredAt: '2026-12-01' }, null), 'share');
  assert.equal(reflectionEntry({ status: 'Want to Tour' }, { tourStartedAt: '2026-12-11T10:00:00Z', reflectedAt: null }), 'share');
  assert.equal(reflectionEntry({ status: 'Saved' }, null), null);
  assert.equal(reflectionEntry({ status: 'Want to Tour' }, null), null);
  assert.deepEqual(REFLECTION_ENTRY_LABELS, { edit: 'Edit my reflection', share: 'Share your impressions' });
  assert.equal(reflectHref('a b'), '/tour/a%20b/reflect');
  assert.equal(reflectHref('h1', { edit: true }), '/tour/h1/reflect?edit=1');
});

/* ------------------------------ reflection operation ------------------------------ */

test('draft validation: a feeling is required; notes up to 4,000 characters', () => {
  assert.deepEqual(validateReflectionDraft({ feeling: 'home', notes: '' }), {});
  assert.ok(validateReflectionDraft({ feeling: null, notes: '' }).feeling);
  assert.deepEqual(validateReflectionDraft({ feeling: 'unsure', notes: 'x'.repeat(4000) }), {});
  assert.match(validateReflectionDraft({ feeling: 'unsure', notes: 'x'.repeat(4001) }).notes, /4,000/);
});

test('operations: a retry of the identical draft reuses the op; any change gets a new one at the read revision', () => {
  let n = 0;
  const id = () => `op-${++n}`;
  const op = createReflectionOperation({ revision: 4 }, { feeling: 'home', notes: 'a' }, id);
  assert.deepEqual(op, { opId: 'op-1', expectedRevision: 4, feeling: 'home', notes: 'a' });
  assert.equal(reflectionOperationFor({ revision: 9 }, { feeling: 'home', notes: 'a' }, op, id), op);
  const changed = reflectionOperationFor({ revision: 5 }, { feeling: 'home', notes: 'ab' }, op, id);
  assert.deepEqual(changed, { opId: 'op-2', expectedRevision: 5, feeling: 'home', notes: 'ab' });
  assert.equal(createReflectionOperation(null, { feeling: 'unsure' }, id).expectedRevision, 0);
});

const op = { opId: 'op-1', expectedRevision: 2, feeling: 'home', notes: 'n' };
const lifecycle = (extra = {}) => ({ is_favorite: true, toured_at: '2026-12-11T00:00:00Z', status: 'Saved', previous_feeling: null, favorite_removed: false, favorite_added: true, ...extra });

test('run: only applied / already_applied confirm; conflict, forbidden, invalid and lost answers are told apart', async () => {
  const record = { feeling: 'home', notes: 'n', revision: 3 };
  const ok = await runReflectionOperation({}, 'h1', op, { complete: async () => ({ result: TOUR_RESULTS.APPLIED, record, lifecycle: lifecycle() }) });
  assert.equal(ok.outcome, 'saved');
  assert.equal(ok.superseded, false);
  assert.equal(ok.pending, null);

  const replay = await runReflectionOperation({}, 'h1', op, { complete: async () => ({ result: TOUR_RESULTS.ALREADY_APPLIED, record: { ...record, feeling: 'unsure' }, lifecycle: null }) });
  assert.equal(replay.outcome, 'saved');
  assert.equal(replay.superseded, true, 'a replay whose values were later replaced shows the current row');
  assert.match(replay.message, /newer version/);

  const conflict = await runReflectionOperation({}, 'h1', op, { complete: async () => ({ result: TOUR_RESULTS.CONFLICT, record: { ...record, revision: 7 }, lifecycle: null }) });
  assert.equal(conflict.outcome, 'conflict');
  assert.equal(conflict.record.revision, 7);

  const forbidden = await runReflectionOperation({}, 'h1', op, { complete: async () => { throw new TourReflectionError('forbidden', 'no'); } });
  assert.equal(forbidden.outcome, 'forbidden');

  const invalid = await runReflectionOperation({}, 'h1', op, { complete: async () => { throw Object.assign(new Error('x'), { cause: { code: '22001' } }); } });
  assert.equal(invalid.outcome, 'invalid');
  assert.equal(invalid.pending, null);

  const lost = await runReflectionOperation({}, 'h1', op, { complete: async () => { throw new TypeError('Failed to fetch'); } });
  assert.equal(lost.outcome, 'uncertain');
  assert.equal(lost.pending, op, 'the same operation is kept for Try again');
  assert.doesNotMatch(lost.message, /^(Saved|Your reflection is saved)/);
});

test('outcome: positive / undecided / negative / updated per §3.2; archive offered, never automatic', () => {
  const positive = reflectionOutcome({ result: 'applied', record: { feeling: 'home' }, lifecycle: lifecycle() });
  assert.deepEqual([positive.kind, positive.favorite, positive.favoriteAdded, positive.offerArchive], ['positive', true, true, false]);

  const undecided = reflectionOutcome({ result: 'applied', record: { feeling: 'unsure' }, lifecycle: lifecycle({ is_favorite: false, favorite_added: false, favorite_removed: true }) });
  assert.deepEqual([undecided.kind, undecided.favorite, undecided.favoriteRemoved, undecided.offerArchive], ['undecided', false, true, false]);

  const negative = reflectionOutcome({ result: 'applied', record: { feeling: 'not_home' }, lifecycle: lifecycle({ is_favorite: false, favorite_added: false }) });
  assert.deepEqual([negative.kind, negative.offerArchive, negative.archived], ['negative', true, false]);
  assert.equal(reflectionOutcome({ result: 'applied', record: { feeling: 'not_home' }, lifecycle: lifecycle({ status: 'Archived' }) }).offerArchive, false);

  const notesOnly = reflectionOutcome({ result: 'applied', record: { feeling: 'home' }, lifecycle: lifecycle({ previous_feeling: 'home', is_favorite: false, favorite_added: false }) });
  assert.equal(notesOnly.kind, 'updated');
  assert.equal(notesOnly.favorite, false, 'a manually removed Favorite stays removed after a notes-only edit');

  const replay = reflectionOutcome({ result: 'already_applied', record: { feeling: 'home' }, lifecycle: null, home: { isFavorite: true } });
  assert.equal(replay.favoriteAdded, false, 'a replay claims no lifecycle change');
  assert.deepEqual(Object.keys(OUTCOME_COPY).sort(), ['negative', 'positive', 'undecided', 'updated']);
  assert.equal(OUTCOME_COPY.positive.title, 'A little closer to home.');
});

test('complete_home_reflection implements §3.2 Favorite and Toured rules (database function body)', () => {
  const sql = read('supabase/migrations/2026-12-11-home-tour-reflections.sql');
  const body = sql.slice(sql.indexOf('create or replace function public.complete_home_reflection'));
  assert.match(body, /when p_feeling\s*=\s*'home' and v_prev is distinct from 'home' then true/);
  assert.match(body, /when p_feeling\s*<>\s*'home' and \(v_prev is null or v_prev\s*=\s*'home'\) then false/);
  assert.match(body, /coalesce\([^)]*toured_at/);
});

/* ---------------------------------- answers step ---------------------------------- */

const purchase = (extra = {}) => normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy', ...extra });
const add = (p, categoryKey, label, tier) => addCriterion(p, { categoryKey, label, kind: 'check' }, tier);

test('answers: only unknown, visit-observable, personal Yes / No Must Have and Important items', () => {
  let p = purchase({ bedsMin: { value: 3, tier: 'must' } });
  p = add(p, 'exterior', 'Fenced yard', 'must');
  p = add(p, 'features', 'Fireplace', 'important');
  p = add(p, 'features', 'Kitchen Island', 'important');
  p = add(p, 'features', 'Soaking Tub', 'nice');
  const home = { checks: { 'features:Kitchen Island': true }, ratings: {} };
  const candidates = answerCandidates(home, p);
  assert.deepEqual(candidates.map((c) => [c.key, c.tier]), [['exterior:Fenced yard', 'must'], ['features:Fireplace', 'important']]);
  assert.ok(!candidates.some((c) => c.key === 'beds'), 'numeric facts are never asked');
  assert.deepEqual(answerCandidates(home, null), []);
  assert.deepEqual(answerCandidates({ checks: { 'exterior:Fenced yard': 'no', 'features:Fireplace': true, 'features:Kitchen Island': 'no' }, ratings: {} }, p), []);
});

test('answers: Unsure and unanswered are never written; shared facts and unlisted keys are refused', () => {
  const allowed = ['exterior:Fenced yard', 'features:Fireplace', 'features:Pets Allowed'];
  const entries = answersToWrite({ 'exterior:Fenced yard': true, 'features:Fireplace': 'unsure', 'features:Pets Allowed': true, 'features:Pool': true, other: 'no' }, allowed);
  assert.deepEqual(entries, [['exterior:Fenced yard', true]]);
  assert.deepEqual(answersToWrite({ 'exterior:Fenced yard': false }, allowed), [], 'false is never written (Unknown ≠ No)');
  const patch = personalAnswerPatch({ checks: { 'features:Fireplace': true }, ratings: {} }, [['exterior:Fenced yard', 'no']], 'purchase');
  assert.deepEqual(patch.checks, { 'features:Fireplace': true, 'exterior:Fenced yard': 'no' });
  assert.throws(() => personalAnswerPatch({ checks: {} }, [['features:Pets Allowed', true]], 'purchase'));
});

test('answers change Match only through the existing answer semantics', () => {
  let p = purchase();
  p = add(p, 'exterior', 'Fenced yard', 'must');
  const before = computeMatch({ checks: {}, ratings: {} }, p);
  const patch = personalAnswerPatch({ checks: {}, ratings: {} }, [['exterior:Fenced yard', true]], 'purchase');
  const after = computeMatch({ checks: patch.checks, ratings: patch.ratings }, p);
  assert.notDeepEqual(after, before);
  assert.equal(after.allSelected.find((c) => c.key === 'exterior:Fenced yard').met, true);
});

/* ---------------------------- conditional personal writes ---------------------------- */

// A tiny stand-in for the PostgREST builder: rows keyed by home|user, updated_at
// moves on every write (the hms_set_updated_at trigger), and `interfere`
// simulates another tab writing between the read and the conditional update.
function fakeClient(rows, { interfere = 0 } = {}) {
  let clock = 1;
  const calls = [];
  let pending = interfere;
  const builder = () => {
    const state = { filters: {}, patch: null };
    const api = {
      select() { return api; },
      update(patch) { state.patch = patch; return api; },
      eq(column, value) { state.filters[column] = value; return api; },
      async maybeSingle() {
        calls.push({ op: 'read' });
        const row = rows[`${state.filters.home_id}|${state.filters.user_id}`];
        return { data: row ? structuredClone(row) : null, error: null };
      },
      then(resolve) {
        const key = `${state.filters.home_id}|${state.filters.user_id}`;
        calls.push({ op: 'update', patch: state.patch, expect: state.filters.updated_at });
        if (pending > 0) { pending -= 1; rows[key] = { ...rows[key], updated_at: `t${(clock += 1)}` }; }
        const row = rows[key];
        if (!row || row.updated_at !== state.filters.updated_at) return resolve({ data: [], error: null });
        rows[key] = { ...row, ...state.patch, updated_at: `t${(clock += 1)}` };
        return resolve({ data: [structuredClone(rows[key])], error: null });
      },
    };
    return api;
  };
  return { from: () => builder(), calls };
}

const row = () => ({ home_id: 'h1', user_id: 'u1', status: 'Saved', toured_at: '2026-12-11T00:00:00Z', is_favorite: false, reaction: null, rejection_reason: '', ratings: {}, checks: { 'features:Fireplace': true }, updated_at: 't1' });

test('conditional write: only changed columns, conditioned on the updated_at read', async () => {
  const rows = { 'h1|u1': row() };
  const client = fakeClient(rows);
  const result = await savePostTourAnswers(client, { homeId: 'h1', userId: 'u1', answers: { 'exterior:Fenced yard': true }, allowedKeys: ['exterior:Fenced yard'], searchType: 'purchase' });
  assert.equal(result.changed, true);
  const update = client.calls.find((c) => c.op === 'update');
  assert.deepEqual(Object.keys(update.patch), ['checks'], 'ratings unchanged is not written; status, Favorite never');
  assert.equal(update.expect, 't1');
  assert.deepEqual(rows['h1|u1'].checks, { 'features:Fireplace': true, 'exterior:Fenced yard': true });
  const none = await savePostTourAnswers(fakeClient(rows), { homeId: 'h1', userId: 'u1', answers: { 'exterior:Fenced yard': 'unsure' }, allowedKeys: ['exterior:Fenced yard'] });
  assert.equal(none.written, 0);
});

test('conditional write: a newer write in between is merged, never overwritten; bounded retries', async () => {
  const rows = { 'h1|u1': row() };
  const result = await updateOwnPersonalStateIf(fakeClient(rows, { interfere: 1 }), { homeId: 'h1', userId: 'u1', derive: (r) => ({ checks: { ...r.checks, x: true } }) });
  assert.equal(result.attempts, 2);
  await assert.rejects(
    updateOwnPersonalStateIf(fakeClient({ 'h1|u1': row() }, { interfere: PERSONAL_WRITE_ATTEMPTS }), { homeId: 'h1', userId: 'u1', derive: () => ({ checks: { x: true } }) }),
    (error) => error.code === 'contended',
  );
  await assert.rejects(updateOwnPersonalStateIf(fakeClient({}), { homeId: 'h1', userId: 'u1', derive: () => ({ status: 'x' }) }), (error) => error.code === 'missing');
});

test('archive after a negative reflection writes status and reason only, and only when asked', async () => {
  const rows = { 'h1|u1': { ...row(), is_favorite: true } };
  const client = fakeClient(rows);
  await archiveOwnHome(client, { homeId: 'h1', userId: 'u1' });
  const update = client.calls.find((c) => c.op === 'update');
  assert.deepEqual(Object.keys(update.patch).sort(), ['status']);
  assert.equal(rows['h1|u1'].toured_at, '2026-12-11T00:00:00Z');
  assert.equal(rows['h1|u1'].status, 'Archived');
  const fields = personalFieldsFromRow(rows['h1|u1']);
  assert.equal(fields.personalUpdatedAt, rows['h1|u1'].updated_at);
  assert.equal(fields.touredAt, '2026-12-11T00:00:00Z');
});

/* ------------------------------------- sharing ------------------------------------- */

test('sharing summary: private by default; each item is told apart (full matrix: touring-d2-review.test.js)', () => {
  const sam = { userId: 'u2', displayName: 'Sam' };
  assert.equal(sharingSummary(null, { partner: sam }), 'Private to you.');
  assert.equal(sharingSummary({ shareFeeling: true, sharedWithUserId: 'u2' }, { partner: sam }), 'How you felt is shared with Sam. Your notes are private to you.');
  assert.equal(sharingSummary({ shareNotes: true, sharedWithUserId: 'u2' }, { partner: sam }), 'Your notes are shared with Sam. How you felt is private to you.');
  assert.equal(sharingSummary({ shareFeeling: true, shareNotes: true, sharedWithUserId: 'u2' }, { partner: { userId: 'u2' } }), 'How you felt and your notes are shared with your co-buyer.');
});

test('sharing change: applied or conflict from one write; a lost answer re-reads and is never resent', async () => {
  const record = { homeId: 'h1', revision: 2, shareFeeling: false, shareNotes: false };
  let updates = 0;
  const update = async (_c, _u, _r, intended) => { updates += 1; return { result: 'applied', record: { ...record, ...intended, revision: 3 } }; };
  const applied = await runSharingChange({}, { userId: 'u1', record, next: { shareFeeling: true }, partnerId: 'u2' }, { update, reconcile: async () => assert.fail() });
  assert.equal(applied.outcome, 'applied');
  assert.equal(applied.record.shareNotes, false, 'the other item is unchanged');

  const conflict = await runSharingChange({}, { userId: 'u1', record, next: { shareFeeling: true }, partnerId: 'u2' }, { update: async () => ({ result: 'conflict', record: { ...record, revision: 5 } }), reconcile: async () => assert.fail() });
  assert.equal(conflict.outcome, 'conflict');

  updates = 0;
  let reconciled = 0;
  const lost = await runSharingChange({}, { userId: 'u1', record, next: { shareNotes: true }, partnerId: 'u2' }, {
    update: async () => { updates += 1; throw new TypeError('Failed to fetch'); },
    reconcile: async () => { reconciled += 1; return { state: 'differs', record }; },
  });
  assert.deepEqual([lost.outcome, updates, reconciled], ['reconciled', 1, 1]);
  assert.doesNotMatch(lost.message, /^Shared/);

  const unconfirmed = await runSharingChange({}, { userId: 'u1', record, next: { shareNotes: true }, partnerId: 'u2' }, {
    update: async () => { throw new TypeError('Failed to fetch'); }, reconcile: async () => { throw new TypeError('offline'); },
  });
  assert.equal(unconfirmed.outcome, 'unconfirmed');

  const forbidden = await runSharingChange({}, { userId: 'u1', record, next: { shareNotes: true }, partnerId: 'u2' }, {
    update: async () => { throw new TourReflectionError('forbidden', 'no'); }, reconcile: async () => assert.fail(),
  });
  assert.equal(forbidden.outcome, 'forbidden');
});

test('sharing write: both off clears the target; revision guarded (data layer source)', () => {
  const data = read('src/lib/supabase/tourReflections.js');
  assert.match(data, /shared_with_user_id: \(shareFeeling \|\| shareNotes\) \? sharedWithUserId : null,/);
  assert.match(data, /\.eq\('id', record\.id\)\.eq\('revision', expected\)/);
  const ui = read('src/components/touring/YourReflection.jsx');
  assert.match(ui, /loadSharedTourReflections/);
  assert.doesNotMatch(ui, /from\('home_tour_reflections'\)\.select/, 'others’ reflections only through the resolver');
});

/* ------------------------------ writes and boundaries ------------------------------ */

test('reflection writes go only through complete_home_reflection; never legacy reaction, ratings or homes.notes', () => {
  const flow = read('src/components/touring/TourReflectionFlow.jsx') + read('src/lib/tourReflectionFlow.js');
  assert.match(flow, /completeHomeReflection/);
  assert.doesNotMatch(flow, /saveHomePersonalState|saveHomeNotes|applyPostTourVerdict|\breaction\s*:|homes'\)\.update|from\('homes'\)/);
  const answers = read('src/lib/supabase/personalAnswers.js');
  assert.doesNotMatch(answers, /from\('homes'\)|\bis_favorite\s*:|\btoured_at\s*:|\breaction\s*:(?!\s*row\.)/, 'answers never write shared facts, Favorite or Toured');
  for (const path of ['src/components/touring/TourReflectionFlow.jsx', 'src/components/touring/YourReflection.jsx', 'src/lib/tourReflectionFlow.js']) {
    const source = read(path);
    assert.doesNotMatch(source, /new Notification|PushNotifications|geolocation|localStorage|sessionStorage|indexedDB|setInterval/, path);
  }
});

test('never "Saved" before a confirmation (flow source)', () => {
  const flow = read('src/components/touring/TourReflectionFlow.jsx');
  assert.match(flow, /Save my reflection/);
  assert.match(flow, /Your answers weren’t saved\. Your reflection is safe\./);
  assert.match(flow, /Did it feel like home\?/);
  assert.match(flow, /Could you picture yourself living here\?/);
  assert.match(flow, /Anything you want to remember\?/);
  assert.match(flow, /Did you find any answers\?/);
  assert.match(flow, /Save my answers/);
  assert.match(flow, /Skip for now/);
  assert.match(flow, /Archive this home/);
  assert.match(flow, /Keep in my homes for now/);
});

/* ------------------------------- legacy retirement ------------------------------- */

test('legacy entry points are retired only with reflections on, and unchanged with them off', () => {
  const board = read('src/components/HomesBoard.jsx');
  assert.match(board, /const reflectionsOn = touringBoard && Boolean\(touring\?\.reflections\);/);
  assert.match(board, /!tourStrip\?\.reflections && onOpenPostTour/);
  assert.match(board, /I toured this home/, 'the D1 card action still exists with reflections off');
  assert.match(board, /REFLECTION_FAVORITES_EMPTY/);
  const overlay = read('src/components/HomeOverlay.jsx');
  assert.match(overlay, /onRecordTake=\{reflection \? null : /);
  assert.match(overlay, /onToggleFavorite=\{reflection \? null : /);
  assert.match(overlay, /\{reflecting && !reflection && <PostTourModal/);
  const feedback = read('src/components/TourFeedback.jsx');
  assert.match(feedback, /Remove from Favorites/);
  assert.deepEqual(REFLECTION_FAVORITES_EMPTY, { title: 'No favorites yet.', body: 'Homes you loved after a visit appear here.' });
  assert.equal(REFLECTION_TUTORIAL_LINE, 'Visit, then tell us if it felt like home.');
  const shell = read('src/components/AppShell.jsx');
  assert.match(shell, /if \(!tourReflections\) return HOW_TO_STEPS;/);
  assert.match(read('src/app/(app)/layout.js'), /tourReflectionsEnabled\(\)\s*\?/);
});
