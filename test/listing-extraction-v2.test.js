// Extraction v2 (delivery package 4): address finder, portal facts lists,
// negation, uncertainty, historical references, conflicts, provenance, and
// Unknown ≠ mismatch. All text below is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  findListingAddress, labeledFeatureEvidence, labeledHomeFactCandidates, labeledListingFields, listingReadingText,
  normalizeListingText, readLabeledFacts, readListingStatus, segmentListingText, setAsideSummary, subjectiveClaims,
} from '../src/lib/listingExtraction.js';
import { EVIDENCE_KIND, MATCH_USE, extractListingEvidence } from '../src/lib/extractListing.js';
import { parseListingText, computeMatch } from '../src/lib/matching.js';
import { classifyListingText, suggestListingAnswers } from '../src/lib/listingTextAnswers.js';
import { suggestHomeFacts, homeFactDisagreements } from '../src/lib/listingTextHomeFacts.js';

const answer = (text, concept) => classifyListingText(text).find((item) => item.concept === concept)?.answer;
const fact = (text, field) => suggestHomeFacts(text, {}).find((item) => item.field === field)?.value;

/* ---------------------------------- Address ---------------------------------- */

const STATS_LINES = [
  '4 bd 2.5 ba 2,140 sqft', '4 bd | 2.5 ba | 2,140 sqft', '4 beds 3 baths 2140 sq ft', '3 Beds 2 Baths 1,560 Sq. Ft.',
  '2 bds 1 ba 900 sqft', '5 bedrooms 4 bathrooms', '1,800 square feet', '0.25 acres lot', '2 car garage',
  '45 days on Zillow', '12 days on market', '3 bd 2 ba', '2 ba', '1 bd', '2,140 sqft', '$425,000', '425,000',
  '15 photos', '3 Stories', '2 Stories', '10 hours ago', '30 minutes', '4 bd · 2.5 ba · 2,140 sqft',
  '1998 Year built', '2 spaces', '3 stalls', '20% down', '6.5% interest', '120 saves', '4 BD 3 BA 2,400 SQFT',
  '2 garage spaces', '1 day on Redfin',
];

test('the address finder never returns a stats, price or count line (A-E1, 30+ layouts)', () => {
  assert.ok(STATS_LINES.length >= 30);
  for (const line of STATS_LINES) {
    assert.equal(findListingAddress(line).status, 'none', line);
    assert.equal(parseListingText(`${line}\nLovely home.`).address, undefined, line);
  }
  // The original bug: stats line first, address below it.
  assert.equal(parseListingText('4 bd 2.5 ba 2,140 sqft\n1234 Example Ln, Ann Arbor, MI 48104').address, '1234 Example Ln, Ann Arbor, MI 48104');
});

test('a street address needs a suffix or a City, ST ZIP tail; a following city line is joined', () => {
  assert.equal(findListingAddress('1234 Example Ln').value, '1234 Example Ln');
  assert.equal(findListingAddress('88 Harbor View, Marine City, MI 48039').value, '88 Harbor View, Marine City, MI 48039');
  assert.equal(findListingAddress('5530 Arbor Chase Dr Unit 14\nAnn Arbor, MI 48103').value, '5530 Arbor Chase Dr Unit 14, Ann Arbor, MI 48103');
  assert.equal(findListingAddress('Address: 17 Court Street, Testville, OH 44101').value, '17 Court Street, Testville, OH 44101');
  assert.equal(findListingAddress('42 Wonderful Things').status, 'none');
  assert.equal(findListingAddress('Call 555-123-4567').status, 'none');
});

test('two different addresses are a conflict; nearby and similar homes are not this home', () => {
  const two = findListingAddress('123 Main St, Ann Arbor, MI 48104\n456 Oak Ave, Detroit, MI 48201');
  assert.equal(two.status, 'conflict');
  assert.equal(two.value, null);
  assert.equal(parseListingText('123 Main St, Ann Arbor, MI 48104\n456 Oak Ave, Detroit, MI 48201').address, undefined);
  const page = '123 Main St, Ann Arbor, MI 48104\nSimilar homes\n456 Oak Ave, Ann Arbor, MI 48104\n3 bd 2 ba $389,000';
  assert.equal(findListingAddress(page).value, '123 Main St, Ann Arbor, MI 48104');
  // The same address written twice is one address.
  assert.equal(findListingAddress('123 Main St\n123 Main Street, Ann Arbor, MI 48104').status, 'found');
});

test('agreement with the address in the listing link is preferred, disagreement is a conflict', () => {
  assert.equal(findListingAddress('123 Main St', { urlAddress: '123 Main St, Ann Arbor, MI 48104' }).status, 'found');
  assert.equal(findListingAddress('123 Main St\n456 Oak Ave', { urlAddress: '123 Main St' }).status, 'conflict');
  const text = 'https://www.zillow.com/homedetails/123-Main-St-Ann-Arbor-MI-48104/1_zpid/\n123 Main St, Ann Arbor, MI 48104';
  assert.equal(parseListingText(text).address, '123 Main St, Ann Arbor, MI 48104');
});

