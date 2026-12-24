import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const css = read('src/app/globals.css');
const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
const foundation = read('src/styles/foundation.css');
const token = (name) => {
  const value = foundation.match(new RegExp(`${name}:\\s*([^;]+);`))[1].trim();
  const alias = value.match(/^var\((--[\w-]+)\)$/);
  return alias ? token(alias[1]) : value;
};
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('the five brand colours are exact and live in one place', () => {
  const brand = { cream: '#FAF5EA', forest: '#183F33', powder: '#D7E7F3', honey: '#F0C681', tomato: '#AD392C' };
  for (const [name, hex] of Object.entries(brand)) {
    assert.equal(token(`--flh-color-${name}`), hex);
    assert.ok(!rules.toUpperCase().includes(hex), `${hex} is repeated in globals.css`);
  }
});

test('app tokens are aliases of the foundation palette and the terracotta tokens are gone', () => {
  for (const [name, target] of Object.entries({ ink: 'ink', paper: 'cream', accent: 'forest', selected: 'powder', gold: 'honey', negative: 'negative', positive: 'positive' })) {
    assert.match(css, new RegExp(`--${name}: var\\(--flh-color-${target}\\);`));
  }
  const files = ['src/app/globals.css', 'src/components/ui.jsx', 'src/components/HomesBoard.jsx', 'src/components/HomeDetail.jsx', 'src/components/CompareBoard.jsx', 'src/lib/matching.js', 'src/lib/constants.js'];
  for (const file of files) assert.doesNotMatch(read(file), /var\(--(brick|brick-deep|peach|blue)\)/, file);
});

test('headings and interface use the brand fonts; only the wordmark and addresses keep older faces', () => {
  assert.match(css, /--font-serif: var\(--flh-font-display\); --font-sans: var\(--flh-font-body\);/);
  assert.doesNotMatch(rules, /Jakarta/);
  const outsideTokens = rules.replace(/@import[^\n]+/, '').replace(/:root \{[\s\S]*?\n\}/, '');
  assert.doesNotMatch(outsideTokens, /'(Fraunces|Source Serif 4|Cormorant Garamond|DM Sans)'/);
});

test('text and status pairs meet WCAG AA', () => {
  const pairs = [['ink', 'cream'], ['ink-soft', 'cream'], ['ink-muted', 'cream'], ['ink', 'powder'], ['ink-soft', 'powder'], ['cream', 'forest'], ['honey', 'forest'], ['tomato', 'cream'], ['negative', 'cream'], ['positive', 'sage'], ['warning', 'honey-soft']];
  for (const [text, ground] of pairs) {
    const ratio = contrast(token(`--flh-color-${text}`), token(`--flh-color-${ground}`));
    assert.ok(ratio >= 4.5, `${text} on ${ground} is ${ratio.toFixed(2)}`);
  }
});

test('every surface shows the official mark with the wordmark', () => {
  for (const file of ['src/components/AppShell.jsx', 'src/components/PublicLanding.jsx', 'src/components/RealtorLanding.jsx', 'src/components/auth/AuthShell.jsx']) {
    assert.match(read(file), /<(BrandMark|BrandLogo)\b/, file);
  }
  assert.match(read('src/components/neighborhood-desk/NeighborhoodDesk.jsx'), /<BrandLogo\b/);
});

test('the browser chrome and offline page use the brand colours', () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  assert.equal(manifest.theme_color, '#183F33');
  assert.equal(manifest.background_color, '#FAF5EA');
  assert.match(read('src/app/layout.js'), /themeColor: '#183F33'/);
  assert.match(read('public/offline.html'), /background: #FAF5EA; color: #183F33/);
});
