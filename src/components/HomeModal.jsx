'use client';

import HomePhoto from '@/components/HomePhoto';
import { parsePhotoUrl, samePhoto, validatePhotoUrl } from '@/lib/photoFraming';

import { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { X, Upload, Link2, Footprints, Archive as ArchiveIcon, ExternalLink, Check, Users, Search, ClipboardPaste, Camera, MessageSquareText, House, ChevronDown, ChevronLeft, Sparkles, ShieldCheck, Share, ArrowRight, Plus, MapPin, ListChecks } from 'lucide-react';
import { StarInput } from '@/components/ui';
import {
  MULTISELECT_CATEGORIES, SINGLESELECT_CATEGORIES, terminology, getItemlistCategories,
  isArchivedStatus, isRentalType, TOUR_RATING_KEY, criterionDisplayLabel, TIER_ORDER, foldLegacyCheckAliases,
  LAYOUT_DISPLAY_LABELS, CONDITION_DISPLAY_LABELS, isYesNoCriterion,
} from '@/lib/constants';
import { fullerListedAddress } from '@/lib/listingExtraction';
import { visibleOrderedItems, parseListingTextFindings, listingTextIdentity, pastedTextFits, selectedSubjectiveCriteria, computeMatch, SHARED_BOOLEAN_FACT_FIELDS, sharedFactAnswer, sharedFactValue } from '@/lib/matching';
import { extractAddressFromListingUrl, extractApartmentIdentityFromListingUrl, isLikelyListingUrl, findHomeByListingUrl } from '@/lib/listingUrl';
import AddressAutocomplete from '@/components/AddressAutocomplete';
import NoteListFields from '@/components/NoteListFields';
import { AddFactsButton, FactChecklistRows } from '@/components/FactChecklist';
import { resolveImport } from '@/lib/importDomain';
import { Button, ConflictChoice, EvidenceBadge } from '@/components/foundation/Foundation';
import { conflictItemKey } from '@/lib/confirmationOrder';
import { DISMISSED_ON_DEVICE_LABEL, createDraftDismissals } from '@/lib/evidenceDismissals';
import { allowlistedPatch, applyPastedFields, applyRecordFields, draftConflicts, nextAppliedFields, textStatesNoHoa } from '@/lib/evidenceConflicts';
import { appendAllSuggestions, appendSuggestionToNotes, extractEnrichmentSuggestions } from '@/lib/importReview';
import { applyListingAnswer, hasRecordedAnswer, listingTextEvidence, resuggestListingAnswers, undoListingAnswer } from '@/lib/listingTextAnswers';
import { applyHomeFactSuggestion, combineImportResults, homeFactDisagreements, importAfterLookup, importResultWithHomeFacts, importResultWithOfferedFacts, isPreselectedHomeFact, offeredHomeFacts, personalSuggestionStatus, personalSuggestionsAnsweredBy, resuggestHomeFacts, undoHomeFactSuggestion, visiblePersonalSuggestions } from '@/lib/listingTextHomeFacts';
import { splitAddressLines, formatFoundCardFacts, formatCurrencyDisplay, digitsOnly, formatLotSizeDisplay, formatHomePrice } from '@/lib/homeDisplay';
import { withAcresUnit } from '@/lib/lotSize';
import { createClient } from '@/lib/supabase/client';
import { hasToured } from '@/lib/lifecycle';
import { HOME_PROPERTY_TYPE_OPTIONS, PROPERTY_TYPE_LABELS, searchIntentCapabilities } from '@/lib/searchIntent';
import { homeIdentity, homeVocabulary } from '@/lib/homePresentation';
import { countListingDetails, groupListingFacts } from '@/lib/listingFacts';
import { criterionResolution } from '@/lib/matchCriteria';
import { homeFactContext } from '@/lib/homeFactCriteria';
import { fieldProvenanceTag, hasImportSnapshot } from '@/lib/homeProvenance';
import { extractListingEvidence } from '@/lib/extractListing';
import { captureFromExtraction, evidenceRefusalMessage, isAddressEstablished } from '@/lib/propertyEvidence';
import { enrichmentPlan } from '@/lib/rentcastEnrichment';
import { lookupResponse } from '@/lib/rentcastParts';
import { isNativeApp } from '@/lib/platform';
import { useFeatureFlag, useSearchHub } from '@/components/FeatureFlags';
import { applyBasementDescription, BASEMENT_FIELDS, BASEMENT_SUGGESTIONS, basementFieldValue, basementMatchReading, importedDetailCount } from '@/lib/homeFacts';
import { importAttributionActions, importedCoordinatePatch, listingImportSnapshot, withEndpointChecks } from '@/lib/importSnapshot';
import { BUSY_COOLDOWN_MS, appliedImportFields, boundElsewhere, carriedLabel, carriedStillHeld, carriedValueText, carryOverDraft, clearListingMaterial, draftBuyerContent, draftContentPhrase, draftProperty, findHomeByAddress, findSwitchPlan, freshDraft, heldListingMaterial, linkIsStale, rememberFailure, rememberParts, removeCarriedValues, sameProperty as isSameProperty, sessionEntries, sessionGate, sessionParts, staleListingCheck } from '@/lib/lookupSession';
import { findInputLabel, foundDetailsLine, foundHomeEssentials, foundHomePriceLine, savedHomeSummary } from '@/lib/addHomeSave';
import { ALLOWED_PHOTO_TYPES, MAX_PHOTO_BYTES, PHOTO_BUCKET, storagePathFromPublicUrl } from '@/lib/homePhoto';

function LikeDislikeInput({ value, onChange }) {
  const liked = value >= 3;
  const disliked = value > 0 && value < 3;
  return (
    <div className="hh-like-dislike">
      <button type="button" className={liked ? 'selected liked' : ''} onClick={() => onChange(liked ? 0 : 5)}>Liked</button>
      <button type="button" className={disliked ? 'selected disliked' : ''} onClick={() => onChange(disliked ? 0 : 2)}>Didn&apos;t like</button>
    </div>
  );
}

// A single compact fact input. Filled values look settled (solid border, dark
// text); empty ones look like an understated invitation to add something (dashed
// border, muted "Add ___" placeholder) — never alarming, never a blank form field.
// Never shown to the buyer, so never counted as a detail to keep or remove.
const COORDINATE_FIELDS = ['latitude', 'longitude'];

function CoBuyerOnlyHelper() {
  return <span className="hh-shared-fact" title="This detail matters to your collaborator"><Users size={11} /> Shared</span>;
}

function ProvenanceTag({ provenance }) {
  if (!provenance) return null;
  return <span className={`flh-provenance is-${provenance.tone}`}>{provenance.label}{provenance.note ? <span className="flh-provenance-note"> · {provenance.note}</span> : null}</span>;
}

// Basement in the Add / Edit editor (PR #187): the same one-field description,
// parser and storage as Home Facts (applyBasementDescription), so an edit here
// counts in Match as soon as the home is saved — no second step in Home Facts.
// Typing starts from the basement fields as they were (the baseline), so saved
// facts the person doesn't change are never rewritten, and an earlier note is
// kept unless they replace it.
function BasementDescriptionField({ form, set }) {
  const [draft, setDraft] = useState(null);
  const baseline = useRef(null);
  const shown = draft ?? basementFieldValue(form).text;
  const reading = (form.basementCondition || form.basementStyle) ? basementMatchReading(form.basementCondition, form.basementStyle) : null;
  return <div className="hh-basement-field">
    <label className="hh-label" htmlFor="edit-home-basement" style={{ fontSize: 10.5, marginBottom: 3 }}>Basement</label>
    <input id="edit-home-basement" className="hh-input" list="edit-home-basement-options" value={shown} placeholder="Unknown — e.g. Finished Walkout"
      style={{ fontSize: 12.5, padding: '6px 9px', borderStyle: shown ? 'solid' : 'dashed', borderColor: shown ? 'var(--line)' : 'var(--ink-soft)' }}
      onFocus={() => { baseline.current = Object.fromEntries(BASEMENT_FIELDS.map((field) => [field, form[field]])); }}
      onChange={(event) => {
        const text = event.target.value;
        if (!baseline.current) baseline.current = Object.fromEntries(BASEMENT_FIELDS.map((field) => [field, form[field]]));
        setDraft(text);
        const next = applyBasementDescription(baseline.current, text);
        for (const field of BASEMENT_FIELDS) if (next[field] !== form[field]) set(field, next[field]);
      }}
      onBlur={() => { setDraft(null); baseline.current = null; }} />
    <datalist id="edit-home-basement-options">{BASEMENT_SUGGESTIONS.map((value) => <option key={value} value={value} />)}</datalist>
    {reading && <small className="flh-hf2-hint">{reading}</small>}
  </div>;
}

function CompactField({ label, value, onChange, isCurrency, placeholder, must, coBuyerOnly, provenance = null }) {
  const filled = !!value;
  const shown = isCurrency ? (filled ? formatCurrencyDisplay(value) : '') : (value || '');
  return (
    <div>
      <label className="hh-label" style={{ fontSize: 10.5, marginBottom: 3 }}>{label}{must && <span className="hh-must-badge">MUST</span>}{coBuyerOnly && <CoBuyerOnlyHelper />}<ProvenanceTag provenance={provenance} /></label>
      <input
        className="hh-input"
        style={{
          fontSize: 12.5,
          padding: '6px 9px',
          borderStyle: filled ? 'solid' : 'dashed',
          borderColor: filled ? 'var(--line)' : 'var(--ink-soft)',
          color: filled ? 'var(--ink)' : 'var(--ink-soft)',
          background: filled ? 'var(--paper-raised)' : 'transparent',
        }}
        value={shown}
        onChange={(e) => onChange(isCurrency ? digitsOnly(e.target.value) : e.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}

// Home layout and condition are shared facts stored as lists (homes.home_layout,
// homes.home_condition), so a home can be more than one (e.g. Move-in Ready and
// Renovation Potential). Nothing chosen is Unknown — never "No" — and Match
// counts the preference met when any chosen value matches. A value saved
// earlier that is no longer listed stays visible and removable.
function StructuredFactChips({ definition, value, onChange, must, coBuyerOnly }) {
  const listed = definition.options.filter((option) => option !== 'No Preference');
  const selected = Array.isArray(value) ? value : [];
  const choices = [...listed, ...selected.filter((entry) => !listed.includes(entry))];
  const labelOf = (choice) => (definition.key === 'homeLayout' ? LAYOUT_DISPLAY_LABELS[choice] : CONDITION_DISPLAY_LABELS[choice]) || choice;
  const toggle = (choice) => onChange(selected.includes(choice) ? selected.filter((entry) => entry !== choice) : [...selected, choice]);
  return (
    <div className="hh-structured-fact">
      <span className="hh-label" id={`home-${definition.key}-label`}>{definition.title}{must && <span className="hh-must-badge">MUST</span>}{coBuyerOnly && <CoBuyerOnlyHelper />}</span>
      <div className="hh-structured-fact-options" role="group" aria-labelledby={`home-${definition.key}-label`}>
        {choices.map((choice) => <button type="button" key={choice} className={`hh-chip ${selected.includes(choice) ? 'on' : ''}`} aria-pressed={selected.includes(choice)} onClick={() => toggle(choice)}>{labelOf(choice)}</button>)}
        <button type="button" className={`hh-chip is-unknown ${selected.length ? '' : 'on'}`} aria-pressed={!selected.length} onClick={() => onChange([])}>Unknown</button>
      </div>
    </div>
  );
}

function TriStateField({ label, value, onChange }) {
  return <div><label className="hh-label" style={{ fontSize: 10.5, marginBottom: 3 }}>{label}</label><div style={{ display: 'flex', gap: 5 }}>
    {[['unknown', 'Unknown'], ['yes', 'Yes'], ['no', 'No']].map(([key, text]) => {
      const selected = key === 'unknown' ? value == null : key === 'yes' ? value === true : value === false;
      return <button key={key} type="button" className={`hh-chip ${selected ? 'on' : ''}`} aria-pressed={selected} onClick={() => onChange(key === 'unknown' ? null : key === 'yes')}>{text}</button>;
    })}
  </div></div>;
}

const FOUND_GROUP_LABELS = { basics: 'Basics', structure: 'Home & structure', features: 'Features (county records)', parking: 'Parking', costs: 'Costs & ownership', utilities: 'Utilities', listing: 'Listing details' };

function WhatFlhFound({ result, listingUrl, mobile = false, panelRef }) {
  const fields = result?.fields || {};
  const basicFacts = [
    fields.price !== undefined && { key: 'price', label: 'Asking price', value: formatCurrencyDisplay(fields.price), group: 'basics' },
    (fields.beds || fields.baths || fields.sqft) && { key: 'size', label: 'Home', value: [fields.beds && `${fields.beds} beds`, fields.baths && `${fields.baths} baths`, fields.sqft && `${Number(fields.sqft).toLocaleString()} sq ft`].filter(Boolean).join(' · '), group: 'basics' },
    fields.yearBuilt && { key: 'yearBuilt', label: 'Built', value: fields.yearBuilt, group: 'basics' },
    fields.lotSize && { key: 'lotSize', label: 'Lot', value: fields.lotSize, group: 'basics' },
    fields.garageSpaces !== undefined && { key: 'garageSpaces', label: 'Garage spaces', value: fields.garageSpaces, group: 'parking' },
    fields.hoaFeeMonthly !== undefined && { key: 'hoaFeeMonthly', label: 'HOA fee', value: `${formatCurrencyDisplay(fields.hoaFeeMonthly)}/month`, group: 'costs' },
    fields.propertyTaxAnnual !== undefined && { key: 'propertyTaxAnnual', label: 'Property taxes', value: `${formatCurrencyDisplay(fields.propertyTaxAnnual)}/year${fields.propertyTaxYear ? ` (${fields.propertyTaxYear})` : ''}`, group: 'costs' },
    fields.daysOnMarket !== undefined && { key: 'daysOnMarket', label: 'Days on market', value: fields.daysOnMarket, group: 'listing' },
  ].filter(Boolean);
  const sections = groupListingFacts([...basicFacts, ...(result?.listingFacts || [])]);
  const features = result?.descriptionFeatures || [];
  const content = <>
    <header><span>What FLH found</span><p>From this listing</p></header>
    {sections.map((section) => <section key={section.key}><h3>{FOUND_GROUP_LABELS[section.key]}</h3>{section.facts.map((item) => <div className="hh-found-fact" key={item.key}><Check size={13} aria-hidden="true" /><span><b>{item.label}</b> — {item.value === true ? 'Yes' : item.value === false ? 'No' : Array.isArray(item.value) ? item.value.join(', ') : item.value}</span></div>)}</section>)}
    {features.length > 0 && <section><h3>Features mentioned</h3><div className="hh-found-tags">{features.map((item) => <span key={item.id}>{item.label}</span>)}</div><small>Stated in the listing text; review before relying on it.</small></section>}
    {listingUrl && <a href={listingUrl} target="_blank" rel="noreferrer">View original listing <ExternalLink size={13} /></a>}
  </>;
  if (mobile) return <details className="hh-found-mobile"><summary>View what FLH found</summary>{content}</details>;
  return <aside ref={panelRef} id="flh-listing-details" className="hh-found-panel" aria-label="What FLH found" tabIndex={-1}>{content}</aside>;
}

function AddSectionHeading({ icon: Icon, title, children, tone = 'peach' }) {
  return <div className="hh-add-section-heading"><span className={`is-${tone}`}><Icon size={24} aria-hidden="true" /></span><div><h3 className="hh-serif">{title}</h3>{children && <p>{children}</p>}</div></div>;
}

// The compact "Property details" area: a settled, scannable summary of what's
// known by default, with an explicit toggle to reveal small editable fields —
// replacing what used to be nine equally-prominent form boxes. Filled vs. empty
// fields are visually distinct so it's obvious at a glance what's known vs. what's
// merely optional to add.
function PropertyFacts({ form, set, priorities, sharedFactAwareness }) {
  const apartment = homeVocabulary(priorities).apartment;
  const [editOpen, setEditOpen] = useState(() => !(form.price || form.beds || form.baths || form.sqft));
  const { showsRentalFacts } = searchIntentCapabilities(priorities.searchType);
  const priceLabel = showsRentalFacts ? 'Monthly Rent' : terminology(priorities.searchType).priceFieldLabel;

  const facts = formatFoundCardFacts({
    price: apartment ? null : form.price, beds: apartment ? null : form.beds, baths: apartment ? null : form.baths, sqft: apartment ? null : form.sqft,
    yearBuilt: form.yearBuilt, garageSpaces: form.garageSpaces,
    lotSize: form.lotSize, daysOnMarket: form.daysOnMarket,
    hoaFeeMonthly: form.hoaFeeMonthly, propertyTaxAnnual: form.propertyTaxAnnual, propertyTaxYear: form.propertyTaxYear,
  }, priorities.searchType);
  const hasAnyFacts = !!(facts.priceLine || facts.bedsBathsSqft || facts.secondaryFacts);

  return (
    <div style={{ marginBottom: 16 }}>
      <label className="hh-label" style={{ marginBottom: 8 }}>{apartment ? 'What do we know about it?' : 'Property details'}</label>
      {apartment && <p style={{ fontSize: 12, color: 'var(--ink-soft)', margin: '-3px 0 10px' }}>Reliable details about the property, when available.</p>}

      {!editOpen && hasAnyFacts && (
        <div style={{ background: 'var(--paper)', border: '1px solid var(--line)', borderRadius: 12, padding: '12px 14px' }}>
          {facts.priceLine && <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--ink)' }}>{facts.priceLine}</div>}
          {facts.bedsBathsSqft && <div style={{ fontSize: 13.5, color: 'var(--ink)', marginTop: 2 }}>{facts.bedsBathsSqft}</div>}
          {facts.secondaryFacts && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 4 }}>{facts.secondaryFacts}</div>}
          {facts.hoaTaxLine && <div style={{ fontSize: 12.5, color: 'var(--ink-soft)', marginTop: 4 }}>{facts.hoaTaxLine}</div>}
          {!showsRentalFacts && !form.estMonthly && (
            <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 6, fontStyle: 'italic' }}>Estimated monthly payment not added</div>
          )}
          <button type="button" className="hh-btn hh-btn-ghost" style={{ fontSize: 11.5, padding: '4px 10px', marginTop: 10 }} onClick={() => setEditOpen(true)}>
            Edit these details
          </button>
        </div>
      )}

      {(editOpen || !hasAnyFacts) && (
        <div>
          <div className="hh-property-facts-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, marginBottom: 10 }}>
            {!apartment && sharedFactAwareness.price?.eligibleForSharedFactCapture && (
              <CompactField label={priceLabel} value={form.price} isCurrency onChange={(v) => set('price', v)} placeholder={`Add ${priceLabel.toLowerCase()}`} must={priorities.budget?.tier === 'must'} coBuyerOnly={sharedFactAwareness.price.coBuyerOnly} />
            )}
            {!showsRentalFacts && <CompactField label="Est. monthly pmt" value={form.estMonthly} isCurrency onChange={(v) => set('estMonthly', v)} placeholder="Add est. payment" />}
            {!apartment && sharedFactAwareness.beds?.eligibleForSharedFactCapture && (
              <CompactField label="Beds" value={form.beds} onChange={(v) => set('beds', v)} placeholder="Add beds" must={priorities.bedsMin?.tier === 'must'} coBuyerOnly={sharedFactAwareness.beds.coBuyerOnly} />
            )}
            {!apartment && sharedFactAwareness.baths?.eligibleForSharedFactCapture && (
              <CompactField label="Baths" value={form.baths} onChange={(v) => set('baths', v)} placeholder="Add baths" must={priorities.bathsMin?.tier === 'must'} coBuyerOnly={sharedFactAwareness.baths.coBuyerOnly} />
            )}
            {!apartment && sharedFactAwareness.sqft?.eligibleForSharedFactCapture && (
              <CompactField label="Sq ft" value={form.sqft} onChange={(v) => set('sqft', v)} placeholder="Add sq ft" must={priorities.sqftTarget?.tier === 'must'} coBuyerOnly={sharedFactAwareness.sqft.coBuyerOnly} />
            )}
            {sharedFactAwareness.lotSize?.eligibleForSharedFactCapture && (
              <CompactField label="Lot size (acres)" value={form.lotSize} onChange={(v) => set('lotSize', v)} placeholder="0.25 acres" must={priorities.lotSizeTarget?.tier === 'must'} coBuyerOnly={sharedFactAwareness.lotSize.coBuyerOnly} />
            )}
            {!apartment && <CompactField label="Garage" value={form.garageSpaces} onChange={(v) => set('garageSpaces', v)} placeholder="Add garage" coBuyerOnly={sharedFactAwareness.garageSpaces?.coBuyerOnly} />}
            <CompactField label="Year built" value={form.yearBuilt} onChange={(v) => set('yearBuilt', v)} placeholder="Add year" />
            {!apartment && <CompactField label="Days on mkt" value={form.daysOnMarket} onChange={(v) => set('daysOnMarket', v)} placeholder="Add DOM" />}
          </div>
          <div style={{ marginBottom: 12 }}>
            <label className="hh-label" htmlFor="home-property-type">Property Type</label>
            <select id="home-property-type" className="hh-input" value={form.propertyType ?? ''} onChange={(e) => set('propertyType', e.target.value || null)}>
              <option value="">Unknown / not specified</option>
              {HOME_PROPERTY_TYPE_OPTIONS.map((value) => <option key={value} value={value}>{PROPERTY_TYPE_LABELS[value]}</option>)}
            </select>
          </div>
          {/* Capability gate retained for home rentals: showsRentalFacts && <section */}
          {showsRentalFacts && <>{!apartment && <section style={{ border: '1px solid var(--line)', borderRadius: 12, padding: '12px 14px', marginBottom: 10 }}>
            <div className="hh-label" style={{ marginBottom: 10 }}>Rental details</div>
            <div className="hh-property-facts-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 12 }}>
              <div><label className="hh-label" htmlFor="available-on" style={{ fontSize: 10.5, marginBottom: 3 }}>Available On</label><input id="available-on" type="date" className="hh-input" value={form.availableOn ?? ''} onChange={(e) => set('availableOn', e.target.value || null)} /></div>
              <TriStateField label="Pets Allowed" value={form.petsAllowed} onChange={(v) => set('petsAllowed', v)} />
              <TriStateField label="Utilities Included" value={form.utilitiesIncluded} onChange={(v) => set('utilitiesIncluded', v)} />
              <TriStateField label="In-Unit Laundry" value={form.inUnitLaundry} onChange={(v) => set('inUnitLaundry', v)} />
            </div>
          </section>}</>}
          {hasAnyFacts && (
            <button type="button" className="hh-btn hh-btn-ghost" style={{ fontSize: 11.5, padding: '4px 10px' }} onClick={() => setEditOpen(false)}>
              Show summary
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// Educational, dismissible: explains FLH's property-information model once. The
// dismissal is a per-device preference (same localStorage pattern as the mobile
// tour and install banner) — no schema, no settings system.
export const WHAT_FLH_FOUND_DISMISS_KEY = 'flh-what-flh-found-dismissed';

function WhatFlhFoundIntro() {
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => {
    try { setDismissed(localStorage.getItem(WHAT_FLH_FOUND_DISMISS_KEY) === '1'); } catch { setDismissed(false); }
  }, []);
  if (dismissed) return null;
  const dismiss = () => {
    setDismissed(true);
    try { localStorage.setItem(WHAT_FLH_FOUND_DISMISS_KEY, '1'); } catch { /* best-effort; never blocks dismissal */ }
  };
  return (
    <aside className="flh-what-found" aria-label="What FLH found">
      <span className="flh-icon-badge flh-icon-badge-sage" aria-hidden="true"><Sparkles size={16} /></span>
      <div><strong>What FLH found</strong><p>Listings don’t always tell the whole story. We filled in what we could. Update anything missing or incorrect below. Anything we can’t confirm stays Unknown — it won’t count against this home.</p></div>
      <button type="button" className="flh-icon-button flh-icon-button-plain" onClick={dismiss} aria-label="Dismiss What FLH found"><X size={16} aria-hidden="true" /></button>
    </aside>
  );
}

// The contender as it stands right now — the same identity rules as every other
// surface (an apartment's community name may lead; nothing is fabricated).
function HomeSummaryCard({ form, priorities, previewSrc }) {
  const identity = homeIdentity(form, priorities);
  const facts = [form.beds && `${form.beds} bd`, form.baths && `${form.baths} ba`, form.sqft && `${Number(String(form.sqft).replace(/[^0-9.]/g, '')).toLocaleString()} sq ft`].filter(Boolean);
  return (
    <section className="flh-edit-summary" aria-label="This home">
      <div className="flh-edit-summary-photo">{previewSrc ? <HomePhoto src={previewSrc} alt="" /> : <House size={26} aria-hidden="true" />}</div>
      <div className="flh-edit-summary-copy">
        <strong className="flh-edit-summary-price">{formatHomePrice(form.price, priorities.searchType) || 'Price unknown'}</strong>
        <span className="flh-edit-summary-address">{identity.primary}</span>
        {identity.supporting && <span className="flh-edit-summary-sub">{identity.supporting}</span>}
        {facts.length > 0 && <span className="flh-edit-summary-sub">{facts.join(' · ')}</span>}
        {form.listingUrl && <a className="flh-edit-summary-link" href={form.listingUrl} target="_blank" rel="noreferrer">View original listing <ExternalLink size={12} aria-hidden="true" /></a>}
      </div>
    </section>
  );
}

// Shown when a pasted listing URL exactly matches a home this search already holds
// (findHomeByListingUrl — the same rule as share intake). There is deliberately no
// "Add anyway": a second row would split notes, tour state, and Match answers.
function DuplicateHomeView({ home, priorities, userId, isCollaborative, vocabulary, dialogRef, titleRef, onClose, onBack, reason = 'listing' }) {
  const identity = homeIdentity(home, priorities);
  const archived = isArchivedStatus(home.status);
  const addedByOther = isCollaborative && home.userId && userId && home.userId !== userId;
  return <div className="hh-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <div ref={dialogRef} className="hh-modal hh-corner hh-add-home-modal flh-duplicate-home" role="dialog" aria-modal="true" aria-labelledby="duplicate-home-title">
      <header className="hh-edit-home-header">
        <div><p className="flh-eyebrow">Already saved</p><h1 ref={titleRef} id="duplicate-home-title" className="hh-serif" tabIndex={-1}>This {vocabulary.singularLower} is already here</h1><p>{reason === 'address'
          ? (addedByOther ? 'Someone in this search already added a home at this address.' : 'You’ve already added a home at this address to this search.')
          : (addedByOther ? 'Someone in this search already added this listing.' : 'You’ve already added this listing to this search.')}</p></div>
        <button type="button" className="hh-btn hh-btn-ghost hh-edit-home-close" onClick={onClose} aria-label="Close add home"><X size={18} /></button>
      </header>
      <div className="flh-duplicate-card">
        {home.photoUrl ? <HomePhoto src={home.photoUrl} alt="" /> : <span className="flh-duplicate-photo" aria-hidden="true"><House size={22} /></span>}
        <div><strong>{identity.primary}</strong>{identity.supporting && <span>{identity.supporting}</span>}<span>{formatHomePrice(home.price, priorities.searchType) || 'Price unknown'}</span></div>
      </div>
      <ul className="flh-duplicate-notes">
        {archived && <li>It’s in your archive. Open it to restore it.</li>}
        {addedByOther && <li>Your Yes / No / Unknown answers and Match stay your own. Pros, cons, and notes on it are shared with everyone in this search.</li>}
        <li>Its original listing link is kept exactly as it was saved.</li>
      </ul>
      <div className="hh-modal-actions">
        <button type="button" className="hh-btn hh-btn-ghost" onClick={onBack}>Use a different link</button>
        <Link className="hh-btn" href={`/homes/${encodeURIComponent(home.id)}`} onClick={onClose}>Open existing {vocabulary.singularLower} <ArrowRight size={15} aria-hidden="true" /></Link>
      </div>
    </div>
  </div>;
}

function EditHomeEditor({ mode = 'edit', form, set, priorities, sharedFactAwareness, isCollaborative, vocabulary, photoFile, photoPreviewUrl, photoInputRef, handlePhotoFileChange, handleRemovePhoto, photoError, showPhotoUrlInput, setShowPhotoUrlInput, setCheckItem, saving, submit, saveErrorMsg, onClose, dialogRef, titleRef, importResult = null, presentation = 'modal', matchPerspectives = [], answerReview = null, factReview = null, notice = null, initial = null, userId = null, conflictReview = null }) {
  const hub = useSearchHub();
  const [allCriteriaOpen, setAllCriteriaOpen] = useState(false);
  // Add Home on a phone is two steps — review what came through, then how it fits
  // you. Presentation only (see .hh-edit-steps in globals.css): desktop keeps the
  // one-page workspace, and both steps edit the same form and save the same way.
  const [step, setStep] = useState('review');
  const shellRef = useRef(null);
  const goToStep = (next) => { setStep(next); shellRef.current?.scrollTo?.({ top: 0 }); };
  const [inspectorOpen, setInspectorOpen] = useState(() => mode === 'add' && !!importResult);
  const inspectorRef = useRef(null);
  const inspectorResult = importResult || form.listingImport || null;
  const inspectorCount = inspectorResult ? countListingDetails(inspectorResult.fields, inspectorResult.listingFacts, inspectorResult.descriptionFeatures) : 0;
  const hasInspector = !!(form.listingUrl && inspectorResult && inspectorCount > 0);
  const showInspector = () => {
    setInspectorOpen(true);
    requestAnimationFrame(() => {
      inspectorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      inspectorRef.current?.focus({ preventScroll: true });
    });
  };
  const apartment = vocabulary.apartment;
  const { showsRentalFacts } = searchIntentCapabilities(priorities.searchType);
  // Provenance is only claimed when the listing snapshot proves it (homeProvenance).
  const importSnapshot = importResult || form.listingImport || null;
  const snapshotAvailable = hasImportSnapshot(importSnapshot);
  const provenanceOf = (field) => fieldProvenanceTag({ field, value: form[field], initialValue: initial?.[field], snapshot: importSnapshot, savedSnapshot: form.listingImport || null, viewerId: userId });
  // See foldLegacyCheckAliases: a fact recorded on this home under a pre-taxonomy-
  // unification legacy label (e.g. 'features:Home Office') stays visible here once the
  // search's own priority has folded onto the canonical label.
  const foldedChecks = foldLegacyCheckAliases(form.checks, priorities.searchType);
  // Pets Allowed, Utilities Included and In-Unit Laundry are shared facts on the
  // home (the fields Match reads), not personal checks: their Yes / No / Unknown
  // reads and writes that field so a recorded answer counts in Match.
  const answerOf = (key) => (SHARED_BOOLEAN_FACT_FIELDS[key] ? sharedFactAnswer(form, key) : foldedChecks[key]);
  // The answer Match uses: the buyer's own, else an exact Home Fact (homeFactCriteria.js).
  const resolutionOf = (key) => criterionResolution(form, key, priorities.searchType, homeFactContext(priorities));
  const setAnswer = (item, next) => {
    const key = `${item.categoryKey}:${item.label}`;
    if (SHARED_BOOLEAN_FACT_FIELDS[key]) set(SHARED_BOOLEAN_FACT_FIELDS[key], sharedFactValue(next));
    else setCheckItem(item.categoryKey, item.label, next);
  };
  const criteria = getItemlistCategories(priorities.searchType).flatMap((category) =>
    visibleOrderedItems(category, priorities).filter((item) => isYesNoCriterion(category.key, item)).map((item) => ({
      ...item,
      categoryKey: category.key,
      tier: priorities[category.key]?.tiers?.[item.label] || 'dontcare',
    })),
  ).sort((a, b) => {
    const aKnown = resolutionOf(`${a.categoryKey}:${a.label}`).value !== undefined;
    const bKnown = resolutionOf(`${b.categoryKey}:${b.label}`).value !== undefined;
    return (aKnown - bKnown) || (TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier));
  });
  const shownCriteria = allCriteriaOpen ? criteria : criteria.slice(0, 6);
  const currentPreviewSrc = photoFile ? photoPreviewUrl : (form.photoUrl || null);
  const priorityLabel = (item) => item.tier === 'must' ? 'Must Have' : item.tier === 'important' ? 'Important' : item.tier === 'nice' ? 'Nice to Have' : item.categoryKey === 'location' ? 'Location Preference' : 'Preference';
  const adding = mode === 'add';

  return <div className={`hh-modal-backdrop hh-edit-home-backdrop ${presentation === 'detail-panel' ? 'hh-detail-editor-backdrop' : ''}`} onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <div ref={dialogRef} className={`hh-modal hh-corner hh-edit-home-modal ${presentation === 'detail-panel' ? 'hh-detail-editor-panel' : ''}`} role="dialog" aria-modal="true" aria-labelledby="edit-home-title">
      <header className="hh-edit-home-header">
        <div>
          <p className="flh-eyebrow">{adding ? <>Review imported {vocabulary.singularLower}<span className="flh-step-count"> · Step {step === 'review' ? 1 : 2} of 2</span></> : `Edit ${vocabulary.singularLower}`}</p>
          <h1 ref={titleRef} id="edit-home-title" className="hh-serif" tabIndex={-1}>{adding ? (step === 'review' ? 'Check what came through.' : 'How this home fits you.') : 'Refine what FLH knows.'}</h1>
          <p>{adding
            ? (step === 'review' ? 'Imported listing details can be incomplete. Correct only what you actually know — anything missing stays Unknown.' : `These are the priorities you set in ${hub.name}. Confirm what’s true for this home — don’t re-rank them here.`)
            : 'Correct the listing, add what you know, and keep your perspective current. Changes to shared property information are visible to everyone in this search.'}</p>
          {hasInspector && !(adding && step === 'match') && <button type="button" className="hh-listing-inspector-entry" aria-controls="flh-listing-details" onClick={showInspector}><Check size={14} /> {inspectorCount} listing detail{inspectorCount === 1 ? '' : 's'} found <span>View →</span></button>}
        </div>
        <button type="button" className="hh-btn hh-btn-ghost hh-edit-home-close" onClick={onClose} aria-label={mode === 'add' ? 'Close add home' : 'Close edit home'}><X size={18} aria-hidden="true" /></button>
      </header>

      <div ref={shellRef} className={`hh-workspace-shell hh-edit-steps ${adding ? `is-adding is-step-${step}` : ''} ${inspectorOpen && hasInspector ? 'has-inspector' : ''}`}><div className="hh-edit-home-columns">
        <div className="hh-edit-home-column">
          <div data-step="review"><WhatFlhFoundIntro /></div>
          <div data-step="review"><HomeSummaryCard form={form} priorities={priorities} previewSrc={currentPreviewSrc} /></div>
          <section className="hh-edit-home-card" data-step="review" aria-labelledby="property-address-heading">
            <h2 id="property-address-heading" className="hh-serif">Property address</h2>
            {apartment && <div><label className="hh-label">Property name</label><input className="hh-input" value={form.propertyName || ''} onChange={(e) => set('propertyName', e.target.value)} /></div>}
            {/* The option being considered at this community. Typed by a person only:
                a community-level lookup never proves which plan or unit (importDomain). */}
            {apartment && <div className="hh-edit-fields-grid">
              <div><label className="hh-label" htmlFor="home-floor-plan-name">Floor plan name</label><input id="home-floor-plan-name" className="hh-input" value={form.selectedFloorPlanName || ''} onChange={(e) => set('selectedFloorPlanName', e.target.value)} placeholder="Unknown" /></div>
              <div><label className="hh-label" htmlFor="home-unit-label">Unit</label><input id="home-unit-label" className="hh-input" value={form.selectedUnitLabel || ''} onChange={(e) => set('selectedUnitLabel', e.target.value)} placeholder="Unknown" /></div>
            </div>}
            <div><label className="hh-label">Address *</label><AddressAutocomplete value={form.address} onChange={(value) => set('address', value)} onSelect={(value) => set('address', value)} placeholder="123 Maple St, Ann Arbor, MI" /></div>
            <div><label className="hh-label">Original listing URL</label><input className="hh-input" type="url" value={form.listingUrl || ''} onChange={(e) => set('listingUrl', e.target.value)} placeholder="https://…" /></div>
          </section>

          <section className="hh-edit-home-card" data-step="review" aria-labelledby="home-photo-heading">
            <h2 id="home-photo-heading" className="hh-serif">Home photo</h2>
            <input ref={photoInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoFileChange} hidden />
            {currentPreviewSrc ? <div className="hh-edit-photo-frame"><HomePhoto src={currentPreviewSrc} alt="Current home" /></div> : <div className="hh-edit-photo-empty"><Upload size={22} aria-hidden="true" /><span>No photo added</span></div>}
            <div className="hh-edit-photo-actions">
              <button type="button" className="hh-btn hh-btn-ghost" onClick={() => photoInputRef.current?.click()}>{currentPreviewSrc ? 'Change photo' : 'Upload photo'}</button>
              {!photoFile && <button type="button" className="hh-btn hh-btn-ghost" onClick={() => setShowPhotoUrlInput((value) => !value)}><Link2 size={14} /> Paste by URL</button>}
              {currentPreviewSrc && <button type="button" className="hh-btn hh-btn-danger" onClick={handleRemovePhoto}>Remove</button>}
            </div>
            {!photoFile && showPhotoUrlInput && <div><label className="hh-label" htmlFor="edit-home-photo-url">Photo URL</label><input id="edit-home-photo-url" className="hh-input" type="url" value={parsePhotoUrl(form.photoUrl).source || ''} onChange={(e) => set('photoUrl', e.target.value)} /></div>}
            {photoError && <p className="hh-edit-error" role="alert">{photoError}</p>}
          </section>

          <section className="hh-edit-home-card" data-step="review" aria-labelledby="key-details-heading">
            <h2 id="key-details-heading" className="hh-serif">Key details</h2>
            <DraftConflicts review={conflictReview} />
            {snapshotAvailable && <p className="flh-provenance-legend" aria-label="Provenance key"><span className="flh-provenance is-listing">From listing</span><span className="flh-provenance is-you">Added by you</span><span className="flh-provenance is-unknown">Unknown</span></p>}
            <div className="hh-edit-fields-grid">
              <CompactField label={showsRentalFacts ? 'Monthly rent' : 'Price'} value={form.price} isCurrency onChange={(value) => set('price', value)} placeholder="Unknown" provenance={provenanceOf('price')} />
              {!showsRentalFacts && <CompactField label="Est. monthly payment" value={form.estMonthly} isCurrency onChange={(value) => set('estMonthly', value)} placeholder="Unknown" provenance={provenanceOf('estMonthly')} />}
              <CompactField label="Beds" value={form.beds} onChange={(value) => set('beds', value)} placeholder="Unknown" provenance={provenanceOf('beds')} />
              <CompactField label="Baths" value={form.baths} onChange={(value) => set('baths', value)} placeholder="Unknown" provenance={provenanceOf('baths')} />
              <CompactField label="Square footage" value={form.sqft} onChange={(value) => set('sqft', value)} placeholder="Unknown" provenance={provenanceOf('sqft')} />
              <CompactField label="Lot size (acres)" value={form.lotSize} onChange={(value) => set('lotSize', value)} placeholder="Unknown" provenance={provenanceOf('lotSize')} />
              <CompactField label="Year built" value={form.yearBuilt} onChange={(value) => set('yearBuilt', value)} placeholder="Unknown" provenance={provenanceOf('yearBuilt')} />
              <CompactField label="Garage spaces" value={form.garageSpaces} onChange={(value) => set('garageSpaces', value)} placeholder="Unknown · 0 = none" provenance={provenanceOf('garageSpaces')} />
            </div>
            <p className="flh-unknown-helper"><ShieldCheck size={14} aria-hidden="true" /> Unknown is neutral. Leave a field alone when the listing doesn’t support a reliable answer.</p>
          </section>
        </div>

        <div className="hh-edit-home-column">
          {factReview?.suggestions.length > 0 && <div data-step="review"><HomeFactReview review={factReview} /></div>}
          <section className="hh-edit-home-card" data-step="review" aria-labelledby="home-details-heading">
            <h2 id="home-details-heading" className="hh-serif">Home details</h2>
            <div className="hh-edit-fields-grid">
              <BasementDescriptionField form={form} set={set} />
              <CompactField label="School details" value={form.schoolsNotes} onChange={(value) => set('schoolsNotes', value)} placeholder="Unknown" />
              {MULTISELECT_CATEGORIES.filter((definition) => sharedFactAwareness[definition.key]?.eligibleForSharedFactCapture).map((definition) => <StructuredFactChips key={definition.key} definition={definition} value={form[definition.key]} onChange={(value) => set(definition.key, value)} coBuyerOnly={sharedFactAwareness[definition.key]?.coBuyerOnly} />)}
              {SINGLESELECT_CATEGORIES.filter((definition) => sharedFactAwareness[definition.key]?.eligibleForSharedFactCapture).map((definition) => <div key={definition.key}><label className="hh-label">{definition.title}</label><select className="hh-input" value={form[definition.key] || ''} onChange={(e) => set(definition.key, e.target.value)}><option value="">Unknown / not specified</option>{definition.options.filter((option) => option !== 'No Preference').map((option) => <option key={option}>{option}</option>)}</select></div>)}
            </div>
          </section>

          <section className="hh-edit-home-card" data-step="match" aria-labelledby="personalized-matches-heading">
            <div className="hh-edit-heading-row"><h2 id="personalized-matches-heading" className="hh-serif">Personalized Match</h2><span>{criteria.length} applicable</span></div>
            <p className="hh-edit-context">Confirm what’s true for this {vocabulary.singularLower}. Priority levels come from {hub.name}. Unknown is never treated as No — it won’t count against this {vocabulary.singularLower}.</p>
            <ListingAnswerReview review={answerReview} />
            {shownCriteria.length ? <div className="hh-edit-criteria">{shownCriteria.map((item) => {
              const key = `${item.categoryKey}:${item.label}`;
              const value = answerOf(key);
              const resolved = resolutionOf(key);
              const fromFacts = resolved.source === 'home_facts';
              return <div className="hh-edit-criterion" key={key}><div><b>{criterionDisplayLabel(item.categoryKey, item.label)}</b><span className={`flh-tier-label is-${item.tier}`}>{priorityLabel(item)}</span>{fromFacts ? <span className="flh-provenance is-facts">From Home Facts: {resolved.value === true ? 'Yes' : 'No'}</span> : value === undefined && <span className="flh-provenance is-unknown">Not confirmed</span>}</div><div className="hh-edit-tristate" role="group" aria-label={`${criterionDisplayLabel(item.categoryKey, item.label)} property fact`}>
                {[['yes', 'Yes', true], ['no', 'No', 'no'], ['unknown', 'Unknown', undefined]].map(([id, text, next]) => { const label = id === 'unknown' && resolved.fact !== undefined ? 'Home Facts' : text; const selected = next === undefined ? value === undefined : value === next; return <button type="button" key={id} className={`hh-chip is-${id} ${selected ? 'on' : ''}`} aria-pressed={selected} onClick={() => setAnswer(item, next)}>{label}</button>; })}
              </div></div>;
            })}</div> : <p className="hh-edit-empty">No Match criteria are configured for this search.</p>}
            {criteria.length > 6 && <button type="button" className="hh-btn hh-btn-ghost hh-edit-disclosure" aria-expanded={allCriteriaOpen} onClick={() => setAllCriteriaOpen((value) => !value)}>{allCriteriaOpen ? 'Show prioritized criteria' : 'View all Match criteria'}</button>}
            <p className="flh-basics-note">Search Basics — budget, beds, baths, size, home type, layout, and condition — live in <Link href={hub.href}>{hub.name}</Link>; they aren’t re-weighted here.</p>
          </section>

          {/* Pros, cons, and notes are stored on the shared home (see SHARED_FIELDS in
              collaboration.js), so they are labeled truthfully: private to you in a
              solo search, visible to everyone in a shared one. Your Yes/No/Unknown
              answers above are the part that stays yours. */}
          {!adding && <section className="hh-edit-home-card" data-step="match" aria-labelledby="shared-notes-heading">
            <h2 id="shared-notes-heading" className="hh-serif">{isCollaborative ? 'Shared notes' : 'Your perspective'}</h2>
            <p className="hh-edit-context">{isCollaborative ? 'Pros, cons, and notes are visible to everyone in this search.' : 'Your impressions — not verified property facts.'}{isCollaborative && ' Your Yes / No / Unknown answers and Match stay your own.'}</p>
            <NoteListFields form={form} set={set} idPrefix="edit-home" />
          </section>}
          {matchPerspectives.length > 0 && form.address.trim() && <section className="hh-edit-home-card hh-suggestion-match-preview" data-step="match" aria-label="Buyer Match preview"><h2 className="hh-serif">How this lines up</h2><p>Based only on currently known property facts. Unknown details are not counted as misses.</p>{matchPerspectives.map((perspective) => { const match = computeMatch(form, perspective.priorities); return <div key={perspective.userId}><b>{perspective.name}</b><span>{match?.pct == null ? 'Match needs more known facts' : `${match.pct}% Match`}</span><small>{match?.allSelected?.filter((item) => !item.evaluated).slice(0, 3).map((item) => `${item.label} — Unknown`).join(' · ')}</small></div>; })}</section>}
        </div>
      </div>

      {inspectorOpen && hasInspector && <div className="hh-workspace-inspector" data-step="review"><button type="button" className="hh-btn hh-btn-ghost hh-inspector-close" onClick={() => setInspectorOpen(false)} aria-label="Close listing details"><X size={16} /></button><WhatFlhFound panelRef={inspectorRef} result={inspectorResult} listingUrl={form.listingUrl} /></div>}</div>
      {saveErrorMsg && <div className="hh-edit-save-error" role="alert">{saveErrorMsg}</div>}
      {notice}
      <footer className={`hh-edit-home-footer hh-edit-steps-footer ${adding ? `is-adding is-step-${step}` : ''}`}>
        {adding && step === 'match'
          ? <button type="button" className="hh-btn hh-btn-ghost flh-step-back" onClick={() => goToStep('review')}><ChevronLeft size={16} aria-hidden="true" /> Back</button>
          : <button type="button" className="hh-btn hh-btn-ghost" onClick={onClose}>Cancel</button>}
        {adding && <button type="button" className="hh-btn flh-step-next" onClick={() => goToStep('match')} disabled={!form.address.trim()}>Review Match <ArrowRight size={15} aria-hidden="true" /></button>}
        <button type="button" className="hh-btn flh-step-save" onClick={submit} disabled={!form.address.trim() || saving}>{saving ? 'Saving…' : mode === 'add' ? 'Save home' : 'Save changes'}</button>
      </footer>
    </div>
  </div>;
}

// Suggested Match answers from pasted listing text (listingTextAnswers.js). Each
// shows the sentence it came from; only Confirm writes this buyer's own answer,
// and Leave Unknown (or doing nothing) writes nothing.
function ListingAnswerReview({ review }) {
  if (!review?.suggestions.length) return null;
  const { suggestions, decisions, onConfirm, onDismiss, onUndo, isCollaborative } = review;
  return <section className="flh-answer-review" aria-labelledby="flh-answer-review-title">
    <h3 id="flh-answer-review-title">Possible answers from the listing</h3>
    <p>These are for your Match only. Nothing changes until you confirm, and anything you skip stays Unknown.{isCollaborative ? ' Your answers stay your own.' : ''}</p>
    <ul>{suggestions.map((suggestion) => {
      const label = criterionDisplayLabel(suggestion.categoryKey, suggestion.label);
      const answer = suggestion.answer === true ? 'Yes' : 'No';
      const confirmed = decisions[suggestion.id] === 'confirmed';
      return <li key={suggestion.id} className={confirmed ? 'is-confirmed' : ''}>
        <div className="flh-answer-review-head"><b>{label}</b><span className={`flh-answer-chip is-${suggestion.answer === true ? 'yes' : 'no'}`}>Listing suggests {answer}</span></div>
        <blockquote><span>“{suggestion.evidence}”</span><cite>From the listing text you pasted</cite></blockquote>
        {/* New text that says otherwise is information only: a confirmed answer stays the buyer's. */}
        {confirmed && suggestion.newer && <p className="flh-answer-newer" role="note">The text you pasted since suggests <b>{suggestion.newer.answer === true ? 'Yes' : 'No'}</b>: “{suggestion.newer.evidence}” Your answer stays <b>{answer}</b> until you change it.</p>}
        <div className="flh-answer-review-actions">
          {confirmed
            ? <><span className="flh-answer-confirmed" role="status"><Check size={13} aria-hidden="true" /> Your answer: {answer}</span><button type="button" className="hh-btn hh-btn-ghost" onClick={() => onUndo(suggestion)}>Undo</button></>
            : <><button type="button" className="hh-btn" onClick={() => onConfirm(suggestion)} aria-label={`Confirm ${label}: ${answer}`}>Confirm {answer}</button><button type="button" className="hh-btn hh-btn-ghost" onClick={() => onDismiss(suggestion)} aria-label={`Leave ${label} Unknown`}>Leave Unknown</button></>}
        </div>
      </li>;
    })}</ul>
  </section>;
}

// Shared Home Facts suggested from pasted listing text (listingTextHomeFacts.js),
// as ONE checklist (Add Home V3, phase 2). Each row is a field and its proposed
// value; the listing's own sentence is one tap away (Why?). Explicit facts start
// checked; a named school and an HOA fee converted from a yearly or quarterly
// amount start unchecked. Add N facts writes the checked ones into EMPTY fields
// only (applyHomeFactSuggestion); unchecked ones stay Unknown. Added facts can
// be undone one by one. Where the text disagrees with the home, or with itself,
// a read-only note says so and nothing changes. Nothing saves until Save.
// Package 5b: two sources disagree on a basic. Nothing is preselected; until
// the buyer keeps one, an empty field stays Unknown and a value already there
// (theirs) stays. Uses the shared Design Foundation.
const CONFLICT_SOURCE_LABELS = { property_record: 'Property record', pasted_text: 'Listing you pasted' };
function conflictValueText(field, value, rental = false) {
  if (field === 'price') return `${formatCurrencyDisplay(value)}${rental ? '/mo' : ''}`;
  if (field === 'sqft') return `${Number(String(value).replace(/[,\s]/g, '')).toLocaleString('en-US')} sq ft`;
  if (field === 'lotSize') return /[a-z]/i.test(String(value)) ? String(value) : `${value} acres`;
  if (field === 'daysOnMarket') return `${value} days`;
  return String(value);
}
function DraftConflicts({ review }) {
  if (!review?.conflicts.length && !review?.dismissed?.length) return null;
  return <div className="flh-foundation flh-draft-conflicts" data-testid="draft-conflicts">
    {review.conflicts.map((conflict) => <div key={conflict.field} className="flh-draft-conflict">
      <ConflictChoice
        label={conflict.label}
        keepLabel="Keep this one"
        skipLabel="Decide later"
        options={conflict.options.map((option) => ({
          key: option.key,
          source: <EvidenceBadge source={CONFLICT_SOURCE_LABELS[option.source]} date={option.source === 'pasted_text' ? review.capturedAt : review.lookedUpAt} />,
          value: conflictValueText(conflict.field, option.value, review.rental),
        }))}
        onKeep={(key) => { const option = conflict.options.find((item) => item.key === key); if (option) review.onKeep(conflict.field, option.value); }}
        onSkip={() => review.onLater(conflict.field)}
        lead={conflict.state === 'kept'
          ? `These say different things. Your value, ${conflictValueText(conflict.field, conflict.current, review.rental)}, stays until you choose.`
          : 'These say different things. Choose one to keep, or decide later. Until then it stays Unknown.'}
      />
      {review.onDismiss && <Button variant="quiet" onClick={() => review.onDismiss(conflict)} aria-label={`Dismiss: which ${conflict.label} is right`}>Dismiss suggestion</Button>}
    </div>)}
    {review.dismissed?.length > 0 && <section className="flh-cq-group" data-group="dismissed" aria-label={`Dismissed (${review.dismissed.length})`}>
      <p className="flh-cq-dismissed-head">Dismissed ({review.dismissed.length})</p>
      <p className="flh-cq-note">Only you see these, and only on this device once the home is saved. Each stays Unknown.</p>
      <ul className="flh-cq-list flh-cq-dismissed">{review.dismissed.map((conflict) => <li key={conflict.field} className="flh-cq-dismissed-item">
        <span className="flh-cq-dismissed-title">Sources disagree on {conflict.label}</span>
        <small className="flh-cq-dismissed-label">{DISMISSED_ON_DEVICE_LABEL}</small>
        <Button variant="quiet" onClick={() => review.onUndoDismiss(conflict)} aria-label={`Undo dismiss: ${conflict.label}`}>Undo</Button>
      </li>)}</ul>
    </section>}
  </div>;
}

function HomeFactReview({ review }) {
  if (!review || (!review.suggestions.length && !review.disagreements?.length)) return null;
  const { suggestions, decisions, isSelected, onToggle, onAddSelected, onUndo, isCollaborative, alsoAnswers = () => [], disagreements = [] } = review;
  const added = suggestions.filter((suggestion) => decisions[suggestion.id] === 'used');
  const pending = suggestions.filter((suggestion) => decisions[suggestion.id] !== 'used');
  const chosen = pending.filter(isSelected);
  return <section className="flh-fact-review flh-fact-checklist" aria-labelledby="flh-fact-review-title">
    <div className="flh-fact-review-heading">
      <h3 id="flh-fact-review-title">Home Facts from the listing</h3>
      {pending.length > 0 && <span className="flh-fact-count">{chosen.length} of {pending.length} selected</span>}
    </div>
    {pending.length > 0 && <>
      <p>{isCollaborative ? 'These describe the home for everyone in this search. ' : ''}Uncheck anything that isn’t right. Anything left unchecked stays Unknown, and you can change any of it later in Home Facts.</p>
      <FactChecklistRows suggestions={pending} isSelected={isSelected} onToggle={onToggle} note={(suggestion) => {
        const answers = alsoAnswers(suggestion);
        return answers.length > 0 && <small className="flh-fact-note">Also answers your Match: <b>{answers.join(', ')}</b>. Unchecked, it stays Unknown, and you can still answer {answers.length === 1 ? 'it' : 'them'} for yourself.</small>;
      }} />
      <AddFactsButton chosen={chosen} onAdd={onAddSelected} />
    </>}
    {added.length > 0 && <div className="flh-fact-added" role="status">
      <strong><Check size={14} aria-hidden="true" /> {added.length} added to Home Facts</strong>
      <ul>{added.map((suggestion) => <li key={suggestion.id}><span>{suggestion.label}: <b>{suggestion.display}</b></span><button type="button" className="hh-btn hh-btn-ghost" onClick={() => onUndo(suggestion)} aria-label={`Undo ${suggestion.label}`}>Undo</button></li>)}</ul>
    </div>}
    {disagreements.length > 0 && <div className="flh-fact-disagree">
      <strong>Not changed</strong>
      <ul>{disagreements.map((item) => <li key={`${item.field}-${item.kind}`}>
        {item.kind === 'differs' ? <>{item.label}: the listing says <b>{item.listing}</b>; this home has <b>{item.current}</b>. Kept as is.</>
          : item.kind === 'contradicts' ? <>{item.label}: the listing says <b>{item.listing}</b>, which doesn’t fit the rest of this home’s basement details. Left Unknown.</>
            : <>{item.label}: the listing text says this more than one way. Left Unknown.</>}
      </li>)}</ul>
    </div>}
  </section>;
}

// The optional "paste more from the listing" area, offered once a lookup has
// run, whether it found the home or not. Never required to add a home.
function ListingDetailsPaste({ paste }) {
  return <section className="flh-listing-paste" aria-labelledby="flh-listing-paste-title">
    <div className="flh-listing-paste-heading"><span aria-hidden="true"><ClipboardPaste size={18} /></span><h3 id="flh-listing-paste-title">Add more from the listing</h3><span className="flh-optional-tag">Optional</span></div>
    <p id="flh-listing-paste-help">Copy the listing description or property features and paste them here. We’ll fill in what we can. School details work too.</p>
    <label className="sr-only" htmlFor="flh-listing-paste-text">Listing description or features</label>
    <textarea id="flh-listing-paste-text" className="hh-textarea" rows={3} value={paste.text} onChange={(event) => paste.setText(event.target.value)} aria-describedby="flh-listing-paste-help" placeholder="Paste listing details (optional)" />
    <div className="flh-listing-paste-actions"><button type="button" className="hh-btn hh-btn-ghost" onClick={paste.onRun} disabled={!paste.text.trim()}><Sparkles size={15} aria-hidden="true" /> Fill in details</button></div>
    {paste.message && <p className="flh-listing-paste-status" role="status">{paste.message}</p>}
  </section>;
}

// What pasted listing text produced: details filled into empty fields, and
// answers waiting for the buyer's review.
// `cleared` names answers confirmed from earlier text that the new text no
// longer supports; they went back to Unknown and the buyer is told so.
// `mentioned` counts what the text says that isn't new here (a fact this home
// already has differently, a personal answer left for the Match view), so an
// otherwise empty result never claims the text said nothing.
function pastedTextMessage(details, answers, cleared = [], facts = 0, mentioned = 0) {
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const reset = cleared.length ? `${cleared.join(', ')} ${cleared.length === 1 ? 'is' : 'are'} back to Unknown — the new text doesn’t support what you used earlier.` : '';
  if (!details && !answers && !facts && mentioned) return [reset, 'Nothing new to add from that text. What it mentions is noted below, and anything you already added is kept.'].filter(Boolean).join(' ');
  if (!details && !answers && !facts) return [reset, 'We didn’t find details we could use in that text. Anything not stated stays Unknown, and you can still add the home.'].filter(Boolean).join(' ');
  const filled = details ? `Filled in ${plural(details, 'detail')} from what you pasted — double-check before saving.` : '';
  const review = [facts && plural(facts, 'Home Fact'), answers && plural(answers, 'possible answer')].filter(Boolean).join(' and ');
  return [reset, filled, review && `${review} to review below.`].filter(Boolean).join(' ');
}

// Why a lookup came back empty-handed, in the buyer's terms. Never a status code.
const LOOKUP_FAILURE_NOTES = {
  rate_limited: 'Property lookups are busy right now. Add the address and fill in the rest on Home Facts, or try again in a few minutes.',
  timeout: 'The property lookup took too long. Add the address and fill in the rest on Home Facts, or try again in a moment.',
  invalid_address: 'We couldn’t look up that address. Check it, or add it here and fill in the rest on Home Facts.',
  unavailable: 'We couldn’t reach the listing details right now. Add the address and fill in the rest on Home Facts.',
  // Phase 4 safeguards: no request was made; the buyer can still add the home.
  user_limit: 'You’ve looked up a lot of addresses in a short time. Add this home by its address now, and try a lookup again in a few minutes.',
  session_limit: 'That’s a lot of lookups for one Add Home. Add this home by its address, or close Add Home and start again to look up more.',
  cooldown: 'Property lookups are busy right now. Add the address and fill in the rest on Home Facts, or try again in a minute.',
  // Package 5d: no request was made for these either.
  unclear_address: 'Add the full address (street number and name, city and state or ZIP) to look it up, or add this home by its address now.',
  budget: 'Property lookups are paused right now. Add this home by its address now and fill in the rest on Home Facts.',
};
// Package 5d (spec §5.4): the lookup found no current listing (none on file,
// or only history: Inactive, or not seen for over a week).
// Package 5d review (§5.4): a stale Active listing reads as no longer listed.
const listingStatusNow = (listing) => (listing?.status === 'active' && listing.stale ? 'inactive' : listing?.status);
const NO_CURRENT_LISTING = 'There’s no current listing on file for this address.';
// One half of the lookup failed; the other half is shown as found.
const PARTIAL_NOTES = {
  listing_unavailable: 'Current listing details weren’t available right now, so price and listing status are left for you to add.',
  property_unavailable: 'Property records weren’t available right now, so some details may be missing.',
};

// Personal Match answers the pasted text points to, left for the buyer's own
// Match view (Add Home V3, phase 2): nothing is answered here, and they come
// back after saving from the saved listing snapshot (savedListingAnswers), so
// the text never has to be pasted again. Each buyer sees only their own.
function DeferredAnswersNote({ answers, vocabulary }) {
  if (!answers.length) return null;
  const names = answers.map((item) => criterionDisplayLabel(item.categoryKey, item.label));
  return <p className="flh-deferred-answers" role="note">
    <ListChecks size={15} aria-hidden="true" />
    <span>The listing also mentions <b>{names.join(', ')}</b>. That’s for your own Match, so nothing is answered here: after you save, {answers.length === 1 ? 'it waits' : 'they wait'} in this {vocabulary.singularLower}’s Match view for your Yes or No.</span>
  </p>;
}

// The found-home photo: the photo the home already has, or a calm placeholder,
// with an optional Add photo right on it. A chosen file is only staged (the
// same staged-until-Save upload as the editor, same bucket and limits); FLH
// never fetches or hotlinks a listing site's images.
function FoundHomePhoto({ src, photo }) {
  return <div className={`flh-found-photo ${src ? 'has-photo' : 'is-placeholder'}`}>
    {src ? <HomePhoto src={src} alt="" /> : <span className="flh-found-placeholder" aria-hidden="true"><House size={30} /></span>}
    <div className="flh-found-photo-actions">
      <input ref={photo.inputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={photo.onChange} hidden />
      <button type="button" className="flh-found-photo-btn" onClick={() => photo.inputRef.current?.click()}><Camera size={14} aria-hidden="true" /> {src ? 'Change photo' : 'Add photo'}</button>
      {photo.staged && <button type="button" className="flh-found-photo-btn is-quiet" onClick={photo.onRemove}>Remove</button>}
    </div>
  </div>;
}

// The one Add Home step for a home (not an apartment): the found home, one
// Save Home action, then everything optional below it. Save Home runs the
// single submit() (its synchronous double-save guard and partial-write
// recovery included) and needs nothing but an address: no paste, no Home
// Facts review, no Match answers, no notes, no photo. When the lookup found
// nothing, the same card asks only for the address.
function ImportFoundCard({ form, set, importResult, lookupResult = null, importPhase, importErrorMsg, priorities, vocabulary, saving, saveErrorMsg, onAdd, factReview, deferredAnswers = [], paste, photo, notice = null, conflictReview = null, noCurrentListing = false }) {
  const found = importPhase === 'success' && !!importResult;
  const { line1, line2 } = splitAddressLines(form.address);
  // "Came with it" counts what the lookup returned; pasted text is reviewed below.
  const count = found ? importedDetailCount(lookupResult || importResult) : 0;
  const facts = foundHomeEssentials(form);
  const note = importPhase === 'error' ? importErrorMsg || LOOKUP_FAILURE_NOTES.unavailable
      : importPhase === 'empty' && form.listingUrl ? 'We couldn’t find listing details for that link. Add the address and save it — you can fill in the rest later.'
        : 'Add the address and save it. You can fill in everything else later.';
  // Shared facts still waiting in the checklist (personal answers wait for the Match view).
  const pending = factReview ? factReview.suggestions.filter((item) => factReview.decisions[item.id] !== 'used').length : 0;
  // Folded unless the buyer already pasted text (the "No link?" path, before a
  // card existed): then what they just asked for stays in view, still below Save Home.
  const [moreOpen, setMoreOpen] = useState(() => !!paste.text.trim());
  // §5.4: "Paste the listing" opens the paste area and puts the cursor in it.
  const openPaste = () => { setMoreOpen(true); requestAnimationFrame(() => document.getElementById('flh-listing-paste-text')?.focus()); };
  const noListing = noCurrentListing && <div className="flh-no-listing" role="status">
    <p>{NO_CURRENT_LISTING} Price and listing status stay Unknown unless you add them.</p>
    <button type="button" className="hh-btn hh-btn-ghost" onClick={openPaste}><ClipboardPaste size={15} aria-hidden="true" /> Paste the listing</button>
  </div>;
  return <section className="flh-found" aria-labelledby="found-home-title">
    {found ? <>
      <div className="flh-found-card">
        <FoundHomePhoto src={photo.src} photo={photo} />
        <div className="flh-found-copy">
          <span className="flh-found-badge"><Check size={13} aria-hidden="true" /> We found your {vocabulary.singularLower}</span>
          <h2 id="found-home-title" className="hh-serif">{line1 || form.address}</h2>
          {line2 && <p className="flh-found-locality"><MapPin size={13} aria-hidden="true" /> {line2}</p>}
          {/* The current listing's type, when it is not a standard sale (phase 3), beside the
              listing's price and attributed to the listing (phase 6): "Listed as New
              Construction" says what the listing claims, not what FLH checked. */}
          <div className="flh-found-price-row">
            <strong className="flh-found-price">{foundHomePriceLine(form, priorities.searchType, listingStatusNow(importResult.listing))}</strong>
            {listingStatusNow(importResult.listing) === 'active' && ['New Construction', 'Foreclosure', 'Short Sale'].includes(importResult.listing?.listingType) && <span className="flh-found-type">Listed as {importResult.listing.listingType}</span>}
          </div>
          {facts.length > 0 && <ul className="flh-found-facts">{facts.map((fact) => <li key={fact}>{fact}</li>)}</ul>}
          {count > 0 && <p className="flh-found-count"><Sparkles size={13} aria-hidden="true" /> {foundDetailsLine(count, vocabulary.singularLower)}</p>}
        </div>
      </div>
      {PARTIAL_NOTES[importResult.partial] && <p className="flh-found-status" role="status">{PARTIAL_NOTES[importResult.partial]}</p>}
      {noListing}
    </> : <div className="flh-found-address">
      <h2 id="found-home-title" className="hh-serif">Where is this {vocabulary.singularLower}?</h2>
      <p>{note}</p>
      <label className="hh-label" htmlFor="found-home-address">Address</label>
      <AddressAutocomplete id="found-home-address" value={form.address} onChange={(value) => set('address', value)} onSelect={(value) => set('address', value)} placeholder="123 Maple St, Ann Arbor, MI" />
      <div className="flh-found-address-photo"><FoundHomePhoto src={photo.src} photo={photo} /></div>
      {noListing}
    </div>}
    {photo.error && <p className="hh-edit-error" role="alert">{photo.error}</p>}
    {saveErrorMsg && <div className="hh-edit-save-error" role="alert">{saveErrorMsg}</div>}
    {notice}
    <DraftConflicts review={conflictReview} />
    <div className="flh-found-actions">
      <button type="button" className="hh-btn flh-found-add" onClick={onAdd} disabled={saving || !form.address.trim()}><Check size={17} aria-hidden="true" /> {saving ? 'Saving…' : 'Save Home'}</button>
      <p className="flh-found-status">Saves it to My Homes. Everything below is optional — now or later.</p>
    </div>
    {/* Optional, below Save Home and collapsed: the Smart Paste area with its
        reviews. Personal evaluation comes after saving. */}
    <div className="flh-found-optional">
      <details className="hh-details flh-found-more" open={moreOpen} onToggle={(event) => setMoreOpen(event.currentTarget.open)}>
        <summary><ClipboardPaste size={16} aria-hidden="true" /> Add more from the listing <span>Optional{pending ? ` · ${pending} to review` : ''}</span><ChevronDown className="hh-accordion-chevron" size={18} aria-hidden="true" /></summary>
        <ListingDetailsPaste paste={paste} />
        <HomeFactReview review={factReview} />
        <DeferredAnswersNote answers={deferredAnswers} vocabulary={vocabulary} />
      </details>
      <p className="flh-source-note">After saving, add pros and cons in Home Detail as you get to know the home.</p>
    </div>
  </section>;
}

// A Find for a different property while the draft holds the buyer's own
// content: one plain question, before anything is cleared. Nothing FLH found
// for the previous property, and no listing text pasted for it, ever carries
// over. What the buyer entered themselves (issue #162) can: "Bring them
// along" keeps it, named on the new draft; Start fresh drops it; Keep leaves
// the draft exactly as it is.
function SwitchPropertyConfirm({ pending, vocabulary, onBringAlong, onStartFresh, onKeep }) {
  const headingRef = useRef(null);
  useEffect(() => { headingRef.current?.focus(); }, [pending]);
  const from = splitAddressLines(pending.from).line1 || pending.from;
  const to = isLikelyListingUrl(pending.to) ? 'That link' : (splitAddressLines(pending.to).line1 || pending.to);
  const own = pending.content.filter((kind) => kind !== 'listing');
  const pasted = pending.content.includes('listing');
  if (!own.length) return <section className="flh-switch-confirm" aria-labelledby="flh-switch-title">
    <h2 id="flh-switch-title" ref={headingRef} tabIndex={-1}>Start fresh for a different {vocabulary.singularLower}?</h2>
    <p>{to} is a different {vocabulary.singularLower} from {from}. Your {draftContentPhrase(pending.content)} for {from} won’t carry over.</p>
    <div className="flh-switch-actions">
      <button type="button" className="hh-btn" onClick={onStartFresh}>Start fresh</button>
      <button type="button" className="hh-btn hh-btn-ghost" onClick={onKeep}>Keep {from}</button>
    </div>
  </section>;
  return <section className="flh-switch-confirm" aria-labelledby="flh-switch-title">
    <h2 id="flh-switch-title" ref={headingRef} tabIndex={-1}>Switch to a different {vocabulary.singularLower}?</h2>
    <p>{to} is a different {vocabulary.singularLower} from {from}. Nothing FLH found for {from} carries over{pasted ? ', and neither do the listing details you pasted' : ''}. Your {draftContentPhrase(own)} can come along, or you can start fresh.</p>
    <div className="flh-switch-actions">
      <button type="button" className="hh-btn" onClick={onBringAlong}>Bring them along</button>
      <button type="button" className="hh-btn hh-btn-ghost" onClick={onStartFresh}>Start fresh</button>
      <button type="button" className="hh-btn hh-btn-ghost" onClick={onKeep}>Keep {from}</button>
    </div>
  </section>;
}

// After "Bring them along" (issue #162): every value the buyer brought from the
// previous property, by name, until they save, change or remove it. Where this
// home's own lookup says something else, both are shown; the buyer's value
// stays (imports never overwrite a person's value).
function CarriedNotice({ carried, form, photoStaged, lookupFields, vocabulary, onRemove }) {
  const held = carriedStillHeld(form, carried.kept);
  const photo = carried.photoStaged && photoStaged;
  if (!held.length && !photo) return null;
  const items = [
    ...(photo ? [{ key: 'staged-photo', text: 'Photo' }] : []),
    ...held.map((entry) => {
      const value = carriedValueText(entry.field, entry.value);
      const listing = lookupFields?.[entry.field];
      const listingText = listing === null || listing === undefined || listing === '' ? '' : carriedValueText(entry.field, listing);
      return { key: entry.field, text: `${carriedLabel(entry.field)}${value ? `: ${value}` : ''}`, note: listingText && listingText !== value ? `This ${vocabulary.singularLower}’s lookup says ${listingText}` : '' };
    }),
  ];
  return <section className="flh-carried-note" role="status" aria-labelledby="flh-carried-title">
    <h2 id="flh-carried-title">Kept from {carried.from}</h2>
    <p>Nothing FLH found for {carried.from} carried over. You entered these there, so they may describe {carried.from}, not this {vocabulary.singularLower}. Check them before you save.</p>
    <ul>{items.map((item) => <li key={item.key}>{item.text}{item.note && <small>{item.note}</small>}</li>)}</ul>
    <button type="button" className="hh-btn hh-btn-ghost" onClick={onRemove}>Remove them</button>
  </section>;
}

// Save held (issue #162): the address was changed after the lookup, so the
// details that lookup filled may describe another property. They are removed,
// or kept knowingly; either way that property's snapshot and map point are
// never saved on this one.
function StaleLookupNotice({ from, lookedUp = false, count = 0, answers = 0, link = '', vocabulary, onRemove, onKeep }) {
  const headingRef = useRef(null);
  const sectionRef = useRef(null);
  // The whole notice, answers included, comes into view (the desktop editor
  // scrolls as one page); focus goes to its heading.
  useEffect(() => { headingRef.current?.focus({ preventScroll: true }); sectionRef.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
  const short = (address) => splitAddressLines(address).line1 || address;
  const name = short(from);
  const home = vocabulary.singularLower;
  const answerNote = answers > 0 ? ` (${answers === 1 ? '1 Match answer' : `${answers} Match answers`} among them)` : '';
  const linkNote = link ? `The listing link is for ${short(link)}, so it won’t be saved with this ${home}.` : '';
  // Only the link is left: it is not saved here, and nothing else is asked.
  if (count === 0) return <section ref={sectionRef} className="flh-switch-confirm flh-stale-lookup" role="alert" aria-labelledby="flh-stale-title">
    <h2 id="flh-stale-title" ref={headingRef} tabIndex={-1}>This isn’t the address in the listing link</h2>
    <p>{linkNote} To keep it, change the address back to {short(link)}.</p>
    <div className="flh-switch-actions"><button type="button" className="hh-btn" onClick={onKeep}>Save without the link</button></div>
  </section>;
  return <section ref={sectionRef} className="flh-switch-confirm flh-stale-lookup" role="alert" aria-labelledby="flh-stale-title">
    <h2 id="flh-stale-title" ref={headingRef} tabIndex={-1}>{lookedUp ? 'This isn’t the address FLH looked up' : 'This isn’t the address of the listing you pasted'}</h2>
    <p>{lookedUp ? `FLH looked up ${name}.` : `The listing details you pasted are for ${name}.`} {count === 1 ? '1 detail' : `${count} details`} {lookedUp ? 'it found there' : 'from them'} {count === 1 ? 'is' : 'are'} still filled in{answerNote} and may not describe this {home}.{linkNote ? ` ${linkNote}` : ''}</p>
    <div className="flh-switch-actions">
      <button type="button" className="hh-btn" onClick={onRemove}>Remove details from {name}</button>
      <button type="button" className="hh-btn hh-btn-ghost" onClick={onKeep}>Keep them and save</button>
    </div>
  </section>;
}

// After Save Home: an unmistakable "it's saved", then the buyer chooses where
// to go — back to My Homes, or into the saved home's overview. Nothing else is
// asked. A photo whose optional upload failed is reported here; the home and
// everything else were saved.
function SavedHomeView({ summary, vocabulary, isCollaborative, onBackToHomes, onOpenHome, dialogRef, noPrioritiesYet = false }) {
  const hub = useSearchHub();
  const headingRef = useRef(null);
  useEffect(() => { headingRef.current?.focus(); }, []);
  return <div className="hh-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onBackToHomes()}>
    <div ref={dialogRef} className="hh-modal hh-corner hh-add-home-modal hh-add-home-discovery flh-saved" role="dialog" aria-modal="true" aria-labelledby="flh-saved-title">
      <button type="button" className="hh-btn hh-btn-ghost hh-edit-home-close" onClick={onBackToHomes} aria-label="Close"><X size={18} /></button>
      <div className="flh-saved-hero">
        <span className="flh-saved-check" aria-hidden="true"><Check size={26} strokeWidth={2.6} /></span>
        <h1 ref={headingRef} id="flh-saved-title" className="hh-serif" tabIndex={-1}>Saved to My Homes</h1>
        <p role="status">{summary.line1} is now in My Homes{isCollaborative ? ', shared with everyone in this search' : ''}.</p>
      </div>
      <div className="flh-saved-card">
        <div className="flh-saved-photo">{summary.photoUrl ? <HomePhoto src={summary.photoUrl} alt="" /> : <House size={24} aria-hidden="true" />}</div>
        <div className="flh-saved-copy">
          <b>{summary.line1}</b>
          {summary.line2 && <span>{summary.line2}</span>}
          <strong>{summary.price}</strong>
          {summary.facts.length > 0 && <small>{summary.facts.join(' · ')}</small>}
        </div>
      </div>
      {summary.photoFailed && <p className="flh-saved-photo-note" role="alert">The photo didn’t upload, so the {vocabulary.singularLower} was saved without it. You can add a photo from its overview.</p>}
      <div className="flh-saved-actions">
        <button type="button" className="hh-btn flh-saved-back" onClick={onBackToHomes}>Back to My Homes</button>
        <button type="button" className="hh-btn hh-btn-ghost flh-saved-open" onClick={onOpenHome}>View {vocabulary.singularLower} <ArrowRight size={15} aria-hidden="true" /></button>
      </div>
      {/* Milestone 4 (FLH_ONBOARDING_V3 only): someone who skipped priorities
          has none for a home to "fit" yet — say what the Match needs, without
          asking for anything now. Otherwise the line is unchanged. */}
      {noPrioritiesYet
        ? <p className="flh-saved-hint">Next, when you’re ready: View {vocabulary.singularLower} shows what FLH found. Your Match starts once you tell FLH what matters—anytime, in {hub.name}. Nothing else is required.</p>
        : <p className="flh-saved-hint">Next, when you’re ready: View {vocabulary.singularLower} shows what FLH found and how it fits your priorities. Nothing else is required.</p>}
    </div>
  </div>;
}

export default function HomeModal({ initial, priorities, sharedFactAwareness = {}, isCollaborative = false, onSave, onClose, userId, onWantToTour, onArchiveRequest, presentation = 'modal', autoFindOnMount = false, matchPerspectives = [], saveLabel = null, existingHomes = [], importLanding = false, personalAnswers = true, onOpenSavedHome = null }) {
  const [form, setForm] = useState(initial);
  const guidedPriorities = useFeatureFlag('guidedPriorities');
  const vocabulary = homeVocabulary(priorities);
  const [pasteText, setPasteText] = useState('');
  const [parseMsg, setParseMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  // Find-a-home flow: one input that accepts a listing URL or a plain address.
  const [findInput, setFindInput] = useState(initial.listingUrl || initial.address || '');
  const [importPhase, setImportPhase] = useState('idle'); // idle | identity | loading | success | text-success | empty | error
  const [importResult, setImportResult] = useState(null); // { fields, searchedAddress }
  const [acceptedSuggestionIds, setAcceptedSuggestionIds] = useState([]);
  // Suggested Match answers from pasted text, and what this buyer did with each
  // ('confirmed' / 'dismissed'). Session state only; never saved on its own.
  const [answerSuggestions, setAnswerSuggestions] = useState([]);
  const [answerDecisions, setAnswerDecisions] = useState({});
  // Answers this buyer confirmed from a suggestion in this session ({ key: answer }),
  // so a rerun can re-check them against the new text. A manual change to the
  // same criterion removes its entry: from then on it is the buyer's own answer.
  const [confirmedAnswers, setConfirmedAnswers] = useState({});
  // Shared Home Facts suggested from pasted text (listingTextHomeFacts.js), what the
  // buyer did with each ('used' / 'skipped'), and the ones used in this session
  // ({ id: suggestion }) so Undo and a rerun touch only what a suggestion wrote.
  const [factSuggestions, setFactSuggestions] = useState([]);
  const [factDecisions, setFactDecisions] = useState({});
  const [usedFacts, setUsedFacts] = useState({});
  // The text the current suggestions were read from, for the review's read-only
  // "Not changed" notes (homeFactDisagreements).
  const [reviewedText, setReviewedText] = useState('');
  // The found card (a new home, not an apartment) leaves personal Match answers
  // for the buyer's own Match view after saving; the full editor keeps its own
  // Match step with them.
  const personalDeferred = importLanding && !initial.address && !vocabulary.apartment;
  // The last successful property lookup, kept apart from pasted text so pasting
  // after a lookup adds to it instead of replacing it.
  const [providerResult, setProviderResult] = useState(null);
  const [importErrorMsg, setImportErrorMsg] = useState('');
  const [urlFallbackMsg, setUrlFallbackMsg] = useState('');
  const [fallbackAddressInput, setFallbackAddressInput] = useState('');
  const [apartmentIdentity, setApartmentIdentity] = useState(null);
  const [editDetailsOpen, setEditDetailsOpen] = useState(false);
  const [lastLookupAddress, setLastLookupAddress] = useState('');
  // Phase 4 (docs/add-home-v3-lookup-efficiency.md). This Add Home session's
  // lookup results by property and, since Package 5d, by endpoint (never shared
  // beyond this modal), what the last lookup or paste wrote into the form (so
  // another property's lookup can take it back), RentCast requests made, and a
  // cooldown after "busy".
  const lookupCache = useRef(new Map());
  const importApplied = useRef({});
  // Package 5b: what pasted text itself stated (allowlisted), so a lookup that
  // answers later sees the disagreement; and the values the buyer kept in a
  // conflict (recorded as chose_in_conflict at save) or set aside for later.
  const textOwnRef = useRef(null);
  // Package 5b review: the pasted text's own import result for this draft, kept
  // apart from what a lookup combines it with, so no later lookup (found,
  // empty or failed) can drop its evidence or the disagreements it raises.
  const pastedResultRef = useRef(null);
  const pastedNoHoa = () => !!pastedResultRef.current?.sourceFields?.textNoHoa;
  const [conflictChoices, setConflictChoices] = useState({});
  const [conflictsLater, setConflictsLater] = useState([]);
  // Package 5c (§8): a disagreement this member dismisses before the home is
  // saved is held in memory for the property the draft names, written to this
  // device under the new home only after a successful save of that property.
  const [draftDismissals, setDraftDismissals] = useState(() => createDraftDismissals());
  const networkRequests = useRef(0);
  // Package 5d review: each endpoint's own answer (and request time) for this
  // draft's property, saved with the home: { address, checks }. Errors are
  // never in it. Cleared for another property (startFresh).
  const draftChecks = useRef(null);
  // Package 5d (§5.4): the property a lookup found no current listing for.
  const [noListingFor, setNoListingFor] = useState('');
  const lookupInFlight = useRef(false);
  const cooldownUntil = useRef(0);
  // Issue #162: which lookup may still write to this draft. Every lookup takes
  // the next number; abandoning one (Enter manually, a switch) moves it on, so
  // a late answer for an earlier request is dropped instead of landing on a
  // draft that has moved on. formRef is the draft as last rendered, so an
  // answer can check it still names the property it was asked for.
  const lookupSeq = useRef(0);
  const mounted = useRef(true);
  const formRef = useRef(form);
  formRef.current = form;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // What the buyer chose to bring from the previous property ({ from, kept,
  // photoStaged }), shown until they save, remove it or change it.
  const [carried, setCarried] = useState(null);
  // Save (or a paste) held because the draft's address is no longer the
  // property its listing material or link is for: { quickSave } or { paste }.
  const [staleHold, setStaleHold] = useState(false);
  // Issue #162 review. The address the pasted listing text was read for (''
  // when it was pasted before there was an address: it then goes with the
  // address the buyer gives), and the listing link FLH put on the draft with
  // the address it names ({ url, address }; address '' when FLH could read
  // none, so the address the buyer then gives is the link's). A link the
  // buyer types in the editor is theirs (set() forgets the record).
  // pastedForRef is the same, set synchronously, for a lookup answer that
  // lands in the same tick as a switch (a cached answer).
  const [pastedFor, setPastedFor] = useState('');
  const pastedForRef = useRef('');
  const bindPasted = (address) => { pastedForRef.current = address; setPastedFor(address); };
  const [linkFor, setLinkFor] = useState(null);
  const [duplicateReason, setDuplicateReason] = useState('listing');
  const [switchNote, setSwitchNote] = useState('');
  // A Find for another property while this draft holds the buyer's own notes,
  // photo, answers, pasted text or edits: asked once before starting fresh.
  const [pendingSwitch, setPendingSwitch] = useState(null);
  // Once a home shows, the Find section folds to one line ("Change" reopens it),
  // so the found home and Save Home are what the buyer sees first.
  const [findOpen, setFindOpen] = useState(false);
  // Set once Save Home has saved a new home: the saved state replaces the card.
  const [savedHome, setSavedHome] = useState(null);

  // Secondary property details stay available without making the edit form feel
  // like homework. Stored answers remain untouched while this disclosure is closed.
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(false);
  // "How did it feel?" is the post-tour subjective-impressions panel — same idea:
  // collapsed until there's a tour to reflect on, open by default if already answered.
  const [tourFeelOpen, setTourFeelOpen] = useState(() => {
    if ((initial.ratings?.[TOUR_RATING_KEY] || 0) > 0) return true;
    return selectedSubjectiveCriteria(priorities).some((item) => (initial.ratings?.[`${item.categoryKey}:${item.label}`] || 0) > 0);
  });

  // Photo: the file is only staged locally (with an in-browser preview) until Save
  // actually runs — nothing is uploaded to Storage at selection time, so Cancel never
  // leaves an orphaned upload behind.
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState(null);
  const [photoError, setPhotoError] = useState('');
  const [saveErrorMsg, setSaveErrorMsg] = useState('');
  const [duplicateHome, setDuplicateHome] = useState(null);
  const [showPhotoUrlInput, setShowPhotoUrlInput] = useState(false);
  const photoInputRef = useRef(null);
  const dialogRef = useRef(null);
  const titleRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => () => {
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
  }, [photoPreviewUrl]);

  useEffect(() => {
    if (!initial.address) return undefined;
    const previouslyFocused = document.activeElement;
    titleRef.current?.focus();
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = [...dialogRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus?.();
    };
  }, [initial.address]);

  // Apartment to Rent has no "Unknown / not specified" property-type step in
  // Add Property — the search type already tells us it's an apartment, so a
  // brand-new record defaults to that instead of asking the user to pick it.
  // Runs once, only for a new (addressless) apartment record with no type set
  // yet — never touches an already-loaded/edited value, so this never
  // overwrites a collaborator's saved selection.
  useEffect(() => {
    if (vocabulary.apartment && !initial.address && !initial.propertyType) {
      setForm((f) => (f.propertyType ? f : { ...f, propertyType: 'apartment' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePhotoFileChange = (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-selecting the same file after Remove
    if (!file) return;
    if (!ALLOWED_PHOTO_TYPES[file.type]) {
      setPhotoError('Please choose a JPEG, PNG, or WebP image.');
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setPhotoError('That image is larger than 5MB — please choose a smaller one.');
      return;
    }
    setPhotoError('');
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoFile(file);
    setPhotoPreviewUrl(URL.createObjectURL(file));
  };

  const handleRemovePhoto = () => {
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    setPhotoFile(null);
    setPhotoPreviewUrl(null);
    setPhotoError('');
    set('photoUrl', '');
  };

  const set = (k, v) => { if (k === 'listingUrl') setLinkFor(null); setForm((f) => ({ ...f, [k]: v })); };
  // `quickSave` is Save Home on the found card: the photo there is optional, so
  // a failed upload saves the home without it (and says so) instead of
  // stopping, and a new home lands on the saved state instead of its overlay.
  const submit = async (options) => {
    const quickSave = options?.quickSave === true;
    // Issue #162: the draft's address is no longer the property FLH looked up
    // (it was edited after the lookup). That lookup is never saved here: its
    // snapshot and map point describe another property. Details it filled that
    // nobody changed are not saved silently either: the buyer removes them or
    // keeps them knowingly (StaleLookupNotice). With none left, the lookup is
    // just let go and the save runs again without it.
    if (!savingRef.current && form.address.trim()) {
      const stale = staleNow();
      if (stale.material || stale.link) {
        if (stale.count > 0 || stale.link) setStaleHold({ quickSave });
        else { detachListing(); setQueuedSave({ quickSave }); }
        return;
      }
    }
    if (!form.address.trim() || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setStaleHold(false);
    setPhotoError('');
    setSaveErrorMsg('');
    try {
      let finalPhotoUrl = validatePhotoUrl(form.photoUrl);
      if (photoFile && finalPhotoUrl === undefined) finalPhotoUrl = ''; // A validated new upload can replace an invalid old URL.
      if (finalPhotoUrl === undefined) { setPhotoError('Use a valid http or https photo URL.'); return; }
      let photoFailed = false;

      if (photoFile) {
        const supabase = createClient();
        const ext = ALLOWED_PHOTO_TYPES[photoFile.type] || 'jpg';
        const path = `${userId}/${crypto.randomUUID()}.${ext}`;
        let uploadError = null;
        try {
          ({ error: uploadError } = await supabase.storage
            .from(PHOTO_BUCKET)
            .upload(path, photoFile, { contentType: photoFile.type, upsert: false }));
        } catch (err) {
          uploadError = err || new Error('upload failed');
        }
        if (uploadError && quickSave) {
          // Optional photo: keep going and save the home without it.
          photoFailed = true;
        } else if (uploadError) {
          setPhotoError("We couldn't upload that photo — please try again, or save without it.");
          setSaving(false);
          return;
        } else {
          const { data: publicUrlData } = supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path);
          finalPhotoUrl = publicUrlData?.publicUrl || '';
        }
      }

      try {
        // Only a lot size the person typed here gets its unit; an unchanged
        // saved value (even a bare number) is never rewritten.
        const lotSize = form.lotSize === (initial?.lotSize ?? '') ? form.lotSize : withAcresUnit(form.lotSize);
        const coordinates = importResult ? await importedCoordinatePatch(form, importResult) : {};
        // Home Facts used from pasted text join the snapshot with their sentences.
        // Facts offered but not added stay on the snapshot for a later review in Home Facts.
        // Package 5d review: with this property's endpoint checks, so a
        // lookup that found no record is kept too (withEndpointChecks).
        const snapshotSource = withEndpointChecks(importResultWithOfferedFacts(importResultWithHomeFacts(importResult, usedFacts, form), offeredHomeFacts(factSuggestions, usedFacts, form)), draftChecks.current, { address: form.address, same: isSameProperty });
        // What this buyer actually did, recorded with the save (attribution,
        // propertyEvidence.js): a field the import filled and that is still the
        // filled value was saved from the listing; a Home Fact the buyer chose to
        // use was confirmed from it. Every other changed field was entered.
        const attributionActions = importAttributionActions(form, importApplied.current, usedFacts, conflictChoices);
        const saved = await onSave({ ...form, ...coordinates, lotSize, photoUrl: finalPhotoUrl, attributionActions, ...(snapshotSource ? { listingImport: listingImportSnapshot(snapshotSource, undefined, { addedBy: userId || null, address: form.address }) } : {}) }, quickSave ? { landing: 'saved' } : undefined);
        if (quickSave && saved?.id) {
          setSavedHome(savedHomeSummary(form, { id: saved.id, photoUrl: finalPhotoUrl, photoFailed, searchType: priorities.searchType, listingStatus: listingStatusNow(providerResult?.listing) }));
        }
        // Saved: this member's draft dismissals for the property saved are
        // remembered on this device under its home id (never sent anywhere).
        // Any for another property are dropped with the draft.
        const savedId = saved?.id || form.id;
        if (savedId && userId && draftDismissals.entries.length) draftDismissals.persist({ userId, homeId: savedId, address: form.address });
        setDraftDismissals((draft) => draft.clear());
      } catch (saveErr) {
        console.error('Save home failed', saveErr);
        // If the shared home row was already persisted before this failure
        // (see saveHomePersonalAndShared's partialHomeId), adopt its id now —
        // otherwise clicking Save again on this still-open modal would upsert
        // with no id and create a second, orphaned home.
        if (saveErr?.partialHomeId && !form.id) set('id', saveErr.partialHomeId);
        // Our own evidence refusals (propertyEvidence.js) say what was refused;
        // nothing was saved. Any other failure keeps the plain message.
        const refusal = evidenceRefusalMessage(saveErr);
        if (refusal) setSaveErrorMsg(refusal);
        else setSaveErrorMsg("We couldn't save this home. Please try again — your changes here haven't been lost.");
        setSaving(false);
        return;
      }

      // Best-effort cleanup: if a photo we previously uploaded to our own bucket was
      // just replaced or removed, delete the old object so it doesn't linger as an
      // orphan. Never touches an externally-pasted Photo URL, and never blocks Save.
      if (initial.photoUrl && !samePhoto(initial.photoUrl, finalPhotoUrl)) {
        const oldPath = storagePathFromPublicUrl(initial.photoUrl);
        if (oldPath) {
          createClient().storage.from(PHOTO_BUCKET).remove([oldPath]).catch(() => {});
        }
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  // Issue #162 (and its review): the listing material on this draft (a lookup,
  // pasted listing text, facts added and answers confirmed from it) is for the
  // property it was read for; the link FLH set is for the property it names.
  // Each source keeps its own property: a lookup's address never stands in for
  // text pasted for another property, or the other way round.
  const materialFor = draftProperty(form.address, [providerResult?.searchedAddress, pastedFor]);
  const staleNow = () => staleListingCheck(form, { materialFor, link: linkFor, applied: importApplied.current, usedFacts, confirmedAnswers });
  // Let go of listing material for a property the draft no longer names, so
  // nothing saves it as a snapshot, evidence, offered fact or map point (and
  // no snapshot can be rebuilt from facts used from its text). With
  // `clearValues` ("Remove details from …") what it filled that nobody changed
  // goes back to Unknown, answers confirmed from it included; otherwise
  // ("Keep them") those stay as the buyer's own values. A stale link is never
  // kept. `keepText` leaves the paste box alone (the buyer is pasting anew).
  const detachListing = ({ clearValues = false, keepText = false } = {}) => {
    const stale = staleNow();
    if (stale.material) {
      // A value kept in a conflict came from the listing too: it goes with it.
      const material = { applied: { ...importApplied.current, ...conflictChoices }, usedFacts, confirmedAnswers };
      setForm((f) => {
        const held = heldListingMaterial(f, material);
        return clearListingMaterial(f, clearValues ? held : { fields: held.fields.filter((key) => COORDINATE_FIELDS.includes(key)), answers: [] });
      });
      importApplied.current = {};
      setConflictChoices({}); setConflictsLater([]); setDraftDismissals((draft) => draft.clear());
      pastedResultRef.current = null;
      setProviderResult(null); setImportResult(null); setLastLookupAddress(''); bindPasted('');
      if (!keepText) { setPasteText(''); setParseMsg(''); }
      setReviewedText(''); setAnswerSuggestions([]); setAnswerDecisions({}); setConfirmedAnswers({});
      setFactSuggestions([]); setFactDecisions({}); setUsedFacts({}); setAcceptedSuggestionIds([]);
      setImportPhase((phase) => (phase === 'success' || phase === 'text-success' ? 'empty' : phase));
    }
    if (stale.link) {
      const url = stale.linkUrl;
      setForm((f) => (f.listingUrl === url ? { ...f, listingUrl: '' } : f));
      setLinkFor(null);
    }
    setStaleHold(false);
  };
  // "Keep them and save" (and a held paste, either way) runs once the detached
  // state has rendered, through the one ordinary save or paste path.
  const [queuedSave, setQueuedSave] = useState(null);
  useEffect(() => {
    if (!queuedSave) return;
    setQueuedSave(null);
    if (queuedSave.paste) runAutofill(); else submit(queuedSave);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedSave]);
  const staleState = staleHold ? staleNow() : null;
  const resolveStale = ({ clearValues = false } = {}) => {
    const hold = staleHold || {};
    detachListing({ clearValues, keepText: !!hold.paste });
    // Remove before a save: the buyer checks what is left and saves again.
    if (hold.paste) setQueuedSave({ paste: true });
    else if (!clearValues) setQueuedSave({ quickSave: !!hold.quickSave });
  };
  const staleNotice = staleState && (staleState.count > 0 || staleState.link) ? <StaleLookupNotice
    from={staleState.material ? materialFor : staleState.linkAddress} lookedUp={staleState.material && !!providerResult && materialFor === String(providerResult.searchedAddress || "").trim()}
    count={staleState.count} answers={staleState.answers} link={staleState.link ? staleState.linkAddress : ''} vocabulary={vocabulary}
    onRemove={() => resolveStale({ clearValues: true })} onKeep={() => resolveStale()} /> : null;
  const nsKey = (cat, label) => `${cat}:${label}`;
  const setRatingItem = (cat, label, v) => setForm((f) => ({ ...f, ratings: { ...f.ratings, [nsKey(cat, label)]: v } }));
  // Explicit three-state setter: true = Yes, 'no' = No, undefined = clear back
  // to Unknown. Setting a key to `undefined` here is intentional and safe —
  // JSON serialization naturally drops undefined-valued keys, so this cleanly
  // returns the criterion to "absent" (Unknown) without needing a separate
  // delete path.
  const setCheckItem = (cat, label, value) => {
    setConfirmedAnswers((confirmed) => {
      if (!(nsKey(cat, label) in confirmed)) return confirmed;
      const next = { ...confirmed }; delete next[nsKey(cat, label)]; return next;
    });
    setCheckItemValue(cat, label, value);
  };
  const setCheckItemValue = (cat, label, value) => setForm((f) => {
    const k = nsKey(cat, label);
    const next = { ...f.checks };
    if (value === undefined) delete next[k];
    else next[k] = value;
    return { ...f, checks: next };
  });
  // Pasted listing text fills only empty shared basics (as before). Shared Home
  // Facts it states (basement, laundry, primary bedroom, garage, HOA fee,
  // schools) are suggestions the buyer uses one by one, and it never writes a
  // Match answer: those are suggestions this buyer confirms one by one. A
  // Realtor suggesting a home gets the Home Facts suggestions but no answers.
  const runAutofill = () => {
    // Issue #162 review: the draft still holds listing material for another
    // property than its address now names. It is let go first (asked, when
    // some of it is still filled in), then this text is read for this address.
    const stale = staleNow();
    if (stale.material) {
      if (stale.count > 0) setStaleHold({ paste: true });
      else { detachListing({ keepText: true }); setQueuedSave({ paste: true }); }
      return;
    }
    // #224 review: text about another property, or naming more than one (two
    // addresses, or an address its own listing link contradicts), never fills
    // or binds this draft. Nothing is read; the text stays for the buyer to fix.
    const identity = listingTextIdentity(pasteText);
    const draftFor = String(form.address || '').trim() || pastedForRef.current || String(providerResult?.searchedAddress || '').trim();
    const fit = pastedTextFits(draftFor, identity);
    if (fit !== 'fits') {
      setParseMsg(fit === 'other'
        ? `These listing details are for ${identity.address}, not ${draftFor}. Nothing was filled in. Paste the listing for this home, or change the address first.`
        : 'This text names more than one property, so nothing was filled in. Paste only the listing for this home.');
      return;
    }
    // Garage spaces come from the stricter Home Facts reader, as a suggestion.
    const findings = parseListingTextFindings(pasteText, priorities.searchType).filter((finding) => finding.concept !== 'garageSpaces');
    // Re-read Home Facts as if the ones used from earlier text were still Unknown.
    const facts = resuggestHomeFacts(pasteText, form, usedFacts);
    const result = resolveImport(findings, facts.home);
    // Package 5b: only the frozen allowlist fills, and a field the property
    // lookup states differently fills from neither (an untouched import value
    // goes back to Unknown); both are shown below with nothing preselected.
    // Package 5a: the same text read through the Extraction V2 contract (kept
    // in memory with the import; see below). Its no-HOA statement never applies, but
    // keeps a record's HOA fee from deciding HOA in Match (§3.2).
    const extraction = extractListingEvidence(pasteText, { capturedAt: new Date().toISOString(), searchType: priorities.searchType });
    const noHoa = textStatesNoHoa(extraction);
    const pasted = applyPastedFields(facts.home, findings, { applied: importApplied.current, recordFields: providerResult?.fields || null, noHoa });
    const merged = pasted.form;
    // What this paste wrote (basics), so a lookup for another property can take it back.
    const pastedFields = appliedImportFields(facts.home, merged);
    const canonicalAdditions = Object.keys(pastedFields).filter((field) => !pasted.cleared.includes(field));
    importApplied.current = nextAppliedFields(importApplied.current, facts.home, merged, pasted.cleared);
    // The property this text is read for: the draft's, or (pasted before
    // there was an address) whatever address it brings. #224 review: an
    // address only its listing link names counts too, and a partial address
    // with a fuller one in the link keeps the fuller identity (locality, unit),
    // so typing or finding another address later meets #211's safeguards.
    const textFor = identity.status === 'found' || identity.status === 'link' ? identity.address : '';
    const readFor = (textFor && fullerListedAddress(draftFor, textFor)) || pastedForRef.current || String(merged.address || '').trim();
    // A listing URL in the text is a link for that same property (review #2:
    // it was saved on another address after Remove).
    if (String(pastedFields.listingUrl || '').trim()) setLinkFor({ url: pastedFields.listingUrl, address: readFor });
    // Answers confirmed from earlier text stay confirmed whatever this text says;
    // a contrary sentence is shown on the row as information only.
    const rerun = personalAnswers
      ? resuggestListingAnswers(pasteText, priorities, form.checks, confirmedAnswers, answerSuggestions)
      : { suggestions: [], checks: form.checks, confirmed: {}, decisions: {}, cleared: [] };
    // The draft's address states that identity: filled in when empty, and
    // completed when the buyer's wording is a shorter form of the same property.
    const identityAddress = textFor && readFor && (!String(merged.address || '').trim() || !isSameProperty(merged.address, readFor)) ? { address: readFor } : {};
    const next = { ...merged, ...identityAddress, checks: rerun.checks };
    // Every personal suggestion is kept; which ones show depends on the shared
    // facts' state at render time (personalSuggestionStatus): one a used or
    // known fact answers is settled, one a pending shared suggestion would
    // answer is held on that row, and Skip gives it back to the buyer.
    const answers = rerun.suggestions;
    const suggestions = extractEnrichmentSuggestions(pasteText, next, { acceptedIds: acceptedSuggestionIds });
    const clearedLabels = [...rerun.cleared.map((key) => { const at = key.indexOf(':'); return criterionDisplayLabel(key.slice(0, at), key.slice(at + 1)); }), ...facts.cleared];
    setForm(next);
    setAnswerSuggestions(answers);
    setAnswerDecisions(rerun.decisions);
    setConfirmedAnswers(rerun.confirmed);
    setFactSuggestions(facts.suggestions);
    setReviewedText(pasteText);
    bindPasted(readFor);
    setUsedFacts(facts.used);
    setFactDecisions(Object.fromEntries(Object.keys(facts.used).map((id) => [id, 'used'])));
    // The evidence itself is listing material and is kept on the import snapshot,
    // beside (never instead of) a property lookup that already succeeded.
    // Package 5a: the same text read through the Extraction V2 contract is kept
    // in memory with the import. At save, only its evidence (facts, claims,
    // conflicts, status, provenance, quotes of at most 240 characters) is
    // stored, for the address it was checked against; never the text, and it
    // applies nothing (Match is unchanged).
    const textApplied = Object.fromEntries(Object.entries(allowlistedPatch(result.fieldPatch, 'text')).filter(([field]) => !pasted.conflicts.includes(field)));
    const textResult = { ...result, fields: textApplied, sourceFields: { text: pasted.own, ...(noHoa ? { textNoHoa: true } : {}) }, suggestions, descriptionFeatures: listingTextEvidence(pasteText), source: 'raw-text', extraction };
    pastedResultRef.current = textResult;
    textOwnRef.current = pasted.own;
    setImportResult(combineImportResults(providerResult, textResult));
    setEditDetailsOpen(true);
    const found = canonicalAdditions.length + answers.length + facts.suggestions.length;
    setImportPhase(providerResult ? 'success' : found > 0 ? 'text-success' : importPhase === 'error' ? 'error' : 'empty');
    const usedDecisions = Object.fromEntries(Object.keys(facts.used).map((id) => [id, 'used']));
    // On the found card personal answers wait for the Match view, so they are not counted as "to review below".
    const pending = personalDeferred ? 0 : visiblePersonalSuggestions(answers, { home: next, factSuggestions: facts.suggestions, factDecisions: usedDecisions })
      .filter((item) => rerun.decisions[item.id] !== 'confirmed').length;
    const pendingFacts = facts.suggestions.filter((item) => !facts.used[item.id]).length;
    const mentioned = homeFactDisagreements(pasteText, next).length + (personalDeferred
      ? answers.filter((item) => !hasRecordedAnswer(next.checks, item.key, priorities.searchType) && personalSuggestionStatus(item, { home: next }) !== 'settled').length : 0);
    setParseMsg(pastedTextMessage(canonicalAdditions.length, pending, clearedLabels, pendingFacts, mentioned));
  };

  const confirmAnswer = (suggestion) => {
    if (hasRecordedAnswer(form.checks, suggestion.key, priorities.searchType)) return;
    setForm((f) => ({ ...f, checks: applyListingAnswer(f.checks, suggestion, priorities.searchType) }));
    setConfirmedAnswers((confirmed) => ({ ...confirmed, [suggestion.key]: suggestion.answer }));
    setAnswerDecisions((decisions) => ({ ...decisions, [suggestion.id]: 'confirmed' }));
  };
  const dismissAnswer = (suggestion) => setAnswerDecisions((decisions) => ({ ...decisions, [suggestion.id]: 'dismissed' }));
  const undoAnswer = (suggestion) => {
    // Only an answer still owned by the suggestion; a manual answer is never undone.
    if (confirmedAnswers[suggestion.key] !== suggestion.answer) return;
    setConfirmedAnswers((confirmed) => { const next = { ...confirmed }; delete next[suggestion.key]; return next; });
    setForm((f) => ({ ...f, checks: undoListingAnswer(f.checks, suggestion) }));
    setAnswerDecisions((decisions) => { const next = { ...decisions }; delete next[suggestion.id]; return next; });
  };
  // The checklist: a pending suggestion is checked when the buyer checked it,
  // or by default when it is explicit enough to start checked (isPreselectedHomeFact).
  // Unchecking it is the old Skip: the fact stays Unknown.
  const isFactSelected = (suggestion) => factDecisions[suggestion.id] === 'selected'
    || (factDecisions[suggestion.id] === undefined && isPreselectedHomeFact(suggestion));
  const toggleFact = (suggestion) => setFactDecisions((decisions) => ({ ...decisions, [suggestion.id]: isFactSelected(suggestion) ? 'skipped' : 'selected' }));
  // For which personal questions are held: a pending suggestion counts only while checked.
  const effectiveFactDecisions = Object.fromEntries(factSuggestions.map((suggestion) => [suggestion.id,
    factDecisions[suggestion.id] === 'used' ? 'used' : isFactSelected(suggestion) ? undefined : 'skipped']));
  // A suggestion stays on screen while it is pending (and the buyer hasn't
  // answered it some other way) or confirmed (so it can be undone).
  const answerReview = {
    suggestions: answerSuggestions.filter((suggestion) => answerDecisions[suggestion.id] === 'confirmed'
      ? form.checks?.[suggestion.key] === suggestion.answer && confirmedAnswers[suggestion.key] === suggestion.answer
      : answerDecisions[suggestion.id] !== 'dismissed' && !hasRecordedAnswer(form.checks, suggestion.key, priorities.searchType)
        // Not when a used or known Home Fact answers it, or a pending shared suggestion would (that row says so).
        && personalSuggestionStatus(suggestion, { home: form, factSuggestions, factDecisions: effectiveFactDecisions }) === 'show'),
    decisions: answerDecisions, onConfirm: confirmAnswer, onDismiss: dismissAnswer, onUndo: undoAnswer, isCollaborative,
  };
  // Personal suggestions still open to this buyer, for the "also answers" note on a shared row.
  const openPersonal = answerSuggestions.filter((suggestion) => answerDecisions[suggestion.id] !== 'confirmed' && answerDecisions[suggestion.id] !== 'dismissed'
    && !hasRecordedAnswer(form.checks, suggestion.key, priorities.searchType));

  // Add N facts: each checked suggestion is written into the form only while its
  // field is still empty and the value fits the home; nothing is saved until Save.
  const useAllFacts = (pending) => {
    let next = form;
    const applied = pending.filter((suggestion) => { const after = applyHomeFactSuggestion(next, suggestion); if (after === next) return false; next = after; return true; });
    if (!applied.length) return;
    setForm((f) => applied.reduce((home, suggestion) => applyHomeFactSuggestion(home, suggestion), f));
    setUsedFacts((used) => ({ ...used, ...Object.fromEntries(applied.map((item) => [item.id, item])) }));
    setFactDecisions((decisions) => ({ ...decisions, ...Object.fromEntries(applied.map((item) => [item.id, 'used'])) }));
  };
  // Undo only what the suggestion wrote: a later edit by the buyer is never reverted.
  const undoFact = (suggestion) => {
    setForm((f) => undoHomeFactSuggestion(f, suggestion));
    setUsedFacts((used) => { const next = { ...used }; delete next[suggestion.id]; return next; });
    setFactDecisions((decisions) => { const next = { ...decisions }; delete next[suggestion.id]; return next; });
  };
  const factReview = {
    // Added (still holding its value, so Undo works), or still addable: the field
    // is empty and the value fits the home. Unchecked ones stay listed so they can be checked again.
    suggestions: factSuggestions.filter((suggestion) => factDecisions[suggestion.id] === 'used'
      ? !!usedFacts[suggestion.id] && String(form[suggestion.field]) === String(suggestion.value)
      : applyHomeFactSuggestion(form, suggestion) !== form),
    decisions: factDecisions, isSelected: isFactSelected, onToggle: toggleFact, onAddSelected: useAllFacts, onUndo: undoFact, isCollaborative,
    alsoAnswers: (fact) => (isFactSelected(fact) ? personalSuggestionsAnsweredBy(fact, openPersonal, form).map((item) => criterionDisplayLabel(item.categoryKey, item.label)) : []),
    disagreements: reviewedText ? homeFactDisagreements(reviewedText, form) : [],
  };
  // Package 5b: where the property lookup and pasted text disagree. Read from
  // what each source stated, so the result is the same in either order.
  textOwnRef.current = pastedResultRef.current?.sourceFields?.text || null;
  const openConflicts = draftConflicts({ recordFields: allowlistedPatch(providerResult?.fields || {}, 'record'), textFields: textOwnRef.current || {}, form, chosen: conflictChoices })
    .filter((conflict) => conflict.state !== 'chosen');
  const draftDismissed = draftDismissals.forAddress(form.address);
  const dismissKey = (conflict) => conflictItemKey(conflict.field, conflict.options.map((option) => option.value));
  const conflictReview = {
    conflicts: openConflicts.filter((conflict) => !conflictsLater.includes(conflict.field) && !draftDismissed[dismissKey(conflict)]),
    dismissed: openConflicts.filter((conflict) => draftDismissed[dismissKey(conflict)]),
    onDismiss: (conflict) => setDraftDismissals((draft) => draft.add({ itemKey: dismissKey(conflict), address: form.address })),
    onUndoDismiss: (conflict) => setDraftDismissals((draft) => draft.remove({ itemKey: dismissKey(conflict), address: form.address })),
    capturedAt: importResult?.extraction?.capturedAt || null,
    lookedUpAt: providerResult?.lookedUpAt || null,
    rental: searchIntentCapabilities(priorities.searchType).showsRentalFacts,
    onKeep: (field, value) => {
      setForm((f) => ({ ...f, [field]: value }));
      setConflictChoices((chosen) => ({ ...chosen, [field]: value }));
      const next = { ...importApplied.current }; delete next[field]; importApplied.current = next;
    },
    onLater: (field) => setConflictsLater((later) => (later.includes(field) ? later : [...later, field])),
  };
  // Add Home's found card defers personal Match answers to the buyer's own Match
  // view after saving (rebuilt there from the saved snapshot, savedListingAnswers):
  // the ones no Home Fact settles and no checked shared fact would answer.
  const deferredAnswers = personalDeferred ? answerSuggestions.filter((suggestion) => !hasRecordedAnswer(form.checks, suggestion.key, priorities.searchType)
    && personalSuggestionStatus(suggestion, { home: form, factSuggestions, factDecisions: effectiveFactDecisions }) === 'show') : [];

  const addSuggestion = (suggestion) => {
    setForm((f) => ({ ...f, notes: appendSuggestionToNotes(f.notes, suggestion) }));
    setAcceptedSuggestionIds((ids) => ids.includes(suggestion.id) ? ids : [...ids, suggestion.id]);
    if (pastedResultRef.current) pastedResultRef.current = { ...pastedResultRef.current, suggestions: (pastedResultRef.current.suggestions || []).filter((item) => item.id !== suggestion.id) };
    setImportResult((result) => result ? { ...result, suggestions: result.suggestions.filter((item) => item.id !== suggestion.id) } : result);
  };

  const addAllSuggestions = () => {
    const suggestions = importResult?.suggestions || [];
    setForm((f) => ({ ...f, notes: appendAllSuggestions(f.notes, suggestions) }));
    setAcceptedSuggestionIds((ids) => [...new Set([...ids, ...suggestions.map((item) => item.id)])]);
    if (pastedResultRef.current) pastedResultRef.current = { ...pastedResultRef.current, suggestions: [] };
    setImportResult((result) => result ? { ...result, suggestions: [] } : result);
  };

  // Runs a RentCast lookup for a specific address via our own server route (which
  // holds the RentCast key). Sets form.address to whatever was actually looked up,
  // and only ever fills fields that are still empty — it never overwrites anything
  // the user already entered or corrected. Never saves on its own.
  const lookupMode = vocabulary.apartment ? 'apartment' : isRentalType(priorities.searchType) ? 'rental' : 'sale';
  // A lookup that failed or found nothing (Package 5b review): pasted listing
  // evidence stays, and so does an earlier answer for this same property, with
  // every disagreement between them still shown. Nothing is silently resolved.
  const keepAfterLookup = (address, previous, answer) => {
    const kept = importAfterLookup({ address, pasted: pastedResultRef.current, previous, answer });
    setProviderResult(kept.providerResult);
    setImportResult(kept.importResult);
    return kept;
  };
  const lookupFailed = (reason, address = '', previous = null) => {
    const kept = keepAfterLookup(address, previous, { failed: true });
    setImportPhase(kept.providerResult ? 'success' : 'error');
    setImportErrorMsg(LOOKUP_FAILURE_NOTES[reason] || LOOKUP_FAILURE_NOTES.unavailable);
  };
  // A different property in the same Add Home (findSwitchPlan): a fresh draft.
  // Nothing the previous property's lookup or pasted listing supplied can be
  // saved on the next one: not its provider details, pasted text and evidence,
  // accepted facts, link, coordinates, snapshot, or a partial-save id (that row
  // stays the previous property's own home). The session cache, request count
  // and cooldown are the session's and stay.
  //
  // `keep` (issue #162, "Bring them along"): what the buyer typed or changed
  // themselves (carryOverDraft) and a staged photo stay on the new draft, and
  // the "Kept from …" notice names each one until it is saved or removed.
  // Without it, nothing carries over.
  const startFresh = (fromAddress, { keep = false } = {}) => {
    // No earlier answer may land on the new draft.
    lookupSeq.current += 1;
    const carry = keep ? carryOverDraft(form, { applied: { ...importApplied.current, ...conflictChoices }, usedFacts, confirmedAnswers, apartment: vocabulary.apartment }) : null;
    const keepPhoto = keep && !!photoFile;
    if (!keepPhoto) {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
      setPhotoFile(null); setPhotoPreviewUrl(null);
    }
    setPhotoError(''); setShowPhotoUrlInput(false);
    setPasteText(''); setParseMsg(''); setReviewedText('');
    setAnswerSuggestions([]); setAnswerDecisions({}); setConfirmedAnswers({});
    setFactSuggestions([]); setFactDecisions({}); setUsedFacts({}); setAcceptedSuggestionIds([]);
    pastedResultRef.current = null;
    draftChecks.current = null;
    setImportResult(null); setProviderResult(null); setImportErrorMsg(''); setSaveErrorMsg(''); setStaleHold(false);
    setLastLookupAddress(''); setEditDetailsOpen(false); bindPasted(''); setLinkFor(null);
    importApplied.current = {};
    setConflictChoices({}); setConflictsLater([]); setDraftDismissals((draft) => draft.clear());
    if (carry) setForm(carry.draft);
    else setForm((f) => freshDraft(f, { apartment: vocabulary.apartment }));
    const { line1 } = splitAddressLines(fromAddress);
    const from = line1 || fromAddress;
    if (carry && (carry.kept.length || keepPhoto)) {
      setCarried({ from, kept: carry.kept, photoStaged: keepPhoto });
      setSwitchNote('');
    } else {
      setCarried(null);
      setSwitchNote(`Started fresh. Nothing from ${from} carries over to this one.`);
    }
  };
  // "Remove them" on the Kept notice: each carried value still unchanged goes
  // back to Unknown, and the current lookup may then fill it as usual.
  const removeCarried = () => {
    if (!carried) return;
    const lookupFields = providerResult?.fields || {};
    setForm((f) => {
      const cleared = removeCarriedValues(f, carried.kept);
      const applied = applyRecordFields(cleared, lookupFields, { applied: importApplied.current, textFields: textOwnRef.current, noHoa: pastedNoHoa() });
      importApplied.current = nextAppliedFields(importApplied.current, cleared, applied.form, applied.cleared);
      return applied.form;
    });
    if (carried.photoStaged && photoFile) {
      if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
      setPhotoFile(null); setPhotoPreviewUrl(null);
    }
    setCarried(null);
  };
  // "Enter manually" while a lookup is running: the buyer has moved on, so its
  // answer, whenever it comes, must not land on this draft.
  const abandonLookup = () => {
    if (!lookupInFlight.current && importPhase !== 'loading') return;
    lookupSeq.current += 1;
    lookupInFlight.current = false;
  };

  // Package 5d: what this draft's pasted listing says about `address`, as
  // evidence for the lookup plan (its price and status, and when). Text pasted
  // for another property is never this property's evidence.
  const draftEvidenceFor = (address) => {
    const extraction = pastedResultRef.current?.extraction;
    if (!extraction || boundElsewhere(address, pastedForRef.current)) return null;
    try {
      const { capture, items } = captureFromExtraction(extraction, { address });
      return { captures: [capture], items };
    } catch { return null; }
  };

  // Every call is a buyer's own import action (Find, Look up, Use address):
  // pressing it confirms the address it names (spec §4, F-5). Nothing calls it
  // on its own.
  const lookupAddress = async (rawAddress, opts = {}) => {
    const address = (rawAddress || '').trim();
    if (!address || importPhase === 'loading' || lookupInFlight.current || address === lastLookupAddress) return;
    // A property this search already holds opens that home: no request, nothing re-imported.
    const sameProperty = findHomeByAddress(existingHomes, address);
    if (sameProperty) { setDuplicateReason('address'); setDuplicateHome(sameProperty); return; }

    // A different property was already turned into a fresh draft by handleFind;
    // the same property (or the first one) keeps the draft as it is.
    const seq = ++lookupSeq.current;
    let awaited = false;
    // Issue #162: an answer lands only while it is still this draft's lookup:
    // Add Home is open, no later lookup or switch replaced it, and (once we
    // have waited on the network) the draft still names this property.
    const stillCurrent = () => mounted.current && seq === lookupSeq.current
      && (!awaited || isSameProperty(formRef.current.address, address));
    // A dropped answer never leaves the draft stuck on "Finding…".
    const dropAnswer = () => { if (mounted.current && seq === lookupSeq.current) setImportPhase((phase) => (phase === 'loading' ? 'empty' : phase)); };
    setLastLookupAddress('');
    setImportPhase('loading');
    // An earlier answer for this draft: kept if this one fails or finds nothing.
    const previousLookup = providerResult;
    setProviderResult(null);
    setImportErrorMsg('');
    setUrlFallbackMsg('');
    setForm((f) => ({ ...f, address, ...(opts.listingUrl !== undefined ? { listingUrl: opts.listingUrl } : {}) }));
    // The link is for the property it names; a link that named none is for
    // the address the buyer gave it (the fallback lookup).
    if (opts.listingUrl !== undefined) setLinkFor(opts.listingUrl ? { url: opts.listingUrl, address } : null);

    // Package 5d (spec §4, §5.1): the import action confirmed this address; it
    // must also be one FLH can identify strictly, or nothing is requested.
    const established = isAddressEstablished({ address, confirmedByBuyer: true }, isSameProperty);
    if (!established) { lookupFailed('unclear_address', address, previousLookup); return; }
    // Each endpoint on its own: only what this property still needs, for what
    // matters to this member (their own priorities), and not what this
    // session already holds. A fresh draft (another property) knows nothing yet.
    const held = sessionParts(lookupCache.current, address, lookupMode);
    const plan = enrichmentPlan({
      address, established, known: opts.fresh ? {} : formRef.current, evidence: draftEvidenceFor(address), priorities,
      session: held, savedHomes: existingHomes, urlOnly: !!opts.listingUrl && !pastedResultRef.current,
    });
    let entries = sessionEntries(held);
    let data = null;
    if (plan.parts.length) {
      const blocked = sessionGate({ parts: plan.parts, requestsMade: networkRequests.current, cooldownUntil: cooldownUntil.current });
      if (blocked) { lookupFailed(blocked, address, previousLookup); return; }
      networkRequests.current += plan.parts.length;
      // Set synchronously, before the first await: a second click in the same tick
      // (before React re-renders the Finding… state) makes no second request.
      lookupInFlight.current = true;
      awaited = true;
      try {
        const res = await fetch('/api/import-listing', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ address, mode: lookupMode, parts: plan.parts }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          // Intentionally do NOT set lastLookupAddress here — a failed lookup must
          // always be retryable with the exact same address. It is never cached,
          // and only "busy" (429) waits out a short cooldown before the retry.
          if (res.status === 429) {
            const retryAfter = Number(res.headers.get('Retry-After'));
            cooldownUntil.current = Date.now() + (Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 10 * 60 * 1000) : BUSY_COOLDOWN_MS);
          }
          // 5d: a failed request for one endpoint only is not asked again this
          // session (requests never exceed the two-part lookup's); see rememberFailure.
          // A limit or budget refusal made no request, so it is never kept.
          if (['rate_limited', 'timeout', 'invalid_address', 'unavailable'].includes(body.reason)) rememberFailure(lookupCache.current, address, lookupMode, plan.parts, body.reason);
          // Package 5d review: a part that answered "no record" while another
          // failed is kept (session and saved home); the failed part is not.
          if (body.records && typeof body.records === 'object') {
            const answered = Object.fromEntries(Object.entries(body.records).filter(([, entry]) => entry && entry.status !== 'skipped' && entry.status !== 'error'));
            rememberParts(lookupCache.current, address, lookupMode, answered);
            // An error never hides an answer this session already holds for that part.
            entries = { ...entries, ...Object.fromEntries(Object.entries(body.records).filter(([part, entry]) => entry && entry.status !== 'skipped' && !(entry.status === 'error' && entries[part] && entries[part].status !== 'error'))) };
          } else {
            if (stillCurrent()) lookupFailed(body.reason, address, previousLookup); else dropAnswer();
            return;
          }
        }
        // Kept per endpoint by its own property key, so it is right for that
        // property even if this draft has moved on.
        else if (body.records) {
          rememberParts(lookupCache.current, address, lookupMode, body.records);
          entries = { ...entries, ...Object.fromEntries(Object.entries(body.records).filter(([, entry]) => entry?.status !== 'skipped')) };
        } else data = body;
      } catch {
        rememberFailure(lookupCache.current, address, lookupMode, plan.parts, 'unavailable');
        if (stillCurrent()) lookupFailed('unavailable', address, previousLookup); else dropAnswer();
        return;
      } finally {
        // An abandoned lookup no longer owns the flag (a newer one may).
        if (seq === lookupSeq.current) lookupInFlight.current = false;
      }
    }
    if (!data) {
      // What the session holds for this property, combined exactly as one
      // response combines both parts (rentcastParts.js).
      const asked = Object.values(entries).some((entry) => entry.status !== 'skipped');
      const combined = asked ? lookupResponse(entries, { address, mode: lookupMode }) : { status: 200, body: { found: false, nothingNeeded: true } };
      if (stillCurrent()) draftChecks.current = { address, checks: combined.body.checks || {} };
      if (combined.status !== 200) {
        if (stillCurrent()) lookupFailed(combined.body.reason, address, previousLookup); else dropAnswer();
        return;
      }
      data = combined.body;
    }
    if (!stillCurrent()) { dropAnswer(); return; }
    // Property identity before anything is combined: text pasted for another
    // property never joins this answer or takes its address (handleFind lets
    // such material go first; this holds whatever the path).
    if (boundElsewhere(address, pastedForRef.current)) { dropAnswer(); return; }

    setLastLookupAddress(address);
    // §5.4: no current listing on file (none, or history only): say so plainly.
    setNoListingFor(data.noCurrentListing ? address : '');

    if (!data.found) {
      const kept = keepAfterLookup(address, previousLookup, { found: false });
      setImportPhase(kept.providerResult ? 'success' : kept.importResult ? 'text-success' : 'empty');
      return;
    }

    // lookedUpAt: when this answer arrived, shown beside its values (Package 5b).
    const lookup = { lookedUpAt: new Date().toISOString(), fields: data.fields || {}, findings: data.findings || [], resolutions: data.resolutions || [], listingFacts: data.listingFacts || [], descriptionFeatures: data.descriptionFeatures || [], listing: data.listing || null, sources: data.sources || null, fieldSources: data.fieldSources || null, partial: data.partial || null, searchedAddress: address };
    // Listing text pasted for this same draft (before or after any earlier
    // lookup) stays beside the answer on the snapshot, exactly as a paste
    // after a lookup does; a repeat lookup never drops it.
    keepAfterLookup(address, previousLookup, lookup);
    setEditDetailsOpen(false);
    setImportPhase('success');
    setForm((f) => {
      // The last word on the draft as it really is now: never another property's.
      if (awaited && !isSameProperty(f.address, address)) return f;
      // Package 5b: the frozen allowlist, and a field pasted text states
      // differently fills from neither (shown as a conflict below).
      const applied = applyRecordFields(f, data.fields || {}, { applied: importApplied.current, textFields: textOwnRef.current, noHoa: pastedNoHoa() });
      importApplied.current = nextAppliedFields(importApplied.current, f, applied.form, applied.cleared);
      return applied.form;
    });
  };

  // Single Find-a-home entry point: figures out whether the pasted text is a
  // listing URL or a plain address, and routes it accordingly. URL parsing is
  // string-only (see src/lib/listingUrl.js) — nothing here fetches the listing page.
  const handleFind = (input = findInput, { confirmed = false, keep = false } = {}) => {
    const raw = String(input || '').trim();
    // Never while a lookup is in flight (Enter on top of a click): its answer
    // must land on the draft it was asked for.
    if (!raw || importPhase === 'loading' || lookupInFlight.current) return;
    setFindOpen(false);
    const looksLikeUrl = isLikelyListingUrl(raw);
    // The same exact-URL and address rules as Save: a home this search already
    // holds is opened, never imported again, and the draft is left as it is.
    const existing = looksLikeUrl ? findHomeByListingUrl(existingHomes, raw) : null;
    if (existing) { setDuplicateReason('listing'); setDuplicateHome(existing); return; }
    const result = looksLikeUrl ? extractAddressFromListingUrl(raw) : null;
    const target = looksLikeUrl ? result?.address || null : (vocabulary.apartment && !/\d/.test(raw) ? null : raw);
    const sameAddressHome = target ? findHomeByAddress(existingHomes, target) : null;
    if (sameAddressHome) { setDuplicateReason('address'); setDuplicateHome(sameAddressHome); return; }

    // Another property than the one in this draft? (findSwitchPlan) The
    // draft's property is what its imported material describes (a lookup,
    // pasted text, a link FLH set), not only what the address field says:
    // text pasted for A, then the address typed as B, then Find B is a switch
    // from A (review #2), never B's lookup merged onto A's material.
    const current = draftProperty(form.address, [providerResult?.searchedAddress, pastedFor, linkFor?.url === form.listingUrl ? linkFor?.address : '']);
    const content = draftBuyerContent({ form, applied: importApplied.current, usedFacts, photoStaged: !!photoFile, pasteText });
    const plan = findSwitchPlan(current, target, content);
    if (plan === 'confirm' && !confirmed) {
      setPendingSwitch({ input: raw, from: current, to: target || raw, content });
      return;
    }
    setPendingSwitch(null);
    if (plan === 'keep') setSwitchNote('');
    else startFresh(current, { keep });

    if (looksLikeUrl) {
      if (result?.address) {
        setApartmentIdentity(null);
        setUrlFallbackMsg('');
        lookupAddress(result.address, { listingUrl: raw, fresh: plan !== 'keep' });
      } else {
        const identity = vocabulary.apartment ? extractApartmentIdentityFromListingUrl(raw) : null;
        setApartmentIdentity(identity);
        setImportPhase(identity ? 'identity' : 'empty');
        // Listing text pasted for this draft stays (Package 5b review).
        setImportResult(pastedResultRef.current);
        setUrlFallbackMsg(identity ? '' : "We couldn't get much from that link, but you can still add the property.");
        setFallbackAddressInput(identity ? `${identity.propertyName}${identity.locality ? `, ${identity.locality}` : ''}` : '');
        setLinkFor({ url: raw, address: '' });
        setForm((current) => ({
          ...current,
          listingUrl: raw,
          propertyName: current.propertyName || identity?.propertyName || '',
        }));
      }
    } else if (vocabulary.apartment && !/\d/.test(raw)) {
      // A community name is valid discovery input, but must never be copied into
      // the canonical address used by maps, geocoding, commute, and RentCast.
      set('propertyName', raw);
      setImportPhase('empty');
      setImportResult(pastedResultRef.current);
      setUrlFallbackMsg('');
    } else {
      setUrlFallbackMsg('');
      // A plain address is a new find: a listing link from an earlier find belongs to that property.
      lookupAddress(raw, { listingUrl: '', fresh: plan !== 'keep' });
    }
  };
  // The confirm step's answers. Bring them along: the buyer's own entries come
  // to the new draft (and are named there); Start fresh: nothing does. Keep:
  // nothing changes and the search box shows this draft's own link or address again.
  const confirmSwitch = ({ keep = false } = {}) => { const input = pendingSwitch?.input; setPendingSwitch(null); if (input) handleFind(input, { confirmed: true, keep }); };
  const keepCurrentProperty = () => { setPendingSwitch(null); setFindInput(form.listingUrl || form.address); };

  // Share-to-FLH preparation: when Add Home is opened pre-filled from a
  // shared/linked listing URL (see /homes?url= in HomesBoard.jsx) rather than
  // pasted by hand, run the exact same Find-a-home lookup automatically once
  // — no separate import path, just triggering the existing one for the user.
  //
  // Package 5d (spec §4, F-5): a shared link is not an established address on
  // its own, so opening Add Home from it makes NO request. The link is filled
  // in and the button names the address it reads ("Look up 12 Oak St"):
  // pressing it is the buyer's confirmation and the one lookup. Only a link
  // that names no address (nothing to request) is handled on open.
  useEffect(() => {
    if (autoFindOnMount && findInput.trim() && isLikelyListingUrl(findInput.trim()) && !extractAddressFromListingUrl(findInput.trim())?.address) handleFind();
    // A home this search already holds (the same link, or the address the link
    // names) still opens straight away: that needs no request.
    else if (autoFindOnMount && findInput.trim() && isLikelyListingUrl(findInput.trim())) {
      const raw = findInput.trim();
      const byLink = findHomeByListingUrl(existingHomes, raw);
      const byAddress = byLink ? null : findHomeByAddress(existingHomes, extractAddressFromListingUrl(raw)?.address);
      if (byLink || byAddress) { setDuplicateReason(byLink ? 'listing' : 'address'); setDuplicateHome(byLink || byAddress); }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFallbackAddressLookup = () => {
    const address = fallbackAddressInput.trim();
    if (!address) return;
    setUrlFallbackMsg('');
    lookupAddress(address, { listingUrl: form.listingUrl });
  };

  // Package 5d (§4, F-5): the address a listing link names. The button that
  // looks it up names it, so pressing it is the buyer's confirmation.
  const linkInput = findInput.trim();
  const linkAddress = isLikelyListingUrl(linkInput) ? extractAddressFromListingUrl(linkInput)?.address || '' : '';
  const isNewHome = !initial.address;
  if (isNewHome && duplicateHome) return <DuplicateHomeView reason={duplicateReason} home={duplicateHome} priorities={priorities} userId={userId} isCollaborative={isCollaborative} vocabulary={vocabulary} dialogRef={dialogRef} titleRef={titleRef} onClose={onClose} onBack={() => setDuplicateHome(null)} />;
  // Every buyer Add Home path for a home ends on the one confirm card; the full
  // editor stays only for apartments (property name / unit / floor plan) and the
  // Realtor suggestion flow (which never passes importLanding).
  const quickAdd = importLanding && isNewHome && !vocabulary.apartment && ['success', 'text-success', 'empty', 'error'].includes(importPhase) && (importPhase !== 'success' || !!importResult);
  const workspaceReady = !isNewHome || (['success', 'text-success', 'empty', 'error'].includes(importPhase) && !quickAdd);
  // Same exact-URL rule as Find and share intake, checked once more at the moment
  // of saving: a listing this search already holds is opened, never added twice.
  const addImportedHome = () => {
    // A link for another property than the draft's address (issue #162) is not this home's.
    const existing = linkIsStale(form, linkFor) ? null : findHomeByListingUrl(existingHomes, form.listingUrl);
    if (existing) { setDuplicateReason('listing'); setDuplicateHome(existing); return; }
    // The same property under another link, or typed by hand (strict address identity).
    const sameProperty = findHomeByAddress(existingHomes, form.address);
    if (sameProperty) { setDuplicateReason('address'); setDuplicateHome(sameProperty); return; }
    submit({ quickSave: true });
  };

  if (workspaceReady) return <EditHomeEditor
    mode={isNewHome ? 'add' : 'edit'} form={form} set={set} priorities={priorities} initial={initial} userId={userId}
    sharedFactAwareness={sharedFactAwareness} isCollaborative={isCollaborative} vocabulary={vocabulary}
    photoFile={photoFile} photoPreviewUrl={photoPreviewUrl} photoInputRef={photoInputRef}
    handlePhotoFileChange={handlePhotoFileChange} handleRemovePhoto={handleRemovePhoto} photoError={photoError}
    showPhotoUrlInput={showPhotoUrlInput} setShowPhotoUrlInput={setShowPhotoUrlInput} setCheckItem={setCheckItem}
    saving={saving} submit={submit} saveErrorMsg={saveErrorMsg} onClose={onClose} dialogRef={dialogRef}
    titleRef={titleRef} importResult={importResult} presentation={presentation} matchPerspectives={matchPerspectives}
    answerReview={answerReview} factReview={factReview} notice={staleNotice} conflictReview={conflictReview}
  />;

  if (savedHome) return <SavedHomeView summary={savedHome} vocabulary={vocabulary} isCollaborative={isCollaborative} dialogRef={dialogRef}
    noPrioritiesYet={guidedPriorities && computeMatch({}, priorities) === null}
    onBackToHomes={onClose} onOpenHome={() => (onOpenSavedHome ? onOpenSavedHome(savedHome.id) : onClose())} />;

  // The found card's optional photo: the staged file's preview, or the photo
  // the home already has. Same staged upload, bucket and limits as the editor.
  const foundPhoto = {
    src: photoFile ? photoPreviewUrl : (form.photoUrl || null), staged: !!photoFile, inputRef: photoInputRef,
    onChange: handlePhotoFileChange, onRemove: handleRemovePhoto, error: photoError,
  };
  const findCompact = quickAdd && !findOpen;
  // iPhone shell: the same intake with shorter copy. Source-accuracy detail
  // moves behind a small "About sources" toggle instead of a permanent paragraph.
  const nativeIntake = isNativeApp();

  return <div className="hh-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <div ref={dialogRef} className={`hh-modal hh-corner hh-add-home-modal hh-add-home-discovery ${quickAdd ? 'has-found' : ''} ${nativeIntake ? 'is-native-intake' : ''}`} role="dialog" aria-modal="true" aria-labelledby="add-home-title">
      <header className="hh-edit-home-header">
        {nativeIntake
          ? <div><h1 ref={titleRef} id="add-home-title" className="hh-serif" tabIndex={-1}>Add a {vocabulary.singular}</h1><p>Bring in a {vocabulary.singularLower} you found.</p></div>
          : <div><p className="flh-eyebrow">Add a {vocabulary.singularLower}</p><h1 ref={titleRef} id="add-home-title" className="hh-serif" tabIndex={-1}>Bring in a {vocabulary.singularLower} you found.</h1>{!quickAdd && <p>You found the {vocabulary.singularLower}. Feels Like Home helps you evaluate it.</p>}</div>}
        <button type="button" className="hh-btn hh-btn-ghost hh-edit-home-close" onClick={onClose} aria-label="Close add home"><X size={18} /></button>
      </header>
      {findCompact ? <div className="flh-find-compact">
        <Search size={15} aria-hidden="true" />
        <span className="flh-find-compact-value"><small>Searched</small> {findInputLabel(findInput) || 'Manual entry'}</span>
        <button type="button" className="hh-btn hh-btn-ghost" onClick={() => setFindOpen(true)} aria-label="Change the listing link or address">Change</button>
      </div> : <section className="hh-import-listing">
        <AddSectionHeading icon={Search} title="Listing URL">{nativeIntake ? 'Paste a listing link or address.' : 'Paste a link from Zillow, Redfin, Realtor.com, or any listing site — or an address.'}</AddSectionHeading>
        <label className="hh-label" htmlFor="add-home-find">Listing link or address</label>
        <div className="hh-find-home-row">
          <input id="add-home-find" className="hh-input" inputMode="url" autoCapitalize="none" autoCorrect="off" value={findInput} onChange={(event) => setFindInput(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && handleFind()} placeholder="https://www.zillow.com/homedetails/…" />
          <button type="button" className="hh-btn" onClick={() => handleFind()} disabled={!findInput.trim() || importPhase === 'loading'}>{importPhase === 'loading' ? 'Finding…' : linkAddress ? `Look up ${splitAddressLines(linkAddress).line1 || linkAddress}` : `Find ${vocabulary.singularLower}`}</button>
        </div>
        {linkAddress && importPhase !== 'loading' && <p className="flh-link-address" role="status">From the link: <b>{linkAddress}</b>. Looking it up confirms this is the address; if it isn’t, type the right address instead.</p>}
        {nativeIntake
          ? <details className="flh-source-help"><summary>About sources</summary><p className="flh-source-note">Works with links from Zillow, Redfin, Realtor.com and most listing sites. The original listing stays the source of truth. FLH keeps its link and never invents details it didn’t find.</p></details>
          : <p className="flh-source-note">The original listing stays the source of truth. FLH keeps its link and never invents details it didn’t find.</p>}
        {importPhase === 'identity' && apartmentIdentity && <div className="hh-manual-address"><p>We found {apartmentIdentity.propertyName}. Add its street address to continue.</p><AddressAutocomplete value={fallbackAddressInput} onChange={setFallbackAddressInput} onSelect={setFallbackAddressInput} /><button type="button" className="hh-btn" onClick={handleFallbackAddressLookup}>Use address</button></div>}
        {urlFallbackMsg && <p className="hh-edit-error">{urlFallbackMsg}</p>}
      </section>}
      {pendingSwitch && <SwitchPropertyConfirm pending={pendingSwitch} vocabulary={vocabulary} onBringAlong={() => confirmSwitch({ keep: true })} onStartFresh={() => confirmSwitch()} onKeep={keepCurrentProperty} />}
      {!pendingSwitch && switchNote && importPhase !== 'loading' && <p className="flh-switch-note" role="status">{switchNote}</p>}
      {!pendingSwitch && carried && importPhase !== 'loading' && <CarriedNotice carried={carried} form={form} photoStaged={!!photoFile} lookupFields={providerResult?.fields} vocabulary={vocabulary} onRemove={removeCarried} />}
      {quickAdd && <ImportFoundCard form={form} set={set} importResult={importResult} lookupResult={providerResult} importPhase={importPhase} importErrorMsg={importErrorMsg} priorities={priorities} vocabulary={vocabulary} saving={saving} saveErrorMsg={saveErrorMsg} onAdd={addImportedHome} factReview={factReview} conflictReview={conflictReview} deferredAnswers={deferredAnswers} paste={{ text: pasteText, setText: setPasteText, onRun: runAutofill, message: parseMsg }} photo={foundPhoto} notice={staleNotice} noCurrentListing={!!noListingFor && isSameProperty(form.address, noListingFor)} />}
      {isNativeApp() && !quickAdd && <aside className="flh-share-callout" aria-label="Add from the Share Sheet"><Share size={18} aria-hidden="true" /><div><strong>Share from a listing app</strong><p>Tap Share → Feels Like Home. Not listed? Copy the link and paste it above.</p></div></aside>}
      {!quickAdd && <details className="hh-details hh-manual-fallback">
        {nativeIntake
          ? <summary><span className="hh-accordion-icon"><ClipboardPaste size={24} /></span><span>No link? Paste listing details<small>Paste the description or property features.</small></span><ChevronDown className="hh-accordion-chevron" size={20} /></summary>
          : <summary><span className="hh-accordion-icon"><ClipboardPaste size={24} /></span><span>No link? Paste the listing details<small>Copy the listing description or property features and paste them here. We’ll fill in what we can. School details work too.</small></span><ChevronDown className="hh-accordion-chevron" size={20} /></summary>}
        <textarea className="hh-textarea" value={pasteText} onChange={(event) => setPasteText(event.target.value)} placeholder="Paste listing details (optional)" />
        {parseMsg && <p className="hh-edit-context">{parseMsg}</p>}
        <div className="hh-modal-actions"><button type="button" className="hh-btn hh-btn-ghost" onClick={() => { abandonLookup(); setImportPhase('empty'); }}>Enter manually</button><button type="button" className="hh-btn" onClick={runAutofill} disabled={!pasteText.trim()}>Fill in details</button></div>
      </details>}
    </div>
  </div>;
}
