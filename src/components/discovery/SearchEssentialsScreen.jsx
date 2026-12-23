'use client';

import { useMemo, useState } from 'react';
import { ChoiceGroup, NumericField } from '@/components/neighborhood-desk/NeighborhoodDesk';
import Places from '@/components/discovery/Places';
import {
  ESSENTIAL_FIELDS, LEVEL_LABELS, LOT_UNITS, PARTICIPATION_CHOICES, REALTOR_CHOICES, formatEssentialValue, isLotUnit, lotSizeEquivalent, lotUnitFor,
  parseEssentialInput,
} from '@/lib/homeDiscoveryFlow';
import {
  discoveryLocationView, searchEssentialsView, setDiscoveryAnswers, setEssentialTier, setImportantDestinations, setSearchEssential,
} from '@/lib/homeDiscoveryDraft';

const LEVELS = ['must', 'important', 'nice'];
const DECIMAL_KINDS = ['baths', 'garage', 'lot'];

// One essential: the typed text stays as typed while it is being edited; a
// valid number is saved to the draft as it is typed, a refused one is never
// saved and is explained when the field is left. Changing a lot size's unit
// changes only how it is shown, never the stored size.
function EssentialField({ spec, viewEntry, draftEntry, apply, withLevel, lotUnit: chosenUnit }) {
  const isLot = spec.kind === 'lot';
  const [lotUnit, setLotUnit] = useState(() => lotUnitFor(viewEntry?.value, chosenUnit));
  const [text, setText] = useState(() => formatEssentialValue(spec.field, viewEntry?.value, { lotUnit }));
  const [error, setError] = useState(null);
  const parsed = parseEssentialInput(spec.field, text, { lotUnit });
  const stored = viewEntry?.value ?? '';

  const change = (next, unit = lotUnit) => {
    setText(next);
    const result = parseEssentialInput(spec.field, next, { lotUnit: unit });
    if (result.error) return;
    setError(null);
    // Only a change from what the screen started with is recorded: an
    // untouched field writes nothing.
    if (result.value !== stored || draftEntry?.value !== undefined) {
      apply((draft) => setSearchEssential(draft, spec.field, { value: result.value }));
    }
  };
  const blur = () => {
    if (parsed.error) { setError(parsed.error); return; }
    setText(formatEssentialValue(spec.field, parsed.value === '' ? '' : stored, { lotUnit }));
  };
  const changeUnit = (unit) => {
    setLotUnit(unit);
    apply((draft) => setDiscoveryAnswers(draft, { lotSizeUnit: unit }));
    // A valid size keeps its value and is shown in the new unit; text that
    // isn't a size in the old unit is read again in the new one.
    if (!parsed.error) setText(formatEssentialValue(spec.field, parsed.value === '' ? '' : stored, { lotUnit: unit }));
    else change(text, unit);
    setError(null);
  };

  return (
    <NumericField
      id={`essential-${spec.field}`}
      label={spec.label}
      unit={spec.unit}
      unitLabel={spec.unitLabel}
      placeholder={spec.placeholder}
      inputMode={DECIMAL_KINDS.includes(spec.kind) ? 'decimal' : 'numeric'}
      value={text}
      onChange={(next) => change(next)}
      onBlur={blur}
      error={error}
      hint={isLot && !parsed.error ? lotSizeEquivalent(parsed.value, lotUnit) : null}
      unitControl={isLot && (
        <select className="nd-unit-select" aria-label="Lot size unit" value={lotUnit} onChange={(event) => changeUnit(event.target.value)}>
          {LOT_UNITS.map((unit) => <option key={unit.key} value={unit.key}>{unit.label}</option>)}
        </select>
      )}
    >
      {withLevel && !parsed.error && parsed.value !== '' && (
        <select
          className="nd-level-select"
          aria-label={`How much ${spec.label.toLowerCase()} matters`}
          value={LEVELS.includes(viewEntry?.tier) ? viewEntry.tier : ''}
          onChange={(event) => apply((draft) => setEssentialTier(draft, spec.field, event.target.value))}
        >
          {!LEVELS.includes(viewEntry?.tier) && <option value="" disabled>Not in your Match</option>}
          {LEVELS.map((level) => <option key={level} value={level}>{LEVEL_LABELS[level]}</option>)}
        </select>
      )}
    </NumericField>
  );
}

// The six numbers, shared by Step 1 and the Home Profile's essentials editor.
// Step 1 never asks how much a number matters (Step 3 does); the Home Profile,
// where everything is already classified, shows the level beside it.
export function SearchEssentialsFields({ draft, confirmed, apply, withLevels = false }) {
  const view = useMemo(() => Object.fromEntries(searchEssentialsView(draft, confirmed).map((entry) => [entry.field, entry])), [draft, confirmed]);
  return (
    <div className="nd-fields">
      {ESSENTIAL_FIELDS.map((spec) => (
        <EssentialField
          key={spec.field}
          spec={spec}
          viewEntry={view[spec.field]}
          draftEntry={draft.essentials[spec.field]}
          apply={apply}
          withLevel={withLevels}
          lotUnit={isLotUnit(draft.answers.lotSizeUnit) ? draft.answers.lotSizeUnit : null}
        />
      ))}
    </div>
  );
}

// Step 1, beneath the introduction: the numbers, who is searching, and the
// places that matter. Everything is optional; a blank creates no requirement.
// The two questions about people are answers only: neither one invites
// anybody or changes a relationship that already exists.
export default function SearchEssentialsScreen({ draft, confirmed, privateContext, apply, isCoBuyer = false, invitedBy = null, placesRef }) {
  const answer = (key) => (value) => apply((current) => setDiscoveryAnswers(current, { [key]: value }));
  const { destinations } = useMemo(() => discoveryLocationView(draft, confirmed, privateContext), [draft, confirmed, privateContext]);

  return (
    <>
      <SearchEssentialsFields draft={draft} confirmed={confirmed} apply={apply} />

      <div className="nd-pair">
        {isCoBuyer ? (
          <div>
            <h2 className="nd-heading">Searching with someone?</h2>
            <p className="nd-note">{invitedBy ? <>Yes, you joined <strong>{invitedBy}</strong>’s search.</> : 'Yes, you joined a shared search.'} Your answers and Match stay your own.</p>
          </div>
        ) : (
          <ChoiceGroup
            className="nd-yes-no"
            legend={<span className="nd-heading">Searching with someone?</span>}
            legendClassName="nd-legend"
            name="participation"
            options={PARTICIPATION_CHOICES}
            value={draft.answers.participation || null}
            onChange={answer('participation')}
            hint={draft.answers.participation === 'with_co_buyer' ? 'You can invite them from your Home Profile. They’ll set their own preferences.' : null}
          />
        )}
        <ChoiceGroup
          className="nd-yes-no"
          legend={<span className="nd-heading">Working with a Realtor?</span>}
          legendClassName="nd-legend"
          name="realtor"
          options={REALTOR_CHOICES}
          value={draft.answers.realtorInvolvement || null}
          onChange={answer('realtorInvolvement')}
          hint={draft.answers.realtorInvolvement === 'working_with_one' ? 'You can invite them from your Home Profile.' : null}
        />
      </div>

      <Places ref={placesRef} destinations={destinations} onChange={(next) => apply((current) => setImportantDestinations(current, next))} />
    </>
  );
}
