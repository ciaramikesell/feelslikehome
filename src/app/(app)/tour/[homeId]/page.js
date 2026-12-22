import { notFound } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requireUser, withAuthRecovery } from '@/lib/supabase/auth';
import { normalizePriorities } from '@/lib/constants';
import { touringExperienceEnabled } from '@/lib/featureFlags';
import { getHomesForUser, resolveActiveSearch, resolvePriorities } from '@/lib/supabase/collaboration';
import { getPersonalDestinations } from '@/lib/supabase/personalDestinations';
import { resolveTouringAccess } from '@/lib/supabase/touringAccess';
import { loadTourRecord } from '@/lib/supabase/tourReflections';
import BeforeYourVisit, { TourUnavailable } from '@/components/touring/BeforeYourVisit';

// Before Your Visit (The Touring Experience, D1; docs/touring-experience/).
// Behind FLH_TOURING_EXPERIENCE, which is off: with the flag off this route is
// a 404 before anything else runs. With it on, only Home to Buy owners and
// co-buyers reach it; Renters and Realtors get the same 404 as before.
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Before your visit · Feels Like Home', robots: { index: false, follow: false } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BeforeYourVisitPage({ params }) {
  if (!touringExperienceEnabled()) notFound();
  const { homeId } = await params;
  return withAuthRecovery(async () => {
    const supabase = await createClient();
    const user = await requireUser(supabase);
    const { search, isOwner } = await resolveActiveSearch(supabase, user.id);
    const priorities = await resolvePriorities(supabase, search, user.id);
    const access = await resolveTouringAccess(supabase, { userId: user.id, search, isOwner, priorities });
    if (!access) notFound();

    // Authoritative state on every open: the home (under RLS, in the active
    // search, never a staged suggestion) and the caller's own tour record.
    const [home] = UUID.test(homeId) ? await getHomesForUser(supabase, user.id, search.id, { homeId }).catch(() => []) : [];
    if (!home) return <TourUnavailable />;
    const [commuteDestinations, recordState] = await Promise.all([
      getPersonalDestinations(supabase, search.id, user.id, priorities).catch(() => []),
      loadTourRecord(supabase, user.id, home.id).then((record) => ({ record, available: true })).catch(() => ({ record: null, available: false })),
    ]);
    return (
      <BeforeYourVisit
        home={home} priorities={normalizePriorities(priorities)} commuteDestinations={commuteDestinations}
        initialRecord={recordState.record} recordsAvailable={recordState.available}
        userId={user.id} renderId={globalThis.crypto.randomUUID()} searchId={search.id} reflections={access.reflections}
      />
    );
  });
}
