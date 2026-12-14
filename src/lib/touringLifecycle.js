// The Touring Experience — pure lifecycle derivations for Saved Homes
// (docs/touring-experience/technical-spec-d0.md §3.3, D-4;
//  docs/touring-experience/d1-implementation.md).
//
// Everything here reads the caller's OWN participant state only:
// home_member_state (status, toured_at, is_favorite) as mapped onto a home by
// getHomesForUser, plus the caller's own tour record (home_tour_reflections).
// A co-buyer's interest (coBuyerWantsToTour) is a label, never membership.
// No new status system: Want to Tour, Toured, Favorite and Archived are the
// existing participant fields.
import { isArchivedStatus } from './constants.js';
import { hasOutstandingWantToTour, hasToured, isFavoriteHome } from './lifecycle.js';
import { normalizeSearchIntent } from './searchIntent.js';

export const TOURING_VIEWS = Object.freeze([
  { key: 'all', label: 'All homes' },
  { key: 'tour', label: 'Want to Tour' },
  { key: 'toured', label: 'Toured' },
  { key: 'favorites', label: 'Favorites' },
  { key: 'archived', label: 'Archived' },
]);
const VIEW_KEYS = new Set(TOURING_VIEWS.map((view) => view.key));

// /tour, /favorites and /archive open the board with their view preselected.
export const LEGACY_ROUTE_VIEWS = Object.freeze({ tour: 'tour', favorites: 'favorites', archive: 'archived' });

export function normalizeTouringView(value) {
  const key = String(value ?? '').trim().toLowerCase();
  return VIEW_KEYS.has(key) ? key : 'all';
}

export function touringViewHref(view) {
  const key = normalizeTouringView(view);
  return key === 'all' ? '/homes' : `/homes?view=${key}`;
}

export const isArchivedHome = (home) => isArchivedStatus(home?.status);
export const isTouredHome = (home) => hasToured(home);
export const isWantToTourHome = (home) => hasOutstandingWantToTour(home);

// "Tour started": an explicit start with no completed reflection, on a home
// the caller has not archived (§3.3).
export function isTourStarted(home, record) {
  return Boolean(record?.tourStartedAt) && !record?.reflectedAt && !isArchivedHome(home);
}

// Overlapping membership: a Favorite may also be Toured; Archived excludes the rest.
export function touringMembership(home) {
  const archived = isArchivedHome(home);
  return {
    all: !archived,
    tour: !archived && isWantToTourHome(home),
    toured: !archived && isTouredHome(home),
    favorites: !archived && isFavoriteHome(home),
    archived,
  };
}

export function touringViewHomes(homes, view) {
  const key = normalizeTouringView(view);
  return (homes || []).filter((home) => touringMembership(home)[key]);
}

export function touringCounts(homes) {
  const counts = { all: 0, tour: 0, toured: 0, favorites: 0, archived: 0 };
  for (const home of homes || []) {
    const member = touringMembership(home);
    for (const key of Object.keys(counts)) if (member[key]) counts[key] += 1;
  }
  return counts;
}

// One compact strip per card. Order matters: archived, then a tour in
// progress, then Favorite, Toured, Want to Tour, and the standard saved home.
export function tourStripState(home, record) {
  if (isArchivedHome(home)) return 'archived';
  if (isTourStarted(home, record)) return 'started';
  if (isFavoriteHome(home)) return 'favorite';
  if (isTouredHome(home)) return 'toured';
  if (isWantToTourHome(home)) return 'want';
  return 'standard';
}

// Personal empty states: never mention or count a co-buyer's homes.
export const TOURING_EMPTY_STATES = Object.freeze({
  all: { title: 'You found the homes. We’ll help you choose.', body: 'Paste a listing link from anywhere to get started.' },
  tour: { title: 'You haven’t marked any homes Want to Tour yet.', body: 'When a home feels worth seeing in person, mark it Want to Tour and we’ll help you get ready.' },
  toured: { title: 'No toured homes yet.', body: 'Homes you’ve visited will appear here.' },
  favorites: { title: 'No favorites yet.', body: 'The homes that stand out to you will appear here.' },
  archived: { title: 'Nothing archived.', body: 'Homes you set aside stay here with your notes and history intact.' },
});

// Who gets the new experience (D1): the flag is on, the search is Home to
// Buy, and the caller is a decision-maker (owner or co-buyer). Renters,
// Realtors and anything unrecognised keep today's behavior.
export function touringEligible({ flagOn, searchType, role }) {
  return Boolean(flagOn)
    && normalizeSearchIntent(searchType) === 'purchase'
    && (role === 'owner' || role === 'co_buyer');
}

const SHORT_DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
export function shortTourDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : SHORT_DATE.format(date);
}

