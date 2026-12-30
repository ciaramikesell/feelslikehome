// Home Discovery V9 Work package A: the six-step shell, the Welcome, Step 1
// (search essentials) and the scoped Neighborhood Desk components. Pure rules
// run here; the screens themselves are exercised in a browser by
// scripts/visual/discovery-e2e.mjs, and Step 1 persistence against a real
// Postgres by home-discovery-v9-shell-db.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  DISCOVERY_HANDOFF_PATH, ESSENTIAL_FIELDS, WELCOME, WELCOME_PATHS, collectionSummary, discoveryHref, discoveryProgress,
  essentialFirmness, formatEssentialValue, isDiscoveryHandoff, nextDiscoveryStep, parseDiscoveryStep, parseEssentialInput,
  previousDiscoveryStep, welcomeDestination,
} from '../src/lib/homeDiscoveryFlow.js';
import {
  createHomeDiscoveryDraft, homeCollectionView, planHomeDiscoveryConfirmation, relaxFirmRequirement, SEARCH_ESSENTIALS,
  searchEssentialsView, selectPreset, setDiscoveryAnswers, setSearchEssential,
} from '../src/lib/homeDiscoveryDraft.js';
import { normalizePriorities } from '../src/lib/constants.js';
import { lotSizeAcres } from '../src/lib/lotSize.js';
import { homeDiscoveryEnabled } from '../src/lib/featureFlags.js';

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const apply = (draft, ...ops) => ops.reduce((current, op) => op(current), draft);

/* --------------------------------- navigation -------------------------------- */

test('navigation: the Welcome, then six numbered steps carried in the URL', () => {
  assert.equal(parseDiscoveryStep(undefined), WELCOME);
  for (const bad of ['0', '7', '-1', 'two', '1.5', '', '99']) assert.equal(parseDiscoveryStep(bad), WELCOME, bad);
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => parseDiscoveryStep(String(n))), [1, 2, 3, 4, 5, 6]);
  assert.equal(discoveryHref(WELCOME), '/discovery');
  assert.equal(discoveryHref(3), '/discovery?step=3');
  assert.equal(discoveryHref(1, '/dev/discovery'), '/dev/discovery?step=1');
  assert.equal(nextDiscoveryStep(WELCOME), 1);
  assert.equal(nextDiscoveryStep(5), 6);
  assert.equal(nextDiscoveryStep(6), null, 'the Home Profile is a destination, not Step 7');
  assert.equal(previousDiscoveryStep(1), WELCOME);
  assert.equal(previousDiscoveryStep(6), 5, 'Back from the Final review returns to Step 5');
});

test('progress: approved labels, "Step N of 6", and done / current / upcoming segments', () => {
  assert.equal(discoveryProgress(WELCOME), null, 'the Welcome is outside the numbered progress');
  const one = discoveryProgress(1);
  assert.equal(one.caption, 'Step 1 of 6');
  assert.equal(one.label, 'Search essentials');
  assert.deepEqual(one.segments.map((s) => s.state), ['current', 'upcoming', 'upcoming', 'upcoming', 'upcoming', 'upcoming']);
  const five = discoveryProgress(5, [1, 2, 3, 4, 5]);
  assert.equal(five.label, 'Character & outdoor living');
  assert.deepEqual(five.segments.map((s) => s.state), ['done', 'done', 'done', 'done', 'current', 'upcoming']);
  // A step visited earlier (then left by Back) still shows as done.
  assert.equal(discoveryProgress(2, [1, 2, 3, 4]).segments[3].state, 'done');
  assert.equal(discoveryProgress(6).label, 'Final review');
});

