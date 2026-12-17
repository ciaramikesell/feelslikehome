// Extraction V2: listing-transcript acceptance checklist (34 synthetic cases,
// docs/extraction-v2.md §Multiline) and regressions for the multiline failure
// modes found on screenshot-OCR-style text: a label and its value on separate
// lines, bare labels, two-column tables read as all labels then all values,
// wrapped values and split addresses. All text is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractListingEvidence } from '../src/lib/extractListing.js';
import { parseListingText } from '../src/lib/matching.js';
import { classifyListingText } from '../src/lib/listingTextAnswers.js';
import { suggestHomeFacts } from '../src/lib/listingTextHomeFacts.js';
import { normalizeListingText, segmentListingText } from '../src/lib/listingExtraction.js';

const R = (t) => extractListingEvidence(t, { capturedAt: '2026-12-15T12:00:00Z' });
const fact = (r, c) => r.facts.find((f) => f.concept === c)?.value;
const conflict = (r, c) => r.conflicts.some((f) => f.concept === c);
const answer = (text, concept) => classifyListingText(text).find((item) => item.concept === concept)?.answer;

const C = [
 // Multiline
 ['M1','Label and value on one line (baseline)','Bedrooms: 4\nBasement: Finished', r=>fact(r,'beds')==='4'&&fact(r,'basementCondition')==='finished'],
 ['M2','Label line, value on next line','Bedrooms\n4\nBathrooms\n2.5', r=>fact(r,'beds')==='4'&&fact(r,'baths')==='2.5'],
 ['M3','Label with colon, value on next line','Basement:\nFinished, Walk-out', r=>fact(r,'basementCondition')==='finished'&&fact(r,'walkoutBasement')==='yes'],
 ['M4','Negative value on the next line is not read as Yes','Fireplace\nNone', r=>fact(r,'fireplace')!=='yes'],
 ['M5','Negative value on the next line is read as No','Fireplace\nNone', r=>fact(r,'fireplace')==='no'],
 ['M6','Two-column OCR (labels, then values) never produces a Yes from a bare label','Fireplace\nPool\nBasement\nNone\nNone\nNone', r=>!['fireplace','pool','basement'].some(c=>fact(r,c)==='yes')],
 ['M7','Value list wrapped onto a second line','Interior features: Walk-In Closet(s), Kitchen\nIsland, Walk-In Pantry', r=>fact(r,'walkInCloset')==='yes'&&fact(r,'walkInPantry')==='yes'],
 ['M8','Header stats split one token per line','4\nbd\n2.5\nba\n2,140\nsqft', r=>fact(r,'beds')==='4'&&fact(r,'baths')==='2.5'&&fact(r,'sqft')==='2140'],
 ['M9','Street and City/State/ZIP on two lines','1234 Example Ln\nAnn Arbor, MI 48104', r=>r.address.value==='1234 Example Ln, Ann Arbor, MI 48104'],
 ['M10','House number split from street name','1234\nExample Ln\nAnn Arbor, MI 48104', r=>r.address.status==='found'],
 ['M11','Facts list from two screenshots in sequence (same labels repeated, same values)','Bedrooms: 4\nBathrooms: 3\n---\nBedrooms: 4\nGarage spaces: 2', r=>fact(r,'beds')==='4'&&!conflict(r,'beds')],
 // Negation
 ['N1','Labelled negatives','Basement: None\nHas HOA: No\nFireplaces: 0', r=>fact(r,'basement')==='no'&&fact(r,'hasHoa')===false&&fact(r,'fireplace')==='no'],
 ['N2','Prose negative','No garage. No basement.', r=>fact(r,'garageSpaces')==='0'&&fact(r,'basementCondition')==='none'],
 ['N3','"No longer" is a current negative','The home no longer has a pool.', r=>fact(r,'pool')==='no'],
 ['N4','Negation elsewhere in the sentence does not flip a feature','No HOA, but a private in-ground pool.', r=>fact(r,'pool')==='yes'&&fact(r,'hasHoa')===false],
 ['N5','"Appliances: None" says nothing about a dishwasher','Appliances: None', r=>fact(r,'dishwasher')===undefined],
 ['N6','Absence is never No','Charming 3 bedroom ranch.', r=>!r.facts.some(f=>f.value==='no'||f.value===false)],
 // Conflicts
 ['C1','Labelled vs header count','4 bd 2 ba\nBedrooms: 3', r=>fact(r,'beds')===undefined],
 ['C2','Labelled None vs prose Yes','Fencing: None\nFully fenced backyard.', r=>conflict(r,'fencedYard')&&fact(r,'fencedYard')===undefined],
 ['C3','Two addresses','123 Main St, Ann Arbor, MI 48104\n456 Oak Ave, Detroit, MI 48201', r=>conflict(r,'address')&&r.address.value===null],
 ['C4','Two statuses','Pending\nOff market', r=>conflict(r,'listingStatus')&&r.status===null],
 ['C5','Basement finished vs unfinished','Basement: Finished\nUnfinished basement.', r=>fact(r,'basementCondition')===undefined&&conflict(r,'basementCondition')],
 ['C6','Header half-bath convention agrees','4 bd 3 ba\nFull bathrooms: 2\nHalf bathrooms: 1', r=>fact(r,'baths')==='2.5'],
 // Historical
 ['H1','Past sale is not the price','Last sold for $250,000 in 2019\n$425,000', r=>fact(r,'price')==='425000'],
 ['H2','Price history block is not the price or status','Price history\nSold 3/2/2019 $250,000\nPending 2/1/2019', r=>fact(r,'price')===undefined&&r.status===null],
 ['H3','Removed or filled-in features stay Unknown','The pool was filled in. Fireplace was removed in 2015.', r=>fact(r,'pool')===undefined&&fact(r,'fireplace')===undefined],
 ['H4','Converted garage stays Unknown','Garage was converted to a family room.', r=>fact(r,'attachedGarage')===undefined&&fact(r,'garageSpaces')===undefined],
 ['H5','Portal estimate is never read','Zestimate: $430,100', r=>fact(r,'price')===undefined&&r.portalEstimateMentioned],
 // Incomplete / uncertain
 ['I1','Facts only, no address: nothing invented','Bedrooms: 3\nBathrooms: 2', r=>r.address.status==='none'&&fact(r,'beds')==='3'],
 ['I2','Hedged values stay Unknown','Pool: Possible\nBasement: Buyer to verify\nBedrooms: 4?', r=>fact(r,'pool')===undefined&&fact(r,'basement')===undefined&&fact(r,'beds')===undefined],
 ['I3','Cut-off screenshot (truncated last line) does not invent a value','Bedrooms: 4\nBathr', r=>fact(r,'beds')==='4'&&fact(r,'baths')===undefined],
 ['I4','Empty or whitespace text','   ', r=>r.facts.length===0&&r.address.status==='none'],
 ['I5','Similar-homes block does not leak','123 Main St\nSimilar homes\n3 bd 2 ba 1,500 sqft $389,000', r=>fact(r,'beds')===undefined&&fact(r,'price')===undefined],
 ['I6','Marketing claims are kept apart, never Match','Move-in ready with great schools.', r=>r.claims.length===1&&r.facts.length===0],
];

