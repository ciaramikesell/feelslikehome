import { Suspense } from 'react';
import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requireUser, withAuthRecovery } from '@/lib/supabase/auth';
import { getProfile } from '@/lib/supabase/data';
import { resolveCollaboratorSearchContext, resolveOnboardingSearch } from '@/lib/supabase/collaboration';
import { loadConfirmedPriorities } from '@/lib/supabase/homeDiscoveryDrafts';
import { homeDiscoveryV9Enabled, onboardingV3Enabled } from '@/lib/featureFlags';
import { CURRENT_ONBOARDING_VERSION, beginOnboarding } from '@/lib/onboardingFlow';
import { normalizeSearchIntent } from '@/lib/searchIntent';
import { DISCOVERY_HANDOFF_PATH } from '@/lib/homeDiscoveryFlow';
import DiscoveryApp from '@/components/discovery/DiscoveryApp';

// Home Discovery V9 (docs/home-discovery-v9/). Released behind
// FLH_HOME_DISCOVERY_V9, which is off: with the flag off this route is a 404
// before anything else runs, so nothing below is reachable in Production.
//
// Home to Buy only. A participant whose own search document is already set
// to renting continues in the existing renter onboarding (unfinished) or
// their Homes. Nothing here writes: the private draft is opened by the
// client when the buyer starts a step.
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Home Discovery · Feels Like Home', robots: { index: false, follow: false } };

export default async function DiscoveryPage() {
  if (!homeDiscoveryV9Enabled()) notFound();
  return withAuthRecovery(async () => {
    const supabase = await createClient();
    const user = await requireUser(supabase);
    const profile = await getProfile(supabase, user.id);
    const onboardingComplete = Boolean(profile?.onboarding_complete);
    // The decision-making search, as onboarding resolves it: an invited
    // co-buyer's Discovery belongs to the shared search they joined.
    const { search, role } = await resolveOnboardingSearch(supabase, user.id);
    if (!search) redirect(onboardingComplete ? '/homes' : DISCOVERY_HANDOFF_PATH);

    const confirmed = await loadConfirmedPriorities(supabase, search.id, user.id);
    const intent = normalizeSearchIntent(confirmed?.searchType);
    if (intent && intent !== 'purchase') redirect(onboardingComplete ? '/homes' : DISCOVERY_HANDOFF_PATH);

    // Who a co-buyer is searching with (the name only).
    const invitedBy = role === 'co_buyer'
      ? (await resolveCollaboratorSearchContext(supabase, search).catch(() => null))?.displayName || null
      : null;
    // Save a home first finishes account onboarding the way the existing
    // quick start does, so its progress is prepared here (nothing is saved).
    const onboardingProgress = onboardingComplete ? null : (() => {
      const begun = beginOnboarding({
        storedVersion: profile?.onboarding_version ?? null,
        storedState: profile?.onboarding_state ?? null,
        context: { searchId: search.id, role },
        targetVersion: onboardingV3Enabled() ? 4 : CURRENT_ONBOARDING_VERSION,
      });
      return { version: begun.version, state: begun.state };
    })();

    return (
      <Suspense>
        <DiscoveryApp
          searchId={search.id}
          userId={user.id}
          role={role}
          invitedBy={invitedBy}
          initialChoice={intent === 'purchase' ? 'home_buy' : null}
          onboardingComplete={onboardingComplete}
          onboardingProgress={onboardingProgress}
        />
      </Suspense>
    );
  });
}
