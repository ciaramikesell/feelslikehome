#!/usr/bin/env node
// 4:3 card copies of the founder's photos for Home Discovery VNext.
//
//   node scripts/visual/vnext-card-images.mjs [id …]
//
// Same sizes and quality as onboarding-card-images.mjs. A photo the live
// onboarding already has a card for is reused, not copied (vnextCardImage). The
// originals are only read, by their real format, and a photo on hold is skipped.
// Needs ImageMagick with WebP, and AVIF for a few originals.
import { execFile } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { promisify } from 'node:util';
import { CARD_WIDTHS } from '../../src/lib/onboardingImages.js';
import { VNEXT_FEATURE_PHOTOS, VNEXT_LIFESTYLE_PHOTOS, VNEXT_CARD_DIRECTORY, VNEXT_PHOTO_DIRECTORY, vnextCardImage } from '../../src/lib/homeDiscoveryVNextImages.js';

const run = promisify(execFile);
const only = process.argv.slice(2);
mkdirSync(`public${VNEXT_CARD_DIRECTORY}`, { recursive: true });

const jobs = Object.entries({ ...VNEXT_FEATURE_PHOTOS, ...VNEXT_LIFESTYLE_PHOTOS })
  .filter(([id]) => (!only.length || only.includes(id)) && vnextCardImage(id)?.src.startsWith(VNEXT_CARD_DIRECTORY))
  .flatMap(([id, photo]) => CARD_WIDTHS.map((width) => ({ id, photo, width })));

async function write({ id, photo, width }) {
  const out = `public${VNEXT_CARD_DIRECTORY}${id}-${width}.webp`;
  const size = `${width}x${Math.round((width * 3) / 4)}`;
  const make = (...options) => run('convert', [
    `${photo.format}:public${VNEXT_PHOTO_DIRECTORY}${photo.file}[0]`, '-auto-orient', '-strip', ...(photo.shave ? ['-shave', photo.shave, '+repage'] : []),
    '-resize', `${size}^`, '-gravity', 'center', '-extent', size, '-quality', '74', '-define', 'webp:method=6', ...options, out,
  ]);
  await make();
  // The live cards' budget (60 KB and 120 KB). Some ImageMagick builds ignore
  // -quality for WebP, so a very detailed photo is given a size to aim for.
  const budget = (width === 400 ? 60 : 120) * 1024;
  if (statSync(out).size > budget) await make('-define', `webp:target-size=${Math.round(budget * 0.92)}`, '-define', 'webp:pass=6');
  return `${out}\t${(statSync(out).size / 1024).toFixed(1)} KB`;
}
// Two at a time: a few originals are very large.
await Promise.all([0, 1].map(async () => { while (jobs.length) console.log(await write(jobs.shift())); }));
