# Package 6: Personalized Destination Intelligence

Share Once plan §R9, PI-0 §7.1 step 1 (PI-039). This package scores a buyer's
confirmed V9 important destinations by estimated drive time. It reuses the
existing commute route, Google Routes and Package 5's established-address contract.

## What the buyer gets

- **Automatic evaluation.** A saved home is evaluated once it is on screen and
  its address is established. There is no lookup button and no confirmation step.
- **One row per place.** Home Detail ("Your places"), each My Homes card and
  Compare show the estimated drive, the buyer's limit, and Met, Not met or
  Unknown. A place without a limit is shown "For reference".
- **Scoring.** Each confirmed destination with a maximum drive time is its own
  **Important** criterion, `destination:<id>`. It is computed at read time and
  never stored. No Must Have is created and no stored priority changes. A
  destination without a limit is shown for information only.
- **Unknown is never a miss.** Unknown covers a pending, unavailable,
  ambiguous, invalid, no-route, unestablished or stale route.

## Sources and deduplication

The list is built by `mergePersonalDestinations` in `src/lib/personalDestinations.js`.

| Store | Read | Scored as |
|---|---|---|
| `commute_destinations` (legacy Places) | owner-only RLS, `user_id` filter | One `location:Commute` criterion, exactly as before, and only when Commute is a selected priority |
| `home_discovery_private_context.important_destinations` (V9, confirmed) | owner-only RLS, `user_id` filter | One Important criterion per thresholded destination |

**Same place in both stores.** A place is the same when its normalized address
matches.
- It is **routed once**, as the legacy row.
- It is **scored once**:
  - by Commute, at the legacy limit, when Commute is selected and that row has a limit;
  - otherwise as its own destination criterion, at the V9 limit.

**Repeated V9 address.** The same address twice in V9 is one place. The first
label is kept and the strictest limit applies.

**Private destination ids.** Each id is `pd_` followed by a hash of the
normalized address. A label or limit edit keeps the id, so the existing route
result is reused. An address edit changes the id.

**Release flag.** Confirmed destinations are used only while
`FLH_HOME_DISCOVERY_V9` is on. The flag itself is unchanged. With it off there
is no Home Profile where a buyer could see or edit them, so Match and routing
behave exactly as before.

## Requests and safeguards

The browser half is `src/lib/commuteScheduler.js`. The server half is
`src/lib/commuteRouting.js`, behind `/api/commute`.

- **Established addresses only.** Package 5's `isAddressEstablished` applies,
  so a saved home needs an identifiable address. Coordinates already current
  for the exact address also qualify.
  - An unestablished home is never sent and reads "Address not confirmed".
  - An address already known to be invalid or ambiguous is not geocoded again.
- **Coordinate provenance.** Stored coordinates are reused only while their
  fingerprint matches the current address. RentCast coordinates arrive only
  after the 250 m agreement check.
- **Private destinations are never stored anywhere.**
  - They are geocoded at most once per session: the browser sends the point it
    received back for the same address.
  - The server instance also keeps an in-memory cache, keyed by account and
    address fingerprint.
- **Late and crossed answers are discarded.**
  - Each request carries its scope (`userId:searchId`) and every home and place
    address.
  - The server answers `stale` for a different account or search, or for an
    address that has changed since the page asked. It then makes no provider call.
  - The browser keeps nothing marked stale.
  - Cache keys include scope and both addresses.
  - Inside one batch window, only the newest address for a home or place is
    sent. The QA run found and fixed this case.
- **Batching.**
  - Cards that come into view together are batched with a 250 ms debounce.
  - Pairs are grouped by the exact set of places each home still needs, with
    one Routes matrix per group. This covers only the elements needed: for
    example 3 elements, not 4.
  - Pairs already cached or in flight are never requested again.
  - A limit-only edit makes no request.
- **Only eligible pairs are geocoded.** A home or place is geocoded only
  when it belongs to an eligible, non-stale pair. It is also skipped when the
  other end of the pair is already known to be unroutable (unestablished,
  invalid or ambiguous). A home is geocoded before its places, and a place
  only once a home it pairs with has resolved.
- **Strict request limits, shared by browser and server.** The limits are
  `COMMUTE_REQUEST_LIMITS` in `commute.js` and `REQUEST_LIMITS` in
  `commuteRouting.js`. One request may hold at most:
  - 8 groups;
  - 25 entries in any group's `homes` or `destinations` array (raw length,
    so a repeated id still counts);
  - 25 distinct home ids and 25 distinct place ids across the whole request,
    however the groups overlap;
  - 25 points sent back, and addresses of at most 1,000 characters;
  - a body of at most 256 KB.

  This allows at most 625 unique pairs per request (25 × 25), and per-group
  expansion of at most 5,000 (8 × 25 × 25).
  - **Packing.** The browser packs every request to these limits, so no real
    pair is ever rejected.
  - **Rejection.** A request past any limit is rejected whole with
    `413 {"error":"request_too_large"}`. A malformed structure or id is
    rejected with `400 {"error":"invalid_request"}`. Both bodies are constant
    and small.
  - **When the checks run.** After sign-in, and before the active-search read,
    any other database read, any matrix and any provider request.
  - **No partial answers.** Nothing is truncated, postponed or answered in
    part. There is no server-side deferral.
  - **In the browser.** A rejected request is cached as Unknown for the
    session, and never retried in a loop.
  - **Largest response.** The largest valid response (625 pairs with
    UUID-length ids) is about 47 KB.
  - **Pages open across the deploy.** A page loaded before this package can
    send its old `{ homeIds, destinationIds }` batch with more than 25 ids.
    That batch now gets a 413, where it was silently cut to 25 before, and
    those pairs show Unknown until the page reloads.
