# Touring Experience D1 — guard hotfix: non-retryable reflection conflict

**Status:** prepared and tested locally; **not applied** to Production.
Applying it needs separate founder approval.

| | |
|---|---|
| Migration | `supabase/migrations/2026-12-12-home-tour-reflections-guard-conflict-errcode.sql` |
| SHA-256 | `f5ac9d79a78be07ccbdd2e61c939b38f619a01d5fed8fb36154b097b87322f4b` |
| Read-only check | `supabase/home-tour-reflections-guard-hotfix-check.sql` (SHA-256 `cbbcab68572882dc18fd5f83c83c09e113b32e50d495462432ab93255f065d09`) |
| Depends on | `2026-12-11-home-tour-reflections.sql` (applied in Production; SHA-256 of the repository file `57545debea4c9640b512be82131e74a8b16447ff59f5120e328182a5f3525a99`, not edited) |
| Tests | `test/touring-guard-hotfix-db.test.js`; updated `test/touring-reflections-db.test.js`, `test/touring-reflections-check-db.test.js` |

## 1. Problem and root cause

`public.home_tour_reflections_guard()` (BEFORE INSERT OR UPDATE on
`home_tour_reflections`) enforces the sharing compare-and-swap: a client
update must set `revision = old.revision + 1`. Otherwise it raised
`FLH_REFLECTION_CONFLICT` with **SQLSTATE `40001` (serialization_failure)**.

PostgREST treats `40001` as a transient serialization failure and retries the
whole transaction. The guard's failure is deterministic, so the retry never
succeeds. Reproduced locally with PostgREST 12.2.3 against a throwaway
database (`test/touring-guard-hotfix-db.test.js`, "root cause"): **one**
PATCH that omits the revision filter produced **8,604 guard attempts in about
3 seconds**, never returned an HTTP answer, and kept retrying after the client
disconnected, holding a pool connection and CPU until PostgREST was stopped.

- **Who can trigger it:** any signed-in user, against their **own** reflection
  row, by sending a hand-written update. The app never does: every sharing
  update filters on the revision it sends, so a stale write matches zero rows,
  and concurrent writes are re-checked under READ COMMITTED (tested). In
  Production D1 has no sharing UI at all.
- **Impact:** availability. Each such request pins one PostgREST connection
  indefinitely; a handful exhaust the pool for every user of the API. No
  data is exposed or changed (the guard still rejects the write).

## 2. The change

Exactly one statement in the guard changes:

```diff
-        raise exception 'FLH_REFLECTION_CONFLICT' using errcode = '40001',
+        raise exception 'FLH_REFLECTION_CONFLICT' using errcode = 'PT409',
```

plus one comment line. `PT409` is PostgREST's custom-status convention
(`PTxyz` → HTTP `xyz`): the request ends at once with **HTTP 409** and body
`{"code":"PT409","message":"FLH_REFLECTION_CONFLICT","details":"expected revision …"}`.
Even on a PostgREST that did not honour the `PT` convention, `PT409` is not a
retryable SQLSTATE, so the retry loop cannot occur (it would answer 400).

Unchanged (verified by catalog comparison in the tests): the function's OID,
owner, ACL (no client role can execute it), `SECURITY INVOKER`,
`search_path = ''`, every other branch (insert refusal, immutable identity,
column boundary, internal-write revision step, share revocation,
decision-maker rule), the trigger, every other function, policy, grant,
column and row. `CREATE OR REPLACE` keeps the OID, so the existing trigger
uses the new body immediately.

The migration:
1. **Preflight** (inside the transaction; refuses and changes nothing): the
   guard exists, is `SECURITY INVOKER` with an empty `search_path`, raises
   `FLH_REFLECTION_CONFLICT` with `40001` (or already `PT409`), and the trigger
   is bound to it.
2. Replaces the function, re-states the `revoke` (no-op).
3. **Verifies** the new body has `PT409` and no `40001`; otherwise rolls back.

It is idempotent (re-running changes nothing, tested) and forward-only (the
D1 migration is not edited or replayed).

### Application contract

