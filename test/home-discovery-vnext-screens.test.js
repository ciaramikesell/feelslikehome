// Home Discovery VNext screens. What a buyer does with them is checked in a real
// browser by scripts/visual/vnext-e2e.mjs; this file checks what must hold in
// every build: production cannot reach them, and the pictures they show exist.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { CARD_WIDTHS } from '../src/lib/onboardingImages.js';
import { VNEXT_FEATURE_PHOTOS, VNEXT_LIFESTYLE_PHOTOS, vnextCardImage } from '../src/lib/homeDiscoveryVNextImages.js';

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const source = readdirSync(new URL('src/', ROOT), { recursive: true }).filter((file) => /\.(?:jsx?|css)$/.test(file)).map((file) => `src/${file}`);
const SCREENS = 'src/components/discovery-vnext/';
const PREVIEW = 'src/app/dev/discovery-vnext/page.js';

test('unreachable in production: only the development preview imports the screens, and it answers 404 there', () => {
  assert.deepEqual(source.filter((file) => !file.startsWith(SCREENS) && /components\/discovery-vnext|\/discovery-vnext\//.test(read(file))), [PREVIEW]);
  assert.match(read(PREVIEW), /export default async function \w+\(\{ searchParams \}\) \{\n\s+if \(process\.env\.NODE_ENV === 'production'\) notFound\(\);/);
  assert.match(read(PREVIEW), /robots: \{ index: false, follow: false \}/);
});

test('the preview keeps everything in memory; no screen writes to Supabase, logs, or stores answers in the browser', () => {
  for (const file of source.filter((path) => path.startsWith(SCREENS))) {
    const code = read(file).replace(/^\s*\/\/.*$/gm, '');
    assert.doesNotMatch(code, /createClient|supabase\/client|console\.|localStorage|sessionStorage|fetch\(/, file);
  }
});

test('photos: every card has its two copies within budget, and the photo on hold is on no card', () => {
  for (const [id, photo] of Object.entries({ ...VNEXT_FEATURE_PHOTOS, ...VNEXT_LIFESTYLE_PHOTOS })) {
    const image = vnextCardImage(id);
    if (photo.hold) { assert.equal(image, null, id); continue; }
    for (const width of CARD_WIDTHS) {
      const path = `public${image.src.replace('-400.webp', `-${width}.webp`)}`;
      assert.ok(existsSync(new URL(path, ROOT)), path);
      assert.ok(statSync(new URL(path, ROOT)).size <= (width === 400 ? 60 : 120) * 1024, path);
    }
    assert.ok(image.alt, id);
  }
  assert.equal(vnextCardImage('quiet-secluded'), null);
  assert.ok(!readdirSync(new URL('public/images/onboarding/vnext-cards/', ROOT)).some((file) => file.startsWith('quiet-secluded')));
});

test('styles: every rule is scoped to VNext', () => {
  const css = read(`${SCREENS}vnext.css`).replace(/\/\*[\s\S]*?\*\//g, '').replace(/@keyframes[^{]+\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '');
  for (const [, selector] of css.matchAll(/([^{}]+)\{/g)) if (!selector.trim().startsWith('@')) assert.match(selector, /\.vn/, selector.trim());
});
