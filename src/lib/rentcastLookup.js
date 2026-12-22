// Server-only RentCast lookup: the property-record request and/or the listing
// request for a single address (Package 5d: only the parts asked for), turned
// into the import response by rentcastParts.js. Called by
// src/app/api/import-listing/route.js, which holds the key; kept separate so
// failure, partial and mismatch handling are testable without Next.js.

import { lookupResponse, partOutcome } from './rentcastParts.js';
import { fetchWithTimeout } from './fetchWithTimeout.js';

const RENTCAST_BASE = 'https://api.rentcast.io';

// Each lookup ends in one of: ok, empty (no record for that address), or a
// failure reason — rate_limited (429), invalid_address (400: RentCast refused the
// address as a query), timeout, or unavailable (outage, auth, anything else). Upstream status codes are logged here, never sent to the browser.
export async function fetchRentCast(path, address, apiKey) {
  try {
    const url = `${RENTCAST_BASE}${path}?address=${encodeURIComponent(address)}`;
    const res = await fetchWithTimeout(url, { headers: { 'X-Api-Key': apiKey, Accept: 'application/json' } });

    if (res.status === 404) return { status: 'empty', data: null };
    if (!res.ok) {
      console.error('RentCast request failed', { path, httpStatus: res.status });
      return { status: 'error', reason: res.status === 429 ? 'rate_limited' : res.status === 400 ? 'invalid_address' : 'unavailable', data: null };
    }

    const json = await res.json();
    const first = Array.isArray(json) ? json[0] : json;
    return first && typeof first === 'object' ? { status: 'ok', data: first } : { status: 'empty', data: null };
  } catch (err) {
    // Do not log the request: its URL carries the address. The name is enough.
    const reason = err?.name === 'AbortError' ? 'timeout' : 'unavailable';
    console.error('RentCast request failed', { path, errorName: err?.name || 'Error', reason });
    return { status: 'error', reason, data: null };
  }
}

/**
 * The lookup for one address: only the `parts` asked for (Package 5d; both
 * when none are named, exactly as before), each one RentCast request. The
 * response is lookupResponse's, plus `records`: each part's outcome for Add
 * Home's per-endpoint session cache (spec §5.2). `now` is the request time,
 * which decides whether a listing is history only (§5.4).
 */
export async function lookupRentCast(address, mode, apiKey, { parts = ['property', 'listing'], now = Date.now() } = {}) {
  const listingPath = mode === 'rental' || mode === 'apartment' ? '/v1/listings/rental/long-term' : '/v1/listings/sale';
  const requestedAt = new Date(now).toISOString();

  const [propertyResult, listingResult] = await Promise.all([
    parts.includes('property') ? fetchRentCast('/v1/properties', address, apiKey) : null,
    parts.includes('listing') ? fetchRentCast(listingPath, address, apiKey) : null,
  ]);
  const records = {
    property: partOutcome(propertyResult, 'property', requestedAt),
    listing: partOutcome(listingResult, 'listing', requestedAt),
  };
  const response = lookupResponse(records, { address, mode, now });
  // Package 5d review: a failure still carries each part's outcome, so a part
  // that answered "no record" is kept (and never paid for again) even when the
  // other part failed. The failed part is never kept by the client.
  return { status: response.status, body: { ...response.body, records, requestedAt } };
}
