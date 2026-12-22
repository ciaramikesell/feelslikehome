// Package 5c (docs/property-evidence-match-spec.md §7, §8, §9): intelligent
// confirmation ordering and private, device-local dismissals.
// AC-O1 (tier, impact, deterministic ties), AC-O2 (every item reachable;
// median reported), AC-P1 (dismissals device-local, scoped, never an answer),
// AC-P3 (Unknown is not a mismatch; members independent). Local fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('./support/aliasHooks.mjs', import.meta.url);
const S = await import('./support/addHomeSession.mjs');
const D = await import('./support/rentcastDocumentedShapes.js');
const O = await import('../src/lib/confirmationOrder.js');
const X = await import('../src/lib/evidenceDismissals.js');
const C = await import('../src/lib/evidenceConflicts.js');
const { computeMatch } = await import('../src/lib/matching.js');
const { EXTRACTED_FACTS_AUTO_APPLY } = await import('../src/lib/propertyEvidence.js');
const { normalizePriorities } = await import('../src/lib/constants.js');
const { addCriterion, setGaragePreference } = await import('../src/lib/searchProfile.js');
const { savedListingAnswers, recordListingAnswers, recordPresenceAnswers } = await import('../src/lib/listingTextAnswers.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const ADDRESS = D.DOC_ADDRESS;
const OTHER = '200 Other Rd, Testville, MI 48000';

const recordFor = (address, feature = {}, property = {}) => S.lookupAnswer(
  D.documentedProperty({ formattedAddress: address, ...property, features: { ...D.documentedProperty().features, ...feature } }),
  D.documentedSaleListing({ formattedAddress: address }), address,
);
const text = (address, lines = [], beds = 4) => [address, '$289,000', `${beds} bd 2 ba 1,650 sqft`, ...lines].join('\n');
const savedHome = (session, extra = {}) => ({ ...S.saveArgs(session, { addedBy: 'owner' }).home, id: 'home-1', checks: {}, ...extra });

function profile({ beds = null, hoa = null, fireplace = null, primary = null, garage = null, searchType = 'purchase' } = {}) {
  let p = normalizePriorities({ searchType });
  if (beds) p.bedsMin = { value: 4, tier: beds };
  if (hoa) p = addCriterion(p, { categoryKey: 'location', label: 'No HOA', kind: 'check' }, hoa);
  if (fireplace) p = addCriterion(p, { categoryKey: 'features', label: 'Fireplace', kind: 'check' }, fireplace);
  if (primary) p = addCriterion(p, { categoryKey: 'features', label: 'First-Floor Primary', kind: 'check' }, primary);
  if (garage) p = setGaragePreference(addCriterion(p, { categoryKey: 'exterior', label: 'Garage', kind: 'check' }, garage), 'any');
  return p;
}

// What HomeOverlay passes for this member (the same three readers, same precedence).
function memberAnswers(home, priorities) {
  const pasted = savedListingAnswers(home.listingImport, priorities, home.checks, { address: home.address });
  const record = [...recordListingAnswers(home.listingImport, priorities, home.checks, { address: home.address }), ...recordPresenceAnswers(home, priorities, home.checks)];
  return [...pasted, ...record.filter((item) => !pasted.some((p) => p.key === item.key))];
}
function order(home, priorities, options = {}) {
  const built = O.confirmationItems(home, { listingAnswers: memberAnswers(home, priorities) });
  return { built, ordered: O.orderConfirmations({ home, priorities, ...built, ...options }) };
}
const keys = (list) => list.map((item) => item.key);

// One home with a beds disagreement, a No HOA offer, a fireplace line, a claim.
const richSession = () => S.lookup(
  S.paste(S.newSession(ADDRESS), text(ADDRESS, ['No HOA. Gorgeous sun-filled kitchen.', 'Fireplace: Yes'])),
  recordFor(ADDRESS, { floorCount: 1 }),
);
const rich = () => savedHome(richSession());

/* ----------------------------- AC-O1: ordering ----------------------------- */

test('AC-O1: different priorities produce different question orders for the same home', () => {
  const home = rich();
  const bedsFirst = order(home, profile({ beds: 'must', hoa: 'nice', fireplace: 'important' })).ordered;
  const hoaFirst = order(home, profile({ beds: 'nice', hoa: 'must', fireplace: 'important' })).ordered;
  const fireFirst = order(home, profile({ beds: 'nice', hoa: 'important', fireplace: 'must' })).ordered;
  assert.equal(bedsFirst.next[0].key, 'conflict:beds:3|4');
  assert.equal(hoaFirst.next[0].key, 'offer:hasHoa:false');
  assert.equal(fireFirst.next[0].key, 'personal:features:Fireplace');
  assert.notDeepEqual(keys(bedsFirst.ranked), keys(hoaFirst.ranked));
  assert.notDeepEqual(keys(hoaFirst.ranked), keys(fireFirst.ranked));
});

test('AC-O1: tiers rank Must, Important, Nice; a conflict sits in the tier of the criterion it affects', () => {
  const home = rich();
  const { ordered } = order(home, profile({ beds: 'nice', hoa: 'important', fireplace: 'must' }));
  assert.deepEqual(ordered.ranked.map((item) => [item.key, item.tier]), [
    ['personal:features:Fireplace', 'must'],
    ['offer:hasHoa:false', 'important'],
    ['conflict:beds:3|4', 'nice'],
  ]);
  // Without the bedrooms priority the disagreement touches nothing selected: More we found.
  const none = order(home, profile({ hoa: 'important' })).ordered;
  assert.ok(keys(none.found).includes('conflict:beds:3|4'));
  assert.ok(!keys(none.ranked).includes('conflict:beds:3|4'));
});

test('AC-O1: within a tier, the larger change in this member’s Match comes first (computeMatch on copies)', () => {
  const home = { ...rich(), beds: '', baths: '' };
  const priorities = profile({ beds: 'important', hoa: 'important' });
  priorities.bathsMin = { value: 2, tier: 'important' };
  // Two synthetic items in the same tier: one can settle two Important criteria, one only one.
  const one = { type: 'conflict', key: 'conflict:z-one', candidates: [{ shared: { beds: '4' } }, { shared: { beds: '3' } }] };
  const two = { type: 'conflict', key: 'conflict:a-two', candidates: [{ shared: { beds: '4', baths: '2' } }, { shared: { beds: '3', baths: '1' } }] };
  const a = O.confirmationImpact(one, home, priorities);
  const b = O.confirmationImpact(two, home, priorities);
  assert.equal(a.tier, 'important');
  assert.equal(b.tier, 'important');
  const ordered = O.orderConfirmations({ home, priorities, items: [one, two] });
  assert.equal(b.impact >= a.impact, true);
  // Equal swing here (both can take Match from nothing to 100%): the catalogue
  // order breaks it, then the kind, then the key; the result never depends on input order.
  const reversed = O.orderConfirmations({ home, priorities, items: [two, one] });
  assert.deepEqual(keys(ordered.ranked), keys(reversed.ranked));
  // A different baseline: with beds known and met, settling baths swings more.
  const known = { ...home, beds: '4' };
  const bathsOnly = { type: 'conflict', key: 'conflict:baths', candidates: [{ shared: { baths: '1' } }, { shared: { baths: '2' } }] };
  const bedsOnly = { type: 'conflict', key: 'conflict:beds', candidates: [{ shared: { beds: '4' } }] };
  const swing = O.orderConfirmations({ home: known, priorities, items: [bedsOnly, bathsOnly] });
  assert.deepEqual(keys(swing.ranked), ['conflict:baths'], 'a value that changes nothing is not a question for this member');
  assert.deepEqual(keys(swing.found), ['conflict:beds']);
});

test('AC-O1: deterministic ties: must-have change, then catalogue order, then kind, then key', () => {
  const base = { tier: 'must', impact: 0.5, mustChange: false, catalogue: 3, type: 'offer', key: 'b' };
  const cmp = (a, b) => O.compareConfirmations({ ...base, ...a }, { ...base, ...b });
  assert.ok(cmp({ tier: 'must' }, { tier: 'important' }) < 0);
  assert.ok(cmp({ tier: 'nice' }, { tier: 'important' }) > 0);
  assert.ok(cmp({ impact: 0.6 }, { impact: 0.5 }) < 0);
  assert.ok(cmp({ mustChange: true }, { mustChange: false }) < 0, 'could change whether a must-have is met');
  assert.ok(cmp({ catalogue: 1 }, { catalogue: 2 }) < 0);
  assert.ok(cmp({ type: 'conflict' }, { type: 'personal' }) < 0);
  assert.ok(cmp({ key: 'a' }, { key: 'b' }) < 0);
  assert.equal(cmp({}, {}), 0);
  // Order of input never matters.
  const home = rich();
  const priorities = profile({ beds: 'important', hoa: 'important', fireplace: 'important' });
  const built = O.confirmationItems(home, { listingAnswers: memberAnswers(home, priorities) });
  const forward = O.orderConfirmations({ home, priorities, ...built });
  const backward = O.orderConfirmations({ home, priorities, ...built, items: [...built.items].reverse() });
  assert.deepEqual(keys(forward.ranked), keys(backward.ranked));
});

test('impact is worked out on copies: no stored answer, shared fact, evidence or score is touched', () => {
  const home = rich();
  const priorities = profile({ beds: 'must', hoa: 'important', fireplace: 'nice' });
  const before = JSON.stringify({ home, priorities });
  const match = JSON.stringify(computeMatch(home, priorities));
  const deepFreeze = (value) => { if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value); } return value; };
  deepFreeze(home); deepFreeze(priorities);
  order(home, priorities);
  assert.equal(JSON.stringify({ home, priorities }), before);
  assert.equal(JSON.stringify(computeMatch(home, priorities)), match);
  const source = read('src/lib/confirmationOrder.js');
  assert.doesNotMatch(source, /supabase|fetch\(|saveHome|localStorage|sessionStorage/);
});

