import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { currentPathForRedirect, requireUser, withAuthRecovery } from '@/lib/supabase/auth';
import { resolveActiveSearch, resolvePriorities, sharedSearchSetupState } from '@/lib/supabase/collaboration';
import { homeProfileIsHub } from '@/lib/supabase/vnextBuyer';
import { homeDiscoveryVNextEnabled } from '@/lib/featureFlags';
import { HOME_PROFILE_PLACES, HOME_PROFILE_PRIORITIES } from '@/lib/searchHub';

// My Search and its editors. For a Home Discovery VNext buyer all of it is in
// Home Profile, so an old link or bookmark opens the matching part of that.
export default async function SearchLayout({ children }) {
  if (!homeDiscoveryVNextEnabled()) return children;
  return withAuthRecovery(async () => {
    const supabase = await createClient();
    const user = await requireUser(supabase);
    const { search, isOwner } = await resolveActiveSearch(supabase, user.id);
    const [priorities, setup] = await Promise.all([resolvePriorities(supabase, search, user.id), sharedSearchSetupState(supabase, user.id, search, isOwner)]);
    if (await homeProfileIsHub(supabase, { searchId: search.id, userId: user.id, searchType: priorities?.searchType, setup })) {
      const path = await currentPathForRedirect();
      redirect(path?.startsWith('/search/places') ? HOME_PROFILE_PLACES : HOME_PROFILE_PRIORITIES);
    }
    return children;
  });
}
