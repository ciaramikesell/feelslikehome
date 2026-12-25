'use client';

// The buyer's private Discovery draft on screen.
//
// No new state model or persistence: every change is one of the pure draft
// operations in src/lib/homeDiscoveryDraft.js, applied at once on screen and
// saved shortly after through `services.update`, which in the app is
// updateHomeDiscoveryDraft (src/lib/supabase/homeDiscoveryDrafts.js): it
// re-reads the stored draft, re-applies the pending operations on top of it
// and saves with the existing revision check, so a change made on another
// device is never overwritten. Operations are deterministic, so re-applying
// them is safe. Nothing here reads or writes confirmed preferences, so Match
// is untouched until the buyer confirms.

import { useCallback, useEffect, useRef, useState } from 'react';
import { NEWER_DRAFT } from '@/lib/homeDiscoveryConfirmation';

const SAVE_DELAY_MS = 600;

export function useDiscoveryDraft(services) {
  const [state, setState] = useState({ status: 'idle', draft: null, confirmed: null, privateContext: null, error: null });
  const [saveState, setSaveState] = useState('idle');
  // A later app version holds the draft: { lostChange } once known. Nothing here
  // can be saved any more, so what was pending is let go and the buyer is told.
  const [newer, setNewer] = useState(null);
  const draftRef = useRef(null);
  const pending = useRef([]);
  const inflight = useRef(null);
  const timer = useRef(null);
  const opening = useRef(null);

  const show = useCallback((draft) => {
    draftRef.current = draft;
    setState((current) => ({ ...current, draft }));
  }, []);

  const noteNewer = useCallback((error) => {
    if (error?.code !== NEWER_DRAFT) return false;
    clearTimeout(timer.current);
    const lostChange = pending.current.length > 0;
    pending.current = [];
    setSaveState('idle');
    setNewer((current) => ({ lostChange: lostChange || Boolean(current?.lostChange) }));
    return true;
  }, []);

  // Creates or resumes this participant's draft (openHomeDiscoveryDraft).
  const open = useCallback(() => {
    if (draftRef.current) return Promise.resolve(draftRef.current);
    if (opening.current) return opening.current;
    setState((current) => ({ ...current, status: 'loading', error: null }));
    opening.current = services.open().then((result) => {
      draftRef.current = result.draft;
      setState({ status: 'ready', draft: result.draft, confirmed: result.confirmed ?? null, privateContext: result.privateContext ?? null, error: null });
      return result.draft;
    }).catch((error) => {
      noteNewer(error);
      setState((current) => ({ ...current, status: 'error', error }));
      throw error;
    }).finally(() => { opening.current = null; });
    return opening.current;
  }, [noteNewer, services]);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    while (inflight.current) await inflight.current;
    if (!pending.current.length) return true;
    const operations = pending.current;
    pending.current = [];
    setSaveState('saving');
    const run = (async () => {
      try {
        const result = await services.update((stored) => operations.reduce((draft, operation) => operation(draft), stored));
        // Anything changed while saving is shown on top of what was saved.
        let shown = result.draft;
        for (const operation of pending.current) {
          try { shown = operation(shown); } catch { /* no longer applicable */ }
        }
        show(shown);
        setSaveState(pending.current.length ? 'pending' : 'saved');
        return true;
      } catch (error) {
        pending.current = [...operations, ...pending.current];
        setSaveState('error');
        if (noteNewer(error)) return false;
        if (typeof console !== 'undefined') console.warn('Discovery draft not saved', error?.code || error?.message);
        return false;
      }
    })();
    inflight.current = run;
    try { return await run; } finally { inflight.current = null; }
  }, [noteNewer, services, show]);

  // Applies one draft operation now and saves it soon. A refused operation
  // (HomeDiscoveryDraftError) throws to the caller and changes nothing.
  const apply = useCallback((operation) => {
    const next = operation(draftRef.current);
    show(next);
    pending.current.push(operation);
    setSaveState('pending');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { flush(); }, SAVE_DELAY_MS);
    return next;
  }, [flush, show]);

  // A draft the server already saved (a resolved conflict) replaces the one on
  // screen. Called only when nothing is pending (after a successful flush).
  // Pass no draft to update only the confirmed preferences.
  const adopt = useCallback((draft, confirmed) => {
    if (draft) show(draft);
    if (confirmed !== undefined) setState((current) => ({ ...current, confirmed }));
  }, [show]);

  // Re-reads the stored draft (another device or tab changed it). Only when
  // nothing is pending, so no unsaved change is ever dropped.
  const reload = useCallback(async () => {
    if (pending.current.length) return draftRef.current;
    const result = await services.open().catch((error) => { noteNewer(error); throw error; });
    draftRef.current = result.draft;
    setState((current) => ({ ...current, status: 'ready', draft: result.draft, confirmed: result.confirmed ?? null, privateContext: result.privateContext ?? current.privateContext, error: null }));
    return result.draft;
  }, [noteNewer, services]);

  // Leaving the page, or the app going to the background, saves what is pending.
  useEffect(() => {
    const onHidden = () => { if (document.visibilityState === 'hidden') flush(); };
    const onLeave = () => { if (pending.current.length) flush(); };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onLeave);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onLeave);
      clearTimeout(timer.current);
    };
  }, [flush]);

  return { ...state, saveState, newer, noteNewer, open, apply, flush, adopt, reload };
}
