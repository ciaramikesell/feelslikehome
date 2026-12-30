import { notFound, redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { requireUser, withAuthRecovery } from '@/lib/supabase/auth';
import { getProfile } from '@/lib/supabase/data';
import {
  getAccessibleSearches, getSearchParticipantIds, getSearchPeople, listCoBuyerInvitations, listRealtorInvitations, needsSharedSearchSetup,
  resolveActiveSearch, resolveCollaboratorSearchContext, sharedSearchSetupState,
} from '@/lib/supabase/collaboration';
import { loadHomeProfileState } from '@/lib/supabase/homeProfile';
import { loadHomeVision } from '@/lib/supabase/homeVision';
import { homeDiscoveryEnabled, homeDiscoveryV9Enabled, homeDiscoveryVNextEnabled, touringExperienceEnabled } from '@/lib/featureFlags';
import { normalizeSearchIntent } from '@/lib/searchIntent';
import { PROFILE_REVEAL_PARAM } from '@/lib/homeProfile';
import AppLayout from '@/app/(app)/layout';
import ProfileApp from '@/components/profile/ProfileApp';
import { VNextProfileApp } from '@/components/discovery-vnext/VNextApp';
import { loadProfileVisits, resolveTouringAccess } from '@/lib/supabase/touringAccess';
import { getHomesForUser } from '@/lib/supabase/collaboration';
import { normalizePriorities } from '@/lib/constants';
import { buildTourPreparation, preparationSummary } from '@/lib/tourPreparation';

// The permanent Home Profile (Home Discovery V9, work package C;
// docs/home-discovery-v9/work-package-c.md). Released behind
// FLH_HOME_DISCOVERY_V9, which is off: with the flag off this route is a 404
// before anything else runs, so nothing below is reachable in Production.
//
// It belongs to the search the buyer has selected (the same active search the
// app shows) and to this participant only: their confirmed document, their
// private destinations and their own Discovery draft status. A Realtor has no
// Home Profile in a client's search; renters keep My Search.
// FLH_HOME_DISCOVERY_VNEXT shows VNext's profile, with the same checks.
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Home Profile · Feels Like Home', robots: { index: false, follow: false } };


export default async function ProfilePage({ searchParams }) {
  if (!homeDiscoveryEnabled()) notFound();
  const params = await searchParams;
  return withAuthRecovery(async () => {
    const supabase = await createClient();
    const user = await requireUser(supabase);
    const profile = await getProfile(supabase, user.id);
    if (!profile?.onboarding_complete) redirect('/onboarding');

    const { search, isOwner } = await resolveActiveSearch(supabase, user.id);
    if (!search) redirect('/homes');
    let role = 'owner';
    if (!isOwner) {
      const { data: membership, error } = await supabase.from('search_members').select('role')
        .eq('search_id', search.id).eq('user_id', user.id).maybeSingle();
      if (error) throw error;
      if (membership?.role !== 'co_buyer') redirect('/homes');
      role = 'co_buyer';
    }
    // The same gate as the app layout: a co-buyer with no preferences of their
    // own on this search sets them up first.
    if (await needsSharedSearchSetup(supabase, user.id, search, isOwner)) redirect('/onboarding');

    const state = await loadHomeProfileState(supabase, search.id, user.id);
    let intent = normalizeSearchIntent(state.confirmed?.searchType);
    if (!intent && role === 'co_buyer') {
      const collaborator = await resolveCollaboratorSearchContext(supabase, search).catch(() => null);
      intent = normalizeSearchIntent(collaborator?.priorities?.searchType);
    }
    if (intent && intent !== 'purchase') redirect('/search');

    // Who is on this search and which invitations are waiting, as the database
    // lets this person see them.
    const loadTeam = async () => {
      const [participantIds, people, realtorInvitations, coBuyerInvitations] = await Promise.all([
        getSearchParticipantIds(supabase, search),
        getSearchPeople(supabase, search.id).catch(() => null),
        listRealtorInvitations(supabase, search.id).catch(() => []),
        isOwner ? listCoBuyerInvitations(supabase, search.id).catch(() => []) : [],
      ]);
      return {
        search, userId: user.id, isOwner, participantCount: participantIds.length,
        memberUserId: participantIds.find((id) => id !== search.user_id) || null,
        people, realtorInvitations, coBuyerInvitations,
      };
    };

    if (homeDiscoveryVNextEnabled() && (await loadHomeVision(supabase, search.id, user.id)).available) {
      // Nothing confirmed yet: Discovery comes first. Someone who chose Explore
      // First can still see their Search Team here, and leave the search.
      const exploring = !state.confirmed && await sharedSearchSetupState(supabase, user.id, search, isOwner) === 'exploring';
      if (!state.confirmed && !exploring) redirect('/discovery');
      const { search: { id }, ...team } = await loadTeam();
      // Inside the app's own header and navigation, like My Homes.
      return <AppLayout><VNextProfileApp searchId={search.id} userId={user.id} exploring={exploring} initialTab={params?.tab} team={{ ...team, search: { id } }} /></AppLayout>;
    }
    if (!homeDiscoveryV9Enabled()) redirect('/search');

    const [searches, team] = await Promise.all([getAccessibleSearches(supabase, user.id).catch(() => []), loadTeam()]);
    // The Touring Experience (off by default): "Before your visit" replaces the
    // "My touring guide" placeholder; null keeps the placeholder exactly as is.
    const touringVisits = touringExperienceEnabled() && await resolveTouringAccess(supabase, { userId: user.id, search, isOwner, priorities: { searchType: intent } })
      ? await loadProfileVisits(supabase, {
        userId: user.id, searchId: search.id, priorities: normalizePriorities(state.confirmed),
        getHomes: getHomesForUser, buildSummary: (home, priorities) => preparationSummary(buildTourPreparation(home, priorities)),
      })
      : null;
    const searchLabel = searches.length > 1 ? searches.find((entry) => entry.id === search.id)?.label || null : null;

    return (
      <ProfileApp
        searchId={search.id}
        userId={user.id}
        role={role}
        searchLabel={searchLabel}
        initial={state}
        reveal={params?.[PROFILE_REVEAL_PARAM] === '1'}
        touringVisits={touringVisits}
        team={team}
      />
    );
  });
}
