// Touring Experience D2 — review corrections
// (docs/touring-experience/d2-implementation.md §10):
//   1. reflection privacy messaging follows the SAVED sharing state;
//   2. shared reflections: latest request wins, revalidation clears, a
//      context change disowns reads in flight;
//   3. full vs partial tour records: a newer partial record never replaces
//      full notes or sharing, board excerpts never back the editor, older
//      full answers never overwrite newer revisions;
//   4. concurrent personal Match answers: a newer answer to the same
//      criterion is never overwritten silently; unrelated ones still merge.
// Browser coverage (signed in, production build): scripts/qa/touring-d2-e2e.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { editorSharingNote, sharingState, sharingSummary } from '../src/lib/tourReflectionFlow.js';
import { createSharedReflectionsReader } from '../src/lib/sharedReflectionsReader.js';
import {
  applyDatabaseRead, applyLocalRecord, applyServerSnapshot, beginTourRead, createTabLedger, createTourRecordState, isBetterRecord, isFullTourRecord,
  noteDatabaseRead, noteKnownRevision, noteLearnedRecord, reflectionFreshness, visibleTourRecords, withTabKnowledge,
} from '../src/lib/tourRecordFreshness.js';
import { rowToTourRecord } from '../src/lib/supabase/tourReflections.js';
import { boardTourRecord } from '../src/lib/touringLifecycle.js';
import {
  planPostTourAnswers, savedAnswerOf, savePostTourAnswers, PERSONAL_WRITE_ATTEMPTS,
} from '../src/lib/supabase/personalAnswers.js';

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');

const SAM = { userId: 'u2', displayName: 'Sam' };
const full = (over = {}) => rowToTourRecord({
  id: 'r1', search_id: 's1', home_id: 'h1', tour_started_at: null, feeling: 'home', reflected_at: '2026-12-11T10:00:00Z',
  reflection_updated_at: '2026-12-11T10:00:00Z', notes: 'Morning light.\nAsk about the roof.', shared_with_user_id: null,
  share_feeling: false, share_notes: false, revision: 3, ...over,
});

/* ------------------------------ 1. privacy messaging ------------------------------ */

test('privacy: all four saved combinations, with the current recipient named', () => {
  const at = (share_feeling, share_notes) => full({ share_feeling, share_notes, shared_with_user_id: share_feeling || share_notes ? 'u2' : null });
  assert.equal(sharingSummary(at(false, false), { partner: SAM }), 'Private to you.');
  assert.equal(sharingSummary(at(true, false), { partner: SAM }), 'How you felt is shared with Sam. Your notes are private to you.');
  assert.equal(sharingSummary(at(false, true), { partner: SAM }), 'Your notes are shared with Sam. How you felt is private to you.');
  assert.equal(sharingSummary(at(true, true), { partner: SAM }), 'How you felt and your notes are shared with Sam.');
  assert.deepEqual(sharingState(at(true, true), { partner: SAM }), { status: 'both', recipient: 'current', name: 'Sam', freshness: 'fresh' });
});

test('privacy: editing a shared reflection says saved edits stay shared; nothing is revoked or enabled', () => {
  const feeling = full({ share_feeling: true, shared_with_user_id: 'u2' });
  const notes = full({ share_notes: true, shared_with_user_id: 'u2' });
  const both = full({ share_feeling: true, share_notes: true, shared_with_user_id: 'u2' });
  assert.match(editorSharingNote(feeling, { partner: SAM }), /^How you felt is shared with Sam, so a change to how you felt will be shared with them too when you save\. Your notes are private to you\./);
  assert.match(editorSharingNote(notes, { partner: SAM }), /^Your notes are shared with Sam, so changes to your notes will be shared with them too when you save\. How you felt is private to you\./);
  assert.match(editorSharingNote(both, { partner: SAM }), /^How you felt and your notes are shared with Sam, so your changes will be shared with them too when you save\./);
  for (const record of [feeling, notes, both]) assert.doesNotMatch(editorSharingNote(record, { partner: SAM }), /Private to you/);
  // The flow never sends sharing with a reflection save.
  const flow = read('src/lib/tourReflectionFlow.js');
  const save = flow.slice(flow.indexOf('export async function runReflectionOperation'), flow.indexOf('export function reflectionOutcome'));
  assert.doesNotMatch(save, /share/i);
  assert.doesNotMatch(read('src/lib/supabase/tourReflections.js').match(/export async function completeHomeReflection[\s\S]*?\n}\n/)[0], /share/i);
});

