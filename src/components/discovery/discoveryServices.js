// What the Discovery screens need from the outside world, in one object, so
// the development preview (/dev/discovery) can run the same screens against
// memory instead of Supabase.
//
//   open()              create or resume this participant's private draft;
//                       also returns their confirmed document and their own
//                       private context (important destinations)
//   update(op)          apply a draft operation to the stored draft and save it
//   review()            the Final review: the revision under review and any
//                       conflicts with edits made elsewhere
//   resolve(id, choice) resolve one conflict ('keep_current' | 'use_discovery')
//   confirm(args)       the existing atomic confirmation (revision check and
//                       idempotent confirmationId)
//   confirmationStatus(id) read only: did the confirmation with this id take
//                       effect? (recovery when a response is lost)
//   completeOnboarding() after a successful confirmation, finish account
//                       onboarding when it is unfinished
//   saveHomeFirst()     Welcome → Save a home first: finish account onboarding
//                       (only when it is unfinished) and leave for Add Home
//
// In the app every call goes through the existing Discovery persistence
// (src/lib/supabase/homeDiscoveryDrafts.js) and the existing onboarding
// completion (src/lib/supabase/data.js). Only confirm() writes confirmed
// preferences, and only through confirm_home_discovery_draft.

import { createClient } from '@/lib/supabase/client';
import {
  confirmHomeDiscoveryDraft, homeDiscoveryConfirmationStatus, loadConfirmedPriorities, loadPrivateDiscoveryContext, openHomeDiscoveryDraft, resolveHomeDiscoveryConflict,
  reviewHomeDiscoveryConfirmation, updateHomeDiscoveryDraft,
} from '@/lib/supabase/homeDiscoveryDrafts';
import { completeOnboarding } from '@/lib/supabase/data';
import { completeOnboardingState, setOnboardingSearchType, setOnboardingSetupPath } from '@/lib/onboardingFlow';

// Account onboarding answers recorded the way the existing flows do: Home to
// Buy, then the path taken (quick start or the guided, personalized one).
// Nothing to do once account onboarding is finished (`progress` is null).
export async function finishDiscoveryOnboarding(supabase, userId, progress, setupPath) {
  if (!progress) return;
  const { version, state } = progress;
  const answered = setOnboardingSetupPath(setOnboardingSearchType(state, 'home_buy'), setupPath);
  await completeOnboarding(supabase, userId, { version, state: completeOnboardingState(version, answered) });
}

export function createDiscoveryServices({ searchId, userId, onboardingProgress }) {
  const supabase = createClient();
  const finishOnboarding = (setupPath) => finishDiscoveryOnboarding(supabase, userId, onboardingProgress, setupPath);
  return {
    async open() {
      const [opened, privateContext] = await Promise.all([
        openHomeDiscoveryDraft(supabase, searchId, userId),
        loadPrivateDiscoveryContext(supabase, searchId, userId),
      ]);
      return { draft: opened.draft, revision: opened.revision, confirmed: opened.confirmed, privateContext };
    },
    async update(operation) {
      const saved = await updateHomeDiscoveryDraft(supabase, searchId, userId, operation);
      return { draft: saved.draft, revision: saved.revision };
    },
    // Also returns the confirmed document as it is now, so a conflict and the
    // review show the competing edit, not the document as it was on opening.
    async review() {
      const [review, confirmed] = await Promise.all([
        reviewHomeDiscoveryConfirmation(supabase, searchId, userId),
        loadConfirmedPriorities(supabase, searchId, userId),
      ]);
      return { ...review, confirmed };
    },
    async resolve(conflictId, choice) {
      const saved = await resolveHomeDiscoveryConflict(supabase, searchId, userId, conflictId, choice);
      return { draft: saved.draft, revision: saved.revision };
    },
    async confirm({ reviewedRevision, confirmationId }) {
      return confirmHomeDiscoveryDraft(supabase, searchId, userId, { reviewedRevision, confirmationId });
    },
    // Read only: did the confirmation with this id take effect?
    async confirmationStatus(confirmationId) {
      return homeDiscoveryConfirmationStatus(supabase, searchId, userId, confirmationId);
    },
    // Called only after confirmation succeeded; preferences are not touched.
    async completeOnboarding() {
      await finishOnboarding('personalize');
    },
    // Records the Welcome answers (Buy a home, then the quick-start path) as
    // onboarding-only answers, exactly as the existing quick start does, and
    // marks account onboarding complete. Preferences are not touched: the
    // buyer can open Discovery from their Homes at any time.
    async saveHomeFirst() {
      await finishOnboarding('as_i_go');
    },
  };
}