/* -------------------------------- Normalise / segment -------------------------------- */

test('normalising folds OCR bullets, odd spaces and full-width colons without changing words', () => {
  assert.equal(normalizeListingText('Bedrooms： 4 • Bathrooms: 2 \r\nCooling:  Central'), 'Bedrooms: 4\nBathrooms: 2\nCooling: Central');
});

test('history, other homes, calculators, estimates and agent blocks are set aside (counts only)', () => {
  const page = 'Price $300,000\nPrice history\nSold 2019 $250,000\nMortgage calculator\nPrincipal $1,500\nListed by\nJane Agent 555-123-4567\nDescription\nFireplace in the den.';
  assert.deepEqual(setAsideSummary(page), { history: 1, calculator: 1, agent: 1 });
  assert.ok(!listingReadingText(page).includes('Jane'));
  assert.ok(segmentListingText(page).some((item) => item.heading && item.kind === 'description'));
  // A sentence that mentions price history is not a heading.
  assert.equal(segmentListingText('See the price history below for details.')[0].heading, false);
});

test('a portal estimate or a past sale is never the price', () => {
  assert.equal(parseListingText('Zestimate: $430,100\nPrice: $425,000').price, '425000');
  assert.equal(parseListingText('Last sold for $250,000 in 2019\n$425,000').price, '425000');
  assert.equal(parseListingText('Price history\nSold 3/2/2019 $250,000').price, undefined);
  assert.equal(parseListingText('Similar homes\n3 bd 2 ba 1,500 sqft $389,000').beds, undefined);
  assert.equal(extractListingEvidence('Zestimate: $430,100').portalEstimateMentioned, true);
});

/* --------------------------------- Facts lists -------------------------------- */

const PORTAL = `Facts & features
Bedrooms: 4
Bathrooms: 3
Full bathrooms: 2
1/2 bathrooms: 1
Living area: 2,140 sqft
Home type: SingleFamily
Year built: 1998
Lot size: 0.25 Acres
Basement: Finished, Walk-Out Access
Cooling: Central Air
Laundry: Main Level
Fireplace features: Gas, Living Room
Fencing: Privacy
Patio and porch details: Deck, Porch
Parking features: Attached Garage, Driveway
Garage spaces: 2
Appliances: Dishwasher, Range, Refrigerator
Interior features: Walk-In Closet(s), Kitchen Island, Walk-In Pantry
Primary bedroom level: Main`;

test('portal-style labelled facts fill listing fields (full + half baths are exact)', () => {
  const out = parseListingText(PORTAL);
  assert.equal(out.beds, '4');
  assert.equal(out.baths, '2.5');
  assert.equal(out.sqft, '2140');
  assert.equal(out.propertyType, 'house');
  assert.equal(out.yearBuilt, '1998');
  assert.match(out.lotSize, /0\.25/);
  assert.equal(labeledListingFields(PORTAL).bathsExact, true);
});

test('portal-style labelled facts become feature evidence and Home Facts candidates with their line', () => {
  for (const [concept, expected] of [['finishedBasement', 'yes'], ['walkoutBasement', 'yes'], ['centralAir', 'yes'], ['firstFloorLaundry', 'yes'],
    ['fireplace', 'yes'], ['privacyFence', 'yes'], ['fencedYard', 'yes'], ['patioDeck', 'yes'], ['attachedGarage', 'yes'], ['driveway', 'yes'],
    ['dishwasher', 'yes'], ['walkInCloset', 'yes'], ['walkInPantry', 'yes'], ['firstFloorPrimary', 'yes']]) {
    assert.equal(answer(PORTAL, concept), expected, concept);
  }
  assert.equal(fact(PORTAL, 'basementCondition'), 'finished');
  assert.equal(fact(PORTAL, 'basementStyle'), 'walkout');
  assert.equal(fact(PORTAL, 'laundryLocation'), 'first_floor');
  assert.equal(fact(PORTAL, 'garageType'), 'attached');
  assert.equal(fact(PORTAL, 'garageSpaces'), '2');
  assert.equal(fact(PORTAL, 'primaryBedroomLocation'), 'Main Floor');
  const evidence = labeledFeatureEvidence(PORTAL).find((item) => item.concept === 'centralAir').evidence[0];
  assert.equal(evidence, 'Cooling: Central Air');
});

