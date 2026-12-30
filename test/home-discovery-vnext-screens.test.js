// Home Discovery VNext screens. What a buyer does with them is checked in a real
// browser by scripts/visual/vnext-e2e.mjs (in memory) and vnext-live-e2e.mjs
// (signed in); this file checks what must hold in every build.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { CARD_WIDTHS } from '../src/lib/onboardingImages.js';
import { homeDiscoveryEnabled, homeDiscoveryVNextEnabled } from '../src/lib/featureFlags.js';
import { PAID_KEYS, assertPreviewEnvironment, isProductionDatabase, previewProblems } from '../src/lib/previewEnvironment.mjs';
import { VNEXT_FEATURE_PHOTOS, VNEXT_LIFESTYLE_PHOTOS, vnextCardImage } from '../src/lib/homeDiscoveryVNextImages.js';

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const source = readdirSync(new URL('src/', ROOT), { recursive: true }).filter((file) => /\.(?:jsx?|css)$/.test(file)).map((file) => `src/${file}`);
const SCREENS = 'src/components/discovery-vnext/';
const PREVIEW = 'src/app/dev/discovery-vnext/page.js';
const PAGES = ['src/app/discovery/page.js', 'src/app/profile/page.js'];

test('only two signed-in pages and the development preview show the screens, and VNext is off unless its flag is on', () => {
  assert.deepEqual(source.filter((file) => !file.startsWith(SCREENS) && /^import .*components\/discovery-vnext\//m.test(read(file))).sort(), [PREVIEW, ...PAGES].sort());
  assert.match(read(PREVIEW), /export default async function \w+\(\{ searchParams \}\) \{\n\s+if \(process\.env\.NODE_ENV === 'production'\) notFound\(\);/);
  for (const page of [PREVIEW, ...PAGES]) assert.match(read(page), /robots: \{ index: false, follow: false \}/);
  for (const page of PAGES) {
    const code = read(page);
    assert.match(code, /\{\n {2}if \(!homeDiscoveryEnabled\(\)\) notFound\(\);/);
    assert.match(code, /if \(homeDiscoveryVNextEnabled\(\) && \(await loadHomeVision\(supabase, search\.id, user\.id\)\)\.available\)/);
    assert.ok(code.indexOf('homeDiscoveryVNextEnabled() &&') > code.indexOf('requireUser(supabase)'), 'signed in first');
  }
  for (const off of [{}, { FLH_HOME_DISCOVERY_VNEXT: '' }, { FLH_HOME_DISCOVERY_VNEXT: 'off' }]) assert.equal(homeDiscoveryEnabled(off), false);
  assert.equal(homeDiscoveryVNextEnabled({ FLH_HOME_DISCOVERY_V9: 'on' }), false, 'V9 does not turn VNext on');
});

test('screens reach storage only through VNextApp’s services; nothing is logged or kept in the browser', () => {
  for (const file of source.filter((path) => path.startsWith(SCREENS))) {
    const code = read(file).replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(code, /console\.|localStorage|sessionStorage|fetch\(/, file);
    if (file !== `${SCREENS}VNextApp.jsx`) assert.doesNotMatch(code, /createClient|supabase\/(?:client|homeDiscoveryVNext')/, file);
  }
});

test('a Preview build stops unless it uses the Preview database and no paid key; other builds are not checked', () => {
  const [preview, other] = ['abcdefghijklmnopqrst', 'tsrqponmlkjihgfedcba'];
  const good = { VERCEL_ENV: 'preview', FLH_PREVIEW_DATABASE: preview, NEXT_PUBLIC_SUPABASE_URL: `https://${preview}.supabase.co`, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x' };
  assert.deepEqual(previewProblems(good), []);
  for (const bad of [{ NEXT_PUBLIC_SUPABASE_URL: `https://${other}.supabase.co` }, { NEXT_PUBLIC_SUPABASE_URL: '' }, { FLH_PREVIEW_DATABASE: '' }, { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_other_x' }, ...PAID_KEYS.map((name) => ({ [name]: 'private-value' }))]) {
    const problems = previewProblems({ ...good, ...bad });
    assert.ok(problems.length > 0, JSON.stringify(bad));
    assert.doesNotMatch(problems[0], new RegExp(`private-value|sb_other_x|${other}`), 'names what is wrong, never a value');
    assert.throws(() => assertPreviewEnvironment({ ...good, ...bad }), /was not built/);
  }
  // The wrong project copied into both places still stops it.
  assert.deepEqual(previewProblems(good, (project) => project === preview), ['This is the Production database. Copy the address and the key from the Preview project.']);
  assert.equal(isProductionDatabase('abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'), true);
  assert.equal(isProductionDatabase(preview), false);
  for (const env of ['production', 'development', undefined]) assert.deepEqual(previewProblems({ VERCEL_ENV: env, RENTCAST_API_KEY: 'x' }), []);
  assert.match(read('next.config.mjs'), /^assertPreviewEnvironment\(\);$/m);
});

test('photos: every card has its two copies within budget', () => {
  for (const id of Object.keys({ ...VNEXT_FEATURE_PHOTOS, ...VNEXT_LIFESTYLE_PHOTOS })) {
    const image = vnextCardImage(id);
    for (const width of CARD_WIDTHS) {
      const path = `public${image.src.replace('-400.webp', `-${width}.webp`)}`;
      assert.ok(existsSync(new URL(path, ROOT)), path);
      assert.ok(statSync(new URL(path, ROOT)).size <= (width === 400 ? 60 : 120) * 1024, path);
    }
    assert.ok(image.alt, id);
  }
});

test('styles: every rule is scoped to VNext', () => {
  const css = read(`${SCREENS}vnext.css`).replace(/\/\*[\s\S]*?\*\//g, '').replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '');
  for (const [, selector] of css.matchAll(/([^{}]+)\{/g)) if (!selector.trim().startsWith('@')) assert.match(selector, /\.vn/, selector.trim());
});