// What the strip says (presentation only; the component adds actions). A
// tour date is shown only from the caller's own completed reflection: a
// legacy or back-filled toured_at is "known toured by", not a visit date, so
// no date is invented for it (§5).
//
// `reflections` (D2, FLH_TOUR_REFLECTIONS): a tour in progress points to the
// reflection ("Share your impressions"), and a Favorite carries a short
// excerpt from the buyer's own reflection. A legacy Favorite (no reflection)
// gets no excerpt and no date. Off, the copy is exactly D1's.
export function tourStripCopy(state, record, { reflections = false } = {}) {
  const touredOn = shortTourDate(record?.reflectedAt);
  switch (state) {
    case 'want': return { label: 'Want to Tour', action: 'Get ready for your visit' };
    case 'started': return { label: 'Touring today', action: reflections ? 'Share your impressions' : 'Worth a closer look' };
    case 'favorite': if (reflections && record?.reflectedAt) return { label: touredOn ? `Favorite · Toured ${touredOn}` : 'Favorite', action: null, excerpt: favoriteExcerpt(record) };
      return { label: 'Favorite', action: null };
    case 'toured': return { label: touredOn ? `Toured ${touredOn}` : 'Toured', action: null };
    case 'archived': return { label: touredOn ? `Archived · Toured ${touredOn}` : 'Archived', action: 'Restore' };
    default: return { label: 'Saved', action: 'Want to Tour' };
  }
}

/* -------------------------------------------------------------- D2 ---- */
// Post-tour reflections (docs/touring-experience/d2-implementation.md).

// The three approved feelings, mapped to the stored values (D0 §2).
export const FEELINGS = Object.freeze([
  { value: 'home', label: 'Yes, I could see myself here.', short: 'Felt like home' },
  { value: 'unsure', label: 'I’m still thinking about it.', short: 'Still thinking' },
  { value: 'not_home', label: 'It didn’t feel like home.', short: 'Didn’t feel like home' },
]);
const FEELING_VALUES = new Set(FEELINGS.map((feeling) => feeling.value));
export const isFeeling = (value) => FEELING_VALUES.has(value);
export const feelingLabel = (value) => FEELINGS.find((feeling) => feeling.value === value)?.label || null;
export const feelingShort = (value) => FEELINGS.find((feeling) => feeling.value === value)?.short || null;
export const NOTES_LIMIT = 4000; // the database's own check (home_tour_reflections.notes)

export const EXCERPT_LIMIT = 90;
// One quiet line from the buyer's own notes (first non-empty line), or their
// feeling when they wrote nothing.
export function notesExcerpt(notes, limit = EXCERPT_LIMIT) {
  const line = String(notes || '').split('\n').map((part) => part.trim()).find(Boolean) || '';
  if (!line) return null;
  return line.length > limit ? `${line.slice(0, limit - 1).trimEnd()}…` : line;
}
export function favoriteExcerpt(record) {
  if (!record?.reflectedAt) return null;
  const excerpt = record.excerpt ?? notesExcerpt(record.notes);
  return excerpt ? `“${excerpt}”` : feelingLabel(record.feeling);
}

// What the board keeps per home. D1 (reflections off): exactly the three D1
// fields. D2: plus the feeling and an excerpt — never the full notes.
export function boardTourRecord(record, { reflections = false } = {}) {
  const base = { tourStartedAt: record?.tourStartedAt ?? null, reflectedAt: record?.reflectedAt ?? null, revision: Number(record?.revision) || 0 };
  if (!reflections) return base;
  return { ...base, feeling: record?.feeling ?? null, excerpt: record?.excerpt !== undefined ? record.excerpt : notesExcerpt(record?.notes) };
}

export const reflectHref = (homeId, { edit = false } = {}) => `/tour/${encodeURIComponent(homeId)}/reflect${edit ? '?edit=1' : ''}`;

// The one reflection entry point a card or home shows (D2):
//   'edit'   the buyer has a reflection           → "Edit my reflection"
//   'share'  toured, or a tour in progress, and
//            no reflection yet                    → "Share your impressions"
//   null     nothing (the pre-tour states keep Before Your Visit, whose
//            "I've already toured this home" opens the reflection).
export function reflectionEntry(home, record) {
  if (record?.reflectedAt) return 'edit';
  if (isTouredHome(home) || isTourStarted(home, record)) return 'share';
  return null;
}
export const REFLECTION_ENTRY_LABELS = Object.freeze({ edit: 'Edit my reflection', share: 'Share your impressions' });

// Favorites empty state and tutorial copy with reflections on (D0 §5.4, F4).
export const REFLECTION_FAVORITES_EMPTY = Object.freeze({ title: 'No favorites yet.', body: 'Homes you loved after a visit appear here.' });
export const REFLECTION_TUTORIAL_LINE = 'Visit, then tell us if it felt like home.';
