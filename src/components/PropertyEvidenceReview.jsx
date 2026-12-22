'use client';

// Package 5b (docs/property-evidence-match-spec.md §3.2, §3.3, §10): on a
// saved home's Home Facts, where its sources disagree and the facts offered
// for a member to confirm. Read from the home's stored evidence for THIS
// property only (evidenceForAddress), every time; nothing here is stored.
//
//  - A disagreement is shown with both values and their source and capture
//    date, nothing preselected. Until a member keeps one, an empty fact stays
//    Unknown and a value already there stays.
//  - Offered facts (No HOA from the listing, layout from the property record's
//    stories) change nothing until a member answers Yes. No and Not sure leave
//    the fact Unknown (hidden for this visit; remembering that is Package 5c).
//  - Each write names what the member saw (`unchanged`): if a co-buyer changed
//    that fact meanwhile, nothing is overwritten and the newer value is shown.
//  - Each write also names the property and the evidence it rests on (`basis`):
//    if the home's address now names another property, or its evidence no
//    longer says this (a stale view), nothing is written.
// Uses the shared Design Foundation only.

import { useState } from 'react';
import { ConfirmCard, ConflictChoice, EvidenceBadge, ListingSaysNote, Notice } from '@/components/foundation/Foundation';
import { savedConflicts, sharedFactOffers } from '@/lib/evidenceConflicts';
import { formatCurrencyDisplay } from '@/lib/homeDisplay';
import { propertyTypeLabel } from '@/lib/homeFacts';

const CHANGED = 'FLH_SHARED_FACT_CHANGED';
const BASIS_CHANGED = 'FLH_EVIDENCE_BASIS_CHANGED';

export function evidenceValueText(field, value, rental = false) {
  if (value === null || value === undefined || value === '') return 'Unknown';
  if (field === 'price') return `${formatCurrencyDisplay(value)}${rental ? '/mo' : ''}`;
  if (field === 'sqft') return `${Number(String(value).replace(/[,\s]/g, '')).toLocaleString('en-US')} sq ft`;
  if (field === 'lotSize') return /[a-z]/i.test(String(value)) ? String(value) : `${value} acres`;
  if (field === 'daysOnMarket') return `${value} days`;
  if (field === 'propertyType') return propertyTypeLabel(value);
  return String(value);
}

function SourceBadges({ sources }) {
  return <span className="flh-evidence-sources">
    {sources.map((source) => <EvidenceBadge key={source.captureId} source={source.label} date={source.date} />)}
  </span>;
}

/** Which conflicts, offers and notes there are for this home (for the row count). */
export function propertyEvidenceCount(home, { rental = false } = {}) {
  const { conflicts } = savedConflicts(home);
  const { offers, hoaConflict } = sharedFactOffers(home, { rental });
  return conflicts.filter((conflict) => conflict.state !== 'chosen').length + offers.length + (hoaConflict ? 1 : 0);
}