test('recomputed whenever priorities, facts, evidence or member answers change; answered criteria are never asked again', () => {
  const priorities = profile({ beds: 'must', hoa: 'important', fireplace: 'nice' });
  const home = rich();
  assert.deepEqual(keys(order(home, priorities).ordered.ranked), ['conflict:beds:3|4', 'offer:hasHoa:false', 'personal:features:Fireplace']);
  // A saved value that merely equals one side stays a question until a member chooses (5b)…
  assert.ok(keys(order({ ...home, beds: '4' }, priorities).ordered.ranked).includes('conflict:beds:3|4'));
  // …and a member's choice settles it for everyone.
  const evidence = home.listingImport.evidence;
  const chosen = { ...home, beds: '4', listingImport: { ...home.listingImport, evidence: { ...evidence, attribution: { ...(evidence.attribution || {}), beds: { action: 'chose_in_conflict', userId: 'owner', value: '4', at: '2026-12-22T10:00:00Z' } } } } };
  assert.equal(C.savedConflicts(chosen).conflicts[0].state, 'chosen');
  assert.ok(!keys(order(chosen, priorities).ordered.ranked).includes('conflict:beds:3|4'));
  // A shared No HOA was confirmed: not offered again.
  assert.ok(!keys(order({ ...home, hasHoa: false }, priorities).ordered.ranked).includes('offer:hasHoa:false'));
  // This member answered Fireplace (Yes or No): never asked again.
  for (const answer of [true, 'no']) {
    assert.ok(!keys(order({ ...home, checks: { 'features:Fireplace': answer } }, priorities).ordered.ranked).includes('personal:features:Fireplace'));
  }
  // The evidence changed (no paste any more): its items are gone.
  const recordOnly = savedHome(S.lookup(S.newSession(ADDRESS), recordFor(ADDRESS)));
  assert.deepEqual(keys(order(recordOnly, priorities).ordered.ranked), []);
});

