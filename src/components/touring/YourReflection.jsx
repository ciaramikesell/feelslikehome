'use client';

// Your reflection and Shared with you, on the home's Tour Feedback
// (The Touring Experience D2; D0 §6, §9 frame 10, §14;
//  docs/touring-experience/d2-implementation.md).
//
// YourReflection: the buyer's own feeling and notes, "Edit my reflection",
// and — only when there is a co-buyer (or owner) to share with — two
// independent controls: "Share how I felt with {name}" and "Share my notes
// with {name}". New reflections are private. Sharing is a direct,
// revision-guarded update (never Favorite or Toured); an uncertain answer is
// reconciled by reading, never resent, and the result is described as what is
// shared NOW, never as "your change was saved".
//
// The sharing line and controls follow the SAVED sharing state of the full
// record (sharingState): all four combinations, the current recipient by name,
// and never "Private" while that state is unknown (a newer revision heard of
// from a partial source is re-read first). Saving an edit never changes
// sharing, and nothing here turns sharing on or off except the two controls.
//
// SharedReflections: what the other decision-maker explicitly shared with
// this buyer, through resolve_shared_tour_reflections only (never raw rows).
// Read on open and whenever the page becomes visible again; only the latest
// read is shown, a revalidation clears the old content first, and a change of
// account, search, home or co-buyer starts over (sharedReflectionsReader.js).
// Held only while mounted, so a revocation or a departure shows on the next read.
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import {
  loadSharedTourReflections, loadTourRecord, reconcileSharingAfterUncertainFailure, updateTourSharing,
} from '@/lib/supabase/tourReflections';
import { broadcastTourRecord, useTourRecordState } from '@/lib/tourRecordSync';
import { feelingLabel, reflectHref, reflectionEntry, REFLECTION_ENTRY_LABELS, shortTourDate } from '@/lib/touringLifecycle';
import { runSharingChange, sharingOf, sharingState, sharingSummary } from '@/lib/tourReflectionFlow';
import { createSharedReflectionsReader } from '@/lib/sharedReflectionsReader';
import './touring.css';

