// Home Profile (work package C) screenshots from the development preview
// (/dev/profile). Usage: start `next dev` (default http://localhost:3000), then
//   node scripts/visual/profile-screens.mjs [baseUrl] [outDir]
// Captures the reveal, a returning buyer, the empty ("Save a home first") and
// few-feature states, an unfinished Discovery, a co-buyer, team states, 40
// features, and each editor (essentials, location, collection with the add
// panel, a move menu), a failed save, a conflict and the destinations block,
// at 320/375/390/430/768/1280, and fails on any horizontal overflow or touch
// target under 44px.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:3000';
const out = process.argv[3] || 'docs/home-discovery-v9/screenshots';
mkdirSync(out, { recursive: true });

const WIDTHS = [
  ['320', 320, 720], ['375', 375, 812], ['390', 390, 844], ['430', 430, 932], ['tablet-768', 768, 1024], ['desktop-1280', 1280, 900],
];
const flag = (page, name) => page.evaluate((n) => document.documentElement.setAttribute(n, ''), name);
const editEssentials = async (page) => {
  await page.getByRole('button', { name: 'Edit search essentials' }).click();
  await page.getByLabel('Maximum budget').fill('700000');
  await page.getByRole('group', { name: 'Maximum budget: firm or flexible' }).getByLabel('Flexible').check();
};
const SHOTS = [
  ['profile-reveal', 'state=revealed'],
  ['profile-returning', 'state=returning'],
  ['profile-empty', 'state=empty'],
  ['profile-few', 'state=few'],
  ['profile-unfinished-discovery', 'state=draft'],
  ['profile-cobuyer', 'state=cobuyer'],
  ['profile-team', 'state=team'],
  ['profile-large', 'state=large'],
  ['profile-edit-essentials', 'state=returning', editEssentials],
  ['profile-edit-location', 'state=returning', async (page) => {
    await page.getByRole('button', { name: 'Edit location preferences' }).click();
    await page.locator('.nd-cards[data-layout=settings]').getByRole('checkbox', { name: 'Suburban', exact: true }).check();
  }],
  ['profile-edit-collection', 'state=returning', async (page) => {
    await page.getByRole('button', { name: /Add feature/ }).click();
    await page.getByRole('checkbox', { name: 'Playroom', exact: true }).check();
  }],
  ['profile-collection-move', 'state=returning', async (page) => {
    const toggle = page.locator('.nd-bucket[aria-label^="Important,"] .nd-bucket-toggle');
    if (await toggle.count() && await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    await page.getByRole('button', { name: /^Walk-in pantry, in Important/ }).click();
    await page.getByRole('group', { name: 'Move or remove Walk-in pantry' }).waitFor();
  }],
  ['profile-save-failed', 'state=returning', async (page) => {
    await flag(page, 'data-nd-preview-save-fails');
    await editEssentials(page);
    await page.getByRole('button', { name: 'Save essentials' }).click();
    await page.waitForSelector('.nd-save-blocked');
  }],
  ['profile-conflict', 'state=returning', async (page) => {
    await flag(page, 'data-nd-preview-edit-elsewhere');
    await page.getByRole('button', { name: 'Edit search essentials' }).click();
    await page.getByLabel('Maximum budget').fill('720000');
    await page.getByRole('button', { name: 'Save essentials' }).click();
    await page.getByText('Choose which change to keep').waitFor();
  }],
  ['profile-destinations-blocked', 'state=draft', async (page) => {
    await page.getByRole('button', { name: 'Edit location preferences' }).click();
    await page.getByRole('button', { name: 'Remove Work' }).click();
    await page.getByRole('button', { name: 'Save location' }).click();
    await page.waitForSelector('.nd-save-blocked');
  }],
];

// PLAYWRIGHT_CHROMIUM: a local Chromium when the pinned Playwright's own build is not installed.
const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const problems = [];
// Optional fourth argument: one width label (e.g. 375), to keep memory low.
const only = process.argv[4];
for (const [label, width, height] of WIDTHS.filter(([name]) => !only || name === only)) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: width < 768 });
  for (const [name, query, action] of SHOTS) {
    await page.goto(`${base}/dev/profile?${query}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.nd h1');
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => [...document.images].every((image) => image.complete && image.naturalWidth > 0));
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
    if (action) await action(page);
    await page.waitForTimeout(200);
    const audit = await page.evaluate(() => {
      const overflow = document.documentElement.scrollWidth > window.innerWidth;
      const small = [...document.querySelectorAll('.nd button, .nd input, .nd a, .nd summary, .nd select')]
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
    // Chromium's fullPage capture at 2x can drop the composited hero photo;
    // grow the viewport to the page instead, then restore it.
    const fullHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width, height: fullHeight });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${name}-${label}.png` });
    await page.setViewportSize({ width, height });
  }
  await page.close();
}
await browser.close();
if (problems.length) {
  console.log(problems.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`ok: ${(only ? 1 : WIDTHS.length) * SHOTS.length} screenshots in ${out}`);
}
