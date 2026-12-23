'use client';

import { useRef, useState } from 'react';
import Image from 'next/image';
import { ChoiceGroup, NdButton, Notice } from '@/components/neighborhood-desk/NeighborhoodDesk';
import { RENTAL_EXPERIENCES, WELCOME_PATHS, WELCOME_SEARCH_CHOICES, welcomeDestination } from '@/lib/homeDiscoveryFlow';

// Inspirational photograph, not a listing. The approved design's brick
// house is not yet delivered as a full-resolution asset; FLH's existing
// welcome photograph stands in until it is (docs/home-discovery-v9/
// design-system.md, "Photography").
export const WELCOME_PHOTO = Object.freeze({
  src: '/images/Warm Cottage.png',
  alt: 'A welcoming cottage with a front porch and a garden path',
});

// The introduction, at the top of Step 1. Nothing is preselected: a buyer
// chooses what they are looking for before either path, and Discover my
// preferences opens the basics beneath it. An invited co-buyer has joined a
// Home to Buy search, so they are not asked again. Renters continue in the
// existing rental setup, which asks for a monthly rent instead of a budget.
export default function WelcomeScreen({ titleRef, choice, onChoose, invitedBy = null, isCoBuyer = false, onDiscover, onSaveFirst, onRenter, busy = null, error = null }) {
  const [missing, setMissing] = useState(false);
  const groupRef = useRef(null);

  const go = (path) => {
    const destination = welcomeDestination(choice, path);
    if (!destination) {
      setMissing(true);
      groupRef.current?.querySelector('input')?.focus();
      return;
    }
    if (destination.type === 'renter_onboarding') onRenter(destination.href);
    else if (destination.type === 'save_first') onSaveFirst(destination.href);
    else onDiscover();
  };
  const choose = (key) => {
    onChoose(key);
    setMissing(false);
  };
  const renting = RENTAL_EXPERIENCES.includes(choice);

  return (
    <div className="nd-welcome">
      <div className="nd-welcome-head">
        <h1 className="nd-welcome-title" ref={titleRef} tabIndex={-1}>Home looks a little different to everyone.</h1>
        <p className="nd-welcome-lead">Let’s figure out what it looks like to you.</p>
      </div>

      <div className="nd-welcome-actions">

        {isCoBuyer ? (
          <p className="nd-note nd-section">
            {invitedBy ? <>You’re searching with <strong>{invitedBy}</strong>.</> : 'You’re joining a shared home search.'} Your preferences stay your own, and your draft is private to you.
          </p>
        ) : (
          <ChoiceGroup
            className="nd-welcome-question nd-section"
            legend="What are you looking for?"
            name="welcome-search"
            options={WELCOME_SEARCH_CHOICES}
            value={choice}
            onChange={choose}
            columns={3}
            groupRef={groupRef}
            error={missing ? 'Choose what you’re looking for to continue.' : null}
          />
        )}

        <div className="nd-welcome-paths">
          <div className="nd-welcome-path">
            <NdButton onClick={() => go(WELCOME_PATHS.DISCOVER)} busy={busy === 'discover'} disabled={Boolean(busy)} arrow>
              {renting ? 'Continue' : 'Discover my preferences'}
            </NdButton>
            <p className="nd-helper">
              {renting ? 'Set up your rental search in a few short steps, starting with your monthly rent.' : 'Three short steps to a Home Profile that’s all yours.'}
            </p>
          </div>
          {!renting && (
            <div className="nd-welcome-path">
              <NdButton variant="quiet" onClick={() => go(WELCOME_PATHS.SAVE_FIRST)} busy={busy === 'save_first'} disabled={Boolean(busy)}>Save a home first</NdButton>
              <p className="nd-helper">Already found a place? Save it and come back anytime.</p>
            </div>
          )}
        </div>
        {error && <Notice tone="error" role="alert">{error}</Notice>}
      </div>

      <figure className="nd-welcome-photo">
        {/* Optimized and sized per viewport by next/image, so phones download a small rendition. */}
        <Image src={WELCOME_PHOTO.src} alt={WELCOME_PHOTO.alt} fill priority sizes="(max-width: 959px) calc(100vw - 32px), 420px" />
      </figure>
    </div>
  );
}
