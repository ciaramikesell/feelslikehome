// PR #224 independent review: property identity and isolation, field-specific
// numerical validation, and negation / uncertainty in labelled values. Each
// case is checked through the parser the import path uses, the evidence
// contract (extractListingEvidence), and, where it applies, the feature and
// Home Facts readers and Add Home's import resolution. All text is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { findListingAddress, fullerListedAddress, labeledListingFields, listingLinks, sameListedAddress, segmentListingText } from '../src/lib/listingExtraction.js';
import { boundElsewhere, draftProperty, findSwitchPlan, linkIsStale, staleListingCheck } from '../src/lib/lookupSession.js';
import { extractListingEvidence } from '../src/lib/extractListing.js';
import {
  listingTextIdentity, parseListingText, parseListingTextDetailed, parseListingTextFindings, pastedTextFits,
} from '../src/lib/matching.js';
import { classifyListingText } from '../src/lib/listingTextAnswers.js';
import { readHomeFactsFromText } from '../src/lib/listingTextHomeFacts.js';
import { mergeImportFields, resolveImport } from '../src/lib/importDomain.js';
import { emptyHome } from '../src/lib/constants.js';

const Z = (n, street = 'Main-St', place = 'Springfield-IL-62701') => `https://www.zillow.com/homedetails/${n}-${street}-${place}/1_zpid/`;

// The whole contract for one text: the conflicts are named once, and a
// contradicted concept is never also reported as a fact.
function contract(text, options = {}) {
  const evidence = extractListingEvidence(text, options);
  const conflicts = evidence.conflicts.map((item) => item.concept);
  assert.equal(new Set(conflicts).size, conflicts.length, `one conflict entry per concept: ${conflicts}`);
  for (const concept of conflicts) {
    assert.ok(!evidence.facts.some((item) => item.concept === concept), `${concept} is a conflict and a fact`);
  }
  // The contract and the import parser agree on every conflicted field.
  const detailed = parseListingTextDetailed(text, null, options);
  for (const concept of Object.keys(detailed.conflicts)) assert.ok(conflicts.includes(concept), `${concept} missing from contract`);
  return { evidence, conflicts, fact: (concept) => evidence.facts.find((item) => item.concept === concept)?.value };
}

// Add Home's import path for pasted text, as runAutofill applies it.
function importInto(text, home = emptyHome()) {
  const result = resolveImport(parseListingTextFindings(text), home);
  return mergeImportFields(home, result.fieldPatch);
}

const feature = (text, concept) => classifyListingText(text).find((item) => item.concept === concept)?.answer;
const homeFact = (text, field) => readHomeFactsFromText(text).find((item) => item.field === field)?.value;

/* ---------------------------- 1. Property identity ---------------------------- */

const DIFFERENT_PROPERTIES = [
  ['units', '1200 Lake Shore Dr Unit 4, Chicago, IL 60610', '1200 Lake Shore Dr Unit 5, Chicago, IL 60610'],
  ['directions', '12 N Main St, Springfield, IL 62701', '12 S Main St, Springfield, IL 62701'],
  ['street suffixes', '12 Main St, Springfield, IL 62701', '12 Main Ave, Springfield, IL 62701'],
  ['cities', '12 Main St, Springfield, IL 62701', '12 Main St, Shelbyville, IL 62565'],
  ['ZIP codes', '12 Main St, Springfield, IL 62701', '12 Main St, Springfield, IL 62704'],
];

for (const [label, a, b] of DIFFERENT_PROPERTIES) {
  test(`identity: two ${label} are two properties, so the address is a conflict`, () => {
    assert.equal(sameListedAddress(a, b), false);
    const text = `${a}\n3 bd 2 ba\n${b}`;
    assert.equal(findListingAddress(text).status, 'conflict');
    const { evidence, conflicts } = contract(text);
    assert.equal(evidence.address.status, 'conflict');
    assert.ok(conflicts.includes('address'));
    assert.equal(parseListingText(text).address, undefined);
    assert.equal(importInto(text).address, '');
    assert.equal(listingTextIdentity(text).status, 'conflict');
  });
}

