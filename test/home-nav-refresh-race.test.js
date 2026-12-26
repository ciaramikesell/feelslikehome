// ciaramikesell/feelslikehome#208: a home tapped shortly after a save opens.
//
// Root cause: every My Homes save ended in router.refresh(). Its response
// streams in for about a second, and a navigation dispatched during that
// stream built on the refresh's still-pending state and was never committed:
// the buyer stayed on My Homes. The fix removes the refresh from board saves
// (everything a save changes on screen comes from the board's own copy of the
// homes) and records each confirmed save, ordered by the database's own
// updated_at, so a page restored from the client Router Cache still shows it.
//
// The race itself needs a real browser and a production build:
// scripts/qa/home-nav-refresh-race-e2e.mjs (it fails on the old code and
// passes on this one). These tests pin the code and prove the ordering rules,
// in isolation and against real Postgres.
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { createTestDatabase, DB_TESTS_ENABLED, DB_SKIP_REASON } from './support/supabaseDb.mjs';

register('./support/aliasHooks.mjs', import.meta.url);
const {
  recordConfirmedHomeSave, recordDeletedHome, resetConfirmedHomeSaves, timestampMicros, withConfirmedSave, withConfirmedSaves,
} = await import('../src/lib/confirmedHomeSaves.js');
const {
  acceptInvitation, createInvitation, getHomesForUser, saveHomePersonalAndShared, saveHomePersonalState, saveHomeSharedFields,
} = await import('../src/lib/supabase/collaboration.js');

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const code = (path) => read(path).replace(/^\s*\/\/[^\n]*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
const dbTest = (name, fn) => test(name, { skip: DB_TESTS_ENABLED ? false : DB_SKIP_REASON }, fn);

beforeEach(() => resetConfirmedHomeSaves());

/* ------------------------------ the code contract ------------------------------ */

test('no My Homes save or delete dispatches router.refresh() (the refresh that dropped the tap)', () => {
  const board = code('src/components/HomesBoard.jsx');
  assert.doesNotMatch(board, /router\.refresh\(\)/);
  const saveHome = board.slice(board.indexOf('const saveHome = useCallback'), board.indexOf('const saveEditedHome = useCallback'));
  assert.match(saveHome, /recordConfirmedHomeSave\(userId, saved, \{ shared \}\);/);
  assert.doesNotMatch(saveHome, /refresh/);
  const remove = board.slice(board.indexOf('const confirmDelete = useCallback'), board.indexOf('const activeHomes = useMemo'));
  assert.equal((remove.match(/recordDeletedHome\(userId, id\);/g) || []).length, 2, 'delete and its retry');
  // No navigation is delayed, retried, queued or blocked by a save.
  for (const action of ['wantToTour', 'removeFromTour', 'restoreHome', 'confirmArchive']) {
    const body = board.slice(board.indexOf(`const ${action} = useCallback`), board.indexOf('}, [', board.indexOf(`const ${action} = useCallback`)));
    assert.match(body, /saveHome\(/, action);
    assert.doesNotMatch(body, /router\.|setTimeout|await /, action);
  }
  // The card links stay plain links.
  assert.match(board, /<Link href=\{homeHref\} scroll=\{false\} onClick=\{onOpen\} className="hh-native-card-link"/);
  assert.match(board, /<Link href=\{homeHref\} scroll=\{false\} onClick=\{onOpen\} className="hh-home-identity-link">/);
  assert.match(board, /const markOpenedFromBoard = useCallback\(\(\) => \{\s*if \(workspace && mode === 'homes'\) workspace\.openedFromBoard\.current = true;\s*\}, \[workspace, mode\]\);/);
});

test('every server read of homes that becomes client state passes through the confirmed saves', () => {
  const board = code('src/components/HomesBoard.jsx');
  assert.match(board, /useState\(\(\) => withConfirmedSaves\(userId, initialHomes\)\)/);
  const workspace = code('src/components/HomesWorkspace.jsx');
  assert.match(workspace, /const \[homes, setHomes\] = useState\(\(\) => withConfirmedSaves\(userId, initialHomes\)\);/);
  assert.match(workspace, /const serverHome = withConfirmedSave\(userId, read\);\s*if \(!serverHome\) return;/);
  const overlay = code('src/components/HomeOverlay.jsx');
  assert.match(overlay, /const serverHome = useMemo\(\(\) => withConfirmedSave\(userId, serverRead\) \|\| serverRead, \[userId, serverRead\]\);/);
  for (const [component, page] of [['src/components/CompareBoard.jsx', 'src/app/(app)/compare/page.js'], ['src/components/SavedHomesMap.jsx', 'src/app/(app)/map/page.js']]) {
    assert.match(code(component), /withConfirmedSaves\(userId, serverHomes\)\.filter\(\(home\) => !isArchivedStatus\(home\.status\)\)/, component);
    assert.match(code(page), /userId=\{user\.id\}/, page);
  }
  // Compare and Map read every home the buyer can read and leave archived ones
  // out only after reconciling, so a restore made after a cached read shows.
  for (const page of ['src/app/(app)/compare/page.js', 'src/app/(app)/map/page.js']) {
    assert.doesNotMatch(code(page), /isArchivedStatus|activeHomes/, page);
  }
  assert.match(code('src/app/(app)/compare/page.js'), /resolveCoBuyerComparePerspectives\(supabase, search, homes\.map\(\(home\) => home\.id\)\)/);
  assert.match(code('src/app/(app)/compare/page.js'), /homes=\{homes\}\s*userId=\{user\.id\}/);
  assert.match(code('src/app/(app)/map/page.js'), /const mapped = await Promise\.all\(homes\.map\(/);
  // The Realtor's read-only Compare is unchanged (no userId, no reconciliation).
  assert.match(code('src/app/(app)/people/[searchId]/compare/page.js'), /<CompareBoard homes=\{homes\} priorities=\{buyerPriorities\(context, owner\)\} coBuyerPerspectives=\{perspectives\} (?!.*userId)[^\n]* readOnly /);
  // The overlay's own Close and a brand-new home keep the awaited revalidation.
  assert.match(overlay, /await refreshMyHomes\(\)\.catch\(\(\) => \{\}\);/);
  assert.match(board, /await refreshMyHomes\(\)\.catch\(\(\) => \{\}\);/);
});

test('saves report the database time of what they wrote; reads report it per home', () => {
  const data = read('src/lib/supabase/collaboration.js');
  assert.match(data, /\}, \{ onConflict: 'home_id,user_id' \}\)\.select\('updated_at'\)\.single\(\);/);
  assert.match(data, /return \{ \.\.\.home, \.\.\.personal, personalUpdatedAt \};/);
  assert.match(data, /return \{ \.\.\.savedHome, \.\.\.personal, personalUpdatedAt \};/);
  assert.match(data, /select\('home_id,status,toured_at,is_favorite,reaction,rejection_reason,ratings,checks,updated_at'\)/);
  assert.match(data, /personalUpdatedAt: stateByHomeId\.get\(home\.id\)\?\.updated_at \|\| null,/);
  assert.match(data, /updatedAt: row\.updated_at \|\| null,/);
});

/* ------------------------------ the ordering rules ------------------------------ */

const T = (micro) => `2026-12-02T10:00:00.${String(micro).padStart(6, '0')}+00:00`;
const home = (over = {}) => ({ id: 'h1', address: '208 Linden Ave', price: '289000', status: 'Saved', isFavorite: false, checks: {}, ratings: {}, personalUpdatedAt: T(100), updatedAt: T(100), coBuyerWantsToTour: true, ...over });

test('a read made before a confirmed save shows the save; a newer read is used as is', () => {
  recordConfirmedHomeSave('me', home({ status: 'Want to Tour', personalUpdatedAt: T(200) }));
  const stale = withConfirmedSave('me', home());
  assert.equal(stale.status, 'Want to Tour');
  assert.equal(stale.coBuyerWantsToTour, true, 'server-derived co-buyer signals are kept');
  assert.equal(stale.personalUpdatedAt, T(200));
  // Read after the save, or after a later write anywhere else (Home Details,
  // another device): the server wins, including a change back to Saved.
  assert.equal(withConfirmedSave('me', home({ status: 'Want to Tour', personalUpdatedAt: T(200) })).status, 'Want to Tour');
  assert.equal(withConfirmedSave('me', home({ status: 'Saved', personalUpdatedAt: T(300) })).status, 'Saved');
  // No state row yet: the save applies.
  assert.equal(withConfirmedSave('me', home({ personalUpdatedAt: null })).status, 'Want to Tour');
  // Microseconds decide, even inside one millisecond.
  assert.ok(timestampMicros(T(201)) > timestampMicros(T(200)));
  assert.equal(withConfirmedSave('me', home({ status: 'Saved', personalUpdatedAt: T(201) })).status, 'Saved');
  assert.equal(timestampMicros('2026-12-02 10:00:00.5+00'), timestampMicros('2026-12-02T10:00:00.500000+00:00'));
});

test('rapid repeated saves: the last write the database confirmed wins, whatever order the confirmations arrive in', () => {
  recordConfirmedHomeSave('me', home({ status: 'Want to Tour', personalUpdatedAt: T(200) }));
  recordConfirmedHomeSave('me', home({ status: 'Want to Tour', personalUpdatedAt: T(400) }));
  recordConfirmedHomeSave('me', home({ status: 'Saved', personalUpdatedAt: T(300) }));
  assert.equal(withConfirmedSave('me', home()).status, 'Want to Tour');
});

test('archive, restore, Unknown vs No and personal Match overrides survive a cached read', () => {
  recordConfirmedHomeSave('me', home({ status: 'Archived', checks: { 'features:Garage': false }, ratings: { 'features:Yard': 'unknown' }, personalUpdatedAt: T(200) }));
  const archived = withConfirmedSave('me', home({ checks: { 'features:Garage': true } }));
  assert.equal(archived.status, 'Archived');
  assert.deepEqual(archived.checks, { 'features:Garage': false }, 'No stays No');
  assert.deepEqual(archived.ratings, { 'features:Yard': 'unknown' }, 'Unknown stays Unknown');
  recordConfirmedHomeSave('me', home({ status: 'Saved', checks: {}, personalUpdatedAt: T(300) }));
  const restored = withConfirmedSave('me', home({ status: 'Archived', personalUpdatedAt: T(200) }));
  assert.equal(restored.status, 'Saved');
  assert.deepEqual(restored.checks, {}, 'a cleared answer stays unanswered, never becomes No');
});

test('Compare / Map membership: a restore after a cached read shows the home; a newer archive anywhere else hides it', () => {
  const visible = (homes) => withConfirmedSaves('me', homes).filter((h) => !['Archived'].includes(h.status)).map((h) => h.id);
  // Read while archived (the cached page), restored here afterwards.
  const cachedRead = [home({ status: 'Archived', personalUpdatedAt: T(200) }), home({ id: 'h2' })];
  assert.deepEqual(visible(cachedRead), ['h2']);
  recordConfirmedHomeSave('me', home({ status: 'Saved', personalUpdatedAt: T(300) }));
  const shown = withConfirmedSave('me', cachedRead[0]);
  assert.deepEqual(visible(cachedRead), ['h1', 'h2']);
  assert.equal(shown.address, '208 Linden Ave', 'its real server data, nothing invented');
  assert.equal(shown.coBuyerWantsToTour, true);
  // Archived again on another device later: the newer server read wins.
  assert.deepEqual(visible([home({ status: 'Archived', personalUpdatedAt: T(400) }), home({ id: 'h2' })]), ['h2']);
  // A home the read does not contain is never made up.
  assert.deepEqual(visible([home({ id: 'h2' })]), ['h2']);
});

test('shared facts are compared field by field, so a co-buyer\'s newer edit is never replaced', () => {
  recordConfirmedHomeSave('me', home({ price: '279000', notes: 'Asked about the roof', updatedAt: T(200) }), { shared: true });
  const stale = withConfirmedSave('me', home({ price: '289000', notes: '' }));
  assert.equal(stale.price, '279000');
  assert.equal(stale.notes, 'Asked about the roof');
  // The co-buyer saved later: their row is newer, so it is used as is.
  const theirs = withConfirmedSave('me', home({ price: '279000', notes: 'Roof is 3 years old', updatedAt: T(300) }));
  assert.equal(theirs.notes, 'Roof is 3 years old');
  // A personal-only save never records shared facts.
  resetConfirmedHomeSaves();
  recordConfirmedHomeSave('me', home({ price: '1', personalUpdatedAt: T(200), updatedAt: T(900) }));
  assert.equal(withConfirmedSave('me', home()).price, '289000');
});

test('each person keeps their own state: another account in the same tab is never changed', () => {
  recordConfirmedHomeSave('owner', home({ status: 'Want to Tour', personalUpdatedAt: T(200) }));
  assert.equal(withConfirmedSave('coBuyer', home()).status, 'Saved');
  assert.equal(withConfirmedSave(null, home()).status, 'Saved');
});

test('a deleted home never comes back from a cached read; untouched lists are returned as is', () => {
  const list = [home(), home({ id: 'h2' })];
  assert.equal(withConfirmedSaves('me', list), list, 'nothing recorded: the same array');
  recordDeletedHome('me', 'h1');
  assert.deepEqual(withConfirmedSaves('me', list).map((h) => h.id), ['h2']);
  assert.equal(withConfirmedSave('me', home()), null);
  assert.deepEqual(withConfirmedSaves('other', list).map((h) => h.id), ['h1', 'h2']);
});

/* ------------------------------ real Postgres ------------------------------ */

let db;
const ids = {};
before(async () => {
  if (!DB_TESTS_ENABLED) return;
  db = createTestDatabase();
  for (const key of ['owner', 'coBuyer', 'realtor']) ids[key] = db.createUser({ email: `${key}.race208@example.com` });
  ids.search = db.admin(`select id from public.searches where user_id = '${ids.owner}'`)[0].id;
  for (const [key, role] of [['coBuyer', 'co_buyer'], ['realtor', 'realtor']]) {
    const invitation = await createInvitation(db.clientFor(ids.owner), ids.search, ids.owner, `${key}.race208@example.com`, role);
    assert.equal((await acceptInvitation(db.clientFor(ids[key]), invitation.token)).success, true);
  }
});
after(() => db?.drop());

dbTest('a cached read shows the Want to Tour saved after it; a fresh read agrees; a later write anywhere else wins', async () => {
  const owner = db.clientFor(ids.owner);
  const added = await saveHomePersonalAndShared(owner, { address: '208 Linden Ave', status: 'Saved', checks: {}, ratings: {} }, ids.owner, ids.search);
  assert.ok(added.personalUpdatedAt && added.updatedAt);
  const [cached] = await getHomesForUser(owner, ids.owner, ids.search, { homeId: added.id });
  assert.equal(cached.personalUpdatedAt, added.personalUpdatedAt);

  const saved = await saveHomePersonalState(owner, { ...cached, status: 'Want to Tour' }, ids.owner, ids.search);
  assert.ok(timestampMicros(saved.personalUpdatedAt) > timestampMicros(cached.personalUpdatedAt), 'the trigger moved updated_at');
  assert.equal(saved.personalUpdatedAt, db.admin(`select updated_at from public.home_member_state where home_id = '${added.id}' and user_id = '${ids.owner}'`)[0].updated_at);
  recordConfirmedHomeSave(ids.owner, saved);

  assert.equal(withConfirmedSave(ids.owner, cached).status, 'Want to Tour', 'the read from before the save');
  const [fresh] = await getHomesForUser(owner, ids.owner, ids.search, { homeId: added.id });
  assert.equal(fresh.status, 'Want to Tour');
  assert.equal(withConfirmedSave(ids.owner, fresh), fresh, 'a read after the save is used as is');

  // Home Details (not recorded here) takes it off the tour list later: the
  // database row is newer, so the server copy wins.
  await saveHomePersonalState(owner, { ...fresh, status: 'Saved' }, ids.owner, ids.search);
  const [later] = await getHomesForUser(owner, ids.owner, ids.search, { homeId: added.id });
  assert.equal(withConfirmedSave(ids.owner, later).status, 'Saved');
  // Persisted: a reload reads the database.
  assert.equal(db.admin(`select status from public.home_member_state where home_id = '${added.id}' and user_id = '${ids.owner}'`)[0].status, 'Saved');
});

dbTest('co-buyer Match stays independent and a co-buyer\'s newer shared edit is kept', async () => {
  const owner = db.clientFor(ids.owner);
  const coBuyer = db.clientFor(ids.coBuyer);
  const added = await saveHomePersonalAndShared(owner, { address: '77 Oak St', price: '300000', status: 'Saved', checks: { 'features:Garage': true }, ratings: {} }, ids.owner, ids.search);
  const [coBuyerCached] = await getHomesForUser(coBuyer, ids.coBuyer, ids.search, { homeId: added.id });
  assert.equal(coBuyerCached.personalUpdatedAt, null, 'no co-buyer row yet');
  const coSaved = await saveHomePersonalState(coBuyer, { ...coBuyerCached, status: 'Want to Tour', checks: { 'features:Garage': false } }, ids.coBuyer, ids.search);
  recordConfirmedHomeSave(ids.coBuyer, coSaved);
  assert.deepEqual(withConfirmedSave(ids.coBuyer, coBuyerCached).checks, { 'features:Garage': false });
  // The owner's own copy is untouched by the co-buyer's record.
  const [ownerRead] = await getHomesForUser(owner, ids.owner, ids.search, { homeId: added.id });
  assert.deepEqual(withConfirmedSave(ids.owner, ownerRead).checks, { 'features:Garage': true });
  assert.equal(withConfirmedSave(ids.owner, ownerRead).status, 'Saved');

  // Owner edits the price on the board; the co-buyer edits notes afterwards.
  const ownerShared = await saveHomePersonalAndShared(owner, { ...ownerRead, price: '295000' }, ids.owner, ids.search);
  recordConfirmedHomeSave(ids.owner, ownerShared, { shared: true });
  assert.equal(withConfirmedSave(ids.owner, ownerRead).price, '295000', 'the cached read gets the owner\'s price');
  await saveHomeSharedFields(coBuyer, added.id, { notes: 'Roof is new' });
  const [afterCoBuyer] = await getHomesForUser(owner, ids.owner, ids.search, { homeId: added.id });
  const shown = withConfirmedSave(ids.owner, afterCoBuyer);
  assert.equal(shown.notes, 'Roof is new');
  assert.equal(shown.price, '295000');
});

dbTest('archive → cached Compare/Map read → restore: the restored home shows with real data; a later archive elsewhere hides it', async () => {
  const owner = db.clientFor(ids.owner);
  const added = await saveHomePersonalAndShared(owner, { address: '12 Birch Ln', price: '310000', status: 'Saved', checks: {}, ratings: {} }, ids.owner, ids.search);
  const archived = await saveHomePersonalState(owner, { ...added, status: 'Archived' }, ids.owner, ids.search);
  recordConfirmedHomeSave(ids.owner, archived);
  // What the Compare / Map page reads now: every home, this one archived.
  const cached = await getHomesForUser(owner, ids.owner, ids.search);
  const activeIds = (homes) => withConfirmedSaves(ids.owner, homes).filter((h) => h.status !== 'Archived').map((h) => h.id);
  assert.ok(!activeIds(cached).includes(added.id));
  const restored = await saveHomePersonalState(owner, { ...archived, status: 'Saved' }, ids.owner, ids.search);
  recordConfirmedHomeSave(ids.owner, restored);
  assert.ok(activeIds(cached).includes(added.id), 'restored over the cached read');
  assert.equal(withConfirmedSave(ids.owner, cached.find((h) => h.id === added.id)).price, '310000');
  // The co-buyer's own view is not affected by the owner's record.
  const coBuyerRead = await getHomesForUser(db.clientFor(ids.coBuyer), ids.coBuyer, ids.search, { homeId: added.id });
  assert.equal(withConfirmedSave(ids.coBuyer, coBuyerRead[0]), coBuyerRead[0]);
  // Archived again elsewhere (not recorded here): the newer read wins.
  await saveHomePersonalState(owner, { ...restored, status: 'Archived' }, ids.owner, ids.search);
  assert.ok(!activeIds(await getHomesForUser(owner, ids.owner, ids.search)).includes(added.id));
  assert.equal(db.admin(`select status from public.home_member_state where home_id = '${added.id}' and user_id = '${ids.owner}'`)[0].status, 'Archived');
});

dbTest('a Realtor still cannot write buyer state, and a failed save records nothing', async () => {
  const owner = db.clientFor(ids.owner);
  const added = await saveHomePersonalAndShared(owner, { address: '9 Elm Ct', status: 'Saved', checks: {}, ratings: {} }, ids.owner, ids.search);
  await assert.rejects(saveHomePersonalState(db.clientFor(ids.realtor), { ...added, status: 'Want to Tour' }, ids.realtor, ids.search));
  assert.equal(db.admin(`select count(*)::int as n from public.home_member_state where home_id = '${added.id}' and user_id = '${ids.realtor}'`)[0].n, 0);
  const [read] = await getHomesForUser(owner, ids.owner, ids.search, { homeId: added.id });
  assert.equal(withConfirmedSave(ids.owner, read), read);
});
