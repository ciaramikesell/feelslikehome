// The Touring Experience (D1): pure helpers for src/lib/tourRecordSync.js.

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
