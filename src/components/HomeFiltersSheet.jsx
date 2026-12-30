'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { useSearchHub } from '@/components/FeatureFlags';
import { Check } from 'lucide-react';
import Sheet from '@/components/Sheet';
import { EMPTY_FILTERS } from '@/lib/homesCollection';
import {
  BATHS_OPTIONS, BEDS_OPTIONS, EMPTY_HOME_FILTERS, PROPERTY_TYPE_OPTIONS, SHOW_CONFIRMED, SHOW_POSSIBLE,
  homeFilterErrors, normalizeHomeFilters, propertyTypeFilterLabel,
} from '@/lib/homeFilters';

// Filter My Homes (see src/lib/homeFilters.js). Edits a draft; nothing applies
// to the board until "Show …", and nothing is ever saved anywhere but this
// browser session. Bottom sheet on phones, a centered panel on iPad, a
// right-hand panel on desktop (.hh-refine-sheet).

// `hint` is this field's own problem (homeFilterErrors); `pairInvalid` marks
// both fields of a min-above-max range, whose message sits under the pair.
function NumberField({ label, value, onChange, prefix, placeholder, inputMode = 'numeric', hint = null, pairInvalid = false, pairHintId = null }) {
  const id = useId();
  const invalid = !!hint || pairInvalid;
  const describedBy = [hint ? `${id}-hint` : null, pairInvalid ? pairHintId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="hh-refine-field">
      <label htmlFor={id}>{label}</label>
      <div className={`hh-refine-input${invalid ? ' is-invalid' : ''}`}>
        {prefix && <span aria-hidden="true">{prefix}</span>}
        <input
          id={id} type="text" inputMode={inputMode} autoComplete="off" placeholder={placeholder} value={value}
          onChange={(event) => onChange(event.target.value)} aria-invalid={invalid ? 'true' : undefined} aria-describedby={describedBy}
        />
      </div>
      {hint && <p id={`${id}-hint`} className="hh-refine-hint" role="status">{hint}</p>}
    </div>
  );
}

