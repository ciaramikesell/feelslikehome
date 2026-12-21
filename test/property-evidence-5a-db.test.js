// Package 5a on real Postgres: the evidence store and attribution through the
// real data layer, as real signed-in members (docs/property-evidence-match-spec.md).
//  - a co-buyer saving from an older copy never erases evidence saved since;
//  - a legacy snapshot (saved before 5a) is never lost or rewritten by an edit;
//  - two evidence writes racing both land (the updated_at guard re-reads);
//  - evidence for another property is refused and writes nothing;
//  - attribution is the recorded action of the member who wrote the value;
//  - a realtor cannot add evidence; personal answers are untouched.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';

register('./support/aliasHooks.mjs', import.meta.url);
const { acceptInvitation, appendListingEvidence, createInvitation, getHomesForUser, saveHomePersonalAndShared, saveHomeSharedFields } = await import('../src/lib/supabase/collaboration.js');
const { appendCapture, captureFromExtraction, attributionFor, evidenceView } = await import('../src/lib/propertyEvidence.js');
const { extractListingEvidence } = await import('../src/lib/extractListing.js');
const { listingImportSnapshot } = await import('../src/lib/importSnapshot.js');
const { emptyHome } = await import('../src/lib/constants.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
let db;
const ids = {};
before(async () => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase();
  ids.owner = db.createUser({ email: 'owner.evidence@example.com' });
  ids.coBuyer = db.createUser({ email: 'cobuyer.evidence@example.com' });
  ids.realtor = db.createUser({ email: 'realtor.evidence@example.com' });
  ids.search = db.admin(`select id from public.searches where user_id = '${ids.owner}'`)[0].id;
  for (const [email, role, user] of [['cobuyer.evidence@example.com', 'co_buyer', ids.coBuyer], ['realtor.evidence@example.com', 'realtor', ids.realtor]]) {
    const invitation = await createInvitation(db.clientFor(ids.owner), ids.search, ids.owner, email, role);
    assert.equal((await acceptInvitation(db.clientFor(user), invitation.token)).success, true);
  }
});
after(() => db?.drop());

// Another member's committed write of the snapshot (the homes_set_updated_at
// trigger moves updated_at, exactly as a real concurrent save does).
const jsonb = (value) => `$flh$${JSON.stringify(value)}$flh$::jsonb`;
const commitSnapshot = (homeId, listingImport) => db.exec(`update public.homes set listing_import = ${jsonb(listingImport)} where id = '${homeId}'`);
const snapshotOf = (homeId) => db.admin(`select listing_import from public.homes where id = '${homeId}'`)[0].listing_import;
const homeAs = async (user, homeId) => (await getHomesForUser(db.clientFor(user), user, ids.search)).find((item) => item.id === homeId);
const capture = (address, text, capturedAt, addedBy) => captureFromExtraction(
  extractListingEvidence(text, { capturedAt, searchType: 'purchase', source: 'pasted_text' }), { address, addedBy, addedAt: capturedAt },
);

// A client whose first UPDATE of homes is preceded by another member's write,
// landing between this client's read and its write (a lost race).
function interleaved(client, write) {
  let fired = false;
  return new Proxy(client, {
    get(target, prop) {
      if (prop !== 'from') return Reflect.get(target, prop);
      return (table) => {
        const query = target.from(table);
        if (table !== 'homes') return query;
        const update = query.update.bind(query);
        query.update = (row) => { if (!fired) { fired = true; write(); } return update(row); };
        return query;
      };
    },
  });
}

