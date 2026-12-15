'use client';

// Before Your Visit and the tour-started state (The Touring Experience, D1;
// spec §7.1, §3.1 L3 / L3b; frames 2 and 3, with §14's adjustments).
//
// A reading list, not a checklist: what Match still doesn't know about this
// home that matters to this buyer and can be noticed in person. "I'm starting
// my tour" records an explicit start (start_home_tour) and nothing else: no
// Toured, no Favorite, no Match change, no location, no reminder in D1.
// The reflection journey ("I've already toured this home", "Share your
// impressions", "Edit my reflection") is offered only with reflections on
// (D2, FLH_TOUR_REFLECTIONS); off, this page is exactly D1's.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Smartphone } from 'lucide-react';
import HomePhoto from '@/components/HomePhoto';
import { createClient } from '@/lib/supabase/client';
import { evaluateCommute } from '@/lib/commute';
import { useCommuteObserver } from '@/lib/useCommuteObserver';
import { homeIdentity } from '@/lib/homePresentation';
import { formatHomePrice } from '@/lib/homeDisplay';
import { isArchivedStatus } from '@/lib/constants';
import { buildTourPreparation, preparationHeadline } from '@/lib/tourPreparation';
import { operationFor, runTourOperation } from '@/lib/tourStartFlow';
import { loadTourRecord } from '@/lib/supabase/tourReflections';
import { broadcastTourRecord, useTourRecordState } from '@/lib/tourRecordSync';
import { reflectHref } from '@/lib/touringLifecycle';
import './touring.css';

const FONT_HREF = 'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500..700&family=Figtree:wght@400..700&display=swap';
const PHONE_NOTE = 'Put your phone away and enjoy the visit. You can tell us what you thought afterward.';

export function TouringRoot({ children }) {
  return (
    <>
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      <link rel="stylesheet" href={FONT_HREF} precedence="default" />
      <div className="tx tx-page">{children}</div>
    </>
  );
}

export function BackLink() {
  return <Link href="/homes" className="tx-back"><ArrowLeft size={16} aria-hidden="true" />My homes</Link>;
}

export function TourUnavailable() {
  return (
    <TouringRoot>
      <main className="tx-main is-narrow">
        <BackLink />
        <h1 className="tx-title">This home isn’t available.</h1>
        <p className="tx-lead">It may have been removed from your homes, or you may no longer have access to it.</p>
        <Link href="/homes" className="tx-button is-secondary">Back to my homes</Link>
      </main>
    </TouringRoot>
  );
}

