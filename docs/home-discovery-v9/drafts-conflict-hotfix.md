# Home Discovery V9 drafts — non-retryable conflict SQLSTATE

**Status:** prepared and tested in isolation; **not applied** to Production.
Applying it needs separate founder approval. Home Discovery V9 stays disabled;
no flag or Vercel setting changes.

| | |
|---|---|
| Migration | `supabase/migrations/2026-12-13-home-discovery-drafts-conflict-errcode.sql` |
| Migration SHA-256 | `15bfcfe9c59eaebf41b3d10e91f27726ff719bfb0cbd5f263c350eeec60703ac` |
| Read-only check (preflight and verification) | `supabase/home-discovery-drafts-conflict-fix-check.sql` |
| Check SHA-256 | `e63c0df91ddaf29b8380d9895429768c50df925ed586f25d1dc7644bf2ab4169` |
| Depends on | `2026-12-09-home-discovery-drafts.sql` (applied in Production; repository file SHA-256 `a8237ed2f12ea1239e647e354e001f38537afe25db450235fb4fe033747577f9`, not edited, not replayed) |
| Client | `src/lib/supabase/homeDiscoveryDrafts.js` (`conflictReason` accepts `PT409` and `40001`) |
| Tests | `test/home-discovery-v9-drafts-conflict-fix-db.test.js`; `scripts/qa/home-discovery-drafts-conflict-e2e.mjs`; updated `test/home-discovery-v9-drafts-db.test.js`, `test/home-discovery-v9-drafts-check-db.test.js`, `test/home-profile.test.js` |

## 1. Problem

`save_home_discovery_draft` and `confirm_home_discovery_draft` raise their
own optimistic-concurrency conflicts with SQLSTATE `40001`
(serialization_failure). PostgREST treats `40001` as transient and retries
the whole request transaction **without limit**. These conflicts are
deterministic (a stale revision stays stale), so the request never answers,
holds one pooled connection, and produces a rolled-back transaction per
attempt. Locally, one stale save over PostgREST 14.5 produced **6,757
attempts in about 2.5 s** with no HTTP answer (bounded, isolated test; see §6).

Both functions are deployed in Production (founder-confirmed fingerprints
below) and `EXECUTE` is granted to `authenticated`. The disabled V9 flag
does not stop a signed-in user from calling `POST /rest/v1/rpc/save_home_discovery_draft`
directly with a stale `p_expected_revision` on their own search.

## 2. The change

Exactly seven statements change, each only in its errcode:

| Function | Message | Condition |
|---|---|---|
| `save_home_discovery_draft` | `home_discovery_draft_conflict` | expected revision ≠ 0 but there is no draft |
| | `home_discovery_draft_conflict` | concurrent first save (`unique_violation` on insert) |
| | `home_discovery_draft_conflict` | expected revision ≠ stored revision |
| `confirm_home_discovery_draft` | `home_discovery_draft_conflict` | draft already confirmed by another confirmation |
| | `home_discovery_draft_conflict` | draft revision ≠ reviewed revision |
| | `home_discovery_priorities_changed` | confirmed document differs from the one the merge was computed from |
| | `home_discovery_priorities_changed` | first confirmed row saved concurrently (`unique_violation`) |

```diff
-      raise exception 'home_discovery_draft_conflict' using errcode = '40001';
+      raise exception 'home_discovery_draft_conflict' using errcode = 'PT409';
   (× 5 for home_discovery_draft_conflict)
-    raise exception 'home_discovery_priorities_changed' using errcode = '40001';
+    raise exception 'home_discovery_priorities_changed' using errcode = 'PT409';
   (× 2 for home_discovery_priorities_changed)
```

`PT409` is PostgREST's custom-status convention (`PTxyz` → HTTP `xyz`): the
request ends at once with **HTTP 409** and body
`{"code":"PT409","message":"home_discovery_draft_conflict",…}`. `PT409` is not
a retryable SQLSTATE on any PostgREST version.

The function bodies are otherwise **byte-for-byte** the 2026-12-09 bodies
(no comment added inside them), so the corrected fingerprint is exactly the
original with the seven errcodes replaced (tested). Unchanged, and verified by
catalog comparison: signatures, argument names and defaults, return types,
OIDs, owner, ACL, `SECURITY DEFINER`, `search_path = ''`, volatility, the
`42501` authorization and membership checks, the `22023` input checks, the
`P0002` missing-draft error, revision enforcement, atomic confirmation,
replay (`already_confirmed`), private-context handling, every other function,
trigger, policy, constraint, table and column privilege, column, and every
row. No grant is re-stated (`CREATE OR REPLACE` keeps them). Not touched:
genuine serialization failures raised by Postgres itself (none is raised in
these bodies; any would keep `40001`).

