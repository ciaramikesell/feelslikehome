'use client';

// Development-only preview of the Touring Experience D1 (/dev/touring): the
// real screens with deterministic fixtures and an in-memory tour store that
// follows the same rules as start_home_tour (operation ledger, compare-and-
// swap on revision, archived homes refused). No sign-in, no Supabase, nothing
// saved anywhere but this browser's localStorage (so a reload and a second
// tab see the same "database"). Fixtures are labelled sample data.
//
//   /dev/touring?screen=board[&view=tour|toured|favorites|archived][&flag=off]
//     flag=off renders the board exactly as with FLH_TOURING_EXPERIENCE off
//   /dev/touring?screen=visit&home=<fixture id>
//     want · started · empty (no priorities) · complete · listing (only a
//     listing fact unknown) · gaps · archived
//
// <html> attributes the browser tests set to simulate trouble:
//   data-tx-preview-response-lost   the write happens, its answer is lost (once)
//   data-tx-preview-fails           every write fails before reaching the store
// window.__flhTourStore             the store, for assertions
// document.documentElement.dataset.txPreviewWrites   committed writes
import { useEffect, useMemo, useState } from 'react';
import HomesBoard from '@/components/HomesBoard';
import BeforeYourVisit from '@/components/touring/BeforeYourVisit';
import { addCriterion } from '@/lib/searchProfile';
import { defaultPriorities, normalizePriorities } from '@/lib/constants';
import { TOUR_HOME_ARCHIVED } from '@/lib/supabase/tourReflections';

const STORE_KEY = 'flh-dev-touring-store';
const PHOTOS = ['/images/Warm Cottage.png', '/images/onboarding/front-porch.webp', '/images/onboarding/fenced-yard.webp', '/images/onboarding/deck-patio.webp'];

export function previewPriorities(kind = 'full') {
  if (kind === 'none') return null;
  // Only a listing fact is selected: a visit can't answer it.
  if (kind === 'listing') return normalizePriorities({ ...defaultPriorities(), searchType: 'purchase', onboardingSearchType: 'home_buy', budget: { value: '650000', tier: 'must' } });
  let p = { ...defaultPriorities(), searchType: 'purchase', onboardingSearchType: 'home_buy' };
  const add = (categoryKey, label, tier) => { p = addCriterion(p, { categoryKey, label, kind: 'check' }, tier); };
  [['features', 'Home office', 'must'], ['exterior', 'Fenced yard', 'must'], ['features', 'Finished basement', 'must'],
    ['features', 'Kitchen Island', 'important'], ['exterior', 'Workshop Space', 'important'], ['features', 'Fireplace', 'important'],
    ['features', 'Walk-in Pantry', 'important'], ['features', 'Double Vanity', 'important'], ['features', 'Soaking Tub', 'important'],
    ['features', 'High Ceilings', 'important'], ['features', 'A sunny reading nook', 'important'],
    ['features', 'Formal Dining Room', 'nice']].forEach((entry) => add(...entry));
  return normalizePriorities({ ...p, budget: { value: '650000', tier: 'must' }, bedsMin: { value: '3', tier: 'must' }, bathsMin: { value: '2', tier: 'nice' } });
}

const base = (id, address, extra = {}) => ({
  id, address, createdAt: `2026-12-0${(id.charCodeAt(id.length - 1) % 9) + 1}T12:00:00Z`, userId: 'me', photoUrl: '', price: '585000', beds: '3', baths: '2', sqft: '1850',
  status: 'Saved', touredAt: null, isFavorite: false, reaction: null, ratings: {}, checks: {}, notes: '', pros: '', cons: '',
  homeLayout: [], homeCondition: [], coordinateStatus: 'unresolved', listingImport: null, ...extra,
});
const ID = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;

// Sample data. Every lifecycle combination the board shows.
export const PREVIEW_HOMES = [
  base(ID(1), '418 Linden Avenue', { status: 'Want to Tour', photoUrl: PHOTOS[0], checks: { 'features:Fireplace': true }, price: '612000' }),
  base(ID(2), '27 Orchard Lane', { status: 'Want to Tour', photoUrl: PHOTOS[1], checks: { 'features:Home office': true }, beds: '4' }),
  base(ID(3), '1102 Maple Ridge Road', { status: 'Saved', photoUrl: PHOTOS[2], isCollaborative: true, coBuyerWantsToTour: true }),
  base(ID(4), '9 Harbor View Court', { status: 'Want to Tour', touredAt: '2026-11-22T16:00:00Z', photoUrl: PHOTOS[3] }),
  base(ID(5), '350 Willow Bend', { status: 'Saved', isFavorite: true, touredAt: '2026-11-15T16:00:00Z' }),
  base(ID(6), '78 Cedar Street', { status: 'Saved', isFavorite: true }),
  base(ID(7), '64 Birch Hollow', { status: 'Archived', touredAt: '2026-10-30T16:00:00Z', rejectionReason: 'Too far from work' }),
  base(ID(8), '15 Quarry Road, Unit 4B, a long address that wraps on a phone', { status: 'Want to Tour', price: '' }),
];
// A Want to Tour home where every visit-relevant priority is already known.
export const COMPLETE_HOME = base(ID(9), '201 Garden Terrace', {
  status: 'Want to Tour', beds: '4', photoUrl: PHOTOS[0],
  checks: Object.fromEntries(['features:Home office', 'exterior:Fenced yard', 'features:Finished basement', 'features:Kitchen Island', 'exterior:Workshop Space', 'features:Fireplace', 'features:Walk-in Pantry', 'features:Double Vanity', 'features:Soaking Tub', 'features:High Ceilings', 'features:A sunny reading nook'].map((key) => [key, true])),
});