test('labels are read by meaning across portal wording (RESO-style synonyms)', () => {
  assert.equal(answer('Has Fireplace: Yes', 'fireplace'), 'yes');
  assert.equal(answer('Fireplaces Total: 2', 'fireplace'), 'yes');
  assert.equal(answer('Cooling Type: Central', 'centralAir'), 'yes');
  assert.equal(answer('Has Private Pool: Yes', 'pool'), 'yes');
  assert.equal(answer('Pool Features: In Ground, Heated', 'pool'), 'yes');
  assert.equal(parseListingText('Bedrooms Total: 3').beds, '3');
  assert.equal(parseListingText('Property Type: Condominium').propertyType, 'condo');
  assert.equal(parseListingText('Home type: Townhouse').propertyType, 'townhome');
  assert.equal(readLabeledFacts('Some Unknown Label: 4').length, 0);
});

/* ------------------------------------ Negation ------------------------------------ */

test('explicit negatives are read as negatives', () => {
  assert.equal(answer('Basement: None', 'basement'), 'no');
  assert.equal(fact('Basement: None', 'basementCondition'), 'none');
  assert.equal(answer('Fireplace: No', 'fireplace'), 'no');
  assert.equal(answer('Fireplaces: 0', 'fireplace'), 'no');
  assert.equal(answer('Pool: None', 'pool'), 'no');
  assert.equal(answer('Cooling: None', 'centralAir'), 'no');
  assert.equal(answer('Fencing: None', 'fencedYard'), 'no');
  assert.equal(fact('Garage: None', 'garageSpaces'), '0');
  assert.equal(fact('Has Garage: No', 'garageSpaces'), '0');
  assert.equal(answer('The home no longer has a pool.', 'pool'), 'no');
  const hoa = extractListingEvidence('Has HOA: No').facts.find((item) => item.concept === 'hasHoa');
  assert.equal(hoa.value, false);
  assert.equal(hoa.matchUse, MATCH_USE.AFTER_CONFIRMATION);
  // "Appliances: None" says nothing about any one appliance.
  assert.equal(answer('Appliances: None', 'dishwasher'), undefined);
});

test('absence is never a negative: text that never mentions a concept leaves it Unknown', () => {
  const texts = [PORTAL, 'Charming ranch on a quiet street.', 'Bedrooms: 3\nBathrooms: 2', '4 bd 2 ba 1,900 sqft\n$350,000', 'Updated kitchen with granite counters.'];
  for (const text of texts) {
    const said = classifyListingText(text);
    for (const item of said.filter((entry) => entry.answer === 'no')) {
      assert.ok(item.evidence.length > 0 && item.evidence.every((line) => line.trim()), `${item.concept} has a stated No`);
    }
  }
  assert.equal(answer('Bedrooms: 3\nBathrooms: 2', 'basement'), undefined);
  assert.equal(answer('Bedrooms: 3\nBathrooms: 2', 'pool'), undefined);
  assert.equal(fact('Bedrooms: 3', 'basementCondition'), undefined);
});

/* --------------------------------- Uncertainty --------------------------------- */

test('hedged, uncertain or shared labelled values stay Unknown', () => {
  assert.equal(answer('Pool: Possible', 'pool'), undefined);
  assert.equal(answer('Basement: Buyer to verify', 'basement'), undefined);
  assert.equal(fact('Basement: Finished (buyer to verify)', 'basementCondition'), undefined);
  assert.equal(answer('Fireplace: Decorative', 'fireplace'), undefined);
  assert.equal(answer('Pool features: Community', 'pool'), undefined);
  assert.equal(answer('Fencing: Partial', 'fencedYard'), undefined);
  assert.equal(answer('Fencing: Invisible', 'fencedYard'), undefined);
  assert.equal(parseListingText('Bedrooms: 4?').beds, undefined);
  assert.equal(parseListingText('Year built: Unknown').yearBuilt, undefined);
  assert.equal(answer('Room for a pool in the backyard.', 'pool'), undefined);
  assert.equal(answer('Possible fourth bedroom; basement could be finished.', 'finishedBasement'), undefined);
});

/* ---------------------------- Historical references ---------------------------- */

test('historical references are context, not current facts', () => {
  assert.equal(answer('The pool was filled in years ago.', 'pool'), undefined);
  assert.equal(answer('Originally had a fireplace in the den.', 'fireplace'), undefined);
  assert.equal(answer('Previously a finished basement.', 'finishedBasement'), undefined);
  assert.equal(answer('Fireplace was removed in 2015.', 'fireplace'), undefined);
  assert.equal(answer('Garage was converted to a family room.', 'attachedGarage'), undefined);
  assert.equal(readListingStatus('Price history\nPending 4/1/2019\nSold 5/1/2019'), null);
});

/* ------------------------------ Conflicting statements ----------------------------- */

