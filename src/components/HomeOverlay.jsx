'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight, Check, ChevronRight, Ellipsis, ImagePlus, Loader2, NotebookText, Pencil, SlidersHorizontal, X } from 'lucide-react';
import HomeFacts from '@/components/HomeFacts';
import HomeDestinations from '@/components/HomeDestinations';
import MatchFactEditors from '@/components/MatchFactEditors';
import { parsePhotoUrl } from '@/lib/photoFraming';
import MatchCriteria, { FACT_LINKS, criterionName } from '@/components/MatchCriteria';
import { recordListingAnswers, recordPresenceAnswers, savedListingAnswers } from '@/lib/listingTextAnswers';
import TourFeedback from '@/components/TourFeedback';
import { useFeatureFlag, useSearchHub } from '@/components/FeatureFlags';
import RealtorContributions from '@/components/RealtorContributions';
import PostTourModal from '@/components/PostTourModal';
import ArchiveConfirmModal from '@/components/ArchiveConfirmModal';
import HomeModal from '@/components/HomeModal';
import Sheet from '@/components/Sheet';
import { useNativePhone } from '@/lib/useNativePhone';
import MatchReveal from '@/components/MatchReveal';
import { useHomesWorkspace } from '@/components/HomesWorkspace';
import { isArchivedStatus } from '@/lib/constants';
import { computeMatch, matchFactualSummary, mustHaveStatus } from '@/lib/matching';
import { crossedRevealThreshold, matchCompleteness } from '@/lib/matchReveal';
import { answerableCriteriaKeys, criterionAnswerPatch, criterionResolution, inPersonAnswerPatch } from '@/lib/matchCriteria';
import { matchProgress, matchProgressLine, openCountByTier } from '@/lib/matchProgress';
import { homeFactContext } from '@/lib/homeFactCriteria';
import { searchIntentCapabilities } from '@/lib/searchIntent';
import { evaluateDestinations } from '@/lib/personalDestinations';
import { homeVocabulary } from '@/lib/homePresentation';
import { useCommuteObserver } from '@/lib/useCommuteObserver';
import { useHomeAutosave } from '@/lib/useHomeAutosave';
import { applyPostTourVerdict, archiveHome, restoreHome, toggleFavorite } from '@/lib/lifecycle';
import { createClient } from '@/lib/supabase/client';
import {
  EVIDENCE_BASIS_CHANGED, SHARED_FACT_CHANGED, SHARED_NOTE_FIELDS, SHARED_NOTES_CONFLICT, claimMatchReveal, saveHomePersonalAndShared, saveHomePersonalState, saveHomeSharedFields, sharedFieldChanges,
} from '@/lib/supabase/collaboration';
import { noteEntries } from '@/lib/homeDisplay';
import { refreshMyHomes } from '@/app/(app)/homes/actions';
import { withConfirmedSave } from '@/lib/confirmedHomeSaves';
import { SharedReflections, YourReflection } from '@/components/touring/YourReflection';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const PERSONAL_FIELDS = ['status', 'touredAt', 'isFavorite', 'reaction', 'rejectionReason', 'ratings', 'checks'];
const NOTE_LABELS = { notes: 'Notes', pros: 'Pros', cons: 'Cons' };
const pickNotes = (home) => Object.fromEntries(SHARED_NOTE_FIELDS.map((field) => [field, home?.[field] ?? '']));
const listJoin = (items) => (items.length < 3 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

// Shared Notes / Pros / Cons someone else changed while this buyer was
// editing: their version is shown, nothing is overwritten until they choose.
function NotesConflict({ conflict, onKeepMine, onUseTheirs }) {
  const fields = Object.keys(conflict);
  return <div className="flh-overlay-blocked flh-notes-conflict" role="alert">
    <p><strong>{listJoin(fields.map((field) => NOTE_LABELS[field]))} {fields.length === 1 ? 'was' : 'were'} changed by someone else in this search while you were editing.</strong> Your version is still on screen and hasn’t been saved.</p>
    {fields.map((field) => {
      const entries = noteEntries(conflict[field]);
      return <div className="flh-notes-conflict-theirs" key={field}><span>Their {NOTE_LABELS[field]}</span>{entries.length ? <ul>{entries.map((entry, i) => <li key={`${i}-${entry}`}>{entry}</li>)}</ul> : <em>Empty</em>}</div>;
    })}
    <div>
      <button type="button" className="hh-btn" onClick={onKeepMine}>Keep mine</button>
      <button type="button" className="hh-btn hh-btn-ghost" onClick={onUseTheirs}>Use theirs</button>
    </div>
  </div>;
}

function SaveState({ status, onRetry, conflict = false }) {
  // A notes conflict needs a choice (Keep mine / Use theirs), not a retry.
  if (conflict) return <span className="flh-overlay-save is-error" role="status"><AlertCircle size={14} aria-hidden="true" /> Notes not saved — choose a version</span>;
  if (status === 'saving') return <span className="flh-overlay-save is-saving" role="status"><Loader2 size={14} aria-hidden="true" /> Saving…</span>;
  if (status === 'error') return <span className="flh-overlay-save is-error" role="alert"><AlertCircle size={14} aria-hidden="true" /> Couldn’t save <button type="button" onClick={onRetry}>Retry</button></span>;
  if (status === 'saved') return <span className="flh-overlay-save is-saved" role="status"><Check size={14} aria-hidden="true" /> Saved</span>;
  return <span className="flh-overlay-save is-saved" role="status"><Check size={14} aria-hidden="true" /> Saved</span>;
}

// The home overlay: one continuous, autosaving workspace over My Homes —
// property, Home Facts, then Your Match — in a single scroll. Tour Feedback
// (reactions, notes, the post-tour survey) keeps its own view of the same
// overlay (?section=tour) so the research flow never turns into a survey.
// `reflection` (D2): set only when FLH_TOURING_EXPERIENCE and
// FLH_TOUR_REFLECTIONS are both on for an eligible participant. Then Tour
// Feedback shows Your reflection, the legacy take (PostTourModal,
// applyPostTourVerdict) is never offered, and Favorite can only be removed
// here. Without it, Tour Feedback is exactly as before.
export default function HomeOverlay({ serverHome: serverRead, coBuyerPerspective = null, realtorContributions = { notes: [], tours: [] }, section = 'facts', returnTo = '/homes', reflection = null }) {
  const hub = useSearchHub();
  const router = useRouter();
  const guidedPriorities = useFeatureFlag('guidedPriorities');
  const exploringFirst = useFeatureFlag('exploringFirst');
  // Where someone with no Match yet starts one.
  const start = exploringFirst ? { href: '/discovery', label: 'Start my Discovery' }
    : hub.isHomeProfile || !guidedPriorities ? { href: hub.href, label: 'Set your priorities' }
      : { href: '/search/explore', label: 'Explore My Priorities' };
  const workspace = useHomesWorkspace();
  const { priorities, commuteDestinations, sharedFactAwareness, isCollaborative, userId, searchId, updateHome, adoptServerHome, setBusy, openedFromBoard } = workspace;
  // A read restored from the client Router Cache (Back/Forward) can predate a
  // save made on the board since; that save is put back over it (issue 208).
  const serverHome = useMemo(() => withConfirmedSave(userId, serverRead) || serverRead, [userId, serverRead]);
  // The freshly read home replaces the board's copy (unless a save is mid-air).
  useEffect(() => { adoptServerHome(serverHome); }, [serverHome, adoptServerHome]);
  const home = workspace.homes.find((candidate) => candidate.id === serverHome.id) || serverHome;
  const homeRef = useRef(home);
  homeRef.current = home;

  const [view, setView] = useState(section === 'tour' ? 'tour' : 'research');
  // The iPhone shell at phone width gets the compact Home Details
  // (docs/home-details-mobile-refinement.md): a property profile with fact
  // cards, editors in sheets, actions in one menu and the Match Breakdown as
  // its own view. Every other surface keeps the layout below unchanged.
  const compact = useNativePhone();
  const [sheet, setSheet] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [closeBlocked, setCloseBlocked] = useState(false);
  const [reflecting, setReflecting] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [fullEditor, setFullEditor] = useState(false);
  const [revealOpen, setRevealOpen] = useState(false);
  // "Answer next" (phase 6): which open criterion Match Criteria should bring into view.
  const [revealRequest, setRevealRequest] = useState(null);
  const dialogRef = useRef(null);
  const scrollRef = useRef(null);
  const titleRef = useRef(null);
  const matchRef = useRef(null);
  const nestedOpen = reflecting || !!archiveTarget || fullEditor || revealOpen || !!sheet || menuOpen;
  const nestedRef = useRef(nestedOpen);
  nestedRef.current = nestedOpen;

  const applyLocal = useCallback((patch) => updateHome(serverHome.id, patch), [updateHome, serverHome.id]);
  // Shared Notes / Pros / Cons: the text this buyer last saw saved. A note write
  // succeeds only if the saved text is still that (saveHomeSharedFields'
  // `expected`); otherwise the conflict is shown and nothing is overwritten.
  // Every other shared fact keeps its column-level write.
  const notesSeen = useRef(null);
  if (notesSeen.current === null) notesSeen.current = pickNotes(serverHome);
  const [notesConflict, setNotesConflict] = useState(null);
  // Bumped by "Use theirs": Tour Feedback's notes editor (which keeps its own
  // draft of all three fields) starts over from the saved text, so a later
  // Save can't push the older draft back over their version.
  const [notesEditorKey, setNotesEditorKey] = useState(0);
  const writeShared = async (patch) => {
    const noteFields = SHARED_NOTE_FIELDS.filter((field) => field in patch);
    const other = Object.fromEntries(Object.entries(patch).filter(([field]) => !noteFields.includes(field)));
    if (Object.keys(other).length) {
      const saved = await saveHomeSharedFields(createClient(), serverHome.id, other, { userId });
      // The recorded author of what just changed (homes.listing_import attribution).
      if (saved?.listing_import) applyLocal({ listingImport: saved.listing_import });
    }
    if (!noteFields.length) return;
    const notes = Object.fromEntries(noteFields.map((field) => [field, patch[field] ?? '']));
    try {
      await saveHomeSharedFields(createClient(), serverHome.id, notes, { expected: Object.fromEntries(noteFields.map((field) => [field, notesSeen.current[field]])) });
    } catch (error) {
      if (error?.code === SHARED_NOTES_CONFLICT) setNotesConflict((current) => ({ ...current, ...error.current }));
      throw error;
    }
    Object.assign(notesSeen.current, notes);
    setNotesConflict((current) => {
      if (!current) return current;
      const rest = Object.fromEntries(Object.entries(current).filter(([field]) => !noteFields.includes(field)));
      return Object.keys(rest).length ? rest : null;
    });
  };
  const autosave = useHomeAutosave({
    home,
    applyLocal,
    writeShared,
    writePersonal: (snapshot) => saveHomePersonalState(createClient(), snapshot, userId, searchId),
    onBusyChange: (busy) => setBusy(serverHome.id, busy),
  });
  const savePhotoFrame = useCallback(async (photoUrl, expectedUrl) => {
    if (!parsePhotoUrl(expectedUrl).editable || parsePhotoUrl(photoUrl).source !== parsePhotoUrl(expectedUrl).source) throw new Error('Only the existing uploaded photo can be positioned.');
    if (!(await autosave.settle())) throw new Error('Finish pending changes first.');
    if (homeRef.current.photoUrl !== expectedUrl) { const error = new Error('Photo changed.'); error.code = 'FLH_PHOTO_CHANGED'; throw error; }
    setBusy(serverHome.id, true);
    try {
      // Reuse the existing column/version guarded write. A concurrent photo
      // replacement or framing edit is a conflict, never resurrected/deleted.
      await saveHomeSharedFields(createClient(), serverHome.id, { photoUrl }, { expected: { photoUrl: expectedUrl } });
      applyLocal({ photoUrl });
      await refreshMyHomes().catch(() => {});
    } finally { setBusy(serverHome.id, false); }
  }, [autosave.settle, applyLocal, serverHome.id, setBusy]);
  // Package 5b: a member's choice between sources, or their confirmation of an
  // offered fact. Written at once (not queued), with its recorded action, and
  // only if the facts they saw are still what is saved (`unchanged`); otherwise
  // SharedFactChangedError, and the open home takes the newer values.
  const chooseShared = useCallback(async (patch, { actions = {}, unchanged = null, basis = null } = {}) => {
    if (!(await autosave.settle())) throw new Error('Finish pending changes first.');
    setBusy(serverHome.id, true);
    try {
      const saved = await saveHomeSharedFields(createClient(), serverHome.id, patch, { userId, actions, unchanged, basis });
      applyLocal({ ...patch, ...(saved?.listing_import ? { listingImport: saved.listing_import } : {}) });
      refreshMyHomes().catch(() => {});
    } catch (error) {
      // A stale view: show the values (or the property and evidence) saved now.
      if ((error?.code === SHARED_FACT_CHANGED || error?.code === EVIDENCE_BASIS_CHANGED) && error.current) applyLocal(error.current);
      throw error;
    } finally { setBusy(serverHome.id, false); }
  }, [autosave.settle, applyLocal, serverHome.id, setBusy, userId]);
  const editor = useMemo(() => ({ saveShared: autosave.saveShared, chooseShared, savePhotoFrame, registerDraft: autosave.registerDraft, failed: autosave.failed, settle: autosave.settle }), [autosave.saveShared, chooseShared, savePhotoFrame, autosave.registerDraft, autosave.failed, autosave.settle]);

  // Match Reveal (docs/match-reveal.md). The baseline is this buyer's
  // completeness on the persisted home as read from the server — on open and on
  // every fresh read — so opening a home, another buyer's edits or background
  // data never trigger it. Only this buyer's own save, once persisted, that
  // takes it from locked to unlocked may claim the one-time reveal; the claim
  // (once per buyer and home, server-side) must succeed before it shows.
  const revealBaseline = useRef(null);
  const prioritiesRef = useRef(priorities);
  prioritiesRef.current = priorities;
  useEffect(() => { revealBaseline.current = matchCompleteness(computeMatch(serverHome, prioritiesRef.current)); }, [serverHome]);
  const considerReveal = useCallback((persisted) => {
    const after = matchCompleteness(computeMatch(persisted, prioritiesRef.current));
    const crossed = crossedRevealThreshold(revealBaseline.current, after);
    revealBaseline.current = after;
    if (!crossed) return;
    // One token per crossing: a retry after a lost response is the same claim.
    claimMatchReveal(createClient(), persisted.id, { token: crypto.randomUUID() }).then((claimed) => { if (claimed) setRevealOpen(true); });
  }, []);
  // 'saved' = every queued write has succeeded and nothing is pending, so the
  // local home is exactly what was persisted. savedVersion makes this run once
  // per completed save, even if 'saving' and 'saved' render together.
  useEffect(() => { if (autosave.status === 'saved') considerReveal(homeRef.current); }, [autosave.status, autosave.savedVersion, considerReveal]);
  // A fresh server read is what this buyer has now seen, unless their own
  // edits are still unsaved (then they keep the text they started from).
  // Runs on a new server read only (never on re-render: that would put an
  // older read back over text this buyer has since saved).
  const hasUnsavedRef = useRef(autosave.hasUnsaved);
  hasUnsavedRef.current = autosave.hasUnsaved;
  const seenServerHome = useRef(serverHome);
  useEffect(() => {
    if (seenServerHome.current === serverHome) return;
    seenServerHome.current = serverHome;
    if (!hasUnsavedRef.current()) notesSeen.current = pickNotes(serverHome);
  }, [serverHome]);
  const keepMyNotes = () => {
    Object.assign(notesSeen.current, notesConflict);
    setNotesConflict(null);
    setCloseBlocked(false);
    autosave.retry();
  };
  const takeTheirNotes = () => {
    Object.assign(notesSeen.current, notesConflict);
    const theirs = notesConflict;
    setNotesConflict(null);
    setCloseBlocked(false);
    autosave.saveShared(theirs);
    autosave.retry();
    setNotesEditorKey((key) => key + 1);
  };

  const { setRef, getState } = useCommuteObserver(home, commuteDestinations);
  const match = computeMatch(home, priorities, evaluateDestinations(commuteDestinations, getState));
  const summary = matchFactualSummary(match);
  // Which of THIS buyer's priorities are still open (display only; docs/add-home-v3-phase6-ux-audit.md).
  const progress = match ? matchProgress(match, { answerable: answerableCriteriaKeys(priorities), factKeys: Object.keys(FACT_LINKS) }) : null;
  const progressLine = matchProgressLine(progress, match?.pct ?? null);
  const unanswered = (match?.allSelected || []).filter((item) => !item.evaluated);
  const mustStatus = mustHaveStatus(match);
  const unansweredMust = mustStatus.unknown;
  const priorityFields = [...new Set(unanswered.map((item) => FACT_LINKS[item.key]?.[0] || criterionResolution(home, item.key, priorities.searchType, homeFactContext(priorities)).link?.[0]).filter(Boolean))];
  const vocabulary = homeVocabulary(priorities);
  const usesFullEditor = vocabulary.apartment || searchIntentCapabilities(priorities.searchType).showsRentalFacts;
  const homePath = `/homes/${encodeURIComponent(home.id)}`;
  // Possible answers from listing text pasted when the home was added, read back
  // from the saved snapshot for THIS buyer's own unanswered criteria. Never written.
  // Pasted listing text speaks first; a county record (phase 3) only adds criteria it doesn't cover.
  const pastedAnswers = savedListingAnswers(home.listingImport, priorities, home.checks, { address: home.address });
  // Package 5b: the property record's answers are read only for this home's
  // property, and garage presence / first-floor primary join them (per member).
  const recordAnswers = [...recordListingAnswers(home.listingImport, priorities, home.checks, { address: home.address }), ...recordPresenceAnswers(home, priorities, home.checks)];
  const listingAnswers = [...pastedAnswers, ...recordAnswers.filter((item) => !pastedAnswers.some((pasted) => pasted.key === item.key))];

  // Any change that may touch both shared facts and this buyer's own state
  // (a post-tour verdict appends a shared note; archiving is personal).
  const applyChange = useCallback((next) => {
    const current = homeRef.current;
    const shared = sharedFieldChanges(next, current);
    const personal = Object.fromEntries(PERSONAL_FIELDS.filter((field) => JSON.stringify(next[field] ?? null) !== JSON.stringify(current[field] ?? null)).map((field) => [field, next[field]]));
    if (Object.keys(shared).length) autosave.saveShared(shared);
    if (Object.keys(personal).length) autosave.savePersonal(personal);
  }, [autosave]);
  const applyAndConfirm = useCallback(async (next) => {
    applyChange(next);
    if (!(await autosave.settle())) throw new Error('Not saved');
  }, [applyChange, autosave]);

  const answerCriterion = (item, next) => {
    const patch = criterionAnswerPatch(homeRef.current, item.key, next, priorities.searchType);
    if (patch.shared) autosave.saveShared(patch.shared); else autosave.savePersonal(patch.personal);
  };
  // Package 5c: the ordered confirmation queue in Home Facts gets this
  // member's own suggestions and the same answer path as Match (their checks).
  const confirmations = { listingAnswers, onAnswerCriterion: (key, next) => answerCriterion({ key }, next) };

  const leave = useCallback(() => {
    if (openedFromBoard.current) { openedFromBoard.current = false; router.back(); }
    else router.push(returnTo, { scroll: false });
  }, [openedFromBoard, router, returnTo]);

  // Close never discards an edit: typed text is committed, every queued save
  // finishes, and a failed save stops here with Retry / Close anyway.
  const close = useCallback(async ({ force = false } = {}) => {
    if (closing && !force) return;
    setClosing(true);
    const ok = force || await autosave.settle();
    if (!ok) { setCloseBlocked(true); setClosing(false); return; }
    // Saved changes: rebuild the client Router Cache so no page restored later
    // by Back/Forward shows this home as it was (see refreshMyHomes).
    if (autosave.savedCount() > 0) {
      await refreshMyHomes().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    leave();
  }, [closing, autosave, leave]);
  const closeRef = useRef(close);
  closeRef.current = close;

  // Switching views is client-only and keeps the same history entry (Back
  // always closes the overlay). The URL still says which view is open, so a
  // reload or a shared link returns to it. A router navigation here would
  // remount the page segment (search params are part of its key) and lose the
  // overlay's autosave state, so this uses the history API, which Next.js syncs.
  const showView = (next) => {
    setView(next);
    const url = new URL(window.location.href);
    url.searchParams.delete('added');
    if (next === 'tour' || next === 'match') url.searchParams.set('section', next); else url.searchParams.delete('section');
    window.history.replaceState(null, '', `${url.pathname}${url.search}`);
    requestAnimationFrame(() => { scrollRef.current?.scrollTo?.({ top: 0 }); titleRef.current?.focus({ preventScroll: true }); });
  };

  // Compact only: back to Home Details with the editor sheet open on that
  // field (HomeFacts focuses it once the sheet is up).
  const openFactSheet = (fieldId) => {
    if (view !== 'research') {
      setView('research');
      const url = new URL(window.location.href);
      url.searchParams.delete('section');
      window.history.replaceState(null, '', `${url.pathname}${url.search}`);
    }
    setMenuOpen(false);
    setSheet({ name: 'facts', field: fieldId });
  };
  // Leaving the phone layout (an iPhone turned to landscape is wider than
  // 700px) closes compact-only sheets; their drafts commit as they unmount.
  useEffect(() => { if (!compact) { setSheet(null); setMenuOpen(false); } }, [compact]);
  // ?section=match: the compact layout opens the Match Breakdown view itself.
  const matchLinkHandled = useRef(false);
  useEffect(() => {
    if (!compact || matchLinkHandled.current) return;
    matchLinkHandled.current = true;
    if (section === 'match') showView('match');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compact]);

  const openFact = (fieldId) => {
    const node = document.getElementById(fieldId);
    // Compact: Home Facts editors live in a sheet on the Home Details view.
    if (compact && !node) { openFactSheet(fieldId); return; }
    if (!node) return;
    // A linked fact can be inside a collapsed category. Reveal its ancestors
    // before scrolling/focusing; do not write or infer an answer.
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
    node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    node.focus({ preventScroll: true });
  };

  // Focus, Escape, the focus trap, and page scroll lock.
  useEffect(() => {
    const previouslyFocused = document.activeElement;
    titleRef.current?.focus({ preventScroll: true });
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = 'hidden';
    const onKeyDown = (event) => {
      if (nestedRef.current) return;
      if (event.key === 'Escape') {
        if (event.defaultPrevented) return;
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const items = [...dialogRef.current.querySelectorAll(FOCUSABLE)].filter((node) => node.offsetParent !== null || node === document.activeElement);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (!dialogRef.current.contains(document.activeElement)) { event.preventDefault(); first.focus(); return; }
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      root.style.overflow = previousOverflow;
      if (previouslyFocused && document.contains(previouslyFocused)) previouslyFocused.focus?.({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ?section=match (older links) lands on Your Match, then the URL settles on
  // the overlay's own address; ?added= from older Add Home builds is dropped.
  useEffect(() => {
    if (section === 'match') requestAnimationFrame(goToMatch);
    const url = new URL(window.location.href);
    if (url.searchParams.has('added') || url.searchParams.get('section') === 'match' || url.searchParams.get('section') === 'facts') {
      url.searchParams.delete('added');
      if (url.searchParams.get('section') !== 'tour') url.searchParams.delete('section');
      window.history.replaceState(null, '', `${url.pathname}${url.search}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tourHref = `${homePath}?section=tour`;

  // One quiet way from the top of the home to Your Match (on a phone it starts
  // well below the first screen), and one next step inside it. Neither answers
  // anything: they only bring the buyer to the control.
  const goToMatch = () => {
    if (compact) { showView('match'); return; }
    const target = matchRef.current;
    const scroller = scrollRef.current;
    if (!target || !scroller) return;
    // Scroll only this dialog: scrollIntoView can also move the locked page
    // behind it, leaving the heading above the visible scroll surface.
    const top = scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    scroller.scrollTo({ top, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    target.focus({ preventScroll: true });
  };
  const answerNext = () => {
    const next = progress?.next;
    if (!next) return;
    if (next.how === 'fact') openFact(FACT_LINKS[next.key][0]);
    else setRevealRequest({ key: next.key, at: Date.now() });
  };
  // Score and completeness are said apart: "100% on 4 known priorities", then
  // "3 unanswered". The % is computeMatch's own, unchanged.
  const matchOverview = <section className="flh-match-overview" aria-labelledby="flh-match-overview-title">
    <div className="flh-match-overview-heading">
      <h2 id="flh-match-overview-title" className="hh-serif">Your Match</h2>
      <strong className="flh-match-overview-score">{match?.pct != null ? `${match.pct}%` : 'No % yet'}</strong>
    </div>
    <p>{progress?.known ? `Based on ${progress.known} known ${progress.known === 1 ? 'priority' : 'priorities'}.` : 'Your Match starts with known details and your own priorities.'} Unknown never counts as No.</p>
    {unansweredMust > 0 && <p className="flh-match-overview-open"><strong>{unansweredMust} unanswered Must-Have{unansweredMust === 1 ? '' : 's'}</strong> · not yet confirmed</p>}
    {summary?.mustClause && (!unansweredMust || mustStatus.missed > 0) && <p>{summary.mustClause}.</p>}
    <div className="flh-match-overview-actions">
      {match && <button type="button" className="flh-match-jump" onClick={goToMatch}>View Match Details <ArrowDown size={14} aria-hidden="true" /></button>}

    </div>
  </section>;

  // Compact Your Match: the buyer's own computeMatch %, what it rests on
  // (known · unanswered, from matchProgress), a Must-Have line only when one
  // is open or missed, and one way into the breakdown. Unknown is never No.
  const openCount = progress?.open.length || 0;
  const compactBasis = progress?.known
    ? `Based on ${progress.known} known ${progress.known === 1 ? 'priority' : 'priorities'}${openCount ? ` · ${openCount} unanswered` : ''}`
    : match ? 'Add a few details to see your %.' : null;
  const compactMatch = <section className="flh-hd-match" aria-labelledby="flh-hd-match-title">
    <h2 id="flh-hd-match-title" className="flh-hd-eyebrow">Your Match</h2>
    <p className={`flh-hd-match-score${match?.pct != null ? '' : ' is-unknown'}`}>{match?.pct != null ? `${match.pct}%` : 'No % yet'}</p>
    {compactBasis && <p className="flh-hd-match-basis">{compactBasis}</p>}
    {unansweredMust > 0 && <p className="flh-hd-match-must"><strong>{unansweredMust} Must-Have{unansweredMust === 1 ? '' : 's'}</strong> not yet confirmed</p>}
    {summary?.mustClause && !unansweredMust && mustStatus.missed > 0 && <p className="flh-hd-match-must">{summary.mustClause}.</p>}
    {match
      ? <button type="button" className="flh-hd-match-open" onClick={goToMatch}><span>Explore your Match</span><ChevronRight size={18} aria-hidden="true" /></button>
      : <a className="flh-hd-match-open" href={start.href}><span>{start.label}</span><ChevronRight size={18} aria-hidden="true" /></a>}
  </section>;
  const shownView = !compact && view === 'match' ? 'research' : view;
  const viewTitle = shownView === 'tour' ? 'Tour Feedback' : shownView === 'match' ? 'Match Breakdown' : compact ? 'Home Details' : 'Home details';
  const menuItem = (icon, label, onClick) => <li><button type="button" onClick={() => { setMenuOpen(false); onClick(); }}>{icon}<span>{label}</span><ChevronRight size={16} aria-hidden="true" /></button></li>;

  const matchSection = <section className="flh-overlay-match" aria-labelledby="flh-match-title" ref={matchRef} tabIndex={-1}>
            <header className={`flh-hf2-section-head${compact ? ' sr-only' : ''}`}>
              <h2 id="flh-match-title" className="flh-overlay-heading">Match Breakdown</h2>

            </header>
            <p className="flh-overlay-match-lead">{progressLine || 'Unknown isn’t No. Fact-based results update from Home Facts.'}</p>
            {progress?.next && <button type="button" className="flh-match-next" onClick={answerNext}>
              {progress.next.how === 'fact' ? 'Fill in next' : 'Answer next'}: <b>{criterionName(progress.next)}</b> <ArrowRight size={14} aria-hidden="true" />
            </button>}
            {summary?.mustClause && <p className="flh-overlay-match-context">{summary.mustClause}.{summary.importantSentence ? ` ${summary.importantSentence}` : ''}</p>}
            {coBuyerPerspective?.match?.pct != null && <p className="flh-overlay-match-context">Your co-buyer’s Match: <strong>{coBuyerPerspective.match.pct}%</strong>, from their own priorities and answers.</p>}
            {isCollaborative && <p className="flh-overlay-match-lead">Your answers here are yours alone. Home Facts are shared with everyone in this search.</p>}
            <MatchFactEditors home={home} match={match} editor={editor} />
            {match ? <MatchCriteria home={home} priorities={priorities} match={match} onAnswer={answerCriterion} onOpenFact={openFact} tourHref={tourHref} listingAnswers={listingAnswers} openByTier={openCountByTier(progress)} revealRequest={revealRequest} />
              : guidedPriorities
                // Milestone 2 (FLH_ONBOARDING_V3): point to the walkthrough. Flag off: unchanged.
                ? <p className="flh-overlay-match-context">No Match yet—it starts once you tell FLH what matters. <a href={start.href}>{start.label}</a>.</p>
                : <p className="flh-overlay-match-context">No priorities are set for this search yet. <a href={hub.href}>Set them in {hub.name}</a>.</p>}
          </section>;

  return <div className="flh-overlay-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !nestedOpen) close(); }}>
    <div ref={(node) => { dialogRef.current = node; setRef(node); }} className={`flh-overlay${compact ? ' is-compact' : ''}`} role="dialog" aria-modal="true" aria-labelledby="flh-overlay-title">
      {compact ? <header className="flh-overlay-bar flh-hd-bar">
        <button type="button" className="flh-hd-bar-button" onClick={() => (shownView === 'research' ? close() : showView('research'))} disabled={closing} aria-label={shownView === 'research' ? 'Back to My Homes' : 'Back to Home details'}>
          {closing ? <Loader2 size={20} aria-hidden="true" className="flh-hd-spin" /> : <ArrowLeft size={20} aria-hidden="true" />}
        </button>
        <div className="flh-hd-bar-title">
          <h1 id="flh-overlay-title" ref={titleRef} tabIndex={-1}>{viewTitle}</h1>
          <span className={`flh-hd-bar-status is-${notesConflict ? 'error' : autosave.status}`} role="status">
            {notesConflict ? 'Notes not saved' : autosave.status === 'saving' ? 'Saving…' : autosave.status === 'error' ? 'Couldn’t save' : autosave.savedCount() > 0 ? 'Saved' : ''}
          </span>
        </div>
        {shownView === 'research'
          ? <button type="button" className="flh-hd-bar-button" onClick={() => setMenuOpen(true)} aria-haspopup="dialog" aria-label="More options for this home"><Ellipsis size={22} aria-hidden="true" /></button>
          : <span className="flh-hd-bar-spacer" aria-hidden="true" />}
      </header> : <header className="flh-overlay-bar">
        <div className="flh-overlay-bar-title">
          {view === 'tour' && <button type="button" className="flh-overlay-back" onClick={() => showView('research')}><ArrowLeft size={15} aria-hidden="true" /> Home details</button>}
          <h1 id="flh-overlay-title" ref={titleRef} tabIndex={-1}>{view === 'tour' ? 'Tour Feedback' : 'Home details'}</h1>

        </div>
        <div className="flh-overlay-bar-actions">
          <SaveState status={autosave.status} onRetry={autosave.retry} conflict={!!notesConflict} />
          <button type="button" className="flh-overlay-close" onClick={() => close()} disabled={closing}>{closing ? 'Saving…' : 'Close'} <X size={15} aria-hidden="true" /></button>
        </div>
      </header>}

      {notesConflict && <NotesConflict conflict={notesConflict} onKeepMine={keepMyNotes} onUseTheirs={takeTheirNotes} />}
      {compact && autosave.status === 'error' && !closeBlocked && !notesConflict && <div className="flh-overlay-blocked" role="alert">
        <p><strong>A change couldn’t be saved.</strong> It’s still on screen.</p>
        <div><button type="button" className="hh-btn" onClick={autosave.retry}>Retry</button></div>
      </div>}
      {closeBlocked && !notesConflict && <div className="flh-overlay-blocked" role="alert">
        <p><strong>Some changes couldn’t be saved.</strong> They’re still on screen. Check your connection and try again.</p>
        <div>
          <button type="button" className="hh-btn" onClick={() => { setCloseBlocked(false); autosave.retry(); }}>Retry</button>
          <button type="button" className="hh-btn hh-btn-ghost" onClick={() => { setCloseBlocked(false); close({ force: true }); }}>Close without saving them</button>
        </div>
      </div>}

      <div className="flh-overlay-scroll" ref={scrollRef}>
        {compact && shownView === 'research' ? <><HomeFacts compact home={home} priorities={priorities} vocabulary={vocabulary} editor={editor} userId={userId} isCollaborative={isCollaborative}
          onEditAll={usesFullEditor ? () => { setSheet(null); setFullEditor(true); } : null} matchOverview={compactMatch} priorityFields={priorityFields}
          sheet={sheet} onSheet={setSheet} onOpenTour={() => showView('tour')} confirmations={confirmations} />
          <HomeDestinations destinations={commuteDestinations} getState={getState} /></>
        : compact && shownView === 'match' ? <div className="flh-hd-match-view">{matchSection}</div>
        : shownView === 'research' ? <>
          <HomeFacts home={home} priorities={priorities} vocabulary={vocabulary} editor={editor} userId={userId} isCollaborative={isCollaborative} onEditAll={usesFullEditor ? () => setFullEditor(true) : null} matchOverview={matchOverview} priorityFields={priorityFields} confirmations={confirmations} />
          {/* Package 6: this buyer's own places, evaluated automatically once
              the home's address is established. */}
          <HomeDestinations destinations={commuteDestinations} getState={getState} />

          {matchSection}

          <footer className="flh-overlay-foot">

            <button type="button" className="flh-overlay-tour-link" onClick={() => showView('tour')}><NotebookText size={15} aria-hidden="true" /> Tour feedback &amp; notes</button>
          </footer>
        </> : <div className="flh-overlay-tour">
          {/* Tour Feedback, unchanged: reactions, survey, notes, in-person
              criteria and the Realtor's context. */}
          <TourFeedback
            home={home} match={match} vocabulary={vocabulary} isCollaborative={isCollaborative} coBuyerPerspective={coBuyerPerspective}
            saveError={autosave.status === 'error' ? 'Couldn’t save that change. Try again.' : ''} onRetry={autosave.retry}
            onRecordTake={reflection ? null : () => setReflecting(true)}
            onToggleWantToTour={() => autosave.savePersonal({ status: home.status === 'Want to Tour' ? 'Saved' : 'Want to Tour' })}
            onToggleFavorite={reflection ? null : () => applyChange({ ...home, ...toggleFavorite(home) })}
            onRemoveFavorite={() => { if (homeRef.current.isFavorite) autosave.savePersonal({ isFavorite: false }); }}
            reflectionsOn={Boolean(reflection)}
            reflectionSlot={reflection && <>
              <YourReflection home={home} initialRecord={reflection.record} available={reflection.available} renderId={reflection.renderId} userId={userId} searchId={reflection.searchId} partner={reflection.partner} />
              {reflection.partner && <SharedReflections searchId={reflection.searchId} homeId={home.id} userId={userId} partnerUserId={reflection.partner.userId} />}
            </>}
            onArchive={() => setArchiveTarget(home)}
            onRestore={() => applyChange({ ...home, ...restoreHome(home) })}
            onSaveNotes={(draft) => applyAndConfirm({ ...homeRef.current, ...draft })} notesEditorKey={notesEditorKey}
            onAnswerInPerson={(item, next) => autosave.savePersonal(inPersonAnswerPatch(homeRef.current, item.key, next))}
          >
            <RealtorContributions searchId={searchId} homeId={home.id} contributions={realtorContributions} viewerId={userId} realtorView={false} archived={isArchivedStatus(home.status)} />
          </TourFeedback>
        </div>}
      </div>

      {compact && <Sheet open={menuOpen} onClose={() => setMenuOpen(false)} title="This home" size="compact" className="flh-hd-menu">
        <ul className="hh-native-context-links">
          {match && menuItem(<SlidersHorizontal size={18} aria-hidden="true" />, 'Match Breakdown', goToMatch)}
          {menuItem(<Pencil size={18} aria-hidden="true" />, 'Edit Home Facts', () => setSheet({ name: 'facts' }))}
          {menuItem(<NotebookText size={18} aria-hidden="true" />, 'Tour feedback', () => showView('tour'))}
          {menuItem(<ImagePlus size={18} aria-hidden="true" />, home.photoUrl ? 'Change photo' : 'Add photo', () => setSheet({ name: 'photo' }))}
          {usesFullEditor && menuItem(<Pencil size={18} aria-hidden="true" />, `More ${vocabulary.singularLower} details`, () => setFullEditor(true))}
          {home.listingUrl && <li><a href={home.listingUrl} target="_blank" rel="noreferrer" onClick={() => setMenuOpen(false)}><ArrowUpRight size={18} aria-hidden="true" /><span>View original listing<span className="sr-only"> (opens in a new tab)</span></span></a></li>}
        </ul>
      </Sheet>}
      {reflecting && !reflection && <PostTourModal home={home} priorities={priorities} isCollaborative={isCollaborative} onVerdict={(current, verdict, patch) => applyAndConfirm(applyPostTourVerdict(current, verdict, patch))} onClose={() => setReflecting(false)} />}
      {archiveTarget && <ArchiveConfirmModal home={archiveTarget} onCancel={() => setArchiveTarget(null)} onConfirm={(reason) => { applyChange(archiveHome(homeRef.current, reason)); setArchiveTarget(null); }} />}
      {/* Apartments and rentals keep the full editor for the details Home Facts doesn't cover. */}
      {fullEditor && <HomeModal presentation="detail-panel" initial={home} priorities={priorities} sharedFactAwareness={sharedFactAwareness} isCollaborative={isCollaborative} userId={userId}
        onSave={async (next) => { const saved = await saveHomePersonalAndShared(createClient(), next, userId, searchId); updateHome(home.id, saved); setFullEditor(false); considerReveal(saved); return saved; }}
        onClose={() => setFullEditor(false)} onWantToTour={() => autosave.savePersonal({ status: 'Want to Tour' })} onArchiveRequest={(target) => { setFullEditor(false); setArchiveTarget(target); }} />}
      {revealOpen && match?.pct != null && <MatchReveal match={match} completeness={matchCompleteness(match)}
        onClose={() => setRevealOpen(false)}
        onOpenBreakdown={() => { setRevealOpen(false); requestAnimationFrame(goToMatch); }} />}
    </div>
  </div>;
}