test('Welcome: nothing chosen means nowhere to go; renters keep the existing onboarding', () => {
  assert.equal(welcomeDestination(null, WELCOME_PATHS.DISCOVER), null);
  assert.equal(welcomeDestination(undefined, WELCOME_PATHS.SAVE_FIRST), null);
  assert.deepEqual(welcomeDestination('home_buy', WELCOME_PATHS.DISCOVER), { type: 'discovery' });
  assert.deepEqual(welcomeDestination('home_buy', WELCOME_PATHS.SAVE_FIRST), { type: 'save_first', href: '/homes?add=1' });
  for (const rental of ['home_rent', 'apartment_rent']) {
    for (const path of Object.values(WELCOME_PATHS)) assert.deepEqual(welcomeDestination(rental, path), { type: 'renter_onboarding', href: DISCOVERY_HANDOFF_PATH });
  }
  assert.equal(isDiscoveryHandoff('discovery'), true);
  assert.equal(isDiscoveryHandoff(['discovery']), true);
  assert.equal(isDiscoveryHandoff(undefined), false);
  assert.equal(isDiscoveryHandoff('elsewhere'), false);
});

/* ------------------------------ Step 1 essentials ------------------------------ */

test('essentials: the approved six fields, in order, each on its existing storage', () => {
  assert.deepEqual(ESSENTIAL_FIELDS.map((f) => f.label), [
    'Maximum budget', 'Minimum bedrooms', 'Minimum bathrooms', 'Minimum square footage', 'Minimum lot size', 'Minimum garage capacity',
  ]);
  for (const f of ESSENTIAL_FIELDS) assert.ok(SEARCH_ESSENTIALS[f.field], f.field);
  assert.equal(ESSENTIAL_FIELDS.find((f) => f.field === 'lotSizeTarget').unit, 'sq ft', 'square feet is the approved lot-size default');
});

test('essentials: typed text is parsed strictly; blank clears; nothing is guessed', () => {
  assert.deepEqual(parseEssentialInput('budget', '$650,000'), { value: '650000' });
  assert.deepEqual(parseEssentialInput('budget', '  '), { value: '' });
  assert.ok(parseEssentialInput('budget', '650k').error);
  assert.ok(parseEssentialInput('budget', '0').error);
  assert.ok(parseEssentialInput('bedsMin', '2.5').error);
  assert.deepEqual(parseEssentialInput('bathsMin', '2.5'), { value: '2.5' });
  assert.ok(parseEssentialInput('bathsMin', '2.3').error);
  assert.ok(parseEssentialInput('garageSpacesMin', '-1').error);
  assert.deepEqual(parseEssentialInput('garageSpacesMin', '2'), { value: '2' });
  assert.equal(formatEssentialValue('budget', '650000'), '650,000');
  assert.equal(formatEssentialValue('sqftTarget', '1500'), '1,500');
  assert.equal(formatEssentialValue('bedsMin', ''), '');
});

test('essentials: lot size is asked in square feet and stored in acres, the unit Match scores', () => {
  for (const sqft of [43560, 8000, 10000, 5227, 217800]) {
    const { value } = parseEssentialInput('lotSizeTarget', String(sqft));
    assert.ok(Math.abs(Number(value) * 43560 - sqft) < 0.5, `${sqft} sq ft round-trips`);
    assert.equal(formatEssentialValue('lotSizeTarget', value), sqft.toLocaleString('en-US'));
    // Draft validation accepts it as a decimal number of acres.
    const draft = setSearchEssential(createHomeDiscoveryDraft(null), 'lotSizeTarget', { value, firm: true });
    const { priorities } = planHomeDiscoveryConfirmation(draft, null);
    assert.ok(Math.abs(lotSizeAcres(`${priorities.lotSizeTarget.value} acres`) - sqft / 43560) < 1e-5);
  }
  assert.ok(parseEssentialInput('lotSizeTarget', '0.25').error, 'a fraction of a square foot is refused, not read as acres');
});

test('essentials: Firm / Flexible is never preselected for a new value', () => {
  const view = { value: '650000' };
  assert.equal(essentialFirmness(undefined, view, null), null);
  assert.equal(essentialFirmness({ value: '650000' }, view, { value: '', tier: 'important' }), null);
  assert.equal(essentialFirmness({ firm: true }, view, null), 'firm');
  assert.equal(essentialFirmness({ relaxed: true }, view, null), 'flexible');
  assert.equal(essentialFirmness(undefined, { value: '' }, null), null, 'no control without a valid value');
  // A returning buyer's confirmed values show as they are.
  assert.equal(essentialFirmness(undefined, view, { value: '600000', tier: 'must' }), 'firm');
  assert.equal(essentialFirmness(undefined, view, { value: '600000', tier: 'important' }), 'flexible');
});