test('conflicting statements leave the field Unknown and are reported', () => {
  assert.equal(answer('Fencing: None\nFully fenced yard.', 'fencedYard'), 'conflict');
  assert.equal(parseListingText('4 bd 2 ba\nBedrooms: 3').beds, undefined);
  assert.equal(parseListingText('Bedrooms: 4\nBedrooms: 3').beds, undefined);
  assert.equal(fact('Basement: Finished\nUnfinished basement.', 'basementCondition'), undefined);
  assert.ok(homeFactDisagreements('Basement: Finished\nUnfinished basement.', {}).some((item) => item.field === 'basementCondition' && item.kind === 'unclear'));
  const evidence = extractListingEvidence('Fencing: None\nFully fenced yard.\n123 Main St\n456 Oak Ave');
  assert.deepEqual(evidence.conflicts.map((item) => item.concept).sort(), ['address', 'fencedYard']);
  assert.ok(!evidence.facts.some((item) => item.concept === 'fencedYard'));
  // A portal header that counts a half bath as whole agrees with an exact count.
  assert.equal(parseListingText('4 bd 3 ba\nFull bathrooms: 2\nHalf bathrooms: 1').baths, '2.5');
  assert.equal(parseListingText('4 bd 2.5 ba\nBathrooms: 3').baths, '2.5');
  assert.equal(parseListingText('4 bd 2 ba\nBathrooms: 4').baths, undefined);
});

/* ------------------------------------ Status ------------------------------------ */

test('listing status is read with its capture time; history is not status', () => {
  assert.deepEqual(readListingStatus('Pending\n123 Main St', { capturedAt: '2026-12-15T12:00:00Z' }), { value: 'pending', evidence: 'Pending', capturedAt: '2026-12-15T12:00:00Z' });
  assert.equal(readListingStatus('Status: Coming Soon').value, 'coming_soon');
  assert.equal(readListingStatus('For sale\nPrice cut: $5,000').value, 'active');
  assert.equal(readListingStatus('Active under contract').value, 'contingent');
  assert.equal(readListingStatus('Pending\nOff market').value, 'conflict');
  assert.ok(extractListingEvidence('Pending\nOff market').conflicts.some((item) => item.concept === 'listingStatus'));
  assert.equal(readListingStatus('This home is not pending any offers, call today.'), null);
});

/* ---------------------------- Provenance and Match use ---------------------------- */

test('every finding carries its kind, its Match use, its evidence line, source and capture time', () => {
  const capturedAt = '2026-12-15T12:00:00Z';
  const result = extractListingEvidence(`1234 Example Ln, Ann Arbor, MI 48104\nFor sale\n${PORTAL}\nStunning move-in ready home.`, { capturedAt, source: 'share_text' });
  assert.equal(result.version, 2);
  assert.equal(result.address.value, '1234 Example Ln, Ann Arbor, MI 48104');
  assert.equal(result.status.value, 'active');
  for (const item of result.facts) {
    assert.equal(item.kind, EVIDENCE_KIND.REPORTED_FACT);
    assert.equal(item.source, 'share_text');
    assert.equal(item.capturedAt, capturedAt);
    assert.ok([MATCH_USE.APPLIED, MATCH_USE.AFTER_CONFIRMATION].includes(item.matchUse));
  }
  assert.equal(result.facts.find((item) => item.concept === 'beds').evidence, 'Bedrooms: 4');
  assert.equal(result.facts.find((item) => item.concept === 'fireplace').matchUse, MATCH_USE.AFTER_CONFIRMATION);
  assert.ok(result.claims.length >= 1);
  assert.ok(result.claims.every((item) => item.kind === EVIDENCE_KIND.SUBJECTIVE_CLAIM && item.matchUse === MATCH_USE.NEVER));
  // Deterministic extraction never infers.
  assert.ok(![...result.facts, ...result.claims].some((item) => item.kind === EVIDENCE_KIND.INFERRED_SUGGESTION));
  assert.deepEqual(extractListingEvidence('').facts, []);
});

test('subjective claims are kept as "the listing says" and never become answers', () => {
  const text = 'Move-in ready home with great schools and a quiet street.';
  assert.equal(subjectiveClaims(text).length, 1);
  assert.deepEqual(classifyListingText(text), []);
});

test('nothing is scored until the buyer confirms: extraction leaves Match unchanged', () => {
  const priorities = {
    searchType: 'purchase',
    features: { items: { Fireplace: 'must', 'Finished basement': 'important' } },
    exterior: { items: { Pool: 'nice' } },
  };
  const home = { address: '1234 Example Ln' };
  const before = computeMatch(home, priorities);
  extractListingEvidence(PORTAL);
  const suggestions = suggestListingAnswers(PORTAL, priorities, {});
  assert.ok(suggestions.length >= 0);
  const after = computeMatch(home, priorities);
  assert.deepEqual(after, before);
});
