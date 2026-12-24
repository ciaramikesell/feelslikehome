'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  LoadingFields, Masthead, NavFooter, NdButton, NdRoot, Notice, QuestionShell, SaveStatus,
} from '@/components/neighborhood-desk/NeighborhoodDesk';
import HomeCollection from '@/components/neighborhood-desk/HomeCollection';
import { AddInline } from '@/components/neighborhood-desk/Cards';
import WelcomeScreen from '@/components/discovery/WelcomeScreen';
import SearchEssentialsScreen from '@/components/discovery/SearchEssentialsScreen';
import NeighborhoodScreen from '@/components/discovery/NeighborhoodScreen';
import FeatureStepScreen, { customFeatureOutcome, draftErrorMessage } from '@/components/discovery/FeatureStepScreen';
import FinalReviewScreen, { ConfirmedScreen, ConflictChoice } from '@/components/discovery/FinalReviewScreen';
import { useDiscoveryDraft } from '@/components/discovery/useDiscoveryDraft';
import { DESKTOP_QUERY, useMediaQuery } from '@/components/discovery/useMediaQuery';
import {
  addCustomFeature, homeCollectionView, moveCollectionItem, removeCollectionItem, setDiscoveryStep, undoCollectionRemoval,
} from '@/lib/homeDiscoveryDraft';
import {
  DISCOVERY_COMPLETION, DISCOVERY_CONFIRMED_PARAM, DISCOVERY_HANDOFF_PATH, WELCOME, collectionSummary, discoveryHref, discoveryProgress, isDiscoveryStep, nextDiscoveryStep,
  parseDiscoveryStep, previousDiscoveryStep,
} from '@/lib/homeDiscoveryFlow';
import { CONFIRMATION_OUTCOMES, NEWER_DRAFT, runDiscoveryConfirmation } from '@/lib/homeDiscoveryConfirmation';

const PRIVATE_NOTE = 'Private draft · Active Match results stay unchanged until confirmation.';
const LEVEL_TITLES = { must: 'Must Have', important: 'Important', nice: 'Nice to Have' };
const REVEAL = 'reveal';

// Approved titles and leads, per step.
const STEP_COPY = {
  1: { title: 'Set your search essentials.', lead: 'Fill in what you know. Leave anything open if you’re still deciding.' },
  2: { title: 'Where could you see yourself living?', lead: 'Picture the area around your home. Pick more than one, or leave it open.' },
  3: { title: 'How do you like to live?', lead: 'Choose the spaces and details you’d enjoy at home.' },
  4: { title: 'Make it work for you.', lead: 'Think about the spaces and features that would make everyday life a little easier.' },
  5: { title: 'It’s the little things.', lead: 'Choose the outdoor spaces and details you’d love at home.' },
  6: { title: 'Your home is taking shape.', lead: 'Review what you’ve chosen. Change anything you like, or keep it just as it is.' },
};

// Shown when a step change (or the confirmation) was stopped because the draft
// could not be saved. Try again saves and, once that succeeds, carries on.
function SaveBlocked({ direction, busy, onRetry }) {
  const goal = { back: ' to save and go back', forward: ' to save and continue', reveal: ' to save and reveal your Home Profile' }[direction];
  return (
    <div className="nd-save-blocked" role="alert">
      <p>
        <strong>We couldn’t save your latest change, so you’re still on this step.</strong>
        {' '}Your answers are still here. Check your connection, then try again{goal}.
      </p>
      <NdButton variant="secondary" onClick={onRetry} busy={busy}>Try again</NdButton>
    </div>
  );
}

// A later version of the app holds this draft (an old tab, say). Nothing here
// may open or change it.
function NewerVersion({ lostChange, titleRef, onLeave }) {
  return (
    <QuestionShell title="Refresh to keep going." lead="Your Home Discovery was saved by a newer version of Feels Like Home, so this page can’t open it." titleRef={titleRef}>
      <Notice tone="info" role="alert">
        Your saved answers are safe, and Match still uses your confirmed preferences.
        {lostChange && ' Anything you just changed on this page wasn’t saved.'}
      </Notice>
      <p>If you still see this after refreshing, try again later.</p>
      <p>
        <NdButton onClick={() => window.location.reload()}>Refresh</NdButton>{' '}
        <NdButton variant="secondary" onClick={onLeave}>Go to your homes</NdButton>
      </p>
    </QuestionShell>
  );
}

