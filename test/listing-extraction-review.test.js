// PR #224 independent review: property identity and isolation, field-specific
// numerical validation, and negation / uncertainty in labelled values. Each
// case is checked through the parser the import path uses, the evidence
// contract (extractListingEvidence), and, where it applies, the feature and
// Home Facts readers and Add Home's import resolution. All text is synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { findListingAddress, labeledListingFields, listingLinks, sameListedAddress, segmentListingText } from '../src/lib/listingExtraction.js';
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
