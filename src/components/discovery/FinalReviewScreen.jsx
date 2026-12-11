'use client';

// Step 6 — Final review, and what follows it.
//
//   FinalReviewScreen  search essentials (Firm or Flexible), location
//                      preferences and private destinations, each with Edit
//                      back to its step. The interactive Home Collection is
//                      passed in by the flow. Nothing has to be ranked again:
//                      anything left in Fresh Picks becomes Important only at
//                      confirmation.
//   ConflictChoice     "Choose which change to keep": one competing edit at a
//                      time, from the existing conflict contract
//                      (planHomeDiscoveryConfirmation / resolveConfirmationConflict).
//                      Nothing is preselected; the choice is saved to the
//                      draft and applied only when the buyer confirms.
//   ConfirmedScreen    the safe post-confirmation transition. Work package C
//                      replaces its destination with the permanent Home Profile
//                      (DISCOVERY_COMPLETION).

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChoiceGroup, NdButton } from '@/components/neighborhood-desk/NeighborhoodDesk';
import { discoveryLocationView, neighborhoodView, searchEssentialsView } from '@/lib/homeDiscoveryDraft';
import { criterionDisplayLabel } from '@/lib/constants';
import {
  DISCOVERY_COMPLETION, conflictValueText, destinationSummary, essentialReview, neighborhoodSettingLabels,
} from '@/lib/homeDiscoveryFlow';

const LEVEL = { must: 'Must Have', important: 'Important', nice: 'Nice to Have' };

function ReviewHead({ title, onEdit, editLabel, level = 2 }) {
  const Heading = `h${level}`;
  return (
    <div className="nd-review-head">
      <Heading className={level === 2 ? 'nd-heading' : undefined}>{title}</Heading>
      {onEdit && <button type="button" className="nd-edit" onClick={onEdit} aria-label={editLabel}>Edit</button>}
    </div>
  );
}

export default function FinalReviewScreen({ draft, confirmed, privateContext, onEdit, collection }) {
  const essentials = useMemo(() => searchEssentialsView(draft, confirmed).map(essentialReview), [draft, confirmed]);
  const location = useMemo(() => discoveryLocationView(draft, confirmed, privateContext), [draft, confirmed, privateContext]);
  // Location criteria a returning buyer already has (Cul-de-Sac, Sidewalks…):
  // kept exactly as they are; listed so nothing is hidden.
  const kept = useMemo(() => neighborhoodView(draft, confirmed).settings.filter((setting) => setting.selected), [draft, confirmed]);
  const settings = neighborhoodSettingLabels(location.settings);

  return (
    <>
      <section className="nd-review-section" aria-labelledby="review-essentials">
        <div className="nd-review-head">
          <h2 id="review-essentials" className="nd-heading">Search essentials</h2>
          <button type="button" className="nd-edit" onClick={() => onEdit(1)} aria-label="Edit search essentials">Edit</button>
        </div>
        <ul className="nd-essentials-review">
          {essentials.map((entry) => (
            <li key={entry.field}>
              <span className="nd-essential-value">{entry.display}</span>
              <span className="nd-essential-label">{entry.label}</span>
              {entry.firmness && <span className="nd-essential-firmness" data-firmness={entry.firmness}>{entry.firmness}</span>}
            </li>
          ))}
        </ul>
      </section>

      <section className="nd-review-section" aria-labelledby="review-location">
        <h2 id="review-location" className="nd-heading">Location preferences</h2>
        <div className="nd-location-review">
          <div>
            <ReviewHead title="Neighborhood settings" level={3} onEdit={() => onEdit(2)} editLabel="Edit neighborhood settings" />
            {settings.length
              ? <ul><li>{settings.join(' · ')}</li></ul>
              : <p className="nd-review-empty">{location.settingsNoPreference ? 'No preference' : 'Not chosen'}</p>}
            {kept.length > 0 && (
              <p className="nd-private-note">{`Also in your search, kept as they are: ${kept.map((setting) => `${criterionDisplayLabel('location', setting.label)} (${LEVEL[setting.tier] || 'Important'})`).join(', ')}.`}</p>
            )}
          </div>
          <div>
            <ReviewHead title="Nearby amenities" level={3} onEdit={() => onEdit(2)} editLabel="Edit nearby amenities" />
            {location.amenities.length
              ? <ul>{location.amenities.map((entry) => <li key={entry.key}>{entry.label}</li>)}</ul>
              : <p className="nd-review-empty">{location.amenitiesNoPreference ? 'No preference' : 'Not chosen'}</p>}
          </div>
          <div>
            <ReviewHead title="Important destinations" level={3} onEdit={() => onEdit(2)} editLabel="Edit important destinations" />
            {location.destinations.length
              ? <ul>{location.destinations.map((entry, index) => <li key={`${entry.label}-${index}`}>{destinationSummary(entry)}</li>)}</ul>
              : <p className="nd-review-empty">None added</p>}
            <p className="nd-private-note">Private to you · Driving-time checks pending</p>
          </div>
        </div>
      </section>

      {collection}

      <p className="nd-notice" data-tone="warm">
        <strong>You don’t have to rank everything.</strong><br />
        Any Fresh Picks you leave unsorted become Important when you reveal your Home Profile.
      </p>
    </>
  );
}

