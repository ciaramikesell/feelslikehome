'use client';

import { useEffect, useMemo } from 'react';
import HomeDiscovery from '@/components/discovery/HomeDiscovery';
import {
  addCustomFeature, createHomeDiscoveryDraft, moveCollectionItem, normalizeHomeDiscoveryDraft, planHomeDiscoveryConfirmation, relaxFirmRequirement,
  resolveConfirmationConflict, selectPreset, setSearchEssential,
} from '@/lib/homeDiscoveryDraft';
import { CONFLICTS_UNRESOLVED, DRAFT_CONFLICT, HomeDiscoveryConflictError, HomeDiscoveryNewerDraftError } from '@/lib/supabase/homeDiscoveryDrafts';
import { addCriterion } from '@/lib/searchProfile';
import { defaultPriorities } from '@/lib/constants';

// Development-only preview of Home Discovery (/dev/discovery): the real
// screens with deterministic fixtures and an in-memory draft. No sign-in, no
// Supabase, nothing saved anywhere. Fixtures illustrate states; they are not
// defaults.
//
//   state=new        a new buyer: nothing confirmed, nothing preselected
//   state=returning  an existing buyer: confirmed essentials and priorities
//                    (already sorted) plus a few Fresh Picks in the draft
//   state=cobuyer    an invited co-buyer with an empty document of their own
//   state=conflict   a returning buyer whose budget changed elsewhere while
//                    Discovery was open (the conflict-resolution card)
//   state=error      the draft cannot be opened
//   state=savefail   a new buyer whose saves fail until
//                    <html data-nd-preview-save-fails> is removed (the
//                    browser tests set and clear it to simulate an outage);
//                    <html data-nd-preview-confirm-fails> does the same for
//                    confirmation; data-nd-preview-confirm-response-lost and
//                    data-nd-preview-status-fails simulate a lost response

function returningConfirmed() {
  let p = defaultPriorities();
  p = { ...p, searchType: 'purchase', onboardingSearchType: 'home_buy' };
  p.budget = { value: '650000', tier: 'must' };
  p.bedsMin = { value: '3', tier: 'must' };
  p.bathsMin = { value: '2', tier: 'nice' };
  p.sqftTarget = { value: '1500', tier: 'nice' };
  p.garageSpacesMin = { value: '1', tier: 'nice' };
  const add = (categoryKey, label, tier, source) => { p = addCriterion(p, { categoryKey, label, kind: 'check', ...(source ? { source } : {}) }, tier); };
  add('features', 'Home office', 'must');
  add('features', 'Kitchen Island', 'must');
  add('exterior', 'Fenced yard', 'must');
  add('features', 'Finished basement', 'must');
  add('features', 'Guest Bedroom', 'important');
  add('exterior', 'Workshop Space', 'important');
  add('features', 'Fireplace', 'important');
  add('features', 'Formal Dining Room', 'nice');
  add('exterior', 'Garden Space', 'nice');
  return JSON.parse(JSON.stringify(p));
}

// The approved Figma collection: 24 features, 4 of them still Fresh Picks.
const SORTED_PICKS = [
  ['kitchen.walk-in-pantry', 'important'], ['kitchen.windows-overlooking-yard', 'nice'], ['lifestyle.private-primary-bathroom', 'must'],
  ['lifestyle.walk-in-closet', 'nice'], ['additional.attached-garage', 'important'], ['outdoor.patio-deck', 'important'],
  ['outdoor.open-lawn', 'nice'], ['architectural.hardwood-floors', 'important'], ['architectural.high-ceilings', 'nice'],
  ['functionality.main-floor-bedroom', 'important'],
];
const FRESH_PICKS_IDS = ['kitchen.countertop-seating', 'kitchen.eat-in-kitchen', 'architectural.large-windows', 'outdoor.swimming-pool'];

function returningDraft(confirmed) {
  let draft = createHomeDiscoveryDraft(confirmed);
  for (const [id, bucket] of SORTED_PICKS) {
    draft = selectPreset(draft, id);
    const item = Object.values(draft.collection).sort((a, b) => b.seq - a.seq)[0];
    draft = moveCollectionItem(draft, item.key, bucket);
  }
  for (const id of FRESH_PICKS_IDS) draft = selectPreset(draft, id);
  draft = addCustomFeature(draft, 'Reading nook');
  draft = moveCollectionItem(draft, Object.values(draft.collection).sort((a, b) => b.seq - a.seq)[0].key, 'nice');
  return { ...draft, answers: { participation: 'with_co_buyer', realtorInvolvement: 'working_with_one' } };
}

function fixture(state) {
  if (state === 'returning') {
    const confirmed = returningConfirmed();
    return { confirmed, draft: normalizeHomeDiscoveryDraft(returningDraft(confirmed)), role: 'owner', initialChoice: 'home_buy', onboardingComplete: true };
  }
  if (state === 'conflict') {
    // Discovery began when the budget was $600,000; it was then changed to
    // $650,000 elsewhere (My Search) while the draft says $700,000, flexible.
    const confirmed = returningConfirmed();
    const atStart = { ...confirmed, budget: { value: '600000', tier: 'must' } };
    let draft = returningDraft(atStart);
    draft = relaxFirmRequirement(setSearchEssential(draft, 'budget', { value: '700000' }), 'budget');
    return { confirmed, draft: normalizeHomeDiscoveryDraft(draft), role: 'owner', initialChoice: 'home_buy', onboardingComplete: true };
  }
  if (state === 'cobuyer') return { confirmed: null, draft: createHomeDiscoveryDraft(null), role: 'co_buyer', invitedBy: 'Jordan', onboardingComplete: false };
  return { confirmed: null, draft: createHomeDiscoveryDraft(null), role: 'owner', onboardingComplete: false, fail: state === 'error', saveFails: state === 'savefail', newer: state === 'newer' };
}

