import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(p, 'utf8');

const detail = read('src/components/HomeDetail.jsx');
const detailPage = read('src/app/(app)/homes/(board)/[homeId]/page.js');
const matching = read('src/lib/matching.js');
const globalsCss = read('src/app/globals.css');
const realtorContributions = read('src/components/RealtorContributions.jsx');
const detailLocation = read('src/components/HomeDetailLocation.jsx');

/* ------------------------------ canonical loader/auth boundary ------------------------------ */

test('regression guard: Home Detail still loads exclusively through requireUser()/withAuthRecovery(), scoped to the active search', () => {
  assert.match(detailPage, /withAuthRecovery\(async \(\) => \{/);
  assert.match(detailPage, /const user = await requireUser\(supabase\);/);
  assert.doesNotMatch(detailPage, /supabase\.auth\.getUser\(\)/);
  // A guessed id from another search still has no detail route — the home is
  // read through the current user's own getHomesForUser(), constrained to the
  // active search (and RLS), narrowed to this id.
  assert.match(detailPage, /const \[home\] = await getHomesForUser\(supabase, user\.id, search\.id, \{ homeId \}\);/);
  assert.match(detailPage, /if \(!home\) notFound\(\);/);
});

test('regression guard: no new privileged/RLS path was introduced for this visual pass', () => {
  for (const [name, src] of [['HomeDetail.jsx', detail], ['matching.js', matching]]) {
    assert.doesNotMatch(src, /service_role|SECURITY DEFINER|\.rpc\(/i, `${name} should not introduce a new privileged path`);
  }
});

/* ------------------------------ original listing / edit actions ------------------------------ */

test('original listing renders only when a canonical URL exists, and the edit action is preserved', () => {
  assert.match(detail, /\{home\.listingUrl && <a href=\{home\.listingUrl\} target="_blank" rel="noreferrer">Original listing/);
  // Home Facts edits inline; the full editor stays for apartments and rentals.
  assert.match(detail, /\{!readOnly && usesFullEditor && <button type="button" onClick=\{\(\) => setEditing\(true\)\}>/);
  assert.match(read('src/components/HomeFacts.jsx'), /home\.listingUrl \? <a className="flh-hf-listing" href=\{home\.listingUrl\}/);
  assert.match(detail, /HomeModal presentation="detail-panel"/);
  assert.match(detail, /onSave=\{saveWhole\}/);
});

/* ------------------------------ Match: unaltered, missing Must-Have visible, Unknown ≠ mismatch ------------------------------ */

test('regression guard: Match computation itself is untouched — the new hero summary only reads computeMatch\'s existing aggregate fields', () => {
  assert.match(detail, /const match = computeMatch\(home, priorities, commuteEvaluation\);/);
  // matchFactualSummary is additive: it must never appear inside computeMatch
  // itself, only consumed alongside it.
  const computeMatchBody = matching.match(/export function computeMatch\([\s\S]*?\n\}/)?.[0] || '';
  assert.doesNotMatch(computeMatchBody, /matchFactualSummary/);
});

test('a missing Must-Have is always named in the new hero summary, never smoothed over by the headline percentage', async () => {
  const { computeMatch, matchFactualSummary } = await import('../src/lib/matching.js');
  const priorities = { searchType: 'buy', bedsMin: { value: '4', tier: 'must' } };
  const home = { beds: '2' }; // objective Must-Have, confirmed NOT met
  const match = computeMatch(home, priorities);
  const summary = matchFactualSummary(match);
  assert.equal(match.mustMet < match.mustEvaluated, true);
  assert.match(summary.mustClause, /Must-Have.* missing/);
});

test('an unevaluated Must-Have is reported as unknown, never as met and never as a mismatch', async () => {
  const { computeMatch, matchFactualSummary } = await import('../src/lib/matching.js');
  // bedsMin is evaluated and met (so pct is non-null); bathsMin is also a
  // selected Must-Have but this home's bathrooms aren't recorded, so it stays
  // genuinely unevaluated rather than failed.
  const priorities = { searchType: 'buy', bedsMin: { value: '2', tier: 'must' }, bathsMin: { value: '2', tier: 'must' } };
  const match = computeMatch({ beds: '3' }, priorities);
  const summary = matchFactualSummary(match);
  assert.notEqual(match.pct, null);
  assert.equal(match.mustEvaluated < match.mustTotal, true);
  assert.match(summary.mustClause, /still unknown/);
});

test('all Must-Haves met produces the exact spec\'d factual phrase, and the Important sentence follows the spec\'s "X of Y ... Z doesn\'t match" shape', async () => {
  const { computeMatch, matchFactualSummary } = await import('../src/lib/matching.js');
  const priorities = { searchType: 'buy', bedsMin: { value: '2', tier: 'must' }, bathsMin: { value: '2', tier: 'important' } };
  const home = { beds: '3', baths: '2' };
  const match = computeMatch(home, priorities);
  const summary = matchFactualSummary(match);
  assert.equal(summary.mustClause, 'All Must-Haves met');
  assert.match(summary.importantSentence, /^\d+ of \d+ Important preferences? match\./);
});

test('matchFactualSummary never fabricates a summary when Match itself is unavailable', async () => {
  const { matchFactualSummary } = await import('../src/lib/matching.js');
  assert.equal(matchFactualSummary(null), null);
  assert.equal(matchFactualSummary({ pct: null, mustTotal: 0, mustEvaluated: 0, mustMet: 0, allSelected: [] }), null);
});

test('the hero factual summary only renders when a real Match percentage exists', () => {
  assert.match(detail, /const factualSummary = matchFactualSummary\(match\);/);
  assert.match(detail, /\{factualSummary && \(factualSummary\.mustClause \|\| factualSummary\.importantSentence\) && \(/);
});

test('full Match breakdown distinguishes missing, unknown, and neutral tour evaluations', () => {
  // Match Criteria (src/components/MatchCriteria.jsx) now renders every criterion.
  const criteria = read('src/components/MatchCriteria.jsx');
  assert.match(criteria, /if \(!item\.evaluated\) return \{ tone: 'unknown', text: 'Unknown'/);
  assert.match(criteria, /if \(item\.met === null\) return \{ tone: 'neutral', text: 'Neutral'/);
  assert.match(criteria, /item\.met \? \{ tone: 'met', text: 'Yes'[\s\S]*\{ tone: 'missed', text: 'No'/);
});

/* ------------------------------ Property facts: real fields only ------------------------------ */

test('regression guard: Property Facts are still built only from real, existing fields — never fabricated', () => {
  const homeFactsLib = read('src/lib/homeFacts.js');
  assert.match(homeFactsLib, /\.filter\(Boolean\)/);
  assert.match(homeFactsLib, /formatHomePrice\(home\?\.price, priorities\?\.searchType\)/);
  assert.match(homeFactsLib, /showsRentalFacts \? \[/);
  for (const source of [detail, homeFactsLib]) assert.doesNotMatch(source, /school rating|walkability|crime|neighborhood rating/i);
});

/* ------------------------------ gallery: single photoUrl only, no fabricated gallery ------------------------------ */

test('no multi-image gallery/thumbnail infrastructure was built — the canonical data model only has a single photoUrl field', () => {
  assert.doesNotMatch(detail, /thumbnail|carousel|1 \/ \d|gallery/i);
  assert.match(detail, /\{home\.photoUrl \? <HomePhoto src=\{home\.photoUrl\}/);
});

/* ------------------------------ participant-owned state: unchanged ------------------------------ */

test('regression guard: Favorite/Want to Tour/Archive/post-tour mutations remain on the participant-owned personal-state path', () => {
  for (const label of ['Want to Tour', 'Favorite', 'Archive', 'Restore']) assert.ok(detail.includes(label), `${label} remains available`);
  assert.match(detail, /savePersonal\(toggleFavorite\(home\)\)/);
  assert.match(detail, /savePersonal\(\{ status: home\.status === 'Want to Tour'/);
  assert.match(detail, /saveHomePersonalState\(createClient\(\), next, userId, searchId\)/);
  assert.doesNotMatch(detail, /verdict === 'not_for_me'[\s\S]*setArchiveTarget/);
  assert.match(detail, /<ArchiveConfirmModal/);
  assert.match(detail, /<PostTourModal/);
  assert.match(detail, /applyPostTourVerdict\(current, verdict, patch\)/);
});

test('regression guard: co-buyer perspective stays a distinct, separately-labeled section — never merged into the current participant\'s own state', () => {
  // Their Match stays on Match Criteria; their take (overall feeling, different takes) in Tour Feedback.
  const tour = read('src/components/TourFeedback.jsx');
  assert.match(detail, /coBuyerPerspective\?\.match\?\.pct != null && <Section eyebrow="Co-buyer perspective" title=\{coBuyerName \? `\$\{coBuyerName\}’s Match` : 'How your co-buyer sees this home'\}>/);
  assert.match(tour, /\{coBuyerPerspective && <section className="flh-tour-block flh-tour-cobuyer"/);
  assert.match(tour, /coBuyerName \? `\$\{coBuyerName\}’s take` : 'Your co-buyer’s take'/);
  assert.match(tour, /take\.youLiked \? \(readOnly \? 'They liked it' : 'You liked it'\)/);
});

/* ------------------------------ Realtor context: unchanged semantics, no Realtor Match ------------------------------ */

test('regression guard: Realtor context keeps its own ownership/semantics — no Realtor Match, no Realtor mutation of buyer lifecycle state', () => {
  assert.doesNotMatch(realtorContributions, /Realtor Match/);
  assert.doesNotMatch(realtorContributions, /savePersonal|toggleFavorite|archiveHome|applyPostTourVerdict/);
  assert.match(realtorContributions, /No Realtor context has been added yet\./);
  assert.match(realtorContributions, /Your Want to Tour choice stays yours\./);
});

test('regression guard: Property/Shared Notes ownership copy and the editor placeholder are unchanged', () => {
  const tour = read('src/components/TourFeedback.jsx');
  assert.match(tour, /isCollaborative \? ' Shared with everyone in this search\.' : ''/);
  assert.match(tour, /placeholder="HOA details, sewer\/water, financing options, recent updates, listing terms, or anything else worth noting\."/);
});

/* ------------------------------ Realtor + Notes: side by side on desktop, stacked on mobile ------------------------------ */

test('From the Realtor and the shared notes stay separate sections in Tour Feedback, never one data model', () => {
  // Realtor context keeps its own component and props; the notes are their own section.
  const tourPanel = detail.match(/<TourFeedback[\s\S]*?<\/TourFeedback>/)?.[0] || '';
  assert.match(tourPanel, /<RealtorContributions searchId=\{searchId\} homeId=\{home\.id\} contributions=\{realtorContributions\}/);
  assert.match(read('src/components/TourFeedback.jsx'), /<NotesSection/);
  assert.match(globalsCss, /\.hh-detail-context-row \{ display: grid; grid-template-columns: 1fr 1fr;/);
  assert.match(globalsCss, /@media \(max-width: 880px\) \{\s*\n\s*\.hh-detail-context-row \{ grid-template-columns: 1fr;/);
});

/* ------------------------------ mobile responsive rules still exist ------------------------------ */

test('regression guard: the existing mobile hero photo-first ordering is unchanged', () => {
  const mobileHero = globalsCss.match(/@media\(max-width:720px\) \{[\s\S]*?\n\}/)?.[0] || '';
  assert.ok(mobileHero);
  assert.match(mobileHero, /\.hh-detail-photo \{[^}]*order: 1;/);
  assert.match(mobileHero, /\.hh-detail-identity \{[^}]*order: 2;/);
});

test('desktop refresh exposes the real payment, status chips, wide hero, and actionable Match summary', () => {
  // The estimated payment is a Home Facts basic detail now.
  assert.match(read('src/lib/homeFacts.js'), /row\('Est\. monthly payment', 'estMonthly'/);
  assert.match(detail, /hh-detail-match-card/);
  assert.match(detail, /matchSection\.current\?\.scrollIntoView/);
  assert.match(globalsCss, /\.hh-home-detail \{ max-width: 1320px;/);
  assert.match(globalsCss, /grid-template-columns: minmax\(0, 1\.3fr\) minmax\(390px, 1fr\)/);
});

test('category summaries count met, missing, and unknown independently', () => {
  const criteria = read('src/components/MatchCriteria.jsx');
  // Each row carries its own state (met / missed / unknown), never a merged count.
  assert.match(criteria, /const tone = canAnswer \? \(value === true \? 'met' : value === 'no' \? 'missed' : 'unknown'\) : criterionState\(item\)\.tone;/);
  assert.match(criteria, /rows=\{rows\.filter\(\(item\) => item\.tier === tier\.key\)\}/);
});

test('single canonical photo degrades gracefully without fake thumbnails or counts', () => {
  assert.match(detail, /home\.photoUrl \? <HomePhoto/);
  assert.doesNotMatch(detail, /\+19|24 photos|school rating/i);
});

test('Location and Commute reuses trusted coordinates and the existing Google Maps loader without fabricating route geometry', () => {
  assert.match(detail, /hub\.isHomeProfile \? 'Location & Drive Times' : 'Location & Commute'/);
  assert.match(detailLocation, /currentHomeCoordinates\(home\)/);
  assert.match(detailLocation, /currentDestinationCoordinates\(destination\)/);
  assert.match(detailLocation, /loadGoogleMaps\(key\)/);
  assert.match(detailLocation, /setSelectedId\(destination\.id\)/);
  assert.doesNotMatch(detailLocation, /Polyline|DirectionsService|routePath|routeGeometry/);
});

test('the map keeps its canvas mounted through async coordinate loading and has honest fallbacks', () => {
  assert.match(detailLocation, /const \[coordinatesReady, setCoordinatesReady\] = useState\(false\)/);
  assert.match(detailLocation, /if \(!coordinatesReady && !transientHomePoint && !transientDestinationPoint\) \{ setMapState\('loading'\)/);
  assert.match(detailLocation, /<div ref=\{canvasRef\} className="hh-detail-map-canvas"/);
  assert.doesNotMatch(detailLocation, /mapState !== 'empty' && <div className="hh-detail-map-wrap"/);
  assert.match(detailLocation, /if \(!visiblePoints\.length\) \{ setMapState\('empty'\)/);
  assert.match(detailLocation, /if \(!key\) \{ setMapState\('unconfigured'\)/);
  assert.match(detailLocation, /mapId \? maps\.importLibrary\('marker'\) : Promise\.resolve\(null\)/);
  assert.match(detailLocation, /Commute details remain available alongside the map\./);
  assert.match(detailLocation, /state\.status === 'ok'/);
});

test('commute response coordinates bridge server geocoding to Home Detail without a duplicate client geocoder', () => {
  // Package 6 moved the route's logic to commuteRouting.js and the browser
  // cache to commuteScheduler.js; the bridge is the same.
  const observer = read('src/lib/commuteScheduler.js');
  const commuteRoute = read('src/lib/commuteRouting.js');
  // Package 6 re-review: response dictionaries have no prototype (dict()).
  assert.match(commuteRoute, /const coordinates = \{ homes: dict\(\), destinations: dict\(\) \};/);
  assert.match(commuteRoute, /coordinates\.homes\[id\] = \{ latitude: location\.latitude, longitude: location\.longitude \}/);
  assert.match(observer, /homeCoordinates: coordinates\.homes\?\.\[home\.id\] \|\| null/);
  assert.match(observer, /const destinationCoordinates = coordinates\.destinations\?\.\[destination\.id\] \|\| data\.privatePoints\?\.\[destination\.id\] \|\| null;/);
  assert.match(detailLocation, /validMapPoint\(selectedCommute\?\.homeCoordinates\)/);
  assert.match(detailLocation, /validMapPoint\(selectedCommute\?\.destinationCoordinates\)/);
  assert.doesNotMatch(detailLocation, /geocode|\/api\/commute/);
});

test('selected place drives both the displayed commute and map destination without retaining a stale marker', () => {
  assert.match(detailLocation, /const selected = destinations\.find\(\(item\) => item\.id === selectedId\) \|\| destinations\[0\]/);
  assert.match(detailLocation, /const selectedCommute = selected \? getState\(selected\) : null/);
  assert.match(detailLocation, /return \(\) => \{[\s\S]*markers\.forEach/);
  assert.match(detailLocation, /onClick=\{\(\) => setSelectedId\(destination\.id\)\}/);
});