- **Identifiers are validated.** Every home and place id must be a plain id:
  letters, digits, `_` and `-`, at most 64 characters, starting with a letter
  or digit, and never a prototype key such as `__proto__` or `constructor`.
  A request with any other id is rejected whole with a 400. Every dictionary
  keyed by a request value, nested ones included, has no prototype.
- **Failures** are cached as unavailable for the session.
- **Logs** contain counts and values from explicit, enumerated allowlists
  only (`safeLogFields`, `routeRowSummary`). The allowlists cover error names,
  Google Geocoding and google.rpc statuses, a short list of Postgres and
  PostgREST codes, Routes conditions and rpc codes 0-16.
  - Any other value is logged as `OTHER`, or as `Error` for an error name.
  - A provider, database or route error message is never logged, because it
    can echo an address, coordinate or key.
  - Logs never contain an address, label, coordinate, limit or API key.

## Privacy

- **Loading.** Only the participant's own pages load the merged list, through
  `getPersonalDestinations(supabase, search.id, user.id, …)`. Those pages are
  My Homes, Home Detail, Want to Tour, Favorites, Archive, Compare, Map and Tour.
- **Never on shared or Realtor paths.** Realtor pages, co-buyer RPCs and
  `resolve_collaborator_search_context` never read the private table. Tests
  check this.
- **Map pins** stay legacy-only.
- **Another participant's view of your Match.** It is computed without your
  private places, and Compare labels it "Leaves out private drive times". The
  label is identical for everyone, so it reveals nothing about whether that
  participant has any private places. A Realtor's read-only Compare carries
  the same label.

## Match consistency

| Surface | Includes the buyer's destination criteria |
|---|---|
| Home Detail (overlay) | Yes (`evaluateDestinations`, same session results) |
| My Homes cards, ranking, filtering, counts | Yes. Destination criteria are also filterable; Unknown stays "possible" |
| Compare (own columns) | Yes |
| Compare picker / Map preview | The % is withheld when the buyer has destination criteria (same rule as Commute) |
| Tour preparation / reflection | Scored, but not offered as visit or completeness targets |
| Co-buyer perspective (SQL `resolve_cobuyer_compare_perspectives`) / Realtor views | **No.** See the limitation below |

### Limitation that needs a database change (not implemented)

The co-buyer perspective is computed in Postgres by
`resolve_cobuyer_compare_perspectives`. Realtor views use the buyer's stored
priorities. Neither has drive times, which exist only in the buyer's browser
session and are never stored. So another participant's Match (and the legacy
route-based Commute, which has always had this gap) leaves out drive-time
criteria. This package labels that gap without misrepresenting the
participant's Match or exposing their inputs.

**Proposed resolution, needing a founder decision and a migration:**
1. Add an owner-written table `participant_destination_outcomes`, with
   `(search_id, user_id, home_id, criterion_key, status in met|not_met|unknown, evaluated_at, home_address_fingerprint)`.
2. Store no address, label, limit or minutes in it.
3. The buyer's session writes outcomes through a SECURITY DEFINER function.
4. `resolve_cobuyer_compare_perspectives` counts each outcome as an Important
   criterion, only while the home's address fingerprint still matches.
5. Realtor views would use the same projection.

The co-buyer would still see only the percentage and counts, never the places.

## Founder decisions still open

1. **PI-0 Q3, tier.** This package uses Important for every thresholded
   destination, as recommended. Should the buyer be able to choose the tier
   per destination later?
2. **Overlap limit.** When a legacy Place and a V9 destination are the same
   place with different limits, Commute's legacy limit wins while Commute is
   selected; otherwise the V9 limit applies. Confirm, or choose one store as
   the source of truth.
3. **Co-buyer and Realtor parity.** Accept the labelled gap, or approve the
   migration above.

## Not in this package

Places Nearby, Package 7, paid API calls during development, subscriptions,
migrations, flag changes and native changes.

## Verification

- `test/personal-destinations.test.js`: 28 fixture-only tests covering privacy,
  scoring, address changes, caching, request counts, legacy compatibility and
  provider failures.
- `scripts/visual/personal-destinations.mjs`: browser QA of Home Detail, My
  Homes and Compare at 320, 390 and 1440 px against `/dev/destinations`.
  `/api/commute` is answered in the browser.
- Screenshots are in `docs/personal-destinations-screenshots/`.
