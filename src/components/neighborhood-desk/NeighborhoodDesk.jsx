'use client';

// The Neighborhood Desk — reusable, scoped Home Discovery V9 components.
// Styling lives in ./neighborhood-desk.css, where every rule is scoped to
// `.nd` classes, so these components never restyle an existing screen. They
// hold no product rules: screens pass values in and receive choices back.

import { useId, useState } from 'react';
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

// The onboarding shell. Desktop: a persistent rail with the FLH logo and the
// named steps, and the content beside it. Phones and tablets: the masthead and
// the compact progress line instead, so the content keeps the full width.
// `progress` is discoveryProgress() (src/lib/homeDiscoveryFlow.js); a step the
// buyer has been to is a button (onStep(screenKey)), one ahead is plain text.
// `width`: 'narrow' for forms and questions, 'wide' for the photo gallery.
export function StepShell({ progress, onStep = null, width = 'narrow', note = null, children }) {
  return (
    <div className="nd-shell">
      <Masthead context={null} />
      <aside className="nd-rail">
        <Wordmark />
        <nav aria-label="Home Discovery steps">
          <ol className="nd-steps">
            {progress.segments.map((segment) => {
              const face = (
                <>
                  <span className="nd-step-marker" aria-hidden="true">{segment.state === 'done' ? '✓' : segment.number}</span>
                  <span className="nd-step-name"><span className="nd-sr-only">{`Step ${segment.number}: `}</span>{segment.label}{segment.state === 'done' && <span className="nd-sr-only"> (completed)</span>}</span>
                </>
              );
              return (
                <li key={segment.number} className="nd-step" data-state={segment.state}>
                  {segment.state === 'done' && onStep
                    ? <button type="button" className="nd-step-face" onClick={() => onStep(segment.screen)}>{face}</button>
                    : <span className="nd-step-face" aria-current={segment.state === 'current' ? 'step' : undefined}>{face}</span>}
                </li>
              );
            })}
          </ol>
        </nav>
        {note && <p className="nd-rail-note">{note}</p>}
      </aside>
      <main className="nd-main nd-shell-main" data-width={width}>{children}</main>
    </div>
  );
}

// "What Matters … Step 2 of 3" and one segment per step, where there is no
// rail (below the desktop width).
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
            <span className="nd-sr-only">{`Step ${segment.number}: ${segment.label}${segment.state === 'done' ? ' (completed)' : ''}`}</span>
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

// Equal segments across the full width of their panel, divided by hairlines.
// Native radios (one choice) or checkboxes (`multiple`: `value` is a list, and
// `anyKey` is what shows as chosen while the list is empty). On a narrow phone
// the segments fall into rows (`wrap`: how many to a row), never a sideways scroll. `name` on an
// option is what a screen reader says when the label alone is too short.
export function SegmentedControl({ legend, detail = null, name, options, value, onChange, multiple = false, anyKey = 'any', wrap = false, children = null }) {
  const chosen = (key) => (multiple ? (value.length ? value.includes(key) : key === anyKey) : value === key);
  return (
    <fieldset className="nd-fieldset nd-segmented">
      <legend className="nd-field-label">{legend}{detail && <span className="nd-segmented-detail"> {detail}</span>}</legend>
      <div className="nd-segments" data-wrap={wrap || undefined} style={{ '--nd-segments': options.length }}>
        {options.map((option) => (
          <label key={option.key} className="nd-segment">
            <input type={multiple ? 'checkbox' : 'radio'} name={name} value={option.key} checked={chosen(option.key)} aria-label={option.name || undefined} onChange={() => onChange(option.key)} />
            <span className="nd-segment-face">{option.label}</span>
          </label>
        ))}
      </div>
      {children}
    </fieldset>
  );
}

// A number with its unit inside the field ("sq ft"), a currency sign before
// it, or minus and plus buttons around it (`stepper`); it can always be typed.
export function NumericField({ id, label, unit, unitLabel, placeholder, value, onChange, onBlur, error, inputMode = 'numeric', unitControl = null, prefix = null, hint = null, stepper = null, children }) {
  const errorId = error ? `${id}-error` : undefined;
  const hintId = hint && !error ? `${id}-hint` : undefined;
  return (
    <div className="nd-field">
      <label className="nd-field-label" htmlFor={id}>{label}</label>
      <div className="nd-input-wrap" data-invalid={error ? 'true' : undefined} data-stepper={stepper ? 'true' : undefined}>
        {stepper && <button type="button" className="nd-stepper-button" onClick={stepper.onDown} disabled={!stepper.canDown} aria-label={stepper.downLabel}><span aria-hidden="true">−</span></button>}
        {prefix && <span className="nd-input-prefix" aria-hidden="true">{prefix}</span>}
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
        {stepper && <button type="button" className="nd-stepper-button" onClick={stepper.onUp} disabled={!stepper.canUp} aria-label={stepper.upLabel}><span aria-hidden="true">+</span></button>}
        {unitControl}
        {unit && !unitControl && !stepper && !prefix && <span className="nd-input-unit" aria-hidden="true">{unit}</span>}
        {unitLabel && !unitControl && <span className="nd-sr-only">{`in ${unitLabel}`}</span>}
      </div>
      {error && <p id={errorId} className="nd-field-error">{error}</p>}
      {hintId && <p id={hintId} className="nd-field-hint">{hint}</p>}
      {children}
    </div>
  );
}

// A section that opens where it is. Folded, it says what it holds; its content
// stays mounted, so nothing typed in it is lost. `open` / `onToggle` let the
// screen open it when something inside needs attention.
export function Disclosure({ title, summary, open: openProp, onToggle, defaultOpen = false, children }) {
  const [own, setOwn] = useState(defaultOpen);
  const open = openProp ?? own;
  const id = useId();
  return (
    <section className="nd-disclosure" data-open={open ? 'true' : undefined}>
      <h2 className="nd-disclosure-heading">
        <button type="button" className="nd-disclosure-toggle" aria-expanded={open} aria-controls={id} onClick={() => (onToggle ? onToggle(!open) : setOwn(!open))}>
          <span className="nd-disclosure-title">{title}</span>
          <span className="nd-disclosure-summary">{summary}</span>
          <span className="nd-chevron" aria-hidden="true" />
        </button>
      </h2>
      <div id={id} className="nd-disclosure-body" hidden={!open}>{children}</div>
    </section>
  );
}

// Back on the left; Skip and the primary action on the right; then any note
// and the save status. `sticky` keeps it in reach under a long list; `count`
// is a quiet live count beside it ("12 selected").
export function NavFooter({ onBack, onSkip, onContinue, continueLabel = 'Continue', busy = false, note, status, count = null, sticky = false }) {
  return (
    <footer className="nd-footer" data-sticky={sticky ? 'true' : undefined}>
      <div className="nd-footer-row">
        {onBack ? <TextButton onClick={onBack}><span aria-hidden="true">←</span> Back</TextButton> : <span />}
        {count && <p className="nd-footer-count" aria-live="polite">{count}</p>}
        <div className="nd-footer-actions">
          {onSkip && <TextButton onClick={onSkip} disabled={busy}>Skip</TextButton>}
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
