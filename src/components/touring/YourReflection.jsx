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
// SharedReflections: what the other decision-maker explicitly shared with
// this buyer, through resolve_shared_tour_reflections only (never raw rows).
// Read fresh on open and whenever the page becomes visible again, held only
// while mounted, so a revocation or a departure shows on the next read.
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import {
  loadSharedTourReflections, loadTourRecord, reconcileSharingAfterUncertainFailure, updateTourSharing,
} from '@/lib/supabase/tourReflections';
import { broadcastTourRecord, useTourRecordState } from '@/lib/tourRecordSync';
import { feelingLabel, reflectHref, reflectionEntry, REFLECTION_ENTRY_LABELS, shortTourDate } from '@/lib/touringLifecycle';
import { runSharingChange, sharingOf, sharingSummary } from '@/lib/tourReflectionFlow';
import './touring.css';

export function YourReflection({ home, initialRecord = null, available = true, renderId = null, userId, searchId, partner = null, client: previewClient = null }) {
  const client = useMemo(() => previewClient || createClient(), [previewClient]);
  const homeIds = useMemo(() => [home.id], [home.id]);
  const snapshot = useMemo(() => (initialRecord ? { [home.id]: initialRecord } : {}), [home.id, initialRecord]);
  const loadOwn = useCallback(async (readClient, scope) => {
    const record = await loadTourRecord(readClient, userId, home.id);
    return new Map(record && scope.includes(home.id) ? [[home.id, record]] : []);
  }, [userId, home.id]);
  const { records, applyLocal } = useTourRecordState({
    context: `${userId}|${home.id}`, userId, snapshot, renderId, available, homeIds, load: loadOwn, client,
    scope: userId && searchId ? `${userId}|${searchId}` : null,
  });
  const record = records?.[home.id] ?? null;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null); // { tone, text }

  const entry = reflectionEntry(home, record);
  const reflected = Boolean(record?.reflectedAt);
  const partnerName = partner?.displayName || 'your co-buyer';

  async function changeSharing(next) {
    if (busy || !record) return;
    setBusy(true);
    setNotice(null);
    // Sharing needs the full row (its id and revision); a trimmed copy is re-read first.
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
    if (result.outcome === 'applied') setNotice({ tone: 'status', text: sharingSummary(result.record, partnerName) });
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
  const reflectedOn = shortTourDate(record.reflectedAt);
  const updatedOn = record.reflectionUpdatedAt && shortTourDate(record.reflectionUpdatedAt) !== reflectedOn ? shortTourDate(record.reflectionUpdatedAt) : null;
  return (
    <section className="tx-embedded tx-reflection" aria-labelledby="tx-your-reflection">
      <h2 id="tx-your-reflection">Your reflection</h2>
      <p className="tx-reflection-meta">{[reflectedOn && `Reflected ${reflectedOn}`, updatedOn && `updated ${updatedOn}`].filter(Boolean).join(' · ')}</p>
      <p className="tx-reflection-feeling">{feelingLabel(record.feeling)}</p>
      {record.notes && <p className="tx-reflection-notes">{record.notes}</p>}
      <p className="tx-reflection-privacy">{partner ? sharingSummary(record, partnerName) : 'Private to you.'}</p>
      <div className="tx-reflection-actions">
        <Link href={reflectHref(home.id, { edit: true })} className="tx-button is-secondary">{REFLECTION_ENTRY_LABELS.edit}</Link>
      </div>
      {partner && (
        <fieldset className="tx-share" disabled={busy} aria-describedby="tx-share-hint">
          <legend>Sharing with {partnerName}</legend>
          <p className="tx-field-hint" id="tx-share-hint">{partnerName} can read what you share, never edit it. You can stop sharing at any time.</p>
          <label className="tx-share-option">
            <input type="checkbox" checked={shareFeeling} onChange={(event) => changeSharing({ shareFeeling: event.target.checked })} />
            <span>Share how I felt with {partnerName}</span>
          </label>
          {(record.notes || shareNotes) && (
            <label className="tx-share-option">
              <input type="checkbox" checked={shareNotes} onChange={(event) => changeSharing({ shareNotes: event.target.checked })} />
              <span>Share my notes with {partnerName}</span>
            </label>
          )}
          {busy && <p className="tx-field-hint" role="status">Updating sharing…</p>}
        </fieldset>
      )}
      {notice && <p className={`tx-notice is-${notice.tone === 'error' ? 'error' : 'info'}`} role={notice.tone === 'error' ? 'alert' : 'status'}>{notice.text}</p>}
    </section>
  );
}

export function SharedReflections({ searchId, homeId, client: previewClient = null }) {
  const client = useMemo(() => previewClient || createClient(), [previewClient]);
  const [items, setItems] = useState([]);
  useEffect(() => {
    let alive = true;
    const read = () => loadSharedTourReflections(client, searchId, [homeId])
      .then((rows) => { if (alive) setItems(rows.filter((row) => row.feeling || row.notes)); })
      // No access (removed, Realtor) or a failed read: show nothing shared.
      .catch(() => { if (alive) setItems([]); });
    read();
    const onVisible = () => { if (document.visibilityState === 'visible') read(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive = false; document.removeEventListener('visibilitychange', onVisible); setItems([]); };
  }, [client, searchId, homeId]);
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