### Fingerprints

Fingerprint = `md5(replace(prosrc, E'\r\n', E'\n'))`: CRLF normalised to LF,
nothing else (no whitespace, comment or case normalisation).

| Function | Before (2026-12-09; Production-confirmed) | After (corrected) |
|---|---|---|
| `public.save_home_discovery_draft(uuid,integer,jsonb)` | `1d5b278c62778c37c99805cb88871a09` (3 × `40001`) | `80c6f91a26e23eb1320c3ab8bd9d1d61` (3 × `PT409`) |
| `public.confirm_home_discovery_draft(uuid,integer,uuid,jsonb,jsonb,jsonb)` | `7f5ee3c23be300bf4f238aee8b672003` (4 × `40001`) | `71d769599157a3482bfb3f8a32080835` (4 × `PT409`) |

For reference, raw (un-normalised) md5s of the same bodies stored with CRLF:
save before `c32040a1a14fb85295afc8c7f40a41dc` / after `f247f9aa9713a6edd504e9e4fb59e737`;
confirm before `4a3dcda19f8fbe8a1cfb9030fc854d5b` / after `61b42e32a2d8d0cd590db1c26044bbea`.
Only the normalised values are authoritative.

## 3. Migration safety

One transaction (`begin … commit`):

1. **Snapshot** OID, owner, ACL, settings, volatility, arguments and result of
   both functions into a temporary table (`on commit drop`).
2. **Preflight** (raises `drafts conflict fix preflight: …` and changes
   nothing) unless, for each function: it exists with its exact signature;
   it is the only overload of its name; it is a plpgsql function; it is
   `SECURITY DEFINER` with `proconfig` exactly `{search_path=""}`; its result
   type is the original table type; `authenticated` can execute it and
   neither `anon` nor `PUBLIC` can; and its normalised fingerprint is the
   **before** or the **after** value above. Line endings: a body stored with
   CRLF (as Production's are) or LF is accepted; a lone CR, a whitespace,
   comment or message change is refused (tested).
3. `CREATE OR REPLACE` both functions.
4. **Verify** (raises `drafts conflict fix verify: …`, which rolls back
   **both** replacements): each function's normalised fingerprint is the
   after value, it contains no `'40001'` and exactly 3 / 4 `errcode = 'PT409'`,
   and OID, owner, ACL, settings, volatility, arguments and result equal the
   snapshot; there are still exactly two functions of those names.

So the migration is idempotent (a re-run on the corrected state replaces
each body with itself; catalog identical, tested), cannot leave only one
function corrected (a tampered copy whose confirm body fails verification
left save on its original body, tested), and refuses unexpected definitions.
A state in which one function is already corrected and the other is not is
accepted and completed (both bodies are recognised; tested). The migration
may be pasted with LF or CRLF line endings: both apply and re-apply, over LF
or CRLF originals (tested); the stored body keeps the line endings it was
sent with, which the normalised fingerprint ignores.

## 4. Client compatibility

`conflictReason` in `src/lib/supabase/homeDiscoveryDrafts.js` is the only
place either RPC's error is classified (`saveHomeDiscoveryDraft`,
`confirmHomeDiscoveryDraft`; everything else — `openHomeDiscoveryDraft`,
`updateHomeDiscoveryDraft`, `resolveHomeDiscoveryConflict`, Discovery's and
the Home Profile's services, `homeDiscoveryConfirmation.js`,
`homeProfile.js` — works on the resulting `HomeDiscoveryConflictError`).
It now accepts SQLSTATE `PT409` **or** `40001`, and still only when the
message is `home_discovery_draft_conflict` or
`home_discovery_priorities_changed`. Not a Discovery conflict (tested): any
other 409 (e.g. `23505`), another feature's `PT409` (`FLH_REFLECTION_CONFLICT`),
a genuine serialization failure, `PT404`, `42501`, `P0002`, an HTTP status
without our code. Messages, retries (stale tab re-applies; changed confirmed
document recomputes), conflict choices and recovery are unchanged, so the app
works before and after the migration (tested against both schemas). No flag,
route or Vercel variable changes; V9 stays off by default.

`scripts/qa/supabase-standin.mjs` (development only) now answers `PTxyz` with
HTTP `xyz`, as PostgREST does.

## 5. Production rollout (operator; after approval)

Do not enable Home Discovery V9 to validate this. Do not send hand-crafted
stale requests to Production: the old behaviour is a connection-holding loop.

### 5.1 Read-only preflight (SQL Editor)

1. Run `supabase/home-discovery-drafts-check.sql` (existing drafts check):
   every non-info row `ok = true`.
