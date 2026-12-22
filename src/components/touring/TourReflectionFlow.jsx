'use client';

// The post-tour reflection (The Touring Experience D2; D0 §3.2, §7.2, §9
// frames 5–9, §14; docs/touring-experience/d2-implementation.md).
//
// Three steps on one route (/tour/[homeId]/reflect):
//   feeling  "Did it feel like home?" — the centerpiece: three choices and
//            optional private notes, saved by complete_home_reflection (one
//            transaction with Toured and Favorite). Nothing else is asked.
//   answers  optional: "Did you find any answers?" for the still-Unknown,
//            visit-observable personal Yes / No priorities. The reflection is
//            already saved; this step can fail or be skipped on its own.
//   outcome  what happened, and for "It didn't feel like home." the choice
//            to archive it from your list or keep it. Never automatic.
// Nothing here writes the legacy reaction, ratings or shared notes.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, Check } from 'lucide-react';
import HomePhoto from '@/components/HomePhoto';
import MatchReveal from '@/components/MatchReveal';
import { createClient } from '@/lib/supabase/client';
import { claimMatchReveal } from '@/lib/supabase/collaboration';
import { loadTourRecord } from '@/lib/supabase/tourReflections';
import { archiveOwnHome, personalFieldsFromRow, readOwnPersonalRow, savePostTourAnswers } from '@/lib/supabase/personalAnswers';
import { recordConfirmedHomeSave } from '@/lib/confirmedHomeSaves';
import { broadcastPersonalState, broadcastTourRecord, useTourRecordState } from '@/lib/tourRecordSync';
import { evaluateDestinations } from '@/lib/personalDestinations';
import { useCommuteObserver } from '@/lib/useCommuteObserver';
import { computeMatch } from '@/lib/matching';
import { criterionAnswer } from '@/lib/matchCriteria';
import { crossedRevealThreshold, matchCompleteness } from '@/lib/matchReveal';
import { homeIdentity } from '@/lib/homePresentation';
import { formatHomePrice } from '@/lib/homeDisplay';
import { FEELINGS, feelingLabel, NOTES_LIMIT, touringViewHref } from '@/lib/touringLifecycle';
import {
  ANSWER_OPTIONS, answerCandidates, editorSharingNote, offersAnswersStep, OUTCOME_COPY, reflectionOperationFor, reflectionOutcome, runReflectionOperation, validateReflectionDraft,
} from '@/lib/tourReflectionFlow';
import { BackLink, TouringRoot, TourUnavailable } from './BeforeYourVisit';
import './touring.css';

const NOTES_WARN_AT = 500; // show the remaining count once this close to the limit
const TIER_LABEL = { must: 'Must Have', important: 'Important' };
const homeDetailHref = (homeId) => `/homes/${encodeURIComponent(homeId)}?section=tour`;
const answerLabel = (value) => (value === true ? 'Yes' : value === 'no' ? 'No' : 'Unknown');

function SavedVersion({ record }) {
  if (!record?.reflectedAt) return null;
  return (
    <div className="tx-saved-version">
      <p className="tx-section-title">Saved now</p>
      <p className="tx-saved-feeling">{feelingLabel(record.feeling)}</p>
      {record.notes ? <p className="tx-saved-notes">{record.notes}</p> : <p className="tx-saved-notes is-empty">No notes.</p>}
    </div>
  );
}

