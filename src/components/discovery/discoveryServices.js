// What the Discovery screens need from the outside world, in one object, so
// the development preview (/dev/discovery) can run the same screens against
// memory instead of Supabase.
//
//   open()          create or resume this participant's private draft
//   update(op)      apply a draft operation to the stored draft and save it
//   saveHomeFirst() Welcome → Save a home first: finish account onboarding
//                   (only when it is unfinished) and leave for Add Home
//
// In the app every call goes through the existing Discovery persistence
// (src/lib/supabase/homeDiscoveryDrafts.js) and the existing onboarding
// completion (src/lib/supabase/data.js). No confirmed preference is written
// by any of them.

import { createClient } from '@/lib/supabase/client';
import { openHomeDiscoveryDraft, updateHomeDiscoveryDraft } from '@/lib/supabase/homeDiscoveryDrafts';
import { completeOnboarding } from '@/lib/supabase/data';
import { completeOnboardingState, setOnboardingSearchType, setOnboardingSetupPath } from '@/lib/onboardingFlow';

export function createDiscoveryServices({ searchId, userId, onboardingProgress }) {
  const supabase = createClient();
  return {
    async open() {
      const opened = await openHomeDiscoveryDraft(supabase, searchId, userId);
      return { draft: opened.draft, revision: opened.revision, confirmed: opened.confirmed };
    },
    async update(operation) {
      const saved = await updateHomeDiscoveryDraft(supabase, searchId, userId, operation);
      return { draft: saved.draft, revision: saved.revision };
    },
    // Records the Welcome answers (Buy a home, then the quick-start path) as
    // onboarding-only answers, exactly as the existing quick start does, and
    // marks account onboarding complete. Preferences are not touched: the
    // buyer can open Discovery from their Homes at any time.
    async saveHomeFirst() {
      if (!onboardingProgress) return;
      const { version, state } = onboardingProgress;
      const answered = setOnboardingSetupPath(setOnboardingSearchType(state, 'home_buy'), 'as_i_go');
      await completeOnboarding(supabase, userId, { version, state: completeOnboardingState(version, answered) });
    },
  };
}