test('subjective claims are kept apart; sources, dates and short quotes are preserved; listing metadata is not evidence', () => {
  const { built, ordered } = order(rich(), profile({ beds: 'must' }));
  assert.equal(ordered.claims.length, 1);
  assert.equal(ordered.claims[0].quote, 'Gorgeous sun-filled kitchen.');
  assert.equal(ordered.claims[0].source, 'Listing you pasted');
  assert.ok(ordered.claims[0].date);
  assert.ok(!ordered.ranked.some((item) => item.type === 'claim'));
  const fireplace = built.info.find((item) => item.concept === 'fireplace');
  assert.deepEqual([fireplace.source, fireplace.quote], ['Listing you pasted', 'Fireplace: Yes']);
  for (const item of built.info) {
    assert.ok(item.source && item.date, `${item.key} has a source and date`);
    assert.doesNotMatch(item.concept, /status|listedDate|lastSeenDate|mls/);
  }
  const beds = ordered.ranked.find((item) => item.type === 'conflict');
  assert.deepEqual(beds.conflict.options.flatMap((option) => option.sources.map((source) => Boolean(source.label && source.date))), [true, true]);
});

test('personal suggestions carry their source, date and quote; Yes/No are the member’s own answers, never shared', () => {
  const home = rich();
  const priorities = profile({ fireplace: 'must' });
  const item = order(home, priorities).ordered.next[0];
  assert.deepEqual([item.type, item.scope, item.criterionKey, item.source, item.quote], ['personal', 'personal', 'features:Fireplace', 'Listing you pasted', 'Fireplace: Yes']);
  assert.ok(item.date);
  assert.deepEqual(item.answers, [true, 'no']);
  assert.equal(item.candidates, undefined, 'never a shared patch');
});

