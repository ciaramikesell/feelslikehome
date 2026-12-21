'use client';

// Design Foundation components: small, accessible building blocks for new UI
// (first user: the Share Once import review). Styling is in
// ./foundation-components.css, where every class starts with `fdn-` and every
// value is a --flh-* token (src/styles/foundation.css). They hold no product
// rules: callers pass values in and receive choices back. Nothing here writes
// data, and no answer is ever chosen for the buyer: ConfirmCard and
// ConflictChoice always start with nothing selected.

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import './foundation-components.css';

const cx = (...names) => names.filter(Boolean).join(' ');

/* --------------------------------- Button --------------------------------- */
// primary / secondary / quiet. While busy the button keeps focus and its
// label, announces "Working", and ignores further presses.
export function Button({ variant = 'primary', busy = false, disabled = false, onClick, children, className, type = 'button', ...rest }) {
  const guard = (event) => {
    if (busy) { event.preventDefault(); return; }
    onClick?.(event);
  };
  return (
    <button
      type={type}
      className={cx('fdn-btn', className)}
      data-variant={variant}
      disabled={disabled}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={guard}
      {...rest}
    >
      {busy && <span className="fdn-spinner" aria-hidden="true" />}
      <span>{children}</span>
      {busy && <span className="fdn-sr-only">, working</span>}
    </button>
  );
}

/* -------------------------------- TextField -------------------------------- */
export function TextField({ label, hint, error, id, className, ...input }) {
  const auto = useId();
  const fieldId = id || `fdn-field-${auto}`;
  const hintId = hint ? `${fieldId}-hint` : null;
  const errorId = error ? `${fieldId}-error` : null;
  return (
    <div className={cx('fdn-field', className)} data-invalid={error ? 'true' : undefined}>
      <label className="fdn-field-label" htmlFor={fieldId}>{label}</label>
      {hint && <p className="fdn-field-hint" id={hintId}>{hint}</p>}
      <input
        id={fieldId}
        className="fdn-field-input"
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}
        {...input}
      />
      {error && <p className="fdn-field-error" id={errorId}>{error}</p>}
    </div>
  );
}

/* ---------------------------------- Chips ---------------------------------- */
// tone: must / important / nice (the buyer's tier), neutral, info.
export function Chip({ tone = 'neutral', children, className }) {
  return <span className={cx('fdn-chip', className)} data-tone={tone}>{children}</span>;
}

export function ToggleChip({ pressed = false, onChange, children, className, disabled }) {
  return (
    <button type="button" className={cx('fdn-chip', 'fdn-toggle-chip', className)} aria-pressed={pressed} disabled={disabled} onClick={() => onChange?.(!pressed)}>
      <span className="fdn-toggle-mark" aria-hidden="true">{pressed ? '✓' : '+'}</span>
      {children}
    </button>
  );
}

export const TIER_LABELS = Object.freeze({ must: 'Must have', important: 'Important', nice: 'Nice to have' });

export function TierChip({ tier }) {
  if (!TIER_LABELS[tier]) return null;
  return <Chip tone={tier}>{TIER_LABELS[tier]}</Chip>;
}

/* --------------------------------- Notice --------------------------------- */
// live: announce when it appears (status for info / warn, alert for error).
export function Notice({ tone = 'info', title, children, live = false, className }) {
  const role = live ? (tone === 'error' ? 'alert' : 'status') : undefined;
  return (
    <div className={cx('fdn-notice', className)} data-tone={tone} role={role}>
      {title && <p className="fdn-notice-title">{title}</p>}
      <div className="fdn-notice-body">{children}</div>
    </div>
  );
}

/* ---------------------------------- Sheet ---------------------------------- */
// A modal sheet: focus moves in, Tab stays inside, Escape or the close button
// closes it, and focus returns to what opened it.
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Sheet({ open, onClose, title, children, closeLabel = 'Close' }) {
  const panel = useRef(null);
  const opener = useRef(null);
  const titleId = useId();
  useEffect(() => {
    if (!open) return undefined;
    opener.current = document.activeElement;
    const first = panel.current?.querySelector(FOCUSABLE);
    (first || panel.current)?.focus();
    return () => { opener.current?.focus?.(); };
  }, [open]);
  const onKeyDown = useCallback((event) => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose?.(); return; }
    if (event.key !== 'Tab' || !panel.current) return;
    const items = [...panel.current.querySelectorAll(FOCUSABLE)];
    if (!items.length) { event.preventDefault(); return; }
    const first = items[0]; const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }, [onClose]);
  if (!open) return null;
  return (
    <div className="fdn-sheet-layer">
      <div className="fdn-sheet-backdrop" aria-hidden="true" onClick={onClose} />
      <div className="fdn-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={panel} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className="fdn-sheet-head">
          <h2 className="fdn-sheet-title" id={titleId}>{title}</h2>
          <button type="button" className="fdn-btn fdn-sheet-close" data-variant="quiet" onClick={onClose}>{closeLabel}</button>
        </div>
        <div className="fdn-sheet-body">{children}</div>
      </div>
    </div>
  );
}

