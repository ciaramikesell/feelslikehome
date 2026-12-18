# Touring Experience D1 — guard hotfix: non-retryable reflection conflict

**Status:** **installed in Production** (verified read-only, 2026-12-17).
Do not re-run the migration. The rollout steps in §4 are kept as a
historical record and are **completed**. See §0 for what was verified in
Production and what was only tested locally.

| | |
|---|---|
| Migration | `supabase/migrations/2026-12-12-home-tour-reflections-guard-conflict-errcode.sql` |
| SHA-256 | `f5ac9d79a78be07ccbdd2e61c939b38f619a01d5fed8fb36154b097b87322f4b` |
| Read-only check | `supabase/home-tour-reflections-guard-hotfix-check.sql` (SHA-256 `cbbcab68572882dc18fd5f83c83c09e113b32e50d495462432ab93255f065d09`) |
| Depends on | `2026-12-11-home-tour-reflections.sql` (applied in Production; SHA-256 of the repository file `57545debea4c9640b512be82131e74a8b16447ff59f5120e328182a5f3525a99`, not edited) |
| Tests | `test/touring-guard-hotfix-db.test.js`; updated `test/touring-reflections-db.test.js`, `test/touring-reflections-check-db.test.js` |

## 0. Production status (verified 2026-12-17)

Production's `home_tour_reflections_guard()` is the post-hotfix definition.
On 2026-12-17 the founder had an independent, read-only catalog query run
against the Production Feels Like Home Supabase project. It confirmed:

| Check (read-only catalog) | Production | Expected after the hotfix | Result |
|---|---|---|---|
| Normalised body fingerprint, `md5(replace(prosrc, E'\r\n', E'\n'))` | `a801f023cd9a27182fe85718e9fd85ff` | `a801f023cd9a27182fe85718e9fd85ff` | match |
| Conflict SQLSTATE for `FLH_REFLECTION_CONFLICT` | `PT409` | `PT409`, no `40001` | match |
| Function security | SECURITY INVOKER | SECURITY INVOKER | match |
| `search_path` | empty | empty | match |

The fingerprint covers the whole function body. Production therefore runs
the code tested locally in §3: the compare-and-swap, the column and identity
boundaries, the share rules and the non-retryable conflict. The migration
must **not** be re-run. It would be a no-op, but there is no reason to run it.

**Verified in Production vs tested locally**

| | Status |
|---|---|
| Guard body, conflict SQLSTATE, security, `search_path` (table above) | **verified in Production** (read-only catalog) |
| Invalid-revision request answers HTTP 409 promptly; no PostgREST retry loop; repeated invalid requests leave no busy connections | **tested locally only** (Postgres 16 + PostgREST 12.2.3, §3). Not exercised in Production, by design: hand-written invalid updates must never be sent to Production. That `PT409` cannot be retried follows from the verified SQLSTATE, on any PostgREST version. |
| Sharing compare-and-swap, private-field protection, tour start / cancel behaviour | **tested locally only** (§3); the verified fingerprint shows Production runs the same body |
| Operator checks `home-tour-reflections-guard-hotfix-check.sql` and `home-tour-reflections-check.sql` (trigger binding, owner, privileges, other D1 functions) | **passed in Production, founder-confirmed** (see "Founder-confirmed acceptance" below) |
| Founder smoke test (normal app use: start and cancel a tour) | **passed in Production, founder-confirmed** (see below) |
| Production PostgREST version | **unverified**; not needed for the fix (see above) |
| Date the migration was applied in Production | **not recorded**; the founder confirmed it ran successfully, without a date |

### Founder-confirmed acceptance (historical)

At the rollout, the founder confirmed these acceptance results. They are
recorded as the founder reported them. The raw SQL output and timestamps were
not retrieved for this document, and none is reproduced or reconstructed here.

| Acceptance step | Founder-confirmed result |
|---|---|
| Apply `2026-12-12-home-tour-reflections-guard-conflict-errcode.sql` | migration executed successfully |
| Guard verification (`home-tour-reflections-guard-hotfix-check.sql`) | all six rows true |
| Final conflict classification | `PT409` (HTTP 409) |
| Original D1 schema check (`home-tour-reflections-check.sql`) | all 26 rows true |
| Normalised guard fingerprint | `a801f023cd9a27182fe85718e9fd85ff` |
| Smoke test: start a tour | works in Production |
| Smoke test: cancel a tour | works in Production |
| Smoke test: errors | no unexpected errors |