test('essentials: blank creates nothing; Firm is a Must Have; Flexible keeps the existing level', () => {
  const blank = createHomeDiscoveryDraft(null);
  assert.deepEqual(planHomeDiscoveryConfirmation(blank, null).changes, [], 'a skipped Step 1 writes nothing');
  const draft = apply(blank,
    (d) => setSearchEssential(d, 'budget', { value: '650000' }), (d) => setSearchEssential(d, 'budget', { firm: true }),
    (d) => setSearchEssential(d, 'bedsMin', { value: '3' }), (d) => relaxFirmRequirement(d, 'bedsMin'),
    (d) => setSearchEssential(d, 'garageSpacesMin', { value: '2' }));
  const { priorities } = planHomeDiscoveryConfirmation(draft, null);
  assert.deepEqual(priorities.budget, { value: '650000', tier: 'must' });
  assert.deepEqual(priorities.bedsMin, { value: '3', tier: 'important' }, 'Flexible keeps the default level');
  assert.deepEqual(priorities.garageSpacesMin, { value: '2', tier: 'nice' }, 'garage capacity persists at its default level');
  assert.equal(priorities.bathsMin.value, '', 'an unanswered field stays open');
  // A returning buyer's confirmed Must Have becomes Important only by an explicit Flexible.
  const confirmed = normalizePriorities({ searchType: 'purchase', budget: { value: '600000', tier: 'must' } });
  const view = searchEssentialsView(createHomeDiscoveryDraft(confirmed), confirmed).find((e) => e.field === 'budget');
  assert.deepEqual(view, { field: 'budget', label: 'Budget', value: '600000', firm: true });
  assert.deepEqual(planHomeDiscoveryConfirmation(relaxFirmRequirement(createHomeDiscoveryDraft(confirmed), 'budget'), confirmed).priorities.budget, { value: '600000', tier: 'important' });
});

test('essentials: lot size — Firm is a Must Have, Flexible is Nice to Have for a new buyer, blank is nothing', () => {
  const sqft = (n) => parseEssentialInput('lotSizeTarget', String(n)).value;
  const lot = (draft, confirmed = null) => planHomeDiscoveryConfirmation(draft, confirmed).priorities.lotSizeTarget;
  const fresh = createHomeDiscoveryDraft(null);
  // Blank: no requirement, unscored.
  assert.deepEqual(lot(fresh), { value: '', tier: 'dontcare' });
  assert.deepEqual(lot(setSearchEssential(fresh, 'lotSizeTarget', { value: '' })), { value: '', tier: 'dontcare' });
  // Entered and left Flexible (unchosen or chosen): Nice to Have.
  const entered = setSearchEssential(fresh, 'lotSizeTarget', { value: sqft(8000) });
  assert.equal(lot(entered).tier, 'nice');
  assert.equal(lot(relaxFirmRequirement(entered, 'lotSizeTarget')).tier, 'nice');
  assert.equal(lot(setSearchEssential(entered, 'lotSizeTarget', { firm: false })).tier, 'nice');
  // Firm: Must Have.
  assert.equal(lot(setSearchEssential(entered, 'lotSizeTarget', { firm: true })).tier, 'must');
  // Step 1 shows it as not firm.
  assert.equal(searchEssentialsView(entered, null).find((e) => e.field === 'lotSizeTarget').firm, false);
  // Only lot size changes: other flexible numbers keep their default level.
  const beds = planHomeDiscoveryConfirmation(setSearchEssential(fresh, 'bedsMin', { value: '3' }), null).priorities.bedsMin;
  assert.deepEqual(beds, { value: '3', tier: normalizePriorities({ searchType: 'purchase' }).bedsMin.tier });

  // Returning buyers keep levels they set, including "not selected" on a lot size they entered.
  const base = normalizePriorities({ searchType: 'purchase', onboardingSearchType: 'home_buy' });
  for (const tier of ['important', 'nice', 'dontcare']) {
    const confirmed = { ...base, lotSizeTarget: { value: '0.25', tier } };
    const changed = lot(setSearchEssential(createHomeDiscoveryDraft(confirmed), 'lotSizeTarget', { value: sqft(9000) }), confirmed);
    assert.equal(changed.tier, tier, `existing ${tier} kept`);
  }
  // A level set without a value is kept too.
  const levelOnly = { ...base, lotSizeTarget: { value: '', tier: 'important' } };
  assert.equal(lot(setSearchEssential(createHomeDiscoveryDraft(levelOnly), 'lotSizeTarget', { value: sqft(9000) }), levelOnly).tier, 'important');
  // A confirmed Must Have is never silently demoted: a new number keeps it; only an explicit Flexible makes it Important.
  const must = { ...base, lotSizeTarget: { value: '0.25', tier: 'must' } };
  const mustDraft = setSearchEssential(createHomeDiscoveryDraft(must), 'lotSizeTarget', { value: sqft(9000) });
  assert.equal(lot(mustDraft, must).tier, 'must');
  assert.equal(lot(createHomeDiscoveryDraft(must), must).tier, 'must', 'untouched stays Must Have');
  assert.equal(lot(relaxFirmRequirement(mustDraft, 'lotSizeTarget'), must).tier, 'important');
});

