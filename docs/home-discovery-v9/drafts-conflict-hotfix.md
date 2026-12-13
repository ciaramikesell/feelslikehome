# Home Discovery V9 drafts — non-retryable conflict SQLSTATE

**Status: in effect in Production (verified by read-only catalog checks,
2026-12-13).** Both corrected functions are deployed. Home Discovery V9 stays
disabled. The first migration file failed in the SQL Editor (§5) and is
superseded by a single-statement form, which is **not required** for the
current Production database (§6).

| | |
|---|---|
| Atomic migration (use for any future execution) | `supabase/migrations/2026-12-14-home-discovery-drafts-conflict-errcode-atomic.sql` |
| Atomic migration SHA-256 | `59a07f67ca192496607e9420eede2378695e9396dc76df1cb1a71155dd79603b` |
| Superseded migration (executed once in Production; **never run again**) | `supabase/migrations/2026-12-13-home-discovery-drafts-conflict-errcode.sql`, SHA-256 `15bfcfe9c59eaebf41b3d10e91f27726ff719bfb0cbd5f263c350eeec60703ac` (unchanged) |
| Read-only check (preflight and verification) | `supabase/home-discovery-drafts-conflict-fix-check.sql`, SHA-256 `e63c0df91ddaf29b8380d9895429768c50df925ed586f25d1dc7644bf2ab4169` (unchanged; the version the founder ran) |
| Depends on | `2026-12-09-home-discovery-drafts.sql` (applied in Production; SHA-256 `a8237ed2f12ea1239e647e354e001f38537afe25db450235fb4fe033747577f9`; not edited, not replayed) |
| Client | `src/lib/supabase/homeDiscoveryDrafts.js` (`conflictReason` accepts `PT409` and `40001`) |
| Tests | `test/home-discovery-v9-drafts-conflict-fix-db.test.js` (including execution models A–E); `scripts/qa/home-discovery-drafts-conflict-e2e.mjs` |
| Superseded follow-up note | `docs/home-discovery-v9/drafts-retry-followup.md` (reconciled from the documentation branch at `caee4d4`) |
| Reconciled D1 + drafts read-only preflight | `supabase/d1-guard-hotfix-production-preflight.sql` (normalised fingerprints; reconciled from `caee4d4`) |

## 1. Problem

`save_home_discovery_draft` and `confirm_home_discovery_draft` raise their
own optimistic-concurrency conflicts with SQLSTATE `40001`
(serialization_failure). PostgREST treats `40001` as transient and retries
the whole request transaction **without limit**. These conflicts are
deterministic (a stale revision stays stale), so the request never answers,
holds one pooled connection, and produces a rolled-back transaction per
attempt. Locally, one stale save over PostgREST 14.5 produced **6,757
attempts in about 2.5 s** with no HTTP answer (bounded, isolated test; see §8).

Before the fix, both functions were deployed in Production with these
`40001` raises and `EXECUTE` for `authenticated` (and `service_role`). The
disabled V9 flag did not stop a signed-in user from calling
`POST /rest/v1/rpc/save_home_discovery_draft` directly with a stale
`p_expected_revision` on their own search. That exposure is closed now that
the corrected bodies are in Production (§5).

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
catalog comparison in the local tests (for Production, see §5): signatures, argument names and defaults, return types,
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

## 3. Migration safety (atomic form)

The 2026-12-14 migration is **one statement** (a `DO` block) inside
`begin; … commit;`. A single statement commits or rolls back as a whole
under every client execution model, so the outer `begin` / `commit` are kept
but not relied on. In order, inside that statement:

1. **Preflight** (raises `drafts conflict fix preflight: …`; nothing has
   changed). For each function: it exists with its exact signature; it is the
   only overload of its name; it is plpgsql; it is `SECURITY DEFINER` with
   `proconfig` exactly `{search_path=""}`; its result type is the original
   table type; `authenticated` has `EXECUTE`, and neither `anon` nor `PUBLIC`
   has it; and its normalised fingerprint is the **before** or the **after**
   value. Line endings: CRLF or LF bodies are accepted; a lone CR, or any
   whitespace, comment or message change is refused.
