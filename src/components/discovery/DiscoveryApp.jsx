'use client';

import { useMemo } from 'react';
import HomeDiscovery from '@/components/discovery/HomeDiscovery';
import { createDiscoveryServices } from '@/components/discovery/discoveryServices';

// The signed-in Discovery: the real screens on the existing Discovery
// persistence. Rendered only by src/app/discovery/page.js, which checks
// FLH_HOME_DISCOVERY_V9 first.
export default function DiscoveryApp({ searchId, userId, onboardingProgress, ...props }) {
  const services = useMemo(() => createDiscoveryServices({ searchId, userId, onboardingProgress }), [searchId, userId, onboardingProgress]);
  return <HomeDiscovery services={services} basePath="/discovery" {...props} />;
}
