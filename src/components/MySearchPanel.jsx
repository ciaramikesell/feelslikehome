'use client';

import { useCallback, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Compass, House, MapPin, Sparkles } from 'lucide-react';
import Sheet from '@/components/Sheet';
import BasicsEditor from '@/components/BasicsEditor';
import YourPeople from '@/components/YourPeople';
import {
  Chevron, IconBadge, LevelDot, MobilePage, PageHeading, SaveStatus, SectionCard, SectionLabel,
} from '@/components/MobileSystem';
import { normalizePriorities, getItemlistCategories } from '@/lib/constants';
import {
  basicsSummary, matchShapingPriorityCount, placesSummary, searchStatusCopy,
} from '@/lib/searchProfile';
import { priorityLevelsWithGroups, selectedGroupCount } from '@/lib/whatMattersGroups';
import { createClient } from '@/lib/supabase/client';
import { useReliableOptimisticState } from '@/lib/useReliableOptimisticState';
import { savePriorities } from '@/lib/supabase/collaboration';
import { exploreCategory, exploreProgress } from '@/lib/explorePriorities';
import { normalizeSearchIntent } from '@/lib/searchIntent';

// My Search is a personal search profile: an overview you can read at a glance,
// with each part opening its own focused editor. "Onboarding teaches me how to
// build my search. My Search lets me understand and maintain the search I built."

function WhatMattersMost({ levels }) {
  const total = levels.reduce((sum, level) => sum + level.items.length, 0);
  return (
    <SectionCard href="/search/priorities" className="flh-priorities-summary" ariaLabel={`What matters most: ${total} ${total === 1 ? 'priority' : 'priorities'}. Rank priorities`}>
      <SectionLabel as="h2" meta={`${total} ${total === 1 ? 'priority' : 'priorities'}`}>What matters most</SectionLabel>
      {total ? (
        <ul className="flh-level-summary">
          {levels.map((level) => (
            <li key={level.tier}>
              <LevelDot tier={level.tier} />
              <div>
                <p className={`flh-level-name flh-level-text-${level.tier}`}>{level.label} <span>{level.items.length}</span></p>
                <p className="flh-level-items">{level.items.length ? level.items.map((item) => item.qualifier ? `${item.displayLabel} (${item.qualifier})` : item.displayLabel).join(' · ') : 'Nothing here yet'}</p>
              </div>
              <Chevron />
            </li>
          ))}
        </ul>
      ) : (
        <p className="flh-card-empty">Nothing ranked yet. Add what matters to you and your homes will start to measure up. <Chevron /></p>
      )}
    </SectionCard>
  );
}

// Explore My Priorities (Milestone 2, behind FLH_ONBOARDING_V3): the friendly
// way back into the category-by-category walkthrough. Quick editing above
// (Rank Priorities) is unchanged; both edit the same document.
function ExploreMyPriorities({ priorities }) {
  const last = exploreProgress(priorities).lastStep;
  const lastTitle = last ? exploreCategory(priorities, last)?.title : null;
  return (
    <SectionCard href="/search/explore" className="flh-explore-entry" ariaLabel={`Explore My Priorities. Walk through the things that make a home feel right.${lastTitle ? ` Pick up at ${lastTitle}.` : ''}`}>
      <div className="flh-card-row">
        <IconBadge icon={Compass} />
        <div className="flh-card-heading">
          <h2 className="flh-card-title">Explore My Priorities</h2>
          <p className="flh-card-sub">Walk through the things that make a home feel right. Change your mind anytime.</p>
          {lastTitle && <p className="flh-card-sub flh-explore-entry-resume">Pick up at <strong>{lastTitle}</strong></p>}
        </div>
        <Chevron />
      </div>
    </SectionCard>
  );
}

