'use client';

import { useState } from 'react';
import HomeDetail from '@/components/HomeDetail';
import HomeModal from '@/components/HomeModal';
import { emptyHome, normalizePriorities } from '@/lib/constants';
import { applySearchChoice } from '@/lib/onboarding';
import { addCriterion } from '@/lib/searchProfile';
import { hasImportSnapshot } from '@/lib/homeProvenance';
import HomeFacts from '@/components/HomeFacts';
import MatchCriteria from '@/components/MatchCriteria';
import { computeMatch } from '@/lib/matching';
import { homeVocabulary } from '@/lib/homePresentation';
import { criterionAnswerPatch } from '@/lib/matchCriteria';
import { combineImportResults } from '@/lib/listingTextHomeFacts';
import { listingImportSnapshot } from '@/lib/importSnapshot';
import { extractListingEvidence } from '@/lib/extractListing';
import { recordAttribution } from '@/lib/propertyEvidence';
import { recordListingAnswers, recordPresenceAnswers, savedListingAnswers } from '@/lib/listingTextAnswers';

// Fixtures for the development-only Home Facts preview (src/app/dev/home-facts/page.dev.js, never part of a production build).
// Renders the real <HomeDetail> and <HomeModal> with deterministic data; no
// sign-in, and nothing is read from or written to Supabase. The Add Home view's
// listing lookup is answered by the browser QA script (it intercepts
// /api/import-listing), and its save is simulated in memory.
const USER_ID = '00000000-0000-4000-8000-000000000001';
const SEARCH_ID = '00000000-0000-4000-8000-000000000002';
const HOME_ID = '00000000-0000-4000-8000-000000000010';
const PHOTO = '/images/Warm%20Cottage.png';
const LISTING_URL = 'https://www.zillow.com/homedetails/51613-Sass-Rd-New-Baltimore-MI-48047/12345_zpid/';

function previewPriorities() {
  let next = applySearchChoice(normalizePriorities({}), 'home_buy');
  next.budget = { ...next.budget, value: '400000', tier: 'must' };
  next.bedsMin = { ...next.bedsMin, value: '4', tier: 'must' };
  next.bathsMin = { ...next.bathsMin, value: '2', tier: 'important' };
  next.homeLayout = { values: ['Two Story', 'Ranch / Single Story'], tier: 'important' };
  next.homeCondition = { values: ['Move-In Ready'], tier: 'important' };
  next = addCriterion(next, { categoryKey: 'exterior', label: 'Garage', kind: 'check' }, 'must');
  next = addCriterion(next, { categoryKey: 'features', label: 'Finished basement', kind: 'check' }, 'nice');
  return next;
}

export const FULL_IMPORT = Object.freeze({
  fields: {
    address: '51613 Sass Rd, New Baltimore, MI 48047', price: '335000', beds: '5', baths: '2', sqft: '2080',
    lotSize: '0.29 acres', yearBuilt: '1993', propertyType: 'house', basementNotes: 'Unfinished', garageSpaces: '2',
    daysOnMarket: '23', latitude: 42.68, longitude: -82.73, propertyTaxAnnual: 4210, propertyTaxYear: 2025,
    listingId: '20261076983', heating: 'Forced air', exterior: 'Vinyl siding', roof: 'Asphalt shingle',
    garageType: 'attached', basementCondition: 'unfinished',
  },
  listingFacts: [
    { key: 'stories', label: 'Stories / levels', value: 2, group: 'structure' },
    { key: 'exterior', label: 'Exterior', value: 'Vinyl siding', group: 'structure' },
    { key: 'roof', label: 'Roof', value: 'Asphalt shingle', group: 'structure' },
    { key: 'fireplaces', label: 'Fireplaces', value: 1, group: 'structure' },
    { key: 'basement', label: 'Basement', value: 'Unfinished basement', group: 'structure' },
    { key: 'garageType', label: 'Garage', value: 'Attached', group: 'parking' },
    { key: 'heating', label: 'Heating', value: 'Forced air', group: 'utilities' },
    { key: 'cooling', label: 'Cooling', value: 'Central', group: 'utilities' },
    { key: 'water', label: 'Water source', value: 'City', group: 'utilities' },
    { key: 'sewer', label: 'Sewer', value: 'City sewer', group: 'utilities' },
    { key: 'status', label: 'Listing status', value: 'Active', group: 'listing' },
    { key: 'mls', label: 'Listing ID', value: '20261076983', group: 'listing' },
  ],
  descriptionFeatures: [
    { id: 'first-floor-laundry', label: 'First-floor laundry' },
    { id: 'deck', label: 'Deck' },
    { id: 'hardwood-floors', label: 'Hardwood floors' },
  ],
});