export function YourReflection({ home, initialRecord = null, available = true, renderId = null, userId, searchId, partner = null, client: previewClient = null }) {
  const client = useMemo(() => previewClient || createClient(), [previewClient]);
  const homeIds = useMemo(() => [home.id], [home.id]);
  const snapshot = useMemo(() => (initialRecord ? { [home.id]: initialRecord } : {}), [home.id, initialRecord]);
  const loadOwn = useCallback(async (readClient, scope) => {
    const record = await loadTourRecord(readClient, userId, home.id);
    return new Map(record && scope.includes(home.id) ? [[home.id, record]] : []);
  }, [userId, home.id]);
  const { records, applyLocal, freshness: freshnessByHome, refresh } = useTourRecordState({
    context: `${userId}|${searchId}|${home.id}`, userId, snapshot, renderId, available, homeIds, load: loadOwn, client,
    scope: userId && searchId ? `${userId}|${searchId}` : null, requireFull: true,
  });
  const record = records?.[home.id] ?? null;
  const freshness = freshnessByHome?.[home.id] ?? 'none';
  const settled = freshness === 'fresh' || freshness === 'none';
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null); // { tone, text }

  const entry = reflectionEntry(home, record);
  const reflected = Boolean(record?.reflectedAt);
  const partnerName = partner?.displayName || 'your co-buyer';

  async function changeSharing(next) {
    if (busy || !record || !settled) return;
    setBusy(true);
    setNotice(null);
    // Sharing needs the full, current row (its id and revision).
    const target = record.id ? record : await loadTourRecord(client, userId, home.id).catch(() => null);
    if (!target) { setBusy(false); setNotice({ tone: 'error', text: 'We couldn’t load your reflection. Reload to try again.' }); return; }
    const result = await runSharingChange(client, { userId, record: target, next, partnerId: partner?.userId }, {
      update: updateTourSharing, reconcile: reconcileSharingAfterUncertainFailure,
    });
    setBusy(false);
    if (result.record) {
      applyLocal(home.id, result.record);
      broadcastTourRecord(userId, home.id, result.record, { reflection: true });
    }
    if (result.outcome === 'applied') setNotice({ tone: 'status', text: sharingSummary(result.record, { partner }) });
    else setNotice({ tone: result.outcome === 'unconfirmed' || result.outcome === 'forbidden' ? 'error' : 'info', text: result.message });
  }

  if (!available) {
    return (
      <section className="tx-embedded tx-reflection" aria-labelledby="tx-your-reflection">
        <h2 id="tx-your-reflection">Your reflection</h2>
        <p className="tx-reflection-meta">Reflections aren’t available right now.</p>
      </section>
    );
  }

  // A row we know is newer than the one we hold: say nothing settled yet.
  if (!reflected && !settled) {
    return (
      <section className="tx-embedded tx-reflection" aria-labelledby="tx-your-reflection">
        <h2 id="tx-your-reflection">Your reflection</h2>
        <p className="tx-reflection-meta" role="status">{sharingSummary(null, { partner, freshness })}</p>
        {freshness === 'unconfirmed' && <div className="tx-reflection-actions"><button type="button" className="tx-button is-secondary" onClick={() => refresh()}>Try again</button></div>}
      </section>
    );
  }

  if (!reflected) {
    return (
      <section className="tx-embedded tx-reflection" aria-labelledby="tx-your-reflection">
        <h2 id="tx-your-reflection">Your reflection</h2>
        <p className="tx-reflection-meta">After you visit, tell us if it felt like home. It’s private to you unless you choose to share it.</p>
        <div className="tx-reflection-actions">
          <Link href={reflectHref(home.id)} className="tx-button is-primary">{entry === 'share' ? REFLECTION_ENTRY_LABELS.share : 'I’ve already toured this home'}</Link>
        </div>
      </section>
    );
  }

  const { shareFeeling, shareNotes } = sharingOf(record);
  const shared = sharingState(record, { partner, freshness });
  // The controls name the person this author can share with now; a share
  // saved for someone else (they left) can still be turned off here.
  const reflectedOn = shortTourDate(record.reflectedAt);
  const updatedOn = record.reflectionUpdatedAt && shortTourDate(record.reflectionUpdatedAt) !== reflectedOn ? shortTourDate(record.reflectionUpdatedAt) : null;
  return (
    <section className="tx-embedded tx-reflection" aria-labelledby="tx-your-reflection">
      <h2 id="tx-your-reflection">Your reflection</h2>
      <p className="tx-reflection-meta">{[reflectedOn && `Reflected ${reflectedOn}`, updatedOn && `updated ${updatedOn}`].filter(Boolean).join(' · ')}</p>
      <p className="tx-reflection-feeling">{feelingLabel(record.feeling)}</p>
      {record.notes && <p className="tx-reflection-notes">{record.notes}</p>}
      <p className="tx-reflection-privacy" role={settled ? undefined : 'status'}>{sharingSummary(record, { partner, freshness })}</p>
      {freshness === 'unconfirmed' && <p className="tx-reflection-actions"><button type="button" className="tx-button is-secondary" onClick={() => refresh()}>Check again</button></p>}
      <div className="tx-reflection-actions">
        <Link href={reflectHref(home.id, { edit: true })} className="tx-button is-secondary">{REFLECTION_ENTRY_LABELS.edit}</Link>
      </div>
      {(partner || shared.recipient === 'former') && (
        <fieldset className="tx-share" disabled={busy || !settled} aria-describedby="tx-share-hint">
          <legend>{partner ? `Sharing with ${partnerName}` : 'Sharing'}</legend>
          <p className="tx-field-hint" id="tx-share-hint">{partner ? `${partnerName} can read what you share, never edit it. Saved edits to shared items stay shared. You can stop sharing at any time.` : 'You can stop sharing at any time.'}</p>
          {(partner || shareFeeling) && (
            <label className="tx-share-option">
              <input type="checkbox" checked={shareFeeling} disabled={!partner && !shareFeeling} onChange={(event) => changeSharing({ shareFeeling: event.target.checked })} />
              <span>{partner ? `Share how I felt with ${partnerName}` : 'Share how I felt'}</span>
            </label>
          )}
          {(record.notes || shareNotes) && (partner || shareNotes) && (
            <label className="tx-share-option">
              <input type="checkbox" checked={shareNotes} disabled={!partner && !shareNotes} onChange={(event) => changeSharing({ shareNotes: event.target.checked })} />
              <span>{partner ? `Share my notes with ${partnerName}` : 'Share my notes'}</span>
            </label>
          )}
          {busy && <p className="tx-field-hint" role="status">Updating sharing…</p>}
        </fieldset>
      )}
      {notice && <p className={`tx-notice is-${notice.tone === 'error' ? 'error' : 'info'}`} role={notice.tone === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
    </section>
  );
}

export function SharedReflections({ searchId, homeId, userId = null, partnerUserId = null, client: previewClient = null }) {
  const client = useMemo(() => previewClient || createClient(), [previewClient]);
  const [items, setItems] = useState([]);
  useEffect(() => {
    // One reader per account, search, home and co-buyer: any change disowns
    // the reads in flight and clears what was shown.
    const reader = createSharedReflectionsReader({
      load: () => loadSharedTourReflections(client, searchId, [homeId]),
      onChange: setItems,
    });
    reader.read();
    const onVisible = () => { if (document.visibilityState === 'visible') reader.read({ revalidate: true }); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { document.removeEventListener('visibilitychange', onVisible); reader.dispose(); };
  }, [client, searchId, homeId, userId, partnerUserId]);
  if (!items.length) return null;
  return (
    <>
      {items.map((item) => (
        <section key={item.authorUserId} className="tx-embedded tx-shared" aria-label={`Shared by ${item.displayName}`}>
          <h3>{item.displayName}’s reflection</h3>
          <p className="tx-shared-by">Shared by {item.displayName}{item.reflectedAt ? ` · ${shortTourDate(item.reflectedAt)}` : ''}</p>
          {item.feeling && <p className="tx-reflection-feeling">{feelingLabel(item.feeling)}</p>}
          {item.notes && <p className="tx-reflection-notes">{item.notes}</p>}
        </section>
      ))}
    </>
  );
}