function WhatImLookingFor({ priorities, onEdit }) {
  const summary = basicsSummary(priorities);
  return (
    <SectionCard onClick={onEdit} className="flh-basics-summary" ariaLabel="What I’m looking for. Edit">
      <div className="flh-card-row">
        <IconBadge icon={House} />
        <div className="flh-card-heading">
          <h2 className="flh-card-title">What I’m Looking For</h2>
          <p className="flh-card-sub">{summary.experienceLabel ? `${summary.experienceLabel} · ` : ''}<span className="flh-link-text">Edit</span></p>
        </div>
        <span className="flh-card-meta">{summary.setCount} set</span>
        <Chevron />
      </div>
      {summary.setCount ? (
        <div className="flh-basics-lines">
          {summary.numbers.length > 0 && <p>{summary.numbers.join(' · ')}</p>}
          {summary.details.map((detail) => <p key={detail.key}><span>{detail.label}:</span> {detail.values.join(' · ')}</p>)}
        </div>
      ) : (
        <p className="flh-card-empty">Add a budget, size, or the kinds of homes you’re considering.</p>
      )}
    </SectionCard>
  );
}

function PlacesThatMatter({ destinations }) {
  const summary = placesSummary(destinations);
  return (
    <SectionCard tone="sage" href="/search/places" className="flh-places-summary" ariaLabel={`Places that matter: ${summary.countLabel}. Edit places`}>
      <div className="flh-card-row">
        <IconBadge icon={MapPin} tone="sage" />
        <div className="flh-card-heading">
          <h2 className="flh-card-title">Places that matter</h2>
          <p className="flh-card-sub">{summary.count ? `${summary.names} · ${summary.countLabel}` : 'Add work, family, school—anywhere you go often.'}</p>
        </div>
        {summary.count > 0 && <span className="flh-card-meta">{summary.countLabel}</span>}
        <Chevron />
      </div>
    </SectionCard>
  );
}

// A compact count summary of the collaborator's own perspective — never their
// itemized priorities or places, and never blended with yours. There is
// intentionally no "View {name}'s Criteria" link: a co-buyer has
// no dedicated read-only route to another participant's criteria today, and
// inventing one would be a new data path, not a presentation change.
function CollaboratorSummary({ context }) {
  if (!context) return null;
  const name = context.displayName || 'Your collaborator';
  const priorities = normalizePriorities(context.priorities);
  const boardItems = getItemlistCategories(priorities.searchType).flatMap((category) =>
    Object.values(priorities[category.key]?.tiers || {}).filter((tier) => tier && tier !== 'dontcare').map((tier) => ({ tier })));
  const structured = [
    priorities.budget, priorities.bedsMin, priorities.bathsMin, priorities.sqftTarget,
    priorities.lotSizeTarget, priorities.preferredPropertyTypes, priorities.homeLayout, priorities.homeCondition,
  ].filter((value) => value?.tier && value.tier !== 'dontcare' && (value.value || value.values?.length)).map((value) => ({ tier: value.tier }));
  const items = [...structured, ...boardItems];
  const countOf = (tier) => items.filter((item) => item.tier === tier).length;
  const places = context.commuteDestinations || [];
  return items.length ? (
    <div className="hh-collaborator-summary">
      <div><strong>{name}&apos;s priorities</strong><span>{countOf('must')} Must {countOf('must') === 1 ? 'Have' : 'Haves'} · {countOf('important')} Important · {countOf('nice')} Nice to {countOf('nice') === 1 ? 'Have' : 'Haves'}</span></div>
      <div><strong>{name}&apos;s places</strong><span>{places.length ? `${places.length} place${places.length === 1 ? '' : 's'} that matter` : 'No places added yet'}</span></div>
    </div>
  ) : <p className="hh-detail-context">{name} hasn&apos;t added priorities yet.</p>;
}

