// Design Foundation parity and font-request check (DF-1, DF-2).
//
//   node scripts/visual/foundation-parity.mjs <baseUrl> <outDir> [fontDir]
//
// Screenshots the V9 (Home Discovery) and Touring dev previews at 390 and 1280
// px and lists every request to Google Fonts. To compare a build that loads
// Bricolage Grotesque and Figtree from Google with one that self-hosts them,
// pass fontDir (a folder holding the same two WOFF2 files): Google's CSS for
// those two families is then answered locally with the same bytes, so a
// screenshot difference is a real token or layout difference, not a font
// download difference. Other Google Fonts requests (the legacy globals.css
// families) are answered with empty CSS in every run.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const [baseUrl, outDir, fontDir] = process.argv.slice(2);
if (!baseUrl || !outDir) { console.error('usage: foundation-parity.mjs <baseUrl> <outDir> [fontDir]'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });

const PAGES = [
  ['v9-welcome', '/dev/discovery?state=new'],
  ['v9-essentials', '/dev/discovery?state=new&step=1'],
  ['v9-kitchen', '/dev/discovery?state=returning&step=3'],
  ['v9-review', '/dev/discovery?state=returning&step=6'],
  ['touring-board', '/dev/touring?screen=board'],
  ['touring-visit', '/dev/touring?screen=visit&home=1'],
];
const WIDTHS = [390, 1280];

function localFontCss() {
  const face = (family, file, weight) => `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${fs.readFileSync(path.join(fontDir, file)).toString('base64')}) format('woff2');}`;
  return face('Bricolage Grotesque', 'BricolageGrotesque-latin-opsz-wght.woff2', '200 800') + face('Figtree', 'Figtree-latin-wght.woff2', '300 900');
}

const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
const report = { fontRequests: {}, shots: [] };
for (const width of WIDTHS) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  await context.route(/fonts\.(googleapis|gstatic)\.com/, (route) => {
    const url = route.request().url();
    if (fontDir && /googleapis\.com\/css2\?family=Bricolage/.test(url)) return route.fulfill({ status: 200, contentType: 'text/css', body: localFontCss() });
    return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
  });
  const page = await context.newPage();
  for (const [name, url] of PAGES) {
    const requests = [];
    const onRequest = (request) => { if (/fonts\.(googleapis|gstatic)\.com/.test(request.url())) requests.push(request.url().replace(/\?.*$/, '?…') + (/family=([^:&]+)/.exec(request.url())?.[1] ? ` [${/family=([^:&]+)/.exec(request.url())[1]}]` : '')); };
    page.on('request', onRequest);
    await page.goto(baseUrl + url, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const file = path.join(outDir, `${name}-${width}.png`);
    await page.screenshot({ path: file, fullPage: true });
    page.off('request', onRequest);
    report.fontRequests[`${name}-${width}`] = requests;
    const fonts = await page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family));
    report.shots.push({ name: `${name}-${width}`, fontsLoaded: [...new Set(fonts)] });
  }
  await context.close();
}
await browser.close();
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 1));
