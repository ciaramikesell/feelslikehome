'use client';

// Step 3's final review, and what follows it.
//
//   FinalReviewScreen  the completed Home Profile before it is confirmed:
//                      everything the buyer chose, numbers included, under Must
//                      Have, Important and Nice to Have, where each entry can be
//                      moved or removed; then the private places, and anything
//                      from earlier that is kept as it is.
//   ConflictChoice     "Choose which change to keep": one competing edit at a
//                      time, from the existing conflict contract
//                      (planHomeDiscoveryConfirmation / resolveConfirmationConflict).
//                      Nothing is preselected; the choice is saved to the
//                      draft and applied only when the buyer confirms.
//   ConfirmedScreen    the bridge to the permanent Home Profile while account
//                      onboarding is finished (DISCOVERY_COMPLETION).

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChoiceGroup, NdButton, Notice } from '@/components/neighborhood-desk/NeighborhoodDesk';
import HomeCollection from '@/components/neighborhood-desk/HomeCollection';
import {
  discoveryLocationView, discoveryPrioritiesView, neighborhoodView, removeCollectionItem, restoreSearchEssential, setDiscoveryPriority,
  setSearchEssential, undoCollectionRemoval,
} from '@/lib/homeDiscoveryDraft';
import { criterionDisplayLabel } from '@/lib/constants';
import {
  DISCOVERY_COMPLETION, LEVEL_LABELS, conflictValueText, destinationSummary, neighborhoodSettingLabels, priorityText,
} from '@/lib/homeDiscoveryFlow';
import { draftErrorMessage, featurePicture } from '@/components/discovery/FeatureGallery';

const BUCKETS = ['must', 'important', 'nice'];

export default function FinalReviewScreen({ draft, confirmed, privateContext, apply, onEdit, isDesktop }) {
  const lotUnit = draft.answers.lotSizeUnit || null;
  const entries = useMemo(() => discoveryPrioritiesView(draft, confirmed), [draft, confirmed]);
  const location = useMemo(() => discoveryLocationView(draft, confirmed, privateContext), [draft, confirmed, privateContext]);
  // Location criteria a returning buyer already has (Cul-de-Sac, Sidewalks…)
  // and the context Discovery used to ask for: kept, and listed so nothing is
  // hidden.
  const kept = useMemo(() => [
    ...neighborhoodView(draft, confirmed).settings.filter((setting) => setting.selected)
      .map((setting) => `${criterionDisplayLabel('location', setting.label)} (${LEVEL_LABELS[setting.tier] || LEVEL_LABELS.important})`),
    ...neighborhoodSettingLabels(location.settings),
    ...location.amenities.map((entry) => entry.label),
  ], [draft, confirmed, location]);
  // A number that was stored but never counted stays exactly that.
  const uncounted = entries.filter((entry) => entry.level === 'dontcare');
  const view = BUCKETS.map((key) => ({
    key,
    title: LEVEL_LABELS[key],
    items: entries.filter((entry) => entry.level === key)
      .map((entry) => ({ key: entry.id, displayLabel: priorityText(entry, { lotUnit }), picture: featurePicture(entry.presetIds), source: entry.kind === 'custom' ? 'custom' : 'catalog' })),
  }));
  const total = view.reduce((sum, bucket) => sum + bucket.items.length, 0);

  const memory = useRef({});
  const [undo, setUndo] = useState(null);
  const [announcement, setAnnouncement] = useState('');
  const [problem, setProblem] = useState(null);
  const labelOf = (id) => { const entry = entries.find((candidate) => candidate.id === id); return entry ? priorityText(entry, { lotUnit }) : 'It'; };
  const run = (operation, said) => {
    try {
      apply(operation);
      setProblem(null);
      setAnnouncement(said);
      return true;
    } catch (error) {
      setProblem(draftErrorMessage(error));
      return false;
    }
  };
  const move = (id, level) => { run((current) => setDiscoveryPriority(current, id, level), `${labelOf(id)} moved to ${LEVEL_LABELS[level]}.`); };
  const remove = (id) => {
    const entry = entries.find((candidate) => candidate.id === id);
    const label = labelOf(id);
    const before = entry.field ? draft.essentials[entry.field] || null : null;
    const removed = run((current) => (entry.field ? setSearchEssential(current, entry.field, { value: '' }) : removeCollectionItem(current, id)), `${label} removed. Undo is available.`);
    if (removed) setUndo({ id, field: entry.field, before, label });
  };
  const undoRemoval = () => {
    run((current) => (undo.field ? restoreSearchEssential(current, undo.field, undo.before) : undoCollectionRemoval(current, undo.id)), `${undo.label} is back.`);
    setUndo(null);
  };

  return (
    <>
      <HomeCollection
        view={view}
        title="Your Home Profile"
        noun={['preference', 'preferences']}
        summary={{ total }}
        compact={!isDesktop}
        draggable={isDesktop}
        onMove={move}
        onRemove={remove}
        onUndo={undoRemoval}
        undo={undo}
        announcement={announcement}
        memory={memory}
        hint={`${isDesktop ? 'Drag anything to another group, or select it' : 'Tap anything'} to move or remove it.`}
      >
        {problem && <Notice tone="error" role="alert">{problem}</Notice>}
        {total === 0 && <p className="nd-review-empty">You haven’t chosen anything yet. That’s fine: you can add preferences to your Home Profile anytime.</p>}
      </HomeCollection>
      <p className="nd-review-edit">
        <button type="button" className="nd-edit" onClick={() => onEdit('basics')}>Edit The Basics</button>
        <button type="button" className="nd-edit" onClick={() => onEdit('features')}>Edit What Matters</button>
      </p>

      {(location.destinations.length > 0 || kept.length > 0 || uncounted.length > 0) && (
        <div className="nd-review-more">
          {location.destinations.length > 0 && (
            <section aria-labelledby="review-places">
              <h2 id="review-places" className="nd-subheading">Your places</h2>
              <ul>{location.destinations.map((entry, index) => <li key={`${entry.label}-${index}`}>{destinationSummary(entry)}</li>)}</ul>
              <p className="nd-private-note">
                {'Only you can see these.'}{location.destinations.some((entry) => entry.maxDriveMinutes) && ' A place with a maximum drive counts as Important in your Match.'}
              </p>
            </section>
          )}
          {(kept.length > 0 || uncounted.length > 0) && (
            <section aria-labelledby="review-kept">
              <h2 id="review-kept" className="nd-subheading">Kept from before</h2>
              {kept.length > 0 && <p>{kept.join(' · ')}</p>}
              {uncounted.length > 0 && <p>{`Saved but not in your Match: ${uncounted.map((entry) => priorityText(entry, { lotUnit })).join(' · ')}`}</p>}
            </section>
          )}
        </div>
      )}

      <p className="nd-notice nd-review-unknown" data-tone="warm">
        If we don’t know whether a home has something, we’ll say so. Unknown never counts against it.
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
        Choosing a feature doesn’t mean a home has it. Until you or the listing confirm a feature, it stays Unknown, and Unknown never counts against a home. The places that matter to you stay private to you.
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