const savesFail = () => typeof document !== 'undefined' && document.documentElement.hasAttribute('data-nd-preview-save-fails');
// <html data-nd-preview-confirm-fails> makes confirmation fail (an outage).
const confirmFails = () => typeof document !== 'undefined' && document.documentElement.hasAttribute('data-nd-preview-confirm-fails');
// <html data-nd-preview-confirm-response-lost> lets confirmation succeed but
// loses its response (the write happens, the browser sees an error);
// <html data-nd-preview-status-fails> makes the read-only status check fail.
// <html data-nd-preview-newer> (or ?state=newer from the start): a later app
// version has saved the draft.
const flag = (name) => typeof document !== 'undefined' && document.documentElement.hasAttribute(name);

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export default function DiscoveryPreview({ state = 'new' }) {
  const data = useMemo(() => fixture(state), [state]);
  useEffect(() => {
    if (data.saveFails) document.documentElement.setAttribute('data-nd-preview-save-fails', '');
  }, [data]);
  const services = useMemo(() => {
    let stored = data.draft;
    let revision = 1;
    let status = 'in_progress';
    let confirmed = data.confirmed;
    let privateContext = null;
    let confirmation = null;
    const refuseNewer = () => { if (data.newer || flag('data-nd-preview-newer')) throw new HomeDiscoveryNewerDraftError(); };
    const record = () => {
      // Lets the browser tests see what confirmation wrote, and how often.
      document.documentElement.dataset.ndPreviewConfirmations = String((Number(document.documentElement.dataset.ndPreviewConfirmations) || 0) + 1);
      window.__flhPreviewConfirmed = { priorities: confirmed, privateContext };
    };
    return {
      async open() {
        await wait(120);
        if (data.fail) throw new Error('preview: open failed');
        refuseNewer();
        return { draft: stored, revision, confirmed, privateContext };
      },
      async update(operation) {
        await wait(80);
        refuseNewer();
        if (savesFail()) throw new Error('preview: save failed');
        if (status !== 'in_progress') throw new HomeDiscoveryConflictError(DRAFT_CONFLICT, 'preview: draft closed');
        stored = normalizeHomeDiscoveryDraft(operation(stored));
        revision += 1;
        return { draft: stored, revision };
      },
      async review() {
        await wait(100);
        refuseNewer();
        if (status !== 'in_progress') throw new HomeDiscoveryConflictError(DRAFT_CONFLICT, 'preview: draft closed');
        const { changes, conflicts } = planHomeDiscoveryConfirmation(stored, confirmed);
        return { reviewedRevision: revision, changes, conflicts, confirmed };
      },
      async resolve(conflictId, choice) {
        await wait(100);
        if (savesFail()) throw new Error('preview: save failed');
        stored = normalizeHomeDiscoveryDraft(resolveConfirmationConflict(stored, conflictId, choice, confirmed));
        revision += 1;
        return { draft: stored, revision };
      },
      // The same contract as confirmHomeDiscoveryDraft: all or nothing, the
      // reviewed revision must still be current, and a repeated id is a no-op.
      async confirm({ reviewedRevision, confirmationId }) {
        await wait(250);
        if (status === 'confirmed') {
          if (confirmation === confirmationId) return { outcome: 'already_confirmed', revision };
          throw new HomeDiscoveryConflictError(DRAFT_CONFLICT, 'preview: already confirmed');
        }
        if (confirmFails()) throw new Error('preview: confirmation failed');
        if (reviewedRevision !== revision) throw new HomeDiscoveryConflictError(DRAFT_CONFLICT, 'preview: draft changed');
        const plan = planHomeDiscoveryConfirmation(stored, confirmed);
        if (plan.conflicts.length) throw new HomeDiscoveryConflictError(CONFLICTS_UNRESOLVED, 'preview: conflicts', plan.conflicts);
        confirmed = plan.priorities;
        if (plan.privateContext) privateContext = plan.privateContext;
        status = 'confirmed';
        confirmation = confirmationId;
        record();
        if (flag('data-nd-preview-confirm-response-lost')) throw new TypeError('preview: Failed to fetch (response lost)');
        return { outcome: 'confirmed', revision, changes: plan.changes };
      },
      async confirmationStatus(confirmationId) {
        await wait(60);
        if (flag('data-nd-preview-status-fails')) throw new TypeError('preview: Failed to fetch');
        if (status === 'confirmed') return confirmation === confirmationId ? 'confirmed' : 'other';
        return 'in_progress';
      },
      async completeOnboarding() {
        await wait(120);
        document.documentElement.dataset.ndPreviewOnboarded = 'personalize';
      },
      async saveHomeFirst() { await wait(120); },
      leave(href) { document.documentElement.dataset.ndPreviewLeft = href; },
    };
  }, [data]);
  return (
    <HomeDiscovery
      services={services}
      basePath="/dev/discovery"
      role={data.role}
      invitedBy={data.invitedBy || null}
      initialChoice={data.initialChoice || null}
      onboardingComplete={data.onboardingComplete}
    />
  );
}
