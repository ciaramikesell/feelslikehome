'use client';

// Neighborhood Desk selection controls: editorial photo cards, icon cards for
// pictures not delivered yet, toggle chips and the inline "add your own"
// field. Every control is a native checkbox (or text input) underneath, so
// keyboard, touch and screen readers work as they do for any checkbox. No
// product rules: values in, choices out.

import { useEffect, useId, useRef, useState } from 'react';
import {
  AppWindow, Ban, Building2, CircleMinus, DoorOpen, Footprints, House, Layers, Library, Shirt, Sofa, Store, Tractor,
  Route, TreeDeciduous, Trees, Warehouse, Waves,
} from 'lucide-react';

// Icons named by the catalog (image.icon) and the neighborhood settings. Only
// these are bundled.
const ICONS = {
  AppWindow, Ban, Building2, CircleMinus, DoorOpen, Footprints, House, Layers, Library, Shirt, Sofa, Store, Tractor,
  Route, TreeDeciduous, Trees, Warehouse, Waves,
};
export const ndIcon = (name) => ICONS[name] || null;

const cx = (...names) => names.filter(Boolean).join(' ');

// The selected mark in a card's corner (a ring when not selected).
function CardMark({ checked }) {
  return (
    <span className="nd-card-mark" data-checked={checked ? 'true' : undefined} aria-hidden="true">
      {checked && <svg viewBox="0 0 12 12" width="10" height="10"><path d="M2.5 6.2 5 8.6 9.6 3.6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>}
    </span>
  );
}

// One selectable card: a picture (a photograph, or an icon tile)
// with its label below. `picture`: { kind, src, srcSet? } | null; `icon`: an icon name.
export function SelectCard({ label, checked, onChange, picture = null, icon = null, sizes, name, value, disabled, describedBy }) {
  const Icon = ndIcon(icon);
  return (
    <label className="nd-card" data-checked={checked ? 'true' : undefined}>
      <input
        type="checkbox"
        className="nd-card-input"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="nd-card-picture">
        {picture
          // eslint-disable-next-line @next/next/no-img-element -- card-sized derivatives with their own srcSet
          ? <img src={picture.src} srcSet={picture.srcSet} sizes={sizes} alt="" loading="lazy" decoding="async" width="400" height="300" />
          : <span className="nd-card-icon" aria-hidden="true">{Icon && <Icon size={28} strokeWidth={1.5} />}</span>}
        <CardMark checked={checked} />
      </span>
      <span className="nd-card-label">{label}</span>
    </label>
  );
}

// A compact, naturally wrapping toggle chip (a checkbox). `shortLabel` is the
// approved phone wording; the full label shows from tablet up.
export function ToggleChip({ label, shortLabel, checked, onChange, name, value }) {
  return (
    <label className="nd-toggle" data-checked={checked ? 'true' : undefined}>
      <input
        type="checkbox"
        className="nd-toggle-input"
        name={name}
        value={value}
        checked={checked}
        // The full wording names it everywhere, also while a phone shows the short one.
        aria-label={shortLabel && shortLabel !== label ? label : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="nd-toggle-face">
        {checked && <span className="nd-toggle-check" aria-hidden="true">✓</span>}
        {shortLabel && shortLabel !== label
          ? <><span className="nd-toggle-long">{label}</span><span className="nd-toggle-short" aria-hidden="true">{shortLabel}</span></>
          : label}
      </span>
    </label>
  );
}

// "+ Add something that's missing": a text button that opens one field with
// Add and Cancel. `onAdd(text)` returns { error } to keep the field open with
// a message, or anything else to close it. The opener gets focus back.
// `suggest(text)` may return existing choices ([{ id, label, text }]) to offer
// before the typed words are added as they are; picking one calls onAdd with it.
export function AddInline({ label, fieldLabel, placeholder, submitLabel = 'Add', onAdd, suggest = null, maxLength = 80, className }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const inputRef = useRef(null);
  const openerRef = useRef(null);
  const reopen = useRef(false);
  const id = useId();
  useEffect(() => {
    if (open) inputRef.current?.focus();
    else if (reopen.current) { reopen.current = false; openerRef.current?.focus(); }
  }, [open]);
  const close = () => { reopen.current = true; setOpen(false); setText(''); setError(null); };
  const suggestions = open && suggest ? suggest(text) : [];
  const add = (value) => {
    const result = onAdd(value);
    if (result?.error) { setError(result.error); return; }
    close();
  };
  const submit = (event) => { event.preventDefault(); add(text); };
  if (!open) {
    return (
      <button type="button" ref={openerRef} className={cx('nd-add', className)} onClick={() => setOpen(true)}>
        <span aria-hidden="true">+</span> {label}
      </button>
    );
  }
  return (
    <form className={cx('nd-add-form', className)} onSubmit={submit} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}>
      <label className="nd-field-label" htmlFor={id}>{fieldLabel}</label>
      <div className="nd-add-row">
        <div className="nd-input-wrap" data-invalid={error ? 'true' : undefined}>
          <input
            id={id}
            ref={inputRef}
            className="nd-input"
            type="text"
            autoComplete="off"
            enterKeyHint="done"
            maxLength={maxLength}
            placeholder={placeholder}
            value={text}
            onChange={(event) => { setText(event.target.value); setError(null); }}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
          />
        </div>
        <button type="submit" className="nd-button nd-button-primary">{submitLabel}</button>
        <button type="button" className="nd-button nd-button-quiet" onClick={close}>Cancel</button>
      </div>
      {error && <p id={`${id}-error`} className="nd-field-error" role="alert">{error}</p>}
      {suggest && <p className="nd-sr-only" role="status">{suggestions.length ? `${suggestions.length} existing ${suggestions.length === 1 ? 'preference matches' : 'preferences match'}.` : ''}</p>}
      {suggestions.length > 0 && (
        <div className="nd-suggestions" role="group" aria-label="Existing preferences">
          <span className="nd-suggestions-title">Already here. Is it one of these?</span>
          {suggestions.map((entry) => <button key={entry.id} type="button" className="nd-suggestion" onClick={() => add(entry.text)}><span aria-hidden="true">+</span> {entry.label}</button>)}
        </div>
      )}
    </form>
  );
}
