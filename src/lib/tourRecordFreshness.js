// The Touring Experience (D1): pure helpers for src/lib/tourRecordSync.js.
//
// A view's tour records can be told about the same row by several sources
// that answer in any order: the server render, a re-read after Back / Forward,
// another tab's broadcast and this view's own write. One rule orders them all:
//
// - A present record replaces the shown one only with a HIGHER revision. The
//   database guard increments `revision` on every write and never reuses one
//   for a row, so the higher revision is the later truth, whichever response
//   happened to arrive last.
// - Absence ("no row") carries no revision, so it is ordered by time instead.
//   Every piece of knowledge is stamped with a local sequence number when it
//   is applied. A database read that BEGAN after we learned something may
//   remove it (the row is genuinely gone); a read that began earlier may not.
//   A server render's start is unknown here, so its absences only remove
//   records we learned from the database, never a newer local write or
//   broadcast. Those are cleared by the next re-read, a fresh render, or the
//   home leaving the list.
// - State belongs to one context (user + search). A different context starts
//   from its own snapshot, and a read that began in another context is
//   ignored when it lands.

const seenRenders = new Set();

// True when this tab has already mounted a view of this server render, i.e.
// Back / Forward replayed it from Next's client history cache.
export function isReplayedRender(renderId) {
  if (!renderId) return false;
  if (seenRenders.has(renderId)) return true;
  seenRenders.add(renderId);
  return false;
}

export const revisionOf = (record) => Number(record?.revision) || 0;
// Revisions only grow (the database guard), so a newer one is the later truth.
export const isNewerRecord = (next, current) => revisionOf(next) > revisionOf(current);

// D2: three shapes describe the same row, and they are not interchangeable.
//   full     the whole row as the caller may read it (rowToTourRecord, or a
//            reflection view's broadcast): id, feeling, notes, sharing;
//   board    the board's shape (boardTourRecord): times, revision, feeling and
//            a short excerpt; never the notes, sharing or the row id;
//   minimal  a D1 view's broadcast: times and revision only.
// Only a full record may initialise or back the reflection editor or the
// sharing controls. A partial record of a NEWER revision says only that the
// full one we hold is out of date (see reflectionFreshness).
export function isFullTourRecord(record) {
  return Boolean(record) && typeof record.id === 'string' && record.id !== ''
    && typeof record.notes === 'string' && typeof record.shareFeeling === 'boolean' && typeof record.shareNotes === 'boolean';
}
// The order every source is merged by: a higher revision wins; at the SAME
// revision a full record completes a partial one (never the reverse).
export const isBetterRecord = (next, current) => isNewerRecord(next, current)
  || (revisionOf(next) === revisionOf(current) && isFullTourRecord(next) && !isFullTourRecord(current));

// For a view that needs the full record (the reflection editor, Your
// reflection): the highest revision this view has heard of from ANY source,
// partial ones included, per home. 'fresh' only when the full record shown is
// at least that new; 'stale' means re-read before showing sharing as settled
// or saving; 'none' means nobody has a row (a new reflection).
export function noteKnownRevision(known, homeId, record) {
  const revision = revisionOf(record);
  if (!homeId || !record || revision <= (known?.[homeId] || 0)) return known;
  return { ...(known || {}), [homeId]: revision };
}
export function reflectionFreshness(record, knownRevision = 0) {
  if (record && !isFullTourRecord(record)) return 'stale';
  if (!record) return knownRevision > 0 ? 'stale' : 'none';
  return revisionOf(record) >= knownRevision ? 'fresh' : 'stale';
}

let sequence = 0;
// A tab-wide logical clock (not persisted): stamps knowledge and read starts.
export const nextTourSequence = () => { sequence += 1; return sequence; };

const SOURCE_DB = 'db';       // a server render or a database read
const SOURCE_LOCAL = 'local'; // this view's write or another tab's broadcast

const toMap = (records) => (records instanceof Map ? records : new Map(Object.entries(records || {})));

// A fresh state for a context from the server's snapshot.
export function createTourRecordState(context, snapshot, seq = 0) {
  const entries = {};
  for (const [homeId, record] of toMap(snapshot)) if (record) entries[homeId] = { record, seenAt: seq, source: SOURCE_DB };
  return { context, entries };
}

