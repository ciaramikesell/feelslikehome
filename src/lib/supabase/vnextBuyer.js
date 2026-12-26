// Where a Home Discovery VNext buyer keeps their priorities: Home Profile, which
// takes the place of My Search for them. Renters, investors, Realtors and every
// search while the flag is off keep My Search.
import { homeDiscoveryVNextEnabled } from '../featureFlags.js';
import { vnextHomeToBuy } from '../vnextExperience.js';
import { loadHomeVision } from './homeVision.js';

// `setup` is sharedSearchSetupState's answer: someone who chose Explore First has
// no preferences yet, and only a Home to Buy search offers that. The page asks
// the same question about storage, so the two never send a person back and forth.
export async function homeProfileIsHub(supabase, { searchId, userId, searchType, setup = 'none' }) {
  if (!homeDiscoveryVNextEnabled()) return false;
  if (setup === 'exploring') return true;
  return vnextHomeToBuy(searchType) && (await loadHomeVision(supabase, searchId, userId)).available;
}
