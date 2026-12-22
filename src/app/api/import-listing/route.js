import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { lookupRentCast } from '@/lib/rentcastLookup';
import { REQUESTS_PER_LOOKUP, createLookupLimiter } from '@/lib/lookupRateLimit';
import { lookupParts } from '@/lib/rentcastParts';
import { budgetDecision, currentRentCastUsage } from '@/lib/rentcastBudget';

// Best-effort per-user limit (one serverless instance's memory; see
// lookupRateLimit.js), counted in RentCast REQUESTS (Package 5d): 40 per 10
// minutes, the same as the 20 two-request lookups before. A lookup that asks
// one endpoint takes one. IMPORT_LOOKUP_USER_LIMIT still names a number of
// lookups (default 20); local QA raises it so scripted runs don't trip it.
const configured = Number(process.env.IMPORT_LOOKUP_USER_LIMIT);
const limiter = createLookupLimiter(Number.isInteger(configured) && configured > 0 ? { limit: configured * REQUESTS_PER_LOOKUP } : {});

// Server-only: this file runs in a Next.js Route Handler (a Vercel serverless
// function), never in the browser, so RENTCAST_API_KEY is safe to read from
// process.env here — it is never sent to the client.
//
// This route does one property lookup per request, for the single address
// provided: a call to /v1/properties (structural facts) and/or one to the
// matching listings endpoint (current price/market facts). Package 5d: the
// optional `parts` (['property'], ['listing'] or both; both when absent, as
// every earlier caller sends nothing) names which. Which parts a lookup needs
// is decided in Add Home (rentcastEnrichment.js), which holds the evidence
// and the member's priorities; the server only checks that `parts` is valid.
// It doesn't loop, batch, or cache. Duplicate-call prevention lives in the UI.

export async function POST(request) {
  try {
    // Require a signed-in app user so this route can't be hit anonymously and
    // burn the RentCast quota — this is the "keep it simple" quota guard for V1,
    // not a rate limiter.
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });
    }

    const apiKey = process.env.RENTCAST_API_KEY;
    if (!apiKey) {
      console.error('RENTCAST_API_KEY is not set.');
      return NextResponse.json({ error: "Property lookup isn't configured yet." }, { status: 500 });
    }

    let body = {};
    try { body = await request.json(); } catch { /* missing/invalid body handled below */ }

    const address = typeof body.address === 'string' ? body.address.trim() : '';
    const mode = body.mode === 'rental' || body.mode === 'apartment' ? body.mode : 'sale';

    if (!address) {
      return NextResponse.json({ error: 'An address is required.' }, { status: 400 });
    }
    if (address.length > 200) {
      return NextResponse.json({ error: 'That address looks too long to be valid.' }, { status: 400 });
    }
    const parts = lookupParts(body.parts);
    if (!parts) {
      return NextResponse.json({ error: 'Choose what to look up.' }, { status: 400 });
    }

    // Budget guard hook (spec §5.3, F-1). UNENFORCED: there is no durable usage
    // counter, so currentRentCastUsage() has used = null and the decision is
    // always 'ok'. It is not a limit. A 'stop' would make zero requests and send
    // Add Home to the manual path, like the per-user limit.
    if (budgetDecision(currentRentCastUsage()) === 'stop') {
      console.warn('import-listing: budget guard stopped a lookup');
      return NextResponse.json({ error: 'Property lookups are paused right now.', reason: 'budget' }, { status: 503 });
    }

    // Too many lookups from this user just now: no RentCast request. The buyer
    // can still add the home by address (Add Home shows the manual path).
    const allowance = limiter.take(user.id, Date.now(), { units: parts.length });
    if (!allowance.allowed) {
      console.warn('import-listing: per-user lookup limit reached');
      return NextResponse.json(
        { error: 'You’ve looked up a lot of addresses in a short time.', reason: 'user_limit' },
        { status: 429, headers: { 'Retry-After': String(Math.ceil(allowance.retryAfterMs / 1000)) } },
      );
    }

    const { status, body: payload } = await lookupRentCast(address, mode, apiKey, { parts, now: Date.now() });
    return NextResponse.json(payload, { status });
  } catch (err) {
    console.error('import-listing failed', err);
    return NextResponse.json({ error: 'Something went wrong looking up that address.' }, { status: 500 });
  }
}
