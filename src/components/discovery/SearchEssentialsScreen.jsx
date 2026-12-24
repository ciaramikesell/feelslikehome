'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import { ChoiceGroup, Disclosure, NumericField, SegmentedControl } from '@/components/neighborhood-desk/NeighborhoodDesk';
import Places from '@/components/discovery/Places';
import {
  BASEMENT_CHOICES, ESSENTIAL_FIELDS, ESSENTIAL_STEPS, GARAGE_CAPACITY_CHOICES, GARAGE_TYPE_CHOICES, LEVEL_LABELS, LOT_UNITS, PARTICIPATION_CHOICES,
  REALTOR_CHOICES, WELCOME_SEARCH_CHOICES, YARD_CHOICES, essentialField, formatEssentialValue, garageCapacityChoice, isLotUnit, lotSizeEquivalent, lotUnitFor, parseEssentialInput, stepEssential,
} from '@/lib/homeDiscoveryFlow';
import {
  basicsFeaturesView, discoveryLocationView, removeCollectionItem, searchEssentialsView, setDiscoveryAnswers, setEssentialTier, setGarageChoice, setGarageType,
  setImportantDestinations, setSearchEssential, toggleBasement, toggleYard,
} from '@/lib/homeDiscoveryDraft';

const LEVELS = ['must', 'important', 'nice'];
const DECIMAL_KINDS = ['baths', 'garage', 'lot'];

// One essential: the typed text stays as typed while it is being edited; a
// valid number is saved to the draft as it is typed, a refused one is never
// saved and is explained when the field is left. Changing a lot size's unit
// changes only how it is shown, never the stored size.
function EssentialField({ spec, viewEntry, draftEntry, apply, withLevel, lotUnit: chosenUnit, note = null }) {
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
      hint={isLot && !parsed.error ? lotSizeEquivalent(parsed.value, lotUnit) : parsed.value ? note : null}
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
          note={spec.kind === 'garage' && draft.removed['exterior:No Garage'] ? 'This replaces “No garage”.' : null}
          lotUnit={isLotUnit(draft.answers.lotSizeUnit) ? draft.answers.lotSizeUnit : null}
        />
      ))}
    </div>
  );
}

const PANEL_FIELDS = ['budget', 'bedsMin', 'bathsMin', 'sqftTarget', 'lotSizeTarget'];
const keyOrAny = (key) => (key === 'any' ? null : key);

// Garage, basement and yard, across the panel. Any and Either are "no
// preference": nothing is stored and nothing is scored. None is a preference
// for a home without one, so it stands alone. Choosing something adds
// the same ordinary priority the gallery used to, unclassified until Step 3.
function BasicsFeatures({ draft, confirmed, apply }) {
  const view = useMemo(() => basicsFeaturesView(draft), [draft]);
  const capacity = useMemo(() => searchEssentialsView(draft, confirmed).find((entry) => entry.field === 'garageSpacesMin').value, [draft, confirmed]);
  const { key: capacityKey, exact } = garageCapacityChoice(capacity);
  // The type can matter on its own, with no capacity in mind.
  const [typeAsked, setTypeAsked] = useState(false);
  const typeRef = useRef(null);
  // None and a garage together only when saved that way in two places.
  const none = view.garageNone && !capacity && !view.garageType && !view.garageAny;
  const showType = !none && Boolean(capacity || view.garageType || view.garageAny || typeAsked);
  const askType = () => {
    setTypeAsked(true);
    requestAnimationFrame(() => typeRef.current?.querySelector('input:checked')?.focus());
  };
  const setCapacity = (key) => {
    if (key === 'none') setTypeAsked(false);
    apply((current) => setGarageChoice(current, keyOrAny(key)));
  };
  return (
    <div className="nd-basics-features">
      <SegmentedControl legend="Garage" detail="minimum cars" name="garage-capacity" options={GARAGE_CAPACITY_CHOICES} value={none ? 'none' : capacityKey} onChange={setCapacity} wrap={4}>
        {view.garageNone && !none && (
          <p className="nd-field-hint">
            You also asked for no garage.{' '}
            <button type="button" className="nd-edit" onClick={() => apply((current) => removeCollectionItem(current, 'exterior:No Garage'))}>Remove<span className="nd-sr-only"> no garage</span></button>
          </p>
        )}
        {exact && <p className="nd-field-hint">{`You asked for at least ${exact} cars. That’s kept unless you choose something else.`}</p>}
        {showType ? (
          <div ref={typeRef} className="nd-garage-type">
            <SegmentedControl legend="Garage type" name="garage-type" options={GARAGE_TYPE_CHOICES} value={view.garageType || 'any'} onChange={(key) => apply((current) => setGarageType(current, keyOrAny(key)))} />
            {view.garageAny && (
              <p className="nd-field-hint">
                You also asked for a garage of either type.{' '}
                <button type="button" className="nd-edit" onClick={() => apply((current) => removeCollectionItem(current, 'exterior:Garage'))}>Remove<span className="nd-sr-only"> garage</span></button>
              </p>
            )}
          </div>
        ) : !none && <button type="button" className="nd-edit nd-garage-ask" onClick={askType}>Prefer attached or detached?</button>}
      </SegmentedControl>
      <SegmentedControl legend="Basement" detail="choose any you’d want" name="basement" options={BASEMENT_CHOICES} value={view.basement} onChange={(key) => apply((current) => toggleBasement(current, keyOrAny(key)))} multiple wrap={2} />
      <SegmentedControl legend="Yard" name="yard" options={YARD_CHOICES} value={view.yard} onChange={(key) => apply((current) => toggleYard(current, keyOrAny(key)))} multiple wrap={2} />
    </div>
  );
}

function teamSummary(answers, isCoBuyer) {
  const known = [
    isCoBuyer || answers.participation === 'with_co_buyer' ? 'Searching together' : answers.participation === 'on_my_own' ? 'Searching solo' : null,
    answers.realtorInvolvement === 'working_with_one' ? 'with a Realtor' : answers.realtorInvolvement === 'not_yet' ? 'no Realtor yet' : null,
  ].filter(Boolean).join(', ');
  return known ? `${known.charAt(0).toUpperCase()}${known.slice(1)}` : 'Optional';
}

// Step 1, The Basics: what the buyer is looking for; one panel with the
// numbers, garage, basement and yard; then two folded sections (private
// places, who is searching) that say what they hold. No home type, layout or
// condition is asked, or assumed; ones saved earlier are left as they are. Everything is optional; a blank creates
// no requirement. The two questions about people are answers only: neither
// one invites anybody or changes a relationship that already exists.
export default function SearchEssentialsScreen({
  draft, confirmed, privateContext, apply, isCoBuyer = false, invitedBy = null, placesRef, choice, onChoose, renting = false,
}) {
  const answer = (key) => (value) => apply((current) => setDiscoveryAnswers(current, { [key]: value }));
  const { destinations } = useMemo(() => discoveryLocationView(draft, confirmed, privateContext), [draft, confirmed, privateContext]);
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
            <SearchEssentialsFields draft={draft} confirmed={confirmed} apply={apply} fields={PANEL_FIELDS} />
            <BasicsFeatures draft={draft} confirmed={confirmed} apply={apply} />
          </div>
          <div className="nd-disclosures">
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
