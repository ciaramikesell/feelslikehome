'use client';

// Quick and Full Discovery on one route; the stage is in the URL (?stage=…), so
// Back, Forward and refresh work. The draft, saving and confirming rules are the
// engine's (docs/home-discovery-vnext/engine.md). Rendered by /discovery
// (VNextApp.jsx) and by the development preview.
//
// services: createVNextServices (src/lib/supabase/homeDiscoveryVNext.js), plus
// leave(href), which may fail, and, for an invited co-buyer, exploreFirst().

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useDiscoveryDraft } from '@/components/discovery/useDiscoveryDraft';
import { CONFIRMATION_OUTCOMES, NEWER_DRAFT, runDiscoveryConfirmation } from '@/lib/homeDiscoveryConfirmation';
import { DISCOVERY_HANDOFF_PATH } from '@/lib/homeDiscoveryFlow';
import { choosePath, continueStage, goToStage, lifestyleAnswers, previousStage, progressView, selectionsView, stageFromUrl } from '@/lib/homeDiscoveryVNextDraft';
import BasicsScreen from './BasicsScreen';
import { LifestyleScreen, SelectionsScreen } from './ChoiceScreens';
import PersonalityCard from './PersonalityCard';
import RankScreen, { ConflictScreen } from './RankScreen';
import { useAttempt } from './useAttempt';
import { Button, Footer, VNextFrame } from './VNextShell';

const MESSAGES = {
  [CONFIRMATION_OUTCOMES.BLOCKED]: 'We couldn’t save your latest change, so nothing was confirmed. Check your connection and try again.',
  [CONFIRMATION_OUTCOMES.RELOADED]: 'Your choices changed on another device or tab, so we’ve loaded the latest. Check them, then confirm again.',
  [CONFIRMATION_OUTCOMES.FAILED]: 'We couldn’t confirm your preferences. Nothing has changed. Check your connection and try again.',
  [CONFIRMATION_OUTCOMES.UNKNOWN]: 'We couldn’t hear back, so this may already be done. Try again: your preferences are only ever confirmed once.',
};
const REVEAL = 'personality';

function Message({ title, text, children }) {
  return <VNextFrame><section className="vn-panel vn-message" role="alert"><h1>{title}</h1><p>{text}</p><div className="vn-row">{children}</div></section></VNextFrame>;
}

