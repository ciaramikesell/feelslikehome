import { PERSONAL_FIELDS, SHARED_FIELDS } from '@/lib/supabase/collaboration';

// The home saves this tab has seen the database confirm (ciaramikesell/feelslikehome#208).
//
// My Homes, Want to Tour, Favorites and Archive render their cards from the
// client's own copy of the homes, which every save updates directly. A save
// used to end in router.refresh() as well, only to rebuild the App Router's
// client cache, so a page restored later by Back/Forward (or a prefetched one)
// would not show the home as it was. That refresh competed with the buyer's
// next tap: a tap during its streamed render was dropped, and the buyer stayed
// on My Homes instead of opening Home Details.
//
// So a save no longer refreshes. Instead it is recorded here, with the
// database's own updated_at for what it wrote, and every place a server-read
// home enters client state passes it through withConfirmedSave(s). A server
// copy read BEFORE the recorded write (a cached or prefetched payload) gets the
// written values; a copy read after it is newer and is used as is. Both
// timestamps come from the same row in Postgres, so the order is exact, and a
// write made anywhere else (Home Details, another device, a co-buyer's shared
// edit) moves the row's updated_at past this record and wins. Personal state
// (home_member_state) is one row per person, written whole; shared facts
// (homes) are compared field by field, so a co-buyer's newer edit of another
// fact is never replaced.
//
// It lives only in this tab's memory: a reload reads everything fresh.
const saves = new Map();
const deleted = new Set();
const keyFor = (userId, homeId) => `${userId}|${homeId}`;

// Postgres timestamptz text (microseconds) as one comparable number.
export function timestampMicros(value) {
  if (!value) return null;
  const text = String(value);
  const fraction = /\.(\d+)/.exec(text)?.[1] || '';
  const millis = Date.parse(text.replace(/\.\d+/, ''));
  if (Number.isNaN(millis)) return null;
  return millis * 1000 + Number(fraction.padEnd(6, '0').slice(0, 6));
}
const isNewer = (candidate, than) => {
  const a = timestampMicros(candidate);
  const b = timestampMicros(than);
  return a !== null && (b === null || a > b);
};

// `saved` is the home a save resolved with: personalUpdatedAt for the
// caller's home_member_state row, and (when `shared`) updatedAt for the homes row.
export function recordConfirmedHomeSave(userId, saved, { shared = false } = {}) {
  if (!userId || !saved?.id) return;
  const key = keyFor(userId, saved.id);
  const entry = saves.get(key) || { personal: null, shared: new Map() };
  if (saved.personalUpdatedAt && isNewer(saved.personalUpdatedAt, entry.personal?.at)) {
    entry.personal = { at: saved.personalUpdatedAt, fields: Object.fromEntries(PERSONAL_FIELDS.map((field) => [field, saved[field]])) };
  }
  if (shared && saved.updatedAt) {
    for (const field of SHARED_FIELDS) {
      if (!(field in saved)) continue;
      if (isNewer(saved.updatedAt, entry.shared.get(field)?.at)) entry.shared.set(field, { at: saved.updatedAt, value: saved[field] });
    }
  }
  saves.set(key, entry);
}

export function recordDeletedHome(userId, homeId) {
  if (userId && homeId) deleted.add(keyFor(userId, homeId));
}

// The server copy with every confirmed write it predates applied; null for a
// home this tab deleted.
export function withConfirmedSave(userId, home) {
  if (!home?.id || !userId) return home;
  const key = keyFor(userId, home.id);
  if (deleted.has(key)) return null;
  const entry = saves.get(key);
  if (!entry) return home;
  let next = home;
  if (entry.personal && isNewer(entry.personal.at, home.personalUpdatedAt)) {
    next = { ...next, ...entry.personal.fields, personalUpdatedAt: entry.personal.at };
  }
  for (const [field, { at, value }] of entry.shared) {
    if (isNewer(at, home.updatedAt)) next = next === home ? { ...home, [field]: value } : Object.assign(next, { [field]: value });
  }
  return next;
}

export function withConfirmedSaves(userId, homes) {
  if (!userId || !Array.isArray(homes) || (!saves.size && !deleted.size)) return homes;
  return homes.map((home) => withConfirmedSave(userId, home)).filter(Boolean);
}

// Tests only.
export function resetConfirmedHomeSaves() {
  saves.clear();
  deleted.clear();
}
