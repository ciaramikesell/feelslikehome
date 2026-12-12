# Priority follow-up — Home Discovery drafts: retryable conflict SQLSTATE

Status: **documented only. Not fixed, not applied.** Found while preparing the
D1 guard hotfix (PR #221); same defect class, different functions.

## Defect

PostgREST treats SQLSTATE `40001` (serialization_failure) as transient and
retries the whole request transaction **with no limit**. A function that
raises `40001` for a condition that is deterministic (a stale revision) makes
PostgREST re-run the same request forever: the caller never gets a response,
one pooled database connection stays busy, and each attempt is a rolled-back
transaction.

`supabase/migrations/2026-12-09-home-discovery-drafts.sql` uses `40001` for
its optimistic-concurrency conflicts.

## Affected RPCs (7 raises; the hotfix doc's §5 says "eight", which counts a comment)

| RPC | Raise (migration line) | Condition |
|---|---|---|
| `save_home_discovery_draft(uuid, integer, jsonb)` | 169 `home_discovery_draft_conflict` | expected revision ≠ 0 but no draft row |
| | 177 `home_discovery_draft_conflict` | insert hit `unique_violation` (concurrent first save) |
| | 181 `home_discovery_draft_conflict` | expected revision ≠ stored revision |
| `confirm_home_discovery_draft(uuid, integer, uuid, jsonb, jsonb, jsonb)` | 262 `home_discovery_draft_conflict` | no draft row matching |
| | 265 `home_discovery_draft_conflict` | draft revision mismatch |
| | 274 `home_discovery_priorities_changed` | confirmed priorities changed since the draft began |
| | 286 `home_discovery_priorities_changed` | a competing edit on a confirmed field |

No other function in the repository raises `40001` once PR #221 is applied
(the Production preflight's section D lists the live set).

Both functions are `SECURITY DEFINER`, `search_path = ''`. Each checks that the
caller may edit the search (`42501`) **before** any conflict, so a caller must
own or co-edit the search, which every signed-in user can arrange for their own
search.

## Exposure

- **Grants:** `EXECUTE` revoked from `public` and `anon`; granted to
  `authenticated` (and `service_role` holds it through Supabase defaults).
- **Through the app:** `src/lib/supabase/homeDiscoveryDrafts.js`
  (`saveHomeDiscoveryDraft`, `confirmHomeDiscoveryDraft`) from
  `/discovery` and `/profile`, both `notFound()` unless Home Discovery V9 is
  enabled. V9 is disabled in Production, so ordinary use cannot reach it today.
  With V9 on, a stale second tab or two co-buyers editing at once reaches it in
  normal use.
- **Directly, regardless of the flag:** any signed-in user can call
  `POST /rest/v1/rpc/save_home_discovery_draft` on their own search with a
  stale `p_expected_revision` (for example, 5 when no draft exists). Each such
  request holds one PostgREST connection indefinitely; a handful in parallel
  can exhaust the pool and stall the API for every user. This applies only if
  the 2026-12-09 migration is applied in Production. The repository says it is
  (`docs/home-discovery-v9/work-package-c.md:207`); the read-only preflight
  (`supabase/d1-guard-hotfix-production-preflight.sql`, section C) confirms it.
- **Local evidence (isolated, not hosted):** one stale `save_home_discovery_draft`
  call over PostgREST 12.2.3 produced ~10,000 rolled-back transactions in
  ~3.5 s and never answered.
- **Do not reproduce against Production or shared infrastructure.**

## Proposed fix (for separate approval)

The same shape as PR #221:

1. A forward-only migration that `create or replace`s both functions with
   their 2026-12-09 bodies, changing only `errcode = '40001'` → `'PT409'` at
   the seven raises. It needs a preflight DO block (bodies match the expected
   md5s `1d5b278c62778c37c99805cb88871a09` / `7f5ee3c23be300bf4f238aee8b672003`,
   `SECURITY DEFINER`, `search_path=""`) and a verify block (no `40001` left).
   Re-state the grants (revoke from public/anon, grant to authenticated), since
   `create or replace` keeps them but the migration should be explicit.
2. Client: `conflictReason` in `homeDiscoveryDrafts.js` accepts `PT409` as
   well as `40001`, so the client works before and after the database change.
   Ship the client first, or together.
3. Tests through real Postgres and PostgREST, as
   `test/touring-guard-hotfix-db.test.js` does: catalog diff, preflight
   refusals, one attempt per stale request, HTTP 409, success paths unchanged.
4. A read-only check file and rollback (2026-12-09 bodies verbatim).

Priority: apply before V9 is enabled anywhere that uses the Production
database, and soon regardless, because the direct-call path does not depend
on the flag.
