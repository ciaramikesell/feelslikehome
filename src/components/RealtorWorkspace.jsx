'use client';

import HomePhoto from '@/components/HomePhoto';

import { useState } from 'react';
import Link from 'next/link';
import { Heart, Footprints, Star, Archive, Users } from 'lucide-react';
import { normalizePriorities, TIER_META, TOUR_RATING_KEY } from '@/lib/constants';
import { matchColor } from '@/lib/matching';
import { MATCH_STATUS_TEXT, buyerMatch, buyersOf, prioritySummary } from '@/lib/realtorPerspectives';
import { homeIdentity } from '@/lib/homePresentation';
import { formatHomePrice } from '@/lib/homeDisplay';
import RealtorSuggestHome from '@/components/RealtorSuggestHome';
import ClientPrivateNotes from '@/components/ClientPrivateNotes';
import { FloorPlansAction, FloorPlansViewer } from '@/components/FloorPlans';

function Priorities({ person, priorities }) {
  const buckets = prioritySummary(priorities);
  return <section className="hh-realtor-priorities" aria-label={`${person.display_name}'s priorities`}>
    <div className="hh-realtor-person-label">{person.display_name} <span>{person.relationship}</span></div>
    {!buckets.some(({ items }) => items.length) ? <p className="hh-realtor-no-priorities">{person.display_name} hasn’t confirmed any preferences yet.</p> : <div className="hh-realtor-priority-grid">{buckets.map(({ tier, items }) => <div key={tier} className={`hh-realtor-tier is-${tier}`}>
      <h3>{TIER_META[tier].label}</h3>
      {items.length ? <ul>{items.map((item) => <li key={item.key}>{item.label}</li>)}</ul> : <p>None selected</p>}
    </div>)}</div>}
  </section>;
}

function Stars({ value }) {
  if (!value) return null;
  return <span className="hh-realtor-stars" aria-label={`${value} out of 5 stars`}><Star size={13} fill="currentColor" /> {value}</span>;
}

// One buyer's own Match, always beside their name: never one figure for the home.
function BuyerMatch({ context, home, person }) {
  const { match, status } = buyerMatch(context, home, person);
  if (status !== 'scored') return <b className="is-unset">{MATCH_STATUS_TEXT[status]}</b>;
  return <b style={{ color: matchColor(match.pct) }}>{match.pct}% Match</b>;
}

function HomeCard({ home, context, states, priorities, searchId, floorPlans = null }) {
  const identity = homeIdentity(home, priorities);
  return <article className="hh-realtor-home-card">
    <Link href={`/people/${searchId}/homes/${home.id}`} className="hh-realtor-home-photo">{home.photoUrl ? <HomePhoto src={home.photoUrl} alt="" /> : <span>Home</span>}</Link>
    <div className="hh-realtor-home-body">
      <div className="hh-realtor-home-heading"><div><strong>{identity.primary}</strong>{identity.supporting && <small>{identity.supporting}</small>}</div></div>
      <div className="hh-realtor-price">{formatHomePrice(home.price, priorities.searchType) || 'Price unknown'}</div>
      <div className="hh-realtor-perspectives">{buyersOf(context).map((person) => {
        const state = states.find((candidate) => candidate.user_id === person.user_id);
        const heading = <strong><span>{person.display_name}</span><BuyerMatch context={context} home={home} person={person} /></strong>;
        if (!state) return <div key={person.user_id}>{heading}<span>No response yet</span></div>;
        return <div key={person.user_id}>{heading}<span>{state.is_favorite && <em><Heart size={12} fill="currentColor" /> Favorite</em>}{state.status === 'Want to Tour' && <em className="tour"><Footprints size={12} /> Want to Tour</em>}{state.reaction && <em>{state.reaction}</em>}<Stars value={state.ratings?.[TOUR_RATING_KEY]} /></span></div>;
      })}</div>
      {floorPlans && <div className="hh-realtor-home-extras"><FloorPlansAction count={floorPlans.countFor(home)} canEdit={false} address={identity.accessible} onOpen={() => floorPlans.open(home)} /></div>}
    </div>
  </article>;
}

