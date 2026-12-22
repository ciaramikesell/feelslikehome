'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createCommuteScheduler } from './commuteScheduler.js';

// One session cache and batcher for the whole page (commuteScheduler.js): a
// card scrolling out of and back into view reads the same result, a reload
// starts again. Nothing is persisted.
const scheduler = createCommuteScheduler({ onError: (err) => console.error('Commute batch request failed', err) });

function homeIdentity(home) {
  return `${home?.id}:${home?.address || ''}:${home?.coordinateStatus || ''}`;
}

function destinationsIdentity(destinations) {
  return destinations.map((d) => `${d.scope || ''}:${d.id}:${d.address || ''}:${d.maxDriveMinutes ?? ''}:${d.criterion || ''}`).join('|');
}

function useBatchVersion() {
  const [version, setVersion] = useState(0);
  useEffect(() => scheduler.subscribe(() => setVersion((n) => n + 1)), []);
  return version;
}

// One IntersectionObserver-backed ref per home card (or Home Detail). A home
// is evaluated automatically once it is on screen and its address is
// established; no button, no confirmation. Pairs already cached or in flight
// are never asked again. Dependencies are stable primitive keys, so a rerender
// never becomes a request loop.
export function useCommuteObserver(home, destinations) {
  useBatchVersion();
  const destinationsKey = destinationsIdentity(destinations);
  const stableDestinations = useMemo(
    () => destinations,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [homeIdentity(home), destinationsKey]
  );

  const setRef = useCallback((node) => {
    if (!node || !stableDestinations.length) return undefined;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) scheduler.schedule(home, stableDestinations);
      });
    }, { rootMargin: '200px' }); // start slightly before the card is fully on-screen
    observer.observe(node);
    return () => observer.disconnect();
  }, [home, stableDestinations]);

  const getState = useCallback((destination) => scheduler.read(home, destination), [home]);
  return { setRef, getState };
}

// Synchronous read of the same session cache every card reads, for My Homes'
// ranking, filtering and counts. It never schedules: a pair nobody requested
// yet reads as 'idle' (Unknown), exactly as the card does before it is seen.
export function readCommuteResult(home, destination) {
  return scheduler.read(home, destination);
}

// Re-renders the caller whenever a batch resolves.
export function useCommuteCacheVersion() {
  return useBatchVersion();
}

// Compare is an intentional view of every selected home, so it schedules them
// all at once, through the same scheduler, cache and batch.
export function useCommuteMatrix(homes, destinations) {
  const version = useBatchVersion();
  const [, forceUpdate] = useState(0);
  const homesKey = homes.map(homeIdentity).join('|');
  const destinationsKey = destinationsIdentity(destinations);

  useEffect(() => {
    let scheduled = false;
    homes.forEach((home) => { scheduled = scheduler.schedule(home, destinations) || scheduled; });
    // Scheduling changes idle states to loading before the batch completes.
    if (scheduled) forceUpdate((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [homesKey, destinationsKey]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useCallback((home, destination) => scheduler.read(home, destination), [homesKey, destinationsKey, version]);
}
