// Home Discovery VNext: a person's private Your Life answers, chosen path and
// saved Home Personality (supabase/migrations/2026-12-26-home-discovery-vision.sql).
// NO screen calls this yet (docs/home-discovery-vnext/foundations.md).
//
// Read and written only for the signed-in person's own row. Never put any of
// it in priorities, logs, analytics or a URL, and never pass it to another
// person's view. Your Life answers never affect Match.

export const HOME_VISION_CONFLICT = 'home_vision_conflict';
// The search is not Home to Buy (or its type is not confirmed yet): keep the
// answers in the draft.
export const HOME_VISION_HOME_TO_BUY_ONLY = 'home_vision_home_to_buy_only';
export const EMPTY_HOME_VISION = Object.freeze({ available: true, lifestyle: null, path: null, personality: null, revision: 0 });

// `lifestyle` null: never answered; []: answered, nothing chosen.
// `available` false: this database does not have the VNext migration yet, so
// the caller keeps the live Discovery instead of showing an error.
// `revision` is an opaque token, not a count: 0 means there is no record, and a
// record that was deleted and made again never repeats an earlier one.
export async function loadHomeVision(supabase, searchId, userId) {
  const { data, error } = await supabase.from('home_discovery_private_context')
    .select('lifestyle_answers,discovery_path,home_personality,personality_calculated_at,vision_revision')
    .eq('search_id', searchId).eq('user_id', userId).maybeSingle();
  if (error?.code === '42703') return { ...EMPTY_HOME_VISION, available: false };
  if (error) throw error;
  if (!data) return { ...EMPTY_HOME_VISION };
  return {
    available: true,
    lifestyle: data.lifestyle_answers,
    path: data.discovery_path,
    personality: data.home_personality ? { ...data.home_personality, calculatedAt: data.personality_calculated_at } : null,
    revision: data.vision_revision,
  };
}

// Saves any of { lifestyle, path, personality }; null clears one and an absent
// key leaves it alone. Resolves to the new revision. Throws an error with code
// HOME_VISION_CONFLICT when it changed elsewhere since `expectedRevision`:
// reload and let the person decide, never overwrite. HOME_VISION_HOME_TO_BUY_ONLY
// when the search is a rental or investment, or has no confirmed type.
export async function saveHomeVision(supabase, searchId, changes, expectedRevision) {
  const { data, error } = await supabase.rpc('save_home_vision', { p_search_id: searchId, p_expected_revision: expectedRevision, p_changes: changes });
  if (!error) return (Array.isArray(data) ? data[0] : data).revision;
  const reason = [['PT409', HOME_VISION_CONFLICT], ['22023', HOME_VISION_HOME_TO_BUY_ONLY]]
    .find(([code, message]) => error.code === code && String(error.message || '').includes(message))?.[1];
  if (reason) throw Object.assign(new Error(reason), { code: reason });
  throw error;
}
