import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const modal = readFileSync(new URL('../src/components/HomeModal.jsx', import.meta.url), 'utf8');
const persistence = readFileSync(new URL('../src/lib/supabase/collaboration.js', import.meta.url), 'utf8');

test('Add and Edit converge on one mode-driven workspace after discovery', () => {
  assert.match(modal, /function EditHomeEditor\(\{ mode = 'edit'/);
  assert.match(modal, /mode=\{isNewHome \? 'add' : 'edit'\}/);
  assert.match(modal, /workspaceReady = !isNewHome \|\| \(\['success', 'text-success', 'empty', 'error'\]\.includes\(importPhase\) && !quickAdd\)/);
  assert.match(modal, /mode === 'add' \? 'Save home' : 'Save changes'/);
});

test('listing provenance is immutable context separate from canonical fields', () => {
  assert.match(modal, /inspectorResult = importResult \|\| form\.listingImport/);
  // Home Facts used from pasted text join the snapshot (listingTextHomeFacts.js); facts offered
  // but not added ride along as offeredFacts (Add Home V3 review), never as values.
  // Package 5d review: Save also joins this property's endpoint checks (withEndpointChecks).
  assert.match(modal, /const snapshotSource = withEndpointChecks\(importResultWithOfferedFacts\(importResultWithHomeFacts\(importResult, usedFacts, form\), offeredHomeFacts\(factSuggestions, usedFacts, form\)\), draftChecks\.current, \{ address: form\.address, same: isSameProperty \}\);/);
  assert.match(modal, /listingImport: listingImportSnapshot\(snapshotSource, undefined, \{ addedBy: userId \|\| null, address: form\.address \}\)/);
  assert.match(persistence, /listingImport: row\.listing_import/);
  assert.match(persistence, /listing_import: home\.listingImport/);
  // An edit never writes the snapshot from the editor's copy (Package 5a): only a newer import is merged in.
  assert.match(persistence, /listingImport = mergeListingImport\(stored, home\.listingImport \|\| null, \{ address: home\.address \?\? current\.address \}\);/);
});
