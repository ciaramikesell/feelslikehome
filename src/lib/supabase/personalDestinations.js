import { getCommuteDestinations } from './collaboration.js';
import { loadPrivateDiscoveryContext } from './homeDiscoveryDrafts.js';
import { mergePersonalDestinations } from '../personalDestinations.js';
import { homeDiscoveryV9Enabled, homeDiscoveryVNextEnabled } from '../featureFlags.js';
import { normalizeSearchIntent } from '../searchIntent.js';

// The signed-in participant's own places for their own page (Package 6):
// legacy Places plus their confirmed V9 important destinations, merged and
// deduplicated (src/lib/personalDestinations.js). Both reads are owner-only
// under RLS and filtered by this user explicitly. Never called for a realtor's
// or co-buyer's view: their pages keep reading only what is shared with them.
// `priorities` may be a promise, so pages can still load everything at once.
// Confirmed destinations are read only while Home Discovery V9 is released
// (the existing FLH_HOME_DISCOVERY_V9 flag, unchanged): with it off there is
// no Home Profile to see or edit them, so Match stays exactly as before.
//
// With Home Discovery VNext on, a Home to Buy search shows the same places and
// scores none of them, so Match is the same with or without them. Rentals and
// investments are unchanged.
export async function getPersonalDestinations(supabase, searchId, userId, priorities, { includePrivate = homeDiscoveryV9Enabled(), vnext = homeDiscoveryVNextEnabled() } = {}) {
  const [legacy, privateContext, resolvedPriorities] = await Promise.all([
    getCommuteDestinations(supabase, searchId, userId),
    // Without the private row (none yet, or not a decision maker) the legacy
    // places still work exactly as before.
    includePrivate || vnext
      ? loadPrivateDiscoveryContext(supabase, searchId, userId).catch(() => ({ importantDestinations: [] }))
      : { importantDestinations: [] },
    priorities,
  ]);
  const informational = vnext && normalizeSearchIntent(resolvedPriorities?.searchType) === 'purchase';
  const own = includePrivate || informational ? privateContext.importantDestinations : [];
  return mergePersonalDestinations(legacy, own, { priorities: resolvedPriorities, userId, searchId, informational });
}