test('acceptance checklist: all 34 synthetic transcript cases pass', () => {
  assert.equal(C.length, 34);
  for (const [id, name, text, check] of C) assert.ok(check(R(text)), `${id} ${name}`);
});

test('a label and its value on separate lines are read together (with or without a colon)', () => {
  assert.equal(answer('Fireplace\nNone', 'fireplace'), 'no');
  assert.equal(answer('Fireplace:\nGas, Living Room', 'fireplace'), 'yes');
  assert.equal(answer('Pool\nNo', 'pool'), 'no');
  assert.equal(answer('Cooling\nCentral Air', 'centralAir'), 'yes');
  assert.deepEqual(suggestHomeFacts('Basement\nPartially finished', {}).map((s) => s.value), ['partially_finished']);
  assert.deepEqual(suggestHomeFacts('Laundry\nMain Level', {}).map((s) => s.value), ['first_floor']);
  const p = parseListingText('Bedrooms\n4\nBathrooms\n2.5\nYear built\n1998\nHome type\nSingle Family');
  assert.deepEqual([p.beds, p.baths, p.yearBuilt, p.propertyType], ['4', '2.5', '1998', 'house']);
});

test('a bare feature label never establishes a positive fact by itself', () => {
  for (const text of ['Fireplace', 'Fireplace\n', 'Basement:', '• Deck', '• Fireplace\n• Pool', 'Fireplace\nPool\nBasement']) {
    assert.ok(!classifyListingText(text).some((item) => item.answer === 'yes'), JSON.stringify(text));
    assert.ok(!R(text).facts.some((f) => f.value === 'yes'), JSON.stringify(text));
  }
  // A described feature is still read ("• Gas fireplace").
  assert.equal(answer('• Gas fireplace', 'fireplace'), 'yes');
  // An unrelated next line does not turn the label into a mention.
  assert.equal(answer('Fireplace\nHardwood floors throughout', 'fireplace'), undefined);
  assert.equal(answer('Fireplace\nThe kitchen was updated in 2019.', 'fireplace'), undefined);
});