// `client` is for the development preview only; the app uses the browser Supabase client.
export default function TourReflectionFlow({
  home, priorities, commuteDestinations = [], initialRecord = null, recordsAvailable = true,
  userId = null, searchId = null, renderId = null, editing = false, partner = null, client: previewClient = null,
}) {
  const router = useRouter();
  const client = useMemo(() => previewClient || createClient(), [previewClient]);
  const homeIds = useMemo(() => [home.id], [home.id]);
  const snapshot = useMemo(() => (initialRecord ? { [home.id]: initialRecord } : {}), [home.id, initialRecord]);
  const loadOwn = useCallback(async (readClient, scope) => {
    const record = await loadTourRecord(readClient, userId, home.id);
    return new Map(record && scope.includes(home.id) ? [[home.id, record]] : []);
  }, [userId, home.id]);
  // Only the FULL record may back the editor (never the board's excerpt or a
  // D1 view's minimal record). A newer revision heard of from one of those
  // marks this view 'stale' and it re-reads the full row before the draft is
  // initialised or a save is sent (tourRecordFreshness.js).
  const { records, applyLocal, freshness: freshnessByHome, refresh } = useTourRecordState({
    context: `${userId ?? 'preview'}|${searchId ?? ''}|${home.id}`, userId, snapshot, renderId, available: recordsAvailable, homeIds, load: loadOwn, client,
    scope: userId && searchId ? `${userId}|${searchId}` : null, requireFull: true,
  });
  const record = records?.[home.id] ?? null;
  const freshness = freshnessByHome?.[home.id] ?? 'none';
  const settled = freshness === 'fresh' || freshness === 'none';

  // The draft and the saved version it started from. A save always expects
  // THAT version's revision, so a newer save from another tab is never
  // overwritten silently: the database answers 'conflict' and both are shown.
  const draftFrom = (source) => ({ feeling: source?.reflectedAt ? source.feeling : null, notes: source?.reflectedAt ? source.notes ?? '' : '' });
  const [base, setBase] = useState(() => ({ record, ...draftFrom(record) }));
  const [draft, setDraft] = useState(() => draftFrom(record));
  const dirty = draft.feeling !== base.feeling || draft.notes !== base.notes;
  const [otherTabSaved, setOtherTabSaved] = useState(false);
  useEffect(() => {
    if (!record || (Number(record.revision) || 0) <= (Number(base.record?.revision) || 0)) return;
    // Only sharing (or the tour time) moved: the saved feeling and notes this
    // draft started from are unchanged, so the draft simply moves onto it.
    const saved = draftFrom(record);
    if (saved.feeling === base.feeling && saved.notes === base.notes) { setBase((current) => ({ ...current, record })); return; }
    if (!dirty) { setBase({ record, ...draftFrom(record) }); setDraft(draftFrom(record)); setOtherTabSaved(false); }
    else setOtherTabSaved(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record]);

  const [step, setStep] = useState('feeling'); // 'feeling' | 'answers' | 'outcome'
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(null);
  const [notice, setNotice] = useState(null); // { tone, text, retry }
  const [errors, setErrors] = useState({});
  const [conflictRecord, setConflictRecord] = useState(null);
  const [unavailable, setUnavailable] = useState(false);
  const [outcome, setOutcome] = useState(null);
  const [freshHome, setFreshHome] = useState(null);
  const [answers, setAnswers] = useState({});
  const [answersState, setAnswersState] = useState('idle'); // 'idle' | 'saving' | 'error'
  // The answers step is fixed when it opens: its criteria and the answer each
  // had then (baseline). A criterion another tab answers meanwhile is not
  // overwritten silently; it comes back as a conflict for the buyer to settle.
  const [answerItems, setAnswerItems] = useState([]);
  const [answerBaseline, setAnswerBaseline] = useState({});
  const [answerConflicts, setAnswerConflicts] = useState([]); // [{ key, saved, mine }]
  const [archiveState, setArchiveState] = useState('idle'); // 'idle' | 'saving' | 'archived' | 'kept' | 'error'
  const [revealOpen, setRevealOpen] = useState(false);
  const headingRef = useRef(null);
  const feelingRef = useRef(null);
  const notesRef = useRef(null);
  const shownStep = useRef(null);

  const { setRef: commuteRef, getState: getCommuteState } = useCommuteObserver(home, commuteDestinations);
  const commuteEvaluation = evaluateDestinations(commuteDestinations, getCommuteState);
  const currentHome = freshHome || home;
  const identity = homeIdentity(home, priorities);
  const price = formatHomePrice(home.price, priorities?.searchType);

  // Focus follows the step (never on first load).
  useEffect(() => {
    if (shownStep.current !== null && shownStep.current !== step) headingRef.current?.focus();
    shownStep.current = step;
  }, [step]);

  // The caller's own row, read again after a write: other views of this tab
  // (confirmedHomeSaves) and of this browser (broadcast) put it over any
  // older copy, ordered by the row's own updated_at.
  const adoptPersonalRow = useCallback((row) => {
    const fields = personalFieldsFromRow(row);
    if (!fields) return null;
    const merged = { ...home, ...fields };
    recordConfirmedHomeSave(userId, merged);
    broadcastPersonalState(userId, searchId, merged);
    setFreshHome(merged);
    return merged;
  }, [home, userId, searchId]);
  const rereadPersonal = useCallback(async () => {
    try { return adoptPersonalRow(await readOwnPersonalRow(client, home.id, userId)); } catch { return null; }
  }, [adoptPersonalRow, client, home.id, userId]);

  async function saveReflection(event) {
    event?.preventDefault();
    if (busy) return; // duplicate taps while a request is in flight do nothing
    // Freshness uncertain: get the authoritative full row first. If it is
    // newer than the version this draft started from, the effect above shows
    // both versions and nothing is sent until the buyer saves again.
    if (!settled) { await refresh(); return; }
    const found = validateReflectionDraft(draft);
    setErrors(found);
    if (found.feeling) { feelingRef.current?.querySelector('input')?.focus(); return; }
    if (found.notes) { notesRef.current?.focus(); return; }
    const wasReflected = Boolean(base.record?.reflectedAt);
    const operation = reflectionOperationFor(base.record, draft, pending);
    setBusy(true);
    setNotice(null);
    const result = await runReflectionOperation(client, home.id, operation);
    setPending(result.pending);
    if (result.record) {
      applyLocal(home.id, result.record);
      broadcastTourRecord(userId, home.id, result.record, { reflection: true });
    }
    if (result.outcome === 'forbidden') { setBusy(false); setUnavailable(true); return; }
    if (result.outcome === 'uncertain') { setBusy(false); setNotice({ tone: 'error', text: result.message, retry: Boolean(result.pending) }); return; }
    if (result.outcome === 'invalid') { setBusy(false); setNotice({ tone: 'error', text: result.message }); return; }
    if (result.outcome === 'conflict') {
      setBusy(false);
      // The current saved version is shown; the buyer's draft stays. Saving
      // again is a new, intentional action against what is saved now.
      if (result.record) { setBase((current) => ({ ...current, record: result.record })); setConflictRecord(result.record); }
      setOtherTabSaved(false);
      setNotice({ tone: 'info', text: result.message });
      return;
    }
    // Confirmed ('applied' or 'already_applied'): the database's row is the truth.
    setBase({ record: result.record, ...draftFrom(result.record) });
    setDraft(draftFrom(result.record));
    setConflictRecord(null);
    setOtherTabSaved(false);
    const reread = await rereadPersonal();
    setBusy(false);
    setOutcome({ ...reflectionOutcome({ result: result.result, record: result.record, lifecycle: result.lifecycle, home: reread || home }), message: result.message });
    const next = answerCandidates(reread || home, priorities, commuteEvaluation);
    const openAnswers = offersAnswersStep({ wasReflected, superseded: result.superseded, candidates: next });
    if (openAnswers) {
      setAnswerItems(next);
      setAnswerBaseline(Object.fromEntries(next.map((item) => [item.key, criterionAnswer(reread || home, item.key, priorities?.searchType)])));
      setAnswerConflicts([]);
    }
    setStep(openAnswers ? 'answers' : 'outcome');
  }

  async function saveAnswers(event) {
    event?.preventDefault();
    if (answersState === 'saving' || answerConflicts.length) return;
    setAnswersState('saving');
    const before = currentHome;
    try {
      const saved = await savePostTourAnswers(client, {
        homeId: home.id, userId, answers, allowedKeys: answerItems.map((item) => item.key), searchType: priorities.searchType, baseline: answerBaseline,
      });
      const after = saved.row ? adoptPersonalRow(saved.row) : before;
      setAnswersState('idle');
      // Match Reveal, exactly as elsewhere: only this buyer's own persisted
      // save that takes them from locked to unlocked may claim it.
      if (saved.changed) {
        const crossed = crossedRevealThreshold(matchCompleteness(computeMatch(before, priorities, commuteEvaluation)), matchCompleteness(computeMatch(after, priorities, commuteEvaluation)));
        if (crossed) claimMatchReveal(client, home.id, { token: globalThis.crypto.randomUUID() }).then((claimed) => { if (claimed) setRevealOpen(true); }).catch(() => {});
      }
      // Unrelated answers are saved; any criterion answered meanwhile is left
      // as saved and the buyer's own answer stays selected until they choose.
      if (saved.conflicts?.length) { setAnswerConflicts(saved.conflicts); return; }
      setStep('outcome');
    } catch {
      // The reflection is already saved and is never resent or undone here.
      setAnswersState('error');
    }
  }

  // Settling one conflict: keep my answer (replace exactly the value now
  // saved, on the next save) or use the saved one (my answer is dropped).
  function resolveAnswerConflict(conflict, choice) {
    setAnswerConflicts((current) => current.filter((item) => item.key !== conflict.key));
    setAnswerBaseline((current) => ({ ...current, [conflict.key]: conflict.saved ?? undefined }));
    if (choice === 'saved') setAnswers((current) => ({ ...current, [conflict.key]: conflict.saved ?? undefined }));
  }

  async function archive() {
    if (archiveState === 'saving') return;
    setArchiveState('saving');
    try {
      const result = await archiveOwnHome(client, { homeId: home.id, userId });
      adoptPersonalRow(result.row);
      setArchiveState('archived');
    } catch { setArchiveState('error'); }
  }

  if (unavailable) return <TourUnavailable />;

  const match = computeMatch(currentHome, priorities, commuteEvaluation);
  const aside = (
    <div className="tx-aside">
      <div className={`tx-photo${home.photoUrl ? '' : ' is-empty'}`}><HomePhoto src={home.photoUrl} alt={`${identity.accessible} photo`} /></div>
      <div className="tx-identity">
        <p className="tx-identity-name">{identity.primary}</p>
        <p className="tx-identity-meta">{[identity.supporting, price, match?.pct != null ? `${match.pct}% Match` : null].filter(Boolean).join(' · ')}</p>
      </div>
    </div>
  );
  const status = notice && (
    <p className={`tx-notice is-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
      {notice.text}
      {notice.retry && <button type="button" className="tx-notice-action" onClick={saveReflection} disabled={busy}>Try again</button>}
    </p>
  );
  const remaining = NOTES_LIMIT - draft.notes.length;
  const reflected = Boolean(base.record?.reflectedAt);

  return (
    <TouringRoot>
      <main className="tx-main" ref={commuteRef}>
        <BackLink />
        <div className="tx-layout">
          {aside}
          <div className="tx-content">
            {step === 'feeling' && (
              <form onSubmit={saveReflection} noValidate aria-labelledby="tx-reflect-title">
                <p className="tx-eyebrow">{reflected || editing ? 'Your reflection' : 'After your visit'}</p>
                <h1 id="tx-reflect-title" className="tx-title" ref={headingRef} tabIndex={-1}>Did it feel like home?</h1>
                <p className="tx-lead" id="tx-reflect-lead">Could you picture yourself living here?</p>
                {!recordsAvailable && <p className="tx-notice is-info" role="status">Reflections aren’t available right now. Please try again later.</p>}
                {recordsAvailable && !settled && (
                  <p className="tx-notice is-info" role="status">
                    {freshness === 'unconfirmed' ? 'We couldn’t load your latest reflection.' : 'Loading your latest reflection…'}
                    {freshness === 'unconfirmed' && <button type="button" className="tx-notice-action" onClick={() => refresh()}>Try again</button>}
                  </p>
                )}
                {otherTabSaved && <p className="tx-notice is-info" role="status">Your reflection was just updated in another tab. Your changes here haven’t been saved; saving will show you both versions.</p>}
                {conflictRecord && <SavedVersion record={conflictRecord} />}
                <fieldset className="tx-feelings" ref={feelingRef} aria-describedby={errors.feeling ? 'tx-feeling-error' : 'tx-reflect-lead'} aria-invalid={errors.feeling ? 'true' : undefined}>
                  <legend className="tx-sr-only">Did it feel like home?</legend>
                  {FEELINGS.map((feeling) => {
                    const checked = draft.feeling === feeling.value;
                    return (
                      <label key={feeling.value} className={`tx-feeling${checked ? ' is-selected' : ''}`} data-feeling={feeling.value}>
                        <input type="radio" name="feeling" value={feeling.value} checked={checked} disabled={busy || !recordsAvailable || !settled}
                          onChange={() => { setDraft((current) => ({ ...current, feeling: feeling.value })); setErrors((current) => ({ ...current, feeling: undefined })); }} />
                        <span className="tx-feeling-mark" aria-hidden="true">{checked && <Check size={16} strokeWidth={3} />}</span>
                        <span className="tx-feeling-text">{feeling.label}</span>
                      </label>
                    );
                  })}
                </fieldset>
                {errors.feeling && <p className="tx-field-error" id="tx-feeling-error" role="alert"><AlertCircle size={15} aria-hidden="true" />{errors.feeling}</p>}
                <div className="tx-field">
                  <label htmlFor="tx-reflect-notes" className="tx-field-label">Anything you want to remember? <span>Optional</span></label>
                  <textarea
                    id="tx-reflect-notes" ref={notesRef} className="tx-textarea" rows={5} maxLength={NOTES_LIMIT} value={draft.notes} disabled={busy || !recordsAvailable || !settled}
                    aria-describedby={`tx-notes-hint${remaining <= NOTES_WARN_AT ? ' tx-notes-count' : ''}${errors.notes ? ' tx-notes-error' : ''}`} aria-invalid={errors.notes ? 'true' : undefined}
                    onChange={(event) => { setDraft((current) => ({ ...current, notes: event.target.value })); setErrors((current) => ({ ...current, notes: undefined })); }}
                  />
                  <p className="tx-field-hint" id="tx-notes-hint">{editorSharingNote(record ?? base.record, { partner, freshness })}</p>
                  {remaining <= NOTES_WARN_AT && <p className="tx-field-hint" id="tx-notes-count" aria-live="polite">{remaining.toLocaleString('en-US')} characters left</p>}
                  {errors.notes && <p className="tx-field-error" id="tx-notes-error" role="alert"><AlertCircle size={15} aria-hidden="true" />{errors.notes}</p>}
                </div>
                {status}
                <div className="tx-actions">
                  <button type="submit" className="tx-button is-primary" disabled={busy || !recordsAvailable || !settled} aria-busy={busy ? 'true' : undefined}>{busy ? 'Saving…' : 'Save my reflection'}</button>
                  <Link href={homeDetailHref(home.id)} className="tx-button is-secondary">Not now</Link>
                </div>
              </form>
            )}

            {step === 'answers' && (
              <form onSubmit={saveAnswers} noValidate aria-labelledby="tx-answers-title">
                <p className="tx-notice is-info tx-saved-banner" role="status"><Check size={15} aria-hidden="true" /> Your reflection is saved.</p>
                <h1 id="tx-answers-title" className="tx-title" ref={headingRef} tabIndex={-1}>Did you find any answers?</h1>
                <p className="tx-lead">There were a few things we weren’t sure about before your visit. Tell us what you discovered to help refine your Match.</p>
                <p className="tx-field-hint">Your confirmed answers help personalize your Match. Anything you’re unsure about stays unchanged.</p>
                <ul role="list" className="tx-answers">
                  {answerItems.map((item) => {
                    const conflict = answerConflicts.find((entry) => entry.key === item.key);
                    return (
                    <li key={item.key}>
                      <fieldset className={`tx-answer${conflict ? ' is-conflict' : ''}`} disabled={answersState === 'saving'} aria-describedby={conflict ? `tx-answer-conflict-${item.key}` : undefined}>
                        <legend><span className="tx-answer-label">{item.label}</span><span className={`tx-tier is-${item.tier}`}>{TIER_LABEL[item.tier]}</span></legend>
                        <div className="tx-answer-options">
                          {ANSWER_OPTIONS.map((option) => {
                            const checked = answers[item.key] === option.value;
                            return (
                              <label key={option.label} className={`tx-answer-option${checked ? ' is-selected' : ''}`}>
                                <input type="radio" name={`answer-${item.key}`} checked={checked} onChange={() => setAnswers((current) => ({ ...current, [item.key]: option.value }))} />
                                <span>{checked && <Check size={14} strokeWidth={3} aria-hidden="true" />}{option.label}</span>
                              </label>
                            );
                          })}
                        </div>
                        {conflict && (
                          <div className="tx-answer-conflict" id={`tx-answer-conflict-${item.key}`} role="group" aria-label={`Choose an answer for ${item.label}`}>
                            <p>Saved as <strong>{answerLabel(conflict.saved)}</strong> in another tab or on another device while you were answering. Your answer here is <strong>{answerLabel(conflict.mine)}</strong>.</p>
                            <div className="tx-answer-conflict-actions">
                              <button type="button" className="tx-button is-secondary" onClick={() => resolveAnswerConflict(conflict, 'mine')}>Keep my answer</button>
                              <button type="button" className="tx-button is-secondary" onClick={() => resolveAnswerConflict(conflict, 'saved')}>Use the saved answer</button>
                            </div>
                          </div>
                        )}
                      </fieldset>
                    </li>
                    );
                  })}
                </ul>
                {answerConflicts.length > 0 && <p className="tx-notice is-info" role="status">Your other answers are saved. Choose which answer to keep{answerConflicts.length > 1 ? ' for each item above' : ' above'}, then save.</p>}
                {answersState === 'error' && (
                  <p className="tx-notice is-error" role="alert">Your answers weren’t saved. Your reflection is safe.
                    <button type="submit" className="tx-notice-action">Retry</button>
                  </p>
                )}
                <div className="tx-actions">
                  <button type="submit" className="tx-button is-primary" disabled={answersState === 'saving' || answerConflicts.length > 0} aria-busy={answersState === 'saving' ? 'true' : undefined}>{answersState === 'saving' ? 'Saving…' : 'Save my answers'}</button>
                  <button type="button" className="tx-button is-secondary" onClick={() => setStep('outcome')} disabled={answersState === 'saving'}>Skip for now</button>
                </div>
              </form>
            )}

            {step === 'outcome' && outcome && (
              <section aria-labelledby="tx-outcome-title">
                {outcome.message && <p className="tx-notice is-info" role="status">{outcome.message}</p>}
                <p className="tx-eyebrow">{feelingLabel(outcome.feeling)}</p>
                <h1 id="tx-outcome-title" className="tx-title" ref={headingRef} tabIndex={-1}>{OUTCOME_COPY[outcome.kind].title}</h1>
                {outcome.kind === 'positive' && <p className="tx-lead">{outcome.favoriteAdded ? 'We added it to your Favorites, with your reflection.' : outcome.favorite ? 'It’s in your Favorites, with your reflection.' : 'Your reflection is saved.'}</p>}
                {outcome.kind !== 'positive' && OUTCOME_COPY[outcome.kind].body && <p className="tx-lead">{OUTCOME_COPY[outcome.kind].body}</p>}
                {outcome.favoriteRemoved && <p className="tx-outcome-note">Removed from Favorites.</p>}
                {outcome.offerArchive && archiveState !== 'archived' && archiveState !== 'kept' && (
                  <div className="tx-archive-offer">
                    <p className="tx-section-title">Want to set it aside?</p>
                    <p className="tx-field-hint">Archiving only changes your list. Your co-buyer’s list stays as it is.</p>
                    {archiveState === 'error' && <p className="tx-notice is-error" role="alert">We couldn’t archive it. Try again.</p>}
                    <div className="tx-actions">
                      <button type="button" className="tx-button is-primary" onClick={archive} disabled={archiveState === 'saving'} aria-busy={archiveState === 'saving' ? 'true' : undefined}>{archiveState === 'saving' ? 'Archiving…' : 'Archive this home from your list'}</button>
                      <button type="button" className="tx-button is-secondary" onClick={() => setArchiveState('kept')} disabled={archiveState === 'saving'}>Keep in my homes for now</button>
                    </div>
                  </div>
                )}
                {archiveState === 'archived' && <p className="tx-notice is-info" role="status">Archived. It’s in your <Link href={touringViewHref('archived')} className="tx-inline-link">Archived list</Link>, with your reflection.</p>}
                {archiveState === 'kept' && <p className="tx-notice is-info" role="status">It stays in your homes, under Toured.</p>}
                <div className="tx-actions">
                  {outcome.kind === 'positive' && outcome.favorite && <Link href={touringViewHref('favorites')} className="tx-button is-primary">See my Favorites</Link>}
                  <Link href={homeDetailHref(home.id)} className="tx-button is-secondary">View my reflection</Link>
                  <Link href="/homes" className="tx-button is-secondary">Back to my homes</Link>
                </div>
              </section>
            )}
          </div>
        </div>
      </main>
      {revealOpen && match?.pct != null && (
        <MatchReveal match={match} completeness={matchCompleteness(match)} onClose={() => setRevealOpen(false)}
          onOpenBreakdown={() => { setRevealOpen(false); router.push(`/homes/${encodeURIComponent(home.id)}?section=match`); }} />
      )}
    </TouringRoot>
  );
}