2. **Identity snapshot** of both functions (OID, owner, full ACL, `SECURITY
   DEFINER`, settings, volatility, arguments, result), held in a variable.
3. **Replace** both functions with `EXECUTE` of the two `CREATE OR REPLACE`
   statements: the 2026-12-09 text, character for character, with the seven
   errcodes changed.
4. **Verify** (raises `drafts conflict fix verify: …`, which aborts the whole
   statement, so **neither** replacement remains): each normalised
   fingerprint is the after value; no `'40001'` remains; exactly 3 / 4
   `errcode = 'PT409'`; and the identity equals the snapshot.

**Privileges.** The checks require that `authenticated` can execute both
functions and that `anon` and `PUBLIC` cannot. They do not require or change
any other grant: the existing owner and the whole ACL are preserved and
compared, including `service_role`'s `EXECUTE`. Production's ACL, before and
after: `{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}`.
(The operator check labels its row 4 "EXECUTE for authenticated only (not
anon, not PUBLIC)"; it means exactly this, and prints the full ACL.) No grant
is issued or revoked.

**Mixed state** (founder-approved): one function at its exact before
fingerprint and the other at its exact after fingerprint is accepted and
completed; both end corrected in the same statement. Any other unexpected
definition aborts.

**Re-running** on a corrected database replaces each body with itself
(same normalised fingerprint, OID, owner, ACL and settings); the stored body
keeps the line endings it was sent with, so the raw md5 can change.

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


## 5. Production execution incident (2026-12-13)

**What happened.** After PR #222 merged, the founder ran
`2026-12-13-home-discovery-drafts-conflict-errcode.sql` in the Supabase SQL
Editor. It failed with
`ERROR: 42P01: relation "hd_conflict_fix_before" does not exist`.

**Cause.** That file kept its identity snapshot in a
`CREATE TEMPORARY TABLE … ON COMMIT DROP` and read it from the final verify
block, a separate statement. This is correct only if every statement runs in
the script's one transaction. If the client does not keep `begin` in effect
across the statements, the table is dropped as soon as its own statement
commits. The preflight then runs and passes, both `CREATE OR REPLACE`
statements commit, and the verify block fails with exactly this error.

Reproduced locally (`test/home-discovery-v9-drafts-conflict-fix-db.test.js`,
"incident") under five client execution models:

| Model | 2026-12-13 file | 2026-12-14 file |
|---|---|---|
| A: one session, statement by statement, `BEGIN` in effect | applies | applies |
| B: whole script as one simple-query message | applies | applies |
| C: each statement autocommitted on its own connection | **42P01 after both replacements committed** | applies; a refusal or failed verify leaves both untouched |
| D: one message with `begin` / `commit` removed | applies | applies |
| E: one session, statement by statement, `BEGIN` not in effect | **42P01 after both replacements committed** | applies; a refusal or failed verify leaves both untouched |

Which model the SQL Editor used is not visible from the repository; the
Production result matches C or E. Running only a selected part of the script
could give the same error.

**What is and is not known.** Under C and E the preflight ran (it needs no
temporary table) and passed, and the replacements were committed one at a
time; the post-replacement verification did not run, and the run was not
atomic. No complete pre-execution snapshot (OIDs, ACL) was recorded, so
"OID and ACL unchanged" is **not proven historically**; the current values
are verified independently below and are the values the migration was
designed to preserve.

**Verified Production state** (founder, read-only catalog queries, after the
run):

| | save_home_discovery_draft | confirm_home_discovery_draft |
|---|---|---|
| OID | 19476 | 19477 |
| Normalised md5 | `80c6f91a26e23eb1320c3ab8bd9d1d61` (corrected) | `71d769599157a3482bfb3f8a32080835` (corrected) |
| Raw md5 | `f247f9aa9713a6edd504e9e4fb59e737` | `61b42e32a2d8d0cd590db1c26044bbea` |
| `PT409` raises | 3 | 4 |
| Line endings | CRLF | CRLF |
| Owner | postgres | postgres |
| Security | SECURITY DEFINER, `search_path=""` | SECURITY DEFINER, `search_path=""` |
| Signature and result | as expected | as expected |
| ACL | `{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}` | same |

