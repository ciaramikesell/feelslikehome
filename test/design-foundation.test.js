// Design Foundation (delivery package 2): self-hosted fonts, one token source,
// V9 / Touring aliases with unchanged values, contrast, components that never
// preselect an answer, and nothing global changing for older screens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function tokens(css, selectorPattern) {
  const out = {};
  for (const block of strip(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (selectorPattern && !selectorPattern.test(block[1].trim())) continue;
    for (const decl of block[2].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) out[decl[1]] = decl[2].trim();
  }
  return out;
}

const foundationCss = read('src/styles/foundation.css');
const FLH = tokens(foundationCss, /^:root$/);
const resolve = (value, seen = 0) => {
  const m = /^var\((--flh-[a-z0-9-]+)\)$/.exec(value);
  if (!m || seen > 5) return value;
  return resolve(FLH[m[1]] ?? value, seen + 1);
};

function srcFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) srcFiles(full, out);
    else if (/\.(css|jsx?|mjs)$/.test(name)) out.push(full);
  }
  return out;
}

/* ------------------------------- Tokens (F2, F4) ------------------------------- */

test('foundation tokens live in their own --flh- namespaces, unused anywhere else', () => {
  const names = Object.keys(FLH);
  assert.ok(names.length > 60, 'token set present');
  for (const name of names) assert.match(name, /^--flh-(?:color|font|text|leading|space|radius-(?:sm|md)$|border|shadow-raised$|target-min$|motion)/, name);
  const srcDir = new URL('src/', root).pathname;
  for (const file of srcFiles(srcDir)) {
    if (file.endsWith(path.join('styles', 'foundation.css'))) continue;
    const defined = [...strip(readFileSync(file, 'utf8')).matchAll(/(--flh-[a-z0-9-]+)\s*:/g)].map((m) => m[1]);
    for (const name of defined) assert.ok(!FLH[name], `${name} is also defined in ${path.relative(srcDir, file)}`);
  }
});

