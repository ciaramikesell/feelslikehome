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
// All of these answer in any order. Which one is shown is decided by one rule
// (src/lib/tourRecordFreshness.js): a higher revision wins regardless of
// arrival order, and a record disappears only when a database read that began
// after we learned of it no longer finds it. Nothing is persisted.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { loadTourRecords } from '@/lib/supabase/tourReflections';
import {
  applyDatabaseRead, applyLocalRecord, applyServerSnapshot, beginTourRead, createTourRecordState, isNewerRecord, isReplayedRender,
  nextTourSequence, revisionOf, visibleTourRecords,
} from '@/lib/tourRecordFreshness';

export { isNewerRecord, isReplayedRender };
const CHANNEL = 'flh-tour-records';

export function broadcastTourRecord(userId, homeId, record) {
  if (!userId || !homeId || !record || typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ userId, homeId, record: { tourStartedAt: record.tourStartedAt ?? null, reflectedAt: record.reflectedAt ?? null, revision: revisionOf(record) } });
  channel.close();
}

function useTourRecordBroadcasts(userId, onRecord) {
  const handler = useRef(onRecord);
  handler.current = onRecord;
  useEffect(() => {
    if (!userId || typeof BroadcastChannel === 'undefined') return undefined;
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event) => {
      const { userId: author, homeId, record } = event.data || {};
      if (author === userId && homeId && record) handler.current(homeId, record);
    };
    return () => channel.close();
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
export function useTourRecordState({ context, userId, snapshot, renderId, available, homeIds, load, client = null }) {
  const [state, setState] = useState(() => (context ? createTourRecordState(context, snapshot, nextTourSequence()) : null));
  const ids = useRef(homeIds);
  ids.current = homeIds;
  // A new server payload, or another context, for this mounted view.
  useEffect(() => {
    const seq = nextTourSequence();
    setState((current) => (context ? applyServerSnapshot(current, context, snapshot, ids.current, seq) : null));
  }, [context, snapshot]);
  const applyLocal = useCallback((homeId, record) => {
    const seq = nextTourSequence();
    setState((current) => applyLocalRecord(current, homeId, record, seq));
  }, []);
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
      setState((current) => applyDatabaseRead(current, token, fresh, seq));
    }).catch(() => { /* keep what is shown; nothing is claimed */ });
  });
  const records = useMemo(() => visibleTourRecords(state, homeIds), [state, homeIds]);
  return { records, applyLocal };
}

const boardRecord = (record) => ({ tourStartedAt: record.tourStartedAt ?? null, reflectedAt: record.reflectedAt ?? null, revision: revisionOf(record) });

// Saved Homes: { [homeId]: { tourStartedAt, reflectedAt, revision } } | null.
export function useTourRecords(touring, userId, searchId, homeIds) {
  const load = useCallback(async (client, scope) => {
    const fresh = await loadTourRecords(client, userId, scope);
    return new Map([...fresh].map(([homeId, record]) => [homeId, boardRecord(record)]));
  }, [userId]);
  const { records } = useTourRecordState({
    context: touring && userId && searchId ? `${userId}|${searchId}` : null,
    userId, snapshot: touring?.records ?? null, renderId: touring?.renderId, available: touring?.available, homeIds, load,
  });
  return records;
}