// A home imported before the structured Home Facts fields existed: its snapshot
// has the facts only as read-only listing facts ("Listing says …").
const LEGACY_IMPORT = Object.freeze({
  fields: Object.fromEntries(Object.entries(FULL_IMPORT.fields).filter(([key]) => !['listingId', 'heating', 'exterior', 'roof', 'garageType', 'basementCondition'].includes(key))),
  listingFacts: FULL_IMPORT.listingFacts,
  descriptionFeatures: FULL_IMPORT.descriptionFeatures,
});

const PARTIAL_IMPORT = Object.freeze({
  fields: { address: '208 Linden Ave, Royal Oak, MI 48073', price: '289000', beds: '3', baths: '1.5' },
  listingFacts: [],
  descriptionFeatures: [],
});

function homeFrom(snapshot, overrides = {}) {
  const fields = snapshot?.fields || {};
  return {
    ...emptyHome(), id: HOME_ID, userId: USER_ID, createdAt: '2026-10-16T14:24:00.000Z',
    ...Object.fromEntries(Object.entries(fields).filter(([key]) => key in emptyHome())),
    listingUrl: snapshot ? LISTING_URL : '', listingImport: snapshot, ...overrides,
  };
}

const HOME_STATES = {
  full: { home: homeFrom(FULL_IMPORT, { photoUrl: PHOTO, homeLayout: ['Two Story'] }), justAdded: 'import' },
  saved: { home: homeFrom(FULL_IMPORT, { photoUrl: PHOTO, homeLayout: ['Two Story'], homeCondition: ['Move-In Ready'], primaryBedroomLocation: 'Main Floor', estMonthly: '2450', schoolDistrict: 'Anchor Bay School District', elementarySchool: 'Lighthouse Elementary', highSchool: 'Anchor Bay High', garageSpaces: '2', basementStyle: 'traditional', checks: { 'exterior:Garage': true, 'features:Finished basement': 'no' }, pros: 'Bright, open living area, Large backyard', cons: 'Kitchen feels a bit dated', notes: 'Quiet, well-kept street. Confirm HOA details and sewer.' }) },
  nophoto: { home: homeFrom(FULL_IMPORT), justAdded: 'import' },
  partial: { home: homeFrom(PARTIAL_IMPORT), justAdded: 'import' },
  legacy: { home: homeFrom(LEGACY_IMPORT, { photoUrl: PHOTO, lotSize: '8712 sq ft', garageSpaces: '4', schoolsNotes: 'Anchor Bay Schools' }) },
  unknown: { home: homeFrom(PARTIAL_IMPORT, { photoUrl: PHOTO }) },
  manual: { home: { ...emptyHome(), id: HOME_ID, userId: USER_ID, address: '14 Orchard Ln, Grosse Pointe, MI 48236', price: '410000', beds: '4', baths: '2.5' }, justAdded: 'manual' },
  realtor: { home: homeFrom(FULL_IMPORT, { photoUrl: PHOTO, homeLayout: ['Two Story'] }), readOnly: true },
  cobuyer: { home: homeFrom(FULL_IMPORT, { photoUrl: PHOTO, homeLayout: ['Two Story'], userId: '00000000-0000-4000-8000-000000000099' }), isCollaborative: true },
};

function AddHomePreview({ state, priorities }) {
  const [open, setOpen] = useState(true);
  const [saved, setSaved] = useState(null);
  const [saveCalls, setSaveCalls] = useState(0);
  const existingHomes = state === 'duplicate' ? [homeFrom(FULL_IMPORT, { photoUrl: PHOTO })] : [];
  const onSave = async (home) => {
    setSaveCalls((count) => count + 1);
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (state === 'error') throw new Error('Simulated save failure');
    setSaved({ href: `/homes/${HOME_ID}?added=${hasImportSnapshot(home.listingImport) ? 'import' : 'manual'}`, home });
    setOpen(false);
  };
  return <main className="hh-root" style={{ padding: 24 }}>
    <h1 className="hh-serif">My Homes</h1>
    {saved && <p role="status" data-testid="preview-saved" data-save-calls={saveCalls} data-address={saved.home.address} data-price={saved.home.price} data-garage={saved.home.garageSpaces} data-snapshot-facts={saved.home.listingImport?.listingFacts?.length ?? 0} data-listing-url={saved.home.listingUrl} data-beds={saved.home.beds ?? ''} data-actions={JSON.stringify(saved.home.attributionActions || {})}>Saved. Opening Home Facts at {saved.href}</p>}
    {!open && !saved && <p role="status">Closed without saving.</p>}
    {open && <HomeModal
      initial={{ ...emptyHome(), listingUrl: state === 'manual' || state === 'plain' ? '' : LISTING_URL }} priorities={priorities} userId={USER_ID}
      onSave={onSave} onClose={() => setOpen(false)} autoFindOnMount={state !== 'manual' && state !== 'plain'} existingHomes={existingHomes} importLanding
    />}
  </main>;
}