const now = () => new Date().toISOString();
function readStore() {
  try { return JSON.parse(window.localStorage.getItem(STORE_KEY)) || { rows: {}, writes: 0 }; } catch { return { rows: {}, writes: 0 }; }
}
function writeStore(store) {
  window.localStorage.setItem(STORE_KEY, JSON.stringify(store));
  document.documentElement.dataset.txPreviewWrites = String(store.writes);
  window.__flhTourStore = store;
}
const publicRow = (row) => { if (!row) return null; const { applied_ops: _ops, ...rest } = row; return rest; };

// The same decision procedure as public.start_home_tour.
function startHomeTourInMemory({ p_home_id: homeId, p_expected_revision: expected, p_op_id: opId, p_active: active }) {
  const store = readStore();
  const home = [...PREVIEW_HOMES, COMPLETE_HOME].find((h) => h.id === homeId);
  if (!home) return { error: { code: '42501', message: 'not a home in your search' } };
  const row = store.rows[homeId] || null;
  if (row?.applied_ops.some((entry) => entry.op === opId)) return { data: [{ result: 'already_applied', reflection: publicRow(row) }] };
  if ((row ? row.revision : 0) !== expected) return { data: [{ result: 'conflict', reflection: publicRow(row) }] };
  if (active && home.status === 'Archived') return { error: { code: '55000', message: TOUR_HOME_ARCHIVED } };
  const next = row
    ? { ...row, tour_started_at: active ? now() : null, revision: row.revision + 1, updated_at: now() }
    : { id: `preview-${homeId}`, search_id: 'preview-search', home_id: homeId, user_id: 'me', tour_started_at: active ? now() : null, feeling: null, notes: '', reflected_at: null, reflection_updated_at: null, shared_with_user_id: null, share_feeling: false, share_notes: false, revision: 1, applied_ops: [], created_at: now(), updated_at: now() };
  next.applied_ops = [...next.applied_ops, { op: opId, rev: next.revision }].slice(-16);
  store.rows[homeId] = next;
  store.writes += 1;
  writeStore(store);
  return { data: [{ result: 'applied', reflection: publicRow(next) }] };
}

export function createPreviewTourClient() {
  return {
    async rpc(name, args) {
      await new Promise((resolve) => setTimeout(resolve, 250)); // a visible "Saving" moment
      const html = document.documentElement;
      if (name !== 'start_home_tour') return { data: null, error: { code: '42501', message: 'not available in D1' } };
      if (html.hasAttribute('data-tx-preview-fails')) return { data: null, error: { message: 'Failed to fetch' } };
      const result = startHomeTourInMemory(args);
      if (html.hasAttribute('data-tx-preview-response-lost')) {
        html.removeAttribute('data-tx-preview-response-lost');
        return { data: null, error: { message: 'Failed to fetch' } };
      }
      return { data: result.data ?? null, error: result.error ?? null };
    },
  };
}

const recordOf = (row) => row && { tourStartedAt: row.tour_started_at, reflectedAt: row.reflected_at, revision: row.revision };

export default function TouringPreview({ screen, homeId, flagOff = false }) {
  const [store, setStore] = useState(null);
  const client = useMemo(() => createPreviewTourClient(), []);
  useEffect(() => { const s = readStore(); writeStore(s); setStore(s); }, []);
  if (!store) return null;

  if (screen === 'visit') {
    const kind = homeId === 'empty' ? 'none' : homeId === 'listing' ? 'listing' : 'full';
    const home = homeId === 'complete' ? COMPLETE_HOME : homeId === 'empty' || homeId === 'listing' ? PREVIEW_HOMES[7] : PREVIEW_HOMES.find((h) => h.id === homeId || h.id === ID(Number(homeId))) || PREVIEW_HOMES[0];
    const row = store.rows[home.id] || null;
    const initialRecord = row && { ...recordOf(row), id: row.id, homeId: row.home_id, notes: '', feeling: null, revision: row.revision };
    return (
      <BeforeYourVisit
        key={home.id}
        home={home}
        priorities={previewPriorities(kind)}
        initialRecord={initialRecord}
        client={client}
      />
    );
  }

  const records = Object.fromEntries(Object.values(store.rows).map((row) => [row.home_id, recordOf(row)]));
  return (
    <HomesBoard
      mode="homes"
      userId="preview-me"
      searchId="preview-search"
      initialHomes={PREVIEW_HOMES}
      initialPriorities={previewPriorities()}
      isCollaborative
      touring={flagOff ? null : { available: true, records }}
    />
  );
}
