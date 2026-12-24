// Personal places (labels, addresses, coordinates, drive-time limits) belong to
// the person who entered them. The database enforces this
// (supabase/migrations/2026-12-24-personal-places-privacy.sql); this is the
// same rule for a priorities document on its way to anyone else, so a server
// that has not had that migration yet never forwards them either.
//
// location.commuteDestinations is the pre-2026-09-08 copy of the places, still
// retained in older saved documents. Mirrors SQL
// priorities_without_personal_places.
const PLACE_KEYS = ['commuteDestinations', 'importantDestinations'];

function without(object, keys) {
  return Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));
}
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export function withoutPersonalPlaces(priorities) {
  if (!isObject(priorities)) return {};
  const { location, ...rest } = without(priorities, PLACE_KEYS);
  return isObject(location) ? { ...rest, location: without(location, PLACE_KEYS) } : rest;
}
