'use client';

// The Neighborhood Desk — reusable, scoped Home Discovery V9 components.
// Styling lives in ./neighborhood-desk.css, where every rule is scoped to
// `.nd` classes, so these components never restyle an existing screen. They
// hold no product rules: screens pass values in and receive choices back.

import { useId } from 'react';
import { BrandLogo } from '@/components/ui';
import './neighborhood-desk.css';

const cx = (...names) => names.filter(Boolean).join(' ');

// The scoped root: tokens, background and the two typefaces. The typefaces
// are self-hosted (src/app/fonts.js, Design Foundation); nothing is requested
// from Google Fonts.
export function NdRoot({ children, className }) {
  return <div className={cx('nd', className)}>{children}</div>;
}

// The official FLH logo (mark and wordmark), shared with the rest of the app.
export function Wordmark({ as: Tag = 'div' }) {
  return <Tag className="nd-wordmark"><BrandLogo markSize={30} wordSize={21} /></Tag>;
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

// "Search essentials … Step 1 of 3" and one segment per step. `progress` is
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
// the footer. `titleRef` lets the flow move focus to the title on arrival;
// `level` 2 when the screen opens beneath the introduction's own title.
export function QuestionShell({ progress, title, lead, titleRef, children, footer, level = 1 }) {
  const Heading = `h${level}`;
  return (
    <>
      <DiscoveryProgress progress={progress} />
      <div className="nd-question-header">
        <Heading className="nd-title" ref={titleRef} tabIndex={-1}>{title}</Heading>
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

// A number with its unit inside the field ("beds", "sq ft", "$").
export function NumericField({ id, label, unit, unitLabel, placeholder, value, onChange, onBlur, error, inputMode = 'numeric', unitControl = null, hint = null, children }) {
  const errorId = error ? `${id}-error` : undefined;
  const hintId = hint && !error ? `${id}-hint` : undefined;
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
          aria-describedby={errorId || hintId}
        />
        {unitControl}
        {unit && !unitControl && <span className="nd-input-unit" aria-hidden="true">{unit}</span>}
        {unitLabel && !unitControl && <span className="nd-sr-only">{`in ${unitLabel}`}</span>}
      </div>
      {error && <p id={errorId} className="nd-field-error">{error}</p>}
      {hintId && <p id={hintId} className="nd-field-hint">{hint}</p>}
      {children}
    </div>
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
