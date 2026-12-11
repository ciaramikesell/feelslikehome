'use client';

import { useEffect, useMemo } from 'react';
import HomeProfile from '@/components/profile/HomeProfile';
import {
  addCustomFeature, createHomeDiscoveryDraft, moveCollectionItem, normalizeHomeDiscoveryDraft, planHomeDiscoveryConfirmation, selectPreset,
  setDiscoveryStep, setImportantDestinations, setNearbyAmenities, setNeighborhoodSettings,
} from '@/lib/homeDiscoveryDraft';
import { CONFLICTS_UNRESOLVED, DRAFT_CONFLICT, HomeDiscoveryConflictError } from '@/lib/supabase/homeDiscoveryDrafts';
import { addCriterion } from '@/lib/searchProfile';
import { defaultPriorities } from '@/lib/constants';
import { prioritiesForExplicitSave } from '@/lib/searchIntent';

// Development-only preview of the Home Profile (/dev/profile): the real
// screen with deterministic fixtures and in-memory storage. No sign-in, no
// Supabase, nothing saved anywhere. Fixtures illustrate states; they are not
// defaults, and the people in them are labelled sample data.
//
//   state=revealed   right after Discovery: the reveal (returning fixture)
//   state=returning  a returning buyer: 24 confirmed features, essentials,
//                    location and private destinations; Realtor invitation pending
//   state=empty      a buyer who chose "Save a home first": nothing confirmed
//   state=few        two features: the neutral wording
//   state=draft      returning, with an unfinished Discovery of their own
//   state=cobuyer    an invited co-buyer (their own preferences; the owner joined)
//   state=team       returning, with a co-buyer and a Realtor connected
//   state=large      40 features, long custom names
//
// <html> attributes the browser tests set to simulate trouble:
//   data-nd-preview-save-fails           every write fails (an outage)
//   data-nd-preview-save-response-lost   the write happens, its answer is lost
//   data-nd-preview-offline-after-loss   with the above: the connection then
//                                        stays down (save-fails is set) until cleared
//   data-nd-preview-edit-elsewhere       before the next write, the budget is
//                                        changed to $700,000 · Flexible "in another tab"
//   data-nd-preview-other-edit-elsewhere before the next write, Fireplace is
//                                        moved to Must Have "in another tab"

const essentials = (p) => ({
  ...p,
  budget: { value: '650000', tier: 'must' },
  bedsMin: { value: '3', tier: 'must' },
  bathsMin: { value: '2', tier: 'nice' },
  sqftTarget: { value: '1500', tier: 'nice' },
  garageSpacesMin: { value: '1', tier: 'nice' },
});

function seed() {
  let p = { ...defaultPriorities(), searchType: 'purchase', onboardingSearchType: 'home_buy' };
  const add = (categoryKey, label, tier) => { p = addCriterion(p, { categoryKey, label, kind: 'check' }, tier); };
  [['features', 'Home office', 'must'], ['features', 'Kitchen Island', 'must'], ['exterior', 'Fenced yard', 'must'], ['features', 'Finished basement', 'must'],
    ['features', 'Guest Bedroom', 'important'], ['exterior', 'Workshop Space', 'important'], ['features', 'Fireplace', 'important'],
    ['features', 'Formal Dining Room', 'nice'], ['exterior', 'Garden Space', 'nice']].forEach((entry) => add(...entry));
  return essentials(p);
}

const SORTED = [
  ['kitchen.walk-in-pantry', 'important'], ['kitchen.windows-overlooking-yard', 'important'], ['lifestyle.private-primary-bathroom', 'must'],
  ['lifestyle.walk-in-closet', 'nice'], ['additional.attached-garage', 'important'], ['outdoor.patio-deck', 'important'],
  ['outdoor.open-lawn', 'nice'], ['architectural.hardwood-floors', 'important'], ['architectural.high-ceilings', 'important'],
  ['functionality.single-floor-living', 'must'], ['kitchen.countertop-seating', 'important'], ['kitchen.eat-in-kitchen', 'important'],
  ['architectural.large-windows', 'important'], ['architectural.original-details', 'nice'], ['architectural.exposed-brick-beams', 'nice'],
];

function confirmedFrom(start, picks, extra = (draft) => draft) {
  let draft = createHomeDiscoveryDraft(start);
  for (const [id, bucket] of picks) {
    draft = selectPreset(draft, id);
    const item = Object.values(draft.collection).sort((a, b) => b.seq - a.seq)[0];
    draft = moveCollectionItem(draft, item.key, bucket);
  }
  draft = extra(draft);
  const plan = planHomeDiscoveryConfirmation(draft, start);
  return { confirmed: JSON.parse(JSON.stringify(plan.priorities)), privateContext: plan.privateContext || { importantDestinations: [] } };
}

