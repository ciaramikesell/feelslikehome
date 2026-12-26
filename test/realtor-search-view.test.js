const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const data = fs.readFileSync('src/lib/supabase/collaboration.js', 'utf8');
const workspace = fs.readFileSync('src/components/RealtorWorkspace.jsx', 'utf8');
const shell = fs.readFileSync('src/components/AppShell.jsx', 'utf8');
const detail = fs.readFileSync('src/components/HomeDetail.jsx', 'utf8');
const listPage = fs.readFileSync('src/app/(app)/people/page.js', 'utf8') + fs.readFileSync('src/components/MyClientsView.jsx', 'utf8');
const contextPage = fs.readFileSync('src/app/(app)/people/[searchId]/page.js', 'utf8');
const peopleError = fs.readFileSync('src/app/(app)/people/error.js', 'utf8');
const clientError = fs.readFileSync('src/app/(app)/people/[searchId]/error.js', 'utf8');
const appLayout = fs.readFileSync('src/app/(app)/layout.js', 'utf8');
const migration = fs.readFileSync('supabase/migrations/2026-09-16-realtor-search-view.sql', 'utf8');
const css = fs.readFileSync('src/app/globals.css', 'utf8');

test('My Clients is relationship-scoped, batched, and coexists with My Search', () => {
  assert.match(data, /eq\('user_id', userId\)\.eq\('role', 'realtor'\)/);
  assert.match(data, /\.in\('search_id', ids\)/);
  assert.doesNotMatch(data, /service.role|service_role/i);
  assert.match(shell, /My Clients/);
  assert.match(shell, /My Search/);
  assert.match(listPage, /activeCount/);
  assert.match(listPage, /wantToTourCount/);
});

test('one or many authorized clients render while empty relationships are intentional', () => {
  assert.match(listPage, /relationships\.map/);
  assert.match(listPage, /<h1>My Clients<\/h1>/);
  assert.match(listPage, /You don&apos;t have any clients here yet/);
  assert.match(listPage, /const empty = !connected\.length && !prospective\.length && !disconnected\.length/);
});

test('Realtor context hides buyer navigation without changing dual-role permissions', () => {
  assert.match(appLayout, /workspace="realtor"/);
  assert.match(shell, /workspace = 'buyer'/);
  // Buyer chrome renders only for the buyer workspace (never realtor, never the
  // search-less Account shell).
  assert.match(shell, /const hasBuyerSearch = workspace === 'buyer';/);
  assert.match(shell, /hasBuyerSearch && <nav className="hh-tabs"/);
  assert.match(shell, /hasBuyerSearch && <MobileNav/);
  assert.match(shell, /\(isRealtorWorkspace \|\| hasRealtorRelationships\).*My Clients/);
  assert.match(shell, /hasBuyerSearch && !hub\.isHomeProfile && <Link[\s\S]*?My Search/);
});

test('URL access fails closed before any client context is returned', () => {
  assert.match(data, /eq\('search_id', searchId\).*eq\('user_id', userId\).*eq\('role', 'realtor'\)/s);
  assert.match(data, /if \(!membership\) return null/);
  assert.match(contextPage, /if \(!context\) notFound\(\)/);
  assert.match(migration, /is_search_realtor\(participants\.search_id, auth\.uid\(\)\)/);
  assert.match(migration, /revoke execute.*anon, service_role/);
  assert.match(peopleError, /We couldn’t load My Clients/);
  assert.doesNotMatch(peopleError, /this client search/);
  assert.match(clientError, /We couldn’t load this client search/);
  assert.match(clientError, /Back to My Clients/);
});

test('priorities preserve tiers and participant attribution rather than consensus', () => {
  assert.match(workspace, /const buckets = prioritySummary\(priorities\);/);
  assert.match(workspace, /buyersOf\(context\)\.map\(\(person\)/);
  assert.match(workspace, /person\.display_name/);
  assert.doesNotMatch(workspace, /average|combined score|consensus/i);
});

test('active, Want to Tour, Favorite, reaction, rating and archived signals are visible', () => {
  for (const signal of ['Want to Tour', 'Favorite', 'reaction', 'TOUR_RATING_KEY', 'Archived', '% Match']) assert.ok(workspace.includes(signal), signal);
  assert.match(workspace, /states\.every\(\(state\) => state\.status === 'Archived'\)/);
  assert.match(workspace, /tour\.length > 0/);
});

test('Realtor detail is read-only below controls and Compare has no Realtor Match', () => {
  const tour = fs.readFileSync('src/components/TourFeedback.jsx', 'utf8');
  const matchCriteria = fs.readFileSync('src/components/MatchCriteria.jsx', 'utf8');
  assert.match(tour, /\{!readOnly && <div className="flh-tour-plans"/);
  assert.match(tour, /\{!readOnly && <button type="button" className="hh-btn hh-btn-ghost" onClick=\{onRecordTake\}>/);
  assert.match(tour, /\{!readOnly && !editing && <button/);
  // Match answers are personal state too: read-only shows text, never controls.
  assert.match(matchCriteria, /: readOnly \? <span className=\{`flh-mc2-state is-\$\{tone\}`\}>/);
  // The phone action bar is personal state too, so it is gated the same way.
  assert.match(detail, /\{!readOnly && !isArchivedStatus\(home\.status\) && section === 'match' && <div className="flh-mobile-only flh-detail-action-bar">/);
  assert.match(detail, /!readOnly && editing && <HomeModal/);
  assert.match(detail, /!readOnly && archiveTarget/);
  assert.match(detail, /!readOnly && reflecting/);
  assert.match(workspace, /Compare contenders/);
  assert.doesNotMatch(workspace, /Realtor Match/);
});

test('loading, error, no-home, no-WTT, no-archive and mobile states are explicit', () => {
  assert.ok(fs.existsSync('src/app/(app)/people/loading.js'));
  assert.ok(fs.existsSync('src/app/(app)/people/error.js'));
  assert.match(workspace, /No homes have been added yet/);
  assert.match(workspace, /tour\.length > 0/);
  assert.match(workspace, /archived\.length > 0/);
  assert.match(css, /@media\(max-width:760px\)/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
});
