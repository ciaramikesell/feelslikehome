'use client';

// The Design Foundation gallery (/dev/foundation, development only). Shows
// every component in every state with fixture text; nothing is saved.

import { useState } from 'react';
import {
  Button, Chip, ConfirmCard, ConflictChoice, EvidenceBadge, ListingSaysNote, Notice, ProgressSteps, Sheet,
  TextField, TierChip, ToggleChip, UnknownBadge,
} from './Foundation';

const SWATCHES = [
  ['cream', '--flh-color-cream'], ['forest', '--flh-color-forest'], ['powder', '--flh-color-powder'], ['honey', '--flh-color-honey'],
  ['tomato', '--flh-color-tomato'], ['ink-soft', '--flh-color-ink-soft'], ['surface', '--flh-color-surface'], ['line', '--flh-color-line'],
  ['positive', '--flh-color-positive'], ['negative', '--flh-color-negative'], ['unknown', '--flh-color-unknown'], ['warning', '--flh-color-warning'],
];

function Section({ title, children }) {
  return (
    <section className="fdn-gallery-section" aria-labelledby={`g-${title}`}>
      <h2 id={`g-${title}`}>{title}</h2>
      <div className="fdn-gallery-row">{children}</div>
    </section>
  );
}

export default function FoundationGallery() {
  const [pressed, setPressed] = useState({ garage: true, yard: false });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [log, setLog] = useState('Nothing chosen yet.');
  return (
    <main className="flh-foundation fdn-gallery">
      <style>{`
        .fdn-gallery { min-height: 100vh; padding: 24px clamp(16px, 4vw, 40px) 48px; }
        .fdn-gallery > h1 { font-size: var(--flh-text-display); margin-bottom: 8px; }
        .fdn-gallery-lead { margin: 0 0 24px; color: var(--flh-color-ink-soft); max-width: 60ch; }
        .fdn-gallery-section { margin: 0 0 32px; }
        .fdn-gallery-section h2 { font-size: var(--flh-text-title); margin-bottom: 12px; }
        .fdn-gallery-row { display: flex; flex-wrap: wrap; gap: 12px 16px; align-items: flex-start; }
        .fdn-gallery-row > .fdn-card, .fdn-gallery-row > .fdn-notice, .fdn-gallery-row > .fdn-listing-says, .fdn-gallery-row > .fdn-field { flex: 1 1 300px; max-width: 520px; }
        .fdn-swatch { display: grid; gap: 4px; width: 96px; font-size: 12px; }
        .fdn-swatch span:first-child { height: 40px; border-radius: 4px; border: 1px solid var(--flh-color-line); }
        .fdn-type-sample { display: grid; gap: 8px; }
      `}</style>
      <h1>Design Foundation</h1>
      <p className="fdn-gallery-lead">Bricolage Grotesque for headings, Figtree for body and interface text, the V9 palette, and the shared components for new screens. Development only.</p>

      <Section title="Palette">
        {SWATCHES.map(([name, token]) => (
          <div className="fdn-swatch" key={name}><span style={{ background: `var(${token})` }} /><span>{name}</span><code>{token}</code></div>
        ))}
      </Section>

      <Section title="Type">
        <div className="fdn-type-sample">
          <p style={{ margin: 0, font: '700 var(--flh-text-display)/1.1 var(--flh-font-display)', color: 'var(--flh-color-forest)' }}>Find the one that feels like home</p>
          <p style={{ margin: 0, font: '600 var(--flh-text-title)/1.2 var(--flh-font-display)', color: 'var(--flh-color-forest)' }}>1234 Example Lane</p>
          <p style={{ margin: 0 }}>Body text in Figtree. 4 bedrooms, 2.5 bathrooms, 2,140 sq ft, built 1998.</p>
          <p style={{ margin: 0, fontSize: 'var(--flh-text-small)', color: 'var(--flh-color-ink-soft)' }}>Small text for supporting details.</p>
        </div>
      </Section>

      <Section title="Buttons">
        <Button>Save home</Button>
        <Button variant="secondary">Add screenshots</Button>
        <Button variant="quiet">Paste text instead</Button>
        <Button busy>Reading listing</Button>
        <Button disabled>Save home</Button>
      </Section>

      <Section title="Fields">
        <TextField label="Address" hint="Street, city and ZIP" placeholder="1234 Example Ln, Ann Arbor, MI" />
        <TextField label="Price" defaultValue="42500O" error="Use numbers only, like 425000." />
      </Section>

      <Section title="Chips">
        <TierChip tier="must" /><TierChip tier="important" /><TierChip tier="nice" />
        <Chip tone="info">From the listing</Chip>
        <ToggleChip pressed={pressed.garage} onChange={(v) => setPressed((p) => ({ ...p, garage: v }))}>Garage</ToggleChip>
        <ToggleChip pressed={pressed.yard} onChange={(v) => setPressed((p) => ({ ...p, yard: v }))}>Fenced yard</ToggleChip>
        <ToggleChip disabled>Pool</ToggleChip>
      </Section>

      <Section title="Notices">
        <Notice title="We read 3 screenshots">Address, price and 14 facts found.</Notice>
        <Notice tone="warn" title="These look like two homes">Choose which one this is. Nothing is merged.</Notice>
        <Notice tone="error" title="We couldn’t read these screenshots" live>Try again, add the address, or paste the listing text.</Notice>
      </Section>

      <Section title="Progress">
        <ProgressSteps steps={['Reading', 'Matching home', 'Review', 'Done']} current={2} />
      </Section>

      <Section title="Evidence and Unknown">
        <EvidenceBadge source="From your screenshots" date="2026-12-15T15:00:00Z" />
        <EvidenceBadge source="County record" date="2026-12-01T00:00:00Z" />
        <UnknownBadge />
      </Section>

      <Section title="Listing says">
        <ListingSaysNote quote="Move-in ready home on a quiet street with great schools." />
      </Section>

      <Section title="Confirm">
        <ConfirmCard question="Does it have a finished basement?" tier="must" evidence={<EvidenceBadge source="From your screenshots" date="2026-12-15T15:00:00Z" />} onAnswer={(a) => setLog(`Finished basement: ${a}`)}>
          <p style={{ margin: '0 0 12px', fontSize: 'var(--flh-text-small)', color: 'var(--flh-color-ink-soft)' }}>“Basement: Partially finished, walk-out”</p>
        </ConfirmCard>
        <ConfirmCard question="Is there a fenced yard?" tier="nice" evidence={<UnknownBadge />} disabled />
      </Section>

      <Section title="Conflict">
        <ConflictChoice
          label="bathroom count"
          options={[{ key: 'shot', source: 'Your screenshots', value: '2.5 bathrooms' }, { key: 'record', source: 'County record', value: '3 bathrooms' }]}
          onKeep={(key) => setLog(`Kept: ${key}`)}
          onSkip={() => setLog('Decided later')}
        />
      </Section>

      <Section title="Sheet">
        <Button variant="secondary" onClick={() => setSheetOpen(true)}>Open sheet</Button>
        <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title="Add more from the listing">
          <p style={{ marginTop: 0 }}>Share more screenshots from the listing app, or paste its text.</p>
          <TextField label="Listing text" />
          <div className="fdn-actions"><Button onClick={() => setSheetOpen(false)}>Done</Button></div>
        </Sheet>
      </Section>

      <p role="status" aria-live="polite" className="fdn-gallery-log" style={{ fontSize: 'var(--flh-text-small)', color: 'var(--flh-color-ink-soft)' }}>{log}</p>
    </main>
  );
}
