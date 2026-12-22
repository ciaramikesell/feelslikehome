import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requireUser, withAuthRecovery } from '@/lib/supabase/auth';
import { normalizePriorities } from '@/lib/constants';
import { tourReflectionsEnabled } from '@/lib/featureFlags';
import { getHomesForUser, resolveActiveSearch, resolvePriorities } from '@/lib/supabase/collaboration';
import { getPersonalDestinations } from '@/lib/supabase/personalDestinations';
import { resolveReflectionPartner, resolveTouringAccess } from '@/lib/supabase/touringAccess';
import { loadTourRecord } from '@/lib/supabase/tourReflections';
import { TourUnavailable } from '@/components/touring/BeforeYourVisit';
import TourReflectionFlow from '@/components/touring/TourReflectionFlow';

// The post-tour reflection (The Touring Experience D2; docs/touring-experience/).
// Requires BOTH FLH_TOURING_EXPERIENCE and FLH_TOUR_REFLECTIONS
// (tourReflectionsEnabled): with either off this route is a 404 before
// anything else runs, so Touring-only (the released D1) and Reflections-only
// expose nothing. Only Home to Buy owners and co-buyers reach it; Renters and
// Realtors get the same 404. No tour start is required.
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your reflection · Feels Like Home', robots: { index: false, follow: false } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ReflectionPage({ params, searchParams }) {
  if (!tourReflectionsEnabled()) notFound();
  const { homeId } = await params;
  const query = (await searchParams) || {};
  return withAuthRecovery(async () => {
    const supabase = await createClient();
    const user = await requireUser(supabase);
    const { search, isOwner } = await resolveActiveSearch(supabase, user.id);
    const priorities = await resolvePriorities(supabase, search, user.id);
    const access = await resolveTouringAccess(supabase, { userId: user.id, search, isOwner, priorities });
    if (!access?.reflections) notFound();

    // Authoritative state on every open: the home (under RLS, in the active
    // search, never a staged suggestion) and the caller's own record.
    const [home] = UUID.test(homeId) ? await getHomesForUser(supabase, user.id, search.id, { homeId }).catch(() => []) : [];
    if (!home) return <TourUnavailable />;
    const [commuteDestinations, recordState, partner] = await Promise.all([
      getPersonalDestinations(supabase, search.id, user.id, priorities).catch(() => []),
      loadTourRecord(supabase, user.id, home.id).then((record) => ({ record, available: true })).catch(() => ({ record: null, available: false })),
      resolveReflectionPartner(supabase, search, user.id).catch(() => null),
    ]);
    return (
      <TourReflectionFlow
        home={home} priorities={normalizePriorities(priorities)} commuteDestinations={commuteDestinations}
        initialRecord={recordState.record} recordsAvailable={recordState.available} editing={query.edit === '1'}
        userId={user.id} searchId={search.id} renderId={globalThis.crypto.randomUUID()} partner={partner}
      />
    );
  });
}
