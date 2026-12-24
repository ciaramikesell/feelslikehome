// Home Discovery VNext photo map: every catalog entry has its own founder photo,
// by exact file name, and the recorded format and size are what the bytes say.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

import { VNEXT_FEATURES, VNEXT_LIFESTYLE } from '../src/lib/homeDiscoveryVNextCatalog.js';
import { VNEXT_FEATURE_PHOTOS, VNEXT_LIFESTYLE_PHOTOS, VNEXT_PHOTO_DIRECTORY, VNEXT_PHOTO_MIN_WIDTH } from '../src/lib/homeDiscoveryVNextImages.js';

const ALL = [...Object.entries(VNEXT_FEATURE_PHOTOS), ...Object.entries(VNEXT_LIFESTYLE_PHOTOS)];
const bytesOf = (file) => readFileSync(new URL(`../public${VNEXT_PHOTO_DIRECTORY}${file}`, import.meta.url));

function inspect(bytes) {
  if (bytes.readUInt32BE(0) === 0x89504e47) return ['png', bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  if (bytes.toString('latin1', 4, 12) === 'ftypavif') {
    const at = bytes.indexOf('ispe', 0, 'latin1');
    return ['avif', bytes.readUInt32BE(at + 8), bytes.readUInt32BE(at + 12)];
  }
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') {
    const chunk = bytes.toString('latin1', 12, 16);
    if (chunk === 'VP8X') return ['webp', bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
    if (chunk === 'VP8L') { const bits = bytes.readUInt32LE(21); return ['webp', (bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1]; }
    return ['webp', bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
  }
  if (bytes.readUInt16BE(0) === 0xffd8) {
    for (let i = 2; i < bytes.length;) {
      const marker = bytes[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return ['jpeg', bytes.readUInt16BE(i + 7), bytes.readUInt16BE(i + 5)];
      i += 2 + bytes.readUInt16BE(i + 2);
    }
  }
  return ['unknown', 0, 0];
}

test('one photo for each of the 36 features and 20 lifestyle options, none shared', () => {
  assert.deepEqual(Object.keys(VNEXT_FEATURE_PHOTOS), VNEXT_FEATURES.map((entry) => entry.id));
  assert.deepEqual(Object.keys(VNEXT_LIFESTYLE_PHOTOS), VNEXT_LIFESTYLE.map((entry) => entry.id));
  assert.equal(new Set(ALL.map(([, photo]) => photo.file)).size, 56);
});

test('recorded format and size are the file’s real ones, whatever its name says', () => {
  for (const [id, photo] of ALL) {
    assert.ok(existsSync(new URL(`../public${VNEXT_PHOTO_DIRECTORY}${photo.file}`, import.meta.url)), photo.file);
    assert.deepEqual(inspect(bytesOf(photo.file)), [photo.format, photo.width, photo.height], `${id}: ${photo.file}`);
    assert.ok(photo.alt.length > 15 && !/^(image|photo|picture) of/i.test(photo.alt), `${id}: alt text`);
  }
  assert.equal(VNEXT_FEATURE_PHOTOS['single-floor-living'].format, 'avif', 'named .jpg');
});

test('photos needing the founder’s eye are recorded: one is on hold, and the small originals are known', () => {
  assert.deepEqual(ALL.filter(([, photo]) => photo.hold).map(([id]) => id), ['quiet-secluded']);
  assert.ok(ALL.every(([, photo]) => !photo.hold || photo.note));
  assert.deepEqual(ALL.filter(([, photo]) => photo.note).map(([id]) => id), ['accessibility-features', 'guest-bedroom-private-bathroom', 'energy-efficient-home', 'preparing-for-empty-nest', 'quiet-secluded']);
  assert.deepEqual(ALL.filter(([, photo]) => photo.width < VNEXT_PHOTO_MIN_WIDTH).map(([id]) => id), [
    'private-primary-bath', 'walk-in-closet', 'kitchen-island-peninsula', 'garden-space', 'patio-or-deck', 'covered-front-porch', 'swimming-pool', 'fireplace', 'high-ceilings',
    'low-traffic-street', 'generous-distance-between-homes', 'cul-de-sac',
    'working-from-home', 'home-improvement', 'crafting-making', 'wildlife-nature', 'preparing-for-empty-nest', 'connected-community',
  ]);
});
