// Home Discovery VNext beyond its own screens: one look, Home Profile in place of
// My Search, and what an invitation says is shared. The signed-in journeys are in
// scripts/visual/vnext-live-e2e.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { withoutLook } from './withoutLook.js';
import { searchHub } from '../src/lib/searchHub.js';
import { SHARED_ACTIVITY, privateToEach } from '../src/lib/collaborationPrivacy.js';
import { vnextLook } from '../src/lib/vnextExperience.js';
import { homeProfileIsHub } from '../src/lib/supabase/vnextBuyer.js';
import { matchColor, matchTint } from '../src/lib/matching.js';
import { basicsView, createVNextDraft, normalizeVNextDraft, setSearchTeam } from '../src/lib/homeDiscoveryVNextDraft.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const files = readdirSync(new URL('../src/', import.meta.url), { recursive: true }).filter((file) => /\.(?:jsx?|css)$/.test(file)).map((file) => `src/${file}`);
const LOOK_FILE = 'src/styles/vnext-look.css';
const withFlag = async (value, run) => {
  const before = process.env.FLH_HOME_DISCOVERY_VNEXT;
  process.env.FLH_HOME_DISCOVERY_VNEXT = value;
  try { return await run(); } finally { if (before === undefined) delete process.env.FLH_HOME_DISCOVERY_VNEXT; else process.env.FLH_HOME_DISCOVERY_VNEXT = before; }
};

test('the look only gives values to names, on marked pages; elsewhere every use falls back to the old value', () => {
  const look = read(LOOK_FILE).replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, selector] of look.matchAll(/([^{}]+)\{/g)) assert.ok(/^@media \([^)]*\)$/.test(selector.trim()) || selector.trim().startsWith(":root:has([data-flh-look='vnext'])"), selector.trim());
  const defined = new Set([...look.matchAll(/(--look-[a-z-]+):/g)].map((m) => m[1]));
  for (const file of files.filter((path) => path !== LOOK_FILE)) {
    const code = read(file);
    assert.doesNotMatch(code, /--look-[a-z-]+\s*:/, `${file} sets a look value`);
    assert.doesNotMatch(code, /var\(--look-[a-z-]+\)/, `${file} has no fallback`);
    for (const [, name] of code.matchAll(/var\((--look-[a-z-]+)/g)) assert.ok(defined.has(name), `${file}: ${name}`);
  }
  assert.doesNotMatch(withoutLook(read('src/app/globals.css')), /--look-/);
  assert.equal(withoutLook('a { color: var(--look-x, var(--y, rgba(1,2,3,.4))); }'), 'a { color: var(--y, rgba(1,2,3,.4)); }');
});

test('the look is only for VNext pages, and the logo and Match keep their colours in it', async () => {
  assert.equal(vnextLook(true), null, 'off with the flag off');
  await withFlag('on', () => { assert.equal(vnextLook(true), 'vnext'); assert.equal(vnextLook(false), null, 'rentals and investment keep theirs'); });
  const look = read(LOOK_FILE);
  for (const line of ['--look-logo-red: #B95332', '--look-logo-check: #68795F', '--look-match-high: #68795F', '--look-match-low: #B95332']) assert.ok(look.includes(line), line);
  assert.doesNotMatch(look, /--gold:/);
  assert.deepEqual([95, 70, 20].map((pct) => withoutLook(matchColor(pct))), ['var(--moss)', 'var(--gold)', 'var(--brick)']);
  assert.match(matchTint(95), /116,128,79/);
});

test('My Search is Home Profile only for a VNext Home to Buy buyer', async () => {
  assert.deepEqual(searchHub(false), { isHomeProfile: false, name: 'My Search', href: '/search', placesHref: '/search/places', peopleHref: '/search', driveTimes: 'Commute' });
  assert.equal(searchHub(true).driveTimes, 'Drive Times');
  const client = (error) => ({ from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error }) }) }) }) }) });
  const ask = (options, error = null) => homeProfileIsHub(client(error), { searchId: 's', userId: 'u', ...options });
  assert.equal(await ask({ searchType: 'purchase' }), false, 'flag off');
  assert.equal(await ask({ setup: 'exploring' }), false, 'flag off');
  await withFlag('on', async () => {
    assert.equal(await ask({ searchType: 'purchase' }), true);
    assert.equal(await ask({ setup: 'exploring' }), true);
    for (const searchType of ['rental', 'investment', undefined]) assert.equal(await ask({ searchType }), false, String(searchType));
    assert.equal(await ask({ searchType: 'purchase' }, { code: '42703' }), false, 'the page would send them back to My Search');
  });
});

test('no screen says personal places are shared; every invitation says what stays private', () => {
  for (const file of files) assert.doesNotMatch(read(file), /commute destinations, /i, file);
  assert.doesNotMatch(SHARED_ACTIVITY, /commute|drive|place|lifestyle|personality/i);
  assert.equal(privateToEach(false), 'personal places and drive times');
  assert.equal(privateToEach(true), 'personal places and drive times, lifestyle answers, and Home Personality');
  assert.match(read('src/components/InviteCoBuyer.jsx'), /<CollaborationPrivacy /);
  assert.match(read('src/app/invite/[token]/AcceptInvitationClient.jsx'), /Stays private:/);
});

test('Search Team no longer offers With family, and an older answer survives editing', () => {
  assert.doesNotMatch(read('src/components/discovery-vnext/BasicsScreen.jsx').match(/^const TEAM = .*$/m)[0], /family/);
  const draft = normalizeVNextDraft(setSearchTeam(createVNextDraft(null), ['with_family', 'with_co_buyer', 'with_realtor']));
  assert.deepEqual([...basicsView(draft).team].sort(), ['with_co_buyer', 'with_family', 'with_realtor']);
});

test('one set of priority colours: Rank Priorities, Home Profile and the Realtor’s summary', () => {
  const [board, realtor] = [read('src/components/discovery-vnext/vnext.css'), read('src/styles/shared-search.css')];
  for (const level of ['must', 'important', 'nice']) {
    assert.deepEqual([...board.matchAll(new RegExp(`data-level='${level}'\\]\\)? \\{ background: ([^;]+);`, 'g'))].map((m) => m[1]), [`var(--flh-color-level-${level})`]);
    assert.match(realtor, new RegExp(`\\.hh-realtor-tier\\.is-${level} \\{ background: var\\(--flh-color-level-${level}\\);`));
  }
});