test('foundation styles only :root tokens and the opt-in .flh-foundation root', () => {
  const selectors = [...strip(foundationCss).replace(/@media[^{]+\{/g, '').matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim()).filter(Boolean);
  for (const selector of selectors) {
    for (const part of selector.split(/,(?![^(]*\))/).map((s) => s.trim())) assert.match(part, /^(?::root|\.flh-foundation\b)/, part);
  }
  const components = strip(read('src/components/foundation/foundation-components.css')).replace(/@(?:media|keyframes)[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  for (const m of components.matchAll(/([^{}]+)\{/g)) {
    for (const part of m[1].split(/,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean)) assert.match(part, /^\.fdn-/, part);
  }
});

test('the root layout loads foundation.css after globals.css and sets only the font variables on <html>', () => {
  const layout = read('src/app/layout.js');
  assert.ok(layout.indexOf("import './globals.css'") < layout.indexOf("import '@/styles/foundation.css'"));
  assert.match(layout, /className=\{`\$\{foundationDisplayFace\.variable\} \$\{foundationBodyFace\.variable\}`\}/);
  // globals.css and the legacy tokens are untouched by this package.
  assert.ok(!read('src/app/globals.css').includes('--flh-color-'));
});

/* ---------------------------- Aliases keep values (DF-2) ---------------------------- */

// The values V9 and Touring shipped with before the foundation (main @ 09d2e77).
const V9_BEFORE = {
  '--nd-cream': '#FAF5EA', '--nd-forest': '#183F33', '--nd-powder': '#D7E7F3', '--nd-honey': '#F0C681', '--nd-tomato': '#AD392C',
  '--nd-ink': '#183F33', '--nd-ink-soft': '#4F5E56', '--nd-ink-muted': '#5C6861', '--nd-paper': '#FFFDF8', '--nd-surface': '#F1ECE0',
  '--nd-surface-strong': '#E8E2D3', '--nd-line': '#DDD6C6', '--nd-line-strong': '#B9B2A2', '--nd-forest-hover': '#0F2E25',
  '--nd-forest-soft': '#7E978C', '--nd-powder-line': '#A9C6DC', '--nd-sage': '#DEE7DE', '--nd-oat': '#ECE8DE',
  '--nd-honey-soft': '#F7E7C8', '--nd-error': '#A3352A', '--nd-error-soft': '#F6E1DC', '--nd-focus': '#183F33',
  '--nd-radius': '4px', '--nd-radius-lg': '6px', '--nd-target': '44px',
};
const TX_BEFORE = {
  '--tx-cream': '#FAF5EA', '--tx-forest': '#183F33', '--tx-forest-hover': '#0F2E25', '--tx-powder': '#D7E7F3', '--tx-honey': '#F0C681',
  '--tx-honey-soft': '#F7E7C8', '--tx-tomato': '#AD392C', '--tx-ink': '#26352E', '--tx-muted': '#516057', '--tx-border': '#758276',
  '--tx-line': 'rgba(117, 130, 118, .32)', '--tx-paper': '#FFFDF8', '--tx-error-soft': '#F6E1DC',
};

test('every V9 --nd-* token resolves to the value it had before (DF-2)', () => {
  const nd = tokens(read('src/components/neighborhood-desk/neighborhood-desk.css'), /^\.nd$/);
  for (const [name, before] of Object.entries(V9_BEFORE)) {
    assert.equal(resolve(nd[name]).toLowerCase(), before.toLowerCase(), name);
    assert.match(nd[name], /^var\(--flh-/, `${name} is an alias`);
  }
});

test('every Touring --tx-* token resolves to the value it had before; the four D1a differences stay local (DF-2)', () => {
  const tx = tokens(read('src/components/touring/touring.css'), /^\.tx, \.tx-filters/);
  for (const [name, before] of Object.entries(TX_BEFORE)) assert.equal(resolve(tx[name]).toLowerCase(), before.toLowerCase(), name);
  for (const local of ['--tx-ink', '--tx-muted', '--tx-border', '--tx-line']) assert.doesNotMatch(tx[local], /var\(/, local);
  // Board strips outside a Touring or V9 page keep the names they never loaded.
  assert.match(tx['--tx-font-body'], /^'Figtree'/);
  assert.match(read('src/components/touring/touring.css'), /\.tx, :is\(\.tx, \.nd\) :is\(\.tx-filters, \.tx-strip, \.tx-profile-visit, \.tx-embedded\) \{\s*--tx-font-display: var\(--flh-font-display\);/);
});

/* -------------------------------- Contrast (DF-3) -------------------------------- */

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const color = (token) => { const v = resolve(FLH[token]); assert.match(v, /^#[0-9a-f]{6}$/i, token); return v; };

const TEXT_PAIRS = [
  ['ink', 'cream'], ['ink', 'paper'], ['ink', 'surface'], ['ink', 'tier-must'], ['ink', 'tier-important'], ['ink', 'tier-nice'], ['ink', 'info-soft'],
  ['forest', 'cream'], ['forest', 'paper'], ['ink-soft', 'cream'], ['ink-soft', 'paper'], ['ink-soft', 'surface'],
  ['ink-muted', 'cream'], ['ink-muted', 'paper'], ['on-forest', 'forest'], ['on-forest', 'forest-hover'],
  ['negative', 'negative-soft'], ['negative', 'paper'], ['positive', 'positive-soft'], ['warning', 'warning-soft'],
  ['unknown', 'unknown-soft'], ['tomato', 'cream'],
];
const UI_PAIRS = [['control-border', 'paper'], ['control-border', 'cream'], ['focus', 'cream'], ['focus', 'paper'], ['forest', 'cream'], ['forest-soft', 'paper']];

test('every documented text pair is at least 4.5:1 and every UI boundary 3:1 (DF-3)', () => {
  for (const [fg, bg] of TEXT_PAIRS) {
    const ratio = contrast(color(`--flh-color-${fg}`), color(`--flh-color-${bg}`));
    assert.ok(ratio >= 4.5, `${fg} on ${bg}: ${ratio.toFixed(2)}`);
  }
  for (const [fg, bg] of UI_PAIRS) {
    const ratio = contrast(color(`--flh-color-${fg}`), color(`--flh-color-${bg}`));
    assert.ok(ratio >= 3, `${fg} against ${bg}: ${ratio.toFixed(2)}`);
  }
});

/* ------------------------------ Fonts (F1, DF-1, DF-6) ------------------------------ */

test('fonts are self-hosted WOFF2 files with their OFL licences, loaded only through next/font', () => {
  const fonts = read('src/app/fonts.js');
  assert.match(fonts, /from 'next\/font\/local'/);
  for (const file of ['BricolageGrotesque-latin-opsz-wght.woff2', 'Figtree-latin-wght.woff2']) {
    const url = new URL(`src/fonts/${file}`, root);
    assert.ok(existsSync(url), file);
    const bytes = readFileSync(url);
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'wOF2', `${file} is WOFF2`);
    assert.ok(bytes.length < 100 * 1024, `${file} is ${bytes.length} bytes`);
    assert.ok(fonts.includes(`../fonts/${file}`));
  }
  for (const licence of ['BricolageGrotesque-OFL.txt', 'Figtree-OFL.txt']) assert.match(read(`src/fonts/${licence}`), /SIL Open Font License, Version 1\.1/);
  // Same weight ranges V9 and Touring requested from Google; no preload on legacy pages.
  assert.match(fonts, /weight: '500 700'/);
  assert.match(fonts, /weight: '400 700'/);
  assert.equal((fonts.match(/preload: false/g) || []).length, 2);
  // Family names come from the export names; they must never be a real family name.
  assert.doesNotMatch(fonts, /export const (?:figtree|bricolage|bricolageGrotesque)\b/i);
});

test('V9 and Touring no longer request Google Fonts', () => {
  for (const file of ['src/components/neighborhood-desk/NeighborhoodDesk.jsx', 'src/components/touring/BeforeYourVisit.jsx', 'src/components/foundation/Foundation.jsx', 'src/components/foundation/FoundationGallery.jsx']) {
    assert.doesNotMatch(read(file), /fonts\.(?:googleapis|gstatic)\.com/, file);
  }
});

/* ------------------------------ Components (F5, DF-4, DF-5) ------------------------------ */

const components = read('src/components/foundation/Foundation.jsx');

test('ConfirmCard and ConflictChoice never render a preselected answer (DF-5)', () => {
  const confirm = components.slice(components.indexOf('export function ConfirmCard'), components.indexOf('export function ConflictChoice'));
  const conflict = components.slice(components.indexOf('export function ConflictChoice'));
  assert.match(confirm, /useState\(null\)/);
  assert.match(conflict, /useState\(null\)/);
  assert.doesNotMatch(components, /defaultChecked|defaultValue=\{?['"](?:yes|no)/);
  // Keep stays disabled until the buyer chooses.
  assert.match(conflict, /disabled=\{!choice\}/);
  // "Not sure" is offered and keeps the answer Unknown (the caller receives 'unsure').
  assert.match(components, /\{ key: 'unsure', label: 'Not sure' \}/);
});

test('components are accessible by construction (DF-4)', () => {
  assert.match(components, /role="dialog" aria-modal="true" aria-labelledby=\{titleId\}/);
  assert.match(components, /event\.key === 'Escape'/);
  assert.match(components, /opener\.current\?\.focus\?\.\(\)/);
  assert.match(components, /aria-pressed=\{pressed\}/);
  assert.match(components, /aria-current=\{state === 'current' \? 'step' : undefined\}/);
  assert.match(components, /aria-invalid=\{error \? 'true' : undefined\}/);
  assert.match(components, /role=\{role\}/);
  assert.match(components, /type="radio"/);
  const css = read('src/components/foundation/foundation-components.css');
  assert.match(css, /min-height: var\(--flh-target-min\)/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /:focus-visible/);
  assert.equal(FLH['--flh-target-min'], '44px');
});

test('the gallery is development only (F6)', () => {
  const page = read('src/app/dev/foundation/page.js');
  assert.match(page, /if \(process\.env\.NODE_ENV === 'production'\) notFound\(\);/);
  assert.match(page, /robots: \{ index: false, follow: false \}/);
});

test('the logo and wordmark are unchanged by this package', () => {
  assert.match(read('src/components/neighborhood-desk/NeighborhoodDesk.jsx'), /<Tag className="nd-wordmark">Feels Like Home<span className="nd-wordmark-dot" aria-hidden="true">\.<\/span><\/Tag>/);
  assert.match(read('src/components/neighborhood-desk/neighborhood-desk.css'), /\.nd-wordmark \{ margin: 0; font-family: var\(--nd-font-display\); font-weight: 700; font-size: 19px;/);
});
