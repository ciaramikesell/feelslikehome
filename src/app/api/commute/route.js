import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActiveSearch } from '@/lib/supabase/collaboration';
import { fetchWithTimeout } from '@/lib/fetchWithTimeout';
import { computeCommute, parseCommuteRequest, rejectedResponse, safeLogFields } from '@/lib/commuteRouting';
import { homeDiscoveryV9Enabled } from '@/lib/featureFlags';

// Drive times for the signed-in participant only: their own homes in their
// active search, to their own places (src/lib/commuteRouting.js).
// The largest request the browser sends is well under this (8 groups of at
// most 25 ids and addresses each); anything larger is rejected unread.
const MAX_BODY_BYTES = 256 * 1024;

async function readBody(request) {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return { tooLarge: true };
  const text = await request.text().catch(() => '');
  if (text.length > MAX_BODY_BYTES) return { tooLarge: true };
  try { return { body: JSON.parse(text) }; } catch { return { body: {} }; }
}

export async function POST(request) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });

    // Sizes, structure and identifiers are checked before any search-specific
    // read, matrix or provider request (computeCommute checks them again).
    const { body, tooLarge } = await readBody(request);
    const parsed = tooLarge ? { error: 'request_too_large' } : parseCommuteRequest(body);
    if (parsed.error) {
      const rejected = rejectedResponse(parsed.error);
      return NextResponse.json(rejected.body, { status: rejected.status });
    }
    const { search } = await resolveActiveSearch(supabase, user.id);
    if (!search) return NextResponse.json({ results: {}, stale: true });
    const result = await computeCommute(body, {
      supabase, user, search, fetchImpl: fetchWithTimeout,
      // Confirmed V9 destinations only while Home Discovery V9 is released.
      includePrivate: homeDiscoveryV9Enabled(),
      env: { GOOGLE_ROUTES_API_KEY: process.env.GOOGLE_ROUTES_API_KEY, GOOGLE_GEOCODING_API_KEY: process.env.GOOGLE_GEOCODING_API_KEY },
    });
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    // Never the message: a database or provider error can echo an address.
    console.error('Commute route failed', safeLogFields(error));
    return NextResponse.json({ error: 'Commute time isn’t available right now.' }, { status: 500 });
  }
}
