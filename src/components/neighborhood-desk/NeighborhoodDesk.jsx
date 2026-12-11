'use client';

// The Neighborhood Desk — reusable, scoped Home Discovery V9 components.
// Styling lives in ./neighborhood-desk.css, where every rule is scoped to
// `.nd` classes, so these components never restyle an existing screen. They
// hold no product rules: screens pass values in and receive choices back.

import { useId, useState } from 'react';
import './neighborhood-desk.css';

const FONT_HREF = 'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,500..700&family=Figtree:wght@400..700&display=swap';

const cx = (...names) => names.filter(Boolean).join(' ');

// The scoped root: tokens, background and the two typefaces. React hoists the
// stylesheet link into <head> and loads it once, only where NdRoot renders.
export function NdRoot({ children, className }) {
  return (
    <>
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      <link rel="stylesheet" href={FONT_HREF} precedence="default" />
      <div className={cx('nd', className)}>{children}</div>
    </>
  );
}

export function Wordmark({ as: Tag = 'p' }) {
  return <Tag className="nd-wordmark">Feels Like Home<span className="nd-wordmark-dot" aria-hidden="true">.</span></Tag>;
}

export function Masthead({ context = 'Home Discovery', children = null }) {
  return (
    <header className="nd-masthead">
      <div className="nd-masthead-inner">
        <Wordmark />
        {children}
        {context && !children && <span className="nd-masthead-context">{context}</span>}
      </div>
    </header>
  );
}

// "Search essentials … Step 1 of 6" and one segment per step. `progress` is
// discoveryProgress() (src/lib/homeDiscoveryFlow.js).
export function DiscoveryProgress({ progress }) {
  if (!progress) return null;
  return (
    <div className="nd-progress">
      <div className="nd-progress-row">
        <span className="nd-progress-label">{progress.label}</span>
        <span>{progress.caption}</span>
      </div>
      <ol className="nd-progress-track" style={{ '--nd-steps': progress.total }} aria-label={`Home Discovery progress: ${progress.caption}, ${progress.label}`}>
        {progress.segments.map((segment) => (
          <li key={segment.number} className="nd-progress-segment" data-state={segment.state} aria-current={segment.state === 'current' ? 'step' : undefined}>
            <span className="nd-sr-only">{`Step ${segment.number}: ${segment.label}${segment.state === 'done' ? ' (visited)' : ''}`}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// One question screen: progress, a focusable title, a lead, the content and
// the footer. `titleRef` lets the flow move focus to the title on arrival.
export function QuestionShell({ progress, title, lead, titleRef, children, footer }) {
  return (
    <>
      <DiscoveryProgress progress={progress} />
      <div className="nd-question-header">
        <h1 className="nd-title" ref={titleRef} tabIndex={-1}>{title}</h1>
        {lead && <p className="nd-lead">{lead}</p>}
      </div>
      {children}
      {footer}
    </>
  );
}

export function NdButton({ variant = 'primary', busy = false, block = false, arrow = false, className, children, disabled, ...props }) {
  return (
    <button
      type="button"
      className={cx('nd-button', `nd-button-${variant}`, block && 'nd-button-block', className)}
      disabled={disabled || busy}
      aria-busy={busy ? 'true' : undefined}
      {...props}
    >
      {busy && <span className="nd-spinner" aria-hidden="true" />}
      {children}
      {arrow && !busy && <span aria-hidden="true">→</span>}
    </button>
  );
}

export function TextButton({ className, children, ...props }) {
  return <button type="button" className={cx('nd-button-text', className)} {...props}>{children}</button>;
}

// Single choice, as native radio inputs styled as buttons: arrow keys, Tab
// and screen readers behave as for any radio group. Nothing is selected until
// the person chooses (value null).
export function ChoiceGroup({ legend, legendClassName = 'nd-subheading', options, value, onChange, name, columns = 2, error, hint, disabled, className, groupRef }) {
  const generated = useId();
  const groupName = name || `nd-choice-${generated}`;
  const errorId = error ? `${groupName}-error` : undefined;
  const hintId = hint ? `${groupName}-hint` : undefined;
  return (
    <fieldset ref={groupRef} className={cx('nd-fieldset', className)} aria-invalid={error ? 'true' : undefined} aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}>
      <legend className={cx('nd-legend', legendClassName)}>{legend}</legend>
      <div className="nd-choices" style={{ '--nd-cols': columns }}>
        {options.map((option) => {
          const checked = value === option.key;
          return (
            <label key={option.key} className="nd-choice">
              <input type="radio" name={groupName} value={option.key} checked={checked} disabled={disabled} onChange={() => onChange(option.key)} />
              <span className="nd-choice-face">
                {checked && <span className="nd-choice-check" aria-hidden="true">✓</span>}
                {option.label}
              </span>
            </label>
          );
        })}
      </div>
      {hint && <p id={hintId} className="nd-helper">{hint}</p>}
      {error && <p id={errorId} className="nd-field-error" role="alert">{error}</p>}
    </fieldset>
  );
}

const FIRMNESS_OPTIONS = [{ key: 'firm', label: 'Firm' }, { key: 'flexible', label: 'Flexible' }];

// Firm or Flexible for one number. Shown only once the number is valid.
export function FirmFlexibleControl({ fieldLabel, value, onChange, name }) {
  return (
    <ChoiceGroup
      className="nd-firmness"
      legend={<span className="nd-sr-only">{`${fieldLabel}: firm or flexible`}</span>}
      legendClassName="nd-legend"
      name={name}
      options={FIRMNESS_OPTIONS}
      value={value}
      onChange={onChange}
    />
  );
}

// A number with its unit inside the field ("beds", "sq ft", "$").
export function NumericField({ id, label, unit, unitLabel, placeholder, value, onChange, onBlur, error, inputMode = 'numeric', children }) {
  const errorId = error ? `${id}-error` : undefined;
  return (
    <div className="nd-field">
      <label className="nd-field-label" htmlFor={id}>{label}</label>
      <div className="nd-input-wrap" data-invalid={error ? 'true' : undefined}>
        <input
          id={id}
          className="nd-input"
          type="text"
          inputMode={inputMode}
          autoComplete="off"
          enterKeyHint="next"
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onBlur}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={errorId}
        />
        {unit && <span className="nd-input-unit" aria-hidden="true">{unit}</span>}
        {unitLabel && <span className="nd-sr-only">{`in ${unitLabel}`}</span>}
      </div>
      {error && <p id={errorId} className="nd-field-error">{error}</p>}
      {children}
    </div>
  );
}

const BUCKET_EMPTY = {
  fresh_picks: 'New picks land here.',
  must: 'Nothing here yet.',
  important: 'Nothing here yet.',
  nice: 'Nothing here yet.',
};

// One collection chip, toned by its level. The grip shows it can be moved
// (moving arrives with the feature screens).
export function PriorityChip({ tone, children }) {
  return <li className="nd-chip" data-tone={tone}><span className="nd-chip-grip" aria-hidden="true" />{children}</li>;
}

export function CollectionBucket({ bucket }) {
  return (
    <section className="nd-bucket" data-bucket={bucket.key} aria-label={`${bucket.title}, ${bucket.items.length}`}>
      <div className="nd-bucket-head">
        <h3 className="nd-bucket-title">{bucket.title}</h3>
        <span className="nd-bucket-count">{bucket.key === 'fresh_picks' && bucket.items.length ? `${bucket.items.length} new` : bucket.items.length}</span>
      </div>
      {bucket.items.length
        ? <ul className="nd-chips">{bucket.items.map((item) => <PriorityChip key={item.key} tone={bucket.key}>{item.displayLabel}</PriorityChip>)}</ul>
        : <p className="nd-bucket-empty">{BUCKET_EMPTY[bucket.key]}</p>}
    </section>
  );
}

// The compact Home Collection line beneath a question; it expands in place
// (no navigation, so the page keeps its scroll position). `view` is
// homeCollectionView(); `summary` is collectionSummary().
export function CollectionDisclosure({ view, summary, compact = false }) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <section className="nd-collection" aria-label="Home Collection">
      <button type="button" className="nd-collection-toggle" data-compact={compact ? 'true' : undefined} aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((value) => !value)}>
        <span>
          <span className="nd-collection-title">Home Collection</span>
          <span className="nd-collection-count">{summary.text}</span>
        </span>
        <span className="nd-chevron" aria-hidden="true" />
      </button>
      <div id={bodyId} className="nd-collection-body" hidden={!open}>
        {view.map((bucket) => <CollectionBucket key={bucket.key} bucket={bucket} />)}
      </div>
    </section>
  );
}

