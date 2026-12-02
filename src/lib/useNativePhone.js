'use client';

import { useEffect, useState } from 'react';
import { isNativeApp, NATIVE_SHELL_ATTRIBUTE } from '@/lib/platform';

// The iPhone shell at phone width — the same boundary Native My Homes uses
// (docs/native-my-homes-refinement.md): the Capacitor bridge (or the
// first-paint <html data-flh-native> flag it sets) AND a width of 700px or
// less. Never the user agent. Ordinary browsers, mobile Safari, desktop and
// the native iPad layout always get false. Presentation only: it must never
// gate routing, data or permissions.
export const NATIVE_PHONE_QUERY = '(max-width: 700px)';

export function useNativePhone() {
  const [nativePhone, setNativePhone] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    if (!isNativeApp() && !document.documentElement.hasAttribute(NATIVE_SHELL_ATTRIBUTE)) return undefined;
    const query = window.matchMedia(NATIVE_PHONE_QUERY);
    const update = () => setNativePhone(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return nativePhone;
}