test('pasted Home Facts not yet added join the one queue (for this property only), not a second checklist', () => {
  const session = S.paste(S.newSession(ADDRESS), text(ADDRESS, ['Laundry: Basement']));
  const base = savedHome(session);
  const home = { ...base, laundryLocation: null, listingImport: { ...base.listingImport, offeredFacts: [{ field: 'laundryLocation', value: 'Basement', sourceProvider: 'user_paste', evidence: 'Laundry: Basement' }] } };
  const items = O.confirmationItems(home).items.filter((item) => item.type === 'fact');
  assert.deepEqual(items.map((item) => [item.key, item.quote, item.source]), [['fact:laundryLocation:basement', 'Laundry: Basement', 'Listing you pasted']]);
  assert.deepEqual(O.confirmationItems({ ...home, address: OTHER }).items.filter((item) => item.type === 'fact'), [], 'another property: not offered');
  // The line the card quotes is not repeated under More we found.
  assert.ok(!O.confirmationItems(home).info.some((item) => item.quote === 'Laundry: Basement'));
  const facts = read('src/components/HomeFacts.jsx');
  assert.doesNotMatch(facts, /OfferedFactsEntry|details not added yet/, 'one place per confirmation');
});

/* ------------------- AC-O2: every unresolved item reachable ------------------- */

// Local fixture corpus: documented RentCast shapes and listing text, with a
// spread of buyer profiles. No network.
const CORPUS = [
  ['record + matching paste', () => S.lookup(S.paste(S.newSession(ADDRESS), text(ADDRESS, [], 3)), recordFor(ADDRESS)), profile({ beds: 'must', hoa: 'important' })],
  ['beds disagree', richSession, profile({ beds: 'must', hoa: 'important', fireplace: 'nice' })],
  ['beds disagree, other buyer', richSession, profile({ beds: 'nice', hoa: 'must', fireplace: 'important', primary: 'must' })],
  ['paste only', () => S.paste(S.newSession(ADDRESS), text(ADDRESS, ['No HOA.', 'Fireplace: Yes', 'Charming and bright.'])), profile({ hoa: 'must', fireplace: 'important' })],
  ['record only, single story', () => S.lookup(S.newSession(ADDRESS), recordFor(ADDRESS, { floorCount: 1 })), profile({ primary: 'must', garage: 'important' })],
  ['record + fee vs No HOA', () => S.lookup(S.paste(S.newSession(ADDRESS), text(ADDRESS, ['No HOA.'], 3)), recordFor(ADDRESS, {}, { hoa: { fee: 140 } })), profile({ hoa: 'must', beds: 'important' })],
  ['many disagreements', () => S.lookup(S.paste(S.newSession(ADDRESS), [ADDRESS, '$305,000', '5 bd 3 ba 1,900 sqft', 'No HOA.', 'Fireplace: Yes'].join('\n')), recordFor(ADDRESS, { floorCount: 1 })), profile({ beds: 'must', hoa: 'important', fireplace: 'important', primary: 'nice', garage: 'nice' })],
  ['no priorities', richSession, profile()],
  ['rental-style buyer', richSession, profile({ hoa: 'nice' })],
];

test('AC-O2: items in = items out (next + Review more + More we found + Dismissed), across the corpus; median reported', (t) => {
  const counts = [];
  for (const [name, make, priorities] of CORPUS) {
    const home = savedHome(make());
    const built = O.confirmationItems(home, { listingAnswers: memberAnswers(home, priorities) });
    // Dismiss one item where there is one, set another aside: still reachable.
    const dismissed = built.items[0] ? { [built.items[0].key]: { at: '2026-12-01T00:00:00Z' } } : {};
    const setAside = built.items[1] ? [built.items[1].key] : [];
    for (const target of [0, 1, 3, 10]) {
      const out = O.orderConfirmations({ home, priorities, ...built, dismissed, setAside, target });
      const outKeys = [...out.next, ...out.review, ...out.found, ...out.dismissed].map((item) => item.key);
      assert.deepEqual([...outKeys].sort(), built.items.map((item) => item.key).sort(), `${name}: every item exactly once (target ${target})`);
      assert.equal(new Set(outKeys).size, outKeys.length, `${name}: no duplicates`);
      assert.equal(out.info.length, built.info.length);
      assert.equal(out.claims.length, built.claims.length);
      assert.ok(out.next.length <= target, 'three is a target');
      assert.ok(!out.next.some((item) => setAside.includes(item.key)), 'set aside goes to Review more');
    }
    const plain = O.orderConfirmations({ home, priorities, ...built });
    counts.push(O.confirmationCount(plain));
  }
  const sorted = [...counts].sort((a, b) => a - b);
  const median = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  t.diagnostic(`A-U3: confirmations per home across ${counts.length} fixtures: [${counts.join(', ')}]; median ${median}`);
  assert.ok(median <= 3, `A-U3 reported median ${median}`);
});

