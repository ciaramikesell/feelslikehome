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
const { listingSnapshotContext, listingSnapshotLines } = await import('../src/lib/listingContext.js');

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

// Add Home, as HomeModal runs it: the per-part entries it holds (session
// cache plus the response) are combined by the same composer, the endpoint
// checks kept, and Save joins them to the snapshot (support/addHomeSession).
const ok = (raw, part, address, at = NOW) => ({ status: 'ok', record: P.rentCastRecord({ ...raw, formattedAddress: address }, part), requestedAt: iso(at) });
const empty = (at = NOW) => ({ status: 'empty', requestedAt: iso(at) });
const failed = (reason = 'unavailable') => ({ status: 'error', reason });
const skipped = { status: 'skipped' };
async function addHome(address, entries, text = null) {
  let session = S.newSession(address);
  if (text) session = S.paste(session, `${address}\n${text}`, { capturedAt: iso(NOW) });
  ({ session } = S.lookupEntries(session, entries, { address, lookedUpAt: iso(NOW) }));
  const { home, actions } = S.saveArgs(session, { addedBy: ids.owner, importedAt: iso(NOW + 60 * 1000) });
  return saveHomePersonalAndShared(db.clientFor(ids.owner), { ...home, attributionActions: actions }, ids.owner, ids.search);
}
const capturesIn = (row) => row.listing_import?.evidence?.captures || [];
const garageBuyer = () => addCriterion(normalizePriorities({ searchType: 'purchase' }), { categoryKey: 'exterior', label: 'Garage', kind: 'check' }, 'must');

