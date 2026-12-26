// Package 6: Personalized Destination Intelligence.
//
// One participant's places, from two stores, made into one routing and scoring
// list. Pure and isomorphic: the server builds the list for the signed-in
// participant's own page, /api/commute recomputes the same private ids, and
// every Match surface evaluates it the same way.
//
//   legacy   commute_destinations rows (Places that matter). They keep their
//            Commute behaviour exactly: thresholded rows form ONE Commute
//            criterion, scored only when the buyer selected Commute.
//   private  confirmed V9 important destinations
//            (home_discovery_private_context.important_destinations): each
//            one with a maximum drive time is its own Important criterion,
//            computed at read time. Nothing is stored, no Must Have is made
//            and no stored priority changes. One without a limit is shown
//            for information only.
//
// The same place in both stores (same normalized address) is routed once, as
// the legacy row, and scored once: by Commute when Commute scores that row's
// limit, otherwise as its own destination criterion with the V9 limit.
//
// Privacy: everything here belongs to one participant. The list is built only
// from that participant's own rows (owner-only RLS) and only for their own page.
// Labels, addresses, limits and results are never part of any shared payload.

import { evaluateCommute, normalizeAddress } from './commute.js';
import { normalizePriorities } from './constants.js';
import { computeMatch } from './matching.js';

export const DESTINATION_KEY_PREFIX = 'destination:';
export const PRIVATE_DESTINATION_ID_PREFIX = 'pd_';
export const DESTINATION_TIER = 'important';
const MAX_PRIVATE = 10;

// FNV-1a over the normalized address, twice with different offsets, so the id
// is stable across label and limit edits (a limit-only edit reuses the route
// result) and changes whenever the address does.
function fnv1a(text, seed) {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function privateDestinationId(address) {
  const normalized = normalizeAddress(address);
  if (!normalized) return null;
  return `${PRIVATE_DESTINATION_ID_PREFIX}${fnv1a(normalized, 0x811c9dc5)}${fnv1a(normalized, 0x01234567)}`;
}

export function isPrivateDestinationId(id) {
  return typeof id === 'string' && /^pd_[0-9a-f]{16}$/.test(id);
}

const cleanLimit = (value) => (Number.isInteger(value) && value >= 1 && value <= 240 ? value : null);
const cleanText = (value, max) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

// The confirmed private destinations, normalized exactly as stored, each with
// its private id. The same address twice is one place: the first label wins
// and the strictest limit applies.
export function privateDestinations(raw) {
  const byId = new Map();
  (Array.isArray(raw) ? raw : []).slice(0, MAX_PRIVATE).forEach((entry) => {
    const label = cleanText(entry?.label, 80);
    const address = cleanText(entry?.address, 300);
    const id = privateDestinationId(address);
    if (!label || !address || !id) return;
    const limit = cleanLimit(entry?.maxDriveMinutes);
    const existing = byId.get(id);
    if (!existing) { byId.set(id, { id, label, address, maxDriveMinutes: limit }); return; }
    if (limit != null && (existing.maxDriveMinutes == null || limit < existing.maxDriveMinutes)) existing.maxDriveMinutes = limit;
  });
  return [...byId.values()];
}

// Whether this buyer's Match has a Commute criterion at all: read structurally
// from computeMatch itself (as Compare and the map do), so retired, aliased or
// tiered-off labels follow the one canonical rule.
export function commuteSelected(priorities) {
  if (!priorities) return false;
  const match = computeMatch({ checks: {}, ratings: {} }, normalizePriorities(priorities));
  return Boolean(match?.allSelected?.some((criterion) => criterion.key === 'location:Commute'));
}

/**
 * The participant's merged place list, in their order: legacy places first
 * (as today), then the private places no legacy row already covers.
 *
 * Each entry keeps every legacy field and adds:
 *   kind                   'legacy' | 'private'
 *   scope                  `${userId}:${searchId}`; results from any other
 *                          account or search are never applied
 *   maxDriveMinutes        the limit shown and scored for this place
 *   commuteMaxDriveMinutes the limit the legacy Commute criterion reads
 *                          (null for private places)
 *   criterion              'commute' | 'destination' | null (information only)
 *
 * `informational` (Home Discovery VNext): no place is scored, from either store
 * and whatever its limit. Drive times and limits are still shown.
 */
export function mergePersonalDestinations(legacyRaw, privateRaw, { priorities = null, userId = '', searchId = '', informational = false } = {}) {
  const scope = `${userId || ''}:${searchId || ''}`;
  const scoresCommute = !informational && commuteSelected(priorities);
  const confirmed = privateDestinations(privateRaw);
  const byAddress = new Map(confirmed.map((entry) => [normalizeAddress(entry.address), entry]));
  const covered = new Set();

  const legacy = (Array.isArray(legacyRaw) ? legacyRaw : []).map((row) => {
    const legacyLimit = row.maxDriveMinutes ?? null;
    const twin = byAddress.get(normalizeAddress(row.address));
    if (twin) covered.add(twin.id);
    const commute = scoresCommute && legacyLimit != null;
    const asDestination = !informational && !commute && twin?.maxDriveMinutes != null;
    return {
      ...row,
      kind: 'legacy',
      scope,
      label: asDestination ? twin.label : row.label,
      maxDriveMinutes: asDestination ? twin.maxDriveMinutes : legacyLimit,
      commuteMaxDriveMinutes: informational ? null : legacyLimit,
      criterion: commute ? 'commute' : asDestination ? 'destination' : null,
    };
  });

  const own = confirmed.filter((entry) => !covered.has(entry.id)).map((entry) => ({
    ...entry,
    kind: 'private',
    scope,
    commuteMaxDriveMinutes: null,
    criterion: !informational && entry.maxDriveMinutes != null ? 'destination' : null,
  }));
  return [...legacy, ...own];
}

/* -------------------------------- evaluation -------------------------------- */

const isKnown = (result) => result?.status === 'ok' && Number.isFinite(result.minutes);
const isPending = (result) => !result || result.status === 'idle' || result.status === 'loading';

// One place's state for display and scoring:
//   met | not_met   known minutes against this place's limit
//   info            known minutes, no limit (never scored)
//   pending         not calculated yet
//   unknown         unavailable, ambiguous, invalid or no route: never a miss
export function destinationState(destination, result) {
  const limit = destination?.maxDriveMinutes ?? null;
  if (isKnown(result)) {
    if (limit == null) return { status: 'info', minutes: result.minutes, limit: null };
    return { status: result.minutes <= limit ? 'met' : 'not_met', minutes: result.minutes, limit };
  }
  return { status: isPending(result) ? 'pending' : 'unknown', minutes: null, limit };
}

export function destinationCriterionKey(destination) {
  return `${DESTINATION_KEY_PREFIX}${destination.id}`;
}

export function isDestinationCriterionKey(key) {
  return typeof key === 'string' && key.startsWith(DESTINATION_KEY_PREFIX);
}

// The destination criteria computeMatch scores: one per place whose criterion
// is 'destination'. Each is an independent Important criterion.
export function destinationCriteria(destinations, getResult) {
  return (destinations || []).filter((d) => d.criterion === 'destination' && d.maxDriveMinutes != null).map((destination) => {
    const state = destinationState(destination, getResult(destination));
    return { key: destinationCriterionKey(destination), label: `Drive to ${destination.label}`, ...state };
  });
}

// Everything computeMatch needs from route results, in one object: the legacy
// Commute evaluation (unchanged) and the per-destination criteria.
export function evaluateDestinations(destinations, getResult) {
  return { commute: evaluateCommute(destinations, getResult), destinations: destinationCriteria(destinations, getResult) };
}
