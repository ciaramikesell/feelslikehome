import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizePriorities, getItemlistCategories, MOBILE_PRIMARY_TABS, PRIMARY_TABS } from '../src/lib/constants.js';
import { computeMatch, selectPriorityItem, mustHaveStatus, hasNoMustHaveMisses, matchFactualSummary, selectHomeCardCriteria, criterionLabel } from '../src/lib/matching.js';
import { evaluateCommute } from '../src/lib/commute.js';
import {
  EMPTY_FILTERS, SORT_OPTIONS, SORT_MENU, MATCH_THRESHOLDS, normalizeFilters, activeFilterLabels, activeFilterCount, applyContenderFilters,
  contenderCountLabel, showMatchingLabel, singleFilterCounts, sortContenders, sortLabel,
} from '../src/lib/homesCollection.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const homesVocabulary = { singularLower: 'home', pluralLower: 'homes', plural: 'Homes' };

function select(priorities, categoryKey, label, tier, kind = 'check') {
  const def = getItemlistCategories(priorities.searchType).find((category) => category.key === categoryKey);
  return { ...priorities, [categoryKey]: selectPriorityItem(priorities[categoryKey], def, { label, kind }, tier) };
}

// Purchase search: two Must Haves, one Important, budget Important.
let buyer = normalizePriorities({ searchType: 'purchase', budget: { value: '500000', tier: 'important' } });
buyer = select(buyer, 'features', 'Home office', 'must');
buyer = select(buyer, 'exterior', 'Fenced yard', 'must');
buyer = select(buyer, 'features', 'Central air', 'important');

const homes = [
  { id: 'all-met', createdAt: '2026-01-01', price: '450000', address: '1 Oak St, Troy, MI', status: 'Saved', isFavorite: true, checks: { 'features:Home office': true, 'exterior:Fenced yard': true, 'features:Central air': true } },
  { id: 'must-missed', createdAt: '2026-01-02', price: '480000', address: '2 Elm St, Troy, MI', status: 'Want to Tour', checks: { 'features:Home office': 'no', 'exterior:Fenced yard': true, 'features:Central air': true } },
  { id: 'must-unknown', createdAt: '2026-01-03', price: '520000', address: '3 Pine St, Novi, MI', status: 'Saved', checks: { 'exterior:Fenced yard': true } },
  { id: 'nothing-known', createdAt: '2026-01-04', price: '', address: '4 Ash St, Novi, MI', status: 'Saved', checks: {} },
  // Historical boolean false is Unknown, never a miss.
  { id: 'legacy-false', createdAt: '2026-01-05', price: '400000', address: '5 Birch St, Troy, MI', status: 'Saved', isFavorite: true, checks: { 'features:Home office': false, 'exterior:Fenced yard': true } },
];
const evaluate = (home) => computeMatch(home, buyer);
const ids = (list) => list.map((home) => home.id);

/* ------------------------------------ canonical Must Haves ------------------------------------ */

test('mustHaveStatus reads Must Haves straight from computeMatch: only a confirmed miss is missing', () => {
  assert.deepEqual(Object.fromEntries(homes.map((home) => {
    const { total, met, missed, neutral, unknown } = mustHaveStatus(evaluate(home));
    return [home.id, { total, met, missed, neutral, unknown }];
  })), {
    'all-met': { total: 2, met: 2, missed: 0, neutral: 0, unknown: 0 },
    'must-missed': { total: 2, met: 1, missed: 1, neutral: 0, unknown: 0 },
    'must-unknown': { total: 2, met: 1, missed: 0, neutral: 0, unknown: 1 },
    'nothing-known': { total: 2, met: 0, missed: 0, neutral: 0, unknown: 2 },
    'legacy-false': { total: 2, met: 1, missed: 0, neutral: 0, unknown: 1 },
  });
});

