import { createClient } from '@/lib/supabase/server';
import { requireUser, withAuthRecovery } from '@/lib/supabase/auth';
import { PageIntro } from '@/components/ui';
import SavedHomesMap from '@/components/SavedHomesMap';
import { normalizePriorities } from '@/lib/constants';
import { currentDestinationCoordinates, currentHomeCoordinates } from '@/lib/commute';
import { resolveActiveSearch, resolvePriorities, getHomesForUser, resolveCollaboratorSearchContext } from '@/lib/supabase/collaboration';
import { getPersonalDestinations } from '@/lib/supabase/personalDestinations';

export default async function MapPage() {
  return withAuthRecovery(async () => {
    const supabase = await createClient();
    const user = await requireUser(supabase);
    const { search } = await resolveActiveSearch(supabase, user.id);
    const prioritiesRead = resolvePriorities(supabase, search, user.id);
    const [homes, priorities, personalDestinations, collaboratorContext] = await Promise.all([
      getHomesForUser(supabase, user.id, search.id),
      prioritiesRead,
      getPersonalDestinations(supabase, search.id, user.id, prioritiesRead),
      resolveCollaboratorSearchContext(supabase, search),
    ]);
    // Every home this buyer can read, archived ones included: SavedHomesMap
    // applies this tab's confirmed saves and then leaves archived homes out, so
    // a cached page still shows a home restored since (issue 208).
    const mapped = await Promise.all(homes.map(async (home) => ({
      ...home,
      mapPosition: await currentHomeCoordinates(home),
    })));
    // Pins stay the legacy Places (they carry stored coordinates). Private
    // destinations are never pinned or sent anywhere else: the map only needs
    // to know that this buyer's Match has drive-time criteria it cannot show.
    const destinations = personalDestinations.filter((destination) => destination.kind === 'legacy');
    const hasDestinationCriteria = personalDestinations.some((destination) => destination.criterion === 'destination');
    const mappedDestinations = await Promise.all(destinations.map(async (destination) => ({
      ...destination,
      mapPosition: await currentDestinationCoordinates(destination),
    })));
    // Read-only on Map: this is the same collaborator relationship Search and
    // Compare already resolve through resolveCollaboratorSearchContext, not a
    // second identity/authorization path. Places stay attributed to their
    // owner and are never merged into the current user's editable list (see
    // CommuteDestinations, still scoped to searchId+userId for all writes).
    const mappedCollaboratorDestinations = await Promise.all(
      (collaboratorContext?.commuteDestinations || []).map(async (destination) => ({
        ...destination,
        mapPosition: await currentDestinationCoordinates(destination),
      }))
    );

    return (
      <>
        <div className="hh-map-page-intro">
          <PageIntro title="Neighborhood Map" subtitle="See your homes and the places that matter to this search." />
        </div>
        <SavedHomesMap
          homes={mapped}
          userId={user.id}
          destinations={mappedDestinations}
          collaboratorDestinations={mappedCollaboratorDestinations}
          collaboratorName={collaboratorContext?.displayName || null}
          priorities={normalizePriorities(priorities)}
          hasDestinationCriteria={hasDestinationCriteria}
        />
      </>
    );
  });
}
