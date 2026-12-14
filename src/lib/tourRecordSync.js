'use client';

// The Touring Experience (D1): keeping tour-record views honest across
// navigation without polling or a second store.
//
// Saved Homes and Before Your Visit get the caller's tour records from a
// server render. Two things can show an older render than the database:
//   1. Back / Forward: Next restores the route from its client history cache
//      (a router.refresh() does not change that). The server stamps every
//      render with a fresh renderId; a component that mounts with a renderId
//      it has already seen in this tab knows its props are a replay, and
//      re-reads the caller's own records once. Fresh renders cost nothing.
//   2. Another open tab of the same browser: after a definite write the new
//      record is posted on a BroadcastChannel (nothing is stored); open views
//      of that user adopt it when its revision is newer.
// Another device is picked up by the next navigation; a write from a stale
// view is still answered by the database's compare-and-swap (conflict).
//
//   3. Production builds can also mount Saved Homes from a layout kept in the
//      client router cache on an ordinary Link navigation (verified with
//      `next start`: the RSC payload omits the board layout). Its renderId has
//      been seen, so it re-reads like a replay; and to avoid showing the older
//      payload meanwhile, every view starts from the tab ledger (what this tab
//      learned since: its writes, broadcasts and re-reads; memory only).
// All of these answer in any order. Which one is shown is decided by one rule
// (src/lib/tourRecordFreshness.js): a higher revision wins regardless of
// arrival order, and a record disappears only when a database read that began
// after we learned of it no longer finds it. Nothing is persisted.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { loadTourRecords } from '@/lib/supabase/tourReflections';
import { boardTourRecord } from '@/lib/touringLifecycle';
import {
  applyDatabaseRead, applyLocalRecord, applyServerSnapshot, beginTourRead, createTabLedger, createTourRecordState, isFullTourRecord, isNewerRecord,
  isReplayedRender, nextTourSequence, noteDatabaseRead, noteKnownRevision, noteLearnedRecord, reflectionFreshness, revisionOf, visibleTourRecords, withTabKnowledge,
} from '@/lib/tourRecordFreshness';

export { isFullTourRecord, isNewerRecord, isReplayedRender };
const CHANNEL = 'flh-tour-records';

