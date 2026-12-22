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
//    stories) change nothing until a member answers Yes. No declines the
//    suggestion (dismissed on this device, never an answer); Not sure sets it
//    aside for this visit. Either way the fact stays Unknown.
//  - Each write names what the member saw (`unchanged`): if a co-buyer changed
//    that fact meanwhile, nothing is overwritten and the newer value is shown.
//  - Each write also names the property and the evidence it rests on (`basis`):
//    if the home's address now names another property, or its evidence no
//    longer says this (a stale view), nothing is written.
// Package 5c (§7, §8): one ordered queue per member. Every confirmation for
// this home is here once, ranked by orderConfirmations (tier, then impact on
// THIS member's Match, then deterministic ties): the next three, then
// "Review more (n)", "More we found (n)", the listing's own words, and
// "Dismissed (n)" with undo. Dismissals are this member's, on this device only
// (evidenceDismissals.js); they never write anything and never answer Match.
// Uses the shared Design Foundation only.

import { useEffect, useMemo, useState } from 'react';
import { Button, ConfirmCard, ConflictChoice, EvidenceBadge, ListingSaysNote, Notice, Sheet } from '@/components/foundation/Foundation';
import { confirmationItems, orderConfirmations } from '@/lib/confirmationOrder';
import { DISMISSED_ON_DEVICE_LABEL, dismissItem, readDismissals, undoDismissal } from '@/lib/evidenceDismissals';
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

const yesNo = (value) => (value === true ? 'Yes' : 'No');
const itemTitle = (item) => (item.type === 'conflict' ? `Sources disagree on ${item.label}`
  : item.type === 'hoa' ? 'Sources disagree on HOA status'
    : item.type === 'offer' ? item.offer.question
      : item.type === 'fact' ? `${item.label}: ${item.fact.display || String(item.fact.value)}`
        : `${item.label}: ${item.source === 'Property record' ? 'the property record' : 'the listing'} suggests ${yesNo(item.suggestion.answer)}`);
// The source and date shown for an item in a short list (Review more, Dismissed).
function itemSource(item) {
  if (item.type === 'conflict') return item.conflict.options.flatMap((option) => option.sources).slice(0, 1).map((source) => ({ source: source.label, date: source.date }))[0];
  if (item.type === 'hoa') return { source: item.hoa.none.source, date: item.hoa.none.date };
  if (item.type === 'offer') return { source: item.offer.source, date: item.offer.date };
  return { source: item.source, date: item.date };
}

