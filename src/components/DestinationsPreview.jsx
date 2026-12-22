'use client';

import { useMemo, useState } from 'react';
import HomeDestinations from '@/components/HomeDestinations';
import MatchCriteria from '@/components/MatchCriteria';
import HomesBoard from '@/components/HomesBoard';
import HomesWorkspace from '@/components/HomesWorkspace';
import CompareBoard from '@/components/CompareBoard';
import { normalizePriorities } from '@/lib/constants';
import { applySearchChoice } from '@/lib/onboarding';
import { computeMatch } from '@/lib/matching';
import { evaluateDestinations, mergePersonalDestinations } from '@/lib/personalDestinations';
import { useCommuteObserver } from '@/lib/useCommuteObserver';

// Fixtures for the development-only Package 6 preview
// (src/app/dev/destinations/page.dev.js, never in a production build).
const USER_ID = '00000000-0000-4000-8000-000000000001';
const SEARCH_ID = '00000000-0000-4000-8000-000000000002';

export const PREVIEW_HOMES = [
  { id: '00000000-0000-4000-8000-000000000101', address: '51613 Sass Rd, New Baltimore, MI 48047', price: '335000', beds: '4', baths: '2', sqft: '2080' },
  { id: '00000000-0000-4000-8000-000000000102', address: '214 Lakeview Dr, Chesterfield, MI 48051', price: '362000', beds: '4', baths: '2.5', sqft: '2240' },
  { id: '00000000-0000-4000-8000-000000000103', address: '9 Harbor Point', price: '298000', beds: '3', baths: '2', sqft: '1710' },
].map((home) => ({ ...home, status: 'Saved', checks: {}, ratings: {}, createdAt: '2026-12-01T12:00:00Z', propertyType: 'house' }));

const LEGACY = [{ id: '00000000-0000-4000-8000-000000000201', label: 'Office', address: '500 Woodward Ave, Detroit, MI 48226', maxDriveMinutes: 45, coordinateStatus: 'unresolved' }];
const CONFIRMED = [
  { label: 'Work', address: '500 woodward ave,  Detroit, MI 48226', maxDriveMinutes: 40 }, // the same place as Office
  { label: "Maya's school", address: '27 Anchor Bay Rd, New Baltimore, MI 48047', maxDriveMinutes: 15 },
  { label: "Mom's house", address: '1840 Gratiot Ave, Marine City, MI 48039', maxDriveMinutes: 30 },
  { label: 'Climbing gym', address: '33 Hall Rd, Macomb, MI 48044', maxDriveMinutes: null },
];

function previewPriorities() {
  const next = applySearchChoice(normalizePriorities({}), 'home_buy');
  next.bedsMin = { ...next.bedsMin, value: '4', tier: 'must' };
  next.bathsMin = { ...next.bathsMin, value: '2', tier: 'important' };
  return next;
}

function DetailView({ home, priorities, destinations }) {
  const { setRef, getState } = useCommuteObserver(home, destinations);
  const match = computeMatch(home, priorities, evaluateDestinations(destinations, getState));
  return <div ref={setRef} className="flh-overlay-scroll" style={{ maxWidth: 760, margin: '0 auto', padding: 16, display: 'grid', gap: 24 }}>
    <h1 className="hh-serif" style={{ margin: 0, fontSize: 22 }} data-qa="address">{home.address}</h1>
    <p data-qa="pct" style={{ margin: 0 }}>{match?.pct == null ? 'Match needs more known facts' : `${match.pct}% Match`}</p>
    <HomeDestinations destinations={destinations} getState={getState} />
    <MatchCriteria home={home} priorities={priorities} match={match} readOnly onAnswer={() => {}} />
  </div>;
}

export default function DestinationsPreview({ view = 'detail' }) {
  const [limits, setLimits] = useState(null);
  const [address, setAddress] = useState(null);
  const priorities = useMemo(previewPriorities, []);
  const confirmed = useMemo(() => CONFIRMED.map((d) => ({ ...d, maxDriveMinutes: limits?.[d.label] ?? d.maxDriveMinutes })), [limits]);
  const destinations = useMemo(() => mergePersonalDestinations(LEGACY, confirmed, { priorities, userId: USER_ID, searchId: SEARCH_ID }), [confirmed, priorities]);
  const homes = useMemo(() => PREVIEW_HOMES.map((home, i) => (i === 0 && address ? { ...home, address } : home)), [address]);

  const controls = <div style={{ display: 'flex', gap: 8, padding: '8px 16px', flexWrap: 'wrap' }}>
    <button type="button" className="hh-btn hh-btn-ghost" data-qa="tighten" onClick={() => setLimits({ "Maya's school": 10, "Mom's house": 20 })}>Tighten limits</button>
    <button type="button" className="hh-btn hh-btn-ghost" data-qa="move" onClick={() => setAddress('51620 Sass Rd, New Baltimore, MI 48047')}>Change home address</button>
  </div>;

  if (view === 'homes') {
    return <HomesWorkspace initialHomes={homes} priorities={priorities} commuteDestinations={destinations} userId={USER_ID} searchId={SEARCH_ID}>
      {controls}
      {/* The app's own page container (it clips the chips row's scroll bleed). */}
      <div className="hh-root"><HomesBoard mode="homes" userId={USER_ID} searchId={SEARCH_ID} initialHomes={homes} initialPriorities={priorities} initialCommuteDestinations={destinations} /></div>
    </HomesWorkspace>;
  }
  if (view === 'compare') {
    const perspectives = Object.fromEntries(homes.slice(0, 2).map((home, i) => [home.id, { match: { pct: 80 - 10 * i, evaluatedCount: 3, selectedCount: 4 }, overallFeeling: 0, differentTakes: [] }]));
    return <div className="hh-root">{controls}<CompareBoard homes={homes.slice(0, 2)} priorities={priorities} commuteDestinations={destinations} coBuyerPerspectives={perspectives} /></div>;
  }
  return <>{controls}<DetailView home={homes[0]} priorities={priorities} destinations={destinations} /></>;
}
