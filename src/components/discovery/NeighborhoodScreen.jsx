'use client';

// Step 2 — Neighborhood: neighborhood settings, nearby amenities and important
// destinations. Every answer goes into the private draft through the existing
// pure operations; nothing here is scored by Match:
//   • settings and amenities are unscored context (no property evidence can
//     answer them, and nothing is inferred);
//   • destinations are private to this buyer (home_discovery_private_context
//     at confirmation, never the shared document) and no driving-time check
//     runs yet, so none is shown as checked or able to fail a home.
// "No preference" is exclusive within its own group only.

import { useMemo, useState } from 'react';
import { AddInline, SelectCard, ToggleChip } from '@/components/neighborhood-desk/Cards';
import { NumericField } from '@/components/neighborhood-desk/NeighborhoodDesk';
import { NEARBY_AMENITIES, NEIGHBORHOOD_SETTINGS } from '@/lib/homeDiscoveryCatalog';
import {
  discoveryLocationView, setAmenitiesNoPreference, setImportantDestinations, setNearbyAmenities, setNeighborhoodSettings,
  setNeighborhoodSettingsNoPreference,
} from '@/lib/homeDiscoveryDraft';
import {
  DESTINATION_MINUTES, MAX_DESTINATIONS, amenityForText, isCustomAmenity, parseDestinationInput,
} from '@/lib/homeDiscoveryFlow';

const SETTINGS_SIZES = '(min-width: 960px) 140px, 30vw';

function DestinationForm({ initial, onSave, onCancel, saveLabel }) {
  const [fields, setFields] = useState(() => ({
    label: initial?.label || '', address: initial?.address || '', maxDriveMinutes: initial?.maxDriveMinutes ? String(initial.maxDriveMinutes) : '',
  }));
  const [errors, setErrors] = useState({});
  const set = (key) => (value) => { setFields((current) => ({ ...current, [key]: value })); setErrors((current) => ({ ...current, [key]: undefined })); };
  const submit = (event) => {
    event.preventDefault();
    const result = parseDestinationInput(fields);
    if (result.errors) { setErrors(result.errors); return; }
    onSave(result.destination);
  };
  return (
    <form className="nd-destination-form" onSubmit={submit} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onCancel(); } }} aria-label={saveLabel}>
      <NumericField id="destination-label" label="Name" placeholder="Work, family, school…" inputMode="text" value={fields.label} onChange={set('label')} error={errors.label} />
      <NumericField id="destination-address" label="Address or place" placeholder="Street address, town or place" inputMode="text" value={fields.address} onChange={set('address')} error={errors.address} />
      <div className="nd-field">
        <label className="nd-field-label" htmlFor="destination-minutes">Maximum driving time</label>
        <div className="nd-input-wrap" data-invalid={errors.maxDriveMinutes ? 'true' : undefined}>
          <select id="destination-minutes" className="nd-select" value={fields.maxDriveMinutes} onChange={(event) => set('maxDriveMinutes')(event.target.value)}>
            <option value="">No limit</option>
            {DESTINATION_MINUTES.map((minutes) => <option key={minutes} value={String(minutes)}>{`${minutes} minutes`}</option>)}
          </select>
        </div>
        {errors.maxDriveMinutes && <p className="nd-field-error">{errors.maxDriveMinutes}</p>}
      </div>
      <div className="nd-form-actions">
        <button type="submit" className="nd-button nd-button-primary">{saveLabel}</button>
        <button type="button" className="nd-button nd-button-quiet" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function Destinations({ destinations, onChange }) {
  // null: closed; 'new': adding; a number: editing that row.
  const [editing, setEditing] = useState(null);
  const [message, setMessage] = useState('');
  const save = (index) => (destination) => {
    const next = [...destinations];
    if (index === 'new') next.push(destination); else next[index] = destination;
    onChange(next);
    setEditing(null);
    setMessage(index === 'new' ? `${destination.label} added.` : `${destination.label} updated.`);
  };
  const remove = (index) => {
    const removed = destinations[index];
    onChange(destinations.filter((_, i) => i !== index));
    setEditing(null);
    setMessage(`${removed.label} removed.`);
  };
  return (
    <section className="nd-section" aria-labelledby="destinations-heading">
      <h2 id="destinations-heading" className="nd-heading">Important destinations</h2>
      <p className="nd-helper" style={{ marginTop: 0 }}>Is there somewhere you need to be close to?</p>
      {destinations.length > 0 && (
        <ul className="nd-destinations">
          {destinations.map((destination, index) => (
            <li key={`${destination.label}-${index}`}>
              {editing === index ? (
                <DestinationForm initial={destination} saveLabel="Save destination" onSave={save(index)} onCancel={() => setEditing(null)} />
              ) : (
                <div className="nd-destination">
                  <span className="nd-destination-text">
                    <strong>{destination.label}</strong>
                    <span>{destination.address}</span>
                    <span>{destination.maxDriveMinutes ? `Within ${destination.maxDriveMinutes} minutes · not checked yet` : 'No driving-time limit'}</span>
                  </span>
                  <span className="nd-destination-actions">
                    <button type="button" className="nd-button-text" onClick={() => setEditing(index)} aria-label={`Edit ${destination.label}`}>Edit</button>
                    <button type="button" className="nd-button-text" onClick={() => remove(index)} aria-label={`Remove ${destination.label}`}>Remove</button>
                  </span>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing === 'new'
        ? <DestinationForm saveLabel="Add destination" onSave={save('new')} onCancel={() => setEditing(null)} />
        : destinations.length < MAX_DESTINATIONS && (
          <p style={{ margin: '10px 0 0' }}>
            <button type="button" className="nd-outline-button" onClick={() => setEditing('new')}><span aria-hidden="true">+</span> Add an important destination</button>
          </p>
        )}
      <p className="nd-group-note">Optional and private to you. Driving-time checks aren’t available yet.</p>
      <p className="nd-sr-only" aria-live="polite">{message}</p>
    </section>
  );
}

export default function NeighborhoodScreen({ draft, confirmed, privateContext, apply }) {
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
      <div className="nd-groups">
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
      </div>

      <Destinations destinations={view.destinations} onChange={(next) => apply((current) => setImportantDestinations(current, next))} />
    </>
  );
}