/* -------------------- AC-P1: private, device-local dismissals -------------------- */

function memoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

test('AC-P1: dismiss, reload and undo; the key is member + home; the label is “Dismissed on this device”', () => {
  const storage = memoryStorage();
  const scope = { userId: 'user-a', homeId: 'home-1', address: ADDRESS, storage };
  assert.equal(X.DISMISSED_ON_DEVICE_LABEL, 'Dismissed on this device');
  const result = X.dismissItem({ ...scope, itemKey: 'offer:hasHoa:false', captureId: 'cap_1', at: '2026-12-22T10:00:00Z' });
  assert.equal(result.ok, true);
  assert.deepEqual([...storage.map.keys()], ['flh:evidence-dismissals:v1:user-a:home-1']);
  assert.deepEqual(JSON.parse(storage.map.get('flh:evidence-dismissals:v1:user-a:home-1')), { 'offer:hasHoa:false': { at: '2026-12-22T10:00:00Z', captureId: 'cap_1', address: ADDRESS } });
  // Reload: a fresh read finds it.
  assert.deepEqual(Object.keys(X.readDismissals(scope).entries), ['offer:hasHoa:false']);
  // The ordered queue lists it under Dismissed, not as a question.
  const home = rich();
  const priorities = profile({ hoa: 'must' });
  const { ordered } = order(home, priorities, { dismissed: X.readDismissals({ ...scope, userId: 'user-b' }).entries });
  assert.ok(keys(ordered.ranked).includes('offer:hasHoa:false'), 'another member still sees it');
  const dismissedNow = O.orderConfirmations({ home, priorities, ...O.confirmationItems(home), dismissed: X.readDismissals(scope).entries });
  assert.deepEqual(keys(dismissedNow.dismissed), ['offer:hasHoa:false']);
  assert.ok(!keys(dismissedNow.next).includes('offer:hasHoa:false'));
  // Undo.
  assert.equal(X.undoDismissal({ ...scope, itemKey: 'offer:hasHoa:false' }).ok, true);
  assert.deepEqual(X.readDismissals(scope).entries, {});
  assert.equal(storage.map.size, 0);
});

test('AC-P1: two accounts sharing a device, and one member’s homes, never see each other’s dismissals', () => {
  const storage = memoryStorage();
  X.dismissItem({ userId: 'user-a', homeId: 'home-1', address: ADDRESS, itemKey: 'k1', storage });
  assert.deepEqual(X.readDismissals({ userId: 'user-b', homeId: 'home-1', address: ADDRESS, storage }).entries, {}, 'another account');
  assert.deepEqual(X.readDismissals({ userId: 'user-a', homeId: 'home-2', address: ADDRESS, storage }).entries, {}, 'another home');
  assert.deepEqual(X.readDismissals({ userId: null, homeId: 'home-1', address: ADDRESS, storage }).entries, {}, 'signed out');
  assert.equal(X.dismissalStorageKey('', 'home-1'), null);
  assert.equal(X.dismissalStorageKey('user-a', null), null);
  // Sign-out leaves the keys under that user id; signing back in finds them.
  assert.deepEqual(Object.keys(X.readDismissals({ userId: 'user-a', homeId: 'home-1', address: ADDRESS, storage }).entries), ['k1']);
});