test('an explicit negative value overrides the presence of the label', () => {
  assert.equal(answer('Fireplace\nNone', 'fireplace'), 'no');
  assert.equal(answer('Fireplaces:\n0', 'fireplace'), 'no');
  assert.equal(fact(R('Basement\nNone'), 'basementCondition'), 'none');
  assert.equal(fact(R('Has HOA\nNo'), 'hasHoa'), false);
});

test('missing, ambiguous or conflicting multiline values stay Unknown', () => {
  // Missing: label at the end of the text, or followed by another label.
  assert.equal(parseListingText('Bedrooms\n4\nBathrooms').baths, undefined);
  assert.equal(answer('Fireplace\nBedrooms: 4', 'fireplace'), undefined);
  // Ambiguous: hedged or shared values.
  assert.equal(answer('Fireplace\nPossible', 'fireplace'), undefined);
  assert.equal(answer('Pool\nCommunity', 'pool'), undefined);
  // Ambiguous: a two-column table read as all labels, then all values.
  const twoColumn = R('Fireplace\nPool\nBasement\nNone\nYes\nFinished');
  for (const concept of ['fireplace', 'pool', 'basement', 'finishedBasement']) assert.equal(fact(twoColumn, concept), undefined, concept);
  // Conflicting: a multiline None beside prose that says otherwise.
  const fence = R('Fencing\nNone\nFully fenced backyard.');
  assert.ok(conflict(fence, 'fencedYard'));
  assert.equal(fact(fence, 'fencedYard'), undefined);
});

test('multiline parsing never pairs a label with an unrelated following line', () => {
  const pairs = (text) => segmentListingText(text).map((item) => item.line);
  // Sentences, stats lines, addresses, other labels, headings and bullets are never values.
  assert.deepEqual(pairs('Fireplace\nFully fenced backyard with mature trees.'), ['Fully fenced backyard with mature trees.']);
  assert.deepEqual(pairs('Bedrooms\n3 ba'), ['3 ba']);
  assert.deepEqual(pairs('Fireplace\n1234 Example Ln, Ann Arbor, MI 48104'), ['1234 Example Ln, Ann Arbor, MI 48104']);
  assert.deepEqual(pairs('Fireplace\nBedrooms: 4'), ['Bedrooms: 4']);
  assert.deepEqual(pairs('Fireplace\nPrice history\nSold 2019 $250,000'), ['Price history', 'Sold 2019 $250,000']);
  assert.deepEqual(pairs('Fireplace\n• Gas'), ['Gas']);
  // A bare label that is also a section heading stays a heading when nothing follows it.
  assert.deepEqual(segmentListingText('Basement\nBasement: Unfinished').map((item) => [item.line, item.heading]), [['Basement', true], ['Basement: Unfinished', false]]);
});

test('split stats and split addresses are joined', () => {
  const p = parseListingText('4\nbd\n2.5\nba\n2,140\nsqft');
  assert.deepEqual([p.beds, p.baths, p.sqft], ['4', '2.5', '2140']);
  assert.equal(R('1234\nExample Ln\nAnn Arbor, MI 48104').address.value, '1234 Example Ln, Ann Arbor, MI 48104');
  // A number and a label on the next line are not a count ("4" / "Bathrooms: 2").
  assert.equal(parseListingText('Bedrooms: 4\nBathrooms: 2').baths, '2');
});

test('single-line extraction is unchanged', () => {
  assert.equal(answer('Fireplace: None', 'fireplace'), 'no');
  assert.equal(answer('Fireplace features: Gas, Living Room', 'fireplace'), 'yes');
  assert.equal(answer('Cooling: Central Air', 'centralAir'), 'yes');
  assert.equal(answer('Pool features: Community', 'pool'), undefined);
  assert.equal(answer('Gas fireplace in the living room.', 'fireplace'), 'yes');
  assert.equal(answer('No fireplace.', 'fireplace'), 'no');
  assert.equal(normalizeListingText('Bedrooms\uFF1A 4 • Bathrooms: 2'), 'Bedrooms: 4\nBathrooms: 2');
  const p = parseListingText('4 bd 2.5 ba 2,140 sqft\n1234 Example Ln, Ann Arbor, MI 48104\n$425,000');
  assert.deepEqual([p.beds, p.baths, p.sqft, p.price, p.address], ['4', '2.5', '2140', '425000', '1234 Example Ln, Ann Arbor, MI 48104']);
});
