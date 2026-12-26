'use client';

// The Basics: one page, everything optional. Any is not a preference; None is.
// Rental searches leave for the existing rental setup (VNext is Home to Buy).

import { useEffect, useId, useState } from 'react';
import {
  Bath, BedDouble, Building2, Car, ChevronDown, House, HousePlus, KeyRound, LandPlot, Layers, MapPinHouse, Minus, Plus, Ruler, Trees, UsersRound, WalletCards, Warehouse,
} from 'lucide-react';
import { DESTINATION_MINUTES, MAX_DESTINATIONS, parseDestinationInput } from '@/lib/homeDiscoveryFlow';
import {
  LOT_UNITS, basicsView, parseVNextEssential, setBasement, setEssential, setGarageCapacity, setGarageType, setPlaces, setSearchTeam,
} from '@/lib/homeDiscoveryVNextDraft';
import { SQFT_PER_ACRE } from '@/lib/lotSize';
import { Button, Hero } from './VNextShell';

const SEARCH_TYPES = [['home_buy', 'Home to buy', House], ['home_rent', 'Home to rent', KeyRound], ['apartment_rent', 'Apartment to rent', Building2]];
const GARAGE_CAPACITY = [['any', 'Any'], ['none', 'None'], ['1', '1'], ['1.5', '1.5'], ['2', '2'], ['2.5', '2.5'], ['3', '3+']];
const GARAGE_TYPE = [['any', 'Either'], ['attached', 'Attached', HousePlus], ['detached', 'Detached', Warehouse]];
const BASEMENT = [['any', 'Any'], ['none', 'None'], ['full', 'Full', Layers], ['finished', 'Finished', House], ['walkout', 'Walkout', Trees]];
// An older draft may also hold 'with_family', which is no longer offered: it is kept as it is.
const TEAM = [['on_my_own', 'On my own'], ['with_co_buyer', 'With a co-buyer'], ['with_realtor', 'With a Realtor']];

export const Icon = ({ as: As, size = 20 }) => <As className="vn-icon" size={size} strokeWidth={1.75} aria-hidden="true" />;

function Segments({ legend, icon, options, selected, multiple = false, onChange, disabled = false, note = null }) {
  const name = useId();
  return (
    <fieldset className="vn-segments" disabled={disabled} style={{ '--vn-cols': options.length }}>
      <legend>{icon && <Icon as={icon} />}{legend}</legend>
      <div>
        {options.map(([key, label, icon2]) => (
          <label key={key}>
            <input type={multiple ? 'checkbox' : 'radio'} name={name} value={key} checked={selected.includes(key)} onChange={(event) => onChange(key, event.target.checked)} />
            <span>{icon2 && <Icon as={icon2} />}{label}</span>
          </label>
        ))}
      </div>
      {note && <p className="vn-note">{note}</p>}
    </fieldset>
  );
}

// Any, then up by one step. − from the lowest goes back to Any.
function Stepper({ label, icon, value, first, step, max, onChange }) {
  const number = value === '' ? null : Number(value);
  const down = number === null ? null : number - step < first ? '' : String(number - step);
  const up = number === null ? String(first) : number + step > max ? null : String(number + step);
  return (
    <div className="vn-field" role="group" aria-label={label}>
      <span className="vn-label"><Icon as={icon} />{label}</span>
      <div className="vn-stepper">
        <button type="button" disabled={down === null} onClick={() => onChange(down)} aria-label={`Lower ${label.toLowerCase()}`}><Minus size={16} aria-hidden="true" /></button>
        <output aria-live="polite">{number === null ? 'Any' : `${number}+`}</output>
        <button type="button" disabled={up === null} onClick={() => onChange(up)} aria-label={`Raise ${label.toLowerCase()}`}><Plus size={16} aria-hidden="true" /></button>
      </div>
    </div>
  );
}

const plain = (value) => value.toLocaleString('en-US', { maximumFractionDigits: 6 });