test('identity: Street / St and a shorter wording of the same address are one property', () => {
  for (const [a, b] of [
    ['12 Main St', '12 Main Street, Springfield, IL 62701'],
    ['12 N Main St Apt 3', '12 North Main Street #3, Springfield, IL 62701'],
    ['12 Main St, Springfield, IL', '12 Main Street, Springfield, IL 62701'],
  ]) {
    assert.equal(sameListedAddress(a, b), true, `${a} ~ ${b}`);
    const text = `${a}\n3 bd 2 ba\nAddress: ${b}`;
    const { evidence, conflicts } = contract(text);
    assert.equal(evidence.address.status, 'found', text);
    assert.ok(!conflicts.includes('address'));
    assert.equal(evidence.address.value, b, 'the fullest wording stands for the property');
  }
});

test('identity: a readable listing link that names another property is a conflict, and no link is taken', () => {
  const text = `${Z(14)}\n12 Main St, Springfield, IL 62701\n3 bd`;
  const { evidence, conflicts } = contract(text);
  assert.equal(evidence.address.status, 'conflict');
  assert.ok(conflicts.includes('address'));
  const fields = parseListingText(text);
  assert.equal(fields.address, undefined);
  assert.equal(fields.listingUrl, undefined);
  assert.equal(listingTextIdentity(text).status, 'conflict');
  // A link passed in by the caller (a shared URL) is held to the same rule.
  assert.equal(extractListingEvidence('12 Main St, Springfield, IL 62701\n3 bd', { urlAddress: '14 Main St, Springfield, IL 62701' }).address.status, 'conflict');
});

test('identity: a listing link that agrees with the text address is kept', () => {
  const text = `${Z(12)}\n12 Main Street, Springfield, IL 62701\n3 bd`;
  const fields = parseListingText(text);
  assert.equal(fields.address, '12 Main Street, Springfield, IL 62701');
  assert.equal(fields.listingUrl, Z(12));
  assert.equal(contract(text).evidence.address.status, 'found');
  assert.deepEqual(listingTextIdentity(text), { status: 'found', address: '12 Main Street, Springfield, IL 62701' });
});

test('identity: a similar-homes card with its own "Facts and features" heading stays set aside', () => {
  const text = `12 Main St, Springfield, IL 62701\nBedrooms: 3\nSimilar homes\n123 Other Ave, Springfield, IL 62701\nFacts and features\nBedrooms: 6\n${Z(123, 'Other-Ave')}`;
  assert.ok(segmentListingText(text).filter((item) => /Bedrooms: 6|Other/.test(item.line)).every((item) => item.kind === 'other_homes'));
  const { evidence, conflicts, fact } = contract(text);
  assert.ok(!conflicts.includes('beds'));
  assert.equal(fact('beds'), '3');
  assert.equal(evidence.address.value, '12 Main St, Springfield, IL 62701');
  assert.equal(parseListingText(text).listingUrl, undefined, 'the similar home\'s link is not this listing');
  assert.deepEqual(listingLinks(text), []);
});

test('identity: an agent or brokerage link is never the listing link', () => {
  const text = '12 Main St, Springfield, IL 62701\n3 bd\nListed by\nhttps://brokerage.example.com/agents/jane';
  assert.equal(parseListingText(text).listingUrl, undefined);
  assert.equal(importInto(text).listingUrl, '');
});

test('identity: pasted text fits a draft only when it is about the same property', () => {
  const b = listingTextIdentity('14 Oak Ave, Springfield, IL 62701\n3 bd 2 ba');
  assert.equal(pastedTextFits('12 Main St, Springfield, IL 62701', b), 'other');
  assert.equal(pastedTextFits('14 Oak Avenue', b), 'fits');
  assert.equal(pastedTextFits('', b), 'fits', 'a draft with no address yet takes the text\'s');
  assert.equal(pastedTextFits('12 Main St', listingTextIdentity('3 bd 2 ba, great yard')), 'fits', 'text naming no property');
  assert.equal(pastedTextFits('12 Main St', listingTextIdentity(`${Z(14)}\n3 bd`)), 'other', 'only the link names it');
  assert.equal(pastedTextFits('12 Main St', listingTextIdentity('12 Main St, Springfield, IL 62701\n12 Main St, Springfield, IL 62704')), 'conflict');
  assert.equal(pastedTextFits('', listingTextIdentity(`${Z(14)}\n12 Main St, Springfield, IL 62701`)), 'conflict');
});

