'use client';

// "Places that matter to you": the buyer's important destinations, in Step 1
// and in the Home Profile. They are private to this buyer: they stay in the
// private draft and, at confirmation, move only to their own private context,
// never to the shared document a co-buyer or Realtor can read. Nothing here
// looks up an address or a route (that happens later, for saved homes, within
// the limits of docs/personal-destinations-spec.md).

import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { NumericField } from '@/components/neighborhood-desk/NeighborhoodDesk';
import {
  DESTINATION_MINUTES, MAX_DESTINATIONS, PLACES_DRIVE_NOTE, PLACES_PRIVACY_NOTE, PLACE_SHORTCUTS, parseDestinationInput,
} from '@/lib/homeDiscoveryFlow';

const fold = (text) => String(text || '').replace(/\s+/g, ' ').trim().toLowerCase();
const EMPTY = { label: '', address: '', maxDriveMinutes: '' };

function PlaceForm({ fields, errors, onField, onSubmit, onCancel, saveLabel, autoFocus }) {
  const formRef = useRef(null);
  useEffect(() => {
    formRef.current?.querySelector(autoFocus === 'address' ? '#destination-address' : '#destination-label')?.focus();
  }, [autoFocus]);
  return (
    <form
      ref={formRef}
      className="nd-destination-form"
      onSubmit={(event) => { event.preventDefault(); onSubmit(); }}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onCancel(); } }}
      aria-label={saveLabel}
    >
      <NumericField id="destination-label" label="Name" placeholder="Mom’s house" inputMode="text" value={fields.label} onChange={(value) => onField('label', value)} error={errors.label} />
      <NumericField id="destination-address" label="Address" placeholder="Street, city and state" inputMode="text" value={fields.address} onChange={(value) => onField('address', value)} error={errors.address} />
      <div className="nd-field">
        <label className="nd-field-label" htmlFor="destination-minutes">Maximum drive</label>
        <div className="nd-input-wrap" data-invalid={errors.maxDriveMinutes ? 'true' : undefined}>
          <select id="destination-minutes" className="nd-select" value={fields.maxDriveMinutes} onChange={(event) => onField('maxDriveMinutes', event.target.value)}>
            <option value="">No limit</option>
            {/* A limit saved before that isn't one of the choices stays as it is. */}
            {[...new Set([...DESTINATION_MINUTES, ...(Number(fields.maxDriveMinutes) ? [Number(fields.maxDriveMinutes)] : [])])].sort((a, b) => a - b)
              .map((minutes) => <option key={minutes} value={String(minutes)}>{`${minutes} minutes`}</option>)}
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

