// A Vercel Preview build stops unless it is set up for the Preview database and
// nothing else (docs/home-discovery-vnext/preview.md). Read by next.config.mjs.
// Production and local builds are never affected.
//
// The database is recognised by its Supabase project reference, entered a second
// time on its own as FLH_PREVIEW_DATABASE. It is not a secret: it is the first
// part of the project's address. Production's is refused outright, because both
// values can be copied from the wrong project; it is kept here only as a hash.
import { createHash } from 'node:crypto';

const PRODUCTION_DATABASE = '15207e1f9c6951d4372db8778f3e07369944ba2427d70177e7f3ae8f03df57f0';
export const isProductionDatabase = (project, hash = PRODUCTION_DATABASE) => createHash('sha256').update(String(project)).digest('hex') === hash;

export const PAID_KEYS = Object.freeze(['GOOGLE_GEOCODING_API_KEY', 'GOOGLE_ROUTES_API_KEY', 'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY', 'RENTCAST_API_KEY', 'GEOCODIO_API_KEY']);

const projectOf = (url) => /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(String(url || '').trim())?.[1] ?? null;

// What is wrong, by name only: no value is ever printed.
export function previewProblems(env = process.env, isProduction = isProductionDatabase) {
  if (env.VERCEL_ENV !== 'preview') return [];
  const expected = String(env.FLH_PREVIEW_DATABASE || '').trim();
  const problems = PAID_KEYS.filter((name) => env[name]).map((name) => `${name} is available to Preview. Remove Preview from it.`);
  if (!/^[a-z0-9]{20}$/.test(expected)) problems.push('FLH_PREVIEW_DATABASE is missing or is not a Supabase project reference.');
  if (!projectOf(env.NEXT_PUBLIC_SUPABASE_URL)) problems.push('NEXT_PUBLIC_SUPABASE_URL is missing or is not a Supabase address.');
  else if (projectOf(env.NEXT_PUBLIC_SUPABASE_URL) !== expected) problems.push('NEXT_PUBLIC_SUPABASE_URL is not the database named in FLH_PREVIEW_DATABASE.');
  if ([expected, projectOf(env.NEXT_PUBLIC_SUPABASE_URL)].some((project) => project && isProduction(project))) problems.push('This is the Production database. Copy the address and the key from the Preview project.');
  const key = String(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '').trim();
  // Only the publishable key may reach a browser.
  if (!key.startsWith('sb_publishable_')) problems.push('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY is missing or is not a publishable key (sb_publishable_…).');
  return problems;
}

export function assertPreviewEnvironment(env = process.env) {
  const problems = previewProblems(env);
  if (problems.length) throw new Error(`This Preview is not set up safely, so it was not built:\n- ${problems.join('\n- ')}`);
}
