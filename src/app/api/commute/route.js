import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { resolveActiveSearch } from '@/lib/supabase/collaboration';
import { fetchWithTimeout } from '@/lib/fetchWithTimeout';
import { computeCommute, safeLogFields } from '@/lib/commuteRouting';
import { homeDiscoveryV9Enabled } from '@/lib/featureFlags';

// Drive times for the signed-in participant only: their own homes in their
// active search, to their own places (src/lib/commuteRouting.js).
export async function POST(request) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });

    const body = await request.json().catch(() => ({}));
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