// Single-choice "Any / 1+ / 2+ …" row (a radio group).
function MinimumChoices({ legend, options, value, onChange }) {
  return (
    <fieldset className="hh-refine-group">
      <legend>{legend}</legend>
      <div className="hh-refine-segments" role="radiogroup" aria-label={legend}>
        {['', ...options].map((option) => {
          const on = String(value || '') === option;
          return (
            <button key={option || 'any'} type="button" role="radio" aria-checked={on} className={`hh-refine-segment${on ? ' on' : ''}`} onClick={() => onChange(option)}>
              {option ? `${option}+` : 'Any'}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

function ToggleChip({ on, onClick, children }) {
  return (
    <button type="button" className={`hh-refine-chip${on ? ' on' : ''}`} aria-pressed={on} onClick={onClick}>
      {on && <Check size={13} strokeWidth={2.6} aria-hidden="true" />}{children}
    </button>
  );
}

// `compact` (native iPhone My Homes only, null everywhere else): the sheet is
// "Filter & sort" — Sort and the quick filters, which live in the hidden web
// toolbar, move to the top of the sheet and apply together with the filters.
// Sorting only reorders the list; it never touches Match or saved preferences.
export default function HomeFiltersSheet({ open, initial, criteria, vocabulary, rental, showLot, preview, onApply: applyFilters, onClose, compact = null, showCriteria = true }) {
  const hub = useSearchHub();
  const [draft, setDraft] = useState(() => normalizeHomeFilters(initial));
  const [sortDraft, setSortDraft] = useState(compact?.sortBy || 'newest');
  const [quickDraft, setQuickDraft] = useState(compact?.quickFilters || EMPTY_FILTERS);
  // Each open starts from what is applied now.
  useEffect(() => { if (open) setDraft(normalizeHomeFilters(initial)); }, [open, initial]);
  const compactSort = compact?.sortBy;
  const compactQuick = compact?.quickFilters;
  useEffect(() => {
    if (!open || !compactSort) return;
    setSortDraft(compactSort);
    setQuickDraft(compactQuick || EMPTY_FILTERS);
  }, [open, compactSort, compactQuick]);
  // Compact mode applies Sort and the quick filters together with the filters.
  const onApply = (next) => (compact ? applyFilters(next, { sortBy: sortDraft, quickFilters: quickDraft }) : applyFilters(next));
  const quickOn = (key) => (key === 'match90' ? quickDraft.minMatch === 90 : !!quickDraft[key]);
  const toggleQuick = (key) => setQuickDraft((current) => (key === 'match90'
    ? { ...current, minMatch: current.minMatch === 90 ? null : 90 }
    : { ...current, [key]: !current[key] }));
  const set = (key, value) => setDraft((current) => ({ ...current, [key]: value }));
  const toggle = (key, value) => setDraft((current) => ({
    ...current, [key]: current[key].includes(value) ? current[key].filter((item) => item !== value) : [...current[key], value],
  }));

  const counts = useMemo(() => (compact ? preview(draft, quickDraft) : preview(draft)), [preview, draft, compact, quickDraft]);
  const quickActive = compact ? Object.keys(EMPTY_FILTERS).some((key) => quickDraft[key] !== EMPTY_FILTERS[key]) : false;
  const shown = draft.show === SHOW_CONFIRMED ? counts.confirmed : counts.confirmed + counts.possible;
  const noun = (n) => (n === 1 ? vocabulary.singularLower : vocabulary.pluralLower);
  // Invalid input blocks "Show …" instead of being dropped from the result.
  const errors = homeFilterErrors(draft);
  const blocked = Object.keys(errors).length > 0;
  const pairHintId = useId();
  const blockedId = useId();

  return (
    <Sheet open={open} onClose={onClose} title={compact ? 'Filter & sort' : `Filter my ${vocabulary.pluralLower}`} size="large" className={`hh-refine-sheet${compact ? ' is-compact-native' : ''}`}>
      {compact ? (
        <>
          <p className="hh-refine-lead">Explore your saved {vocabulary.pluralLower}.</p>
          <fieldset className="hh-refine-section hh-refine-sort">
            <legend>Sort by</legend>
            <div className="hh-refine-chips" role="radiogroup" aria-label="Sort by">
              {compact.sortOptions.map((option) => (
                <button key={option.key} type="button" role="radio" aria-checked={sortDraft === option.key} className={`hh-refine-chip${sortDraft === option.key ? ' on' : ''}`} onClick={() => setSortDraft(option.key)}>
                  {sortDraft === option.key && <Check size={13} strokeWidth={2.6} aria-hidden="true" />}{option.label}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="hh-refine-section">
            <legend>Quick filters</legend>
            <div className="hh-refine-chips">
              {compact.quickOptions.map((option) => (
                <ToggleChip key={option.key} on={quickOn(option.key)} onClick={() => toggleQuick(option.key)}>{option.label} ({compact.quickCounts?.[option.key] ?? 0})</ToggleChip>
              ))}
            </div>
          </fieldset>
        </>
      ) : (
        <p className="hh-refine-lead">
          Narrow down the {vocabulary.pluralLower} you’ve saved. Filters are just for exploring — they don’t change {hub.name}, your priorities, or any Match score. They apply to this list only; Want to Tour and Archived always show everything.
        </p>
      )}

      <section className="hh-refine-section" aria-labelledby="hh-refine-facts">
        <h3 id="hh-refine-facts">{vocabulary.singular} facts</h3>
        <div className="hh-refine-pair">
          <NumberField label={rental ? 'Min rent' : 'Min price'} prefix="$" placeholder="No min" value={draft.priceMin} onChange={(v) => set('priceMin', v)} hint={errors.priceMin} pairInvalid={!!errors.price} pairHintId={`${pairHintId}-price`} />
          <NumberField label={rental ? 'Max rent' : 'Max price'} prefix="$" placeholder="No max" value={draft.priceMax} onChange={(v) => set('priceMax', v)} hint={errors.priceMax} pairInvalid={!!errors.price} pairHintId={`${pairHintId}-price`} />
        </div>
        {errors.price && <p id={`${pairHintId}-price`} className="hh-refine-hint" role="status">{errors.price}</p>}
        <div className="hh-refine-pair">
          <NumberField label="Min sq ft" placeholder="No min" value={draft.sqftMin} onChange={(v) => set('sqftMin', v)} hint={errors.sqftMin} pairInvalid={!!errors.sqft} pairHintId={`${pairHintId}-sqft`} />
          <NumberField label="Max sq ft" placeholder="No max" value={draft.sqftMax} onChange={(v) => set('sqftMax', v)} hint={errors.sqftMax} pairInvalid={!!errors.sqft} pairHintId={`${pairHintId}-sqft`} />
        </div>
        {errors.sqft && <p id={`${pairHintId}-sqft`} className="hh-refine-hint" role="status">{errors.sqft}</p>}
        {showLot && (
          <div className="hh-refine-pair">
            <NumberField label="Min lot size (acres)" placeholder="e.g. 0.2" inputMode="decimal" value={draft.lotMinAcres} onChange={(v) => set('lotMinAcres', v)} hint={errors.lotMinAcres} />
          </div>
        )}
        <MinimumChoices legend="Bedrooms" options={BEDS_OPTIONS} value={draft.bedsMin} onChange={(v) => set('bedsMin', v)} />
        <MinimumChoices legend="Bathrooms" options={BATHS_OPTIONS} value={draft.bathsMin} onChange={(v) => set('bathsMin', v)} />
        <fieldset className="hh-refine-group">
          <legend>Property type</legend>
          <div className="hh-refine-chips">
            {PROPERTY_TYPE_OPTIONS.map((type) => (
              <ToggleChip key={type} on={draft.propertyTypes.includes(type)} onClick={() => toggle('propertyTypes', type)}>{propertyTypeFilterLabel(type)}</ToggleChip>
            ))}
          </div>
        </fieldset>
      </section>

      {showCriteria && <section className="hh-refine-section" aria-labelledby="hh-refine-criteria">
        <h3 id="hh-refine-criteria">What matters to you</h3>
        {criteria.length ? (
          <>
            <p className="hh-refine-note">{compact ? 'Unanswered features count as possible matches.' : `From ${hub.name}, using your own Yes / No answers for each ${vocabulary.singularLower}. If you haven’t answered yet, it shows as a possible match — never as a No.`}</p>
            <div className="hh-refine-chips">
              {criteria.map((criterion) => (
                <ToggleChip key={criterion.key} on={draft.criteria.includes(criterion.key)} onClick={() => toggle('criteria', criterion.key)}>{criterion.label}</ToggleChip>
              ))}
            </div>
          </>
        ) : (
          <p className="hh-refine-note">Add features in <a href={hub.href}>{hub.name}</a> to filter by what matters to you.</p>
        )}
      </section>}

      <fieldset className="hh-refine-section hh-refine-show">
        <legend>Show</legend>
        <div className="hh-refine-segments is-wide" role="radiogroup" aria-label="Which matches to show">
          <button type="button" role="radio" aria-checked={draft.show === SHOW_CONFIRMED} className={`hh-refine-segment${draft.show === SHOW_CONFIRMED ? ' on' : ''}`} onClick={() => set('show', SHOW_CONFIRMED)}>
            Confirmed only <span>{counts.confirmed}</span>
          </button>
          <button type="button" role="radio" aria-checked={draft.show === SHOW_POSSIBLE} className={`hh-refine-segment${draft.show === SHOW_POSSIBLE ? ' on' : ''}`} onClick={() => set('show', SHOW_POSSIBLE)}>
            Confirmed + possible <span>{counts.confirmed + counts.possible}</span>
          </button>
        </div>
        <p className="hh-refine-note">Possible matches have nothing ruled out, but something still unknown.</p>
      </fieldset>

      <div className="hh-refine-actions">
        {blocked && <p id={blockedId} className="hh-refine-hint hh-refine-blocked" role="status">Fix the highlighted {Object.keys(errors).length === 1 ? 'field' : 'fields'} to show results.</p>}
        {compact
          ? <button type="button" className="hh-btn hh-btn-ghost" onClick={() => { setDraft({ ...EMPTY_HOME_FILTERS }); setQuickDraft({ ...EMPTY_FILTERS }); }}>Clear</button>
          : <button type="button" className="hh-btn hh-btn-ghost" onClick={() => setDraft({ ...EMPTY_HOME_FILTERS })}>Clear all</button>}
        <button type="button" className="hh-btn" onClick={() => { if (!blocked) onApply(draft); }} disabled={blocked} aria-describedby={blocked ? blockedId : undefined}>
          {blocked ? 'Show results' : (counts.active || quickActive) ? `Show ${shown} ${noun(shown)}` : `Show all ${counts.total} ${noun(counts.total)}`}
        </button>
      </div>
    </Sheet>
  );
}