const location = (draft) => setImportantDestinations(
  setNearbyAmenities(setNeighborhoodSettings(draft, ['small_town', 'lakeside']), [
    { key: 'parks_trails', label: 'Parks and walking trails' }, { key: 'water', label: 'Lakes, rivers and beaches' },
  ]),
  [{ label: 'Work', address: '200 Main Street', maxDriveMinutes: 30 }, { label: 'Family', address: 'Maple Grove', maxDriveMinutes: 20 }],
);

const ME = { userId: 'me', role: 'owner', displayName: 'You', isYou: true };
const SOLO = { people: [ME], realtorInvitations: [{ id: 'inv-1', direction: 'buyer_to_realtor', email: 'realtor@example.com', status: 'pending', expiresAt: '2099-01-01T00:00:00Z', token: null }] };

function fixture(state) {
  if (state === 'empty') {
    return { confirmed: { ...defaultPriorities(), searchType: 'purchase', onboardingSearchType: 'home_buy' }, privateContext: { importantDestinations: [] }, team: { people: [ME], realtorInvitations: [] } };
  }
  if (state === 'few') {
    return { ...confirmedFrom({ ...defaultPriorities(), searchType: 'purchase', onboardingSearchType: 'home_buy', budget: { value: '450000', tier: 'important' } }, [['lifestyle.home-office', 'must'], ['outdoor.fenced-yard', 'important']]), team: SOLO };
  }
  if (state === 'cobuyer') {
    return {
      ...confirmedFrom(essentials({ ...defaultPriorities(), searchType: 'purchase', onboardingSearchType: 'home_buy' }), [['kitchen.peninsula-island', 'must'], ['outdoor.swimming-pool', 'nice'], ['architectural.fireplace', 'important'], ['lifestyle.guest-bedroom', 'important']]),
      role: 'co_buyer',
      team: { people: [{ ...ME, role: 'co_buyer' }, { userId: 'owner', role: 'owner', displayName: 'Jordan (sample)', isYou: false }], realtorInvitations: [] },
    };
  }
  if (state === 'large') {
    const extra = (draft) => ['Covered spot for muddy boots by the back door', 'Room for a long family table and extra chairs', 'Step-free route from the driveway to the kitchen',
      'Deep windowsill for starting seedlings', 'A sunny corner for a reading chair and bookcase', 'Wall space for a shared family calendar', 'Closet with room for a fold-away work surface']
      .reduce((current, text) => {
        const next = addCustomFeature(current, text);
        const item = Object.values(next.collection).sort((a, b) => b.seq - a.seq)[0];
        return moveCollectionItem(next, item.key, 'nice');
      }, location(draft));
    const more = [...SORTED, ['lifestyle.playroom', 'must'], ['additional.full-basement', 'must'], ['additional.walkout-basement', 'must'], ['additional.detached-garage', 'must'],
      ['functionality.main-floor-bedroom', 'important'], ['functionality.ada-accessibility', 'important'], ['outdoor.waterfront', 'important'], ['outdoor.swimming-pool', 'important']];
    return { ...confirmedFrom(seed(), more, extra), team: SOLO };
  }
  const base = { ...confirmedFrom(seed(), SORTED, location), team: SOLO };
  if (state === 'team') {
    return { ...base, team: { people: [ME, { userId: 'co', role: 'co_buyer', displayName: 'Sam (sample)', isYou: false }, { userId: 'r', role: 'realtor', displayName: 'Alex Rivera (sample)', isYou: false }], realtorInvitations: [] } };
  }
  if (state === 'draft') {
    const draft = setDiscoveryStep(selectPreset(createHomeDiscoveryDraft(base.confirmed), 'lifestyle.playroom'), 4);
    return { ...base, discovery: { status: 'in_progress', revision: 3, draft } };
  }
  return base;
}

const flag = (name) => typeof document !== 'undefined' && document.documentElement.hasAttribute(name);
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
let clock = Date.parse('2026-12-10T12:00:00Z');
const stamp = () => { clock += 1000; return new Date(clock).toISOString(); };