// Back on the left; Skip for now and the primary action on the right; then
// the private-draft note and the save status.
export function NavFooter({ onBack, onSkip, onContinue, continueLabel = 'Continue', busy = false, note, status }) {
  return (
    <footer className="nd-footer">
      <div className="nd-footer-row">
        {onBack ? <TextButton onClick={onBack}><span aria-hidden="true">←</span> Back</TextButton> : <span />}
        <div className="nd-footer-actions">
          {onSkip && <TextButton onClick={onSkip} disabled={busy}>Skip for now</TextButton>}
          {onContinue && <NdButton onClick={onContinue} busy={busy} arrow>{continueLabel}</NdButton>}
        </div>
      </div>
      {status}
      {note && <p className="nd-footer-note">{note}</p>}
    </footer>
  );
}

const SAVE_TEXT = { saved: 'Saved to your private draft', pending: 'Saving…', saving: 'Saving…', error: 'Couldn’t save your latest change.' };

// Polite live status for the private draft; offers Try again after a failure.
export function SaveStatus({ state, onRetry }) {
  if (!state || state === 'idle') return <p className="nd-save-status" aria-live="polite" />;
  return (
    <p className="nd-save-status" data-state={state} aria-live="polite">
      {SAVE_TEXT[state]}
      {state === 'error' && onRetry && <button type="button" onClick={onRetry}>Try again</button>}
    </p>
  );
}

export function Notice({ tone = 'info', children, role }) {
  return <p className="nd-notice" data-tone={tone} role={role}>{children}</p>;
}

export function LoadingFields({ label = 'Opening your private draft…', rows = 4 }) {
  return (
    <div className="nd-skeleton" role="status" aria-live="polite">
      <span className="nd-sr-only">{label}</span>
      {Array.from({ length: rows }, (_, index) => <span key={index} aria-hidden="true" />)}
    </div>
  );
}
