// Home Discovery VNext: a person's private Your Life answers, chosen path and
// saved Home Personality (supabase/migrations/2026-12-26-home-discovery-vision.sql).
// NO screen calls this yet (docs/home-discovery-vnext/foundations.md).
//
// Read and written only for the signed-in person's own row. Never put any of
// it in priorities, logs, analytics or a URL, and never pass it to another
// person's view. Your Life answers never affect Match.

export const HOME_VISION_CONFLICT = 'home_vision_conflict';
export const EMPTY_HOME_VISION = Object.freeze({ available: true, lifestyle: null, path: null, personality: null, revision: 0 });

// `lifestyle` null: never answered; []: answered, nothing chosen.
// `available` false: this database does not have the VNext migration yet, so
// the caller keeps the live Discovery instead of showing an error.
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
// reload and let the person decide, never overwrite.
export async function saveHomeVision(supabase, searchId, changes, expectedRevision) {
  const { data, error } = await supabase.rpc('save_home_vision', { p_search_id: searchId, p_expected_revision: expectedRevision, p_changes: changes });
  if (!error) return (Array.isArray(data) ? data[0] : data).revision;
  if (error.code === 'PT409' && String(error.message || '').includes(HOME_VISION_CONFLICT)) throw Object.assign(new Error(HOME_VISION_CONFLICT), { code: HOME_VISION_CONFLICT });
  throw error;
}