The independent read-only query of 2026-12-17 (table above) agrees with these
results on the fingerprint, the `PT409` classification, SECURITY INVOKER and
the empty `search_path`.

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
there is no user-visible change. The D2 draft (PR #220, since merged) already also matches
the conflict by its message; merging this branch into it conflicts on one
line in `toTourError`, resolved by keeping both checks (tested).

## 3. Test results (local, isolated; not hosted verification)

These results come from local, throwaway databases and a private PostgREST.
They are not Production measurements; §0 lists what was verified in
Production. Re-run on main at `f5bbeba` (2026-12-17) with PostgreSQL 16 and
PostgREST 12.2.3:
- `test/touring-guard-hotfix-db.test.js`: 9 / 9. The D1 definition made 5,030
  guard attempts for one request in about 3 s with no answer; with the hotfix,
  the request answered HTTP 409 `PT409` in 6 ms after 1 attempt.
- Touring D1 / D2 database, PostgREST and unit suites: 120 / 120.
- Full suite: 2112 pass, 0 fail, 2 skipped.

The original results, from when the hotfix was prepared:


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

## 4. Production rollout (completed — historical record)

> **Completed.** The hotfix is installed in Production (§0). The steps below
> are kept as the record of the approved procedure. Do **not** run "Apply"
> again. The read-only checks remain safe to run at any time; after the
> hotfix they should read as in "Post-migration verification". Rollback
> stays available but re-introduces the retry vulnerability.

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
3. Optionally confirm the live body matches the repository:
   `select md5(replace(prosrc, E'\r\n', E'\n')) from pg_proc where oid = 'public.home_tour_reflections_guard()'::regprocedure;`
   and compare with the same query on a database built from the repository
   (the test database). Normalise CRLF to LF and nothing else: Production
   stores bodies pasted through the SQL Editor with CRLF line endings, so a
   raw `md5(prosrc)` does not match even when the code is identical. The
   reconciled `supabase/d1-guard-hotfix-production-preflight.sql` uses the
   same normalised form.

### Apply

Paste the migration file (SHA-256 above) into the SQL Editor and run it once.
It is meant to run as one transaction; any preflight failure aborts with
`hotfix preflight: …` and changes nothing.

**Execution model.** This file is several statements (`begin`, a preflight
`do`, `create or replace`, `revoke`, a verify `do`, `commit`). It is atomic
only if the client keeps the `begin` in effect (psql `-f`, or one
simple-query message). A runner that commits each statement on its own (see
the drafts incident, `docs/home-discovery-v9/drafts-conflict-hotfix.md` §5)
would keep the replacement even if the verify step failed. It uses no
temporary table, so it would not fail the way the drafts migration did.
Before applying it, confirm how the runner executes it, or ask for a
single-statement form like
`2026-12-14-home-discovery-drafts-conflict-errcode-atomic.sql`. This PR does
not change it.

### Post-migration verification (read-only)

1. `home-tour-reflections-guard-hotfix-check.sql`: every row `ok`, detail
   `PT409 (HTTP 409)`.
2. `home-tour-reflections-check.sql`: every row `ok`.
3. Smoke with a founder account on Production (normal app use only): open
   Saved Homes and a Before Your Visit page; start and cancel a tour on a
   founder-owned home. Do **not** send hand-crafted invalid updates against
   Production.

### Monitoring (first 24–48 h after the change; still useful as ongoing checks)

- Supabase API logs: requests to `home_tour_reflections` should be 2xx, with
  occasional 409 only from hand-written requests; no 5xx, no requests
  hanging to the gateway timeout.
- Postgres logs: `FLH_REFLECTION_CONFLICT` should appear at most once per
  request, never in bursts. Previously a single request produced thousands of
  lines per second.
- `pg_stat_activity`: no long-running `authenticator` sessions in `active`
  state on `home_tour_reflections`.
- `pg_stat_database.xact_rollback` is cumulative since `stats_reset`, so its
  absolute value means nothing on its own. Sample it (with `xact_commit`, `now()`
  and `stats_reset`) at two times and compare the **delta per minute** and
  the rollback ratio `Δrollback / (Δrollback + Δcommit)` with a pre-change
  sample. A runaway retry loop shows thousands of rollbacks per second; a
  normal rate stays near the baseline. If `stats_reset` changed between
  samples, discard the pair.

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
`save_home_discovery_draft` and `confirm_home_discovery_draft` in **seven**
places (3 + 4) for draft and priorities conflicts. An earlier version of this
section said eight; the extra match was a comment. `EXECUTE` was held by
`authenticated` and `service_role`, not `anon` or `PUBLIC`. It was reproduced
locally the same way: a stale `save_home_discovery_draft` call over
PostgREST 12.2.3 never answered and produced ~10,000 rolled-back transactions
in ~3.5 s.

**Status: resolved (2026-12-13).** The fix shipped separately (PR #222: the
`40001` → `PT409` change, plus the client check in
`src/lib/supabase/homeDiscoveryDrafts.js`). The corrected bodies are in
Production, verified by read-only catalog checks. See
`docs/home-discovery-v9/drafts-conflict-hotfix.md` for the incident during
its execution and the atomic form for other databases.