test('identity: Add Home checks the pasted text\'s property before reading anything from it', () => {
  const source = readFileSync(new URL('../src/components/HomeModal.jsx', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('const runAutofill = () => {'), source.indexOf('const confirmAnswer ='));
  const stale = body.indexOf('const stale = staleNow();');
  const guard = body.indexOf('pastedTextFits(');
  const read = body.indexOf('parseListingTextFindings(pasteText');
  assert.ok(stale >= 0 && guard > stale && read > guard, '#211 stale guard, then identity, then reading');
  const refused = body.slice(guard, read);
  assert.match(refused, /if \(fit !== 'fits'\) \{[\s\S]*setParseMsg\([\s\S]*return;\s*\}/);
  assert.doesNotMatch(refused, /setForm|bindPasted|setLinkFor|setImportResult|importApplied/, 'nothing is filled or bound when refused');
});

/* --------------------- 2. Field-specific numerical validation --------------------- */

test('numbers: a "2-car garage" under the Bedrooms label is not a bedroom count', () => {
  for (const text of ['Bedrooms\n2-car garage\nBathrooms\n2', 'Bedrooms: 2-car garage']) {
    assert.equal(parseListingText(text).beds, undefined, text);
    assert.equal(contract(text).fact('beds'), undefined);
    assert.equal(importInto(text).beds, '');
  }
});

for (const text of ['Bedrooms: 3 or 4', 'Bedrooms: 3–4', 'Spacious 3 or 4 bedroom home', '3-4 bedrooms, 2 baths']) {
  test(`numbers: alternatives are a conflict, never one of the values (${text})`, () => {
    const { conflicts, fact } = contract(text);
    assert.equal(fact('beds'), undefined);
    assert.ok(conflicts.includes('beds'));
    assert.equal(importInto(text).beds, '');
  });
}

for (const [label, text] of [
  ['full counts', 'Full bathrooms: 2\nFull bathrooms: 3\nHalf bathrooms: 1'],
  ['totals', 'Bathrooms: 3\nBathrooms: 4'],
  ['half counts', 'Full bathrooms: 2\nHalf bathrooms: 1\nHalf bathrooms: 0'],
  ['an 8-bath header against 2 full and 1 half', '4 bd | 8 ba | 2,000 sqft\nFull bathrooms: 2\nHalf bathrooms: 1'],
]) {
  test(`numbers: repeated, conflicting bathroom ${label} leave baths Unknown`, () => {
    const { conflicts, fact } = contract(text);
    assert.equal(fact('baths'), undefined);
    assert.deepEqual(conflicts.filter((c) => /bath/i.test(c)), ['baths'], 'reported once, as baths');
    assert.equal(importInto(text).baths, '');
    assert.ok(labeledListingFields(text).conflicts.every((c) => c !== 'bathsTotal'));
  });
}

test('numbers: a "3 ba" header for 2 full and 1 half baths is the same home (2.5)', () => {
  const text = '4 bd | 3 ba | 2,000 sqft\nFull bathrooms: 2\nHalf bathrooms: 1';
  const { conflicts, fact } = contract(text);
  assert.equal(fact('baths'), '2.5');
  assert.deepEqual(conflicts, []);
  assert.equal(importInto(text).baths, '2.5');
  assert.equal(parseListingText('3 ba\n2.5 baths').baths, '2.5');
});

test('numbers: hedged inline values are not read', () => {
  assert.equal(parseListingText('Approximately 4 bedrooms, 2 baths').beds, undefined);
  assert.equal(parseListingText('Square feet: approx. 2,100 sqft').sqft, undefined);
  assert.equal(parseListingText('About 1,900 sq ft of living space').sqft, undefined);
  assert.equal(parseListingText('Bedrooms: 4 (buyer to verify)').beds, undefined);
  assert.equal(importInto('Approximately 4 bedrooms').beds, '');
});

test('numbers: an HOA fee is never the purchase price', () => {
  for (const text of ['HOA fee $1,250 annually. 3 bd 2 ba', 'Annual HOA $1,250\n3 bd', 'HOA dues: $1,250/year']) {
    assert.equal(parseListingText(text).price, undefined, text);
    assert.equal(importInto(text).price, '');
  }
  assert.equal(parseListingText('HOA dues: $1,250/year\nList price $425,000').price, '425000');
  assert.equal(parseListingText('Annual HOA $1,250\n$425,000\n3 bd').price, '425000');
  assert.equal(parseListingText('Property taxes $8,400\n$425,000').price, '425000');
});

test('numbers: conflicting inline counts are a conflict; a count of part of the home is not', () => {
  const text = '3 bd 2 ba 1,800 sqft\nThis charming 4 bedroom home';
  const { conflicts, fact } = contract(text);
  assert.equal(fact('beds'), undefined);
  assert.ok(conflicts.includes('beds'));
  assert.equal(importInto(text).beds, '');
  assert.equal(fact('sqft'), '1800');

  const parts = '4 bd 3 ba\n3 bedrooms upstairs and 1 on the main floor';
  assert.equal(contract(parts).fact('beds'), '4');
  assert.deepEqual(contract(parts).conflicts, []);
});

test('numbers: a garage count under its own label needs a parking unit', () => {
  const text = 'Garage spaces: 2 bedrooms';
  assert.equal(parseListingText(text).beds, undefined);
  assert.equal(homeFact(text, 'garageSpaces'), undefined);
  assert.equal(homeFact('Garage spaces: 2', 'garageSpaces'), '2');
});

/* ------------------------------ 3. Negation and uncertainty ------------------------------ */

test('negation: "Cooling: Not central" is not central air', () => {
  for (const text of ['Cooling: Not central', 'Cooling: Window units, no central']) {
    assert.notEqual(feature(text, 'centralAir'), 'yes', text);
    assert.ok(!contract(text).evidence.facts.some((item) => item.concept === 'centralAir' && item.value === 'yes'));
  }
  assert.equal(feature('Cooling: Central air', 'centralAir'), 'yes');
  assert.notEqual(feature('Heating: Central heat', 'centralAir'), 'yes');
});

test('negation: "Fencing: Not fully fenced" is not a fenced yard', () => {
  assert.notEqual(feature('Fencing: Not fully fenced', 'fencedYard'), 'yes');
  assert.equal(feature('Fencing: Fully fenced', 'fencedYard'), 'yes');
  assert.equal(feature('Fencing: None', 'fencedYard'), 'no');
});

test('uncertainty: "Primary bedroom level: Main or upper" says neither', () => {
  const text = 'Primary bedroom level: Main or upper';
  assert.equal(feature(text, 'firstFloorPrimary'), undefined);
  assert.equal(homeFact(text, 'primaryBedroomLocation'), undefined);
  assert.equal(homeFact('Primary bedroom level: Main', 'primaryBedroomLocation'), 'Main Floor');
});

test('labelled values: shared amenities, unrelated numbers and non-working features are not the home\'s', () => {
  assert.notEqual(feature('Fireplace\n2-car garage', 'fireplace'), 'yes');
  assert.notEqual(feature('Fireplace: In clubhouse', 'fireplace'), 'yes');
  assert.notEqual(feature('Fireplace: Not functional', 'fireplace'), 'yes');
  const laundry = 'Laundry: Shared, in building basement';
  assert.notEqual(feature(laundry, 'basement'), 'yes');
  assert.equal(homeFact(laundry, 'laundryLocation'), undefined);
  assert.equal(feature('Fireplace: 2', 'fireplace'), 'yes');
});

test('acceptance stays suggestion-only: no feature is applied to the home by import', () => {
  const text = 'Cooling: Central air\nFencing: Fully fenced\n3 bd 2 ba';
  const home = importInto(text);
  assert.deepEqual(home.checks || {}, emptyHome().checks || {});
  for (const item of contract(text).evidence.facts.filter((f) => ['centralAir', 'fencedYard'].includes(f.concept))) {
    assert.equal(item.matchUse, 'after_confirmation');
  }
});

/* ------------- Second review: identity through Add Home, labelled price ------------- */

const SASS = (n) => `https://www.zillow.com/homedetails/${n}-Sass-Rd-New-Baltimore-MI-48047/${n}0_zpid/`;
const sass = (n) => `${n} Sass Rd, New Baltimore, MI 48047`;

// The bindings runAutofill makes for pasted text (HomeModal.jsx), for a draft
// whose address is `draft` (empty when nothing was entered yet).
function pasteBindings(text, draft = '') {
  const identity = listingTextIdentity(text);
  assert.equal(pastedTextFits(draft, identity), 'fits');
  const textFor = ['found', 'link'].includes(identity.status) ? identity.address : '';
  const readFor = (textFor && fullerListedAddress(draft, textFor)) || '';
  const fields = parseListingText(text);
  return { pastedFor: readFor, link: fields.listingUrl ? { url: fields.listingUrl, address: readFor } : null, address: readFor || draft, fields };
}

test('identity 2: a pasted link that names the property binds the pasted material and the link, with no address in the text', () => {
  const text = `${SASS(51730)}\n4 beds, 2 baths. Walkout basement.`;
  assert.deepEqual(listingTextIdentity(text), { status: 'link', address: sass(51730) });
  const draft = pasteBindings(text);
  assert.equal(draft.pastedFor, sass(51730));
  assert.deepEqual(draft.link, { url: SASS(51730), address: sass(51730) });
  assert.equal(draft.address, sass(51730), 'the empty draft address takes the link\'s identity');

  // Typing another address: #211's Save guard holds the material and the link.
  const form = { ...emptyHome(), address: sass(51731), beds: '4', baths: '2', listingUrl: SASS(51730) };
  const materialFor = draftProperty(form.address, [draft.pastedFor]);
  assert.equal(materialFor, sass(51730));
  const check = staleListingCheck(form, { materialFor, link: draft.link, applied: { beds: '4', baths: '2', listingUrl: SASS(51730) } });
  assert.equal(check.material, true);
  assert.equal(check.link, true);
  assert.equal(check.linkAddress, sass(51730));
  assert.ok(linkIsStale(form, draft.link));
  // Finding another address: the switch is asked about (or a fresh draft), never kept.
  const current = draftProperty('', [draft.pastedFor, draft.link.address]);
  assert.equal(current, sass(51730));
  assert.notEqual(findSwitchPlan(current, sass(51738), ['photo']), 'keep');
  assert.equal(findSwitchPlan(current, sass(51730), ['photo']), 'keep', 'the same property is kept');
});

test('identity 2: a partial text address with a fuller link address keeps and validates the fuller identity', () => {
  const text = `51734 Sass Rd\n${SASS(51734)}\n4 beds, 2 baths.`;
  assert.deepEqual(listingTextIdentity(text), { status: 'found', address: sass(51734) });
  assert.equal(parseListingText(text).address, sass(51734), 'the import fills the fuller address');
  const draft = pasteBindings(text);
  assert.equal(draft.pastedFor, sass(51734));
  // Another city or ZIP for the same street number is another property.
  for (const other of ['51734 Sass Rd, Chesterfield, MI 48051', '51734 Sass Rd, New Baltimore, MI 48051']) {
    assert.equal(pastedTextFits(other, listingTextIdentity(text)), 'other', other);
    assert.ok(boundElsewhere(other, draft.pastedFor), other);
  }
  // A draft with the short form is the same property and is completed.
  assert.equal(pasteBindings(text, '51734 Sass Rd').address, sass(51734));
  // A unit only the text states and a locality only the link states are kept together.
  const unit = `1200 Lake Shore Dr Unit 4\nhttps://www.zillow.com/homedetails/1200-Lake-Shore-Dr-Chicago-IL-60610/1_zpid/\n2 bd`;
  assert.equal(listingTextIdentity(unit).address, '1200 Lake Shore Dr Unit 4, Chicago, IL 60610');
  assert.equal(pastedTextFits('1200 Lake Shore Dr Unit 5, Chicago, IL 60610', listingTextIdentity(unit)), 'other');
  assert.equal(fullerListedAddress('12 Main St', '14 Main St, Springfield, IL 62701'), null);
});

test('identity 2: ordinary addressless pastes bind nothing and fill no address', () => {
  const text = '4 beds, 2 baths. Walkout basement with a wet bar.';
  assert.deepEqual(listingTextIdentity(text), { status: 'none', address: null });
  const draft = pasteBindings(text);
  assert.equal(draft.pastedFor, '');
  assert.equal(draft.link, null);
  assert.equal(draft.address, '');
  assert.equal(pasteBindings(text, '12 Main St').address, '12 Main St', 'the buyer\'s address is left as typed');
  // An unreadable link names no property, so it is bound to none.
  assert.equal(listingTextIdentity('https://example-realty.com/listing/77\n3 bd').status, 'none');
});

test('identity 2: runAutofill binds the text\'s identity, fuller form, to the pasted material and the link', () => {
  const source = readFileSync(new URL('../src/components/HomeModal.jsx', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('const runAutofill = () => {'), source.indexOf('const confirmAnswer ='));
  assert.match(body, /const textFor = identity\.status === 'found' \|\| identity\.status === 'link' \? identity\.address : '';/);
  assert.match(body, /const readFor = \(textFor && fullerListedAddress\(draftFor, textFor\)\) \|\| pastedForRef\.current/);
  assert.match(body, /setLinkFor\(\{ url: pastedFields\.listingUrl, address: readFor \}\)/);
  assert.match(body, /bindPasted\(readFor\)/);
  assert.match(body, /const next = \{ \.\.\.merged, \.\.\.identityAddress, checks: rerun\.checks \};/);
});

test('price: a labelled amount passes the same context check as any other amount', () => {
  for (const text of ['Price: $2,500/mo', 'Price: $2,500 per month\n3 bd', 'List price: $24,000 per year', 'Price: $1,250 annually (HOA)',
    'HOA price: $1,250', 'Rent price: $2,400', 'Asking price: $45,000 per year in fees', 'Original list price: $475,000']) {
    assert.equal(parseListingText(text).price, undefined, text);
    assert.equal(contract(text).fact('price'), undefined, text);
    assert.equal(importInto(text).price, '', text);
  }
  assert.equal(parseListingText('Price: $25,000/yr\n$425,000').price, '425000');
  assert.equal(parseListingText('Original list price: $475,000\nList price: $450,000').price, '450000');
  assert.equal(parseListingText('List price: $425,000').price, '425000');
  assert.equal(parseListingText('Price: $399,900\n3 bd 2 ba').price, '399900');
});

test('price: different stated purchase prices, or alternatives, stay Unknown with conflict evidence', () => {
  for (const [text, lines] of [
    ['List price: $425,000\nPrice: $450,000', ['List price: $425,000', 'Price: $450,000']],
    ['$425,000\nList price: $450,000', ['List price: $450,000', '$425,000']],
    ['Price: $400,000 or $425,000', ['Price: $400,000 or $425,000']],
    ['Price: $400,000 - $425,000', ['Price: $400,000 - $425,000']],
    ['$400,000 – $425,000\n3 bd', ['$400,000 – $425,000']],
  ]) {
    const { evidence, conflicts, fact } = contract(text);
    assert.equal(fact('price'), undefined, text);
    assert.ok(conflicts.includes('price'), text);
    assert.deepEqual(evidence.conflicts.find((c) => c.concept === 'price').evidence, lines, text);
    assert.equal(importInto(text).price, '', text);
  }
});

test('price: rental searches keep the monthly rent, never a fee stated per month', () => {
  for (const [text, rent] of [['$2,400/mo\n2 bd 1 ba', '2400'], ['Rent: $2,400\nPet fee $50/mo', '2400'], ['HOA $120/month\n$2,400/mo', '2400'], ['Parking $150/mo\nRent: $2,400', '2400']]) {
    assert.equal(parseListingText(text, 'rental').price, rent, text);
  }
  assert.equal(parseListingText('Pet fee $50/mo', 'rental').price, undefined);
});

/* --------------- Final review: every price candidate, complementary address parts --------------- */

test('price: every plausible amount is a candidate, so a second purchase price further down is a conflict', () => {
  for (const [text, lines] of [
    ['$425,000\n3 bd 2 ba\nGreat value at $450,000', ['$425,000', 'Great value at $450,000']],
    ['$425,000 | 3 bd\nOffered at $399,000 to a quick buyer.\nList price: $425,000', ['Offered at $399,000 to a quick buyer.', 'List price: $425,000', '$425,000 | 3 bd']],
  ]) {
    const { evidence, conflicts, fact } = contract(text);
    assert.equal(fact('price'), undefined, text);
    assert.ok(conflicts.includes('price'), text);
    assert.deepEqual(evidence.conflicts.find((c) => c.concept === 'price').evidence, lines, text);
    assert.equal(importInto(text).price, '', text);
  }
  // The same price stated twice, and amounts that are not the price, are not a conflict.
  assert.equal(parseListingText('$425,000\n3 bd\nPriced at $425,000!').price, '425000');
  assert.equal(parseListingText('$425,000\nTaxes $8,400\nSeller credit $15,000\nHOA $1,250 annually').price, '425000');
  assert.equal(parseListingText('$425,000\nTaxes\n$8,400').price, '425000', 'a word on the next line never rejects the amount');
  assert.equal(contract('$425,000\nZestimate $440,000').fact('price'), '425000');
});

test('price: an annual, weekly or per-square-foot rent is never the monthly rent, and two monthly rents conflict', () => {
  for (const text of ['Rent: $28,800 per year', '$28,800/yr\n2 bd', 'Rent: $600 per week', 'Rent: $28,800 annually']) {
    assert.equal(parseListingText(text, 'rental').price, undefined, text);
  }
  assert.equal(parseListingText('Rent: $28,800 annually\n$2,400/mo', 'rental').price, '2400');
  assert.equal(parseListingText('$2,400/mo\nRent: $2,400', 'rental').price, '2400', 'the same rent twice');
  const text = '$2,400/mo\n2 bd\nAlso $2,600/mo for the top floor';
  const detailed = parseListingTextDetailed(text, 'rental');
  assert.equal(detailed.fields.price, undefined);
  assert.deepEqual(detailed.conflicts.price, ['$2,400/mo', 'Also $2,600/mo for the top floor']);
  const evidence = extractListingEvidence(text, { searchType: 'rental' });
  assert.ok(evidence.conflicts.some((c) => c.concept === 'price'));
  assert.ok(!evidence.facts.some((f) => f.concept === 'price'));
});

test('identity: a fuller address keeps every component either wording states', () => {
  for (const [a, b, joined] of [
    ['12 Main St Unit 4, Springfield, IL', '12 Main St, IL 62701', '12 Main St Unit 4, Springfield, IL 62701'],
    ['12 Main St, IL 62701', '12 Main St Unit 4, Springfield, IL', '12 Main St Unit 4, Springfield, IL 62701'],
    ['12 Main St, Springfield', '12 Main St, IL 62701', '12 Main St, Springfield, IL 62701'],
    ['12 Main St Unit 4', '12 Main St, Springfield, IL 62701', '12 Main St Unit 4, Springfield, IL 62701'],
    ['12 Main St', '12 N Main St, Springfield, IL 62701', '12 N Main St, Springfield, IL 62701'],
    ['51734 Sass Rd', '51734 Sass Rd, New Baltimore, MI 48047', '51734 Sass Rd, New Baltimore, MI 48047'],
  ]) {
    assert.equal(fullerListedAddress(a, b), joined, `${a} + ${b}`);
    assert.ok(sameListedAddress(joined, a) && sameListedAddress(joined, b));
  }
  // A wording that already states everything is kept as written.
  assert.equal(fullerListedAddress('12 Main Street, Springfield, IL 62701', '12 Main St'), '12 Main Street, Springfield, IL 62701');
  // Different properties never combine.
  assert.equal(fullerListedAddress('12 Main St Unit 4', '12 Main St Unit 5, Springfield, IL'), null);
  assert.equal(fullerListedAddress('12 Main St, Springfield, IL', '12 Main St, Shelbyville, IL 62565'), null);
  // Through the import path: the text's unit and city, the link's ZIP.
  const text = '12 Main St Unit 4, Springfield, IL\nhttps://www.zillow.com/homedetails/12-Main-St-IL-62701/1_zpid/\n2 bd';
  const link = listingTextIdentity(text);
  assert.deepEqual(link, { status: 'found', address: '12 Main St Unit 4, Springfield, IL 62701' });
  assert.equal(parseListingText(text).address, '12 Main St Unit 4, Springfield, IL 62701');
  assert.equal(pastedTextFits('12 Main St Unit 5, Springfield, IL', link), 'other');
});