2. Run `supabase/home-discovery-drafts-conflict-fix-check.sql`. Expected
   before the fix — 12 rows plus one info row:
   - rows 1–5 for both functions `ok = true`; row 5's detail reads
     `2026-12-09 body (normalised md5 1d5b…/7f5e…, raw md5 …, stored with CRLF|LF)`;
   - row 6 (`conflicts are non-retryable`) `ok = false`, detail
     `still 40001 (retried by PostgREST): fix not applied (3 raises)` for
     save and `(4 raises)` for confirm;
   - info: `public functions whose source contains the literal '40001'` lists
     exactly `confirm_home_discovery_draft(…)` and `save_home_discovery_draft(…)`.
   Any `unexpected` or `missing` detail, or any other `ok = false` → **stop**.
3. Optional, the same fingerprint query the founder ran:

```sql
select p.oid::regprocedure as fn,
       md5(replace(p.prosrc, E'\r\n', E'\n')) as normalised_md5,
       position(E'\r' in p.prosrc) > 0 as stored_with_crlf,
       p.prosecdef, p.proconfig, pg_get_userbyid(p.proowner) as owner, p.proacl
  from pg_proc p
 where p.oid in ('public.save_home_discovery_draft(uuid,integer,jsonb)'::regprocedure,
                 'public.confirm_home_discovery_draft(uuid,integer,uuid,jsonb,jsonb,jsonb)'::regprocedure);
```

   Record owner and ACL; they must be identical afterwards.

### 5.2 Apply

Confirm the file's SHA-256 (above), paste it into the SQL Editor once and
run it. One transaction; a preflight or verify failure aborts with
`drafts conflict fix preflight: …` / `… verify: …` and changes nothing.

### 5.3 Read-only post-application verification

1. `home-discovery-drafts-conflict-fix-check.sql`: every row `ok = true`;
   row 5 `corrected body (normalised md5 80c6f91a…/71d76959…)`; row 6
   `PT409 (HTTP 409), 3 raises` / `4 raises`; info row `none`.
2. The fingerprint query above: normalised md5s are the **after** values;
   owner and ACL unchanged from 5.1.
3. `home-discovery-drafts-check.sql`: every non-info row `ok = true`.
4. D1 checks are unaffected but can be re-run for confidence:
   `home-tour-reflections-check.sql` and `home-tour-reflections-guard-hotfix-check.sql`
   all `ok`.

This is **catalog** verification: it proves the deployed definitions. The
HTTP behaviour (prompt 409, one attempt, no retained connection) was tested
locally only (§6), never against Production.

### 5.4 Smoke test (normal use only)

With V9 still off in Production: sign in as a founder account and use the
app normally — Saved Homes, a Home's detail, My Search save, and (D1) start
and cancel a tour on a founder-owned home. Nothing in this path calls the
draft RPCs; the point is that nothing else regressed. No Vercel deployment is
needed for the database change; the client change ships with the next
normal deployment and has no visible effect while V9 is off.

### 5.5 Monitoring (first 24–48 h)

- API logs: any `rpc/save_home_discovery_draft` / `rpc/confirm_home_discovery_draft`
  requests answer promptly (2xx, or occasional 409); no requests hanging to
  the gateway timeout.
- Postgres logs: `home_discovery_draft_conflict` / `home_discovery_priorities_changed`
  at most once per request, never in bursts.
- `pg_stat_activity`: no long-running `authenticator` sessions in `active`
  state calling these functions.
- `pg_stat_database.xact_rollback`: no sustained climb.
- Keep monitoring D1 independently, as already planned.

### 5.6 Merge and migration sequence

1. Review and approve this PR; merge (client accepts both codes, so the order
   with respect to the database does not matter; V9 stays off).
2. Run 5.1; stop on any unexpected result.
3. Apply 5.2.
4. Run 5.3 and 5.4; monitor (5.5).

### 5.7 Rollback policy: forward correction

Restoring the 2026-12-09 bodies would restore the unbounded-retry exposure
for every signed-in user, so it is **not** a routine rollback. If a corrected
function misbehaves, prefer a forward fix: a new migration with the same
preflight / verify shape that replaces the affected body. The client already
handles both codes, so no deployment is needed either way.

An emergency revert (only with founder approval, and only if the corrected
bodies cause a worse, confirmed failure) is to run the two
`create or replace function` statements from `2026-12-09-home-discovery-drafts.sql`
(lines 146–196 and 216–307) verbatim inside `begin; … commit;`. That keeps
OIDs, owner and privileges. Its risks: any signed-in user can again pin a
pooled connection indefinitely with one stale request, a handful can exhaust
the pool for all users, and V9 must not be enabled while it is in place.
Re-apply this migration (its preflight accepts the 2026-12-09 bodies) as soon
as possible.

## 6. Test results (local, isolated; not hosted verification)

RESULTS_TABLE

## 7. Limitations and open decisions

LIMITATIONS
