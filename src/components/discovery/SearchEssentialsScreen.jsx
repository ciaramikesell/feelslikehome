'use client';

import { useMemo, useState } from 'react';
import { ChoiceGroup, FirmFlexibleControl, NumericField } from '@/components/neighborhood-desk/NeighborhoodDesk';
import {
  ESSENTIAL_FIELDS, PARTICIPATION_CHOICES, REALTOR_CHOICES, essentialFirmness, formatEssentialValue, parseEssentialInput,
} from '@/lib/homeDiscoveryFlow';
import { relaxFirmRequirement, searchEssentialsView, setDiscoveryAnswers, setSearchEssential } from '@/lib/homeDiscoveryDraft';
import { normalizePriorities } from '@/lib/constants';

// One essential: the typed text stays as typed while it is being edited; a
// valid number is saved to the draft as it is typed, a refused one is never
// saved and is explained when the field is left.
function EssentialField({ spec, viewEntry, draftEntry, confirmedEntry, apply }) {
  const [text, setText] = useState(() => formatEssentialValue(spec.field, viewEntry?.value));
  const [error, setError] = useState(null);
  const parsed = parseEssentialInput(spec.field, text);
  const firmness = essentialFirmness(draftEntry, { value: parsed.error ? '' : parsed.value }, confirmedEntry);

  const change = (next) => {
    setText(next);
    const result = parseEssentialInput(spec.field, next);
    if (result.error) return;
    setError(null);
    // Only a change from what the screen started with is recorded: an
    // untouched field writes nothing.
    if (result.value !== (viewEntry?.value ?? '') || draftEntry?.value !== undefined) {
      apply((draft) => setSearchEssential(draft, spec.field, { value: result.value }));
    }
  };
  const blur = () => {
    const result = parseEssentialInput(spec.field, text);
    if (result.error) { setError(result.error); return; }
    setText(formatEssentialValue(spec.field, result.value));
  };
  const choose = (choice) => apply((draft) => (choice === 'firm'
    ? setSearchEssential(draft, spec.field, { firm: true })
    : relaxFirmRequirement(draft, spec.field)));

  return (
    <NumericField
      id={`essential-${spec.field}`}
      label={spec.label}
      unit={spec.unit}
      unitLabel={spec.unitLabel}
      placeholder={spec.placeholder}
      inputMode={spec.kind === 'half' ? 'decimal' : 'numeric'}
      value={text}
      onChange={change}
      onBlur={blur}
      error={error}
    >
      {!parsed.error && parsed.value !== '' && (
        <FirmFlexibleControl fieldLabel={spec.label} name={`firmness-${spec.field}`} value={firmness} onChange={choose} />
      )}
    </NumericField>
  );
}

// Step 1. Blank fields create no requirement; nothing is preselected; Firm
// makes an entered number a Must Have at confirmation; Flexible keeps its
// existing level. The two participation questions are presentation only.
// The six fields and their Firm / Flexible explanation, shared by Step 1 and
// the Home Profile's essentials editor (src/components/profile/HomeProfile.jsx).
export function SearchEssentialsFields({ draft, confirmed, apply }) {
  const view = useMemo(() => Object.fromEntries(searchEssentialsView(draft, confirmed).map((entry) => [entry.field, entry])), [draft, confirmed]);
  const confirmedDoc = useMemo(() => normalizePriorities(confirmed || {}), [confirmed]);
  return (
    <>
      <div className="nd-fields">
        {ESSENTIAL_FIELDS.map((spec) => (
          <EssentialField
            key={spec.field}
            spec={spec}
            viewEntry={view[spec.field]}
            draftEntry={draft.essentials[spec.field]}
            confirmedEntry={confirmed ? confirmedDoc[spec.field] : null}
            apply={apply}
          />
        ))}
      </div>
      <p className="nd-helper">Once you enter a number, choose Firm or Flexible. Firm means a home needs to meet it, so it becomes a Must Have. Flexible means you’d still consider a home that falls a little short.</p>
    </>
  );
}

export default function SearchEssentialsScreen({ draft, confirmed, apply, isCoBuyer = false, invitedBy = null }) {
  const answer = (key) => (value) => apply((current) => setDiscoveryAnswers(current, { [key]: value }));

  return (
    <>
      <SearchEssentialsFields draft={draft} confirmed={confirmed} apply={apply} />

      <div className="nd-pair">
        {isCoBuyer ? (
          <div>
            <h2 className="nd-heading">Are you searching with a co-buyer?</h2>
            <p className="nd-note">{invitedBy ? <>Yes — you joined <strong>{invitedBy}</strong>’s search.</> : 'Yes — you joined a shared search.'} Your answers and Match stay your own.</p>
          </div>
        ) : (
          <ChoiceGroup
            legend={<span className="nd-heading">Are you searching with a co-buyer?</span>}
            legendClassName="nd-legend"
            name="participation"
            options={PARTICIPATION_CHOICES}
            value={draft.answers.participation || null}
            onChange={answer('participation')}
          />
        )}
        <ChoiceGroup
          legend={<span className="nd-heading">Are you working with a Realtor?</span>}
          legendClassName="nd-legend"
          name="realtor"
          options={REALTOR_CHOICES}
          value={draft.answers.realtorInvolvement || null}
          onChange={answer('realtorInvolvement')}
        />
      </div>
    </>
  );
}
