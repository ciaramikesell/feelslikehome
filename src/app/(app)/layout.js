import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requireUser, withAuthRecovery, withRedirectParam, currentPathForRedirect } from '@/lib/supabase/auth';
import { getProfile } from '@/lib/supabase/data';
import { resolveActiveSearch, getAccessibleSearches, resolvePriorities, sharedSearchSetupState, getSearchParticipantIds, hasRealtorRelationship } from '@/lib/supabase/collaboration';
import { entersAsRealtor } from '@/lib/realtorEntry';
import { normalizeSearchIntent } from '@/lib/searchIntent';
import { vnextLook } from '@/lib/vnextExperience';
import AppShell from '@/components/AppShell';
import { homeDiscoveryEnabled, onboardingV3Enabled, tourReflectionsEnabled } from '@/lib/featureFlags';
import { homeProfileIsHub } from '@/lib/supabase/vnextBuyer';
import { resolveTouringAccess } from '@/lib/supabase/touringAccess';

export default async function AppGroupLayout({ children }) {
  return withAuthRecovery(async () => {
    const supabase = await createClient();
    const user = await requireUser(supabase);

    const storedProfile = await getProfile(supabase, user.id);
    // Preserve incomplete buyer onboarding so this person can start a personal
    // search later; only People/Realtor Home routes bypass that unrelated setup gate.
    const requestedPath = await currentPathForRedirect();
    const isRealtorWorkspace = requestedPath.startsWith('/people') || requestedPath.startsWith('/realtor');
    // A Realtor by sign-up intent, or by membership (someone who first signed up
    // from a buyer's invitation). The membership read happens only when it can
    // change the outcome; it grants no access (People queries are RLS-scoped).
    const isRealtorEntry = isRealtorWorkspace && entersAsRealtor({
      onboardingComplete: Boolean(storedProfile?.onboarding_complete),
      entryIntent: user.user_metadata?.account_entry_intent,
      hasRealtorMembership: !storedProfile?.onboarding_complete && user.user_metadata?.account_entry_intent !== 'realtor'
        && await hasRealtorRelationship(supabase, user.id).catch(() => false),
    });
    // Account & Settings belongs to the person, not a search: it must open (to
    // sign out, fix a name) even with unfinished onboarding or no buyer search.
    const isAccountRoute = requestedPath === '/account' || requestedPath.startsWith('/account/') || requestedPath.startsWith('/account?');
    const gatedProfile = isRealtorEntry && isRealtorWorkspace ? { ...storedProfile, onboarding_complete: true } : storedProfile;
    const profile = isAccountRoute ? { ...gatedProfile, onboarding_complete: true } : gatedProfile;
    if (!profile?.onboarding_complete) redirect(withRedirectParam('/onboarding', await currentPathForRedirect()));

    const appVersion = process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || null;
    // Client-visible release flags (src/components/FeatureFlags.jsx). Off unless the environment turns them on.
    const features = { guidedPriorities: onboardingV3Enabled() };
    // Home Discovery (V9 or VNext): the Home Profile entry for buyers.
    const homeProfileEnabled = homeDiscoveryEnabled();
    const firstName = storedProfile?.first_name || null;

    if (isAccountRoute) {
      const { search } = storedProfile?.onboarding_complete ? await resolveActiveSearch(supabase, user.id) : { search: null };
      if (!search) {
        return (
          <AppShell userEmail={user.email} userId={user.id} firstName={firstName} accessibleSearches={[]} activeSearchId={null} priorities={null} searchIntent={null} isCollaborative={false} appVersion={appVersion} features={features} workspace="account" look={vnextLook(true)}>
            {children}
          </AppShell>
        );
      }
    }

    // People/Realtor Home are a Realtor workspace, not a buyer search. A new
    // Realtor can legitimately have no owned search and no client
    // membership, so these routes must not depend on resolving an active
    // buyer search.
    if (isRealtorWorkspace) {
      return (
        <AppShell userEmail={user.email} userId={user.id} firstName={firstName} accessibleSearches={[]} activeSearchId={null} priorities={null} searchIntent={null} isCollaborative={false} appVersion={appVersion} features={features} workspace="realtor" look={vnextLook(true)}>
          {children}
        </AppShell>
      );
    }

    const { search, isOwner } = await resolveActiveSearch(supabase, user.id);
    // A co-buyer who joined this shared search after finishing onboarding on
    // their own account still needs their OWN preferences here before its
    // homes, Match, and My Search mean anything; their other search is untouched.
    // One who chose Explore First may look around, with a way into Discovery.
    const sharedSetup = await sharedSearchSetupState(supabase, user.id, search, isOwner);
    if (!isAccountRoute && sharedSetup === 'needed') redirect(withRedirectParam('/onboarding', requestedPath));
    const [accessibleSearches, priorities, participantIds] = await Promise.all([
      getAccessibleSearches(supabase, user.id),
      resolvePriorities(supabase, search, user.id),
      getSearchParticipantIds(supabase, search),
    ]);
    const homeProfileHub = await homeProfileIsHub(supabase, { searchId: search.id, userId: user.id, searchType: priorities?.searchType, setup: sharedSetup });
    // D2 tutorial copy: only when both touring flags are on AND this buyer
    // search is touring-eligible (no extra query otherwise).
    const tourReflections = tourReflectionsEnabled()
      ? Boolean((await resolveTouringAccess(supabase, { userId: user.id, search, isOwner, priorities }).catch(() => null))?.reflections)
      : false;

    return (
      <AppShell userEmail={user.email} userId={user.id} firstName={firstName} accessibleSearches={accessibleSearches} activeSearchId={search.id} priorities={priorities} searchIntent={normalizeSearchIntent(priorities?.searchType)} isCollaborative={participantIds.length > 1} appVersion={appVersion} features={{ ...features, homeProfileHub, exploringFirst: sharedSetup === 'exploring' }} homeProfileEnabled={homeProfileEnabled} exploringFirst={sharedSetup === 'exploring'} tourReflections={tourReflections} look={vnextLook(homeProfileHub)}>
        {children}
      </AppShell>
    );
  });
}
