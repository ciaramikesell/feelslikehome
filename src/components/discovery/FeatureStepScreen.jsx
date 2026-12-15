'use client';

// Steps 3–5: the approved photo-card screens built from the canonical catalog
// (src/lib/homeDiscoveryCatalog.js). Two groups per step:
//   3  Kitchen · Lifestyle spaces
//   4  Additional features · Functionality
//   5  Outdoor spaces · Architectural details
// Selecting a card puts its feature in Fresh Picks (or brings back a removed
// priority at its level); deselecting takes it out — "not selected", never a
// negative preference. Attached and detached garage are one Garage criterion
// with its types (either is fine when both are chosen). Gated presets
// (Mudroom) are not offered. Minimum garage capacity stays the separate Step 1
// number and is never inferred from these cards. Photographs are inspiration
// only; no picture implies a home has a feature, or that accessibility or
// functionality is verified.

import { useMemo, useState } from 'react';
import { AddInline, SelectCard } from '@/components/neighborhood-desk/Cards';
import { HOME_DISCOVERY_SECTIONS, homeDiscoveryPreset } from '@/lib/homeDiscoveryCatalog';
import {
  DRAFT_ERRORS, addCustomFeature, deselectPreset, presetSelectionsForStep, selectPreset,
} from '@/lib/homeDiscoveryDraft';
import { cardImage } from '@/lib/onboardingImages';

// Approved group titles where the screen wording differs from the catalog's.
const GROUP_TITLES = { outdoor: 'Outdoor spaces', architectural: 'Architectural details' };
// Approved notes under a group.
const GROUP_NOTES = {
  additional: 'Choose both if either garage works for you; you don’t need both.',
  functionality: 'Single-floor living can be part of a multi-story home. ADA accessibility must be verified.',
};
const CARD_SIZES = '(min-width: 960px) 180px, (min-width: 360px) 30vw, 45vw';

// A buyer-facing reason for a refused choice.
export function draftErrorMessage(error) {
  switch (error?.code) {
    case DRAFT_ERRORS.CONFLICTING_CHOICE: return 'A fenced yard and an unfenced yard can’t both be chosen. Remove one first.';
    case DRAFT_ERRORS.GATED: return 'That feature isn’t available to choose yet.';
    case DRAFT_ERRORS.RETIRED_IDENTITY: return error.message;
    case DRAFT_ERRORS.INVALID_VALUE: return 'Type the feature you’d like, in a few words.';
    default: return 'That couldn’t be added. Try different wording.';
  }
}

// What happened when the buyer typed their own feature.
export function customFeatureOutcome(before, after, text) {
  const added = Object.keys(after.collection).filter((key) => !before.collection[key]);
  const item = added.map((key) => after.collection[key])[0];
  if (!item) return { tone: 'info', text: 'That’s already in your Home Collection.' };
  if (item.source === 'custom') return { tone: 'info', text: `Added “${item.label}” to Fresh Picks.` };
  const preset = item.presetIds.map((id) => homeDiscoveryPreset(id)).find(Boolean);
  const label = preset?.label || item.label;
  return { tone: 'info', text: `“${String(text).trim()}” matches ${label}, so we selected it${item.bucket === 'fresh_picks' ? ' in Fresh Picks' : ''}.` };
}

export default function FeatureStepScreen({ step, draft, apply, wideFunctionality = false }) {
  const selections = useMemo(() => presetSelectionsForStep(draft, step), [draft, step]);
  const sections = HOME_DISCOVERY_SECTIONS.filter((section) => section.step === step);
  const [outcome, setOutcome] = useState(null);

  const toggle = (id, on) => {
    try {
      apply((current) => (on ? selectPreset(current, id) : deselectPreset(current, id)));
      setOutcome(null);
    } catch (error) {
      setOutcome({ tone: 'error', text: draftErrorMessage(error) });
    }
  };
  const addOwn = (text) => {
    try {
      const after = apply((current) => addCustomFeature(current, text));
      setOutcome(customFeatureOutcome(draft, after, text));
      return null;
    } catch (error) {
      return { error: draftErrorMessage(error) };
    }
  };

  return (
    <>
      <div className="nd-groups">
        {sections.map((section) => {
          const cards = selections.filter((entry) => entry.section === section.key && entry.available);
          const noteId = GROUP_NOTES[section.key] ? `group-note-${section.key}` : undefined;
          return (
            <fieldset key={section.key} className="nd-group" aria-describedby={noteId}>
              <legend><span className="nd-heading">{GROUP_TITLES[section.key] || section.title}</span></legend>
              <div className="nd-cards" data-layout={section.key === 'functionality' && wideFunctionality ? 'wide' : undefined}>
                {cards.map((entry) => {
                  const preset = homeDiscoveryPreset(entry.id);
                  return (
                    <SelectCard
                      key={entry.id}
                      label={entry.label}
                      picture={preset.image.status === 'photo' ? cardImage(preset.image.art) : null}
                      icon={preset.image.icon}
                      sizes={CARD_SIZES}
                      name={`preset-${section.key}`}
                      value={entry.id}
                      checked={entry.selected}
                      onChange={(on) => toggle(entry.id, on)}
                    />
                  );
                })}
              </div>
              {noteId && <p id={noteId} className="nd-group-note">{GROUP_NOTES[section.key]}</p>}
            </fieldset>
          );
        })}
      </div>
      <AddInline label="Add something that’s missing" fieldLabel="Describe a feature you’d love" placeholder="A covered spot for muddy boots…" onAdd={addOwn} />
      {outcome && <p className="nd-outcome" data-tone={outcome.tone} role={outcome.tone === 'error' ? 'alert' : 'status'}>{outcome.text}</p>}
    </>
  );
}