test('privacy: new reflections are private by default, with the option to share later', () => {
  assert.equal(editorSharingNote(null, { partner: SAM, freshness: 'none' }), 'Private to you. You can choose to share it with Sam later, from this home’s Tour Feedback.');
  assert.equal(editorSharingNote(full({ reflected_at: null, feeling: null }), { partner: null }), 'Private to you.');
  assert.equal(sharingSummary(null, { partner: SAM, freshness: 'none' }), 'Private to you.');
});

test('privacy: never "private" while the saved state is unknown', () => {
  const shared = full({ share_notes: true, shared_with_user_id: 'u2' });
  for (const freshness of ['stale', 'checking']) {
    assert.equal(sharingSummary(shared, { partner: SAM, freshness }), 'Checking what’s shared…');
    assert.equal(sharingSummary(full(), { partner: SAM, freshness }), 'Checking what’s shared…');
    assert.equal(editorSharingNote(shared, { partner: SAM, freshness }), 'Checking what’s shared…');
  }
  assert.equal(sharingSummary(full(), { partner: SAM, freshness: 'unconfirmed' }), 'We couldn’t check what’s shared. Reload to see it.');
  assert.equal(sharingState(full(), { freshness: 'stale' }).status, 'unknown');
  // A board or minimal record never answers "what is shared".
  assert.equal(sharingState(boardTourRecord(shared, { reflections: true }), { freshness: reflectionFreshness(boardTourRecord(shared, { reflections: true })) }).status, 'unknown');
});

test('privacy: a share saved for someone no longer on the search is described, not hidden', () => {
  const departed = full({ share_feeling: true, shared_with_user_id: 'u9' });
  assert.equal(sharingState(departed, { partner: SAM }).recipient, 'former');
  assert.match(sharingSummary(departed, { partner: SAM }), /^How you felt is still marked as shared, but the person it was shared with is no longer on this search, so no one else can read it\.$/);
  assert.match(sharingSummary(departed, { partner: null }), /still marked as shared/);
});

test('privacy: Your reflection uses the saved state, its own freshness, and no hard-coded "Private" (component source)', () => {
  const src = read('src/components/touring/YourReflection.jsx');
  assert.doesNotMatch(src, /'Private to you\.'/);
  assert.match(src, /requireFull: true/);
  assert.match(src, /sharingSummary\(record, \{ partner, freshness \}\)/);
  assert.match(src, /disabled=\{busy \|\| !settled\}/);
  const flow = read('src/components/touring/TourReflectionFlow.jsx');
  assert.doesNotMatch(flow, />Private to you\./);
  assert.match(flow, /editorSharingNote\(record \?\? base\.record, \{ partner, freshness \}\)/);
});

/* ------------------------- 2. shared reflection request ordering ------------------------- */

const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const flush = () => new Promise((resolve) => setImmediate(resolve));
const rowFor = (notes) => ({ homeId: 'h1', authorUserId: 'u1', displayName: 'Alex', feeling: 'home', notes });

function harness() {
  const loads = [];
  const shown = [];
  const reader = createSharedReflectionsReader({ load: () => { const d = deferred(); loads.push(d); return d.promise; }, onChange: (items) => shown.push(items) });
  return { reader, loads, shown, last: () => shown.at(-1) };
}

test('shared: reversed response order — the older answer never replaces the newer one', async () => {
  const { reader, loads, last } = harness();
  reader.read();
  reader.read({ revalidate: true });
  loads[1].resolve([rowFor('New notes.')]);
  await flush();
  loads[0].resolve([rowFor('Old notes.')]);
  await flush();
  assert.equal(last()[0].notes, 'New notes.');
});

