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
  applyDatabaseRead, applyLocalRecord, applyServerSnapshot, beginTourRead, createTabLedger, createTourRecordState, isNewerRecord,
  isReplayedRender, nextTourSequence, noteDatabaseRead, noteLearnedRecord, revisionOf, visibleTourRecords, withTabKnowledge,
} from '@/lib/tourRecordFreshness';

export { isNewerRecord, isReplayedRender };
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
//   context    `${userId}|${searchId}` (null: off — returns null, does nothing)
//   snapshot   the server's records ({ homeId: record } or Map)
//   renderId   the server render's id (Back / Forward replay detection)
//   available  whether the server could read the table (no re-read if not)
//   load       (client, homeIds) => Promise<Map<homeId, record>>
// Returns { records, applyLocal(homeId, record) }.
//   scope      `${userId}|${searchId}`: the tab ledger is emptied when it changes
export function useTourRecordState({ context, userId, snapshot, renderId, available, homeIds, load, client = null, scope = null }) {
  if (context && scope) enterLedgerScope(scope);
  const [state, setState] = useState(() => (context
    ? withTabKnowledge(createTourRecordState(context, snapshot, nextTourSequence()), tabLedger, userId, homeIds)
    : null));
  const ids = useRef(homeIds);
  ids.current = homeIds;
  // A new server payload, or another context, for this mounted view; then
  // anything newer this tab already knows.
  useEffect(() => {
    const seq = nextTourSequence();
    setState((current) => (context
      ? withTabKnowledge(applyServerSnapshot(current, context, snapshot, ids.current, seq), tabLedger, userId, ids.current)
      : null));
  }, [context, snapshot, userId]);
  const applyLocal = useCallback((homeId, record) => {
    const seq = nextTourSequence();
    noteLearnedRecord(tabLedger, userId, homeId, record, seq);
    setState((current) => applyLocalRecord(current, homeId, record, seq));
  }, [userId]);
  useTourRecordBroadcasts(context ? userId : null, (homeId, record) => {
    if (ids.current.includes(homeId)) applyLocal(homeId, record);
  });
  const stateRef = useRef(state);
  stateRef.current = state;
  useReplayReconcile(context ? renderId : null, () => {
    if (!available || !userId || !stateRef.current) return;
    const token = beginTourRead(stateRef.current, ids.current, nextTourSequence());
    load(client || createClient(), token.scope).then((fresh) => {
      const seq = nextTourSequence();
      noteDatabaseRead(tabLedger, userId, token, fresh, seq);
      setState((current) => applyDatabaseRead(current, token, fresh, seq));
    }).catch(() => { /* keep what is shown; nothing is claimed */ });
  });
  const records = useMemo(() => visibleTourRecords(state, homeIds), [state, homeIds]);
  return { records, applyLocal };
}

// Saved Homes: { [homeId]: { tourStartedAt, reflectedAt, revision } } | null;
// with reflections (D2) also { feeling, excerpt } — never the full notes.
export function useTourRecords(touring, userId, searchId, homeIds) {
  const reflections = Boolean(touring?.reflections);
  const load = useCallback(async (client, scope) => {
    const fresh = await loadTourRecords(client, userId, scope);
    // With reflections the tab ledger keeps the full row (a reflection view
    // may start from it); the board trims it below for display.
    if (reflections) return fresh;
    return new Map([...fresh].map(([homeId, record]) => [homeId, boardTourRecord(record, { reflections })]));
  }, [userId, reflections]);
  const { records } = useTourRecordState({
    context: touring && userId && searchId ? `${userId}|${searchId}` : null,
    userId, snapshot: touring?.records ?? null, renderId: touring?.renderId, available: touring?.available, homeIds, load,
    scope: touring && userId && searchId ? `${userId}|${searchId}` : null,
  });
  // A broadcast or ledger record can carry full notes (D2 reflection views);
  // the board keeps only its own shape.
  return useMemo(() => (records ? Object.fromEntries(Object.entries(records).map(([homeId, record]) => [homeId, boardTourRecord(record, { reflections })])) : records), [records, reflections]);
}