export default function ProfilePreview({ state = 'returning' }) {
  const data = useMemo(() => fixture(state), [state]);
  const initial = useMemo(() => ({
    confirmed: data.confirmed, updatedAt: '2026-12-10T11:00:00.000Z', privateContext: data.privateContext,
    discovery: data.discovery || { status: 'confirmed', revision: 2, draft: null },
  }), [data]);
  useEffect(() => {
    document.documentElement.dataset.ndPreviewWrites = '0';
    window.__flhPreviewProfile = { priorities: initial.confirmed, privateContext: initial.privateContext };
  }, [initial]);
  const services = useMemo(() => {
    let stored = { ...initial };
    let draftRow = { ...initial.discovery };
    let confirmation = null;
    const record = () => {
      document.documentElement.dataset.ndPreviewWrites = String((Number(document.documentElement.dataset.ndPreviewWrites) || 0) + 1);
      window.__flhPreviewProfile = { priorities: stored.confirmed, privateContext: stored.privateContext };
    };
    // "Another tab" saves first, once.
    const elsewhere = () => {
      if (flag('data-nd-preview-edit-elsewhere')) {
        document.documentElement.removeAttribute('data-nd-preview-edit-elsewhere');
        stored = { ...stored, confirmed: { ...stored.confirmed, budget: { value: '700000', tier: 'important' } }, updatedAt: stamp() };
      }
      if (flag('data-nd-preview-other-edit-elsewhere')) {
        document.documentElement.removeAttribute('data-nd-preview-other-edit-elsewhere');
        const features = stored.confirmed.features || {};
        stored = { ...stored, confirmed: { ...stored.confirmed, features: { ...features, tiers: { ...(features.tiers || {}), Fireplace: 'must' } } }, updatedAt: stamp() };
      }
      window.__flhPreviewProfile = { priorities: stored.confirmed, privateContext: stored.privateContext };
    };
    return {
      async load() {
        await wait(60);
        if (flag('data-nd-preview-save-fails')) throw new TypeError('preview: Failed to fetch');
        return { ...stored, discovery: draftRow };
      },
      // Compare-and-swap, as writeConfirmedPrioritiesIfUnchanged.
      async writePriorities({ priorities, expectedUpdatedAt }) {
        await wait(150);
        elsewhere();
        if (flag('data-nd-preview-save-fails')) throw new TypeError('preview: Failed to fetch');
        if (stored.updatedAt !== expectedUpdatedAt) return { saved: false };
        stored = { ...stored, confirmed: prioritiesForExplicitSave(priorities), updatedAt: stamp() };
        record();
        if (flag('data-nd-preview-save-response-lost')) {
          document.documentElement.removeAttribute('data-nd-preview-save-response-lost');
          if (flag('data-nd-preview-offline-after-loss')) document.documentElement.setAttribute('data-nd-preview-save-fails', '');
          throw new TypeError('preview: Failed to fetch (response lost)');
        }
        return { saved: true, updatedAt: stored.updatedAt };
      },
      async saveDraft(draft, expectedRevision) {
        await wait(100);
        if (flag('data-nd-preview-save-fails')) throw new TypeError('preview: Failed to fetch');
        if ((draftRow?.revision || 0) !== expectedRevision) throw new HomeDiscoveryConflictError(DRAFT_CONFLICT);
        draftRow = { status: 'in_progress', revision: expectedRevision + 1, draft: normalizeHomeDiscoveryDraft(draft) };
        return { revision: draftRow.revision, status: 'in_progress' };
      },
      // As confirm_home_discovery_draft: all or nothing; a repeat is a no-op.
      async confirm({ reviewedRevision, confirmationId }) {
        await wait(200);
        if (draftRow.status === 'confirmed') {
          if (confirmation === confirmationId) return { outcome: 'already_confirmed' };
          throw new HomeDiscoveryConflictError(DRAFT_CONFLICT);
        }
        if (flag('data-nd-preview-save-fails')) throw new TypeError('preview: Failed to fetch');
        if (reviewedRevision !== draftRow.revision) throw new HomeDiscoveryConflictError(DRAFT_CONFLICT);
        const plan = planHomeDiscoveryConfirmation(draftRow.draft, stored.confirmed);
        if (plan.conflicts.length) throw new HomeDiscoveryConflictError(CONFLICTS_UNRESOLVED, 'conflicts', plan.conflicts);
        stored = { ...stored, confirmed: plan.priorities, privateContext: plan.privateContext || stored.privateContext, updatedAt: stamp() };
        draftRow = { status: 'confirmed', revision: draftRow.revision + 1, draft: draftRow.draft };
        confirmation = confirmationId;
        record();
        if (flag('data-nd-preview-save-response-lost')) {
          document.documentElement.removeAttribute('data-nd-preview-save-response-lost');
          throw new TypeError('preview: Failed to fetch (response lost)');
        }
        return { outcome: 'confirmed' };
      },
      async confirmationStatus(confirmationId) {
        await wait(40);
        if (draftRow.status === 'confirmed') return confirmation === confirmationId ? 'confirmed' : 'other';
        return 'in_progress';
      },
    };
  }, [initial]);
  const team = {
    search: { id: 'preview-search', user_id: data.role === 'co_buyer' ? 'owner' : 'me' },
    userId: 'me',
    isOwner: data.role !== 'co_buyer',
    participantCount: data.team.people.filter((person) => person.role !== 'realtor').length,
    memberUserId: null,
    people: data.team.people,
    realtorInvitations: data.team.realtorInvitations,
  };
  return (
    <HomeProfile
      services={services}
      initial={initial}
      role={data.role || 'owner'}
      searchLabel={state === 'team' ? 'Your search' : null}
      team={team}
      reveal={state === 'revealed'}
      discoveryPath="/dev/discovery"
      homesHref="#homes"
      leave={(href) => { document.documentElement.dataset.ndPreviewLeft = href; }}
    />
  );
}