function PreparationList({ preparation, headingLevel = 'h2' }) {
  const H = headingLevel;
  if (preparation.status === 'no_priorities') {
    return (
      <div className="tx-empty">
        <p className="tx-empty-title">Tell us what matters to you first.</p>
        <p>Once you’ve set your priorities, we’ll point out what’s worth a closer look in person.</p>
        <Link href="/search" className="tx-inline-link">Set my priorities</Link>
      </div>
    );
  }
  if (preparation.status === 'complete') {
    return (
      <div className="tx-empty">
        <p className="tx-empty-title">You already know a lot about this home.</p>
        <p>Your Must Haves and Important priorities are already answered. Enjoy seeing it in person.</p>
      </div>
    );
  }
  if (preparation.status === 'listing_only') {
    return (
      <div className="tx-empty">
        <p className="tx-empty-title">Nothing here needs checking in person.</p>
        <p>What’s still unknown about your priorities isn’t something a visit shows, like listing details or your commute.</p>
      </div>
    );
  }
  return (
    <>
      {preparation.must.length > 0 && (
        <section className="tx-section" aria-labelledby="tx-must">
          <H id="tx-must" className="tx-section-title">Your Must Haves</H>
          <ul role="list" className="tx-must-list">
            {preparation.must.map((item) => (
              <li key={item.key}><p className="tx-item-label">{item.label}</p><p className="tx-item-hint">{item.hint}</p></li>
            ))}
          </ul>
        </section>
      )}
      {preparation.important.length > 0 && (
        <section className="tx-section" aria-labelledby="tx-important">
          <H id="tx-important" className="tx-section-title">Also worth noticing <span>· Important to you</span></H>
          <ul role="list" className="tx-important-list">
            {preparation.important.map((item) => (
              <li key={item.key}><strong>{item.label}</strong> — {item.hint}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

// `client` is for the development preview only (/dev/touring); the app uses the browser Supabase client.
export default function BeforeYourVisit({ home, priorities, commuteDestinations = [], initialRecord = null, recordsAvailable = true, userId = null, renderId = null, client: previewClient = null, searchId = null, reflections = false }) {
  const client = useMemo(() => previewClient || createClient(), [previewClient]);
  // The caller's own record, ordered with every other source (server render,
  // Back / Forward re-read, other tabs, this page's writes) by revision; see
  // src/lib/tourRecordFreshness.js.
  const homeIds = useMemo(() => [home.id], [home.id]);
  const snapshot = useMemo(() => (initialRecord ? { [home.id]: initialRecord } : {}), [home.id, initialRecord]);
  const loadOwn = useCallback(async (readClient, scope) => {
    const record = await loadTourRecord(readClient, userId, home.id);
    return new Map(record && scope.includes(home.id) ? [[home.id, record]] : []);
  }, [userId, home.id]);
  const { records, applyLocal } = useTourRecordState({
    context: `${userId ?? 'preview'}|${home.id}`, userId, snapshot, renderId, available: recordsAvailable, homeIds, load: loadOwn, client,
    scope: userId && searchId ? `${userId}|${searchId}` : null,
  });
  const record = records?.[home.id] ?? null;
  const [busy, setBusy] = useState(null); // 'start' | 'cancel' | null
  const [pending, setPending] = useState(null);
  const [notice, setNotice] = useState(null); // { tone, text, retryActive }
  const [unavailable, setUnavailable] = useState(false);
  const headingRef = useRef(null);
  const shownState = useRef(null);

  const { setRef: commuteRef, getState: getCommuteState } = useCommuteObserver(home, commuteDestinations);
  const commuteEvaluation = evaluateCommute(commuteDestinations, getCommuteState);
  const preparation = useMemo(() => buildTourPreparation(home, priorities, commuteEvaluation), [home, priorities, commuteEvaluation]);
  const identity = homeIdentity(home, priorities);
  const price = formatHomePrice(home.price, priorities?.searchType);
  const archived = isArchivedStatus(home.status);
  const touring = Boolean(record?.tourStartedAt) && !record?.reflectedAt && !archived;

  // Move focus to the new heading when the state changes (not on first load).
  // (Compares with the state last shown, so a double-run effect in
  // development never focuses on first load.)
  useEffect(() => {
    if (shownState.current !== null && shownState.current !== touring) headingRef.current?.focus();
    shownState.current = touring;
  }, [touring]);

  async function act(active) {
    if (busy) return; // duplicate taps while a request is in flight do nothing
    const operation = operationFor(record, active, pending);
    setBusy(active ? 'start' : 'cancel');
    setNotice(null);
    const outcome = await runTourOperation(client, home.id, operation);
    setBusy(null);
    setPending(outcome.pending);
    // A definite answer is the database's row; it wins only if no newer one arrived meanwhile.
    if (outcome.record) applyLocal(home.id, outcome.record);
    // Tell this browser's other open views (Saved Homes, this page) the result.
    if (outcome.record) broadcastTourRecord(userId, home.id, outcome.record, { reflection: reflections });
    if (outcome.outcome === 'forbidden') { setUnavailable(true); return; }
    if (outcome.outcome === 'uncertain') setNotice({ tone: 'error', text: outcome.message, retryActive: outcome.pending ? active : null });
    else if (outcome.outcome === 'conflict' || outcome.outcome === 'archived') setNotice({ tone: 'info', text: outcome.message });
  }

  if (unavailable) return <TourUnavailable />;

  const photo = (
    <div className={`tx-photo${home.photoUrl ? '' : ' is-empty'}`}>
      <HomePhoto src={home.photoUrl} alt={`${identity.accessible} photo`} />
    </div>
  );
  const identityBlock = (
    <div className="tx-identity">
      <p className="tx-identity-name">{identity.primary}</p>
      <p className="tx-identity-meta">{[identity.supporting, price, preparation.match?.pct != null ? `${preparation.match.pct}% Match` : null].filter(Boolean).join(' · ')}</p>
    </div>
  );
  const status = notice && (
    <p className={`tx-notice is-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
      {notice.text}
      {notice.retryActive != null && <button type="button" className="tx-notice-action" onClick={() => act(notice.retryActive)} disabled={Boolean(busy)}>Try again</button>}
    </p>
  );
  const recordsDown = !recordsAvailable && (
    <p className="tx-notice is-info" role="status">Tour tracking isn’t available right now. You can still read what’s worth a closer look.</p>
  );

  return (
    <TouringRoot>
      <main className="tx-main" ref={commuteRef}>
        <BackLink />
        <div className="tx-layout">
          <div className="tx-aside">
            {photo}
            {identityBlock}
          </div>
          <div className="tx-content">
            {touring ? (
              <>
                <p className="tx-eyebrow">Touring {identity.primary}</p>
                <h1 className="tx-title" ref={headingRef} tabIndex={-1}>Enjoy your visit.</h1>
                <p className="tx-lead">{PHONE_NOTE}</p>
                {preparation.status === 'ready' && (
                  <div className="tx-started-summary">
                    <p className="tx-section-title">Worth a closer look</p>
                    <p>{preparationHeadline(preparation).join(' · ')}</p>
                  </div>
                )}
                {status}
                <div className="tx-actions">
                  {reflections && <Link href={reflectHref(home.id)} className="tx-button is-primary">Share your impressions</Link>}
                  <Link href="/homes" className="tx-button is-secondary">Back to my homes</Link>
                </div>
                <p className="tx-cancel">
                  Not touring after all?{' '}
                  <button type="button" className="tx-text-button" onClick={() => act(false)} disabled={Boolean(busy)} aria-busy={busy === 'cancel' ? 'true' : undefined}>
                    {busy === 'cancel' ? 'Cancelling…' : 'Cancel tour'}
                  </button>
                </p>
              </>
            ) : (
              <>
                <p className="tx-eyebrow">Before your visit</p>
                <h1 className="tx-title" ref={headingRef} tabIndex={-1}>Worth a closer look.</h1>
                {preparation.status === 'ready' && <p className="tx-lead">There are a few things we still don’t know about this home that matter to you.</p>}
                <PreparationList preparation={preparation} />
                {preparation.listingGaps.length > 0 && (
                  <p className="tx-gaps">
                    Some listing details aren’t on file yet ({preparation.listingGaps.join(', ')}).{' '}
                    <Link href={`/homes/${encodeURIComponent(home.id)}`} className="tx-inline-link">Open Home Facts</Link>
                  </p>
                )}
                {recordsDown}
                {status}
                {archived ? (
                  <p className="tx-notice is-info" role="status">This home is in your Archived list. <Link href="/homes?view=archived" className="tx-inline-link">Restore it</Link> to plan a visit.</p>
                ) : recordsAvailable && (
                  <div className="tx-actions">
                    <button type="button" className="tx-button is-primary" onClick={() => act(true)} disabled={Boolean(busy)} aria-busy={busy === 'start' ? 'true' : undefined}>
                      {busy === 'start' ? 'Starting…' : 'I’m starting my tour'}
                    </button>
                    {reflections && (record?.reflectedAt
                      ? <Link href={reflectHref(home.id, { edit: true })} className="tx-button is-secondary">Edit my reflection</Link>
                      : <Link href={reflectHref(home.id)} className="tx-button is-secondary">I’ve already toured this home</Link>)}
                  </div>
                )}
                <p className="tx-phone-note"><Smartphone size={18} aria-hidden="true" /><span>{PHONE_NOTE}</span></p>
              </>
            )}
          </div>
        </div>
      </main>
    </TouringRoot>
  );
}
