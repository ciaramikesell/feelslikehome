// What the Home Profile needs from the outside world, in one object, so the
// development preview (/dev/profile) can run the same screen against memory.
// The shape runProfileSave (src/lib/homeProfile.js) expects:
//   load()                      the participant's confirmed document (with its
//                               updated_at), private context and Discovery draft status
//   writePriorities(args)       compare-and-swap on the confirmed document
//   saveDraft(draft, expected)  the existing save_home_discovery_draft
//   confirm(args)               the existing atomic confirm_home_discovery_draft
//   confirmationStatus(id)      read only
//   discardDraft(revision)      removes this profile edit's own unconfirmed
//                               draft, only at that revision
// Every call is for this participant's own rows on this one search.

import { createClient } from '@/lib/supabase/client';
import {
  confirmHomeDiscoveryDraft, discardProfileEditDraft, homeDiscoveryConfirmationStatus, saveHomeDiscoveryDraft,
} from '@/lib/supabase/homeDiscoveryDrafts';
import { loadHomeProfileState, writeConfirmedPrioritiesIfUnchanged } from '@/lib/supabase/homeProfile';

export function createProfileServices({ searchId, userId }) {
  const supabase = createClient();
  return {
    load: () => loadHomeProfileState(supabase, searchId, userId),
    writePriorities: ({ priorities, expectedUpdatedAt }) => writeConfirmedPrioritiesIfUnchanged(supabase, searchId, userId, priorities, expectedUpdatedAt),
    saveDraft: (draft, expectedRevision) => saveHomeDiscoveryDraft(supabase, searchId, draft, expectedRevision),
    confirm: ({ reviewedRevision, confirmationId }) => confirmHomeDiscoveryDraft(supabase, searchId, userId, { reviewedRevision, confirmationId }),
    confirmationStatus: (confirmationId) => homeDiscoveryConfirmationStatus(supabase, searchId, userId, confirmationId),
    discardDraft: (revision) => discardProfileEditDraft(supabase, searchId, userId, revision),
  };
}