test('navigation: a step change waits for a successful save, and stays put when it fails', () => {
  const source = read('src/components/discovery/HomeDiscovery.jsx');
  const goTo = source.slice(source.indexOf('const goTo = useCallback'), source.indexOf('}, [flush, router, hrefFor]);'));
  assert.match(goTo, /const saved = await flush\(\);\s*if \(!saved\) \{\s*setBlocked\(\{ target \}\);\s*return false;/, 'no navigation after a failed save');
  assert.ok(goTo.indexOf('if (!saved)') < goTo.indexOf('router.push'), 'the save result is checked before moving');
  // Back, Skip and Continue all go through goTo.
  assert.match(source, /onBack=\{\(\) => goTo\(previousDiscoveryStep\(step\)\)\}/);
  assert.match(source, /onSkip=\{next \? \(\) => goTo\(next\) : null\}/);
  assert.match(source, /onContinue=\{ready \? \(isReview \? reveal : next \? \(\) => goTo\(next\) : null\) : null\}/);
  assert.equal((source.match(/router\.push\(/g) || []).length, 6, 'only goTo, the Welcome choices (made before any draft change), leaving after confirmation and leaving a draft a newer version holds navigate');
  // Confirming saves first too, inside the shared confirmation flow, and the
  // confirmed screen opens only on a confirmed outcome.
  const flow = read('src/lib/homeDiscoveryConfirmation.js');
  assert.ok(flow.indexOf('await flush()') < flow.indexOf('services.review()'), 'saved before reviewing');
  assert.ok(flow.indexOf('services.review()') < flow.indexOf('services.confirm('), 'reviewed before confirming');
  assert.match(source, /case CONFIRMATION_OUTCOMES\.CONFIRMED:\s*setBlocked\(null\);\s*router\.replace\(hrefFor\(DISCOVERY_CONFIRMED_PARAM\)\);/);
  assert.match(source, /case CONFIRMATION_OUTCOMES\.BLOCKED:\s*setBlocked\(\{ target: REVEAL \}\);/);
  // The hook reports failure rather than claiming success.
  const hook = read('src/components/discovery/useDiscoveryDraft.js');
  assert.match(hook, /catch \(error\) \{\s*pending\.current = \[\.\.\.operations, \.\.\.pending\.current\];\s*setSaveState\('error'\);[\s\S]*?return false;/);
  assert.ok(hook.indexOf("setSaveState(pending.current.length ? 'pending' : 'saved')") > hook.indexOf('await services.update('), '"Saved" only after the save resolves');
});

test('essentials: the Firm / Flexible helper explains both in plain words', () => {
  const screen = read('src/components/discovery/SearchEssentialsScreen.jsx');
  assert.match(screen, /Firm means a home needs to meet it, so it becomes a Must Have\. Flexible means you’d still consider a home that falls a little short\./);
});

test('participation answers are presentation only: never written to preferences, never an invitation', () => {
  const draft = setDiscoveryAnswers(createHomeDiscoveryDraft(null), { participation: 'with_co_buyer', realtorInvolvement: 'working_with_one' });
  const { priorities, changes } = planHomeDiscoveryConfirmation(draft, null);
  assert.deepEqual(changes, []);
  assert.ok(!JSON.stringify(priorities).includes('with_co_buyer'));
  assert.ok(!JSON.stringify(priorities).includes('working_with_one'));
});

test('collection summary: empty state and running counts', () => {
  assert.equal(collectionSummary(homeCollectionView(createHomeDiscoveryDraft(null))).text, '0 features · Your picks will appear here');
  const draft = apply(createHomeDiscoveryDraft(null), (d) => selectPreset(d, 'kitchen.walk-in-pantry'), (d) => selectPreset(d, 'additional.attached-garage'), (d) => selectPreset(d, 'additional.detached-garage'));
  assert.deepEqual(collectionSummary(homeCollectionView(draft)), { total: 2, fresh: 2, text: '2 features · 2 Fresh Picks' }, 'Garage counts once');
});

/* --------------------------- release flag and isolation -------------------------- */

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : /\.(?:m?js|jsx|css)$/.test(name) ? [path] : [];
  });
}

