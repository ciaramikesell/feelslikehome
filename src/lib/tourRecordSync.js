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
import { useCallback, useEffect, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { loadTourRecords } from '@/lib/supabase/tourReflections';

import { isNewerRecord, isReplayedRender, revisionOf } from '@/lib/tourRecordFreshness';

export { isNewerRecord, isReplayedRender };
const CHANNEL = 'flh-tour-records';

export function broadcastTourRecord(userId, homeId, record) {
  if (!userId || !homeId || !record || typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ userId, homeId, record: { tourStartedAt: record.tourStartedAt ?? null, reflectedAt: record.reflectedAt ?? null, revision: revisionOf(record) } });
  channel.close();
}

export function useTourRecordBroadcasts(userId, onRecord) {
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
export function useReplayReconcile(renderId, reconcile) {
  const checked = useRef(false);
  const latest = useRef(reconcile);
  latest.current = reconcile;
  useEffect(() => {
    if (checked.current) return;
    checked.current = true;
    if (isReplayedRender(renderId)) latest.current();
  }, [renderId]);
}

// Saved Homes: the server's records, kept current by replays and broadcasts.
// Records are { [homeId]: { tourStartedAt, reflectedAt, revision } } | null.
export function useTourRecords(touring, userId, homeIds) {
  const initial = touring?.records ?? null;
  const [records, setRecords] = useState(initial);
  // A new server render replaces local state wholesale.
  useEffect(() => { setRecords(initial); }, [initial]);
  const merge = useCallback((homeId, record) => {
    setRecords((current) => (current && isNewerRecord(record, current[homeId]) ? { ...current, [homeId]: record } : current));
  }, []);
  useTourRecordBroadcasts(touring ? userId : null, merge);
  const ids = useRef(homeIds);
  ids.current = homeIds;
  useReplayReconcile(touring?.renderId, () => {
    if (!touring?.available || !userId) return;
    loadTourRecords(createClient(), userId, ids.current).then((fresh) => {
      setRecords((current) => {
        if (!current) return current;
        const next = {};
        // The database is the truth: a record that no longer exists is gone.
        for (const id of ids.current) {
          const record = fresh.get(id);
          if (record) next[id] = { tourStartedAt: record.tourStartedAt, reflectedAt: record.reflectedAt, revision: record.revision };
        }
        return next;
      });
    }).catch(() => { /* keep what the render showed; nothing is claimed */ });
  });
  return records;
}
