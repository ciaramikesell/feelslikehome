// Regression: homes with a missing price sort after every priced home in both
// price directions, and no missing price is treated as $0 or any other value.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sortContenders } from '../src/lib/homesCollection.js';

const evaluate = () => null;
const homes = [
  { id: 'blank', price: '' },
  { id: 'mid', price: '289000' },
  { id: 'nulled', price: null },
  { id: 'high', price: '$412,000' },
  { id: 'text', price: 'Contact agent' },
  { id: 'low', price: '150000' },
  { id: 'zero', price: '0' },
  { id: 'missing' },
];
const ids = (list) => list.map((home) => home.id);
const UNPRICED_IN_ORDER = ['blank', 'nulled', 'text', 'zero', 'missing'];

test('price low to high: known prices ascending, then every unpriced home', () => {
  assert.deepEqual(ids(sortContenders(homes, 'priceAsc', evaluate)), ['low', 'mid', 'high', ...UNPRICED_IN_ORDER]);
});

test('price high to low: known prices descending, then every unpriced home (not first)', () => {
  assert.deepEqual(ids(sortContenders(homes, 'priceDesc', evaluate)), ['high', 'mid', 'low', ...UNPRICED_IN_ORDER]);
});

test('sorting never writes or invents a price, and does not mutate the input', () => {
  const before = JSON.stringify(homes);
  const sorted = sortContenders(homes, 'priceDesc', evaluate);
  assert.equal(JSON.stringify(homes), before);
  for (const home of sorted) assert.equal(home.price, homes.find((h) => h.id === home.id).price);
  assert.equal(sorted.length, homes.length);
});

test('equal prices keep their existing relative order in both directions', () => {
  const tied = [{ id: 'a', price: '300000' }, { id: 'b', price: '300000' }, { id: 'c', price: '' }];
  assert.deepEqual(ids(sortContenders(tied, 'priceAsc', evaluate)), ['a', 'b', 'c']);
  assert.deepEqual(ids(sortContenders(tied, 'priceDesc', evaluate)), ['a', 'b', 'c']);
});

test('all-unpriced and empty lists are returned unchanged', () => {
  assert.deepEqual(ids(sortContenders([{ id: 'x', price: '' }, { id: 'y' }], 'priceDesc', evaluate)), ['x', 'y']);
  assert.deepEqual(sortContenders([], 'priceAsc', evaluate), []);
});
