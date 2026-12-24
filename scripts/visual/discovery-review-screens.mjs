// The founder-review set for the three-step Home Discovery: seven screens at
// 1440, 390 and 320, from the development previews (/dev/discovery and
// /dev/profile). Usage, with `next dev` running:
//   node scripts/visual/discovery-review-screens.mjs [baseUrl] [outDir] [width]
// Fails on any horizontal overflow.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const [base = 'http://localhost:3000', out = 'docs/home-discovery-v9/screenshots/refinement/after', only] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const SHOTS = [
  ['0-introduction', '/dev/discovery?state=returning'],
  ['1-the-basics', '/dev/discovery?state=returning&step=1'],
  ['2-what-matters', '/dev/discovery?state=returning&step=2'],
  ['3a-dealbreakers', '/dev/discovery?state=returning&step=3'],
  ['3b-nice-to-have', '/dev/discovery?state=returning&step=3&part=bonuses'],
  ['3c-final-review', '/dev/discovery?state=returning&step=3&part=review'],
  ['4-home-profile', '/dev/profile?state=revealed'],
];
const WIDTHS = [[1440, 900], [390, 844], [320, 720]].filter(([width]) => !only || String(width) === only);

const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {});
const problems = [];
for (const [width, height] of WIDTHS) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  for (const [name, path] of SHOTS) {
    await page.goto(`${base}${path}`, { waitUntil: 'load' });
    await page.waitForSelector('.nd h1');
    await page.waitForFunction(() => !document.querySelector('.nd-skeleton'));
    await page.evaluate(() => document.fonts.ready);
    await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
    if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) problems.push(`${width} ${name}: horizontal overflow`);
    // Lazy pictures load before the full-page capture.
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 500) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 50)); }
      window.scrollTo(0, 0);
      await Promise.all([...document.images].filter((img) => img.offsetParent).map((img) => (img.complete ? null : new Promise((r) => { img.onload = r; img.onerror = r; }))));
    });
    await page.waitForTimeout(150);
    // Grow the viewport to the page: a 2x full-page capture can drop a large photograph.
    const tall = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.setViewportSize({ width, height: Math.max(height, tall) });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${out}/${name}-${width}.jpg`, type: 'jpeg', quality: 78 });
    await page.setViewportSize({ width, height });
  }
  await page.close();
}
await browser.close();
if (problems.length) { console.log(problems.join('\n')); process.exitCode = 1; } else console.log(`ok: ${WIDTHS.length * SHOTS.length} screenshots in ${out}`);
