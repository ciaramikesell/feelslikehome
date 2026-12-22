// Package 5d on real Postgres: what a lookup in parts leaves on a saved home,
// and how the eligibility logic reads it back for each member. Fixtures only:
// the lookup answers are composed from documented RentCast shapes, and no
// request is made anywhere (no fetch is reachable from these paths).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';

register('./support/aliasHooks.mjs', import.meta.url);
const S = await import('./support/addHomeSession.mjs');
const D = await import('./support/rentcastDocumentedShapes.js');
const { acceptInvitation, createInvitation, getHomesForUser, saveHomePersonalAndShared, saveHomeSharedFields } = await import('../src/lib/supabase/collaboration.js');
const P = await import('../src/lib/rentcastParts.js');
const E = await import('../src/lib/rentcastEnrichment.js');
const { evidenceForAddress } = await import('../src/lib/propertyEvidence.js');
const { normalizePriorities } = await import('../src/lib/constants.js');
const { addCriterion } = await import('../src/lib/searchProfile.js');
const { computeMatch } = await import('../src/lib/matching.js');

const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);
let db;
const ids = {};
before(async () => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase();
  ids.owner = db.createUser({ email: 'owner.evidence5d@example.com' });
  ids.coBuyer = db.createUser({ email: 'cobuyer.evidence5d@example.com' });
  ids.realtor = db.createUser({ email: 'realtor.evidence5d@example.com' });
  ids.search = db.admin(`select id from public.searches where user_id = '${ids.owner}'`)[0].id;
  for (const [email, role, user] of [['cobuyer.evidence5d@example.com', 'co_buyer', ids.coBuyer], ['realtor.evidence5d@example.com', 'realtor', ids.realtor]]) {
    const invitation = await createInvitation(db.clientFor(ids.owner), ids.search, ids.owner, email, role);
    assert.equal((await acceptInvitation(db.clientFor(user), invitation.token)).success, true);
  }
});
after(() => db?.drop());