dbTest('a property-only lookup saves a record capture that names its endpoints; every member’s check reads it back the same way', async () => {
  const address = freshAddress();
  // Pasted text gave a current price and status, so only the property record was asked.
  const saved = await addHome(address, { property: ok(D.documentedProperty(), 'property', address), listing: skipped }, '$289,000\nStatus: Active\n3 bd 2 ba');
  const row = rowOf(saved.id);
  assert.deepEqual(capturesIn(row).map((entry) => entry.source).sort(), ['pasted_text', 'rentcast_property'], 'the listing was not asked: no listing capture');
  const capture = capturesIn(row).find((entry) => entry.source === 'rentcast_property');
  assert.deepEqual(capture.endpoints, { property: 'ok' });
  assert.equal(capture.capturedAt, iso(NOW), 'dated when it was requested, not when saved');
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

dbTest('review 1: county record beside a historical listing: county values saved, history only as context, Match unmoved, never current', async () => {
  // The listing disagrees with the record on every field it could supply.
  const disagreeing = { bedrooms: 5, bathrooms: 3.5, squareFootage: 2400, lotSize: 20000, propertyType: 'Condo', hoa: { fee: 275 }, mlsNumber: 'MLS-OLD-9' };
  const listings = {
    inactive: D.documentedSaleListing({ ...disagreeing, status: 'Inactive', lastSeenDate: iso(NOW - 400 * DAY), removedDate: iso(NOW - 400 * DAY) }),
    stale: D.documentedSaleListing({ ...disagreeing, status: 'Active', lastSeenDate: iso(NOW - 30 * DAY) }),
  };
  const countyAddress = freshAddress();
  const countySaved = await addHome(countyAddress, { property: ok(D.documentedProperty(), 'property', countyAddress), listing: empty() });
  const county = rowOf(countySaved.id);
  let priorities = { ...normalizePriorities({ searchType: 'purchase' }), budget: { value: '300000', tier: 'must' }, bedsMin: { value: '4', tier: 'must' } };
  priorities = addCriterion(priorities, { categoryKey: 'location', label: 'No HOA', kind: 'check' }, 'must');
  for (const [name, listing] of Object.entries(listings)) {
    const address = freshAddress();
    const saved = await addHome(address, { property: ok(D.documentedProperty(), 'property', address), listing: ok(listing, 'listing', address) });
    const row = rowOf(saved.id);
    for (const column of ['price', 'beds', 'baths', 'sqft', 'lot_size', 'property_type', 'hoa_fee_monthly', 'listing_id']) {
      if (column in row) assert.deepEqual(row[column], county[column], `${name}: ${column} is the county record's`);
    }
    const listingCapture = capturesIn(row).find((entry) => entry.source === 'rentcast_listing');
    assert.equal(listingCapture.historicalListing, true, name);
    const listingItems = row.listing_import.evidence.items.filter((item) => item.captureIds.includes(listingCapture.id));
    assert.ok(listingItems.length > 0 && listingItems.every((item) => item.matchUse === 'never'), `${name}: context only`);
    for (const user of [ids.owner, ids.coBuyer]) {
      const home = await homeAs(user, saved.id);
      assert.equal(E.evidenceChecks(evidenceForAddress(home.listingImport, home.address)).status, null, 'history is never a current status');
      // The same buyer's Match on the county-record-only home.
      assert.deepEqual(computeMatch(home, priorities), computeMatch(await homeAs(user, countySaved.id), priorities), `${name}: Match is the county record's alone`);
      const context = listingSnapshotContext(home.listingImport);
      assert.notEqual(context.status, 'active', `${name}: never current in Listing Context`);
      assert.equal(context.daysOnMarket, null);
      assert.doesNotMatch(listingSnapshotLines(context).join(' '), /\bActive\b/);
    }
  }
});

dbTest('a historical listing is saved as history: no current price or status, for every member and both scorers', async () => {
  const address = freshAddress();
  const inactive = D.documentedSaleListing({ status: 'Inactive', lastSeenDate: iso(NOW - 400 * DAY) });
  const saved = await addHome(address, { property: ok(D.documentedProperty(), 'property', address), listing: ok(inactive, 'listing', address) });
  const row = rowOf(saved.id);
  assert.equal(row.price || null, null, 'no current price from history');
  const capture = capturesIn(row).find((entry) => entry.source === 'rentcast_listing');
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
  const saved = await addHome(address, { property: ok(D.documentedProperty(), 'property', address), listing: empty() });
  const before = capturesIn(rowOf(saved.id));
  assert.deepEqual(before.find((entry) => entry.source === 'rentcast_listing').endpoints, { listing: 'empty' }, 'a no-record listing answer is kept as a check');
  await saveHomeSharedFields(db.clientFor(ids.coBuyer), saved.id, { garageType: 'attached' }, { userId: ids.coBuyer });
  assert.deepEqual(capturesIn(rowOf(saved.id)), before, 'every capture kept as it was');
  const checks = E.evidenceChecks(evidenceForAddress((await homeAs(ids.coBuyer, saved.id)).listingImport, address));
  assert.equal(checks.listing, NOW, 'no listing on file: not asked again within 7 days');
});

dbTest('review 2: each endpoint is saved as its own capture with its own request time, and reopens that way for every member', async () => {
  const address = freshAddress();
  const recordAt = NOW - 5 * 60 * 1000;
  // The record was held from an earlier request this session; the listing asked now.
  const saved = await addHome(address, { property: ok(D.documentedProperty(), 'property', address, recordAt), listing: ok(D.documentedSaleListing({ lastSeenDate: iso(NOW - DAY) }), 'listing', address, NOW) });
  const row = rowOf(saved.id);
  const bySource = Object.fromEntries(capturesIn(row).map((entry) => [entry.source, entry]));
  assert.deepEqual(Object.keys(bySource).sort(), ['rentcast_listing', 'rentcast_property']);
  assert.equal(bySource.rentcast_property.capturedAt, iso(recordAt));
  assert.equal(bySource.rentcast_listing.capturedAt, iso(NOW));
  assert.equal(row.listing_import.importedAt, iso(NOW + 60 * 1000), 'the save time is the snapshot’s, not the captures’');
  const ownItems = (capture) => row.listing_import.evidence.items.filter((item) => item.captureIds.includes(capture.id)).map((item) => item.concept);
  assert.ok(ownItems(bySource.rentcast_property).includes('yearBuilt') && !ownItems(bySource.rentcast_property).includes('price'));
  assert.ok(ownItems(bySource.rentcast_listing).includes('price') && !ownItems(bySource.rentcast_listing).includes('yearBuilt'));
  for (const user of [ids.owner, ids.coBuyer, ids.realtor]) {
    const checks = E.evidenceChecks(evidenceForAddress((await homeAs(user, saved.id)).listingImport, address));
    assert.equal(checks.property, recordAt);
    assert.equal(checks.listing, NOW);
  }
});

dbTest('review 2: no record on both endpoints is saved through Add Home and reopened as checks', async () => {
  const address = freshAddress();
  const saved = await addHome(address, { property: empty(NOW - 1000), listing: empty(NOW) });
  const row = rowOf(saved.id);
  assert.ok(row.listing_import, 'the no-record answers are on the saved home');
  assert.deepEqual(row.listing_import.fields, {});
  assert.deepEqual(capturesIn(row).map((entry) => [entry.source, entry.endpoints, entry.noRecord, entry.capturedAt]).sort(), [
    ['rentcast_listing', { listing: 'empty' }, true, iso(NOW)],
    ['rentcast_property', { property: 'empty' }, true, iso(NOW - 1000)],
  ]);
  assert.equal(row.listing_import.evidence.items.length, 0, 'no record is never a value');
  for (const user of [ids.owner, ids.coBuyer, ids.realtor]) {
    const home = await homeAs(user, saved.id);
    const checks = E.evidenceChecks(evidenceForAddress(home.listingImport, home.address));
    assert.equal(checks.property, NOW - 1000);
    assert.equal(checks.listing, NOW);
  }
  // Reopened: not paid for again within its window, from the saved home or from Add Home's dedup.
  const home = await homeAs(ids.owner, saved.id);
  const plan = E.savedHomeLookupPlan({ home, canEdit: true, priorities: normalizePriorities({ searchType: 'purchase' }), now: NOW + 2 * DAY });
  assert.deepEqual(plan.reasons.property, ['record_on_file']);
  assert.deepEqual(plan.reasons.listing, ['listing_checked_recently']);
  const homes = await getHomesForUser(db.clientFor(ids.coBuyer), ids.coBuyer, ids.search);
  assert.deepEqual(E.enrichmentPlan({ address, established: true, savedHomes: homes, now: NOW }).reasons.property, ['saved_home_has_record']);
});

dbTest('review 2: no record on one endpoint while the other fails: the no-record check is saved, the error never is', async () => {
  for (const [entries, kept, other] of [
    [{ property: empty(), listing: failed('timeout') }, 'property', 'listing'],
    [{ property: failed('unavailable'), listing: empty() }, 'listing', 'property'],
  ]) {
    const address = freshAddress();
    const saved = await addHome(address, entries);
    const row = rowOf(saved.id);
    assert.deepEqual(capturesIn(row).map((entry) => [entry.source, entry.endpoints]), [[`rentcast_${kept}`, { [kept]: 'empty' }]]);
    assert.ok(!JSON.stringify(row.listing_import).includes('error'), 'no error is stored');
    const checks = E.evidenceChecks(evidenceForAddress((await homeAs(ids.coBuyer, saved.id)).listingImport, address));
    assert.equal(checks[kept], NOW);
    assert.equal(checks[other], null, 'the failed endpoint can be asked again');
  }
  // Both failed: no capture is saved (only 5a's attribution of what was entered).
  const address = freshAddress();
  const bothFailed = rowOf((await addHome(address, { property: failed(), listing: failed() })).id);
  assert.deepEqual(capturesIn(bothFailed), []);
  assert.equal(bothFailed.listing_import?.source, undefined, 'no import snapshot');
});

dbTest('review 2: a legacy combined capture on a saved home is preserved when the home is edited and saved again', async () => {
  const address = freshAddress();
  // A 5a–5c lookup result (no endpoint checks): one combined capture.
  const body = P.lookupResponse({ property: ok(D.documentedProperty(), 'property', address), listing: ok(D.documentedSaleListing({ lastSeenDate: iso(NOW - DAY) }), 'listing', address) }, { address, now: NOW }).body;
  let session = S.newSession(address);
  session = S.lookup(session, { lookedUpAt: iso(NOW), fields: body.fields, findings: body.findings, resolutions: body.resolutions, listingFacts: body.listingFacts, descriptionFeatures: body.descriptionFeatures, listing: body.listing, sources: body.sources, partial: null, searchedAddress: address });
  const { home, actions } = S.saveArgs(session, { addedBy: ids.owner, importedAt: iso(NOW) });
  const saved = await saveHomePersonalAndShared(db.clientFor(ids.owner), { ...home, attributionActions: actions }, ids.owner, ids.search);
  const before = rowOf(saved.id).listing_import.evidence;
  assert.deepEqual(before.captures.map((entry) => entry.source), ['rentcast']);
  await saveHomeSharedFields(db.clientFor(ids.coBuyer), saved.id, { roof: 'Metal' }, { userId: ids.coBuyer });
  const after = rowOf(saved.id).listing_import.evidence;
  assert.deepEqual(after.captures, before.captures);
  assert.deepEqual(after.items, before.items);
  assert.equal(E.evidenceChecks(after).property, NOW, 'a combined capture still answers both');
});
