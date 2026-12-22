'use client';

import { Check } from 'lucide-react';

// The shared Home Facts checklist from pasted listing text (Add Home V3): one
// row per fact (field and value, the listing's sentence on demand, the school
// attribution) and one Add N facts. Used by Add Home's review (HomeModal's
// HomeFactReview). Facts offered but not added are confirmed later in Home
// Facts' ordered queue (Package 5c, PropertyEvidenceReview), one card each.
// Nothing here writes: callers decide what Add does.

export function FactChecklistRows({ suggestions, isSelected, onToggle, note = () => null, evidenceSource = 'From the listing text you pasted' }) {
  return <ul className="flh-fact-checklist-rows">{suggestions.map((suggestion) => {
    const selected = isSelected(suggestion);
    return <li key={suggestion.id} className={selected ? 'is-selected' : ''}>
      <label className="flh-fact-check">
        <input type="checkbox" checked={selected} onChange={() => onToggle(suggestion)} />
        <span className="flh-fact-check-text"><b>{suggestion.label}</b><span className="flh-fact-check-value">{suggestion.display || String(suggestion.value)}</span></span>
      </label>
      {suggestion.school && <small className="flh-fact-note">Named in the listing text. FLH hasn’t verified it or checked school boundaries.</small>}
      {note(suggestion)}
      {suggestion.evidence && <details className="flh-fact-why"><summary>Why?</summary><blockquote><span>“{suggestion.evidence}”</span><cite>{evidenceSource}</cite></blockquote></details>}
    </li>;
  })}</ul>;
}

export function AddFactsButton({ chosen, onAdd }) {
  return <button type="button" className="hh-btn flh-fact-add" onClick={() => onAdd(chosen)} disabled={!chosen.length}>
    {chosen.length ? <><Check size={15} aria-hidden="true" /> Add {chosen.length} fact{chosen.length === 1 ? '' : 's'}</> : 'Check a fact to add it'}
  </button>;
}
