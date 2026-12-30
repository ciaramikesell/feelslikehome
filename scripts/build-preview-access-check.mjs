// Writes supabase/preview-access-check.sql: the read-only check that a Preview
// database gives exactly the access the repository's own SQL gives.
//   FLH_TEST_PGHOST=… node scripts/build-preview-access-check.mjs
// Needs the local test Postgres (docs/database-tests.md): the expected rows are
// read from a throwaway database built there. It connects to nothing else.
// Run it again when a migration changes access; test/preview-database-setup-db.test.js
// fails until the file is current.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createTestDatabase } from '../test/support/supabaseDb.mjs';
import { ACCESS_SQL, accessCheckSql } from '../test/support/databaseAccess.mjs';
import { previewDatabaseSetup } from './build-preview-database-setup.mjs';

export const previewAccessCheck = (expected) => `-- READ ONLY. Run in the flh-preview project after the setup file.
-- First row must say: ACCESS IS EXACTLY AS EXPECTED. Any other row is a difference.
-- Written by scripts/build-preview-access-check.mjs. Do not edit by hand.
${accessCheckSql(expected)};
`;

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const db = createTestDatabase({ schemaSql: previewDatabaseSetup(), steps: [], newProject: true });
  try {
    const expected = db.admin(`select * from (${ACCESS_SQL}) a order by kind, object`);
    writeFileSync(new URL('../supabase/preview-access-check.sql', import.meta.url), previewAccessCheck(expected));
    console.log(`supabase/preview-access-check.sql: ${expected.length} facts`);
  } finally {
    db.drop();
  }
}
