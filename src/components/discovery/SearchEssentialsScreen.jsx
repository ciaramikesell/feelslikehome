'use client';

import { useCallback, useMemo, useState } from 'react';
import { ChoiceGroup, Disclosure, NumericField } from '@/components/neighborhood-desk/NeighborhoodDesk';
import Places from '@/components/discovery/Places';
import {
  ESSENTIAL_FIELDS, ESSENTIAL_STEPS, LEVEL_LABELS, LOT_UNITS, PARTICIPATION_CHOICES, REALTOR_CHOICES, WELCOME_SEARCH_CHOICES, essentialField,
  essentialsSummary, formatEssentialValue, isLotUnit, lotSizeEquivalent, lotUnitFor, parseEssentialInput, stepEssential,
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
  // Minus and plus around beds, baths and garage spaces.
  const rule = ESSENTIAL_STEPS[spec.field];
  const amount = parsed.error ? stored : parsed.value;
  const step = (direction) => {
    const next = stepEssential(spec.field, amount, direction);
    setText(formatEssentialValue(spec.field, next));
    change(next);
  };
  const atMin = amount === '' || Number(amount) <= rule?.min;
  const stepper = rule && {
    onDown: () => step(-1), onUp: () => step(1), canDown: amount !== '', canUp: amount === '' || Number(amount) < rule.max,
    downLabel: atMin ? `Clear ${spec.unitLabel}` : `Fewer ${spec.unitLabel}`, upLabel: `More ${spec.unitLabel}`,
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
      prefix={spec.kind === 'money' ? '$' : null}
      stepper={stepper || null}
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

// Numbers as fields, shared by Step 1 and the Home Profile's essentials editor
// (which shows all six). Step 1 never asks how much a number matters (Step 3
// does); the Home Profile, where everything is already classified, shows the
// level beside it.
export function SearchEssentialsFields({ draft, confirmed, apply, withLevels = false, fields = null }) {
  const view = useMemo(() => Object.fromEntries(searchEssentialsView(draft, confirmed).map((entry) => [entry.field, entry])), [draft, confirmed]);
  const specs = fields ? fields.map(essentialField) : ESSENTIAL_FIELDS;
  return (
    <div className="nd-fields" data-count={specs.length}>
      {specs.map((spec) => (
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

const SIZE_FIELDS = ['sqftTarget', 'lotSizeTarget', 'garageSpacesMin'];

function teamSummary(answers, isCoBuyer) {
  const known = [
    isCoBuyer || answers.participation === 'with_co_buyer' ? 'Searching together' : answers.participation === 'on_my_own' ? 'Searching solo' : null,
    answers.realtorInvolvement === 'working_with_one' ? 'with a Realtor' : answers.realtorInvolvement === 'not_yet' ? 'no Realtor yet' : null,
  ].filter(Boolean).join(', ');
  return known ? `${known.charAt(0).toUpperCase()}${known.slice(1)}` : 'Optional';
}

// Step 1, The Basics: what the buyer is looking for, budget, beds and baths;
// then three folded sections (size, land and garage; private places; who is
// searching) that say what they hold. Everything is optional; a blank creates
// no requirement. The two questions about people are answers only: neither
// one invites anybody or changes a relationship that already exists.
export default function SearchEssentialsScreen({
  draft, confirmed, privateContext, apply, isCoBuyer = false, invitedBy = null, placesRef, choice, onChoose, renting = false,
}) {
  const answer = (key) => (value) => apply((current) => setDiscoveryAnswers(current, { [key]: value }));
  const { destinations } = useMemo(() => discoveryLocationView(draft, confirmed, privateContext), [draft, confirmed, privateContext]);
  const essentials = useMemo(() => searchEssentialsView(draft, confirmed), [draft, confirmed]);
  const [placesOpen, setPlacesOpen] = useState(false);
  const openPlaces = useCallback(() => setPlacesOpen(true), []);

  return (
    <div className="nd-basics">
      {isCoBuyer ? (
        <p className="nd-note">{invitedBy ? <>You joined <strong>{invitedBy}</strong>’s search.</> : 'You joined a shared search.'} Your answers and Match stay your own.</p>
      ) : (
        <ChoiceGroup
          className="nd-looking-for"
          legend="I’m looking to"
          name="search-type"
          options={WELCOME_SEARCH_CHOICES}
          value={choice}
          onChange={onChoose}
          columns={3}
        />
      )}
      {renting ? (
        <p className="nd-note" role="status">Rentals have their own short setup, starting with your monthly rent. Continue to go there. What you’ve entered here is kept.</p>
      ) : (
        <>
          <div className="nd-basics-main">
            <SearchEssentialsFields draft={draft} confirmed={confirmed} apply={apply} fields={['budget', 'bedsMin', 'bathsMin']} />
          </div>
          <div className="nd-disclosures">
            <Disclosure title="Size, land and garage" summary={essentialsSummary(essentials, SIZE_FIELDS, { lotUnit: draft.answers.lotSizeUnit || null }) || 'Optional'}>
              <SearchEssentialsFields draft={draft} confirmed={confirmed} apply={apply} fields={SIZE_FIELDS} />
            </Disclosure>
            <Disclosure title="Places that matter to you" summary={destinations.map((entry) => entry.label).join(' · ') || 'Optional and private'} open={placesOpen} onToggle={setPlacesOpen}>
              <Places ref={placesRef} heading={false} onAttention={openPlaces} destinations={destinations} onChange={(next) => apply((current) => setImportantDestinations(current, next))} />
            </Disclosure>
            <Disclosure title="Your search team" summary={teamSummary(draft.answers, isCoBuyer)}>
              <div className="nd-pair">
                {!isCoBuyer && (
                  <ChoiceGroup
                    className="nd-yes-no"
                    legend="Are you searching with someone?"
                    name="participation"
                    options={PARTICIPATION_CHOICES}
                    value={draft.answers.participation || null}
                    onChange={answer('participation')}
                  />
                )}
                <ChoiceGroup
                  className="nd-yes-no"
                  legend="Are you working with a Realtor?"
                  name="realtor"
                  options={REALTOR_CHOICES}
                  value={draft.answers.realtorInvolvement || null}
                  onChange={answer('realtorInvolvement')}
                />
              </div>
              <p className="nd-helper">You can invite people from your Home Profile.</p>
            </Disclosure>
          </div>
        </>
      )}
    </div>
  );
}