export default function PropertyEvidenceReview({ home, priorities = null, rental = false, editable = false, onChoose = null, listingAnswers = [], onAnswerCriterion = null, userId = null, storage = undefined }) {
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState(null);
  const [later, setLater] = useState([]);
  // Which list is open in the shared Sheet (Home Facts has no inline fold-outs).
  const [sheet, setSheet] = useState(null);
  // This member's dismissals on this device, for this home and property. Read
  // after mount (the server has no device storage), and again on any change of
  // member, home or address. Unavailable or corrupt storage: none.
  const [dismissed, setDismissed] = useState({});
  const store = storage === undefined ? undefined : storage;
  const scope = { userId, homeId: home?.id ?? null, address: home?.address ?? '', ...(store !== undefined ? { storage: store } : {}) };
  useEffect(() => {
    setDismissed(readDismissals(scope).entries);
    setLater([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, home?.id, home?.address, store]);
  const { conflicts, statedTwice } = savedConflicts(home);
  const chosen = conflicts.filter((conflict) => conflict.state === 'chosen');
  // A fee above $0 already saved on this home (typed or kept) is what Match
  // reads now: No HOA counts as not met. Only a held-back fee leaves it Unknown.
  const canWrite = editable && typeof onChoose === 'function';
  const canAnswer = typeof onAnswerCriterion === 'function';
  // Read-only views (realtors) answer nothing and dismiss nothing.
  const canDismiss = Boolean(editable && userId && home?.id);
  const savedFee = Number(String(home.hoaFeeMonthly ?? '').replace(/[$,\s]/g, ''));
  const until = canWrite ? 'you choose' : 'a buyer chooses';
  const hoaEffect = Number.isFinite(savedFee) && savedFee > 0
    ? `The saved HOA fee of ${formatCurrencyDisplay(savedFee)}/mo stays, so Match counts No HOA as not met until ${until}.`
    : `No HOA stays Unknown in Match until ${until}.`;
  // Per member, every render (§7): nothing about the order is stored.
  const ordered = useMemo(() => {
    const built = confirmationItems(home, { rental, listingAnswers: canAnswer ? listingAnswers : [] });
    // Facts offered from pasted text are confirmed by members who can edit; read-only views never see them.
    const items = built.items.filter((item) => item.type !== 'fact' || canWrite);
    return orderConfirmations({ home, priorities: priorities || {}, items, info: built.info, claims: built.claims, dismissed, setAside: later });
  }, [home, priorities, rental, listingAnswers, canAnswer, canWrite, dismissed, later]);
  const total = ordered.next.length + ordered.review.length + ordered.found.length + ordered.info.length + ordered.claims.length + ordered.dismissed.length;
  if (!total && !chosen.length && !statedTwice.length && !message) return null;

  const setAside = (key) => setLater((items) => (items.includes(key) ? items : [...items, key]));
  // Declining a suggestion: remembered for this member on this device only. It
  // writes nothing and is never a No. If the device can't remember it, the
  // item is set aside for this visit and stays listed.
  const dismiss = (item) => {
    if (!canDismiss) { setAside(item.key); return; }
    const result = dismissItem({ ...scope, itemKey: item.key, captureId: item.captureId || null });
    if (result.ok) {
      setDismissed(result.entries);
      setMessage({ tone: 'info', text: `Dismissed on this device. ${item.scope === 'personal' ? `${item.label} stays Unknown in your Match.` : 'Nothing was changed for anyone.'} Undo it under Dismissed.` });
    } else {
      setAside(item.key);
      setMessage({ tone: 'warn', text: 'This device couldn’t remember that, so it’s still listed under Review more. Nothing was changed.' });
    }
  };
  const undo = (item) => {
    const result = undoDismissal({ ...scope, itemKey: item.key });
    if (result.ok) { setDismissed(result.entries); setMessage({ tone: 'info', text: 'Back in your list.' }); }
    else setMessage({ tone: 'warn', text: 'This device couldn’t update that. Try again.' });
  };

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
  // Yes saves the offered fact for everyone; No declines the suggestion (on
  // this device, never a negative answer); Not sure sets it aside for now.
  const answerOffer = (item, answer) => {
    const offer = item.offer;
    if (answer !== 'yes') { if (answer === 'no') dismiss(item); else setAside(item.key); return; }
    write(offer.id, offer.patch, {
      actions: { [offer.field]: 'confirmed_from_listing' },
      unchanged: { [offer.field]: home[offer.field] ?? null },
      claim: { type: 'offer', id: offer.id, rental },
    });
  };
  const keepHoa = (hoa, key) => {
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
  // A Home Fact offered by the pasted text: Yes saves it through the same
  // guarded confirmation as the other offers (5c review): at save time the home
  // must still name this property, its evidence must still state this fact
  // (concept, value, quote) and the field must still be what was seen. The
  // member's action is recorded; success is shown only once it is saved.
  const answerFact = (item, answer) => {
    const fact = item.fact;
    if (answer !== 'yes') { if (answer === 'no') dismiss(item); else setAside(item.key); return; }
    write(item.key, { [fact.field]: fact.value }, {
      actions: { [fact.field]: 'confirmed_from_listing' },
      unchanged: { [fact.field]: home[fact.field] ?? null },
      claim: { type: 'fact', field: fact.field, value: fact.value },
    });
  };
  // This member's own criterion: Yes and No are their explicit answers (their
  // checks only); Not sure sets it aside. Dismiss declines the suggestion and
  // leaves the criterion Unknown.
  const answerPersonal = (item, answer) => {
    if (answer === 'unsure') { setAside(item.key); return; }
    onAnswerCriterion(item.criterionKey, answer === 'yes' ? true : 'no');
    setMessage({ tone: 'info', text: `Saved as your answer for ${item.label}. Only your Match uses it.` });
  };

  const dismissButton = (item) => canDismiss && <Button variant="quiet" className="flh-cq-dismiss" onClick={() => dismiss(item)} aria-label={`Dismiss: ${itemTitle(item)}`}>Dismiss suggestion</Button>;

  const card = (item) => {
    if (item.type === 'conflict') {
      const conflict = item.conflict;
      return canWrite
        ? <ConflictChoice
            label={conflict.label}
            busy={busy === conflict.field}
            keepLabel="Keep this one"
            skipLabel="Decide later"
            lead={conflict.state === 'kept'
              ? `These say different things. The saved value, ${evidenceValueText(conflict.field, conflict.current, rental)}, stays until someone chooses.`
              : 'These say different things. Choose one to keep, or decide later. Until then it stays Unknown.'}
            options={conflict.options.map((option) => ({ key: option.key, source: <SourceBadges sources={option.sources} />, value: evidenceValueText(conflict.field, option.value, rental) }))}
            onKeep={(key) => keepConflict(conflict, key)}
            onSkip={() => setAside(item.key)}
          />
        : <div className="fdn-card flh-evidence-readonly">
            <p className="flh-evidence-readonly-title">Sources disagree on {conflict.label}</p>
            {conflict.options.map((option) => <p key={option.key}><SourceBadges sources={option.sources} /> {evidenceValueText(conflict.field, option.value, rental)}</p>)}
            <p className="flh-evidence-readonly-note">{conflict.state === 'kept' ? `Saved value: ${evidenceValueText(conflict.field, conflict.current, rental)}.` : 'Unknown until a buyer chooses.'}</p>
          </div>;
    }
    if (item.type === 'hoa') {
      const hoa = item.hoa;
      return canWrite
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
            onKeep={(key) => keepHoa(hoa, key)}
            onSkip={() => setAside(item.key)}
          />
        : <div className="fdn-card flh-evidence-readonly">
            <p className="flh-evidence-readonly-title">Sources disagree on HOA status</p>
            <p><EvidenceBadge source={hoa.none.source} date={hoa.none.date} /> No HOA</p>
            <p><EvidenceBadge source={hoa.fee.source} date={hoa.fee.date} /> HOA, {formatCurrencyDisplay(hoa.fee.amount)}/mo</p>
            <p className="flh-evidence-readonly-note">{hoaEffect}</p>
          </div>;
    }
    if (item.type === 'offer') {
      const offer = item.offer;
      return canWrite
        ? <ConfirmCard
            question={offer.question}
            tier={item.tier}
            disabled={busy === offer.id}
            evidence={<EvidenceBadge source={offer.source} date={offer.date} />}
            onAnswer={(answer) => answerOffer(item, answer)}
          >
            {offer.quote && <ListingSaysNote quote={offer.quote} source={offer.kind === 'inferred_suggestion' ? 'The record says' : 'The listing says'}
              note={offer.kind === 'inferred_suggestion'
                ? `A suggestion from the record, not a stated layout. Not used until someone answers Yes, which saves ${offer.answerLabel} for everyone on this home. No dismisses the suggestion on this device; it stays Unknown.`
                : `Not used until someone answers Yes, which saves ${offer.answerLabel} for everyone on this home. No dismisses the suggestion on this device; it stays Unknown.`} />}
          </ConfirmCard>
        : <div className="fdn-card flh-evidence-readonly">
            <p className="flh-evidence-readonly-title">{offer.question}</p>
            <p><EvidenceBadge source={offer.source} date={offer.date} /> {offer.quote}</p>
            <p className="flh-evidence-readonly-note">Not confirmed. Unknown until a buyer confirms.</p>
          </div>;
    }
    if (item.type === 'fact') {
      const fact = item.fact;
      return <ConfirmCard
          question={`Add ${item.label}: ${fact.display || String(fact.value)}?`}
          tier={item.tier}
          disabled={busy === item.key}
          evidence={<EvidenceBadge source={item.source} date={item.date} />}
          onAnswer={(answer) => answerFact(item, answer)}
        >
          {item.quote && <ListingSaysNote quote={item.quote} note={`${fact.school ? 'Named in the listing text. FLH hasn’t verified it or checked school boundaries. ' : ''}Yes adds it to Home Facts for everyone in this search. No dismisses it on this device; it stays Unknown.`} />}
        </ConfirmCard>;
    }
    // personal
    const suggestion = item.suggestion;
    return <ConfirmCard
        question={`${item.label}?`}
        tier={item.tier}
        evidence={<EvidenceBadge source={item.source} date={item.date} />}
        onAnswer={(answer) => answerPersonal(item, answer)}
      >
        <p className="flh-cq-suggests">{item.source === 'Property record' ? 'The property record suggests' : 'The listing suggests'} <b>{yesNo(suggestion.answer)}</b>. Your Yes or No is your own answer and counts only in your Match.</p>
        {item.quote && <ListingSaysNote quote={item.quote} source={item.source === 'Property record' ? 'The record says' : 'The listing says'} note="Not used until you answer. Dismissing the suggestion leaves it Unknown." />}
      </ConfirmCard>;
  };
  const entry = (item) => <li key={item.key} className="flh-cq-item" data-item={item.key} data-tier={item.tier || ''}>
    {card(item)}
    {dismissButton(item)}
  </li>;
  const reviewCount = ordered.review.length;
  const foundCount = ordered.found.length + ordered.info.length;

  return <section className="flh-foundation flh-evidence-review" aria-labelledby="flh-evidence-review-title" data-testid="property-evidence-review">
    <h3 id="flh-evidence-review-title" className="flh-evidence-review-title">From the listing and property record</h3>
    <p className="flh-evidence-review-lead">{priorities && ordered.ranked.length ? 'Ordered by what matters most to you. ' : ''}Nothing here changes Home Facts or Match until {canWrite ? 'you choose' : 'a buyer chooses'}. Unknown stays neutral.</p>
    {message && <Notice tone={message.tone} live>{message.text}</Notice>}

    {ordered.next.length > 0 && <ol className="flh-cq-list flh-cq-next" aria-label="Next to confirm">{ordered.next.map(entry)}</ol>}

    {(reviewCount > 0 || foundCount > 0 || ordered.claims.length > 0 || ordered.dismissed.length > 0) && <div className="flh-cq-more" role="group" aria-label="More from the listing and property record">
      {reviewCount > 0 && <Button variant="quiet" onClick={() => setSheet('review')} aria-haspopup="dialog" data-group="review">Review more ({reviewCount})</Button>}
      {foundCount > 0 && <Button variant="quiet" onClick={() => setSheet('found')} aria-haspopup="dialog" data-group="found">More we found ({foundCount})</Button>}
      {ordered.claims.length > 0 && <Button variant="quiet" onClick={() => setSheet('claims')} aria-haspopup="dialog" data-group="claims">The listing describes it as… ({ordered.claims.length})</Button>}
      {ordered.dismissed.length > 0 && <Button variant="quiet" onClick={() => setSheet('dismissed')} aria-haspopup="dialog" data-group="dismissed">Dismissed ({ordered.dismissed.length})</Button>}
    </div>}

    <Sheet open={sheet === 'review' && reviewCount > 0} onClose={() => setSheet(null)} title={`Review more (${reviewCount})`}>
      <p className="flh-cq-note">The rest, in the same order: what matters most to you first. Answer any now or later.</p>
      {message && <Notice tone={message.tone} live>{message.text}</Notice>}
      <ol className="flh-cq-list" data-group="review">{ordered.review.map(entry)}</ol>
    </Sheet>

    <Sheet open={sheet === 'found' && foundCount > 0} onClose={() => setSheet(null)} title={`More we found (${foundCount})`}>
      <p className="flh-cq-note">Not tied to your priorities. Shown for reference; none of it changes Match unless someone confirms it.</p>
      {message && <Notice tone={message.tone} live>{message.text}</Notice>}
      {ordered.found.length > 0 && <ol className="flh-cq-list" data-group="found">{ordered.found.map(entry)}</ol>}
      {ordered.info.length > 0 && <ul className="flh-cq-info" data-group="found-info">{ordered.info.map((info) => <li key={info.key} data-item={info.key}>
        <span className="flh-cq-info-label">{info.label}</span> <span className="flh-cq-info-value">{evidenceValueText(info.concept, info.value, rental)}</span>
        {' '}<EvidenceBadge source={info.source} date={info.date} />
        {info.quote && <q className="flh-cq-quote">{info.quote}</q>}
      </li>)}</ul>}
    </Sheet>

    <Sheet open={sheet === 'claims' && ordered.claims.length > 0} onClose={() => setSheet(null)} title="The listing describes it as…">
      <p className="flh-cq-note">The listing’s own words, not facts. They never change Match and aren’t asked as questions.</p>
      {ordered.claims.map((claim) => <div key={claim.key} className="flh-cq-claim" data-item={claim.key}>
        <EvidenceBadge source={claim.source} date={claim.date} />
        <ListingSaysNote quote={claim.quote} />
      </div>)}
    </Sheet>

    <Sheet open={sheet === 'dismissed' && ordered.dismissed.length > 0} onClose={() => setSheet(null)} title={`Dismissed (${ordered.dismissed.length})`}>
      <p className="flh-cq-note">Only you see these, and only on this device. Dismissing never answers anything: each stays Unknown in Match.</p>
      {message && <Notice tone={message.tone} live>{message.text}</Notice>}
      <ul className="flh-cq-list flh-cq-dismissed" data-group="dismissed">{ordered.dismissed.map((item) => {
        const origin = itemSource(item);
        return <li key={item.key} className="flh-cq-dismissed-item" data-item={item.key}>
          <span className="flh-cq-dismissed-title">{itemTitle(item)}</span>
          {origin && <EvidenceBadge source={origin.source} date={origin.date} />}
          <small className="flh-cq-dismissed-label">{DISMISSED_ON_DEVICE_LABEL}</small>
          <Button variant="quiet" onClick={() => undo(item)} aria-label={`Undo dismiss: ${itemTitle(item)}`}>Undo</Button>
        </li>;
      })}</ul>
    </Sheet>

    {chosen.map((conflict) => <p key={conflict.field} className="flh-evidence-chosen">
      {`Sources disagreed on ${conflict.label}; ${evidenceValueText(conflict.field, conflict.current, rental)} was chosen.`}
    </p>)}

    {statedTwice.map((entry) => <div key={entry.concept} className="flh-evidence-twice">
      <p><EvidenceBadge source={entry.source} date={entry.date} /> states {entry.label} more than one way, so it stays Unknown:</p>
      {entry.quotes.slice(0, 3).map((line) => <ListingSaysNote key={line} quote={line} note="Stated more than one way, so neither is used." />)}
    </div>)}
  </section>;
}