test('shared: revocation — a late answer from before the revoke cannot resurrect the content', async () => {
  const { reader, loads, last, shown } = harness();
  reader.read();                       // on mount, before the author revoked
  reader.read({ revalidate: true });   // page visible again, after the revoke
  assert.deepEqual(last(), [], 'revalidation clears what may be stale');
  loads[1].resolve([]);                // revoked: nothing shared now
  await flush();
  loads[0].resolve([rowFor('Ask about the roof.')]);
  await flush();
  assert.deepEqual(last(), []);
  assert.ok(!shown.flat().some((item) => item.notes === 'Ask about the roof.'), 'never shown');
});

test('shared: recipient removal — a refused read shows nothing; an older success is dropped', async () => {
  const { reader, loads, last } = harness();
  reader.read();
  reader.read({ revalidate: true });
  loads[1].reject(Object.assign(new Error('Search access denied'), { code: 'forbidden' }));
  await flush();
  loads[0].resolve([rowFor('Private to the pair.')]);
  await flush();
  assert.deepEqual(last(), []);
});

test('shared: context switch (account, search, home, co-buyer, unmount) disowns reads in flight', async () => {
  const a = harness();
  a.reader.read();
  a.reader.dispose();
  assert.deepEqual(a.last(), [], 'cleared on dispose');
  const count = a.shown.length;
  a.loads[0].resolve([rowFor('Other search.')]);
  await flush();
  assert.equal(a.shown.length, count, 'nothing shown after dispose');
  a.reader.read();
  assert.equal(a.loads.length, 1, 'a disposed reader never reads');
  const src = read('src/components/touring/YourReflection.jsx');
  assert.match(src, /\[client, searchId, homeId, userId, partnerUserId\]/, 'a new reader per account, search, home and co-buyer');
  assert.match(src, /reader\.read\(\{ revalidate: true \}\)/);
  assert.doesNotMatch(src, /setInterval|setTimeout|localStorage|sessionStorage/, 'no polling, no stored notes');
});

test('shared: empty items (nothing shared) are not shown; newest answer is shown', async () => {
  const { reader, loads, last } = harness();
  reader.read();
  loads[0].resolve([{ ...rowFor(null), feeling: null }, rowFor('Kept.')]);
  await flush();
  assert.deepEqual(last().map((item) => item.notes), ['Kept.']);
});

/* --------------------- 3. freshness and partial-record reconciliation --------------------- */

test('shapes: only the full row is full; board and minimal records are not', () => {
  const record = full();
  assert.ok(isFullTourRecord(record));
  assert.ok(!isFullTourRecord(boardTourRecord(record, { reflections: true })), 'board excerpt');
  assert.ok(!isFullTourRecord(boardTourRecord(record)), 'D1 board');
  assert.ok(!isFullTourRecord({ tourStartedAt: null, reflectedAt: record.reflectedAt, revision: 4 }), 'D1 broadcast');
  assert.ok(!('notes' in boardTourRecord(record, { reflections: true })), 'the board never carries notes');
});

test('ordering: a higher revision wins; at the same revision a full record completes a partial one', () => {
  const f3 = full();
  const b3 = boardTourRecord(f3, { reflections: true });
  const b4 = { ...b3, revision: 4 };
  assert.ok(isBetterRecord(b4, f3));
  assert.ok(isBetterRecord(f3, b3));
  assert.ok(!isBetterRecord(b3, f3));
  assert.ok(!isBetterRecord(full({ revision: 2 }), f3), 'an older full answer never overwrites');
  let state = createTourRecordState('u1|s1|h1', { h1: b3 }, 1);
  state = applyLocalRecord(state, 'h1', f3, 2);
  assert.equal(visibleTourRecords(state, ['h1']).h1.notes, f3.notes);
  state = applyLocalRecord(state, 'h1', b3, 3);
  assert.equal(visibleTourRecords(state, ['h1']).h1.notes, f3.notes, 'a partial copy of the same revision never erases notes');
  const snap = applyServerSnapshot(state, 'u1|s1|h1', { h1: b3 }, ['h1'], 4);
  assert.equal(visibleTourRecords(snap, ['h1']).h1.notes, f3.notes);
});