// Saved on leaving the field. What was typed stays on screen if it can't be used.
function NumberField({ label, icon, field, value, unit = null, prefix = '', suffix = null, onSave, children }) {
  const id = useId();
  const shown = value === '' ? '' : prefix + plain(field === 'lotSizeTarget' && unit === 'sqft' ? Math.round(Number(value) * SQFT_PER_ACRE) : Number(value));
  const [text, setText] = useState(shown);
  const [error, setError] = useState(null);
  useEffect(() => { setText(shown); setError(null); }, [shown]);
  const commit = () => {
    if (text === shown) { setError(null); return; }
    const parsed = parseVNextEssential(field, text, { unit });
    if (parsed.error) { setError(parsed.error); return; }
    setError(null);
    if (parsed.value === value) setText(shown); else onSave(parsed.value);
  };
  return (
    <div className="vn-field">
      <label className="vn-label" htmlFor={id}><Icon as={icon} />{label}</label>
      <div className="vn-input" data-invalid={error ? 'true' : undefined}>
        <input id={id} inputMode="decimal" autoComplete="off" placeholder="Any" value={text} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => setText(event.target.value)} onBlur={commit} onKeyDown={(event) => { if (event.key === 'Enter') commit(); }} />
        {suffix && <span className="vn-unit">{suffix}</span>}
        {children}
      </div>
      {error && <p id={`${id}-error`} className="vn-error" role="alert">{error}</p>}
    </div>
  );
}

function Disclosure({ icon, title, note, defaultOpen, children }) {
  return (
    <details className="vn-disclosure" open={defaultOpen}>
      <summary><Icon as={icon} size={24} /><span><strong>{title}</strong><span>{note}</span></span><ChevronDown size={18} aria-hidden="true" /></summary>
      <div>{children}</div>
    </details>
  );
}

function PlaceForm({ place, onSave, onCancel }) {
  const id = useId();
  const [fields, setFields] = useState({ label: place?.label || '', address: place?.address || '', maxDriveMinutes: place?.maxDriveMinutes ? String(place.maxDriveMinutes) : '' });
  const [errors, setErrors] = useState({});
  const set = (key) => (event) => { const { value } = event.target; setFields((now) => ({ ...now, [key]: value })); setErrors((now) => ({ ...now, [key]: undefined })); };
  const save = () => {
    const result = parseDestinationInput(fields);
    if (result.errors) setErrors(result.errors); else onSave(place ? { ...place, ...result.destination } : result.destination);
  };
  const text = (key, label, placeholder) => (
    <div className="vn-field">
      <label className="vn-label" htmlFor={`${id}-${key}`}>{label}</label>
      <div className="vn-input" data-invalid={errors[key] ? 'true' : undefined}><input id={`${id}-${key}`} placeholder={placeholder} value={fields[key]} onChange={set(key)} aria-invalid={Boolean(errors[key])} aria-describedby={errors[key] ? `${id}-${key}-error` : undefined} /></div>
      {errors[key] && <p id={`${id}-${key}-error`} className="vn-error" role="alert">{errors[key]}</p>}
    </div>
  );
  return (
    <div className="vn-place-form">
      {text('label', 'Name', 'Work, family, school…')}
      {text('address', 'Address or place', 'Street address, town or place')}
      <div className="vn-field">
        <label className="vn-label" htmlFor={`${id}-minutes`}>Longest drive</label>
        <div className="vn-input"><select id={`${id}-minutes`} value={fields.maxDriveMinutes} onChange={set('maxDriveMinutes')}><option value="">No limit</option>{DESTINATION_MINUTES.map((minutes) => <option key={minutes} value={minutes}>{`${minutes} minutes`}</option>)}</select></div>
      </div>
      <div className="vn-row"><Button onClick={save}>{place ? 'Save place' : 'Add place'}</Button><Button variant="secondary" onClick={onCancel}>Cancel</Button></div>
    </div>
  );
}

