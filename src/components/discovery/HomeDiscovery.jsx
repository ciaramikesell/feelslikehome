'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  LoadingFields, Masthead, NavFooter, NdButton, NdRoot, Notice, QuestionShell, SaveStatus, StepShell,
} from '@/components/neighborhood-desk/NeighborhoodDesk';
import WelcomeScreen from '@/components/discovery/WelcomeScreen';
import SearchEssentialsScreen from '@/components/discovery/SearchEssentialsScreen';
import FeatureGallery from '@/components/discovery/FeatureGallery';
import PriorityPass from '@/components/discovery/PriorityPass';
import FinalReviewScreen, { ConfirmedScreen, ConflictChoice } from '@/components/discovery/FinalReviewScreen';
import { useDiscoveryDraft } from '@/components/discovery/useDiscoveryDraft';
import { DESKTOP_QUERY, useMediaQuery } from '@/components/discovery/useMediaQuery';
import { discoveryGalleryView, discoveryPrioritiesView, homeCollectionView, setDiscoveryStep } from '@/lib/homeDiscoveryDraft';
import {
  DISCOVERY_COMPLETION, DISCOVERY_CONFIRMED_PARAM, DISCOVERY_HANDOFF_PATH, RENTAL_EXPERIENCES, WELCOME, collectionSummary, discoveryHref, discoveryProgress,
  discoveryScreen, isDiscoveryScreenBefore, nextDiscoveryScreen, parseDiscoveryScreen, previousDiscoveryScreen, resumeScreen,
} from '@/lib/homeDiscoveryFlow';
import { CONFIRMATION_OUTCOMES, runDiscoveryConfirmation } from '@/lib/homeDiscoveryConfirmation';

// Said once per screen: in the rail on desktop, beneath Step 1 on a phone.
const PRIVATE_NOTE = 'Private until you confirm. Nothing changes in your Match before then.';
const REVEAL = 'reveal';

// Approved titles and leads, per screen.
const SCREEN_COPY = {
  basics: { title: 'Let’s start with the basics.', lead: 'Fill in what you know. Everything else can wait.' },
  features: { title: 'What feels like home to you?', lead: 'Pick everything you’d love. You’ll rank it next.' },
  dealbreakers: { title: 'Which of these are dealbreakers?', lead: 'Only what you couldn’t live without. None is fine too.' },
  bonuses: { title: 'Which of the remaining preferences would simply be nice to have?', lead: 'Everything you leave unmarked is Important.' },
  review: { title: 'Here’s what home looks like to you.', lead: 'Change anything you like, or keep it just as it is.' },
};

// Shown when a step change (or the confirmation) was stopped because the draft
// could not be saved. Try again saves and, once that succeeds, carries on.
function SaveBlocked({ direction, busy, onRetry }) {
  const goal = { back: ' to save and go back', forward: ' to save and continue', reveal: ' to save and reveal your Home Profile' }[direction];
  return (
    <div className="nd-save-blocked" role="alert">
      <p>
        <strong>We couldn’t save your latest change, so you’re still on this screen.</strong>
        {' '}Your answers are still here. Check your connection, then try again{goal}.
      </p>
      <NdButton variant="secondary" onClick={onRetry} busy={busy}>Try again</NdButton>
    </div>
  );
}

// The introduction belongs to Step 1 in the rail.
const introProgress = discoveryProgress('basics');

// The quiet live count beside Continue.
function footerCount(screen, draft, confirmed) {
  if (screen === 'features') return `${discoveryGalleryView(draft).selected} selected`;
  if (screen !== 'dealbreakers' && screen !== 'bonuses') return null;
  const entries = discoveryPrioritiesView(draft, confirmed);
  if (screen === 'bonuses') return `${entries.filter((entry) => entry.level === 'nice').length} nice to have`;
  const marked = entries.filter((entry) => entry.level === 'must').length;
  return `${marked} ${marked === 1 ? 'dealbreaker' : 'dealbreakers'}`;
}