// Home Discovery: the Welcome and the six numbered steps on one route. The
// step lives in the URL (?step=N) so Back/Forward and refresh behave; the
// draft is opened only once the buyer starts (or returns to) a step.
export default function HomeDiscovery({
  services, role = 'owner', invitedBy = null, initialChoice = null, onboardingComplete = true, basePath: basePathProp,
}) {
  const router = useRouter();
  const pathname = usePathname();
  const basePath = basePathProp || pathname;
  const searchParams = useSearchParams();
  const extra = useMemo(() => {
    // Keep any other query (the preview's fixture switches) across steps.
    const params = new URLSearchParams(searchParams?.toString() || '');
    params.delete('step');
    params.delete(DISCOVERY_CONFIRMED_PARAM);
    return params.toString();
  }, [searchParams]);
  const confirmedView = searchParams?.get(DISCOVERY_CONFIRMED_PARAM) === '1';
  const step = parseDiscoveryStep(searchParams?.get('step') ?? undefined);
  const isCoBuyer = role === 'co_buyer';
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const discovery = useDiscoveryDraft(services);
  const { draft, status, apply, flush, open, adopt, reload } = discovery;
  const titleRef = useRef(null);
  const [busy, setBusy] = useState(null);
  const [welcomeError, setWelcomeError] = useState(null);

  const hrefFor = useCallback((target) => {
    const href = target === DISCOVERY_CONFIRMED_PARAM ? `${basePath}?${DISCOVERY_CONFIRMED_PARAM}=1` : discoveryHref(target, basePath);
    if (!extra) return href;
    return `${href}${href.includes('?') ? '&' : '?'}${extra}`;
  }, [basePath, extra]);

  // A numbered step needs the draft: open (or resume) it on arrival,
  // including after a refresh or a Forward into a step.
  useEffect(() => {
    if (!confirmedView && isDiscoveryStep(step) && status === 'idle') open().catch(() => {});
  }, [confirmedView, step, status, open]);

  // Record where the buyer is, for resuming later.
  useEffect(() => {
    if (confirmedView || !isDiscoveryStep(step) || !draft || draft.progress.step === step) return;
    apply((current) => setDiscoveryStep(current, step));
  }, [confirmedView, step, draft, apply]);

  // On every screen change: to the top, and focus on the screen's title so
  // keyboard and screen-reader users start at the new question.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    window.scrollTo({ top: 0 });
    titleRef.current?.focus({ preventScroll: true });
  }, [step, confirmedView]);

  // Moving between steps saves first. If the save fails the buyer stays on
  // this step with their answers in place, and is told how to retry; nothing
  // unsaved is left behind or hidden behind another screen.
  const [blocked, setBlocked] = useState(null);
  const goTo = useCallback(async (target) => {
    setBusy('continue');
    try {
      const saved = await flush();
      if (!saved) {
        setBlocked({ target });
        return false;
      }
      setBlocked(null);
      router.push(hrefFor(target));
      return true;
    } finally {
      setBusy(null);
    }
  }, [flush, router, hrefFor]);

  // Once everything is saved (a background retry, say), the warning is moot;
  // and it belongs to the step it was raised on.
  useEffect(() => { if (discovery.saveState === 'saved') setBlocked(null); }, [discovery.saveState]);
  useEffect(() => { setBlocked(null); }, [step]);

  // While a change is unsaved after a failure, closing or reloading the tab
  // asks first.
  useEffect(() => {
    if (discovery.saveState !== 'error') return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [discovery.saveState]);

  /* ----------------------------- Home Collection ----------------------------- */

  const collectionMemory = useRef({});
  const [undo, setUndo] = useState(null);
  const [announcement, setAnnouncement] = useState('');
  const [collectionNotice, setCollectionNotice] = useState(null);
  useEffect(() => { setUndo(null); setCollectionNotice(null); }, [step]);
  const view = useMemo(() => (draft ? homeCollectionView(draft) : null), [draft]);
  const labelOf = (key) => view?.flatMap((bucket) => bucket.items).find((item) => item.key === key)?.displayLabel || 'Feature';
  const onMove = (key, bucket) => {
    const label = labelOf(key);
    apply((current) => moveCollectionItem(current, key, bucket));
    setAnnouncement(`${label} moved to ${LEVEL_TITLES[bucket]}.`);
  };
  const onRemove = (key) => {
    const label = labelOf(key);
    apply((current) => removeCollectionItem(current, key));
    setUndo({ key, label });
    setAnnouncement(`${label} removed from your Home Collection. Undo is available.`);
  };
  const onUndo = () => {
    if (!undo) return;
    try {
      apply((current) => undoCollectionRemoval(current, undo.key));
      setAnnouncement(`${undo.label} is back in your Home Collection.`);
    } catch (error) {
      setCollectionNotice(draftErrorMessage(error));
    }
    setUndo(null);
  };
  const addFromReview = (text) => {
    try {
      const after = apply((current) => addCustomFeature(current, text));
      const outcome = customFeatureOutcome(draft, after, text);
      setCollectionNotice(null);
      setAnnouncement(outcome.text);
      return null;
    } catch (error) {
      return { error: draftErrorMessage(error) };
    }
  };

  /* ---------------------------- Final review / confirm ---------------------------- */

  // review: { phase: 'idle' | 'conflicts' | 'error', conflicts, index, message }
  const [review, setReview] = useState({ phase: 'idle', conflicts: [], index: 0, message: null });
  const confirmation = useRef({ revision: null, id: null });
  useEffect(() => { if (step !== 6) setReview({ phase: 'idle', conflicts: [], index: 0, message: null }); }, [step]);

  // Reveal my Home Profile: save, review, confirm, and recover a confirmation
  // whose response was lost (runDiscoveryConfirmation). One attempt record per
  // page, so a retry reuses its confirmationId.
  const reveal = async () => {
    if (busy) return;
    setBusy('confirm');
    setReview((current) => ({ ...current, phase: current.phase === 'error' ? 'idle' : current.phase, message: null }));
    try {
      const result = await runDiscoveryConfirmation({ services, flush, attempt: confirmation.current });
      if (result.confirmed !== undefined) adopt(undefined, result.confirmed);
      switch (result.outcome) {
        case CONFIRMATION_OUTCOMES.CONFIRMED:
          setBlocked(null);
          router.replace(hrefFor(DISCOVERY_CONFIRMED_PARAM));
          break;
        case CONFIRMATION_OUTCOMES.BLOCKED:
          setBlocked({ target: REVEAL });
          break;
        case CONFIRMATION_OUTCOMES.CONFLICTS:
          setBlocked(null);
          setReview({ phase: 'conflicts', conflicts: result.conflicts, index: 0, message: null });
          break;
        case CONFIRMATION_OUTCOMES.RELOADED:
          await reload().catch(() => {});
          setReview({ phase: 'error', conflicts: [], index: 0, message: 'Your draft changed on another device or tab, so we’ve loaded the latest version. Check it, then reveal your Home Profile again.' });
          break;
        case CONFIRMATION_OUTCOMES.NEWER_VERSION:
          discovery.noteNewer({ code: NEWER_DRAFT });
          break;
        case CONFIRMATION_OUTCOMES.FAILED:
          setReview({ phase: 'error', conflicts: [], index: 0, message: 'We couldn’t confirm your choices. Nothing has changed: Match still uses your previous preferences. Check your connection and try again.' });
          break;
        default:
          // The answer never arrived and could not be checked: it may or may
          // not have gone through, so neither is claimed.
          setReview({ phase: 'error', conflicts: [], index: 0, message: 'We couldn’t hear back about your confirmation, so it may already be done. Check your connection and try again: your choices are only ever confirmed once.' });
      }
    } finally {
      setBusy(null);
    }
  };

  const resolve = async (choice) => {
    const conflict = review.conflicts[review.index];
    if (!conflict || !choice || busy) return;
    setBusy('resolve');
    try {
      const saved = await services.resolve(conflict.id, choice);
      adopt(saved.draft);
      const reviewed = await services.review();
      adopt(saved.draft, reviewed.confirmed);
      if (reviewed.conflicts.length) setReview({ phase: 'conflicts', conflicts: reviewed.conflicts, index: 0, message: null });
      else setReview({ phase: 'idle', conflicts: [], index: 0, message: 'Your choice is saved. Reveal your Home Profile when you’re ready.' });
    } catch (error) {
      if (discovery.noteNewer(error)) return;
      setReview((current) => ({ ...current, message: 'We couldn’t save your choice. Check your connection and try again.' }));
    } finally {
      setBusy(null);
    }
  };

  /* -------------------------------- Welcome -------------------------------- */

  const startDiscovery = async () => {
    setWelcomeError(null);
    setBusy('discover');
    try {
      const opened = await open();
      router.push(hrefFor(opened?.progress?.step || 1));
    } catch {
      setWelcomeError('We couldn’t open your private draft. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };
  const saveFirst = async (href) => {
    setWelcomeError(null);
    setBusy('save_first');
    try {
      if (!onboardingComplete) await services.saveHomeFirst();
      // An already-onboarded co-buyer has no preferences of their own on this
      // shared search yet, so its Homes would send them straight back here.
      // The existing shared-search setup has the established "not now" exit.
      const target = isCoBuyer && onboardingComplete ? DISCOVERY_HANDOFF_PATH : href;
      services.leave ? services.leave(target) : (router.push(target), router.refresh());
    } catch {
      setWelcomeError('We couldn’t continue just now. Check your connection and try again.');
      setBusy(null);
    }
  };
  const leave = (href) => (services.leave ? services.leave(href) : (router.push(href), router.refresh()));

  /* ------------------------- after confirmation ------------------------- */

  const [onboarding, setOnboarding] = useState({ done: onboardingComplete, error: false, busy: false });
  const finishOnboarding = useCallback(async () => {
    setOnboarding((current) => ({ ...current, busy: true, error: false }));
    try {
      await services.completeOnboarding();
      setOnboarding({ done: true, error: false, busy: false });
    } catch {
      setOnboarding({ done: false, error: true, busy: false });
    }
  }, [services]);
  const triedOnboarding = useRef(false);
  useEffect(() => {
    if (!confirmedView || onboarding.done || triedOnboarding.current) return;
    triedOnboarding.current = true;
    finishOnboarding();
  }, [confirmedView, onboarding.done, finishOnboarding]);
  // Once account onboarding is finished, the reveal is the Home Profile itself.
  const revealed = useRef(false);
  useEffect(() => {
    if (!confirmedView || !onboarding.done || revealed.current) return;
    revealed.current = true;
    leave(DISCOVERY_COMPLETION.href);
  }, [confirmedView, onboarding.done]); // eslint-disable-line react-hooks/exhaustive-deps

  if (confirmedView) {
    // Unsorted Fresh Picks were confirmed as Important, so they count there.
    const unsorted = view?.find((bucket) => bucket.key === 'fresh_picks')?.items.length || 0;
    const summary = view ? [
      `${collectionSummary(view).total} features`,
      ...view.filter((bucket) => bucket.key !== 'fresh_picks')
        .map((bucket) => [bucket, bucket.items.length + (bucket.key === 'important' ? unsorted : 0)])
        .filter(([, count]) => count > 0)
        .map(([bucket, count]) => `${count} ${bucket.title}`),
    ] : null;
    return (
      <NdRoot>
        <Masthead />
        <main className="nd-main">
          <ConfirmedScreen
            titleRef={titleRef}
            summary={summary}
            onboardingError={onboarding.error}
            retrying={onboarding.busy}
            onRetryOnboarding={finishOnboarding}
            onContinue={leave}
          />
        </main>
      </NdRoot>
    );
  }

  if (discovery.newer) {
    return (
      <NdRoot>
        <Masthead />
        <main className="nd-main">
          <NewerVersion lostChange={discovery.newer.lostChange} titleRef={titleRef} onLeave={() => (services.leave ? services.leave('/homes') : router.push('/homes'))} />
        </main>
      </NdRoot>
    );
  }

  if (step === WELCOME) {
    return (
      <NdRoot>
        <Masthead />
        <main className="nd-main">
          <WelcomeScreen
            titleRef={titleRef}
            initialChoice={initialChoice}
            isCoBuyer={isCoBuyer}
            invitedBy={invitedBy}
            onDiscover={startDiscovery}
            onSaveFirst={saveFirst}
            onRenter={(href) => (services.leave ? services.leave(href) : router.push(href))}
            busy={busy}
            error={welcomeError}
          />
        </main>
      </NdRoot>
    );
  }

  const copy = STEP_COPY[step];
  const progress = discoveryProgress(step, draft?.progress.visited || []);
  const next = nextDiscoveryStep(step);
  const ready = status === 'ready' && draft;
  const isReview = step === 6;
  const summary = view ? collectionSummary(view) : null;
  const inConflict = isReview && review.phase === 'conflicts' && review.conflicts.length > 0;
  // Steps 1–2: the compact line everywhere. Steps 3–5: the full collection on
  // desktop, the compact line on phones and tablets. Final review: always full.
  const collectionVariant = isReview || (step >= 3 && isDesktop) ? 'panel' : 'disclosure';
  const collection = ready && (
    <HomeCollection
      key={`collection-${step}`}
      view={view}
      summary={summary}
      variant={collectionVariant}
      compact={!isDesktop}
      draggable={isDesktop}
      onMove={onMove}
      onRemove={onRemove}
      onUndo={onUndo}
      undo={undo}
      announcement={announcement}
      memory={collectionMemory}
    >
      {collectionNotice && <Notice tone="error" role="alert">{collectionNotice}</Notice>}
      {isReview && <AddInline label="Add something that’s missing" fieldLabel="Describe a feature you’d love" placeholder="A covered spot for muddy boots…" onAdd={addFromReview} />}
    </HomeCollection>
  );
  const blockedDirection = blocked && (blocked.target === REVEAL ? 'reveal' : blocked.target === WELCOME || blocked.target < step ? 'back' : 'forward');
  const footer = (
    <NavFooter
      onBack={() => goTo(previousDiscoveryStep(step))}
      onSkip={next ? () => goTo(next) : null}
      onContinue={ready ? (isReview ? reveal : next ? () => goTo(next) : null) : null}
      continueLabel={isReview ? 'Reveal my Home Profile' : 'Continue'}
      busy={busy === 'continue' || busy === 'confirm'}
      note={PRIVATE_NOTE}
      status={(
        <>
          {blocked && (
            <SaveBlocked
              direction={blockedDirection}
              busy={busy === 'continue' || busy === 'confirm'}
              onRetry={() => (blocked.target === REVEAL ? reveal() : goTo(blocked.target))}
            />
          )}
          <SaveStatus state={discovery.saveState} onRetry={blocked ? null : () => flush()} />
        </>
      )}
    />
  );

  return (
    <NdRoot>
      <Masthead />
      <main className="nd-main">
        <QuestionShell
          progress={progress}
          title={copy.title}
          lead={copy.lead}
          titleRef={titleRef}
          footer={inConflict ? null : footer}
        >
          {status === 'error' && (
            <>
              <Notice tone="error" role="alert">We couldn’t open your private draft. Your confirmed preferences are unchanged.</Notice>
              <p><NdButton variant="secondary" onClick={() => open().catch(() => {})}>Try again</NdButton></p>
            </>
          )}
          {!ready && status !== 'error' && <LoadingFields />}
          {ready && step === 1 && (
            <SearchEssentialsScreen draft={draft} confirmed={discovery.confirmed} apply={apply} isCoBuyer={isCoBuyer} invitedBy={invitedBy} />
          )}
          {ready && step === 2 && (
            <NeighborhoodScreen draft={draft} confirmed={discovery.confirmed} privateContext={discovery.privateContext} apply={apply} />
          )}
          {ready && step >= 3 && step <= 5 && <FeatureStepScreen step={step} draft={draft} apply={apply} wideFunctionality={isDesktop} />}
          {ready && step <= 5 && collection}
          {ready && isReview && inConflict && (
            <>
              <ConflictChoice
                conflict={review.conflicts[review.index]}
                index={review.index}
                total={review.conflicts.length}
                busy={busy === 'resolve'}
                onKeep={resolve}
                onBack={() => setReview({ phase: 'idle', conflicts: review.conflicts, index: 0, message: null })}
              />
              {review.message && <Notice tone="error" role="alert">{review.message}</Notice>}
            </>
          )}
          {ready && isReview && !inConflict && (
            <>
              {review.message && <Notice tone={review.phase === 'error' ? 'error' : 'info'} role={review.phase === 'error' ? 'alert' : 'status'}>{review.message}</Notice>}
              {review.conflicts.length > 0 && review.phase === 'idle' && (
                <Notice tone="warm">{`${review.conflicts.length === 1 ? 'One change needs' : `${review.conflicts.length} changes need`} your choice before you can confirm. Reveal your Home Profile to choose.`}</Notice>
              )}
              <FinalReviewScreen draft={draft} confirmed={discovery.confirmed} privateContext={discovery.privateContext} onEdit={(target) => goTo(target)} collection={collection} />
            </>
          )}
        </QuestionShell>
      </main>
    </NdRoot>
  );
}