// One competing edit. `conflict` is a planHomeDiscoveryConfirmation conflict.
// `copy` lets the Home Profile reuse the same choice for an edit that
// competes with one saved elsewhere (src/components/profile/HomeProfile.jsx).
const DISCOVERY_CONFLICT_COPY = Object.freeze({
  eyebrow: (index, total) => (total > 1 ? `Final review · Change ${index + 1} of ${total}` : 'Final review · Returning buyer'),
  lead: (what) => `Your confirmed preferences changed while you were in Discovery. Choose which ${what} to keep; the rest of your answers stay as they are.`,
  current: 'Confirmed Home Profile',
  mine: 'Discovery draft',
  back: 'Back to review',
  note: 'This choice is applied only when you confirm your Home Profile.',
});

export function ConflictChoice({ conflict, index, total, busy, onKeep, onBack, copy = DISCOVERY_CONFLICT_COPY }) {
  const [choice, setChoice] = useState(null);
  const titleRef = useRef(null);
  useEffect(() => { setChoice(null); titleRef.current?.focus(); }, [conflict.id]);
  const what = conflict.type === 'essential' ? conflict.label.toLowerCase() : `“${conflict.label}”`;
  return (
    <section className="nd-conflict" aria-labelledby="conflict-title">
      <p className="nd-conflict-eyebrow">{copy.eyebrow(index, total)}</p>
      <h2 id="conflict-title" className="nd-conflict-title" ref={titleRef} tabIndex={-1}>Choose which change to keep</h2>
      <p className="nd-lead">{copy.lead(what)}</p>
      <ChoiceGroup
        legend={<span className="nd-sr-only">{`Which ${what} to keep`}</span>}
        legendClassName="nd-legend"
        name={`conflict-${conflict.id}`}
        options={[
          { key: 'keep_current', label: <><span className="nd-conflict-source">{copy.current}</span><span className="nd-conflict-value">{conflictValueText(conflict, conflict.current)}</span></> },
          { key: 'use_discovery', label: <><span className="nd-conflict-source">{copy.mine}</span><span className="nd-conflict-value">{conflictValueText(conflict, conflict.discovery)}</span></> },
        ]}
        value={choice}
        onChange={setChoice}
      />
      <div className="nd-form-actions">
        <NdButton onClick={() => onKeep(choice)} disabled={!choice} busy={busy}>Keep selected value</NdButton>
        <NdButton variant="quiet" onClick={onBack} disabled={busy}>{copy.back}</NdButton>
      </div>
      <p className="nd-helper">{copy.note}</p>
    </section>
  );
}

// After a successful confirmation. Nothing here edits preferences: it shows
// what was confirmed and leads on. Work package C points it at the Home Profile.
export function ConfirmedScreen({ titleRef, summary, onboardingError, onRetryOnboarding, retrying, onContinue }) {
  return (
    <div className="nd-confirmed">
      <h1 className="nd-title" ref={titleRef} tabIndex={-1}>Your choices are confirmed.</h1>
      <p className="nd-lead">These are now your preferences. Match compares them with what’s known about each home you save.</p>
      <p className="nd-helper nd-confirmed-note">
        Choosing a feature doesn’t mean a home has it. Until you or the listing confirm a feature, it stays Unknown, and Unknown never counts against a home. Your neighborhood settings and nearby places help describe what you’re looking for but don’t change your Match, and your important destinations stay private to you.
      </p>
      {summary && (
        <ul className="nd-confirmed-stats" aria-label="What you confirmed">
          {summary.map((entry) => <li key={entry}>{entry}</li>)}
        </ul>
      )}
      {onboardingError && (
        <div className="nd-save-blocked" role="alert">
          <p><strong>Your choices are saved, but we couldn’t finish setting up your account.</strong> Try again to continue.</p>
          <NdButton variant="secondary" onClick={onRetryOnboarding} busy={retrying}>Try again</NdButton>
        </div>
      )}
      <div className="nd-confirmed-actions">
        <NdButton onClick={() => onContinue(DISCOVERY_COMPLETION.href)} disabled={Boolean(onboardingError)} arrow>{DISCOVERY_COMPLETION.label}</NdButton>
        <NdButton variant="secondary" onClick={() => onContinue(DISCOVERY_COMPLETION.saveHomeHref)} disabled={Boolean(onboardingError)}>Save a home</NdButton>
      </div>
    </div>
  );
}