test('freshness: a newer partial record makes a full view stale, never adopted; a fresh full read settles it', () => {
  const f3 = full();
  let known = noteKnownRevision({}, 'h1', f3);
  assert.equal(reflectionFreshness(f3, known.h1), 'fresh');
  known = noteKnownRevision(known, 'h1', { tourStartedAt: null, reflectedAt: f3.reflectedAt, revision: 5 }); // D1 minimal, newer
  assert.equal(reflectionFreshness(f3, known.h1), 'stale', 'the full notes are kept but not trusted as current');
  assert.equal(reflectionFreshness(full({ revision: 4 }), known.h1), 'stale', 'an older full answer does not settle it');
  assert.equal(reflectionFreshness(full({ revision: 5, notes: 'Newer.' }), known.h1), 'fresh');
  assert.equal(reflectionFreshness(boardTourRecord(f3, { reflections: true }), 0), 'stale', 'a board record never backs the editor');
  assert.equal(reflectionFreshness(null, 0), 'none', 'no row: a new reflection');
  assert.equal(reflectionFreshness(null, 5), 'stale', 'a row we heard of but do not hold');
  assert.equal(noteKnownRevision(known, 'h1', full({ revision: 2 })), known, 'known only grows');
});

test('ledger: board-shaped knowledge never replaces full notes it already holds; older database reads never win', () => {
  const ledger = createTabLedger();
  const f3 = full();
  noteLearnedRecord(ledger, 'u1', 'h1', f3, 1);
  noteLearnedRecord(ledger, 'u1', 'h1', boardTourRecord(f3, { reflections: true }), 2);
  assert.equal(ledger.get('u1|h1').record.notes, f3.notes);
  const token = { context: 'x', scope: ['h1'], startedAt: 0 };
  noteDatabaseRead(ledger, 'u1', token, new Map([['h1', full({ revision: 2, notes: 'Older.' })]]), 3);
  assert.equal(ledger.get('u1|h1').record.revision, 3, 'an older full response does not overwrite');
  // A view of the board starts from the ledger in its own shape only.
  const boardLedger = { get: (key) => { const entry = ledger.get(key); return entry && { ...entry, record: boardTourRecord(entry.record, { reflections: true }) }; } };
  const board = withTabKnowledge(createTourRecordState('u1|s1', {}, 4), boardLedger, 'u1', ['h1']);
  assert.ok(!('notes' in visibleTourRecords(board, ['h1']).h1), 'no full notes held for board rendering');
});

test('context: a read that began in another account, search or home is ignored', () => {
  const state = createTourRecordState('u1|s1|h1', { h1: full() }, 1);
  const token = beginTourRead(state, ['h1'], 2);
  const other = createTourRecordState('u1|s2|h1', {}, 3);
  assert.equal(applyDatabaseRead(other, token, new Map([['h1', full({ revision: 9 })]]), 4), other);
});

test('views: the editor and Your reflection take full records only, keyed by user, search and home; the board keeps its shape', () => {
  const sync = read('src/lib/tourRecordSync.js');
  assert.match(sync, /requireFull = false/);
  assert.match(sync, /const project = useCallback\(\(record\) => boardTourRecord\(record, \{ reflections \}\), \[reflections\]\);/);
  assert.match(sync, /return new Map\(\[\.\.\.fresh\]\.map\(\(\[homeId, record\]\) => \[homeId, project\(record\)\]\)\);/, 'board re-reads keep no notes');
  assert.match(sync, /mine === readSeq\.current/, 'latest re-read wins');
  assert.doesNotMatch(sync, /setInterval/, 'no polling');
  for (const path of ['src/components/touring/TourReflectionFlow.jsx', 'src/components/touring/YourReflection.jsx']) {
    const src = read(path);
    assert.match(src, /requireFull: true/, path);
    assert.match(src, /context: `\$\{userId[^`]*\}\|\$\{searchId[^`]*\}\|\$\{home\.id\}`/, `${path}: context includes the search`);
  }
  const flow = read('src/components/touring/TourReflectionFlow.jsx');
  assert.match(flow, /if \(!settled\) \{ await refresh\(\); return; \}/, 'an uncertain record is re-read before any save');
});