export default function PropertyEvidenceReview({ home, rental = false, editable = false, onChoose = null }) {
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState(null);
  const [later, setLater] = useState([]);
  const { conflicts, statedTwice } = savedConflicts(home);
  const { offers, hoaConflict } = sharedFactOffers(home, { rental });
  const open = conflicts.filter((conflict) => conflict.state !== 'chosen' && !later.includes(conflict.field));
  const chosen = conflicts.filter((conflict) => conflict.state === 'chosen');
  const offered = offers.filter((offer) => !later.includes(offer.id));
  const hoa = hoaConflict && !later.includes('hasHoa') ? hoaConflict : null;
  // A fee above $0 already saved on this home (typed or kept) is what Match
  // reads now: No HOA counts as not met. Only a held-back fee leaves it Unknown.
  const canWrite = editable && typeof onChoose === 'function';
  const savedFee = Number(String(home.hoaFeeMonthly ?? '').replace(/[$,\s]/g, ''));
  const until = canWrite ? 'you choose' : 'a buyer chooses';
  const hoaEffect = Number.isFinite(savedFee) && savedFee > 0
    ? `The saved HOA fee of ${formatCurrencyDisplay(savedFee)}/mo stays, so Match counts No HOA as not met until ${until}.`
    : `No HOA stays Unknown in Match until ${until}.`;
  if (!open.length && !chosen.length && !offered.length && !hoa && !statedTwice.length && !message) return null;

  const write = async (key, patch, { actions, unchanged, claim }) => {
    setBusy(key); setMessage(null);
    try {
      await onChoose(patch, { actions, unchanged, basis: { address: home.address, claim } });
      setMessage({ tone: 'info', text: 'Saved. Match uses it now.' });
    } catch (error) {
      setMessage(error?.code === CHANGED
        ? { tone: 'warn', text: 'Someone changed this while you were choosing. Nothing was overwritten; the newer value is shown.' }
        : error?.code === BASIS_CHANGED
          ? { tone: 'warn', text: error.reason === 'property'
            ? 'This home’s address was changed to a different property, so this listing evidence no longer applies. Nothing was saved.'
            : 'This home’s listing evidence changed while you were choosing. Nothing was saved; what it says now is shown.' }
          : { tone: 'error', text: 'That didn’t save. Nothing changed. Try again.' });
    } finally { setBusy(null); }
  };
  const keepConflict = (conflict, key) => {
    const option = conflict.options.find((item) => item.key === key);
    if (!option) return;
    write(conflict.field, { [conflict.field]: option.value }, {
      actions: { [conflict.field]: 'chose_in_conflict' },
      unchanged: { [conflict.field]: conflict.current ?? null },
      claim: { type: 'conflict', field: conflict.field, value: option.value },
    });
  };
  const answerOffer = (offer, answer) => {
    if (answer !== 'yes') { setLater((items) => [...items, offer.id]); return; }
    write(offer.id, offer.patch, {
      actions: { [offer.field]: 'confirmed_from_listing' },
      unchanged: { [offer.field]: home[offer.field] ?? null },
      claim: { type: 'offer', id: offer.id, rental },
    });
  };
  const keepHoa = (key) => {
    // Keeping the fee also fills it when an import held it back as disputed.
    const feeBlank = home.hoaFeeMonthly === null || home.hoaFeeMonthly === undefined || home.hoaFeeMonthly === '';
    const patch = key === 'none' ? { hasHoa: false, hoaFeeMonthly: null }
      : { hasHoa: true, ...(feeBlank && hoa?.fee?.amount > 0 ? { hoaFeeMonthly: hoa.fee.amount } : {}) };
    write('hasHoa', patch, {
      actions: { hasHoa: 'chose_in_conflict', ...('hoaFeeMonthly' in patch && patch.hoaFeeMonthly !== null ? { hoaFeeMonthly: 'chose_in_conflict' } : {}) },
      unchanged: { hasHoa: home.hasHoa ?? null, hoaFeeMonthly: home.hoaFeeMonthly ?? null },
      claim: { type: 'hoa', key, rental },
    });
  };

  return <section className="flh-foundation flh-evidence-review" aria-labelledby="flh-evidence-review-title" data-testid="property-evidence-review">
    <h3 id="flh-evidence-review-title" className="flh-evidence-review-title">From the listing and property record</h3>
    <p className="flh-evidence-review-lead">Nothing here changes Home Facts or Match until {canWrite ? 'you choose' : 'a buyer chooses'}. Unknown stays neutral.</p>
    {message && <Notice tone={message.tone} live>{message.text}</Notice>}

    {open.map((conflict) => (canWrite
      ? <ConflictChoice
          key={conflict.field}
          label={conflict.label}
          busy={busy === conflict.field}
          keepLabel="Keep this one"
          skipLabel="Decide later"
          lead={conflict.state === 'kept'
            ? `These say different things. The saved value, ${evidenceValueText(conflict.field, conflict.current, rental)}, stays until someone chooses.`
            : 'These say different things. Choose one to keep, or decide later. Until then it stays Unknown.'}
          options={conflict.options.map((option) => ({ key: option.key, source: <SourceBadges sources={option.sources} />, value: evidenceValueText(conflict.field, option.value, rental) }))}
          onKeep={(key) => keepConflict(conflict, key)}
          onSkip={() => setLater((items) => [...items, conflict.field])}
        />
      : <div key={conflict.field} className="fdn-card flh-evidence-readonly">
          <p className="flh-evidence-readonly-title">Sources disagree on {conflict.label}</p>
          {conflict.options.map((option) => <p key={option.key}><SourceBadges sources={option.sources} /> {evidenceValueText(conflict.field, option.value, rental)}</p>)}
          <p className="flh-evidence-readonly-note">{conflict.state === 'kept' ? `Saved value: ${evidenceValueText(conflict.field, conflict.current, rental)}.` : 'Unknown until a buyer chooses.'}</p>
        </div>))}

    {hoa && (canWrite
      ? <ConflictChoice
          label="HOA status"
          busy={busy === 'hasHoa'}
          keepLabel="Keep this one"
          skipLabel="Decide later"
          lead={`The listing says there’s no HOA, but an HOA fee is stated. ${hoaEffect}`}
          options={[
            { key: 'none', source: <EvidenceBadge source={hoa.none.source} date={hoa.none.date} />, value: 'No HOA' },
            { key: 'hoa', source: <EvidenceBadge source={hoa.fee.source} date={hoa.fee.date} />, value: `HOA, ${formatCurrencyDisplay(hoa.fee.amount)}/mo` },
          ]}
          onKeep={keepHoa}
          onSkip={() => setLater((items) => [...items, 'hasHoa'])}
        />
      : <div className="fdn-card flh-evidence-readonly">
          <p className="flh-evidence-readonly-title">Sources disagree on HOA status</p>
          <p><EvidenceBadge source={hoa.none.source} date={hoa.none.date} /> No HOA</p>
          <p><EvidenceBadge source={hoa.fee.source} date={hoa.fee.date} /> HOA, {formatCurrencyDisplay(hoa.fee.amount)}/mo</p>
          <p className="flh-evidence-readonly-note">{hoaEffect}</p>
        </div>)}

    {offered.map((offer) => (canWrite
      ? <ConfirmCard
          key={offer.id}
          question={offer.question}
          disabled={busy === offer.id}
          evidence={<EvidenceBadge source={offer.source} date={offer.date} />}
          onAnswer={(answer) => answerOffer(offer, answer)}
        >
          {offer.quote && <ListingSaysNote quote={offer.quote} source={offer.kind === 'inferred_suggestion' ? 'The record says' : 'The listing says'}
            note={offer.kind === 'inferred_suggestion'
              ? `A suggestion from the record, not a stated layout. Not used until someone answers Yes, which saves ${offer.answerLabel} for everyone on this home.`
              : `Not used until someone answers Yes, which saves ${offer.answerLabel} for everyone on this home.`} />}
        </ConfirmCard>
      : <div key={offer.id} className="fdn-card flh-evidence-readonly">
          <p className="flh-evidence-readonly-title">{offer.question}</p>
          <p><EvidenceBadge source={offer.source} date={offer.date} /> {offer.quote}</p>
          <p className="flh-evidence-readonly-note">Not confirmed. Unknown until a buyer confirms.</p>
        </div>))}

    {chosen.map((conflict) => <p key={conflict.field} className="flh-evidence-chosen">
      {`Sources disagreed on ${conflict.label}; ${evidenceValueText(conflict.field, conflict.current, rental)} was chosen.`}
    </p>)}

    {statedTwice.map((entry) => <div key={entry.concept} className="flh-evidence-twice">
      <p><EvidenceBadge source={entry.source} date={entry.date} /> states {entry.label} more than one way, so it stays Unknown:</p>
      {entry.quotes.slice(0, 3).map((line) => <ListingSaysNote key={line} quote={line} note="Stated more than one way, so neither is used." />)}
    </div>)}
  </section>;
}