dbTest('a co-buyer saving an edit from an older copy keeps evidence added since, and is recorded as the author', async () => {
  const address = '10 Evidence Way, Testville, MI 48000';
  const listingImport = listingImportSnapshot({ source: 'raw-text', fields: { beds: '3' } }, '2026-12-20T10:00:00.000Z', { addedBy: ids.owner, address });
  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...emptyHome(), address, beds: '3', listingImport, attributionActions: { beds: 'filled_from_listing' } }, ids.owner, ids.search);
  assert.equal(snapshotOf(saved.id).evidence.attribution.beds.action, 'filled_from_listing');
  assert.equal(snapshotOf(saved.id).evidence.attribution.address.action, 'entered');

  // The co-buyer opens the home (their copy), then the owner adds new evidence.
  const staleCopy = await homeAs(ids.coBuyer, saved.id);
  await appendListingEvidence(db.clientFor(ids.owner), saved.id, capture(address, `${address}\nHas HOA: No\nBasement: Finished`, '2026-12-21T09:00:00.000Z', ids.owner));
  const withNew = snapshotOf(saved.id);
  assert.equal(withNew.evidence.captures.length, 2);

  // The co-buyer saves their edit from the copy that predates that evidence.
  await saveHomePersonalAndShared(db.clientFor(ids.coBuyer), { ...staleCopy, baths: '2' }, ids.coBuyer, ids.search);
  const after = snapshotOf(saved.id);
  assert.deepEqual(after.evidence.captures, withNew.evidence.captures, 'no evidence lost');
  assert.deepEqual(after.evidence.items, withNew.evidence.items);
  assert.deepEqual(after.fields, withNew.fields);
  assert.equal(after.evidence.attribution.baths.userId, ids.coBuyer);
  assert.equal(after.evidence.attribution.baths.action, 'entered');
  assert.equal(after.evidence.attribution.beds.userId, ids.owner, 'an unchanged fact keeps its author');
  assert.equal(db.admin(`select baths from public.homes where id = '${saved.id}'`)[0].baths, '2');
  // The new evidence changed no Match input and no one's personal answers.
  assert.equal(db.admin(`select has_hoa from public.homes where id = '${saved.id}'`)[0].has_hoa, null);
  assert.equal(db.admin(`select count(*)::int as n from public.home_member_state where home_id = '${saved.id}' and checks <> '{}'::jsonb`)[0].n, 0);
});

dbTest('a legacy snapshot is never lost or rewritten by an edit; a newer import keeps its evidence', async () => {
  const address = '20 Legacy Ct, Testville, MI 48000';
  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...emptyHome(), address }, ids.owner, ids.search);
  // A snapshot written before Package 5a: no evidence key.
  const legacy = { source: 'pasted_text', importedAt: '2026-10-01T00:00:00.000Z', fields: { beds: '4' }, offeredFacts: [{ field: 'hasHoa', value: false, evidence: 'Has HOA: No' }], pastedFacts: [{ field: 'basementCondition', value: 'finished', evidence: 'Basement: Finished' }] };
  db.exec(`update public.homes set listing_import = ${jsonb(legacy)}, beds = '4' where id = '${saved.id}'`);

  // An edit from a copy with no snapshot, and one with the same legacy copy: the legacy keys survive exactly.
  const copy = await homeAs(ids.coBuyer, saved.id);
  await saveHomePersonalAndShared(db.clientFor(ids.coBuyer), { ...copy, listingImport: null, crossroads: 'Main & 1st' }, ids.coBuyer, ids.search);
  await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...(await homeAs(ids.owner, saved.id)), crossroads: 'Main & 2nd' }, ids.owner, ids.search);
  const afterEdits = snapshotOf(saved.id);
  const { evidence, ...legacyKeys } = afterEdits;
  assert.deepEqual(legacyKeys, legacy, 'the legacy snapshot is byte-for-byte the same');
  assert.deepEqual(Object.keys(evidence.attribution), ['crossroads'], 'only the recorded action was added');
  assert.equal(evidence.attribution.crossroads.userId, ids.owner);

  // A later import (newer importedAt) replaces the top-level keys, as today, and keeps the legacy evidence.
  const newer = listingImportSnapshot({ source: 'raw-text', fields: { baths: '2.5' } }, '2026-12-21T00:00:00.000Z', { addedBy: ids.owner, address });
  await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...(await homeAs(ids.owner, saved.id)), baths: '2.5', listingImport: newer }, ids.owner, ids.search);
  const merged = snapshotOf(saved.id);
  assert.deepEqual(merged.fields, { baths: '2.5' });
  const concepts = evidenceView(merged).items.map((item) => item.concept);
  for (const concept of ['beds', 'hasHoa', 'basementCondition', 'baths']) assert.ok(concepts.includes(concept), concept);
});

