// Package 5c (docs/property-evidence-match-spec.md §8, founder decision F-2):
// a member's dismissals of evidence suggestions are PRIVATE and DEVICE-LOCAL.
//
//  - Stored only in this browser's localStorage, under
//      flh:evidence-dismissals:v1:<userId>:<homeId>
//    as { [itemKey]: { at, captureId, address } }. The user id keeps two
//    accounts on one device apart; the home id keeps one home's dismissals off
//    another; the recorded address keeps them off a different property when a
//    saved home's address is later changed (an explicit unit is a different
//    property: "Unit 2" never matches "Unit 3").
//  - Never sent anywhere: no Supabase, no API route, no analytics, never put in
//    a snapshot or in checks. This module imports nothing that talks to a
//    network (pinned by a static test).
//  - Never an answer: nothing here is read by computeMatch, the SQL scorer or
//    resolveCriterionAnswer. A dismissed item stays Unknown and stays listed
//    under "Dismissed (n)" with an undo.
//  - Storage that is unavailable (private mode, blocked), full or corrupt means
//    nothing is dismissed: every item stays listed and nothing breaks.
//  - A draft in Add Home has no home id yet: its dismissals are kept in memory
//    (createDraftDismissals) and written under the new home's id only after a
//    successful save OF THE SAME PROPERTY.
// Pure apart from the storage object, which every function takes (or finds on
// globalThis) so tests can run it with a fake or a broken one.

import { sameProperty } from './lookupSession.js';

export const DISMISSAL_PREFIX = 'flh:evidence-dismissals:v1';
export const DISMISSED_ON_DEVICE_LABEL = 'Dismissed on this device';

/** The storage key for one member and one saved home, or null without both. */
export function dismissalStorageKey(userId, homeId) {
  const user = typeof userId === 'string' ? userId.trim() : '';
  const home = homeId === null || homeId === undefined ? '' : String(homeId).trim();
  if (!user || !home) return null;
  return `${DISMISSAL_PREFIX}:${user}:${home}`;
}

// localStorage, or null when this browser has none or refuses access.
function defaultStorage() {
  try {
    const storage = globalThis.localStorage;
    return storage && typeof storage.getItem === 'function' ? storage : null;
  } catch {
    return null;
  }
}

const isEntry = (value) => value && typeof value === 'object' && !Array.isArray(value) && typeof value.at === 'string';

function readAll(storage, key) {
  if (!storage || !key) return { ok: false, entries: {} };
  try {
    const raw = storage.getItem(key);
    if (raw === null || raw === undefined) return { ok: true, entries: {} };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: true, entries: {}, corrupt: true };
    // Only well-formed entries count; anything else is ignored, never trusted.
    return { ok: true, entries: Object.fromEntries(Object.entries(parsed).filter(([, value]) => isEntry(value))) };
  } catch {
    // Corrupt JSON, or access refused: nothing is dismissed.
    return { ok: false, entries: {}, corrupt: true };
  }
}

function writeAll(storage, key, entries) {
  if (!storage || !key) return false;
  try {
    if (!Object.keys(entries).length) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(entries));
    return true;
  } catch {
    // Full or refused: report it; the caller keeps the item listed.
    return false;
  }
}

// An entry applies to the property `address` names. An entry with no address
// (none was known) applies only while the home has none either.
const forProperty = (entry, address) => {
  const recorded = String(entry?.address || '').trim();
  const current = String(address || '').trim();
  if (!recorded || !current) return !recorded && !current;
  return sameProperty(recorded, current);
};

/**
 * This member's dismissals for this home, for the property its address names
 * now: { entries: { [itemKey]: { at, captureId, address } }, ok }.
 * ok is false when storage is unavailable or corrupt (then nothing is dismissed).
 */
export function readDismissals({ userId, homeId, address, storage = defaultStorage() } = {}) {
  const key = dismissalStorageKey(userId, homeId);
  if (!key) return { ok: false, entries: {} };
  const { ok, entries } = readAll(storage, key);
  return { ok, entries: Object.fromEntries(Object.entries(entries).filter(([, entry]) => forProperty(entry, address))) };
}

/**
 * Dismisses one item for this member, home and property. Returns
 * { ok, entries } with the dismissals now in force; ok false means it could not
 * be remembered on this device (the item stays listed).
 */
export function dismissItem({ userId, homeId, address, itemKey, captureId = null, at = new Date().toISOString(), storage = defaultStorage() } = {}) {
  const key = dismissalStorageKey(userId, homeId);
  if (!key || !itemKey) return { ok: false, entries: readDismissals({ userId, homeId, address, storage }).entries };
  const current = readAll(storage, key);
  // A corrupt value is replaced; an unreadable store is not written over.
  if (!current.ok && !current.corrupt) return { ok: false, entries: {} };
  const next = { ...current.entries, [itemKey]: { at, captureId: captureId || null, address: String(address || '').trim() || null } };
  const ok = writeAll(storage, key, next);
  return { ok, entries: readDismissals({ userId, homeId, address, storage }).entries };
}

/** Undo: the item is listed again. Returns { ok, entries }. */
export function undoDismissal({ userId, homeId, address, itemKey, storage = defaultStorage() } = {}) {
  const key = dismissalStorageKey(userId, homeId);
  if (!key || !itemKey) return { ok: false, entries: {} };
  const current = readAll(storage, key);
  if (!current.ok) return { ok: false, entries: {} };
  const next = { ...current.entries };
  delete next[itemKey];
  const ok = writeAll(storage, key, next);
  return { ok, entries: readDismissals({ userId, homeId, address, storage }).entries };
}

/**
 * Add Home: dismissals made before the home exists, held in memory only.
 *  - `add` records one for the property the draft names now;
 *  - `forAddress` lists those for the property the draft names now (a changed
 *    address or another property shows none, and none carry over);
 *  - `persist` writes them under the saved home's id, ONLY for the property the
 *    home was saved as, and only after a successful save. A failed save keeps
 *    them in memory; `clear` drops them (another property, a fresh draft).
 * Immutable: each call returns a new value, so React state can hold it.
 */
export function createDraftDismissals(entries = []) {
  const list = Array.isArray(entries) ? entries : [];
  const api = {
    entries: list,
    add: ({ itemKey, address, captureId = null, at = new Date().toISOString() }) => {
      if (!itemKey || !String(address || '').trim()) return api;
      return createDraftDismissals([...list.filter((entry) => !(entry.itemKey === itemKey && sameProperty(entry.address, address))), { itemKey, address: String(address).trim(), captureId, at }]);
    },
    remove: ({ itemKey, address }) => createDraftDismissals(list.filter((entry) => !(entry.itemKey === itemKey && sameProperty(entry.address, address)))),
    forAddress: (address) => Object.fromEntries(list.filter((entry) => String(address || '').trim() && sameProperty(entry.address, address))
      .map((entry) => [entry.itemKey, { at: entry.at, captureId: entry.captureId, address: entry.address }])),
    clear: () => createDraftDismissals([]),
    persist: ({ userId, homeId, address, storage = defaultStorage() }) => {
      const mine = list.filter((entry) => sameProperty(entry.address, address));
      let ok = true;
      for (const entry of mine) {
        ok = dismissItem({ userId, homeId, address, itemKey: entry.itemKey, captureId: entry.captureId, at: entry.at, storage }).ok && ok;
      }
      return { ok, written: mine.length };
    },
  };
  return api;
}