export default function RealtorWorkspace({ context, record = null, floorPlans = null }) {
  const owner = context.people.find((person) => person.relationship === 'Owner') || context.people[0];
  const ownerPriorities = normalizePriorities(context.priorities.find((row) => row.user_id === owner?.user_id)?.priorities);
  const stateFor = (home) => context.states.filter((state) => state.home_id === home.id);
  const archived = context.homes.filter((home) => {
    const states = stateFor(home);
    return states.length > 0 && states.every((state) => state.status === 'Archived');
  });
  const active = context.homes.filter((home) => !archived.some((candidate) => candidate.id === home.id));
  const tour = active.filter((home) => stateFor(home).some((state) => state.status === 'Want to Tour'));
  const names = context.people.map((person) => person.display_name).join(' & ');
  // Floor Plans (null unless the server-side flag is on): view only.
  const [floorPlanCounts, setFloorPlanCounts] = useState(floorPlans?.counts ?? null);
  const [floorPlanHome, setFloorPlanHome] = useState(null);
  const floorPlanCards = floorPlans && { countFor: (home) => (floorPlanCounts ? floorPlanCounts[home.id] ?? 0 : null), open: setFloorPlanHome };
  return <main className="hh-realtor-workspace">
    <header className="hh-realtor-client-header"><Link href="/people">← My Clients</Link><div><span>Client search</span><h1>{names || 'Buyer search'}</h1><p>Understand what matters, where the contenders stand, and where perspectives differ.</p></div><RealtorSuggestHome context={context} /></header>
    <section className="hh-realtor-section"><div className="hh-realtor-section-title"><div><span>Start here</span><h2>What matters to them</h2></div><Users size={21} /></div><div className="hh-realtor-priority-people">{buyersOf(context).map((person) => <Priorities key={person.user_id} person={person} priorities={context.priorities.find((row) => row.user_id === person.user_id)?.priorities} />)}</div></section>
    <ClientPrivateNotes searchId={context.search.id} record={record} />
    {tour.length > 0 && <section className="hh-realtor-tour-strip"><Footprints size={22} /><div><strong>{tour.length} {tour.length === 1 ? 'home' : 'homes'} marked Want to Tour</strong><span>{tour.map((home) => homeIdentity(home, ownerPriorities).primary).join(' · ')}</span></div></section>}
    <section className="hh-realtor-section"><div className="hh-realtor-section-title"><div><span>Decision context</span><h2>Homes they’re considering</h2><p>{context.people.length > 1 ? 'Each buyer has their own Match, from their own priorities and answers. The two are never combined.' : 'Match comes from the buyer’s own priorities and answers.'}</p></div>{active.length > 1 && <Link className="hh-btn" href={`/people/${context.search.id}/compare`}>Compare contenders</Link>}</div>
      {active.length ? <div className="hh-realtor-home-grid">{active.map((home) => <HomeCard key={home.id} home={home} context={context} states={stateFor(home)} priorities={ownerPriorities} searchId={context.search.id} floorPlans={floorPlanCards} />)}</div> : <div className="hh-realtor-empty">No homes have been added yet. Their priorities are still available above.</div>}
    </section>
    <section className="hh-realtor-section"><div className="hh-realtor-section-title"><div><span>Suggestions</span><h2>Homes I’ve suggested</h2></div></div>
      {context.suggestions.length ? <div className="hh-suggestion-history">{context.suggestions.map((suggestion) => <article key={suggestion.id}><strong>{homeIdentity(suggestion.home, ownerPriorities).primary}</strong><span>{suggestion.status === 'accepted' ? `Added to My Homes${suggestion.promotedBy ? ` by ${context.people.find((person) => person.user_id === suggestion.promotedBy)?.display_name || 'a buyer'}` : ''}` : suggestion.status === 'dismissed' ? 'Dismissed' : 'Pending'}</span>{suggestion.dispositions.map((item) => <small key={item.userId}><b>Dismissed by {context.people.find((person) => person.user_id === item.userId)?.display_name || 'buyer'}</b>{item.reasons.length ? ` · ${item.reasons.join(' · ')}` : ''}{item.otherText ? ` — ${item.otherText}` : ''}</small>)}</article>)}</div> : <p className="hh-muted">No suggestions yet.</p>}
    </section>
    {archived.length > 0 && <section className="hh-realtor-section hh-realtor-archive"><div className="hh-realtor-section-title"><div><span>Ruled out</span><h2><Archive size={18} /> Archived</h2></div></div><div className="hh-realtor-home-grid">{archived.map((home) => <HomeCard key={home.id} home={home} context={context} states={stateFor(home)} priorities={ownerPriorities} searchId={context.search.id} floorPlans={floorPlanCards} />)}</div></section>}
    {floorPlanCards && floorPlanHome && <FloorPlansViewer key={floorPlanHome.id} homeId={floorPlanHome.id} address={homeIdentity(floorPlanHome, ownerPriorities).accessible} onClose={() => setFloorPlanHome(null)} onCountChange={(count) => setFloorPlanCounts((current) => (current ? { ...current, [floorPlanHome.id]: count } : current))} />}
  </main>;
}