export default function VNextDiscovery({ services, isCoBuyer = false }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const param = params.get('stage');
  const [saved, setSaved] = useState(null);
  // What was saved before (path, personality) comes back with the draft.
  const wrapped = useMemo(() => ({ ...services, async open() { const opened = await services.open(); setSaved(opened.saved); return opened; } }), [services]);
  const discovery = useDiscoveryDraft(wrapped);
  const { draft, status, apply, flush, open, adopt, reload, confirmed } = discovery;
  const { attempt, dialog, error } = useAttempt(apply);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [conflicts, setConflicts] = useState([]);
  const [chosenType, setChosenType] = useState(null);
  const [missingType, setMissingType] = useState(false);
  const attemptRecord = useRef({ revision: null, id: null });
  const justConfirmed = useRef(false);
  const titleRef = useRef(null);

  useEffect(() => { if (status === 'idle') open().catch(() => {}); }, [status, open]);

  const hrefFor = useCallback((target) => { const next = new URLSearchParams(params.toString()); next.set('stage', target); return `${pathname}?${next}`; }, [params, pathname]);
  const revealing = param === REVEAL;
  const stage = draft && !revealing ? stageFromUrl(draft, param) : null;
  // The first visit has no step in its address. Adding it at once means a step
  // is only ever left by saving, never because the draft moved on first.
  useEffect(() => { if (stage && !param) window.history.replaceState(null, '', hrefFor(stage)); }, [stage, param, hrefFor]);
  // The draft remembers where the person is, for coming back later.
  useEffect(() => { if (stage && draft.path && draft.progress.stage !== stage) apply((current) => goToStage(current, stage)); }, [stage, draft, apply]);

  const shown = useRef(null);
  useEffect(() => {
    const now = revealing ? REVEAL : stage;
    if (!now) return;
    if (shown.current && shown.current !== now) { window.scrollTo({ top: 0 }); titleRef.current?.focus({ preventScroll: true }); }
    shown.current = now;
    setNotice(null); setConflicts([]);
  }, [stage, revealing, saved]);

  // Saves before moving. If that fails, the person stays put with everything
  // they chose still on screen.
  const travel = async (operation) => {
    if (busy) return;
    const invalid = document.querySelector('.vn-basics [aria-invalid=true]');
    if (invalid) { invalid.focus(); return; }
    const next = attempt(operation);
    if (!next) return;
    setBusy(true);
    const ok = await flush();
    setBusy(false);
    if (ok) router.push(hrefFor(next.progress.stage)); else setNotice('We couldn’t save your latest change. Your answers are still here. Check your connection and try again.');
  };

  const buying = confirmed?.searchType === 'purchase' || isCoBuyer || Boolean(draft?.path);
  const searchType = chosenType || (buying ? 'home_buy' : null);
  const start = (path) => {
    if (!searchType) { setMissingType(true); document.querySelector('.vn-types input')?.focus(); return; }
    travel((current) => continueStage(goToStage(choosePath(current, path), 'basics')));
  };
  const leaveAfter = async (work, href) => {
    setBusy(true);
    try { await work?.(); await services.leave(href); } catch { setNotice('We couldn’t continue just now. Check your connection and try again.'); setBusy(false); }
  };

  const confirm = async () => {
    if (busy) return;
    setBusy(true); setNotice(null);
    const { path } = draft;
    const result = await runDiscoveryConfirmation({ services: wrapped, flush, attempt: attemptRecord.current });
    if (result.confirmed !== undefined) adopt(undefined, result.confirmed);
    const { CONFIRMED, CONFLICTS, NEWER_VERSION, RELOADED } = CONFIRMATION_OUTCOMES;
    if (result.outcome === CONFIRMED) {
      if (path !== 'full') { await leaveAfter(null, '/homes'); return; }
      justConfirmed.current = true;
      await wrapped.open().catch(() => {});
      router.replace(hrefFor(REVEAL));
    } else if (result.outcome === CONFLICTS) setConflicts(result.conflicts);
    else if (result.outcome === NEWER_VERSION) discovery.noteNewer({ code: NEWER_DRAFT });
    else { if (result.outcome === RELOADED) await reload().catch(() => {}); setNotice(MESSAGES[result.outcome] || MESSAGES[CONFIRMATION_OUTCOMES.UNKNOWN]); }
    setBusy(false);
  };
  const resolve = async (choice) => {
    setBusy(true); setNotice(null);
    try {
      const { draft: next } = await services.resolve(conflicts[0].id, choice);
      const reviewed = await services.review();
      adopt(next, reviewed.confirmed);
      setConflicts(reviewed.conflicts);
      if (!reviewed.conflicts.length) setNotice('Your choice is saved. Confirm your preferences when you’re ready.');
    } catch (problem) {
      if (!discovery.noteNewer(problem)) setNotice('We couldn’t save your choice. Check your connection and try again.');
    }
    setBusy(false);
  };

  if (discovery.newer) return <Message title="Refresh to keep going." text="Your Home Discovery was saved by a newer version of Feels Like Home. Your answers are safe."><Button onClick={() => window.location.reload()}>Refresh</Button></Message>;
  if (status === 'error') return <Message title="We couldn’t open your Home Discovery." text="Your saved preferences are unchanged. Check your connection and try again."><Button onClick={() => open().catch(() => {})}>Try again</Button></Message>;
  if (!draft || !param) return <VNextFrame><p className="vn-loading" role="status">Opening your Home Discovery…</p></VNextFrame>;

  if (revealing && saved) {
    const progress = progressView({ ...draft, path: 'full' }, REVEAL);
    const done = { ...progress, stages: progress.stages.map((entry) => (entry.id === REVEAL ? entry : { ...entry, state: 'done' })) };
    if (saved.personality && saved.path === 'full') {
      return (
        <VNextFrame path="full" progress={done}>
          <PersonalityCard personality={saved.personality} reveal={justConfirmed.current} titleRef={titleRef} as="h1">
            <Button onClick={() => leaveAfter(null, '/homes')} busy={busy}>Go to My Homes<span aria-hidden="true"> →</span></Button>
            {notice && <p className="vn-notice" role="alert">{notice}</p>}
          </PersonalityCard>
        </VNextFrame>
      );
    }
    return <Message title="Your priorities are ready." text="You can find everything you’ve told us in your Home Profile."><Button onClick={() => leaveAfter(null, '/homes')} busy={busy}>Go to My Homes</Button>{notice && <p className="vn-notice" role="alert">{notice}</p>}</Message>;
  }

  const at = stage || draft.progress.stage;
  const progress = progressView(draft, at);
  const unsaved = notice || error || (discovery.saveState === 'error' ? 'We couldn’t save your latest change. We’ll try again when you continue.' : null);
  const alert = unsaved && at !== 'rank' && <p className="vn-notice" role="alert">{unsaved}</p>;
  const back = () => travel((current) => goToStage(current, previousStage(goToStage(current, at))));
  const footers = {
    lifestyle: () => <Footer onBack={back} count={lifestyleAnswers(draft).length} onNext={() => travel((current) => continueStage(goToStage(current, at)))} nextLabel="Continue" busy={busy}>{alert}</Footer>,
    selections: () => <Footer onBack={back} count={selectionsView(draft).selectedCount} onNext={() => travel((current) => continueStage(goToStage(current, at)))} nextLabel="Continue" busy={busy}>{alert}</Footer>,
    rank: () => !conflicts.length && <Footer onBack={back} onNext={confirm} nextLabel="Confirm preferences" busy={busy} />,
  };
  return (
    <VNextFrame path={draft.path} progress={at === 'basics' && !draft.progress.visited.some((id) => id !== 'basics') ? null : progress} footer={footers[at]?.()}>
      {at === 'basics' && (
        <>
          <BasicsScreen draft={draft} attempt={attempt} titleRef={titleRef} busy={busy} onStart={start}
            searchType={searchType} missingType={missingType} onSearchType={buying ? null : (key) => { setChosenType(key); setMissingType(false); }}
            onRenter={() => services.leave(DISCOVERY_HANDOFF_PATH)}
            onExploreFirst={services.exploreFirst && isCoBuyer && !confirmed ? () => leaveAfter(services.exploreFirst, '/homes') : null} />
          {alert}
        </>
      )}
      {at === 'lifestyle' && <LifestyleScreen answers={lifestyleAnswers(draft)} attempt={attempt} titleRef={titleRef} />}
      {at === 'selections' && <SelectionsScreen draft={draft} attempt={attempt} titleRef={titleRef} number={progress.number} />}
      {at === 'rank' && (conflicts.length
        ? <ConflictScreen conflict={conflicts[0]} total={conflicts.length} busy={busy} error={notice} onKeep={resolve} onBack={() => setConflicts([])} />
        : <RankScreen draft={draft} attempt={attempt} titleRef={titleRef} number={progress.number} notice={unsaved} onEdit={(target) => travel((current) => goToStage(current, target))} />)}
      {dialog}
    </VNextFrame>
  );
}