/* ------------------------------ ProgressSteps ------------------------------ */
export function ProgressSteps({ steps = [], current = 0, label = 'Progress' }) {
  return (
    <nav className="fdn-steps" aria-label={label}>
      <ol>
        {steps.map((step, index) => {
          const state = index < current ? 'done' : index === current ? 'current' : 'upcoming';
          return (
            <li key={step} data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
              <span className="fdn-step-mark" aria-hidden="true">{state === 'done' ? '✓' : index + 1}</span>
              <span className="fdn-step-label">{step}</span>
              {state === 'done' && <span className="fdn-sr-only"> (done)</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/* ------------------------------ EvidenceBadge ------------------------------ */
// Where a fact came from and when: "From your screenshots · Dec 15".
export function formatEvidenceDate(date) {
  if (!date) return '';
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(value);
}

export function EvidenceBadge({ source, date }) {
  const when = formatEvidenceDate(date);
  return (
    <span className="fdn-evidence">
      <span className="fdn-evidence-dot" aria-hidden="true" />
      <span>{source}{when ? <> <span aria-hidden="true">·</span><span className="fdn-sr-only">,</span> {when}</> : null}</span>
    </span>
  );
}

/* ------------------------------- UnknownBadge ------------------------------- */
export function UnknownBadge({ label = 'Unknown' }) {
  const id = useId();
  return (
    <span className="fdn-unknown" aria-describedby={`${id}-why`}>
      <span className="fdn-unknown-mark" aria-hidden="true">?</span>
      {label}
      <span className="fdn-sr-only" id={`${id}-why`}>Not known yet. Unknown never counts against a home.</span>
    </span>
  );
}

/* ------------------------------ ListingSaysNote ------------------------------ */
// The listing's own words (a subjective claim). Shown, never an answer, never Match.
// `note` replaces the closing line when the words back a fact a member may
// confirm (Package 5b), which is not a claim and can reach Match once confirmed.
export function ListingSaysNote({ quote, source = 'The listing says', note = 'This is the listing’s description, not a confirmed fact. It doesn’t affect Match.' }) {
  return (
    <figure className="fdn-listing-says">
      <figcaption className="fdn-listing-says-source">{source}</figcaption>
      <blockquote className="fdn-listing-says-quote"><p>“{quote}”</p></blockquote>
      <p className="fdn-listing-says-note">{note}</p>
    </figure>
  );
}

/* -------------------------------- Radio group -------------------------------- */
// Native radios: arrow keys, one tab stop, screen-reader state for free.
function RadioOptions({ name, options, value, onChange, disabled }) {
  return (
    <div className="fdn-options">
      {options.map((option) => (
        <label key={option.key} className="fdn-option" data-checked={value === option.key ? 'true' : undefined}>
          <input type="radio" name={name} value={option.key} checked={value === option.key} onChange={() => onChange(option.key)} disabled={disabled} />
          <span className="fdn-option-face">{option.label}</span>
        </label>
      ))}
    </div>
  );
}

export const CONFIRM_ANSWERS = Object.freeze([
  { key: 'yes', label: 'Yes' },
  { key: 'no', label: 'No' },
  { key: 'unsure', label: 'Not sure' },
]);

/* -------------------------------- ConfirmCard -------------------------------- */
// One question for the buyer, with their tier and the evidence behind it.
// Nothing is preselected; "Not sure" keeps the answer Unknown.
export function ConfirmCard({ question, tier, evidence, children, onAnswer, disabled = false }) {
  const [answer, setAnswer] = useState(null);
  const name = useId();
  const choose = (key) => { setAnswer(key); onAnswer?.(key); };
  return (
    <fieldset className="fdn-card fdn-confirm" disabled={disabled}>
      <legend className="fdn-confirm-question">{question}</legend>
      <div className="fdn-confirm-meta">
        <TierChip tier={tier} />
        {evidence}
      </div>
      {children}
      <RadioOptions name={`fdn-confirm-${name}`} options={CONFIRM_ANSWERS} value={answer} onChange={choose} disabled={disabled} />
    </fieldset>
  );
}

/* ------------------------------- ConflictChoice ------------------------------- */
// Two sources disagree. The buyer picks which to keep; nothing is preselected
// and nothing is merged. options: [{ key, source, value }].
export function ConflictChoice({ label, options = [], onKeep, onSkip, busy = false, keepLabel = 'Keep selected value', skipLabel = 'Decide later', lead = 'These say different things. Choose one to keep, or decide later. Until then it stays Unknown.' }) {
  const [choice, setChoice] = useState(null);
  const name = useId();
  const titleId = useId();
  return (
    <section className="fdn-card fdn-conflict" aria-labelledby={titleId}>
      <h3 className="fdn-conflict-title" id={titleId}>Which {label} is right?</h3>
      <p className="fdn-conflict-lead">{lead}</p>
      <fieldset className="fdn-conflict-options">
        <legend className="fdn-sr-only">{`Which ${label} to keep`}</legend>
        <RadioOptions
          name={`fdn-conflict-${name}`}
          value={choice}
          onChange={setChoice}
          options={options.map((option) => ({ key: option.key, label: <><span className="fdn-conflict-source">{option.source}</span><span className="fdn-conflict-value">{option.value}</span></> }))}
        />
      </fieldset>
      <div className="fdn-actions">
        <Button onClick={() => onKeep?.(choice)} disabled={!choice} busy={busy}>{keepLabel}</Button>
        {onSkip && <Button variant="quiet" onClick={onSkip} disabled={busy}>{skipLabel}</Button>}
      </div>
    </section>
  );
}