// Home Discovery: the introduction and three steps on one route, inside one
// shell (a rail of named steps on desktop, compact progress on phones). The
// screen lives in the URL (?step=N&part=…) so Back/Forward and refresh behave;
// the draft is opened only once the buyer starts (or returns to) a step.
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
    params.delete('part');
    params.delete(DISCOVERY_CONFIRMED_PARAM);
    return params.toString();
  }, [searchParams]);
  const confirmedView = searchParams?.get(DISCOVERY_CONFIRMED_PARAM) === '1';
  const screen = parseDiscoveryScreen(searchParams?.get('step') ?? undefined, searchParams?.get('part') ?? undefined);
  const isCoBuyer = role === 'co_buyer';
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const discovery = useDiscoveryDraft(services);
  const { draft, status, apply, flush, open, adopt, reload } = discovery;
  const introRef = useRef(null);
  const titleRef = useRef(null);
  const placesRef = useRef(null);
  // Someone already in the basics is buying: only Home to Buy has a draft.
  const [choice, setChoice] = useState(isCoBuyer || screen === 'basics' ? 'home_buy' : initialChoice);
  const renting = RENTAL_EXPERIENCES.includes(choice);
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
    if (!confirmedView && screen !== WELCOME && status === 'idle') open().catch(() => {});
  }, [confirmedView, screen, status, open]);

  // Record where the buyer is, for resuming later.
  useEffect(() => {
    if (confirmedView || screen === WELCOME || !draft || resumeScreen(draft.progress) === screen) return;
    const { step, part } = discoveryScreen(screen);
    apply((current) => setDiscoveryStep(current, step, part));
  }, [confirmedView, screen, draft, apply]);

  // On every screen change, focus goes to the new screen's title, so keyboard
  // and screen-reader users start at the new question, at the top at once
  // ('instant': the page's own scroll-behavior is smooth).
  const shownScreen = useRef(null);
  useEffect(() => {
    const previous = shownScreen.current;
    shownScreen.current = confirmedView ? DISCOVERY_CONFIRMED_PARAM : screen;
    if (previous === null || previous === shownScreen.current) return;
    window.scrollTo({ top: 0, behavior: 'instant' });
    (screen === WELCOME && !confirmedView ? introRef : titleRef).current?.focus({ preventScroll: true });
  }, [screen, confirmedView]);

  // Moving between steps saves first. If the save fails the buyer stays on
  // this step with their answers in place, and is told how to retry; nothing
  // unsaved is left behind or hidden behind another screen.
  const [blocked, setBlocked] = useState(null);
  const goTo = useCallback(async (target) => {
    // A place still being typed is kept, or its missing detail is shown.
    if (placesRef.current && !placesRef.current.commit()) return false;
    setBusy('continue');
    try {
      const saved = await flush();
      if (!saved) {
        setBlocked({ target });
        return false;
      }
      setBlocked(null);
      router.push(hrefFor(target), { scroll: false });
      return true;
    } finally {
      setBusy(null);
    }
  }, [flush, router, hrefFor]);

  // Once everything is saved (a background retry, say), the warning is moot;
  // and it belongs to the screen it was raised on.
  useEffect(() => { if (discovery.saveState === 'saved') setBlocked(null); }, [discovery.saveState]);
  useEffect(() => { setBlocked(null); }, [screen]);

  // While a change is unsaved after a failure, closing or reloading the tab
  // asks first.
  useEffect(() => {
    if (discovery.saveState !== 'error') return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [discovery.saveState]);

  /* ---------------------------- Final review / confirm ---------------------------- */

  // review: { phase: 'idle' | 'conflicts' | 'error', conflicts, index, message }
  const [review, setReview] = useState({ phase: 'idle', conflicts: [], index: 0, message: null });
  const confirmation = useRef({ revision: null, id: null });
  useEffect(() => { if (screen !== 'review') setReview({ phase: 'idle', conflicts: [], index: 0, message: null }); }, [screen]);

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
    } catch {
      setReview((current) => ({ ...current, message: 'We couldn’t save your choice. Check your connection and try again.' }));
    } finally {
      setBusy(null);
    }
  };

  /* ------------------------------ introduction ------------------------------ */

  const startDiscovery = async () => {
    setWelcomeError(null);
    setBusy('discover');
    try {
      const opened = await open();
      router.push(hrefFor(resumeScreen(opened?.progress)), { scroll: false });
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
    // Anything left unclassified was confirmed as Important, so it counts there.
    const view = draft ? homeCollectionView(draft) : null;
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

  // Renters continue in the existing rental setup; a purchase draft already
  // started stays exactly as it is.
  const goToRentals = (href) => (services.leave ? services.leave(href) : router.push(href));
  const intro = (
    <WelcomeScreen
      titleRef={introRef}
      choice={choice}
      onChoose={setChoice}
      isCoBuyer={isCoBuyer}
      invitedBy={invitedBy}
      onDiscover={startDiscovery}
      onSaveFirst={saveFirst}
      onRenter={goToRentals}
      busy={busy}
      error={welcomeError}
    />
  );
  if (screen === WELCOME) {
    return <NdRoot><StepShell progress={introProgress} width="wide">{intro}</StepShell></NdRoot>;
  }

  const copy = SCREEN_COPY[screen];
  const progress = discoveryProgress(screen, draft?.progress.visited || []);
  const next = nextDiscoveryScreen(screen);
  const leavingForRentals = screen === 'basics' && renting;
  const ready = status === 'ready' && draft;
  const isReview = screen === 'review';
  const inConflict = isReview && review.phase === 'conflicts' && review.conflicts.length > 0;
  const blockedDirection = blocked && (blocked.target === REVEAL ? 'reveal' : isDiscoveryScreenBefore(blocked.target, screen) ? 'back' : 'forward');
  // Whatever was already answered is saved before leaving for the rental setup.
  const continueRenting = async () => {
    if (placesRef.current && !placesRef.current.commit()) return;
    setBusy('continue');
    const saved = await flush();
    setBusy(null);
    if (saved) goToRentals(DISCOVERY_HANDOFF_PATH); else setBlocked({ target: 'features', rentals: true });
  };
  const footer = (
    <NavFooter
      onBack={() => goTo(previousDiscoveryScreen(screen))}
      onSkip={screen === 'dealbreakers' || screen === 'bonuses' ? () => goTo(next) : null}
      onContinue={leavingForRentals ? continueRenting : ready ? (isReview ? reveal : () => goTo(next)) : null}
      continueLabel={isReview ? 'Reveal my Home Profile' : 'Continue'}
      busy={busy === 'continue' || busy === 'confirm'}
      note={screen === 'basics' && !leavingForRentals ? PRIVATE_NOTE : null}
      count={ready ? footerCount(screen, draft, discovery.confirmed) : null}
      sticky={['features', 'dealbreakers', 'bonuses'].includes(screen)}
      status={(
        <>
          {blocked && (
            <SaveBlocked
              direction={blockedDirection}
              busy={busy === 'continue' || busy === 'confirm'}
              onRetry={() => (blocked.target === REVEAL ? reveal() : blocked.rentals ? continueRenting() : goTo(blocked.target))}
            />
          )}
          <SaveStatus state={discovery.saveState} onRetry={blocked ? null : () => flush()} />
        </>
      )}
    />
  );

  const question = (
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
      {ready && screen === 'basics' && (
        <SearchEssentialsScreen
          draft={draft}
          confirmed={discovery.confirmed}
          privateContext={discovery.privateContext}
          apply={apply}
          isCoBuyer={isCoBuyer}
          invitedBy={invitedBy}
          placesRef={placesRef}
          choice={choice}
          onChoose={setChoice}
          renting={renting}
        />
      )}
      {ready && screen === 'features' && <FeatureGallery draft={draft} apply={apply} />}
      {ready && (screen === 'dealbreakers' || screen === 'bonuses') && (
        <PriorityPass part={screen} draft={draft} confirmed={discovery.confirmed} apply={apply} onEdit={goTo} />
      )}
      {ready && inConflict && (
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
          <FinalReviewScreen draft={draft} confirmed={discovery.confirmed} privateContext={discovery.privateContext} apply={apply} onEdit={goTo} isDesktop={isDesktop} />
        </>
      )}
    </QuestionShell>
  );

  return (
    <NdRoot>
      <StepShell progress={progress} onStep={busy || inConflict ? null : goTo} width={screen === 'basics' ? 'narrow' : 'wide'} note={PRIVATE_NOTE}>{question}</StepShell>
    </NdRoot>
  );
}
