import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getProfile } from '@/lib/supabase/data';
import { normalizePriorities } from '@/lib/constants';
import { getCommuteDestinations, getSearchPeopleRows, needsSharedSearchSetup, resolveCollaboratorSearchContext, resolveOnboardingSearch, resolvePriorities } from '@/lib/supabase/collaboration';
import { emptyPeople, peopleFromRows } from '@/lib/onboardingPeople';
import { CURRENT_ONBOARDING_VERSION, beginOnboarding, onboardingStepsFor } from '@/lib/onboardingFlow';
import { homeDiscoveryEnabled, onboardingV3Enabled } from '@/lib/featureFlags';
import { isDiscoveryHandoff } from '@/lib/homeDiscoveryFlow';
import { normalizeSearchIntent } from '@/lib/searchIntent';
import Onboarding from '@/components/onboarding/Onboarding';

// Places That Matter (Step 2) are this person's own commute destinations on
// this search. Loaded only when the flow actually includes that step, and a
// failed read is reported on the screen rather than shown as "no places".
async function initialPlacesFor(supabase, progress, searchId, userId) {
  if (!onboardingStepsFor(progress.version, progress.state).includes('locations')) return { initialPlaces: [], placesError: null };
  try {
    return { initialPlaces: await getCommuteDestinations(supabase, searchId, userId), placesError: null };
  } catch {
    return { initialPlaces: [], placesError: 'Couldn’t load your saved places. You can add them later in My Search.' };
  }
}

// Your People (Step 3): who is already in this search, so the step shows real
// relationships rather than only the cards last chosen. The owner reads member
// roles (existing policy); a co-buyer sees only whose search it is. Loaded only when the
// flow includes that step; a failed read is reported, never shown as "nobody".
async function initialPeopleFor(supabase, progress, search, role) {
  if (!onboardingStepsFor(progress.version, progress.state).includes('collaboration')) return { initialPeople: null, peopleError: null };
  try {
    if (role !== 'owner') {
      const owner = await resolveCollaboratorSearchContext(supabase, search).catch(() => null);
      return { initialPeople: { ...emptyPeople(), ownerName: owner?.displayName || null }, peopleError: null };
    }
    return { initialPeople: peopleFromRows(await getSearchPeopleRows(supabase, search)), peopleError: null };
  } catch {
    return { initialPeople: null, peopleError: 'Couldn’t load who’s already in your search. You can still continue, and manage people in My Search.' };
  }
}

export default async function OnboardingPage({ searchParams }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/auth/sign-in');

  const profile = await getProfile(supabase, user.id);

  // The active decision-making search, not the account's owned search: an
  // invited co-buyer onboards into the shared search they just joined.
  const { search, role } = await resolveOnboardingSearch(supabase, user.id);

  // Two different things live behind this route:
  // - account onboarding: once per account (profiles.onboarding_complete);
  // - shared-search setup: an already-onboarded co-buyer has no preferences of
  //   their own on the search they joined (same predicate as the (app) layout
  //   gate, so the two can never disagree). Anyone else goes to their Homes.
  const sharedSetup = Boolean(profile?.onboarding_complete);
  if (sharedSetup && !(await needsSharedSearchSetup(supabase, user.id, search, role === 'owner'))) redirect('/homes');
  const priorities = await resolvePriorities(supabase, search, user.id);

  // Home Discovery (V9, or VNext where FLH_HOME_DISCOVERY_VNEXT is on): account
  // onboarding for Home to Buy starts at the Discovery Welcome instead, and so
  // does a co-buyer's setup on a shared Home to Buy search. A search set to
  // renting, and anyone sent here from Discovery (?from=discovery), continue
  // in this onboarding exactly as before.
  // Discovery itself sends renters back here with ?from=discovery.
  if (homeDiscoveryEnabled() && !isDiscoveryHandoff((await searchParams)?.from)) {
    if (!sharedSetup) {
      const intent = normalizeSearchIntent(normalizePriorities(priorities).searchType);
      if (!intent || intent === 'purchase') redirect('/discovery');
    } else if (role !== 'owner') {
      // An already-onboarded co-buyer setting up preferences on a shared Home
      // to Buy search uses Discovery too; its intent is the owner's (their
      // own document is still empty). A renting search keeps this setup.
      const collaborator = await resolveCollaboratorSearchContext(supabase, search).catch(() => null);
      const ownerIntent = normalizeSearchIntent(collaborator?.priorities?.searchType);
      if (!ownerIntent || ownerIntent === 'purchase') redirect('/discovery');
    }
  }

  // Mobile Priority Onboarding V3 (flow 4) only when FLH_ONBOARDING_V3 is on;
  // otherwise exactly the live flow. Completed accounts never reach this point.
  const targetVersion = onboardingV3Enabled() ? 4 : CURRENT_ONBOARDING_VERSION;

  const appVersion = process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || null;

  if (sharedSetup) {
    // Who invited them (for the heading) and their own search (for the "not
    // now" exit). Nothing is read from or copied out of either person's
    // preferences; the setup starts from this person's own (empty) document.
    const [collaborator, { data: owned }] = await Promise.all([
      resolveCollaboratorSearchContext(supabase, search).catch(() => null),
      supabase.from('searches').select('id').eq('user_id', user.id).maybeSingle(),
    ]);
    // Ephemeral: shared-search setup never reads or writes account onboarding progress.
    const progress = beginOnboarding({ context: { searchId: search.id, role }, targetVersion });
    const [places, people] = await Promise.all([initialPlacesFor(supabase, progress, search.id, user.id), initialPeopleFor(supabase, progress, search, role)]);
    return (
      <Onboarding
        {...places}
        {...people}
        mode="shared_search_setup"
        userId={user.id}
        searchId={search.id}
        initialPriorities={normalizePriorities(priorities)}
        initialProgress={progress}
        ownerName={collaborator?.displayName || null}
        ownedSearchId={owned?.id || null}
        appVersion={appVersion}
      />
    );
  }

  // Resume where this person left off, against this search. Missing columns
  // (migration not yet applied) read as a fresh start, exactly as before.
  const progress = beginOnboarding({
    storedVersion: profile?.onboarding_version ?? null,
    storedState: profile?.onboarding_state ?? null,
    context: { searchId: search.id, role },
    targetVersion,
  });

  const [places, people] = await Promise.all([initialPlacesFor(supabase, progress, search.id, user.id), initialPeopleFor(supabase, progress, search, role)]);
  return <Onboarding {...places} {...people} userId={user.id} searchId={search.id} initialPriorities={normalizePriorities(priorities)} initialProgress={progress} appVersion={appVersion} />;
}