test('No Must-Haves missing agrees with Home Detail and the factual summary for every home', () => {
  const kept = new Set(ids(applyContenderFilters(homes, { noMustMissing: true }, evaluate)));
  assert.deepEqual([...kept], ['all-met', 'must-unknown', 'nothing-known', 'legacy-false']);
  for (const home of homes) {
    const match = evaluate(home);
    const status = mustHaveStatus(match);
    // The same answer from the filter, the Home Detail panel's counts, and the hero sentence.
    assert.equal(kept.has(home.id), status.missed === 0, home.id);
    assert.equal(hasNoMustHaveMisses(match), status.missed === 0, home.id);
    const clause = matchFactualSummary(match)?.mustClause || '';
    assert.equal(/missing/.test(clause), status.missed > 0, `${home.id}: ${clause}`);
  }
});

test('regression: a neutral tour response on a Must Have is not reported as missing anywhere', () => {
  // Before this pass, the filter (mustMet === mustEvaluated) and the Home Detail
  // hero sentence (mustEvaluated - mustMet) both counted a neutral response as a
  // miss, while the card showed it as neutral ("—"). computeMatch defines neutral
  // as evaluated but neither a pass nor a failure.
  let renter = normalizePriorities({ searchType: 'rental' });
  renter = select(renter, 'homeFeel', 'Natural Light', 'must', 'rating');
  const home = { id: 'neutral', ratings: { 'homeFeel:Natural Light': 'neutral' }, checks: {} };
  const match = computeMatch(home, renter);
  assert.equal(match.mustEvaluated, 1);
  assert.equal(match.mustMet, 0);
  assert.deepEqual(mustHaveStatus(match), { all: match.allSelected, total: 1, met: 0, missed: 0, neutral: 1, unknown: 0 });
  assert.ok(hasNoMustHaveMisses(match));
  assert.equal(applyContenderFilters([home], { noMustMissing: true }, (h) => computeMatch(h, renter)).length, 1);
  assert.doesNotMatch(matchFactualSummary({ ...match, pct: 50 }).mustClause, /missing/);
});

test('the card breakdown keeps evaluated = match + don’t match, with unknown and neutral as their own groups, over every selected criterion', () => {
  for (const home of homes) {
    const { criteriaSummary: s } = selectHomeCardCriteria(evaluate(home));
    assert.equal(s.evaluated, s.matches.length + s.mismatches.length);
    assert.equal(s.total, s.evaluated + s.unknown.length + s.neutral.length);
    // Every selected criterion, Must Haves included, is in exactly one group.
    assert.equal(s.total, evaluate(home).allSelected.length, home.id);
  }
  const { criteriaSummary } = selectHomeCardCriteria(evaluate(homes.find((home) => home.id === 'nothing-known')));
  // Unknown is never a mismatch — including the two unknown Must Haves.
  assert.deepEqual([criteriaSummary.matches.length, criteriaSummary.mismatches.length, criteriaSummary.unknown.length], [0, 0, 4]);
  assert.deepEqual(criteriaSummary.unknown.slice(0, 2).map((criterion) => criterion.tier), ['must', 'must'], 'Must Haves first');
  // A failed Must Have is counted in "don't match" as well as listed above it.
  const missed = selectHomeCardCriteria(evaluate(homes.find((home) => home.id === 'must-missed')));
  assert.ok(missed.criteriaSummary.mismatches.some((criterion) => criterion.key === 'features:Home office'));
  assert.ok(missed.mustHaves.some((criterion) => criterion.key === 'features:Home office' && criterion.met === false));
});

/* ------------------------------------ filters and sorting ------------------------------------ */

test('filters combine, count correctly, and clearing restores the whole collection', () => {
  // Favorites is no longer a My Homes filter: a stale `favorites` key never narrows
  // the list (stored favorites themselves are untouched).
  assert.deepEqual(ids(applyContenderFilters(homes, { favorites: true }, evaluate)), ids(homes));
  assert.deepEqual(normalizeFilters({ favorites: true }), EMPTY_FILTERS);
  assert.deepEqual(Object.keys(EMPTY_FILTERS), ['minMatch', 'noMustMissing', 'wantToTour']);
  assert.deepEqual(ids(applyContenderFilters(homes, { wantToTour: true }, evaluate)), ['must-missed']);
  assert.deepEqual(ids(applyContenderFilters(homes, { wantToTour: true, noMustMissing: true }, evaluate)), []);
  assert.deepEqual(ids(applyContenderFilters(homes, { minMatch: 90, noMustMissing: true }, evaluate)), ['all-met', 'must-unknown', 'legacy-false']);
  // Match is computed from known criteria only: an unknown Must Have neither lowers
  // nor raises it (must-unknown's known criteria nearly all match).
  assert.deepEqual(ids(applyContenderFilters(homes, { minMatch: 90 }, evaluate)), ['all-met', 'must-unknown', 'legacy-false']);
  // A home with no computable Match never passes a threshold.
  assert.ok(!ids(applyContenderFilters(homes, { minMatch: 90 }, evaluate)).includes('nothing-known'));
  assert.deepEqual(ids(applyContenderFilters(homes, EMPTY_FILTERS, evaluate)), ids(homes));
  assert.deepEqual(ids(applyContenderFilters(homes, EMPTY_FILTERS, evaluate, 'novi')), ['must-unknown', 'nothing-known']);
  assert.deepEqual(singleFilterCounts(homes, evaluate), { all: 5, match90: 3, noMustMissing: 4, wantToTour: 1 });
});

