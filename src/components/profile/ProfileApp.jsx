'use client';

import { useMemo } from 'react';
import HomeProfile from '@/components/profile/HomeProfile';
import { createProfileServices } from '@/components/profile/profileServices';

// The signed-in Home Profile on the existing persistence. Rendered only by
// src/app/profile/page.js, which checks the V9 release flag first.
export default function ProfileApp({ searchId, userId, ...props }) {
  const services = useMemo(() => createProfileServices({ searchId, userId }), [searchId, userId]);
  return <HomeProfile services={services} {...props} />;
}
