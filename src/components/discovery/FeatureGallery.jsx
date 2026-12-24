'use client';

// Step 2 — the feature gallery: exactly the 24 standard features
// (HOME_DISCOVERY_GALLERY), then the buyer's own. Choosing a card stores the
// feature, unclassified; Step 3 asks what matters most, so no level is shown
// here. Taking a card back is "not selected", never a negative preference.
// Garage, basement and yard are asked in The Basics and not repeated here.
// "Add your own" offers a preference FLH already has (one the gallery no longer
// shows, like Privacy, included) before it writes a new one. Pictures are inspiration only: none implies that a home has a
// feature, or that accessibility is verified, and nothing about a location is
// ever worked out from an address.

import { useMemo, useState } from 'react';
import { AddInline, SelectCard, ToggleChip } from '@/components/neighborhood-desk/Cards';
import { homeDiscoveryPreset, isBasicsPreset, isGalleryPreset } from '@/lib/homeDiscoveryCatalog';
import { criterionDisplayLabel } from '@/lib/constants';
import {
  DRAFT_ERRORS, addCustomFeature, deselectPreset, discoveryGalleryView, featureSuggestions, normalizeLabel, removeCollectionItem, selectPreset, undoCollectionRemoval,
} from '@/lib/homeDiscoveryDraft';
import { cardImage } from '@/lib/onboardingImages';

// Short notes a group needs to be understood; nothing else is explained.
const GROUP_NOTES = {
  functionality: 'We never assume a home is accessible. You confirm it for each one.',
  location: 'We never assume these from an address. Until one is confirmed for a home, it stays Unknown.',
};
const CARD_SIZES = '(min-width: 1120px) 175px, (min-width: 600px) 30vw, 45vw';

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
  if (!item) return { tone: 'info', text: 'That’s already on your list.' };
  if (item.source === 'custom') return { tone: 'info', text: `Added “${item.label}”.` };
  const label = item.presetIds.map((id) => homeDiscoveryPreset(id)).find(Boolean)?.label || criterionDisplayLabel(item.categoryKey, item.label);
  if (normalizeLabel(text) === normalizeLabel(label) || normalizeLabel(text) === normalizeLabel(item.label)) {
    return { tone: 'info', text: item.presetIds.some(isBasicsPreset) ? `Added ${label}. You’ll find it in The Basics.` : `Added ${label}.` };
  }
  return { tone: 'info', text: `“${String(text).trim()}” matches ${label}, so we selected it.` };
}

// The picture for a preset: its photograph, or none.
export const presetPicture = (preset) => (preset?.image.status === 'photo' ? cardImage(preset.image.art) : null);

// The same picture for a chosen feature, by the presets it came from.
export const featurePicture = (presetIds) => presetPicture(homeDiscoveryPreset((presetIds || []).find(isGalleryPreset)));

export default function FeatureGallery({ draft, apply }) {
  const view = useMemo(() => discoveryGalleryView(draft), [draft]);
  const [outcome, setOutcome] = useState(null);

  const run = (operation, done = null) => {
    try {
      const after = apply(operation);
      setOutcome(typeof done === 'function' ? done(after) : done);
      return null;
    } catch (error) {
      return { error: draftErrorMessage(error) };
    }
  };
  const toggle = (id, on) => {
    const refused = run((current) => (on ? selectPreset(current, id) : deselectPreset(current, id)));
    if (refused) setOutcome({ tone: 'error', text: refused.error });
  };
  const removeOther = (item) => run((current) => removeCollectionItem(current, item.key), { tone: 'info', text: `${item.label} removed.`, undo: item.key });

  return (
    <>
      <div className="nd-gallery">
        {view.groups.map((group) => (
          <fieldset key={group.key} className="nd-group" data-size={group.cards.length} aria-describedby={GROUP_NOTES[group.key] ? `group-note-${group.key}` : undefined}>
            <legend><span className="nd-heading">{group.title}</span></legend>
            <div className="nd-cards" data-layout="gallery">
              {group.cards.map((card) => (
                <SelectCard
                  key={card.id}
                  label={card.label}
                  picture={presetPicture(card)}
                  icon={card.image.icon}
                  sizes={CARD_SIZES}
                  name={`feature-${group.key}`}
                  value={card.id}
                  checked={card.selected}
                  onChange={(on) => toggle(card.id, on)}
                />
              ))}
            </div>
            {GROUP_NOTES[group.key] && <p id={`group-note-${group.key}`} className="nd-group-note">{GROUP_NOTES[group.key]}</p>}
          </fieldset>
        ))}
      </div>

      <section className="nd-own" aria-label="Your own features">
        {view.others.length > 0 && (
          <div className="nd-toggles nd-own-list">
            {view.others.map((item) => (
              <ToggleChip key={item.key} label={item.label} name="own-feature" value={item.key} checked onChange={() => removeOther(item)} />
            ))}
          </div>
        )}
        <AddInline
          className="nd-own-add"
          label="Add your own"
          fieldLabel="Describe a feature you’d love"
          placeholder="A covered spot for muddy boots…"
          suggest={(text) => featureSuggestions(draft, text)}
          onAdd={(text) => run((current) => addCustomFeature(current, text), (after) => customFeatureOutcome(draft, after, text))}
        />
        {outcome && (
          <p className="nd-outcome" data-tone={outcome.tone} role={outcome.tone === 'error' ? 'alert' : 'status'}>
            {outcome.text}
            {outcome.undo && <button type="button" className="nd-edit" onClick={() => run((current) => undoCollectionRemoval(current, outcome.undo))}>Undo</button>}
          </p>
        )}
      </section>
    </>
  );
}