// Home Discovery V9 (behind the V9 release flag, off in Production): the way to
// the permanent Home Profile for a Home to Buy search. Nothing else on My
// Search changes, and with the flag off this renders nothing.
function HomeProfileEntry() {
  return (
    <SectionCard href="/profile" className="flh-home-profile-entry" ariaLabel="My Home Profile. Your confirmed preferences, in one place">
      <div className="flh-card-row">
        <IconBadge icon={House} tone="sage" />
        <div className="flh-card-heading">
          <h2 className="flh-card-title">My Home Profile</h2>
          <p className="flh-card-sub">Your confirmed preferences, in one place. Edit any part of it.</p>
        </div>
        <Chevron />
      </div>
    </SectionCard>
  );
}

function SearchStatus({ count, firstRun }) {
  const copy = searchStatusCopy({ count, firstRun });
  return (
    <Link href={firstRun ? '/homes?add=1' : '/homes'} className="flh-card flh-card-quiet is-interactive flh-status-card">
      <div className="flh-card-row">
        <IconBadge icon={Sparkles} tone="sage" />
        <div className="flh-card-heading">
          <p className="flh-card-title flh-card-title-small">{copy.title}</p>
          <p className="flh-card-sub">{copy.body}</p>
        </div>
        <ArrowRight size={18} className="flh-chevron" aria-hidden="true" />
      </div>
    </Link>
  );
}

export default function MySearchPanel({ search, userId, isOwner, participantCount, memberUserId, initialPriorities, initialCommuteDestinations, collaboratorContext = null, people = null, realtorInvitations = [], firstRun = false, exploreEnabled = false, homeProfileEnabled = false }) {
  const persistPriorities = useCallback((next) => savePriorities(createClient(), search, userId, next), [search, userId]);
  const { state: priorities, patch, saveError, retry, isSaving } = useReliableOptimisticState(normalizePriorities(initialPriorities), persistPriorities);
  const [basicsOpen, setBasicsOpen] = useState(false);
  // Grouped Basics (home type, layout, condition) appear with their level, as
  // they do on Rank Priorities.
  const levels = priorityLevelsWithGroups(priorities);
  const destinations = initialCommuteDestinations || [];
  const showHomeProfile = homeProfileEnabled && normalizeSearchIntent(priorities.searchType) === 'purchase';

  return (
    <MobilePage className="flh-my-search">
      <PageHeading title="My Search" subtitle="The things that make a place feel like home" aside={<SaveStatus saving={isSaving} error={saveError} />} />
      {saveError && <p className="hh-save-error" role="alert">{saveError} <button type="button" onClick={retry}>Retry</button></p>}
      {showHomeProfile && <HomeProfileEntry />}
      <div className="flh-my-search-grid">
        <div className="flh-my-search-primary">
          <WhatMattersMost levels={levels} />
          {exploreEnabled && <ExploreMyPriorities priorities={priorities} />}
        </div>
        <div className="flh-my-search-rail">
          <WhatImLookingFor priorities={priorities} onEdit={() => setBasicsOpen(true)} />
          <PlacesThatMatter destinations={destinations} />
          {/* Your People: the buyers in this search and their Realtor, with
              invitations and removal. "The house is ours. The opinion is mine.
              The conversation is shared." Nothing is combined. */}
          <YourPeople search={search} userId={userId} isOwner={isOwner} participantCount={participantCount} memberUserId={memberUserId} people={people} invitations={realtorInvitations} collaboratorSummary={<CollaboratorSummary context={collaboratorContext} />} />
          <SearchStatus count={matchShapingPriorityCount(priorities) + selectedGroupCount(priorities)} firstRun={firstRun} />
        </div>
      </div>
      <Sheet open={basicsOpen} onClose={() => setBasicsOpen(false)} title="What I’m looking for" size="large">
        <BasicsEditor priorities={priorities} patch={patch} />
        <div className="flh-sheet-actions"><button type="button" className="flh-button flh-button-primary" onClick={() => setBasicsOpen(false)}>Done</button></div>
      </Sheet>
    </MobilePage>
  );
}