dbTest('two evidence writes racing both land: the guard re-reads instead of overwriting', async () => {
  const address = '30 Race St, Testville, MI 48000';
  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...emptyHome(), address }, ids.owner, ids.search);
  const coBuyerCapture = capture(address, `${address}\nFireplace: None`, '2026-12-21T10:00:00.000Z', ids.coBuyer);
  const ownerCapture = capture(address, `${address}\nHas HOA: No`, '2026-12-21T10:00:01.000Z', ids.owner);
  // The co-buyer's append commits between the owner's read and the owner's write.
  const commitEvidence = (entry) => () => commitSnapshot(saved.id, appendCapture(snapshotOf(saved.id), entry, { homeAddress: address }));
  await appendListingEvidence(interleaved(db.clientFor(ids.owner), commitEvidence(coBuyerCapture)), saved.id, ownerCapture);
  const sources = snapshotOf(saved.id).evidence.captures.map((item) => item.addedBy).sort();
  assert.deepEqual(sources, [ids.owner, ids.coBuyer].sort(), 'both land: the stale write matched no row and was redone');

  // The same race for a fact autosave keeps both the fact and the evidence.
  const cooling = capture(address, `${address}\nCooling: Central air`, '2026-12-21T11:00:00.000Z', ids.owner);
  await saveHomeSharedFields(interleaved(db.clientFor(ids.coBuyer), commitEvidence(cooling)), saved.id, { beds: '5' }, { userId: ids.coBuyer });
  const snapshot = snapshotOf(saved.id);
  assert.equal(snapshot.evidence.captures.length, 3);
  assert.equal(snapshot.evidence.attribution.beds.userId, ids.coBuyer);
  assert.equal(db.admin(`select beds from public.homes where id = '${saved.id}'`)[0].beds, '5');

  // And for the full-row edit (Edit Home): evidence committed mid-save survives.
  const copy = await homeAs(ids.owner, saved.id);
  const pool = capture(address, `${address}\nPool: None`, '2026-12-21T12:00:00.000Z', ids.coBuyer);
  await saveHomePersonalAndShared(interleaved(db.clientFor(ids.owner), commitEvidence(pool)), { ...copy, yearBuilt: '1988' }, ids.owner, ids.search);
  const final = snapshotOf(saved.id);
  assert.equal(final.evidence.captures.length, 4);
  assert.equal(final.evidence.attribution.yearBuilt.userId, ids.owner);
  assert.equal(final.evidence.attribution.beds.userId, ids.coBuyer, 'the co-buyer’s recorded action is kept');
});

dbTest('evidence about another property is refused and nothing is written; a realtor cannot add evidence', async () => {
  const address = '40 Identity Rd, Testville, MI 48000';
  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...emptyHome(), address }, ids.owner, ids.search);
  const before = snapshotOf(saved.id);
  await assert.rejects(() => appendListingEvidence(db.clientFor(ids.owner), saved.id, capture('41 Identity Rd, Testville, MI 48000', 'Has HOA: No', 't', ids.owner)), { code: 'FLH_EVIDENCE_IDENTITY' });
  assert.deepEqual(snapshotOf(saved.id), before);
  // The realtor can't update homes (RLS): the guarded write matches no row, so it never claims success.
  await assert.rejects(() => appendListingEvidence(db.clientFor(ids.realtor), saved.id, capture(address, `${address}\nHas HOA: No`, 't2', ids.realtor)));
  assert.deepEqual(snapshotOf(saved.id), before);
});

dbTest('attribution follows recorded writes only: re-saving the same value keeps the author; an untracked write voids the name', async () => {
  const address = '50 Author Ave, Testville, MI 48000';
  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...emptyHome(), address, sqft: '2000' }, ids.owner, ids.search);
  assert.equal(snapshotOf(saved.id).evidence.attribution.sqft.userId, ids.owner);
  // The co-buyer saves the same value: no change, so the author stays the owner.
  await saveHomeSharedFields(db.clientFor(ids.coBuyer), saved.id, { sqft: '2000' }, { userId: ids.coBuyer });
  assert.equal(snapshotOf(saved.id).evidence.attribution.sqft.userId, ids.owner);
  // A write by a path that records nothing (here: directly in SQL) changes the value: no name is claimed.
  db.exec(`update public.homes set sqft = '2100' where id = '${saved.id}'`);
  assert.equal(attributionFor(snapshotOf(saved.id), 'sqft', '2100'), null);
  // An edit that changes nothing writes nothing to the snapshot.
  const unchanged = snapshotOf(saved.id);
  await saveHomePersonalAndShared(db.clientFor(ids.owner), await homeAs(ids.owner, saved.id), ids.owner, ids.search);
  assert.deepEqual(snapshotOf(saved.id), unchanged);
});