// Package 5b (view=evidence): the editable Home Facts and Match Criteria a
// member sees on a saved home whose sources disagree, with offers to confirm.
// The snapshot is built by the same helpers Add Home's Save uses, from a
// property record (beds 5, 1 story, a garage with no count) and pasted text
// (beds 4, "No HOA"). Writes are in memory: `state=race` answers every choice
// as if a co-buyer had saved first (SharedFactChangedError), `state=moved` as
// if a co-buyer had changed the address to another property first (the
// write's basis no longer holds: EvidenceBasisChangedError), `state=realtor`
// is read-only.
const EVIDENCE_ADDRESS = '51613 Sass Rd, New Baltimore, MI 48047';
const COBUYER_ID = '00000000-0000-4000-8000-000000000099';
const MOVED_ADDRESS = '51700 Sass Rd, New Baltimore, MI 48047';
// Package 5c (state=queue, queue-b): the same kind of home with more to
// confirm (a fireplace line, a subjective claim, an offered laundry fact), for
// two buyers whose priorities differ (queue-b), so the order differs.
const QUEUE_LINES = 'Fireplace: Yes\nGorgeous, sun-filled kitchen.\nLaundry room on the main floor.';
function evidenceHome(queue = false) {
  const lookup = {
    fields: { address: EVIDENCE_ADDRESS, price: '335000', beds: '5', baths: '2', sqft: '2080', lotSize: '0.29 acres', yearBuilt: '1993', propertyType: 'house' },
    listingFacts: [
      { key: 'stories', label: 'Stories / levels', value: 1, group: 'structure' },
      { key: 'garageType', label: 'Garage', value: 'Garage', group: 'parking' },
    ],
    descriptionFeatures: [], listing: null, sources: { property: 'ok', listing: 'none' }, searchedAddress: EVIDENCE_ADDRESS,
  };
  const text = `${EVIDENCE_ADDRESS}\n$335,000\n4 bd 2 ba 2,080 sqft\nNo HOA. Quiet street close to the marina.${queue ? `\n${QUEUE_LINES}` : ''}`;
  const textResult = {
    fields: {}, sourceFields: { text: { address: EVIDENCE_ADDRESS, price: '335000', beds: '4', baths: '2', sqft: '2080' } },
    descriptionFeatures: [], suggestions: [], source: 'raw-text',
    extraction: extractListingEvidence(text, { capturedAt: '2026-12-14T15:02:00.000Z', searchType: 'purchase' }),
  };
  const snapshot = listingImportSnapshot(combineImportResults(lookup, textResult), '2026-12-14T15:04:00.000Z', { addedBy: USER_ID, address: EVIDENCE_ADDRESS });
  const listingImport = queue ? { ...snapshot, offeredFacts: [{ field: 'laundryLocation', value: 'first_floor', display: 'First floor', sourceProvider: 'user_paste', evidence: 'Laundry room on the main floor.' }] } : snapshot;
  return {
    ...emptyHome(), id: HOME_ID, userId: USER_ID, createdAt: '2026-12-14T15:04:00.000Z', photoUrl: PHOTO,
    address: EVIDENCE_ADDRESS, price: '335000', baths: '2', sqft: '2080', lotSize: '0.29 acres', yearBuilt: '1993', propertyType: 'house',
    listingImport, checks: {},
  };
}
function evidencePriorities(state) {
  if (state === 'queue-b') {
    // Another buyer: No HOA and Fireplace are Must Haves; bedrooms are Nice to Have.
    let other = previewPriorities();
    other.bedsMin = { ...other.bedsMin, tier: 'nice' };
    other = addCriterion(other, { categoryKey: 'location', label: 'No HOA', kind: 'check' }, 'must');
    other = addCriterion(other, { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, 'must');
    return addCriterion(other, { categoryKey: 'features', label: 'First-Floor Primary', kind: 'check' }, 'nice');
  }
  let next = previewPriorities();
  if (state === 'queue' || state === 'queue-moved') next = addCriterion(next, { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, 'nice');
  next = addCriterion(next, { categoryKey: 'features', label: 'First-Floor Primary', kind: 'check' }, 'must');
  next = addCriterion(next, { categoryKey: 'location', label: 'No HOA', kind: 'check' }, 'important');
  return next;
}
function EvidencePreview({ state }) {
  const priorities = evidencePriorities(state);
  const vocabulary = homeVocabulary(priorities);
  const queue = state === 'queue' || state === 'queue-b' || state === 'queue-moved';
  const [home, setHome] = useState(() => evidenceHome(queue));
  const [writes, setWrites] = useState([]);
  const [basis, setBasis] = useState(null);
  const readOnly = state === 'realtor';
  const editor = readOnly ? null : {
    saveShared: (patch) => setHome((current) => ({ ...current, ...patch })),
    chooseShared: async (patch, { actions = {}, basis: sent = null } = {}) => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      setBasis(sent);
      if (state === 'moved' || state === 'queue-moved') {
        // As saveHomeSharedFields would answer: nothing written, the current address shown.
        setHome((current) => ({ ...current, address: MOVED_ADDRESS }));
        const error = new Error('This home now names a different property. Nothing was saved.');
        error.code = 'FLH_EVIDENCE_BASIS_CHANGED';
        error.reason = 'property';
        throw error;
      }
      if (state === 'race') {
        const field = Object.keys(patch)[0];
        const theirs = field === 'beds' ? '3' : patch[field];
        setHome((current) => ({ ...current, [field]: theirs, listingImport: recordAttribution(current.listingImport, { [field]: theirs }, { userId: COBUYER_ID, actions: { [field]: 'chose_in_conflict' } }) }));
        const error = new Error('Someone else changed this detail while you were choosing.');
        error.code = 'FLH_SHARED_FACT_CHANGED';
        throw error;
      }
      setHome((current) => ({ ...current, ...patch, listingImport: recordAttribution(current.listingImport, patch, { userId: USER_ID, actions }) }));
      setWrites((items) => [...items, { patch, actions }]);
    },
    registerDraft: () => {}, failed: [], settle: async () => true,
  };
  // As HomeOverlay builds them: pasted text first, then the property record.
  const pastedAnswers = savedListingAnswers(home.listingImport, priorities, home.checks, { address: home.address });
  const recordAnswers = [...recordListingAnswers(home.listingImport, priorities, home.checks, { address: home.address }), ...recordPresenceAnswers(home, priorities, home.checks)];
  const listingAnswers = [...pastedAnswers, ...recordAnswers.filter((item) => !pastedAnswers.some((pasted) => pasted.key === item.key))];
  const match = computeMatch(home, priorities);
  const answer = (item, next) => {
    const patch = criterionAnswerPatch(home, item.key, next, priorities.searchType);
    setHome((current) => ({ ...current, ...(patch.shared || {}), ...(patch.personal || {}) }));
  };
  return <main className="hh-root flh-evidence-preview" style={{ padding: 16 }}>
    <p role="status" data-testid="preview-evidence" data-beds={home.beds ?? ''} data-has-hoa={String(home.hasHoa ?? '')} data-layout={(home.homeLayout || []).join('|')}
      data-garage-check={String(home.checks?.['exterior:Garage'] ?? '')} data-writes={JSON.stringify(writes)} data-basis={JSON.stringify(basis)} data-address={home.address} data-match={match.pct ?? ''} data-checks={JSON.stringify(home.checks || {})} data-laundry={home.laundryLocation ?? ''} className="sr-only">Preview state</p>
    <HomeFacts home={home} priorities={priorities} vocabulary={vocabulary} readOnly={readOnly} editor={editor} userId={USER_ID} showHeading
      confirmations={readOnly ? null : { listingAnswers, onAnswerCriterion: (key, next) => answer({ key }, next) }} />
    <MatchCriteria home={home} priorities={priorities} match={match} readOnly={readOnly} onAnswer={answer} listingAnswers={listingAnswers} />
  </main>;
}

export default function HomeFactsPreview({ view = 'detail', state = 'full', section = 'facts' }) {
  const priorities = previewPriorities();
  // Package 5d: `state=plain` is a buyer with no layout, garage, budget or No
  // HOA criterion, so only the card essentials make the property record relevant.
  if (view === 'add') return <AddHomePreview state={state} priorities={state === 'plain' ? applySearchChoice(normalizePriorities({}), 'home_buy') : priorities} />;
  if (view === 'evidence') return <EvidencePreview state={state} />;
  const fixture = HOME_STATES[state] || HOME_STATES.full;
  return <div className="hh-root" style={{ paddingTop: 24 }}>
    <HomeDetail
      home={fixture.home} priorities={priorities} commuteDestinations={[]} coBuyerPerspective={null}
      userId={USER_ID} searchId={SEARCH_ID} isCollaborative={!!fixture.isCollaborative} readOnly={!!fixture.readOnly}
      justAdded={fixture.justAdded || null} initialSection={section}
    />
  </div>;
}
