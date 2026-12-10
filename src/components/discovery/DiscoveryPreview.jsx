'use client';

import { useEffect, useMemo } from 'react';
import HomeDiscovery from '@/components/discovery/HomeDiscovery';
import { createHomeDiscoveryDraft, moveCollectionItem, normalizeHomeDiscoveryDraft, selectPreset } from '@/lib/homeDiscoveryDraft';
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
//   state=error      the draft cannot be opened
//   state=savefail   a new buyer whose saves fail until
//                    <html data-nd-preview-save-fails> is removed (the
//                    browser tests set and clear it to simulate an outage)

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

function fixture(state) {
  if (state === 'returning') {
    const confirmed = returningConfirmed();
    let draft = createHomeDiscoveryDraft(confirmed);
    for (const id of ['kitchen.countertop-seating', 'kitchen.walk-in-pantry', 'kitchen.eat-in-kitchen', 'architectural.large-windows']) draft = selectPreset(draft, id);
    draft = moveCollectionItem(selectPreset(draft, 'lifestyle.walk-in-closet'), 'features:Walk-in Closets', 'nice');
    draft = { ...draft, answers: { participation: 'with_co_buyer', realtorInvolvement: 'working_with_one' } };
    return { confirmed, draft: normalizeHomeDiscoveryDraft(draft), role: 'owner', initialChoice: 'home_buy', onboardingComplete: true };
  }
  if (state === 'cobuyer') return { confirmed: null, draft: createHomeDiscoveryDraft(null), role: 'co_buyer', invitedBy: 'Jordan', onboardingComplete: false };
  return { confirmed: null, draft: createHomeDiscoveryDraft(null), role: 'owner', onboardingComplete: false, fail: state === 'error', saveFails: state === 'savefail' };
}

const savesFail = () => typeof document !== 'undefined' && document.documentElement.hasAttribute('data-nd-preview-save-fails');

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export default function DiscoveryPreview({ state = 'new' }) {
  const data = useMemo(() => fixture(state), [state]);
  useEffect(() => {
    if (data.saveFails) document.documentElement.setAttribute('data-nd-preview-save-fails', '');
  }, [data]);
  const services = useMemo(() => {
    let stored = data.draft;
    let revision = 1;
    return {
      async open() {
        await wait(120);
        if (data.fail) throw new Error('preview: open failed');
        return { draft: stored, revision, confirmed: data.confirmed };
      },
      async update(operation) {
        await wait(80);
        if (savesFail()) throw new Error('preview: save failed');
        stored = normalizeHomeDiscoveryDraft(operation(stored));
        revision += 1;
        return { draft: stored, revision };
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
