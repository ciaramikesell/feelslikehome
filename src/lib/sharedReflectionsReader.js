// The Touring Experience D2 — reading what the other decision-maker shared
// (resolve_shared_tour_reflections), in request order.
//
// A view reads on open and again whenever the page becomes visible. Those
// reads can overlap and answer in any order, and an older answer can still
// hold content that has since been revoked, or that a removed co-buyer could
// read before. So:
//   - latest request wins: only the answer to the most recent read is shown;
//     every earlier one is dropped when it lands, whatever it holds;
//   - a revalidation clears what is shown first, so content that might be
//     stale is never on screen while we ask again;
//   - a failed read (no access any more: removed, Realtor, signed out) shows
//     nothing shared;
//   - dispose() (unmount, or a change of account, search, home or co-buyer —
//     the caller makes a new reader per context) clears what is shown and
//     disowns every read still in flight.
// Nothing is polled and nothing is kept after dispose: no cache of notes.
export function createSharedReflectionsReader({ load, onChange }) {
  let latest = 0;
  let disposed = false;
  const show = (items) => { if (!disposed) onChange(items); };
  return {
    read({ revalidate = false } = {}) {
      if (disposed) return Promise.resolve();
      latest += 1;
      const mine = latest;
      if (revalidate) show([]);
      let request;
      try { request = Promise.resolve(load()); } catch (error) { request = Promise.reject(error); }
      return request
        .then(
          (rows) => { if (mine === latest) show((rows || []).filter((row) => row.feeling || row.notes)); },
          () => { if (mine === latest) show([]); },
        );
    },
    dispose() {
      if (disposed) return;
      onChange([]);
      disposed = true;
      latest += 1;
    },
    get latest() { return latest; },
  };
}
