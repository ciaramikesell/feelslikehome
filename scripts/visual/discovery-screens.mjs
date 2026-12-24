// Home Discovery V9 screenshots from the development preview (/dev/discovery).
// Usage: start `next dev` (default http://localhost:3000), then
//   node scripts/visual/discovery-screens.mjs [baseUrl] [outDir]
// Captures every screen and state of the three steps at phone and desktop
// widths, and fails on any horizontal overflow or touch target under 44px.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:3000';
const out = process.argv[3] || 'docs/home-discovery-v9/screenshots/refinement/states';
mkdirSync(out, { recursive: true });

const only = process.argv[4]; // optional: a single width
const WIDTHS = [['320', 320, 720], ['390', 390, 844], ['1440', 1440, 900]].filter(([label]) => !only || label === only);
// [name, query, action?]: every screen and state of the three steps.
const review = 'step=3&part=review';
const reveal = (page) => page.getByRole('button', { name: /Reveal my Home Profile/ }).click();
const SHOTS = [
  ['1-introduction', 'state=new'],
  ['1-basics-new', 'state=new&step=1'],
  ['1-basics-place', 'state=returning&step=1', async (page) => {
    for (const toggle of await page.locator('.nd-disclosure-toggle').all()) await toggle.click();
    await page.getByRole('button', { name: /Work/ }).click();
    await page.getByLabel('Address').fill('100 Main Street, Springfield');
    await page.getByLabel('Maximum drive').selectOption('30');
    await page.getByRole('button', { name: 'Add place' }).click();
    await page.getByRole('button', { name: /Family/ }).click();
  }],
  ['2-features-new', 'state=new&step=2'],
  ['2-features-returning', 'state=returning&step=2'],
  ['3-dealbreakers', 'state=returning&step=3'],
  ['3-bonuses', 'state=returning&step=3&part=bonuses'],
  ['3-review', `state=returning&${review}`],
  ['3-review-move', `state=returning&${review}`, async (page) => {
    await page.getByRole('button', { name: /^Swimming pool, in Important/ }).click();
    await page.locator('.nd-chip-menu').waitFor();
  }],
  ['3-review-conflict', `state=conflict&${review}`, async (page) => { await reveal(page); await page.locator('.nd-conflict').waitFor(); }],
  ['3-confirmed', `state=returning&${review}`, async (page) => { await reveal(page); await page.locator('.nd-confirmed').waitFor(); }],
  ['1-basics-cobuyer', 'state=cobuyer&step=1'],
  ['1-basics-savefail', 'state=savefail&step=1', async (page) => {
    // A change that cannot be saved, then Continue: the buyer stays, with a retry.
    await page.fill('#essential-budget', '650000');
    await page.waitForSelector('.nd-save-status[data-state=error]');
    await page.getByRole('button', { name: /^Continue/ }).click();
    await page.waitForSelector('.nd-save-blocked');
  }],
];

// PLAYWRIGHT_CHROMIUM: a local Chromium when the pinned Playwright's own build is not installed.
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const problems = [];
await Promise.all(WIDTHS.map(async ([label, width, height]) => {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  for (const [name, query, action] of SHOTS) {
    await page.goto(`${base}/dev/discovery?${query}`, { waitUntil: 'load' });
    await page.waitForSelector('.nd h1');
    await page.waitForFunction(() => !document.querySelector('.nd-skeleton'));
    await page.evaluate(() => document.fonts.ready);
    // Hide the Next.js development indicator.
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
    if (action) await action(page);
    await page.waitForTimeout(150);
    const audit = await page.evaluate(() => {
      const overflow = document.documentElement.scrollWidth > window.innerWidth;
      const small = [...document.querySelectorAll('.nd button, .nd input, .nd a')]
        .filter((el) => el.offsetParent !== null)
        .map((el) => {
          const box = el.getBoundingClientRect();
          // A positioned ::after hit area (visible pill 32px, target 44px) counts.
          const after = getComputedStyle(el, '::after');
          const extra = after.content !== 'none' && after.position === 'absolute'
            ? Math.max(0, -parseFloat(after.top) || 0) + Math.max(0, -parseFloat(after.bottom) || 0) : 0;
          return { text: (el.textContent || el.getAttribute('aria-label') || el.name || el.id || '').trim().slice(0, 30), h: Math.round(box.height + extra), w: Math.round(box.width) };
        })
        .filter((box) => box.h < 44 || box.w < 24);
      return { overflow, small };
    });
    if (audit.overflow) problems.push(`${label} ${name}: horizontal overflow`);
    for (const target of audit.small) problems.push(`${label} ${name}: small target ${JSON.stringify(target)}`);
    // Load the pictures further down before the full-page capture.
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 50)); }
      window.scrollTo(0, 0);
      await Promise.all([...document.images].filter((img) => img.offsetParent).map((img) => (img.complete ? null : new Promise((r) => { img.onload = r; img.onerror = r; }))));
    });
    await page.screenshot({ path: `${out}/${name}-${label}.jpg`, type: 'jpeg', quality: 78, fullPage: true });
  }
  await page.close();
}));
await browser.close();
if (problems.length) {
  console.log(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`ok: ${WIDTHS.length * SHOTS.length} screenshots in ${out}`);
}