/* --------------------------- 4. concurrent personal Match answers --------------------------- */

function personalClient(rows, { interfere = [] } = {}) {
  const calls = [];
  let clock = 1;
  const queue = [...interfere];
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
      then(resolve, reject) {
        const key = `${state.filters.home_id}|${state.filters.user_id}`;
        calls.push({ op: 'update', patch: state.patch, expect: state.filters.updated_at });
        const step = queue.shift();
        if (step === 'fail') return reject ? resolve({ data: null, error: { code: 'XX000', message: 'boom' } }) : undefined;
        if (typeof step === 'function') rows[key] = { ...step(rows[key]), updated_at: `t${(clock += 1)}` };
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
const hms = (checks = {}) => ({ home_id: 'h1', user_id: 'u1', status: 'Saved', toured_at: '2026-12-11T00:00:00Z', is_favorite: false, reaction: null, rejection_reason: '', ratings: {}, checks, updated_at: 't1' });
const ISLAND = 'features:Kitchen Island';
const PANTRY = 'features:Walk-in Pantry';
const KEYS = [ISLAND, PANTRY];
const baseline = { [ISLAND]: undefined, [PANTRY]: undefined };

test('answers: a newer answer to the SAME criterion is kept and reported; unrelated answers still merge', async () => {
  const rows = { 'h1|u1': hms() };
  // Another tab answers Kitchen Island "No" between our read and our write.
  const client = personalClient(rows, { interfere: [(row) => ({ ...row, checks: { ...row.checks, [ISLAND]: 'no' } })] });
  const result = await savePostTourAnswers(client, { homeId: 'h1', userId: 'u1', answers: { [ISLAND]: true, [PANTRY]: true }, allowedKeys: KEYS, searchType: 'purchase', baseline });
  assert.equal(result.attempts, 2, 'the conditional write lost once and re-planned from the newer row');
  assert.deepEqual(rows['h1|u1'].checks, { [ISLAND]: 'no', [PANTRY]: true }, 'the newer same-criterion answer survives; the unrelated one is saved');
  assert.deepEqual(result.conflicts, [{ key: ISLAND, saved: 'no', mine: true }]);
  assert.equal(result.written, 1);
});

test('answers: an unrelated concurrent answer is merged, never overwritten', async () => {
  const rows = { 'h1|u1': hms({ 'features:Fireplace': true }) };
  const client = personalClient(rows, { interfere: [(row) => ({ ...row, checks: { ...row.checks, 'features:Garden': 'no' } })] });
  const result = await savePostTourAnswers(client, { homeId: 'h1', userId: 'u1', answers: { [ISLAND]: true }, allowedKeys: KEYS, searchType: 'purchase', baseline });
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(rows['h1|u1'].checks, { 'features:Fireplace': true, 'features:Garden': 'no', [ISLAND]: true });
});

test('answers: resolving — "Keep my answer" replaces exactly the value seen; "Use the saved answer" writes nothing', async () => {
  const rows = { 'h1|u1': hms({ [ISLAND]: 'no' }) };
  const keep = await savePostTourAnswers(personalClient(rows), { homeId: 'h1', userId: 'u1', answers: { [ISLAND]: true }, allowedKeys: KEYS, searchType: 'purchase', baseline: { [ISLAND]: 'no' } });
  assert.deepEqual(keep.conflicts, []);
  assert.equal(rows['h1|u1'].checks[ISLAND], true);
  // If it changed AGAIN after the buyer chose, that is a new conflict.
  const again = { 'h1|u1': hms({ [ISLAND]: true }) };
  const changedAgain = await savePostTourAnswers(personalClient(again), { homeId: 'h1', userId: 'u1', answers: { [ISLAND]: 'no' }, allowedKeys: KEYS, searchType: 'purchase', baseline: { [ISLAND]: undefined } });
  assert.deepEqual(changedAgain.conflicts, [{ key: ISLAND, saved: true, mine: 'no' }]);
  assert.equal(again['h1|u1'].checks[ISLAND], true);
  // "Use the saved answer": the buyer's answer becomes the saved one → nothing to write.
  const used = await savePostTourAnswers(personalClient(again), { homeId: 'h1', userId: 'u1', answers: { [ISLAND]: true }, allowedKeys: KEYS, searchType: 'purchase', baseline: { [ISLAND]: true } });
  assert.equal(used.changed, false);
  assert.deepEqual(used.conflicts, []);
});

test('answers: the plan per criterion (write / same / conflict) and Unknown baselines', () => {
  const row = hms({ [ISLAND]: true, [PANTRY]: 'no' });
  assert.equal(savedAnswerOf(row, ISLAND, 'purchase'), true);
  assert.equal(savedAnswerOf(hms({ [ISLAND]: false }), ISLAND, 'purchase'), undefined, 'a historical false is Unknown');
  const plan = planPostTourAnswers(row, [[ISLAND, true], [PANTRY, true], ['features:Garden', true]], { baseline: {}, searchType: 'purchase' });
  assert.deepEqual(plan.write, [['features:Garden', true]]);
  assert.deepEqual(plan.conflicts, [{ key: PANTRY, saved: 'no', mine: true }]);
});

test('answers: retry behaviour — bounded attempts; a failed answer save never touches the reflection', async () => {
  const rows = { 'h1|u1': hms() };
  const bump = (row) => ({ ...row, checks: { ...row.checks, 'features:Garden': 'no' } });
  await assert.rejects(
    savePostTourAnswers(personalClient(rows, { interfere: Array(PERSONAL_WRITE_ATTEMPTS).fill(bump) }), { homeId: 'h1', userId: 'u1', answers: { [ISLAND]: true }, allowedKeys: KEYS, searchType: 'purchase', baseline }),
    (error) => error.code === 'contended',
  );
  assert.equal(rows['h1|u1'].checks[ISLAND], undefined);
  await assert.rejects(
    savePostTourAnswers(personalClient({ 'h1|u1': hms() }, { interfere: ['fail'] }), { homeId: 'h1', userId: 'u1', answers: { [ISLAND]: true }, allowedKeys: KEYS, searchType: 'purchase', baseline }),
    (error) => error.code === 'failed',
  );
  const flow = read('src/components/touring/TourReflectionFlow.jsx');
  const saveAnswers = flow.slice(flow.indexOf('async function saveAnswers'), flow.indexOf('function resolveAnswerConflict'));
  assert.doesNotMatch(saveAnswers, /completeHomeReflection|runReflectionOperation|applyLocal/, 'answers never resend or alter the reflection');
  assert.match(saveAnswers, /baseline: answerBaseline/);
  assert.match(saveAnswers, /if \(saved\.conflicts\?\.length\) \{ setAnswerConflicts\(saved\.conflicts\); return; \}/, 'stays on the step with the buyer’s answers');
  assert.match(flow, /Keep my answer/);
  assert.match(flow, /Use the saved answer/);
});

/* ------------------------- legacy F1 / R5 route reachability audit ------------------------- */

test('audit: HomeDetail (F1 header heart, R5 take wiring) is reachable in production only read-only, by Realtors', async () => {
  const { readdirSync, statSync } = await import('node:fs');
  const files = [];
  const walk = (dir) => { for (const name of readdirSync(new URL(dir, ROOT))) { const path = `${dir}/${name}`; if (statSync(new URL(path, ROOT)).isDirectory()) walk(path); else if (/\.(js|jsx)$/.test(name)) files.push(path); } };
  walk('src');
  const importers = files.filter((path) => /from '@\/components\/HomeDetail'/.test(read(path)));
  assert.deepEqual(importers.sort(), ['src/app/(app)/people/[searchId]/homes/[homeId]/page.js', 'src/components/HomeFactsPreview.jsx']);
  // The Realtor route: Realtor membership required, always read-only.
  const realtor = read('src/app/(app)/people/[searchId]/homes/[homeId]/page.js');
  assert.match(realtor, /getRealtorSearchContext\(supabase, user\.id, searchId\);\n\s*if \(!context\) notFound\(\);/);
  assert.match(read('src/lib/supabase/collaboration.js'), /\.eq\('role', 'realtor'\)\.maybeSingle\(\);/);
  assert.match(realtor, /<HomeDetail [^>]*\breadOnly\b/);
  // The preview is used only by a *.dev.js route, which production builds exclude.
  assert.deepEqual(files.filter((path) => /HomeFactsPreview/.test(read(path)) && path !== 'src/components/HomeFactsPreview.jsx'), ['src/app/dev/home-facts/page.dev.js']);
  assert.match(read('next.config.mjs'), /pageExtensions: developmentOnly \? \['dev\.js', 'js', 'jsx', 'ts', 'tsx'\] : \['js', 'jsx', 'ts', 'tsx'\]/);
  // Every Favorite toggle and take entry in HomeDetail / TourFeedback is behind !readOnly.
  const detail = read('src/components/HomeDetail.jsx');
  assert.match(detail, /\{!readOnly && !isArchivedStatus\(home\.status\) && section === 'match' && <div className="flh-mobile-only flh-detail-action-bar">/);
  assert.match(detail, /\{!readOnly && reflecting && <PostTourModal/);
  const feedback = read('src/components/TourFeedback.jsx');
  assert.match(feedback, /\{!readOnly && <div className="flh-tour-plans"/);
  assert.equal((feedback.match(/onClick=\{onRecordTake\}/g) || []).length, (feedback.match(/\{!readOnly && <button type="button" className="hh-btn hh-btn-ghost" onClick=\{onRecordTake\}>/g) || []).length);
});

/* ------------------------------- product decisions kept ------------------------------- */

test('answers: offered only after a first reflection (never reopened by an ordinary edit), at most five', async () => {
  const { offersAnswersStep, ANSWERS_LIMIT, answerCandidates } = await import('../src/lib/tourReflectionFlow.js');
  const one = [{ key: ISLAND }];
  assert.equal(offersAnswersStep({ wasReflected: false, superseded: false, candidates: one }), true);
  assert.equal(offersAnswersStep({ wasReflected: true, superseded: false, candidates: one }), false, 'an edit never reopens it');
  assert.equal(offersAnswersStep({ wasReflected: false, superseded: true, candidates: one }), false);
  assert.equal(offersAnswersStep({ wasReflected: false, superseded: false, candidates: [] }), false);
  assert.equal(ANSWERS_LIMIT, 5);
  const { normalizePriorities } = await import('../src/lib/constants.js');
  const { addCriterion } = await import('../src/lib/searchProfile.js');
  let priorities = normalizePriorities({ searchType: 'buy_home', budgetMax: 500000, minBeds: 2 });
  for (const label of ['Kitchen Island', 'Walk-in Pantry', 'Fireplace', 'Mudroom', 'Home Office', 'Wine Cellar', 'Sunroom']) {
    priorities = addCriterion(priorities, { categoryKey: 'features', label, kind: 'check' }, label.length % 2 ? 'must' : 'important');
  }
  const home = { id: 'h1', price: 400000, beds: 3, baths: 2, checks: {}, ratings: {} };
  const list = answerCandidates(home, priorities);
  assert.equal(list.length, 5, 'seven unknown candidates are capped at five');
  const firstImportant = list.findIndex((item) => item.tier === 'important');
  assert.ok(firstImportant === -1 || list.slice(firstImportant).every((item) => item.tier === 'important'), 'Must Have first');
  const flow = read('src/components/touring/TourReflectionFlow.jsx');
  assert.match(flow, /const wasReflected = Boolean\(base\.record\?\.reflectedAt\);/);
});