// A server payload (fresh render or a newer layout render) for `context`.
export function applyServerSnapshot(state, context, snapshot, homeIds, seq) {
  if (!state || state.context !== context) return createTourRecordState(context, snapshot, seq);
  const incoming = toMap(snapshot);
  const scope = new Set(homeIds || []);
  const entries = {};
  for (const [homeId, entry] of Object.entries(state.entries)) {
    if (!scope.has(homeId)) continue; // the home left this list
    const next = incoming.get(homeId);
    if (next) entries[homeId] = isBetterRecord(next, entry.record) ? { record: next, seenAt: seq, source: SOURCE_DB } : entry;
    else if (entry.source === SOURCE_LOCAL) entries[homeId] = entry; // never undone by a payload of unknown age
  }
  for (const [homeId, next] of incoming) {
    if (next && !entries[homeId] && scope.has(homeId)) entries[homeId] = { record: next, seenAt: seq, source: SOURCE_DB };
  }
  return { context, entries };
}

// This view's own write result, or another tab's broadcast.
export function applyLocalRecord(state, homeId, record, seq) {
  if (!state || !homeId || !record) return state;
  const current = state.entries[homeId];
  if (current && !isBetterRecord(record, current.record)) return state;
  return { ...state, entries: { ...state.entries, [homeId]: { record, seenAt: seq, source: SOURCE_LOCAL } } };
}

// Call when a database read starts; pass the token to applyDatabaseRead.
export function beginTourRead(state, homeIds, seq) {
  return { context: state?.context ?? null, scope: [...new Set(homeIds || [])], startedAt: seq };
}

// A database read (Map or object of homeId → record) for token.scope.
export function applyDatabaseRead(state, token, fetched, seq) {
  if (!state || !token || token.context !== state.context) return state; // another context's read
  const rows = toMap(fetched);
  const entries = { ...state.entries };
  let changed = false;
  for (const homeId of token.scope) {
    const current = entries[homeId];
    const next = rows.get(homeId);
    if (next) {
      if (!current || isBetterRecord(next, current.record)) { entries[homeId] = { record: next, seenAt: seq, source: SOURCE_DB }; changed = true; }
    } else if (current && current.seenAt <= token.startedAt) {
      delete entries[homeId]; // gone in a read that began after we learned it
      changed = true;
    }
  }
  return changed ? { ...state, entries } : state;
}

// The tab ledger: what this tab has learned since its server renders — its own
// writes, other tabs' broadcasts and its re-reads — per user and home, in
// memory only (gone on reload). Production builds can mount a view from a
// layout Next kept in its client cache even on a Link navigation, so a view
// starts from ledger + server payload, never from the payload alone. Same
// rules: a higher revision wins; a re-read removes an entry only when it began
// after the entry was learned.
export const createTabLedger = () => new Map();
const ledgerKey = (userId, homeId) => `${userId}|${homeId}`;

export function noteLearnedRecord(ledger, userId, homeId, record, seq) {
  if (!ledger || !userId || !homeId || !record) return;
  const key = ledgerKey(userId, homeId);
  const current = ledger.get(key);
  if (!current || isBetterRecord(record, current.record)) ledger.set(key, { record, seenAt: seq });
}

export function noteDatabaseRead(ledger, userId, token, fetched, seq) {
  if (!ledger || !userId || !token) return;
  const rows = toMap(fetched);
  for (const homeId of token.scope) {
    const key = ledgerKey(userId, homeId);
    const current = ledger.get(key);
    const next = rows.get(homeId);
    if (next) { if (!current || isBetterRecord(next, current.record)) ledger.set(key, { record: next, seenAt: seq }); }
    else if (current && current.seenAt <= token.startedAt) ledger.delete(key);
  }
}

// `state` with anything newer the tab already knows for `homeIds`. Ledger
// entries keep the sequence at which they were learned, so a later re-read
// can still retire them.
export function withTabKnowledge(state, ledger, userId, homeIds) {
  if (!state || !ledger || !userId) return state;
  let next = state;
  for (const homeId of homeIds || []) {
    const known = ledger.get(ledgerKey(userId, homeId));
    if (known) next = applyLocalRecord(next, homeId, known.record, known.seenAt);
  }
  return next;
}

// { [homeId]: record } for the homes currently shown.
export function visibleTourRecords(state, homeIds) {
  if (!state) return null;
  const out = {};
  for (const homeId of homeIds || []) if (state.entries[homeId]) out[homeId] = state.entries[homeId].record;
  return out;
}