`src/lib/supabase/tourReflections.js` now accepts **both** `PT409` and `40001`
as the guard conflict (`isReflectionConflict`), so the app and database can
change in either order. In current D1 no screen sends a sharing update, so
there is no user-visible change. The D2 draft (PR #220) already also matches
the conflict by its message; merging this branch into it conflicts on one
line in `toTourError`, resolved by keeping both checks (tested).

## 3. Test results (local, isolated; not hosted verification)

| Run | Result |
|---|---|
| `test/touring-guard-hotfix-db.test.js` (Postgres 16 + PostgREST 12.2.3) | 9 / 9 |
| — root cause on the D1 definition | 8,604 attempts in ~3 s, no answer; private PostgREST stopped after the test (bounded) |
| — with the hotfix | HTTP 409 `PT409` in 4 ms, exactly 1 attempt; 30 repeated invalid updates (10 parallel) → 30 × 409, 30 attempts, no attempts afterwards, no busy connections |
| — sharing | valid owner share applies; stale app-path write → conflict with current row; 3 concurrent app writers → 1 applied / 2 conflict; 2 concurrent unfiltered PATCHes → one 200, one 409, winner intact; revocation works |
| — privacy | `notes` / `feeling` / `tour_started_at` updates → 42501; ledger select → 42501; insert → 42501; co-buyer / Realtor / stranger read 0 rows and cannot update |
| — start / cancel | applied, replay `already_applied`, stale `conflict`, cancel applied; `home_member_state` untouched; Realtor forbidden |
| — migration | only the guard body changes; idempotent; preflight refuses without D1, with SECURITY DEFINER, or with an unrecognised body; documented rollback restores the D1 body byte-for-byte |
| D1 database tests (`touring-reflections-db`) with the hotfix | pass (conflict code now `PT409`) |
| D1 operator check (`home-tour-reflections-check.sql`) after the hotfix | all rows ok |
| Full suite with Postgres + PostgREST | 1989 tests: 1987 pass, 0 fail, 2 skipped (pre-existing) |
| Full suite without Postgres | 1989 tests: 1644 pass, 0 fail, 345 skipped |
| D1 e2e (production build, hotfixed stand-in) | flag on 16 / 16; flag off 4 / 4; Touring + V9 6 / 6 |
| D2 draft + hotfix (temporary local merge, not pushed) | full suite 2025 tests: 2022 pass, 0 fail, 3 skipped; D2 e2e 18 / 18, D1 e2e 16 / 16, D2 `d1` 3 / 3 (production build); D2's retry probe now gets an immediate `FLH_REFLECTION_CONFLICT` answer |

## 4. Production rollout (operator; after approval)

**PostgREST version in Production: unverified.** The Supabase project was not
reachable from the build environment. `PTxyz` statuses are supported by
current PostgREST releases (verified on 12.2.3). The fix removes the retry on
any version, because `PT409` is not a serialization failure.

**Vercel deployment: not required.** The fix is database-only. The client
change only widens error recognition and has no D1 caller; it ships with the
next normal deployment. No flag changes.

### Read-only preflight (SQL Editor)

1. Run `supabase/home-tour-reflections-check.sql` (D1 check): every row `ok`.
2. Run `supabase/home-tour-reflections-guard-hotfix-check.sql`: every row `ok`
   except "conflict is non-retryable", whose detail must read
   `still 40001 (retried by PostgREST): hotfix not applied`. Any other detail
   ("unexpected definition", "missing") → **stop**.
3. Optionally confirm the live body matches the repository exactly:
   `select md5(prosrc) from pg_proc where oid = 'public.home_tour_reflections_guard()'::regprocedure;`
   and compare with the same query on a database built from the repository
   (the test database).

### Apply

Paste the migration file (SHA-256 above) into the SQL Editor and run it once.
It is one transaction; any preflight failure aborts with
`hotfix preflight: …` and changes nothing.

### Post-migration verification (read-only)

1. `home-tour-reflections-guard-hotfix-check.sql`: every row `ok`, detail
   `PT409 (HTTP 409)`.
2. `home-tour-reflections-check.sql`: every row `ok`.
3. Smoke with a founder account on Production (normal app use only): open
   Saved Homes and a Before Your Visit page; start and cancel a tour on a
   founder-owned home. Do **not** send hand-crafted invalid updates against
   Production.

### Monitoring (first 24–48 h)

- Supabase API logs: requests to `home_tour_reflections` should be 2xx, with
  occasional 409 only from hand-written requests; no 5xx, no requests
  hanging to the gateway timeout.
- Postgres logs: `FLH_REFLECTION_CONFLICT` should appear at most once per
  request, never in bursts. Previously a single request produced thousands of
  lines per second.
- `pg_stat_activity`: no long-running `authenticator` sessions in `active`
  state on `home_tour_reflections`.
- `pg_stat_database.xact_rollback`: no sustained climb.

### Rollback

Rollback re-introduces the retry vulnerability; use only if the new body
misbehaves. In one transaction, re-run the D1 guard definition verbatim:
lines 117–186 of `supabase/migrations/2026-12-11-home-tour-reflections.sql`
(from `create or replace function public.home_tour_reflections_guard()`
through its `revoke all on function …` line), wrapped in `begin; … commit;`.
This restores the D1 body byte-for-byte with the same OID, owner and
privileges (tested). Then run the hotfix check: it must read
`still 40001`. No data, flag or deployment is involved either way.

## 5. Related finding, not in this hotfix

`supabase/migrations/2026-12-09-home-discovery-drafts.sql` raises `40001` in
`save_home_discovery_draft` and `confirm_home_discovery_draft` (eight places)
for draft and priorities conflicts. Both RPCs are granted to `authenticated`.
Reproduced locally the same way: a stale `save_home_discovery_draft` call over
PostgREST 12.2.3 never answered and produced ~10,000 rolled-back transactions
in ~3.5 s. Unlike the reflection guard, this path is reached by **ordinary
app use** (a stale tab) when Home Discovery V9 is on, and by any signed-in
user calling the RPC directly whenever the migration is applied, whatever
the flag. Whether that migration is applied in Production was not verified.
It needs its own approved hotfix (same `40001` → `PT409` change, plus the
client check in `src/lib/supabase/homeDiscoveryDrafts.js`).