// D1 views send the three D1 fields. A reflection view (D2) also sends the
// author's own feeling, notes and sharing so their other open views show the
// same row; it is the same person's data, between tabs of one browser, held in
// memory only and dropped when the user or search changes (enterLedgerScope).
export function broadcastTourRecord(userId, homeId, record, { reflection = false } = {}) {
  if (!userId || !homeId || !record || typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  const base = { tourStartedAt: record.tourStartedAt ?? null, reflectedAt: record.reflectedAt ?? null, revision: revisionOf(record) };
  channel.postMessage({ userId, homeId, record: reflection ? { ...base, ...reflectionFields(record) } : base });
  channel.close();
}
const reflectionFields = (record) => ({
  id: record.id ?? null, homeId: record.homeId ?? null, feeling: record.feeling ?? null, notes: record.notes ?? '',
  reflectionUpdatedAt: record.reflectionUpdatedAt ?? null, sharedWithUserId: record.sharedWithUserId ?? null,
  shareFeeling: Boolean(record.shareFeeling), shareNotes: Boolean(record.shareNotes),
});

// The caller's own home_member_state after a reflection, an answer or an
// archive (D2): other tabs put it over their copy only when it is newer
// (src/lib/confirmedHomeSaves.js orders by the row's own updated_at).
const PERSONAL_CHANNEL = 'flh-tour-personal';
export function broadcastPersonalState(userId, searchId, home) {
  if (!userId || !searchId || !home?.id || !home.personalUpdatedAt || typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(PERSONAL_CHANNEL);
  channel.postMessage({ userId, searchId, home });
  channel.close();
}
export function usePersonalStateBroadcasts(enabled, userId, searchId, onHome) {
  const handler = useRef(onHome);
  handler.current = onHome;
  useEffect(() => {
    if (!enabled || !userId || !searchId || typeof BroadcastChannel === 'undefined') return undefined;
    const channel = new BroadcastChannel(PERSONAL_CHANNEL);
    channel.onmessage = (event) => {
      const message = event.data || {};
      if (message.userId === userId && message.searchId === searchId && message.home?.id) handler.current(message.home);
    };
    return () => channel.close();
  }, [enabled, userId, searchId]);
}

// One tab-wide memory and one channel listener per tab (created on first use,
// alive while the page is): broadcasts are noted even while no touring view is
// mounted, so the next view starts from them.
const tabLedger = createTabLedger();
// Whose knowledge the ledger holds (`userId|searchId`). A view of another
// user or search empties it first, so nothing — a tour time, a feeling, a
// note — carries over a sign-in or search switch.
let ledgerScope = null;
function enterLedgerScope(scope) {
  if (!scope || scope === ledgerScope) return;
  tabLedger.clear();
  ledgerScope = scope;
}
export const currentLedgerScope = () => ledgerScope;
const tabListeners = new Set();
let tabChannel = null;
function listenForTourRecords() {
  if (tabChannel || typeof BroadcastChannel === 'undefined') return;
  tabChannel = new BroadcastChannel(CHANNEL);
  tabChannel.onmessage = (event) => {
    const { userId, homeId, record } = event.data || {};
    if (!userId || !homeId || !record) return;
    if (ledgerScope && !ledgerScope.startsWith(`${userId}|`)) return; // another user's tab
    noteLearnedRecord(tabLedger, userId, homeId, record, nextTourSequence());
    for (const listener of tabListeners) listener(userId, homeId, record);
  };
}

function useTourRecordBroadcasts(userId, onRecord) {
  const handler = useRef(onRecord);
  handler.current = onRecord;
  useEffect(() => {
    if (!userId) return undefined;
    listenForTourRecords();
    const listener = (author, homeId, record) => { if (author === userId) handler.current(homeId, record); };
    tabListeners.add(listener);
    return () => { tabListeners.delete(listener); };
  }, [userId]);
}

// Runs `reconcile` once per mounted view when its props are a replay
// (React's development double-mount does not count as a replay).
function useReplayReconcile(renderId, reconcile) {
  const checked = useRef(false);
  const latest = useRef(reconcile);
  latest.current = reconcile;
  useEffect(() => {
    if (checked.current) return;
    checked.current = true;
    if (isReplayedRender(renderId)) latest.current();
  }, [renderId]);
}

// The caller's tour records for `homeIds`, ordered by tourRecordFreshness.js.
//   context    `${userId}|${searchId}...` (null: off — returns null, does nothing)
//   snapshot   the server's records ({ homeId: record } or Map)
//   renderId   the server render's id (Back / Forward replay detection)
//   available  whether the server could read the table (no re-read if not)
//   load       (client, homeIds) => Promise<Map<homeId, record>>
//   scope      `${userId}|${searchId}`: the tab ledger is emptied when it changes
//   project    (record) => the shape this view keeps (the board keeps its own
//              shape only, so full notes are never held for board rendering)
//   requireFull  (D2 reflection views) only full records are shown; a partial
//              record of a newer revision is never adopted: it marks the view
//              'stale' and one authoritative re-read is made (latest wins).
// Returns { records, applyLocal(homeId, record), freshness, refresh }.
//   freshness  { [homeId]: 'fresh' | 'stale' | 'checking' | 'unconfirmed' | 'none' }
//              (requireFull only; otherwise {})
//   refresh    () => Promise: re-read now (requireFull views)
export function useTourRecordState({ context, userId, snapshot, renderId, available, homeIds, load, client = null, scope = null, project = null, requireFull = false }) {
  if (context && scope) enterLedgerScope(scope);
  const shapeRef = useRef(project);
  shapeRef.current = project;
  const shape = (record) => (record && shapeRef.current ? shapeRef.current(record) : record);
  const shapeMap = (records) => {
    if (!records) return records;
    const map = records instanceof Map ? records : new Map(Object.entries(records));
    return new Map([...map].map(([homeId, record]) => [homeId, shape(record)]));
  };
  // requireFull: what is accepted as a record, and the newest revision heard of.
  const accept = (record) => !requireFull || isFullTourRecord(record);
  const acceptMap = (records) => {
    const map = shapeMap(records);
    return map && requireFull ? new Map([...map].filter(([, record]) => accept(record))) : map;
  };
  const ledgerKnown = () => {
    let known = {};
    if (!requireFull || !userId) return known;
    for (const homeId of homeIds || []) known = noteKnownRevision(known, homeId, tabLedger.get(`${userId}|${homeId}`)?.record);
    return known;
  };
  const [state, setState] = useState(() => (context
    ? withTabKnowledge(createTourRecordState(context, acceptMap(snapshot), nextTourSequence()), ledgerFor(requireFull, shapeRef.current), userId, homeIds)
    : null));
  const [known, setKnown] = useState(() => (context ? ledgerKnown() : {}));
  const knownRef = useRef(known);
  knownRef.current = known;
  const ids = useRef(homeIds);
  ids.current = homeIds;
  // Re-reads answer in any order; only the latest one started may be applied
  // to the freshness bookkeeping (records themselves are revision-ordered).
  const readSeq = useRef(0);
  const [reading, setReading] = useState({}); // { [homeId]: 'checking' | 'unconfirmed' }
  const lastContext = useRef(context);
  // A new server payload, or another context, for this mounted view; then
  // anything newer this tab already knows.
  useEffect(() => {
    const seq = nextTourSequence();
    setState((current) => (context
      ? withTabKnowledge(applyServerSnapshot(current, context, acceptMap(snapshot), ids.current, seq), ledgerFor(requireFull, shapeRef.current), userId, ids.current)
      : null));
    // Another context (a sign-in, search or home change) starts from nothing
    // it heard before, and any read still in flight is disowned.
    if (lastContext.current !== context) {
      lastContext.current = context;
      readSeq.current += 1;
      setReading({});
      setKnown(ledgerKnown());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [context, snapshot, userId]);
  const applyLocal = useCallback((homeId, record) => {
    const seq = nextTourSequence();
    noteLearnedRecord(tabLedger, userId, homeId, record, seq);
    if (requireFull) setKnown((current) => noteKnownRevision(current, homeId, record));
    if (!accept(record)) return;
    const shaped = shape(record);
    setState((current) => applyLocalRecord(current, homeId, shaped, seq));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, requireFull]);
  useTourRecordBroadcasts(context ? userId : null, (homeId, record) => {
    if (ids.current.includes(homeId)) applyLocal(homeId, record);
  });
  const stateRef = useRef(state);
  stateRef.current = state;
  const reread = useCallback(() => {
    if (!available || !userId || !stateRef.current) return Promise.resolve();
    const token = beginTourRead(stateRef.current, ids.current, nextTourSequence());
    readSeq.current += 1;
    const mine = readSeq.current;
    if (requireFull) setReading(Object.fromEntries(token.scope.map((homeId) => [homeId, 'checking'])));
    return load(client || createClient(), token.scope).then((fresh) => {
      const seq = nextTourSequence();
      const shaped = shapeMap(fresh);
      noteDatabaseRead(tabLedger, userId, token, shaped, seq);
      setState((current) => applyDatabaseRead(current, token, acceptMap(shaped), seq));
      if (requireFull && mine === readSeq.current) {
        // A database read that began after we heard of a revision is the
        // truth for it: a missing row means it is gone.
        // A row older than a revision we heard of (a read that raced a write)
        // is not settled: say so and wait for an explicit refresh, never loop.
        const behind = token.scope.filter((homeId) => {
          const row = shaped?.get(homeId);
          return row && revisionOf(row) < (knownRef.current?.[homeId] || 0);
        });
        setKnown((current) => {
          let next = { ...(current || {}) };
          for (const homeId of token.scope) {
            const row = shaped?.get(homeId);
            if (!row) delete next[homeId];
            else next = noteKnownRevision(next, homeId, row);
          }
          return next;
        });
        setReading(Object.fromEntries(behind.map((homeId) => [homeId, 'unconfirmed'])));
      }
    }).catch(() => {
      // Keep what is shown; nothing is claimed.
      if (requireFull && mine === readSeq.current) setReading(Object.fromEntries(token.scope.map((homeId) => [homeId, 'unconfirmed'])));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [available, userId, client, load, requireFull]);
  useReplayReconcile(context ? renderId : null, () => { reread(); });
  const records = useMemo(() => visibleTourRecords(state, homeIds), [state, homeIds]);
  const freshness = useMemo(() => {
    if (!requireFull || !records) return {};
    const out = {};
    for (const homeId of homeIds || []) {
      const base = reflectionFreshness(records[homeId] ?? null, known?.[homeId] || 0);
      out[homeId] = base === 'stale' && reading[homeId] ? reading[homeId] : base;
    }
    return out;
  }, [requireFull, records, homeIds, known, reading]);
  // A view that needs the full record re-reads once whenever it learns of a
  // newer revision than it holds (never polls; a failed read waits for refresh).
  const staleKey = requireFull ? (homeIds || []).filter((homeId) => freshness[homeId] === 'stale').map((homeId) => `${homeId}@${known?.[homeId] || 0}`).join(',') : '';
  useEffect(() => {
    if (staleKey && available) reread();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staleKey, available]);
  return { records, applyLocal, freshness, refresh: reread };
}

// The tab ledger as one view may use it: in that view's shape (the board never
// takes full notes from it), and for a view that needs full records only the
// full entries (the partial ones only say a newer revision exists).
function ledgerFor(requireFull, shape) {
  return {
    get: (key) => {
      const entry = tabLedger.get(key);
      if (!entry || (requireFull && !isFullTourRecord(entry.record))) return undefined;
      return shape ? { ...entry, record: shape(entry.record) } : entry;
    },
  };
}

// Saved Homes: { [homeId]: { tourStartedAt, reflectedAt, revision } } | null;
// with reflections (D2) also { feeling, excerpt } — never the full notes.
export function useTourRecords(touring, userId, searchId, homeIds) {
  const reflections = Boolean(touring?.reflections);
  // The board keeps only its own shape everywhere (its state, its re-reads
  // and what those re-reads teach the tab ledger): full notes are never held
  // for board rendering. A reflection view that needs the full row reads it.
  const project = useCallback((record) => boardTourRecord(record, { reflections }), [reflections]);
  const load = useCallback(async (client, scope) => {
    const fresh = await loadTourRecords(client, userId, scope);
    return new Map([...fresh].map(([homeId, record]) => [homeId, project(record)]));
  }, [userId, project]);
  const { records } = useTourRecordState({
    context: touring && userId && searchId ? `${userId}|${searchId}` : null,
    userId, snapshot: touring?.records ?? null, renderId: touring?.renderId, available: touring?.available, homeIds, load, project,
    scope: touring && userId && searchId ? `${userId}|${searchId}` : null,
  });
  return records;
}
