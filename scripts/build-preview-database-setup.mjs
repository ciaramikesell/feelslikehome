// Writes ONE SQL file that sets up an empty Supabase project as the isolated
// Preview database: schema.sql, every later migration in the order the database
// tests replay them, and the home-photos bucket. It connects to nothing.
//   node scripts/build-preview-database-setup.mjs <output.sql>
// The file stops at its first statement if the project already has FLH tables or
// any account, so it cannot run in Production. No customer data is in it.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { POST_SNAPSHOT_MIGRATIONS } from '../test/support/supabaseDb.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const GUARD = `-- FLH Preview database, built from the repository. For a NEW, EMPTY Supabase
-- project only. NEVER run this in Production. The first statement stops if any
-- FLH table, or any account, already exists. Contains no customer data.
do $guard$ begin
  if to_regclass('public.homes') is not null or to_regclass('public.searches') is not null
     or exists (select 1 from auth.users) then
    raise exception 'STOP: this project already has FLH tables or accounts. Nothing was changed.';
  end if;
end $guard$;
-- Projects made since 30 May 2026 no longer let the API use new tables by
-- default (supabase.com/changelog/45329). schema.sql was written for the earlier
-- default, which Production's tables were made under, and revokes from there.
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
set check_function_bodies = off;
`;
// Production's bucket was made in the dashboard. These settings follow
// supabase/home-photos-storage-check.sql.
const PHOTOS = `-- ===== home-photos bucket =====
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('home-photos', 'home-photos', true, 5242880, array['image/jpeg', 'image/png', 'image/webp']);
${[['insert', 'with check'], ['select', 'using'], ['delete', 'using']].map(([action, clause]) => `create policy "home_photos_${action}_own_folder" on storage.objects for ${action} to authenticated
  ${clause} (bucket_id = 'home-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);`).join('\n')}
`;
const steps = [{ file: 'supabase/schema.sql' }, ...POST_SNAPSHOT_MIGRATIONS];
export const previewDatabaseSetup = () => [GUARD, ...steps.map((step) => `-- ===== ${step.file || 'bridge'} =====\n${step.sql || read(step.file)}\n;`), PHOTOS, 'reset check_function_bodies;\n'].join('\n');

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const output = process.argv[2];
  if (!output) throw new Error('usage: node scripts/build-preview-database-setup.mjs <output.sql>');
  writeFileSync(output, previewDatabaseSetup());
  console.log(`${output}: ${steps.length} steps`);
}