test('AC-P1: a changed address or another unit is another property; the same property written differently is not', () => {
  const storage = memoryStorage();
  const unit2 = '100 Example Ln Unit 2, Testville, MI 48000';
  const unit3 = '100 Example Ln Unit 3, Testville, MI 48000';
  X.dismissItem({ userId: 'u', homeId: 'h', address: unit2, itemKey: 'k', storage });
  assert.deepEqual(Object.keys(X.readDismissals({ userId: 'u', homeId: 'h', address: unit2, storage }).entries), ['k']);
  assert.deepEqual(X.readDismissals({ userId: 'u', homeId: 'h', address: unit3, storage }).entries, {}, 'explicit unit numbers differ');
  assert.deepEqual(X.readDismissals({ userId: 'u', homeId: 'h', address: OTHER, storage }).entries, {}, 'address changed to another property');
  assert.deepEqual(Object.keys(X.readDismissals({ userId: 'u', homeId: 'h', address: '100 Example Lane Unit 2, Testville, MI 48000', storage }).entries), ['k'], 'same property, written differently');
  // Changed back: it applies again (nothing was lost).
  assert.deepEqual(Object.keys(X.readDismissals({ userId: 'u', homeId: 'h', address: unit2, storage }).entries), ['k']);
});

test('AC-P1: unavailable, full or corrupt storage means nothing is dismissed, and nothing throws', () => {
  const throwing = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('SecurityError'); }, removeItem() { throw new Error('SecurityError'); } };
  const scope = { userId: 'u', homeId: 'h', address: ADDRESS };
  assert.deepEqual(X.readDismissals({ ...scope, storage: throwing }), { ok: false, entries: {} });
  assert.equal(X.dismissItem({ ...scope, itemKey: 'k', storage: throwing }).ok, false);
  assert.equal(X.undoDismissal({ ...scope, itemKey: 'k', storage: throwing }).ok, false);
  assert.deepEqual(X.readDismissals({ ...scope, storage: null }), { ok: false, entries: {} });
  // Full: setItem throws (QuotaExceededError); nothing is dismissed.
  const full = memoryStorage();
  full.setItem = () => { const error = new Error('full'); error.name = 'QuotaExceededError'; throw error; };
  assert.equal(X.dismissItem({ ...scope, itemKey: 'k', storage: full }).ok, false);
  assert.deepEqual(X.readDismissals({ ...scope, storage: full }).entries, {});
  // Corrupt JSON or shapes: ignored; a later dismissal replaces it.
  for (const bad of ['{not json', '[]', '"x"', JSON.stringify({ k: 'yes', j: { at: 5 }, ok: { at: '2026-12-01T00:00:00Z', address: ADDRESS } })]) {
    const storage = memoryStorage();
    storage.setItem('flh:evidence-dismissals:v1:u:h', bad);
    const read = X.readDismissals({ ...scope, storage }).entries;
    assert.ok(!('k' in read) && !('j' in read), bad);
    assert.equal(X.dismissItem({ ...scope, itemKey: 'n', storage }).ok, true);
    assert.ok('n' in X.readDismissals({ ...scope, storage }).entries);
  }
  // No localStorage at all (server render): nothing dismissed.
  assert.deepEqual(X.readDismissals(scope).entries, {});
});

