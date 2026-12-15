// Home Discovery V9 — persistence for the permanent Home Profile (work
// package C). Reached only through /profile, which reads the V9 release flag
// on the server (a 404 while it is off).
//
// No new table, column, policy or function. The profile reads and writes the
// participant's OWN rows only, through what already exists:
//   search_member_priorities         the confirmed document (Match reads it).
//                                    An edit is a compare-and-swap on the row's
//                                    existing updated_at (set by the existing
//                                    smp_set_updated_at trigger): it is written
//                                    only if nobody saved in between, so no
//                                    edit is ever silently overwritten. RLS
//                                    (smp_decision_maker_update / _insert)
//                                    already limits writes to an owner or
//                                    co-buyer's own row; a Realtor cannot write.
//   home_discovery_private_context   important destinations, readable only by
//                                    their participant, written only by the
//                                    existing atomic confirm_home_discovery_draft.
//   home_discovery_drafts            the participant's own Discovery draft row:
//                                    read to know whether an unfinished
//                                    Discovery exists (it is never replaced).

import { loadHomeDiscoveryDraft, loadPrivateDiscoveryContext } from '@/lib/supabase/homeDiscoveryDrafts';
import { prioritiesForExplicitSave } from '@/lib/searchIntent';

// The participant's confirmed document with its updated_at (null when they
// have no row yet).
export async function loadConfirmedPrioritiesRow(supabase, searchId, userId) {
  const { data, error } = await supabase.from('search_member_priorities').select('priorities,updated_at')
    .eq('search_id', searchId).eq('user_id', userId).maybeSingle();
  if (error) throw error;
  return data ? { priorities: data.priorities, updatedAt: data.updated_at } : { priorities: null, updatedAt: null };
}

// Everything the profile needs to show and to save, for this participant only.
export async function loadHomeProfileState(supabase, searchId, userId) {
  const [row, privateContext, draft] = await Promise.all([
    loadConfirmedPrioritiesRow(supabase, searchId, userId),
    loadPrivateDiscoveryContext(supabase, searchId, userId),
    loadHomeDiscoveryDraft(supabase, searchId, userId),
  ]);
  return {
    confirmed: row.priorities,
    updatedAt: row.updatedAt,
    privateContext,
    discovery: draft ? { status: draft.status, revision: draft.revision, draft: draft.draft } : null,
  };
}

const isUniqueViolation = (error) => error?.code === '23505' || /duplicate key/i.test(String(error?.message || ''));

// Compare-and-swap: writes `priorities` only if the row's updated_at is still
// `expectedUpdatedAt` (null: only if there is no row yet). Returns
// { saved: true, updatedAt } or { saved: false } when someone saved first —
// in which case nothing was written.
export async function writeConfirmedPrioritiesIfUnchanged(supabase, searchId, userId, priorities, expectedUpdatedAt) {
  const document = prioritiesForExplicitSave(priorities);
  if (expectedUpdatedAt == null) {
    const { data, error } = await supabase.from('search_member_priorities')
      .insert({ search_id: searchId, user_id: userId, priorities: document }).select('updated_at');
    if (error) {
      if (isUniqueViolation(error)) return { saved: false };
      throw error;
    }
    const row = Array.isArray(data) ? data[0] : data;
    return { saved: true, updatedAt: row?.updated_at ?? null };
  }
  const { data, error } = await supabase.from('search_member_priorities')
    .update({ priorities: document })
    .eq('search_id', searchId).eq('user_id', userId).eq('updated_at', expectedUpdatedAt)
    .select('updated_at');
  if (error) throw error;
  const rows = Array.isArray(data) ? data : (data ? [data] : []);
  return rows.length ? { saved: true, updatedAt: rows[0].updated_at } : { saved: false };
}
