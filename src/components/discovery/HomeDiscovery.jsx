'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  CollectionDisclosure, LoadingFields, Masthead, NavFooter, NdButton, NdRoot, Notice, QuestionShell, SaveStatus,
} from '@/components/neighborhood-desk/NeighborhoodDesk';
import WelcomeScreen from '@/components/discovery/WelcomeScreen';
import SearchEssentialsScreen from '@/components/discovery/SearchEssentialsScreen';
import { useDiscoveryDraft } from '@/components/discovery/useDiscoveryDraft';
import { homeCollectionView, setDiscoveryStep } from '@/lib/homeDiscoveryDraft';
import {
  WELCOME, collectionSummary, discoveryHref, discoveryProgress, isDiscoveryStep, nextDiscoveryStep, parseDiscoveryStep, previousDiscoveryStep,
} from '@/lib/homeDiscoveryFlow';

const PRIVATE_NOTE = 'Private draft · Active Match results stay unchanged until confirmation.';

// Approved titles and leads, per step.
const STEP_COPY = {
  1: { title: 'Set your search essentials.', lead: 'Fill in what you know. Leave anything open if you’re still deciding.' },
  2: { title: 'Where could you see yourself living?', lead: 'Picture the area around your home. Pick more than one, or leave it open.' },
  3: { title: 'How do you like to live?', lead: 'Choose the spaces and details you’d enjoy at home.' },
  4: { title: 'Make it work for you.', lead: 'Think about the spaces and features that would make everyday life a little easier.' },
  5: { title: 'It’s the little things.', lead: 'Choose the outdoor spaces and details you’d love at home.' },
  6: { title: 'Your home is taking shape.', lead: 'Review what you’ve chosen. Change anything you like, or keep it just as it is.' },
};

// Steps 2–6 arrive in the next work package. Until then each opens in the
// real shell, with its progress and navigation, and says so plainly.
function UpcomingStep() {
  return (
    <div className="nd-pending">
      <strong>This step is being built.</strong>
      It opens here in the next release. Anything you’ve chosen so far is kept in your private draft.
    </div>
  );
}

// Shown when a step change was stopped because the draft could not be saved.
// Try again saves and, once that succeeds, carries on to where the buyer was going.
function SaveBlocked({ direction, busy, onRetry }) {
  return (
    <div className="nd-save-blocked" role="alert">
      <p>
        <strong>We couldn’t save your latest change, so you’re still on this step.</strong>
        {' '}Your answers are still here. Check your connection, then try again{direction === 'back' ? ' to save and go back' : ' to save and continue'}.
      </p>
      <NdButton variant="secondary" onClick={onRetry} busy={busy}>Try again</NdButton>
    </div>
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
    return params.toString();
  }, [searchParams]);
  const step = parseDiscoveryStep(searchParams?.get('step') ?? undefined);
  const isCoBuyer = role === 'co_buyer';
  const discovery = useDiscoveryDraft(services);
  const { draft, status, apply, flush, open } = discovery;
  const titleRef = useRef(null);
  const [busy, setBusy] = useState(null);
  const [welcomeError, setWelcomeError] = useState(null);

  const hrefFor = useCallback((target) => {
    const href = discoveryHref(target, basePath);
    if (!extra) return href;
    return `${href}${href.includes('?') ? '&' : '?'}${extra}`;
  }, [basePath, extra]);

  // A numbered step needs the draft: open (or resume) it on arrival,
  // including after a refresh or a Forward into a step.
  useEffect(() => {
    if (isDiscoveryStep(step) && status === 'idle') open().catch(() => {});
  }, [step, status, open]);

  // Record where the buyer is, for resuming later.
  useEffect(() => {
    if (!isDiscoveryStep(step) || !draft || draft.progress.step === step) return;
    apply((current) => setDiscoveryStep(current, step));
  }, [step, draft, apply]);

  // On every screen change: to the top, and focus on the screen's title so
  // keyboard and screen-reader users start at the new question.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    window.scrollTo({ top: 0 });
    titleRef.current?.focus({ preventScroll: true });
  }, [step]);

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
      services.leave ? services.leave(href) : (router.push(href), router.refresh());
    } catch {
      setWelcomeError('We couldn’t continue just now. Check your connection and try again.');
      setBusy(null);
    }
  };
  const toRenterOnboarding = (href) => (services.leave ? services.leave(href) : router.push(href));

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
            onRenter={toRenterOnboarding}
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
  const view = ready ? homeCollectionView(draft) : null;

  return (
    <NdRoot>
      <Masthead />
      <main className="nd-main">
        <QuestionShell
          progress={progress}
          title={copy.title}
          lead={copy.lead}
          titleRef={titleRef}
          footer={(
            <NavFooter
              onBack={() => goTo(previousDiscoveryStep(step))}
              onSkip={next ? () => goTo(next) : null}
              onContinue={next && ready ? () => goTo(next) : null}
              busy={busy === 'continue'}
              note={PRIVATE_NOTE}
              status={(
                <>
                  {blocked && (
                    <SaveBlocked
                      direction={blocked.target === WELCOME || blocked.target < step ? 'back' : 'forward'}
                      busy={busy === 'continue'}
                      onRetry={() => goTo(blocked.target)}
                    />
                  )}
                  <SaveStatus state={discovery.saveState} onRetry={blocked ? null : () => flush()} />
                </>
              )}
            />
          )}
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
          {ready && step > 1 && <UpcomingStep />}
          {ready && <CollectionDisclosure view={view} summary={collectionSummary(view)} />}
        </QuestionShell>
      </main>
    </NdRoot>
  );
}