test('the active-filter summary and apply button are derived from the actual filter state and count', () => {
  assert.deepEqual(activeFilterLabels(EMPTY_FILTERS), []);
  assert.deepEqual(activeFilterLabels({ minMatch: 90, noMustMissing: true }), ['90%+ Match', 'No Must-Haves missing']);
  assert.equal(activeFilterCount({ favorites: true, wantToTour: true }), 1);
  assert.deepEqual(activeFilterLabels({ favorites: true }), []);
  const count = applyContenderFilters(homes, { noMustMissing: true }, evaluate).length;
  assert.equal(showMatchingLabel(count, homesVocabulary), 'Show 4 matching homes');
  assert.equal(showMatchingLabel(1, homesVocabulary), 'Show 1 matching home');
  assert.equal(showMatchingLabel(0, homesVocabulary), 'No homes match these filters');
  assert.equal(contenderCountLabel(12, homesVocabulary), '12 homes you’re considering');
  assert.equal(contenderCountLabel(1, homesVocabulary), '1 home you’re considering');
});

test('only the existing sort modes and Match threshold are offered', () => {
  assert.deepEqual(SORT_OPTIONS.map(({ key }) => key), ['matchDesc', 'newest', 'oldest', 'priceAsc', 'priceDesc', 'matchAsc']);
  assert.equal(sortLabel('matchDesc', { short: true }), 'Best match');
  // The toolbar's "Sort By:" menu offers exactly the same modes.
  assert.deepEqual(SORT_MENU.map(({ key }) => key).sort(), SORT_OPTIONS.map(({ key }) => key).sort());
  assert.deepEqual(SORT_MENU.map(({ label }) => label), ['Newest', 'Oldest', 'Best match', 'Lowest match', 'Price: low to high', 'Price: high to low']);
  assert.deepEqual([...MATCH_THRESHOLDS], [90]);
  const byMatch = ids(sortContenders(homes, 'matchDesc', evaluate));
  assert.equal(byMatch.at(-1), 'nothing-known'); // unknown Match sorts last, never as 0%
  assert.deepEqual(ids(sortContenders(homes, 'newest', evaluate)), ['legacy-false', 'nothing-known', 'must-unknown', 'must-missed', 'all-met']);
  assert.deepEqual(ids(sortContenders(homes, 'priceAsc', evaluate)), ['legacy-false', 'all-met', 'must-missed', 'must-unknown', 'nothing-known']);
});