test('AC-P1: Add Home draft dismissals stay in memory until a successful save of the same property', () => {
  const storage = memoryStorage();
  let draft = X.createDraftDismissals();
  draft = draft.add({ itemKey: 'conflict:beds:3|4', address: ADDRESS, at: '2026-12-22T10:00:00Z' });
  assert.equal(storage.map.size, 0, 'nothing written before a save');
  assert.deepEqual(Object.keys(draft.forAddress(ADDRESS)), ['conflict:beds:3|4']);
  assert.deepEqual(draft.forAddress(OTHER), {}, 'property switch: not carried to another home’s draft');
  assert.deepEqual(draft.forAddress(''), {});
  // A failed save writes nothing; the draft keeps them.
  assert.equal(storage.map.size, 0);
  assert.equal(draft.entries.length, 1);
  // Saved as another property: nothing written.
  assert.deepEqual(draft.persist({ userId: 'u', homeId: 'h-other', address: OTHER, storage }), { ok: true, written: 0 });
  assert.equal(storage.map.size, 0);
  // Saved as this property: written under the new home id for this member.
  assert.deepEqual(draft.persist({ userId: 'u', homeId: 'h-new', address: ADDRESS, storage }), { ok: true, written: 1 });
  assert.deepEqual(Object.keys(X.readDismissals({ userId: 'u', homeId: 'h-new', address: ADDRESS, storage }).entries), ['conflict:beds:3|4']);
  assert.deepEqual(draft.remove({ itemKey: 'conflict:beds:3|4', address: ADDRESS }).entries, []);
  assert.deepEqual(draft.clear().entries, []);
  // The key Add Home stores is the key the saved home's queue reads.
  const home = savedHome(richSession());
  assert.equal(O.confirmationItems(home).items.find((item) => item.type === 'conflict').key, O.conflictItemKey('beds', ['4', '3']));
  // HomeModal persists only after onSave resolves, and drops the rest.
  const modal = read('src/components/HomeModal.jsx');
  assert.match(modal, /const saved = await onSave\([^\n]*\n\s*if \(quickSave && saved\?\.id\) \{[^\n]*\n[^\n]*\n\s*\}\n(?:\s*\/\/[^\n]*\n)*\s*const savedId = saved\?\.id \|\| form\.id;\s*if \(savedId && userId && draftDismissals\.entries\.length\) draftDismissals\.persist\(\{ userId, homeId: savedId, address: form\.address \}\);\s*setDraftDismissals\(\(draft\) => draft\.clear\(\)\);/);
  assert.equal((modal.match(/setConflictsLater\(\[\]\); setDraftDismissals\(\(draft\) => draft\.clear\(\)\);/g) || []).length, 2, 'cleared when listing material is let go and on a fresh draft');
});

test('AC-P1: never transmitted: the module and its imports reach no network, Supabase, API route or analytics', () => {
  const source = read('src/lib/evidenceDismissals.js');
  assert.doesNotMatch(source.replace(/\/\/.*$/gm, ''), /fetch\(|supabase|XMLHttpRequest|sendBeacon|WebSocket|\/api\/|analytics|track\(|posthog|gtag/i);
  assert.deepEqual([...source.matchAll(/^import .* from '(.*)';$/gm)].map((m) => m[1]), ['./lookupSession.js']);
  for (const path of ['src/lib/lookupSession.js', 'src/lib/rentcast.js']) assert.doesNotMatch(read(path), /fetch\(|supabase/i, path);
  // Nothing that stores, scores or shares a home reads dismissals.
  for (const path of ['src/lib/matching.js', 'src/lib/homeFactCriteria.js', 'src/lib/matchCriteria.js', 'src/lib/supabase/collaboration.js', 'src/lib/importSnapshot.js', 'src/lib/propertyEvidence.js']) {
    assert.doesNotMatch(read(path), /evidence-dismissals|evidenceDismissals|readDismissals/, path);
  }
  const review = read('src/components/PropertyEvidenceReview.jsx');
  // Dismiss writes only to the device; onChoose (the shared save) is called from write() alone.
  assert.equal((review.match(/onChoose\(/g) || []).length, 1);
  assert.match(review, /const dismiss = \(item\) => \{[\s\S]*?dismissItem\(\{ \.\.\.scope, itemKey: item\.key, captureId: item\.captureId \|\| null \}\)/);
  assert.doesNotMatch(review.slice(review.indexOf('const dismiss = '), review.indexOf('const write = ')), /onChoose|onAnswerCriterion|onAddFact/);
});

test('AC-P1 / AC-P3: a dismissal is never a negative answer; Match is unchanged (JS) and Unknown stays neutral', () => {
  const home = rich();
  const priorities = profile({ beds: 'must', hoa: 'important', fireplace: 'important' });
  const before = computeMatch(home, priorities);
  const storage = memoryStorage();
  for (const item of O.confirmationItems(home, { listingAnswers: memberAnswers(home, priorities) }).items) {
    X.dismissItem({ userId: 'u', homeId: home.id, address: home.address, itemKey: item.key, storage });
  }
  const after = computeMatch(home, priorities);
  assert.deepEqual(after, before, 'dismissals are not on the home, so Match cannot read them');
  // Every affected criterion stays Unknown (not met: false).
  for (const key of ['beds', 'location:No HOA', 'features:Fireplace']) {
    const row = after.allSelected.find((item) => item.key === key);
    assert.equal(row.evaluated, false, key);
  }
  // The personal item's answers are explicit; dismissing is a separate action.
  const review = read('src/components/PropertyEvidenceReview.jsx');
  assert.match(review, /const answerPersonal = \(item, answer\) => \{\s*if \(answer === 'unsure'\) \{ setAside\(item\.key\); return; \}\s*onAnswerCriterion\(item\.criterionKey, answer === 'yes' \? true : 'no'\);/);
  // A shared offer's No declines the suggestion (device only), never writes a fact.
  assert.match(review, /if \(answer !== 'yes'\) \{ if \(answer === 'no'\) dismiss\(item\); else setAside\(item\.key\); return; \}/);
});

test('AC-P3: one member’s queue and dismissals leave the other member’s order and Match unchanged', () => {
  const home = rich();
  const owner = profile({ beds: 'must', hoa: 'important' });
  const coBuyer = profile({ hoa: 'must', fireplace: 'important' });
  const coBuyerHome = { ...home, checks: {} };
  const beforeOrder = keys(order(coBuyerHome, coBuyer).ordered.ranked);
  const beforeMatch = computeMatch(coBuyerHome, coBuyer);
  // The owner answers Fireplace for themselves and dismisses the HOA offer.
  const storage = memoryStorage();
  X.dismissItem({ userId: 'owner', homeId: home.id, address: home.address, itemKey: 'offer:hasHoa:false', storage });
  const ownerHome = { ...home, checks: { 'features:Fireplace': true } };
  assert.ok(computeMatch(ownerHome, owner));
  assert.deepEqual(X.readDismissals({ userId: 'co-buyer', homeId: home.id, address: home.address, storage }).entries, {});
  assert.deepEqual(keys(order(coBuyerHome, coBuyer, { dismissed: X.readDismissals({ userId: 'co-buyer', homeId: home.id, address: home.address, storage }).entries }).ordered.ranked), beforeOrder);
  assert.deepEqual(computeMatch(coBuyerHome, coBuyer), beforeMatch);
});

test('UI: one queue on Home Facts with next three, Review more, More we found, the listing’s words and Dismissed (in Sheets); Design Foundation only', () => {
  const review = read('src/components/PropertyEvidenceReview.jsx');
  assert.match(review, /from '@\/components\/foundation\/Foundation'/);
  for (const component of ['ConfirmCard', 'ConflictChoice', 'EvidenceBadge', 'ListingSaysNote']) assert.match(review, new RegExp(`<${component}\\b`), component);
  // Home Facts stays free of inline fold-outs (founder decision): each longer list opens in the shared Sheet.
  assert.doesNotMatch(review, /<details|<summary/);
  assert.match(review, />Review more \(\{reviewCount\}\)<\/Button>/);
  assert.match(review, />More we found \(\{foundCount\}\)<\/Button>/);
  assert.match(review, />The listing describes it as… \(\{ordered\.claims\.length\}\)<\/Button>/);
  assert.match(review, />Dismissed \(\{ordered\.dismissed\.length\}\)<\/Button>/);
  assert.equal((review.match(/<Sheet open=\{sheet === '(review|found|claims|dismissed)'/g) || []).length, 4);
  assert.match(review, /\{DISMISSED_ON_DEVICE_LABEL\}/);
  assert.match(review, /aria-label=\{`Undo dismiss: \$\{itemTitle\(item\)\}`\}>Undo<\/Button>/);
  // Read once per member every render, from their own priorities; nothing stored.
  assert.match(review, /orderConfirmations\(\{ home, priorities: priorities \|\| \{\}, items, info: built\.info, claims: built\.claims, dismissed, setAside: later \}\)/);
  const facts = read('src/components/HomeFacts.jsx');
  assert.equal((facts.match(/<PropertyEvidenceReview home=\{home\} rental=\{showsRentalFacts\}[^>]*\{\.\.\.queueProps\(/g) || []).length, 2);
  const overlay = read('src/components/HomeOverlay.jsx');
  assert.match(overlay, /const confirmations = \{ listingAnswers, onAnswerCriterion: \(key, next\) => answerCriterion\(\{ key \}, next\) \};/);
  assert.equal((overlay.match(/confirmations=\{confirmations\}/g) || []).length, 2);
  const css = read('src/styles/property-evidence.css');
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-f]{3,6}\b|\b\d+px\b|rgba?\(/i);
});

test('5a/5b safeguards hold: confirm-only, frozen allowlist, property-scoped evidence', () => {
  assert.equal(EXTRACTED_FACTS_AUTO_APPLY, false);
  assert.ok(Object.isFrozen(C.APPLIED_FROM_PROPERTY_RECORD) && Object.isFrozen(C.APPLIED_FROM_TEXT));
  const home = rich();
  // Building and ordering the queue writes nothing to the home.
  const copy = JSON.stringify(home);
  order(home, profile({ beds: 'must', hoa: 'must', fireplace: 'must' }));
  assert.equal(JSON.stringify(home), copy);
  // Another property's evidence never becomes a question here.
  assert.deepEqual(O.confirmationItems({ ...home, address: OTHER }).items.filter((item) => item.type !== 'personal'), []);
  assert.deepEqual(O.confirmationItems({ ...home, address: OTHER }).claims, []);
});
