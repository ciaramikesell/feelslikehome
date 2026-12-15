'use client';

import { useSyncExternalStore } from 'react';

// True while the media query matches. False on the server and during
// hydration, then the real value: layouts that depend on it start in their
// phone form, which is also what works without JavaScript.
export function useMediaQuery(query) {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export const DESKTOP_QUERY = '(min-width: 960px)';
