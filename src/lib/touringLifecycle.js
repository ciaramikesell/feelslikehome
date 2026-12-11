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
export function tourStripCopy(state, record) {
  const touredOn = shortTourDate(record?.reflectedAt);
  switch (state) {
    case 'want': return { label: 'Want to Tour', action: 'Get ready for your visit' };
    case 'started': return { label: 'Touring today', action: 'Worth a closer look' };
    case 'favorite': return { label: 'Favorite', action: null };
    case 'toured': return { label: touredOn ? `Toured ${touredOn}` : 'Toured', action: null };
    case 'archived': return { label: touredOn ? `Archived · Toured ${touredOn}` : 'Archived', action: 'Restore' };
    default: return { label: 'Saved', action: 'Want to Tour' };
  }
}