// `ref.commit()` is called before the screen is left: a completed place still
// in the form is kept, an untouched form is simply closed, and a half-filled
// one returns false with what is missing shown, so nothing typed is lost.
// `onAttention` is called when that happens, so a folded section can open;
// `heading={false}` when the section around it already names it.
export default function Places({ destinations, onChange, ref, onAttention = null, heading = true }) {
  // null, or { index: 'new' | row, shortcut, fields, errors }
  const [form, setForm] = useState(null);
  const [message, setMessage] = useState('');
  const openers = useRef(new Map());
  const wrapRef = useRef(null);

  const close = (focusKey = form?.shortcut ?? form?.index) => {
    setForm(null);
    if (focusKey != null) requestAnimationFrame(() => openers.current.get(focusKey)?.focus());
  };
  const setField = (key, value) => setForm((current) => ({ ...current, fields: { ...current.fields, [key]: value }, errors: { ...current.errors, [key]: undefined } }));

  const save = useCallback((refocus = true) => {
    const { index, fields } = form;
    const existing = index === 'new' ? null : destinations[index];
    const result = parseDestinationInput(fields, { keepMinutes: existing?.maxDriveMinutes ?? null });
    const repeated = !result.errors && destinations.some((entry, i) => i !== index
      && fold(entry.label) === fold(result.destination.label) && fold(entry.address) === fold(result.destination.address));
    if (result.errors || repeated) {
      setForm((current) => ({ ...current, errors: result.errors || { address: 'You’ve already added this place.' } }));
      return false;
    }
    const next = [...destinations];
    if (index === 'new') next.push(result.destination); else next[index] = result.destination;
    onChange(next);
    setMessage(index === 'new' ? `${result.destination.label} added.` : `${result.destination.label} updated.`);
    setForm(null);
    if (refocus) requestAnimationFrame(() => openers.current.get(form.shortcut ?? index)?.focus());
    return true;
  }, [form, destinations, onChange]);

  useImperativeHandle(ref, () => ({
    commit() {
      if (!form) return true;
      const name = PLACE_SHORTCUTS.find((entry) => entry.key === form.shortcut)?.name ?? '';
      const untouched = form.index === 'new' && !form.fields.address.trim() && !form.fields.maxDriveMinutes && fold(form.fields.label) === fold(name);
      if (untouched) { setForm(null); return true; }
      if (save(false)) return true;
      onAttention?.();
      requestAnimationFrame(() => {
        const bad = wrapRef.current?.querySelector('[aria-invalid="true"], [data-invalid="true"] select');
        bad?.focus();
        bad?.scrollIntoView({ block: 'center' });
      });
      return false;
    },
  }), [form, save, onAttention]);

  // A shortcut opens the form with its name filled in. While a form is already
  // open it only changes the name, and never one the buyer typed themselves.
  const choose = (shortcut) => {
    if (form?.index === 'new') {
      const names = PLACE_SHORTCUTS.map((entry) => fold(entry.name));
      const typed = !names.includes(fold(form.fields.label));
      if (form.shortcut === shortcut.key && !form.fields.address.trim() && !typed) { close(shortcut.key); return; }
      setForm({ ...form, shortcut: shortcut.key, fields: { ...form.fields, label: typed ? form.fields.label : shortcut.name }, errors: {} });
      return;
    }
    setForm({ index: 'new', shortcut: shortcut.key, fields: { ...EMPTY, label: shortcut.name }, errors: {} });
  };
  const edit = (index) => {
    const entry = destinations[index];
    setForm({ index, shortcut: null, fields: { label: entry.label, address: entry.address, maxDriveMinutes: entry.maxDriveMinutes ? String(entry.maxDriveMinutes) : '' }, errors: {} });
  };
  const remove = (index) => {
    onChange(destinations.filter((_, i) => i !== index));
    setForm(null);
    setMessage(`${destinations[index].label} removed.`);
    requestAnimationFrame(() => openers.current.get(PLACE_SHORTCUTS[0].key)?.focus());
  };
  const formProps = form && {
    fields: form.fields, errors: form.errors, onField: setField, onSubmit: () => save(), onCancel: () => close(),
  };

  return (
    <section ref={wrapRef} className={heading ? 'nd-section nd-places' : 'nd-places'} aria-label="Places that matter to you">
      {heading && <h2 className="nd-heading">Places that matter to you</h2>}
      <p className="nd-places-lead">Is there somewhere you’d love to stay close to?</p>
      {destinations.length > 0 && (
        <ul className="nd-destinations">
          {destinations.map((destination, index) => (
            <li key={`${destination.label}-${index}`}>
              {form?.index === index ? <PlaceForm {...formProps} saveLabel="Save place" autoFocus="label" /> : (
                <div className="nd-destination">
                  <span className="nd-destination-text">
                    <strong>{destination.label}</strong>
                    <span>{destination.address}</span>
                    <span>{destination.maxDriveMinutes ? `Within ${destination.maxDriveMinutes} minutes` : 'No maximum drive'}</span>
                  </span>
                  <span className="nd-destination-actions">
                    <button type="button" className="nd-button-text" ref={(node) => { if (node) openers.current.set(index, node); else openers.current.delete(index); }} onClick={() => edit(index)} aria-label={`Edit ${destination.label}`}>Edit</button>
                    <button type="button" className="nd-button-text" onClick={() => remove(index)} aria-label={`Remove ${destination.label}`}>Remove</button>
                  </span>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {destinations.length < MAX_DESTINATIONS ? (
        <div className="nd-place-shortcuts" role="group" aria-label="Add a place">
          {PLACE_SHORTCUTS.map((shortcut) => {
            const open = form?.index === 'new' && form.shortcut === shortcut.key;
            return (
              <button
                key={shortcut.key}
                type="button"
                ref={(node) => { if (node) openers.current.set(shortcut.key, node); else openers.current.delete(shortcut.key); }}
                className="nd-place-shortcut"
                aria-expanded={open}
                onClick={() => choose(shortcut)}
              >
                <span aria-hidden="true">{open ? '–' : '+'}</span> {shortcut.label}
              </button>
            );
          })}
        </div>
      ) : <p className="nd-helper">{`That’s all ${MAX_DESTINATIONS} places. Remove one to add another.`}</p>}
      {form?.index === 'new' && <PlaceForm {...formProps} saveLabel="Add place" autoFocus={form.shortcut === 'other' ? 'label' : 'address'} />}
      <p className="nd-group-note"><strong>{PLACES_PRIVACY_NOTE}</strong>{(form || destinations.length > 0) && ` ${PLACES_DRIVE_NOTE}`}</p>
      <p className="nd-sr-only" aria-live="polite">{message}</p>
    </section>
  );
}