All 12 rows of `home-discovery-drafts-conflict-fix-check.sql` are `true`;
the info row (public functions containing the literal `'40001'`) is `none`.
The raw md5s are exactly those of the corrected bodies stored with CRLF
(reproduced locally). Production acceptance closes once the founder confirms
`supabase/home-discovery-drafts-check.sql` and the normal Touring smoke test.

## 6. Procedure from now on

- **Current Production: no further database change.** Do not re-run the
  2026-12-13 file. The atomic file is **not required** there: applied to the
  verified state it would only replace each body with itself (tested: OID,
  owner, ACL and settings unchanged, raw line endings as sent).
- **Any other database** that still has the 2026-12-09 bodies (a new
  environment, a restore): apply **only** the 2026-12-14 atomic file, never
  the 2026-12-13 file, and not through a statement-by-statement runner that
  splits it (it is one statement, so a runner that sends one statement per
  round trip still applies it atomically). The test harness
  (`test/support/supabaseDb.mjs`) applies the atomic file and never replays
  the 2026-12-13 one.
- Steps, all read-only except step 3:
  1. Run `supabase/home-discovery-drafts-check.sql`: every non-info row `ok`.
  2. Run `supabase/home-discovery-drafts-conflict-fix-check.sql` and the
     fingerprint query below; record OID, owner and ACL. Before: rows 1–5
     `ok`, row 6 `still 40001 (retried by PostgREST): fix not applied (3 / 4
     raises)`, info row lists the two functions. Any `unexpected` or
     `missing` → stop.
  3. Confirm the atomic file's SHA-256 (above); paste the whole file and run
     it once. A failure (`drafts conflict fix preflight: …` or `… verify: …`)
     changes nothing.
  4. Re-run step 2: every row `ok`, row 5 `corrected body`, row 6
     `PT409 (HTTP 409), 3 / 4 raises`, info `none`; normalised md5s
     `80c6f91a…` / `71d76959…`; OID, owner and ACL equal step 2's.

**Normalised fingerprint query** (read-only). Normalise only CRLF to LF;
never strip other whitespace or comments to make a value match:

```sql
select p.oid::int as oid, p.oid::regprocedure as fn,
       md5(replace(p.prosrc, E'\r\n', E'\n')) as normalised_md5,
       md5(p.prosrc) as raw_md5,
       position(E'\r\n' in p.prosrc) > 0 as stored_with_crlf,
       p.prosecdef, p.proconfig, pg_get_userbyid(p.proowner) as owner, p.proacl
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('save_home_discovery_draft', 'confirm_home_discovery_draft');
```

Compare only `normalised_md5` with the values in §2; `raw_md5` depends on how
the text was pasted.

**Rollback policy: forward correction.** Restoring the 2026-12-09 bodies
restores the unbounded-retry exposure for every signed-in user, so it is not
a routine rollback. Prefer a new single-statement migration of the same shape.
An emergency revert needs founder approval and must itself be a single
statement (for example, one `DO` block that `EXECUTE`s the two 2026-12-09
definitions, lines 146–196 and 216–307 of that file, and verifies the before
fingerprints). Its risks: any signed-in user could again pin a pooled
connection with one stale request, a handful could exhaust the pool, and V9
must not be enabled while it is in place.

## 7. Monitoring

Postgres statistics counters are cumulative since the last stats reset, so
read **rates and deltas**, never totals. Take two samples a fixed interval
apart (for example 10 minutes) and compare the per-minute change with the
same interval before the change, or the same hour on a previous day:

```sql
-- Sample 1 and, 10 minutes later, sample 2; report (sample 2 - sample 1) / 10 per minute.
select now() as at, xact_commit, xact_rollback, stats_reset
  from pg_stat_database where datname = current_database();
```

