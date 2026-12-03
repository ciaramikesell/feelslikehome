import { createClient } from '@/lib/supabase/server';
import { requireUser, withAuthRecovery } from '@/lib/supabase/auth';
import CompareBoard from '@/components/CompareBoard';
import { PageIntro } from '@/components/ui';
import { normalizePriorities } from '@/lib/constants';
import { resolveActiveSearch, resolvePriorities, getHomesForUser, getCommuteDestinations, resolveCoBuyerComparePerspectives, resolveCollaboratorSearchContext } from '@/lib/supabase/collaboration';

export default async function ComparePage() {
  return withAuthRecovery(async () => {
    const supabase = await createClient();
    const user = await requireUser(supabase);
    const { search } = await resolveActiveSearch(supabase, user.id);
    const [priorities, homes, commuteDestinations] = await Promise.all([
      resolvePriorities(supabase, search, user.id),
      getHomesForUser(supabase, user.id, search.id),
      getCommuteDestinations(supabase, search.id, user.id),
    ]);
    // Every home this buyer can read, archived ones included. CompareBoard
    // applies this tab's confirmed saves (src/lib/confirmedHomeSaves.js) and
    // then leaves archived homes out, so a page restored from the client Router
    // Cache after an archive or a restore still shows the right homes, each
    // with its real server data and co-buyer perspective (issue 208).
    const [coBuyerPerspectives, collaboratorContext] = await Promise.all([
      resolveCoBuyerComparePerspectives(supabase, search, homes.map((home) => home.id)),
      resolveCollaboratorSearchContext(supabase, search),
    ]);
    const collaboratorState = new Map((collaboratorContext?.homeStates || []).map((state) => [state.homeId, state]));
    const visiblePerspectives = Object.fromEntries([...coBuyerPerspectives].map(([homeId, perspective]) => [homeId, { ...perspective, state: collaboratorState.get(homeId) || null }]));

    return (
      <>
        <PageIntro title="Compare serious contenders" subtitle="See how your serious contenders measure up on what matters to you. Match scores reflect your configured preferences." />
        <CompareBoard
          homes={homes}
          userId={user.id}
          priorities={normalizePriorities(priorities)}
          coBuyerPerspectives={visiblePerspectives}
          commuteDestinations={commuteDestinations}
        />
      </>
    );
  });
}
