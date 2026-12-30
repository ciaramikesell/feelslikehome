// What people on a shared search can see of one another, and what they cannot.
// One wording for every invitation and Home Profile. It describes the access
// rules in the database (supabase/migrations/2026-12-24-personal-places-privacy.sql
// and home_discovery_private_context); it grants nothing.
export const SHARED_ACTIVITY = 'priorities, Match, Favorites, Want to Tour choices, notes, Overall Feeling, and post-tour ratings';

// Lifestyle answers and Home Personality exist only with Home Discovery VNext.
export const PRIVATE_TO_EACH = 'personal places and drive times';
export const PRIVATE_TO_EACH_VNEXT = 'personal places and drive times, lifestyle answers, and Home Personality';
export const privateToEach = (vnext) => (vnext ? PRIVATE_TO_EACH_VNEXT : PRIVATE_TO_EACH);