test('My Homes filters, sorts, and counts with the same Match the cards render (including Commute)', () => {
  const board = read('src/components/HomesBoard.jsx');
  // Package 6: Commute plus the buyer's own destination criteria, from the same results.
  assert.match(board, /evaluateDestinations\(initialCommuteDestinations, \(destination\) => readCommuteResult\(home, destination\)\)/);
  assert.match(board, /cache\.set\(home, computeMatch\(home, priorities, commuteEvaluation\)\)/);
  // Quick filters, then Filter My Homes, then the chosen sort — every step with the same evaluate.
  assert.match(board, /applyContenderFilters\(baseList, filters, evaluate, query\)/);
  assert.match(board, /applyHomeFilters\(quickFiltered, mode === 'homes' \? homeFilters : EMPTY_HOME_FILTERS, evaluate,/);
  assert.match(board, /sortContenders\(refinement\.visible, sortBy, evaluate\)/);
  assert.match(board, /singleFilterCounts\(activeHomes, evaluate\)/);
  // The former commute-less pathway is gone.
  assert.doesNotMatch(board, /computeMatch\(h, priorities\)/);
  const observer = read('src/lib/useCommuteObserver.js');
  assert.match(observer, /export function readCommuteResult\(home, destination\)/);
  // A route nobody has requested reads as Unknown, exactly as the card's own state.
  const commuteSearch = { maxDriveMinutes: 30 };
  assert.deepEqual(evaluateCommute([commuteSearch], () => ({ status: 'idle' })), { evaluated: false, met: null, detail: 'Commute time not available yet' });
});

/* ------------------------------------ My Homes presentation ------------------------------------ */

test('My Homes has no visible page header (the selected Homes tab names the page) and keeps the Add action', () => {
  const page = read('src/app/(app)/homes/(board)/layout.js');
  assert.match(page, /<h1 className="sr-only">My \{homeVocabulary\(normalizedPriorities\)\.plural\}<\/h1>/);
  assert.doesNotMatch(page, /hh-homes-purpose|hh-homes-instructions|contenderCountLabel/);
  const board = read('src/components/HomesBoard.jsx');
  assert.match(board, /<span aria-hidden="true">\+<\/span> Add a \{vocabulary\.singular\}/);
  assert.match(board, /placeholder="Search address, city, or feature\.\.\."/);
  assert.match(board, /<span className="sr-only">Search your \{vocabulary\.pluralLower\}<\/span>/);
  // Map is a primary tab now, not a toolbar pill.
  assert.doesNotMatch(board, /flh-control-pill/);
});

test('phones get the same full card (approved 390 frame): no compact row, badge, or state tags', () => {
  const board = read('src/components/HomesBoard.jsx');
  const css = read('src/app/globals.css');
  assert.match(board, /mode === 'homes' \? 'is-contender' : ''/);
  assert.doesNotMatch(board, /MatchBadge|hh-contender-meta|hh-contender-match|HomesFilterSheet/);
  assert.doesNotMatch(css, /\.hh-home-card\.is-contender \.hh-home-card-surface \{[^}]*flex-direction: row/);
  // Click-through opens the home overlay (/homes/[id]) over the board.
  assert.match(board, /const homeHref = overlayHref\(home\.id, mode\);/);
  assert.match(board, /return `\/homes\/\$\{encodeURIComponent\(homeId\)\}\$\{RETURN_MODES\.has\(mode\)/);
  assert.match(board, /<Link href=\{homeHref\} scroll=\{false\} onClick=\{onOpen\} className="hh-home-identity-link">/);
});

test('multiple Places That Matter are never collapsed to one', () => {
  const board = read('src/components/HomesBoard.jsx');
  const detail = read('src/components/HomeDetail.jsx');
  const location = read('src/components/HomeDetailLocation.jsx');
  assert.doesNotMatch(board, /commuteDestinations\.slice\(0, 1\)/);
  assert.match(detail, /commuteDestinations\.map\(\(destination\) => destination\.label\)\.join\(' · '\)/);
  assert.match(location, /\{destinations\.map\(\(destination\) => \{/);
  // A pending/failed route keeps its row with an honest status.
  assert.match(location, /state\.status === 'loading' \|\| state\.status === 'idle' \? 'Calculating…' : 'Not available yet'/);
});

/* ------------------------------------ Home Detail ------------------------------------ */

test('Home Detail’s Match reads only the canonical match and keeps Unknown distinct', () => {
  // Match Criteria (one layout at every width) replaced the separate phone panel.
  const criteria = read('src/components/MatchCriteria.jsx');
  assert.match(criteria, /const rows = match\?\.allSelected \|\| \[\];/);
  assert.match(criteria, /if \(!item\.evaluated\) return \{ tone: 'unknown', text: 'Unknown'/);
  assert.doesNotMatch(criteria, /computeMatch\(|pct\s*=[^=]/);
  // Partial data: nothing known yields no percentage and every criterion Unknown.
  const match = evaluate(homes.find((home) => home.id === 'nothing-known'));
  assert.equal(match.pct, null);
  assert.equal(mustHaveStatus(match).unknown, 2);
});

test('Home Detail keeps its real actions, gated exactly as before, with a phone action bar above the nav', () => {
  const detail = read('src/components/HomeDetail.jsx');
  const css = read('src/app/globals.css');
  assert.match(detail, /savePersonal\(\{ status: home\.status === 'Want to Tour' \? 'Saved' : 'Want to Tour' \}\)/);
  assert.match(detail, /savePersonal\(toggleFavorite\(home\)\)/);
  assert.match(detail, /setArchiveTarget\(home\)/);
  assert.match(detail, /Original listing/);
  assert.match(read('src/components/HomeFacts.jsx'), /home\.suggestedBy && <span className="hh-provenance">Suggested by \{home\.suggestedBy\}<\/span>/);
  assert.match(css, /\.flh-detail-action-bar \{[^}]*bottom: calc\(62px \+ env\(safe-area-inset-bottom\)\)/);
  assert.match(css, /\.hh-home-detail \{ position: relative; padding-bottom: calc\(96px \+ env\(safe-area-inset-bottom\)\); \}/);
  // Nothing invented: no neighborhood/amenity claims were added.
  assert.doesNotMatch(detail, /Neighborhood snapshot|walkab|parks nearby/i);
});

test('Match stays participant-specific: pages evaluate the signed-in participant’s own priorities', () => {
  // My Homes' layout resolves them once; the home overlay reads the same ones
  // from the shared workspace instead of resolving its own.
  assert.match(read('src/app/(app)/homes/(board)/layout.js'), /resolvePriorities\(supabase, search, user\.id\)/);
  assert.match(read('src/components/HomeOverlay.jsx'), /const \{ priorities, [^}]*\} = workspace;/);
  assert.match(read('src/components/HomeOverlay.jsx'), /computeMatch\(home, priorities, evaluateDestinations\(commuteDestinations, getState\)\)/);
  // The co-buyer's Match stays a separate, server-resolved perspective.
  assert.match(read('src/components/HomeDetail.jsx'), /coBuyerPerspective\.match\.pct/);
});

/* ------------------------------------ navigation & desktop ------------------------------------ */

test('the phone bottom bar is unchanged; one toolbar, chips, and full cards serve every width', () => {
  assert.deepEqual(MOBILE_PRIMARY_TABS.map(({ key }) => key), ['homes', 'tour', 'compare', 'map', 'search']);
  assert.deepEqual(PRIMARY_TABS.map(({ label }) => label), ['Homes', 'Want to Tour', 'Compare', 'Map', 'Archived']);
  const board = read('src/components/HomesBoard.jsx');
  assert.match(board, /className="hh-homes-toolbar"/);
  assert.match(board, /const sortOptions = exploringFirst \? SORT_MENU\.filter\([^\n]+ : SORT_MENU;/);
  assert.match(board, /\{sortOptions\.map\(\(option\) => <option key=\{option\.key\} value=\{option\.key\}>\{option\.label\}<\/option>\)\}/);
  assert.match(board, /\{ key: 'noMustMissing', label: 'No Must-Haves Missing' \}/);
  assert.match(board, /className=\{`hh-match-panel/);
  assert.match(board, /className="hh-home-card-actions"/);
  const css = read('src/app/globals.css');
  assert.match(css, /\.flh-mobile-only \{ display: none; \}/);
  // Filter chips scroll sideways on phones instead of wrapping into several rows.
  assert.match(css, /\.hh-filter-chips \{ overflow-x: auto; margin-inline: -16px;/);
});

/* ------------------------- Must Have presentation consistency ------------------------- */


// Must Haves from every kind of source: a Location criterion, the buyer's own
// custom priority, a Basics constraint (budget), plus Exterior and Features.
let mixed = normalizePriorities({ searchType: 'purchase', budget: { value: '400000', tier: 'must' } });
mixed = select(mixed, 'location', 'Reputable Schools', 'must');
mixed = { ...mixed, features: selectPriorityItem(mixed.features, { coreItems: [], suggestedItems: [] }, { label: 'Mudroom', kind: 'check', source: 'custom' }, 'must') };
mixed = select(mixed, 'exterior', 'Fenced yard', 'must');
mixed = select(mixed, 'features', 'Home office', 'must');
mixed = select(mixed, 'features', 'Central air', 'important');

const mixedHomes = [
  // Location miss, custom unknown, budget met.
  { id: 'loc-miss', price: '350000', checks: { 'location:Reputable Schools': 'no', 'exterior:Fenced yard': true, 'features:Home office': true } },
  // Custom Must Have missed; Location unknown.
  { id: 'custom-miss', price: '390000', checks: { 'features:Mudroom': 'no', 'exterior:Fenced yard': true } },
  // Budget (a Basics Must Have) missed; everything else unknown.
  { id: 'budget-miss', price: '480000', checks: {} },
  // No confirmed misses; several unknown.
  { id: 'no-miss', price: '399000', checks: { 'location:Reputable Schools': true, 'features:Home office': true } },
];
const evaluateMixed = (home) => computeMatch(home, mixed);
const stateOf = (criterion) => (!criterion.evaluated ? 'unknown' : criterion.met === null ? 'neutral' : criterion.met ? 'met' : 'missing');

test('desktop card lists Location, custom, and Basics Must Haves — not only Features/Exterior', () => {
  const preview = selectHomeCardCriteria(evaluateMixed(mixedHomes[0]));
  const shown = preview.mustHaves;
  assert.deepEqual(new Set(shown.map((criterion) => criterion.key)), new Set(['budget', 'location:Reputable Schools', 'features:Mudroom', 'exterior:Fenced yard', 'features:Home office']));
  // Every Must Have, never a dropped category.
  assert.equal(preview.mustHaves.length, 5);
  // The failed Location Must Have leads the preview.
  assert.equal(preview.mustHaves[0].key, 'location:Reputable Schools');
  assert.deepEqual(shown.map(criterionLabel).sort(), ['Fenced Yard', 'Home Office', 'Mudroom', 'Reputable Schools', 'Within budget']);
});

test('card preview, Home Detail, and the No Must-Haves missing filter agree on every Must Have’s state', () => {
  const kept = new Set(applyContenderFilters(mixedHomes, { noMustMissing: true }, evaluateMixed).map((home) => home.id));
  assert.deepEqual([...kept], ['no-miss']);
  for (const home of mixedHomes) {
    const match = evaluateMixed(home);
    const detail = mustHaveStatus(match); // Home Detail panel + phone card cue
    const card = selectHomeCardCriteria(match); // desktop card preview
    const cardStates = Object.fromEntries(card.mustHaves.map((criterion) => [criterion.key, stateOf(criterion)]));
    const detailStates = Object.fromEntries(detail.all.map((criterion) => [criterion.key, stateOf(criterion)]));
    assert.deepEqual(cardStates, detailStates, home.id);
    const cardShowsMiss = Object.values(cardStates).includes('missing');
    assert.equal(kept.has(home.id), !cardShowsMiss, home.id);
    assert.equal(cardShowsMiss, detail.missed > 0, home.id);
  }
  // Unknown stays distinct from a miss on every surface.
  const unknownHome = mixedHomes.find((home) => home.id === 'no-miss');
  const states = selectHomeCardCriteria(evaluateMixed(unknownHome)).mustHaves.map(stateOf);
  assert.ok(states.includes('unknown'));
  assert.ok(!states.includes('missing'));
});

test('the card renders every Must Have with the shared label, and no "+N more" / "Show fewer" control', () => {
  const board = read('src/components/HomesBoard.jsx');
  assert.match(board, /\{!item\.evaluated \? '\?' : neutral \? '—' : item\.met \? '✓' : '✕'\}<\/span>\s*\{criterionLabel\(item\)\}/);
  assert.match(board, /\{mustHaves\.map\(\(item\) => \{/);
  assert.doesNotMatch(board, /mustOverflow|hiddenMustHaves|showAllMustHaves|more Must Have|Show fewer|hh-must-overflow/);
  const matching = read('src/lib/matching.js');
  assert.match(matching, /\.filter\(\(\{ criterion \}\) => criterion\.tier === 'must'\)/);
  assert.doesNotMatch(matching, /category === 'features' \|\| category === 'exterior'/);
});
