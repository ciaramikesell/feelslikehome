'use client';

// Step 3's two passes over one list, everything the buyer chose so far:
//   dealbreakers  "Which of these are dealbreakers?"      → Must Have
//   bonuses       "Which of these would be nice bonuses?" → Nice to Have
// Neither has to be answered: what is left unmarked is Important, and a level
// the buyer confirmed before shows as already marked and stays as it is until
// they change it. The second pass shows only what isn't a dealbreaker.

import { useMemo } from 'react';
import { discoveryPrioritiesView, setDiscoveryPriority, unmarkDiscoveryPriority } from '@/lib/homeDiscoveryDraft';
import { priorityText } from '@/lib/homeDiscoveryFlow';
import { homeDiscoveryPreset, isGalleryPreset } from '@/lib/homeDiscoveryCatalog';
import { presetPicture } from '@/components/discovery/FeatureGallery';

const GROUPS = [
  { kind: 'essential', title: 'The basics' },
  { kind: 'feature', title: 'Your features' },
  { kind: 'custom', title: 'Added by you' },
];
export const PASS_MARK = { dealbreakers: 'must', bonuses: 'nice' };

function PriorityOption({ entry, text, checked, onChange }) {
  const picture = presetPicture(homeDiscoveryPreset((entry.presetIds || []).find(isGalleryPreset)));
  return (
    <label className="nd-pick" data-checked={checked ? 'true' : undefined}>
      <input type="checkbox" className="nd-pick-input" name="priority" value={entry.id} checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {/* eslint-disable-next-line @next/next/no-img-element -- a small card derivative */}
      {picture && <img className="nd-pick-picture" src={picture.src} alt="" loading="lazy" decoding="async" width="48" height="48" />}
      <span className="nd-pick-label">{text}</span>
      <span className="nd-pick-mark" aria-hidden="true">
        {checked && <svg viewBox="0 0 12 12" width="11" height="11"><path d="M2.5 6.2 5 8.6 9.6 3.6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>}
      </span>
    </label>
  );
}

export default function PriorityPass({ part, draft, confirmed, apply, onEdit }) {
  const mark = PASS_MARK[part];
  const all = useMemo(() => discoveryPrioritiesView(draft, confirmed), [draft, confirmed]);
  const entries = part === 'bonuses' ? all.filter((entry) => entry.level !== 'must') : all;
  const lotUnit = draft.answers.lotSizeUnit || null;
  const marked = entries.filter((entry) => entry.level === mark).length;

  if (!entries.length) {
    return all.length
      ? <p className="nd-note nd-section">Everything you chose is a dealbreaker, so there’s nothing left to sort. Go back if you’d like more room to compromise.</p>
      : (
        <p className="nd-note nd-section">
          You haven’t chosen anything yet, so there’s nothing to sort.{' '}
          <button type="button" className="nd-edit" onClick={() => onEdit('features')}>Choose some features</button>
        </p>
      );
  }
  return (
    <>
      {GROUPS.map((group) => {
        const list = entries.filter((entry) => entry.kind === group.kind);
        if (!list.length) return null;
        return (
          <fieldset key={group.kind} className="nd-group nd-pick-group">
            <legend className="nd-subheading">{group.title}</legend>
            <div className="nd-picks">
              {list.map((entry) => (
                <PriorityOption
                  key={entry.id}
                  entry={entry}
                  text={priorityText(entry, { lotUnit })}
                  checked={entry.level === mark}
                  onChange={(on) => apply((current) => (on ? setDiscoveryPriority(current, entry.id, mark) : unmarkDiscoveryPriority(current, entry, mark)))}
                />
              ))}
            </div>
          </fieldset>
        );
      })}
      <p className="nd-pick-count" aria-live="polite">
        {part === 'dealbreakers'
          ? `${marked === 1 ? '1 dealbreaker' : `${marked} dealbreakers`}`
          : `${marked === 1 ? '1 nice bonus' : `${marked} nice bonuses`} · ${entries.length - marked} Important`}
      </p>
    </>
  );
}
