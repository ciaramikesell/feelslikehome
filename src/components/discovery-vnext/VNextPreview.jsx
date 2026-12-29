'use client';

// Development-only preview: the real screens and the real engine, with sample
// answers kept in memory. No sign-in, no database, nothing saved. Reloading
// starts again.

import { useMemo } from 'react';
import VNextDiscovery from './VNextDiscovery';
import VNextHomeProfile from './VNextHomeProfile';
import CottageSheet from './CottageSheet';
import { choosePath, continueStage, createVNextDraft, moveChip, normalizeVNextDraft, planVNextConfirmation, resolveVNextConflict, setEssential, setFeature, setLifestyleAnswer } from '@/lib/homeDiscoveryVNextDraft';
import { vnextFeature } from '@/lib/homeDiscoveryVNextCatalog';
import { calculateHomePersonality } from '@/lib/homeDiscoveryVNextPersonality';
import { CONFLICTS_UNRESOLVED, HomeDiscoveryConflictError } from '@/lib/supabase/homeDiscoveryDrafts';

const wait = (ms = 60) => new Promise((resolve) => { setTimeout(resolve, ms); });
const failing = () => document.documentElement.hasAttribute('data-vn-preview-fails');
const EMPTY = { places: [], lifestyle: null, path: null, personality: null, revision: 0 };

const ANSWERS = ['working-from-home', 'crafting-making', 'gardening', 'life-with-pets'];
const FEATURES = [['dedicated-home-office', 'must'], ['flexible-bonus-room'], ['garden-space'], ['library'], ['covered-front-porch', 'nice']];

function filled(path, sparse) {
  let draft = continueStage(choosePath(createVNextDraft(null), path));
  if (path === 'full') { if (!sparse) ANSWERS.forEach((id) => { draft = setLifestyleAnswer(draft, id, true); }); draft = continueStage(draft); }
  draft = setEssential(setEssential(draft, 'budget', '650000'), 'bedsMin', '3');
  if (!sparse) FEATURES.forEach(([id, level]) => { draft = setFeature(draft, id, true); if (level) draft = moveChip(draft, vnextFeature(id).key, level); });
  return continueStage(draft);
}

function store(state) {
  const path = state.startsWith('quick') ? 'quick' : 'full';
  let draft = createVNextDraft(null);
  let [confirmed, saved] = [null, EMPTY];
  if (state === 'conflict') {
    confirmed = planVNextConfirmation(setEssential(createVNextDraft(null), 'budget', '600000'), null).priorities;
    draft = setEssential(continueStage(continueStage(choosePath(createVNextDraft(confirmed), 'quick'))), 'budget', '700000');
    confirmed = { ...confirmed, budget: { ...confirmed.budget, value: '650000' } };
  } else if (!['new', 'cobuyer'].includes(state)) draft = filled(path, state === 'sparse');
  if (state === 'profile' || state === 'quick-profile') {
    const plan = planVNextConfirmation(draft, null, EMPTY);
    confirmed = plan.priorities;
    saved = { ...EMPTY, path, lifestyle: plan.lifestyle ?? null, places: [{ label: 'Work', address: '100 Main Street, Springfield', maxDriveMinutes: 30 }], personality: path === 'full' ? calculateHomePersonality({ lifestyle: ANSWERS, confirmed }) : null };
    draft = createVNextDraft(confirmed, saved);
  }
  return { draft, confirmed, saved, revision: 1, done: null };
}

function previewServices(state) {
  const s = store(state);
  const guard = async () => { await wait(); if (failing()) throw new Error('preview: offline'); };
  const plan = (draft = s.draft) => planVNextConfirmation(draft, s.confirmed, s.saved);
  return {
    async open() { await wait(); return { draft: s.draft, confirmed: s.confirmed, saved: s.saved, revision: s.revision }; },
    async update(operation) { await guard(); s.draft = normalizeVNextDraft(operation(s.draft)); s.revision += 1; return { draft: s.draft, revision: s.revision }; },
    async review() { await guard(); return { reviewedRevision: s.revision, conflicts: plan().conflicts, confirmed: s.confirmed }; },
    async resolve(id, choice) { await guard(); s.draft = resolveVNextConflict(s.draft, id, choice, s.confirmed, s.saved); s.revision += 1; return { draft: s.draft }; },
    async confirm({ confirmationId }) {
      await guard();
      const result = plan();
      if (result.conflicts.length) throw new HomeDiscoveryConflictError(CONFLICTS_UNRESOLVED, 'preview: conflicts', result.conflicts);
      const lifestyle = result.lifestyle ?? s.saved.lifestyle;
      s.confirmed = result.priorities;
      s.saved = { ...s.saved, path: s.draft.path, lifestyle, places: result.places ?? s.saved.places, personality: s.draft.path === 'full' ? calculateHomePersonality({ lifestyle, confirmed: s.confirmed }) : null };
      s.done = confirmationId;
      window.__vnPreview = { confirmed: s.confirmed, saved: s.saved };
      return { outcome: 'confirmed' };
    },
    async confirmationStatus(id) { await wait(); return s.done === id ? 'confirmed' : 'in_progress'; },
    async exploreFirst() { await guard(); },
    leave(href) { document.documentElement.dataset.vnLeft = href; },
    async load() { await wait(); return { confirmed: s.confirmed, saved: s.saved }; },
    async savePreferences(edit) { await guard(); const result = plan(edit); if (result.conflicts.length) return { saved: false }; s.confirmed = result.priorities; return { saved: true }; },
    async saveLifestyle(lifestyle) { await guard(); s.saved = { ...s.saved, lifestyle }; },
    async savePlaces(places) { await guard(); s.saved = { ...s.saved, places }; },
    async previewPersonality() { await guard(); return { next: calculateHomePersonality({ lifestyle: s.saved.lifestyle, confirmed: s.confirmed }), revision: 0 }; },
    async keepPersonality(personality) { await guard(); s.saved = { ...s.saved, personality }; },
  };
}

export default function VNextPreview({ state, screen }) {
  if (screen === 'cottage') return <CottageSheet />;
  return <PreviewScreens state={state} screen={screen} />;
}

function PreviewScreens({ state, screen }) {
  const services = useMemo(() => previewServices(state), [state]);
  return (
    <>
      <p className="vn-preview-note">Local preview · sample answers</p>
      {screen === 'profile' ? <VNextHomeProfile services={services} /> : <VNextDiscovery services={services} isCoBuyer={state === 'cobuyer'} />}
    </>
  );
}