- **Rollbacks per minute:** should stay at its usual background level. The
  old defect produced thousands of rollbacks per second from one request. A
  sustained step up, not a large total, is the signal. If `stats_reset`
  differs between samples, discard the pair.
- **Rollback ratio per interval:** Δ`xact_rollback` / (Δ`xact_commit` +
  Δ`xact_rollback`), compared with its own baseline.
- **Long-running PostgREST work** (point in time, not cumulative):
  `select count(*) from pg_stat_activity where usename = 'authenticator' and state = 'active' and now() - query_start > interval '5 seconds';`
  should be 0.
- **API logs:** draft RPC requests answer promptly (2xx, occasional 409),
  with no requests reaching the gateway timeout; conflict messages appear at
  most once per request.
- D1 monitoring continues independently.

## 8. Test results (local, isolated; not hosted verification)

Environment: PostgreSQL 16.15 (not 17.6, see §9) and the official
PostgREST 14.5 binary, on throwaway databases built from `supabase/schema.sql`
plus every post-snapshot migration, with the atomic file in place of the
superseded one.

| Run | Result |
|---|---|
| `test/home-discovery-v9-drafts-conflict-fix-db.test.js`, `test/touring-guard-hotfix-db.test.js`, `test/home-discovery-v9-drafts-db.test.js`, `test/home-discovery-v9-drafts-check-db.test.js`, `test/home-profile.test.js` (PostgreSQL + PostgREST) | 77 / 77 pass |
| Incident reproduction (superseded file) | models C and E: `42P01 relation "hd_conflict_fix_before" does not exist`, with both replacements already committed; models A, B, D: applies |
| Atomic file, models A–E | applies and re-applies (no-op) under every model; OID, owner, ACL, `SECURITY DEFINER`, `search_path`, volatility and signature unchanged |
| Autocommit rollback, models A–E | preflight refusal changes nothing; a tampered body fails verification and both functions stay at their prior definitions; the approved mixed state is completed |
| Current Production state rebuilt locally (CRLF bodies) | raw md5s `f247f9aa…`/`61b42e32…`, normalised `80c6f91a…`/`71d76959…`; every check row ok, `40001` inventory `none`; the atomic file under model C changes nothing |
| HTTP (PostgREST 14.5) | stale save/confirm answer 409 `PT409` promptly, with one attempt each |
| Reconciled `supabase/d1-guard-hotfix-production-preflight.sql` on a migrated test database | parses; D1 fingerprints match; drafts rows read corrected (`0 / 0` and `3 / 4`), inventory `none` |
| Full suite, PostgreSQL + PostgREST | 2009 tests: 2007 pass, 0 fail, 2 skip (RentCast live fixtures, not captured) |
| Full suite, no database | 2009 tests: 1647 pass, 0 fail, 362 skip |
| Clean production build (`.next` removed, Supabase public env unset) | succeeds |

The browser e2e (`scripts/qa/home-discovery-drafts-conflict-e2e.mjs`) was not
rerun for this change. The client code it exercises is unchanged since PR
#222, where it passed.

## 9. Limitations

- **PostgreSQL 17.6 not tested.** Production runs PostgreSQL 17.6 and
  PostgREST 14.5. Every database result here is PostgreSQL 16.15 with the
  official PostgREST 14.5 binary. Packaged 17.6 builds were not available
  through this environment's permitted tooling (the Ubuntu archive has 16;
  the PyPI binary package has 17.9–17.11, not 17.6), and unpacking a
  downloaded build was not permitted. The founder accepted this for PR #222.
- **SQL Editor execution model not observed directly.** The incident matches
  models C and E; the atomic file is safe under all five.
- **No historical snapshot.** OID and ACL equality across the 2026-12-13 run
  is not proven; the current values are verified.
- **Catalog vs HTTP.** Production verification is catalog-only; HTTP
  behaviour (prompt 409, one attempt) was tested locally.