test('flag: /discovery is a 404 before anything runs while both Home Discovery flags are off', () => {
  assert.equal(homeDiscoveryEnabled({}), false);
  const page = read('src/app/discovery/page.js');
  const body = page.slice(page.indexOf('export default async function DiscoveryPage'));
  assert.match(body, /^export default async function DiscoveryPage\(\) \{\n {2}if \(!homeDiscoveryEnabled\(\)\) notFound\(\);/);
  // V9's own screens still need V9's own flag; without either set of screens the setup goes on without Discovery.
  assert.match(body, /if \(!homeDiscoveryV9Enabled\(\)\) redirect\(DISCOVERY_HANDOFF_PATH\);\s+return \(\s+<Suspense>\s+<DiscoveryApp/);
  assert.ok(!/process\.env/.test(page), 'the page reads no other environment');
  // The preview is development-only.
  assert.match(read('src/app/dev/discovery/page.js'), /if \(process\.env\.NODE_ENV === 'production'\) notFound\(\);/);
});

test('flag: /onboarding sends Home to Buy to Discovery only when the flag is on', () => {
  const page = read('src/app/onboarding/page.js');
  assert.match(page, /if \(homeDiscoveryEnabled\(\) && !isDiscoveryHandoff\(\(await searchParams\)\?\.from\)\) \{\n {4}if \(!sharedSetup\) \{/);
  assert.match(page, /if \(!intent \|\| intent === 'purchase'\) redirect\('\/discovery'\);/);
  // An already-onboarded co-buyer on a shared Home to Buy search (the owner's intent) too; renting keeps the setup.
  assert.match(page, /\} else if \(role !== 'owner'\) \{[\s\S]*?const ownerIntent = normalizeSearchIntent\(collaborator\?\.priorities\?\.searchType\);\s*if \(!ownerIntent \|\| ownerIntent === 'purchase'\) redirect\('\/discovery'\);/);
  // Everything else in the live onboarding is as before.
  assert.match(page, /const targetVersion = onboardingV3Enabled\(\) \? 4 : CURRENT_ONBOARDING_VERSION;/);
  assert.equal((page.match(/redirect\('\/discovery'\)/g) || []).length, 2);
});

test('isolation: only the flag-gated route and the dev preview reach the Discovery screens', () => {
  const src = new URL('src/', ROOT).pathname;
  const own = (path) => /src\/components\/(discovery|neighborhood-desk)\//.test(path) || /src\/lib\/homeDiscovery(Flow|Draft|Catalog|Confirmation)\.js$/.test(path)
    || /src\/lib\/(featureFlags|supabase\/homeDiscoveryDrafts)\.js$/.test(path);
  const readers = sourceFiles(src).filter((path) => !own(path))
    .filter((path) => !/\/(?:components|app\/dev)\/discovery-vnext\//.test(path)) // its own flag: home-discovery-vnext-screens.test.js
    .filter((path) => /components\/discovery\/|neighborhood-desk|homeDiscoveryFlow|homeDiscoveryDraft|homeDiscoveryCatalog|homeDiscovery(?:V9)?Enabled/.test(readFileSync(path, 'utf8')))
    .map((path) => path.slice(src.length));
  // Work package C adds the flag-gated Home Profile, which reuses the
  // Discovery screens and the Neighborhood Desk (/profile, a 404 while the
  // flag is off; /dev/profile, development only), and the two server
  // components that read the flag only to show its entry point.
  assert.deepEqual(readers.sort(), [
    'app/(app)/layout.js', 'app/(app)/search/page.js', 'app/dev/discovery/page.js', 'app/discovery/page.js', 'app/onboarding/page.js', 'app/profile/page.js',
    'components/profile/HomeProfile.jsx', 'components/profile/ProfilePreview.jsx', 'components/profile/profileServices.js',
    'lib/homeProfile.js', 'lib/supabase/homeProfile.js',
    // Package 6: the commute route and the own-places loader read the flag
    // only to decide whether confirmed destinations are used at all.
    'app/api/commute/route.js', 'lib/supabase/personalDestinations.js',
    // The VNext engine reuses these (home-discovery-vnext-screens.test.js).
    'lib/homeDiscoveryVNextDraft.js', 'lib/supabase/homeDiscoveryVNext.js',
  ].sort());
});

// Splits a selector list on commas outside parentheses (:where(a, b)).
function splitTopLevel(text) {
  const parts = [];
  let depth = 0; let current = '';
  for (const char of text) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === ',' && depth === 0) { parts.push(current); current = ''; } else current += char;
  }
  return [...parts, current];
}

test('design system: every Neighborhood Desk rule is scoped; nothing global changes', () => {
  const css = read('src/components/neighborhood-desk/neighborhood-desk.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors = [];
  // Selectors outside @keyframes bodies.
  const flat = css.replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  for (const match of flat.matchAll(/([^{}]+)\{/g)) {
    const text = match[1].trim();
    if (text.startsWith('@media')) continue;
    selectors.push(...splitTopLevel(text).map((s) => s.trim()).filter(Boolean));
  }
  assert.ok(selectors.length > 50);
  for (const selector of selectors) assert.match(selector, /^\.nd(?:-[a-z-]+|\b)/, `unscoped selector: ${selector}`);
  // Tokens are custom properties on .nd. Since the Design Foundation they are
  // aliases of the shared --flh-* tokens, which hold the approved palette.
  const foundation = read('src/styles/foundation.css');
  for (const color of ['#FAF5EA', '#183F33', '#D7E7F3', '#F0C681', '#AD392C']) assert.ok(foundation.includes(color), color);
  for (const name of ['cream', 'forest', 'powder', 'honey', 'tomato']) assert.ok(css.includes(`--nd-${name}: var(--flh-color-${name})`), name);
  assert.match(css, /--nd-font-display: var\(--flh-font-display\)/);
  assert.match(foundation, /'Bricolage Grotesque'/);
  assert.match(foundation, /'Figtree'/);
  // globals.css takes its fonts from the same tokens; it never names the faces in a rule.
  assert.doesNotMatch(read('src/app/globals.css'), /font[^;{}]*'(Bricolage Grotesque|Figtree)'/);
});

test('photography: the Welcome photo is the existing FLH cottage image, approved as temporary', () => {
  const welcome = read('src/components/discovery/WelcomeScreen.jsx');
  assert.match(welcome, /src: '\/images\/Warm Cottage\.png'/);
  assert.match(read('docs/home-discovery-v9/design-system.md'), /Warm Cottage\.png/);
  assert.match(read('docs/home-discovery-v9/design-system.md'), /approved by the founder as the temporary Welcome image/);
});
