'use client';

// Home Discovery VNext: the frame every screen shares (Figma Direction B). A
// named-step sidebar on desktop, a compact header on phones, one hero, one
// sticky footer. Styles are in ./vnext.css, all under `.vn`.

import { useEffect, useRef } from 'react';
import { Check, Trees } from 'lucide-react';
import { BrandMark, Wordmark } from '@/components/ui';
import CottagePlaceholder from './CottagePlaceholder';
import './vnext.css';

const PATH_LABELS = { quick: 'Quick Discovery', full: 'Full Discovery' };

// The one logo: the house mark and the sign-in wordmark, in the logo's own red.
export function Logo() {
  return <div className="vn-logo" role="img" aria-label="Feels Like Home"><BrandMark size={26} /><Wordmark as="span" size={19} /></div>;
}

function Steps({ path, progress }) {
  if (!progress) {
    return (
      <div className="vn-steps-start">
        <p className="vn-path-label">Your home journey</p>
        <p className="vn-step-only"><strong>01</strong> The Basics</p>
        <p className="vn-steps-hint">Choose a path below</p>
      </div>
    );
  }
  return (
    <nav aria-label={`${PATH_LABELS[path]} progress`}>
      <p className="vn-path-label">{PATH_LABELS[path]}</p>
      <ol className="vn-steps" style={{ '--vn-steps': progress.total }}>
        {progress.stages.map((stage, index) => (
          <li key={stage.id} data-state={stage.state} aria-current={stage.state === 'current' ? 'step' : undefined}>
            <span className="vn-step-mark" aria-hidden="true">{stage.state === 'done' ? <Check size={14} strokeWidth={3} /> : index + 1}</span>
            <span>{stage.label}{stage.state === 'done' && <span className="vn-sr-only"> (done)</span>}</span>
          </li>
        ))}
      </ol>
    </nav>
  );
}

// Home Profile sits inside the app's own header and navigation (AppShell), so it
// has no sidebar. While it is being edited the phone navigation steps aside.
export function VNextPage({ footer = null, editing = false, children }) {
  return <div className="vn flh-foundation" data-page data-editing={editing || undefined}><main className="vn-main"><div className="vn-content">{children}</div>{footer}</main></div>;
}

export function VNextFrame({ path = null, progress = null, footer = null, children }) {
  return (
    <div className="vn flh-foundation">
      <header className="vn-side"><Logo /><Steps path={path} progress={progress} /></header>
      <main className="vn-main"><div className="vn-content">{children}</div>{footer}</main>
    </div>
  );
}

export function Hero({ eyebrow, title, lead, stage, tone = 'powder', titleRef }) {
  return (
    <div className="vn-hero" data-tone={tone}>
      <div>
        <p className="vn-eyebrow">{eyebrow}</p>
        <h1 ref={titleRef} tabIndex={-1}>{title}</h1>
        <p className="vn-lead">{lead}</p>
      </div>
      <CottagePlaceholder stage={stage} />
    </div>
  );
}

export function Button({ variant = 'primary', busy = false, className = '', children, disabled, ...props }) {
  return (
    <button type="button" className={`vn-button vn-button-${variant} ${className}`} disabled={disabled || busy} aria-busy={busy || undefined} {...props}>
      {children}
    </button>
  );
}

export function Footer({ onBack, backLabel = 'Back', count = null, onNext, nextLabel, busy = false, sticky = true, children }) {
  return (
    <footer className="vn-footer" data-sticky={sticky || undefined}>
      {children}
      <div className="vn-footer-row">
        <Button variant="secondary" onClick={onBack} disabled={busy}><span aria-hidden="true">← </span>{backLabel}</Button>
        <span className="vn-footer-end">
          {count !== null && <span className="vn-count" role="status"><strong>{count}</strong> selected</span>}
          <Button onClick={onNext} busy={busy}>{nextLabel}<span aria-hidden="true"> →</span></Button>
        </span>
      </div>
    </footer>
  );
}

// A photo card that is a checkbox: the whole card is the target. A choice with no
// photo shows a drawing instead.
export function PhotoCard({ image, label, description, selected, suggestedBy = [], onChange }) {
  return (
    <label className="vn-card" data-selected={selected || undefined}>
      <input type="checkbox" checked={selected} onChange={(event) => onChange(event.target.checked)} />
      <span className="vn-card-photo">
        {/* Card copies are already sized and compressed; next/image would add a request per card. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {image ? <img src={image.src} srcSet={image.srcSet} sizes="(min-width: 1100px) 230px, (min-width: 700px) 30vw, 46vw" alt="" loading="lazy" decoding="async" width="400" height="300" /> : <Trees className="vn-icon" size={44} strokeWidth={1.5} aria-hidden="true" />}
        <span className="vn-card-check" aria-hidden="true">{selected && <Check size={15} strokeWidth={3} />}</span>
      </span>
      <span className="vn-card-text">
        {label}
        {suggestedBy.length > 0 && <span className="vn-suggested">You might also like<span className="vn-sr-only">{`, because of ${suggestedBy.join(' and ')}`}</span></span>}
        {description && <span className="vn-sr-only">{`. ${description}`}</span>}
      </span>
    </label>
  );
}

// Native dialog: focus stays inside, Escape closes, and focus returns. A bottom
// sheet on phones.
export function Dialog({ title, lead, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    const opener = document.activeElement;
    if (!node.open) node.showModal();
    return () => { if (node.open) node.close(); if (opener?.isConnected) opener.focus({ preventScroll: true }); };
  }, []);
  return (
    <dialog ref={ref} className="vn-dialog" aria-labelledby="vn-dialog-title" onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === ref.current) onClose(); }}>
      <div className="vn-dialog-body">
        <h2 id="vn-dialog-title">{title}</h2>
        {lead && <p>{lead}</p>}
        {children}
      </div>
    </dialog>
  );
}