// Private, unranked, and no address or route is looked up here.
export function PlacesFields({ places, onChange }) {
  const [editing, setEditing] = useState(null); // an index, 'new', or null
  const save = (place) => { onChange(editing === 'new' ? [...places, place] : places.map((entry, i) => (i === editing ? place : entry))); setEditing(null); };
  return (
    <>
      {places.length > 0 && (
        <ul className="vn-places">
          {places.map((place, index) => (
            <li key={`${place.label}-${place.address}`}>
              {editing === index ? <PlaceForm place={place} onSave={save} onCancel={() => setEditing(null)} /> : (
                <>
                  <span><strong>{place.label}</strong><span>{place.address}</span>{place.maxDriveMinutes && <span>{`Within ${place.maxDriveMinutes} minutes`}</span>}</span>
                  <span className="vn-row">
                    <Button variant="text" onClick={() => setEditing(index)} aria-label={`Edit ${place.label}`}>Edit</Button>
                    <Button variant="text" onClick={() => { onChange(places.filter((_, i) => i !== index)); setEditing(null); }} aria-label={`Remove ${place.label}`}>Remove</Button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing === 'new' ? <PlaceForm onSave={save} onCancel={() => setEditing(null)} />
        : places.length < MAX_DESTINATIONS && <Button variant="secondary" onClick={() => setEditing('new')}><Plus size={16} aria-hidden="true" /> Add a place</Button>}
      <p className="vn-note">Only you see these. They never affect your Match.</p>
    </>
  );
}

// The numbers and property essentials, also used to edit them from Home Profile.
export function BasicsFields({ draft, attempt }) {
  const view = basicsView(draft);
  const { essentials } = view;
  const [unit, setUnit] = useState(view.lotUnit);
  const save = (field, options) => (value) => attempt((current) => setEssential(current, field, value, options));
  const changeUnit = (event) => {
    const next = event.target.value;
    setUnit(next);
    if (essentials.lotSizeTarget.value !== '') attempt((current) => setEssential(current, 'lotSizeTarget', essentials.lotSizeTarget.value, { unit: next }));
  };
  // Any and None stand alone; Full, Finished and Walkout can go together.
  const basement = (key, on) => attempt((current, options) => setBasement(current, key, on || key === 'any', options));
  return (
    <div className="vn-basics">
      <section className="vn-panel" aria-labelledby="vn-size">
        <h2 id="vn-size">Budget &amp; home size</h2>
        <NumberField label="Maximum budget" icon={WalletCards} field="budget" prefix="$" value={essentials.budget.value} onSave={save('budget')} />
        <div className="vn-pair">
          <Stepper label="Minimum bedrooms" icon={BedDouble} first={1} step={1} max={12} value={essentials.bedsMin.value} onChange={save('bedsMin')} />
          <Stepper label="Minimum bathrooms" icon={Bath} first={1} step={0.5} max={12} value={essentials.bathsMin.value} onChange={save('bathsMin')} />
          <NumberField label="Minimum home square footage" icon={Ruler} field="sqftTarget" value={essentials.sqftTarget.value} suffix="sq ft" onSave={save('sqftTarget')} />
          <NumberField label="Minimum lot size" icon={LandPlot} field="lotSizeTarget" unit={unit} value={essentials.lotSizeTarget.value} onSave={save('lotSizeTarget', { unit })}>
            <select aria-label="Lot size unit" value={unit} onChange={changeUnit}>{LOT_UNITS.map((key) => <option key={key} value={key}>{key === 'acres' ? 'acres' : 'sq ft'}</option>)}</select>
          </NumberField>
        </div>
      </section>
      <section className="vn-panel" aria-labelledby="vn-property">
        <h2 id="vn-property">Property essentials</h2>
        <Segments legend="Garage capacity · minimum cars" icon={Car} options={GARAGE_CAPACITY} selected={[view.garageCapacity.choice]} onChange={(key) => attempt((current) => setGarageCapacity(current, key))}
          note={view.garageCapacity.exact ? `You asked for ${view.garageCapacity.exact}. Choose another to change it.` : null} />
        <Segments legend="Garage type" options={GARAGE_TYPE} selected={view.garageTypeAvailable ? [view.garageType] : []} disabled={!view.garageTypeAvailable} onChange={(key) => attempt((current) => setGarageType(current, key))} />
        <Segments legend="Basement" icon={Layers} options={BASEMENT} selected={view.basement} multiple onChange={basement} />
      </section>
    </div>
  );
}

export function TeamFields({ team, onChange }) {
  const toggle = (key, on) => {
    const other = { on_my_own: 'with_co_buyer', with_co_buyer: 'on_my_own' }[key];
    onChange(on ? [...team.filter((entry) => entry !== other), key] : team.filter((entry) => entry !== key));
  };
  return (
    <div className="vn-pills" role="group" aria-label="Who is searching with you?">
      {TEAM.map(([key, label]) => <label key={key} className="vn-pill"><input type="checkbox" checked={team.includes(key)} onChange={(event) => toggle(key, event.target.checked)} /><span>{label}</span></label>)}
    </div>
  );
}

export default function BasicsScreen({ draft, attempt, titleRef, searchType, onSearchType, missingType, onStart, onRenter, onExploreFirst, busy }) {
  const view = basicsView(draft);
  const renting = searchType === 'home_rent' || searchType === 'apartment_rent';
  const path = (key, title, time, text, variant) => (
    <section className="vn-path" data-path={key} aria-labelledby={`vn-path-${key}`}>
      <div><h3 id={`vn-path-${key}`}>{title}</h3><span>{time}</span></div>
      <p>{text}</p>
      <Button variant={variant} busy={busy} onClick={() => onStart(key)}>{`${draft.path === key ? 'Continue' : 'Start'} ${title}`}<span aria-hidden="true"> →</span></Button>
    </section>
  );
  return (
    <>
      <Hero eyebrow="Home Discovery / The Basics" title="Let’s start with the basics." lead="Fill in what you know. Leave anything open if you’re still deciding." stage={1} titleRef={titleRef} />
      {onExploreFirst && (
        <section className="vn-explore" aria-labelledby="vn-explore"><div><h2 id="vn-explore">Take a look around first</h2><p>Explore your shared homes now and build your own preferences when you’re ready.</p></div><Button variant="secondary" busy={busy} onClick={onExploreFirst}>Explore First</Button></section>
      )}
      {onSearchType && (
        <fieldset className="vn-types" aria-describedby={missingType ? 'vn-type-error' : undefined}>
          <legend>What are you looking for?</legend>
          <div>{SEARCH_TYPES.map(([key, label, icon]) => <label key={key}><input type="radio" name="vn-search-type" value={key} checked={searchType === key} onChange={() => onSearchType(key)} /><span><Icon as={icon} size={24} />{label}</span></label>)}</div>
          {missingType && <p id="vn-type-error" className="vn-error" role="alert">Choose what you’re looking for to continue.</p>}
        </fieldset>
      )}
      {renting ? (
        <section className="vn-panel vn-renting">
          <h2>Let’s set up your rental search.</h2>
          <p>Renting has its own short setup, with questions that fit.</p>
          <Button onClick={onRenter}>Continue to rental setup<span aria-hidden="true"> →</span></Button>
        </section>
      ) : (
        <>
          <BasicsFields draft={draft} attempt={attempt} />
          <div className="vn-extras">
            <Disclosure icon={MapPinHouse} title="Places Important to Me" note={view.places.length ? `Private · ${view.places.length} added` : 'Private · not ranked'}>
              <PlacesFields places={view.places} onChange={(places) => attempt((current) => setPlaces(current, places))} />
            </Disclosure>
            <Disclosure icon={UsersRound} title="Search Team" note="Optional · not ranked">
              <TeamFields team={view.team} onChange={(team) => attempt((current) => setSearchTeam(current, team))} />
            </Disclosure>
          </div>
          <section className="vn-paths" aria-labelledby="vn-paths">
            <h2 id="vn-paths">Choose how to discover</h2>
            <p>Both paths create the same editable priorities and personal Match.</p>
            <div>
              {path('quick', 'Quick Discovery', 'About 2–3 minutes', 'Choose home features and rank what matters.', 'secondary')}
              {path('full', 'Full Discovery', 'About 5–8 minutes', 'Explore your lifestyle, get feature suggestions, and reveal your Home Personality.', 'primary')}
            </div>
          </section>
        </>
      )}
    </>
  );
}