const NOW = Date.parse('2026-12-20T10:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();
let counter = 0;
const freshAddress = () => { counter += 1; return `${300 + counter * 2} Example Ln, Testville, MI 48000`; };
const homeAs = async (user, homeId) => (await getHomesForUser(db.clientFor(user), user, ids.search)).find((item) => item.id === homeId);
const rowOf = (homeId) => db.admin(`select * from public.homes where id = '${homeId}'`)[0];

// What Add Home's lookupAddress builds from the parts it holds (rentcastParts).
function lookupFor(address, { property = null, listing = null, listingState = null } = {}) {
  const entry = (raw, part, state) => (state ? { status: state, requestedAt: iso(NOW) } : raw ? { status: 'ok', record: P.rentCastRecord({ ...raw, formattedAddress: address }, part), requestedAt: iso(NOW) } : { status: 'skipped' });
  const body = P.lookupResponse({ property: entry(property, 'property'), listing: entry(listing, 'listing', listingState) }, { address, now: NOW }).body;
  return { lookedUpAt: iso(NOW), fields: body.fields, findings: body.findings, resolutions: body.resolutions, listingFacts: body.listingFacts, descriptionFeatures: body.descriptionFeatures, listing: body.listing, sources: body.sources, partial: body.partial || null, searchedAddress: address, found: body.found, noCurrentListing: body.noCurrentListing };
}
async function addHome(address, answer, text = null) {
  let session = S.newSession(address);
  if (text) session = S.paste(session, `${address}\n${text}`, { capturedAt: iso(NOW) });
  session = S.lookup(session, answer);
  const { home, actions } = S.saveArgs(session, { addedBy: ids.owner, importedAt: iso(NOW) });
  return saveHomePersonalAndShared(db.clientFor(ids.owner), { ...home, attributionActions: actions }, ids.owner, ids.search);
}
const garageBuyer = () => addCriterion(normalizePriorities({ searchType: 'purchase' }), { categoryKey: 'exterior', label: 'Garage', kind: 'check' }, 'must');

dbTest('a property-only lookup saves a record capture that names its endpoints; every member’s check reads it back the same way', async () => {
  const address = freshAddress();
  // Pasted text gave a current price and status, so only the property record was asked.
  const saved = await addHome(address, lookupFor(address, { property: D.documentedProperty() }), '$289,000\nStatus: Active\n3 bd 2 ba');
  const row = rowOf(saved.id);
  const capture = row.listing_import.evidence.captures.find((entry) => entry.source === 'rentcast_property');
  assert.deepEqual(capture.endpoints, { property: 'ok', listing: 'skipped' });
  for (const user of [ids.owner, ids.coBuyer, ids.realtor]) {
    const home = await homeAs(user, saved.id);
    const checks = E.evidenceChecks(evidenceForAddress(home.listingImport, home.address));
    assert.equal(checks.property, NOW, 'the record check is on file for everyone');
    assert.equal(checks.listing, null, 'the skipped listing is not a check');
    assert.equal(checks.status, NOW, 'the pasted status is current evidence');
  }
  // The saved-home check (not activated): the record is reused, nothing to ask for the owner.
  const plan = E.savedHomeLookupPlan({ home: await homeAs(ids.owner, saved.id), canEdit: true, priorities: garageBuyer(), now: NOW + 3 * DAY });
  assert.deepEqual(plan.reasons.property, ['record_on_file']);
  assert.deepEqual(plan.reasons.listing, ['fresh_price_and_status']);
  assert.equal(plan.eligible, false);
  // After 180 days the record is no longer on file: it may be checked again when
  // something that matters to this member is missing (here nothing is). A realtor never may.
  const later = E.savedHomeLookupPlan({ home: await homeAs(ids.owner, saved.id), canEdit: true, priorities: garageBuyer(), now: NOW + 181 * DAY });
  assert.deepEqual(later.reasons.property, ['relevant_fields_known']);
  const gap = { ...(await homeAs(ids.owner, saved.id)), garageSpaces: '', garageType: null };
  assert.ok(E.savedHomeLookupPlan({ home: gap, canEdit: true, priorities: garageBuyer(), now: NOW + 181 * DAY }).parts.includes('property'));
  assert.deepEqual(E.savedHomeLookupPlan({ home: gap, canEdit: true, priorities: garageBuyer(), now: NOW + 179 * DAY }).reasons.property, ['record_on_file']);
  assert.equal(E.savedHomeLookupPlan({ home: await homeAs(ids.realtor, saved.id), canEdit: false, now: NOW + 181 * DAY }).eligible, false);
  // Add Home's saved-home dedup finds it from the search's homes, written another way.
  const homes = await getHomesForUser(db.clientFor(ids.coBuyer), ids.coBuyer, ids.search);
  assert.equal(E.savedHomeWithRecord(homes, address.replace('Ln', 'Lane'))?.id, saved.id);
  assert.deepEqual(E.enrichmentPlan({ address, established: true, savedHomes: homes, now: NOW }).reasons.property, ['saved_home_has_record']);
});

dbTest('a historical listing is saved as history: no current price or status, for every member and both scorers', async () => {
  const address = freshAddress();
  const inactive = D.documentedSaleListing({ status: 'Inactive', lastSeenDate: iso(NOW - 400 * DAY) });
  const saved = await addHome(address, lookupFor(address, { property: D.documentedProperty(), listing: inactive }));
  const row = rowOf(saved.id);
  assert.equal(row.price || null, null, 'no current price from history');
  const capture = row.listing_import.evidence.captures.find((entry) => entry.source === 'rentcast');
  assert.equal(capture.historicalListing, true);
  for (const user of [ids.owner, ids.coBuyer]) {
    const home = await homeAs(user, saved.id);
    assert.equal(E.evidenceChecks(evidenceForAddress(home.listingImport, home.address)).status, null, 'history is never a current status');
    // Unknown price stays Unknown in Match (never a mismatch).
    const match = computeMatch(home, { ...normalizePriorities({ searchType: 'purchase' }), budget: { value: '300000', tier: 'must' } });
    assert.ok(!match.rows?.some?.((entry) => entry.key === 'budget' && entry.state === 'miss'));
  }
});

dbTest('a co-buyer editing the saved home makes no lookup and keeps the record checks (5a–5c paths unchanged)', async () => {
  const address = freshAddress();
  const saved = await addHome(address, lookupFor(address, { property: D.documentedProperty(), listingState: 'empty' }));
  const before = rowOf(saved.id).listing_import.evidence.captures.find((entry) => entry.source === 'rentcast_property');
  assert.deepEqual(before.endpoints, { property: 'ok', listing: 'empty' }, 'a no-record listing answer is kept as a check');
  await saveHomeSharedFields(db.clientFor(ids.coBuyer), saved.id, { garageType: 'attached' }, { userId: ids.coBuyer });
  const after = rowOf(saved.id).listing_import.evidence.captures.find((entry) => entry.source === 'rentcast_property');
  assert.deepEqual(after, before);
  const checks = E.evidenceChecks(evidenceForAddress((await homeAs(ids.coBuyer, saved.id)).listingImport, address));
  assert.equal(checks.listing, NOW, 'no listing on file: not asked again within 7 days');
});
