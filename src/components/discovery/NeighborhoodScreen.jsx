'use client';

// The Home Profile's location editor: the buyer's important places, and, only
// for a buyer who already answered them, the neighborhood settings and nearby
// amenities Discovery used to ask about. Those two are unscored context:
// Discovery no longer asks, but nothing a buyer saved is dropped or locked.
// "No preference" is exclusive within its own group only.

import { useMemo, useState } from 'react';
import { AddInline, SelectCard, ToggleChip } from '@/components/neighborhood-desk/Cards';
import Places from '@/components/discovery/Places';
import { NEARBY_AMENITIES, NEIGHBORHOOD_SETTINGS } from '@/lib/homeDiscoveryCatalog';
import {
  discoveryLocationView, setAmenitiesNoPreference, setImportantDestinations, setNearbyAmenities, setNeighborhoodSettings,
  setNeighborhoodSettingsNoPreference,
} from '@/lib/homeDiscoveryDraft';
import { amenityForText, isCustomAmenity } from '@/lib/homeDiscoveryFlow';

const SETTINGS_SIZES = '(min-width: 960px) 140px, 30vw';

export default function NeighborhoodScreen({ draft, confirmed, privateContext, apply, placesRef, withContext = false }) {
  const view = useMemo(() => discoveryLocationView(draft, confirmed, privateContext), [draft, confirmed, privateContext]);
  const [amenityMessage, setAmenityMessage] = useState(null);
  const chosenSettings = new Set(view.settings);
  const chosenAmenities = new Set(view.amenities.map((entry) => entry.key));
  const customAmenities = view.amenities.filter(isCustomAmenity);

  const toggleSetting = (key, on) => {
    const next = on ? [...view.settings, key] : view.settings.filter((entry) => entry !== key);
    apply((current) => setNeighborhoodSettings(current, next));
  };
  const toggleAmenity = (amenity, on) => {
    const next = on ? [...view.amenities, amenity] : view.amenities.filter((entry) => entry.key !== amenity.key);
    apply((current) => setNearbyAmenities(current, next));
  };
  const addAmenity = (text) => {
    const result = amenityForText(text);
    if (result.error) return result;
    if (chosenAmenities.has(result.amenity.key)) {
      setAmenityMessage(`${result.amenity.label} is already chosen.`);
      return null;
    }
    toggleAmenity(result.amenity, true);
    setAmenityMessage(isCustomAmenity(result.amenity) ? `Added ${result.amenity.label}.` : `${result.amenity.label} is one of the choices, so it’s now selected.`);
    return null;
  };

  return (
    <>
      <Places ref={placesRef} destinations={view.destinations} onChange={(next) => apply((current) => setImportantDestinations(current, next))} />

      {withContext && <div className="nd-groups">
        <fieldset className="nd-group">
          <legend><span className="nd-heading">Neighborhood settings</span></legend>
          <div className="nd-cards" data-layout="settings">
            {NEIGHBORHOOD_SETTINGS.map((setting) => (
              <SelectCard
                key={setting.key}
                label={setting.label}
                icon={setting.icon}
                sizes={SETTINGS_SIZES}
                name="neighborhood-setting"
                value={setting.key}
                checked={chosenSettings.has(setting.key)}
                onChange={(on) => toggleSetting(setting.key, on)}
              />
            ))}
            <SelectCard
              label="No preference"
              icon="CircleMinus"
              name="neighborhood-setting"
              value="no_preference"
              checked={view.settingsNoPreference}
              onChange={(on) => apply((current) => setNeighborhoodSettingsNoPreference(current, on))}
            />
          </div>
        </fieldset>

        <fieldset className="nd-group">
          <legend><span className="nd-heading">What would you love to have nearby?</span></legend>
          <p className="nd-helper" style={{ margin: '-4px 0 12px' }}>These are location preferences, not property requirements.</p>
          <div className="nd-toggles">
            {NEARBY_AMENITIES.map((amenity) => (
              <ToggleChip
                key={amenity.key}
                label={amenity.label}
                shortLabel={amenity.shortLabel}
                name="amenity"
                value={amenity.key}
                checked={chosenAmenities.has(amenity.key)}
                onChange={(on) => toggleAmenity({ key: amenity.key, label: amenity.label }, on)}
              />
            ))}
            {customAmenities.map((amenity) => (
              <ToggleChip key={amenity.key} label={amenity.label} name="amenity" value={amenity.key} checked onChange={(on) => toggleAmenity(amenity, on)} />
            ))}
            <AddInline label={<><span className="nd-toggle-long">Something else</span><span className="nd-toggle-short">Add my own</span></>} fieldLabel="What would you like nearby?" placeholder="Coffee shops, a gym, …" onAdd={addAmenity} />
            <ToggleChip
              label="No preference"
              name="amenity"
              value="no_preference"
              checked={view.amenitiesNoPreference}
              onChange={(on) => apply((current) => setAmenitiesNoPreference(current, on))}
            />
          </div>
          {amenityMessage && <p className="nd-outcome" role="status">{amenityMessage}</p>}
          <p className="nd-group-note">You can select more than one. “No preference” clears the other picks in its group.</p>
        </fieldset>
      </div>}
    </>
  );
}
