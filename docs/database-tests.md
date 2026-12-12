# Real-Postgres authorization tests

Most of FLH's tests check source text. That cannot catch a SQL function that
is syntactically fine but fails at runtime, or an RLS policy that behaves
differently from what its text suggests. The database tests build a throwaway
Postgres from the repository's own SQL and run the real data-layer functions
(`src/lib/supabase/*.js`) as real signed-in users.

They found, on first run:

* every invitation acceptance failing with 42702 (`2026-10-07-invitation-acceptance-conflict-targets.sql`);
* co-buyer Compare Match disagreeing with the co-buyer's own Match (`2026-10-07-cobuyer-compare-garage-parity.sql`);
* `schema.sql` ending inside an open transaction, so a fresh `psql` install silently rolled back the Realtor-started-searches block.
* Realtors deleting (and, after removal, still reading) homes buyers had accepted from their suggestions; buyers unable to delete those homes or homes a departed co-buyer added; a removed Realtor's pending suggestions staying acceptable (and reappearing on re-invite); departed co-buyers keeping homes they had added (`2026-10-12-realtor-access-and-home-ownership.sql`, `test/realtor-security-db.test.js`).

## Running them

They are opt-in and skip (with a reason) unless `FLH_TEST_PGHOST` is set.
Any PostgreSQL 15+ superuser works. A throwaway local cluster:

```bash
# once (as a non-root user, e.g. `su postgres`):
initdb -D ~/flh-test/data -A trust
pg_ctl -D ~/flh-test/data -o "-k $HOME/flh-test -p 54329 -c listen_addresses=" -l ~/flh-test/log start

# each run:
FLH_TEST_PGHOST=$HOME/flh-test FLH_TEST_PGPORT=54329 npm test
```

| Variable | Meaning | Default |
|---|---|---|
| `FLH_TEST_PGHOST` | Socket directory or host. Enables the tests. | unset (skip) |
| `FLH_TEST_PGPORT` | Port | psql default |
| `FLH_TEST_PGUSER` | Superuser | `postgres` |
| `FLH_TEST_PGDATABASE` | Maintenance DB used to create/drop test DBs | `postgres` |
| `FLH_TEST_POSTGREST_BIN` | A PostgREST binary (tested with 12.2.3). Enables `test/touring-d2-postgrest-db.test.js`, which puts a real PostgREST in front of the test database and drives it with `@supabase/postgrest-js` and signed JWTs. Needs `FLH_TEST_PGHOST` reachable over TCP without a password for a new `authenticator` role. | unset (skip) |
| `FLH_TEST_POSTGREST_RETRY_PROBE` | With the PostgREST audit: also run the probe that reproduces the unbounded `40001` retry (leaves that PostgREST spinning until the file ends). | unset (skip) |

Each test file creates its own `flh_test_<pid>_<time>` database and drops it.

## How it works

`test/support/supabaseDb.mjs`:

1. Installs a minimal Supabase shim: `anon` / `authenticated` /
   `service_role` roles, `auth.users`, and `auth.uid()` reading
   `request.jwt.claim.sub`, the same claim Supabase sets; plus
   `storage.buckets` / `storage.objects` (RLS on), the part of Supabase
   Storage its policies run against.
2. Runs `supabase/schema.sql`, then `POST_SNAPSHOT_MIGRATIONS`: the
   migrations `schema.sql` does not yet contain, in production order.
3. Provides `clientFor(userId)`, a Supabase-shaped client
   (`from().select/insert/update/upsert/delete/eq/in/order/single/maybeSingle`,
   `rpc()`, and `storage.from(bucket).upload/remove/createSignedUrls`). It executes each call through `psql` inside
   `set local role authenticated` with that user's id as the JWT subject.
   RLS, column grants, triggers and SECURITY DEFINER functions all apply as
   they do in production. Errors carry the Postgres SQLSTATE as `code`, as
   supabase-js reports them. A to-one embed such as
   `realtor_suggestions … homes(id,address)` runs the way PostgREST runs it:
   the embedded table is aliased `homes_1` (so a missing column fails as
   `42703 column homes_1.<column> does not exist`), it is read under the
   caller's RLS, and the foreign key is assumed to be `<table minus s>_id`.
   Storage calls behave as Supabase Storage (storage-api v1.25.7) does
   against Postgres, as observed in the floor-plans Stage A run: an upload is
   a pre-check `insert` into `storage.objects` as the caller that is rolled
   back (refused if a policy says no, 403), then — after the file is written —
   the real `insert` as Storage's admin role, which RLS does not apply to.
   `preauthorizeUpload` / `completeUpload` expose the two stages so tests can
   interleave them. A remove silently skips objects the caller may not see or
   delete, and a signed URL is issued only for an object the caller may
   `select`. Bucket size (413) and MIME (400) limits come from
   `storage.buckets`.
4. Provides `admin(sql)` for fixtures and for checking ground truth
   independently of what RLS shows a caller.

`test/support/aliasHooks.mjs` maps the Next.js `@/` import alias so
application modules can be imported unmodified.

No npm dependency is involved: only the `psql` binary.

## Maintaining it

When a migration lands without a matching `schema.sql` update, append it to
`POST_SNAPSHOT_MIGRATIONS`. If it changes a function's return type that
`schema.sql` still defines the old way, add a `{ sql: 'drop function …' }` step
before it. That is already needed for `resolve_collaborator_search_context`.

## Limits

The shim is not GoTrue: there are no sessions, refresh tokens, email
confirmation, or Storage API server. The tests cover authorization and SQL
behavior (including `storage.objects` policies), not authentication flows,
HTTP/PostgREST serialization, or Storage's own HTTP endpoints.

## Full-stack browser QA on the same database

`scripts/qa/supabase-standin.mjs` serves the slice of the Supabase HTTP API
the app uses (auth, PostgREST, RPC, Storage) on top of this harness, so the
real Next.js app can run in a browser against real Postgres: RLS, column
grants, triggers and constraints all apply. Development only. See
`scripts/qa/home-overlay-e2e.mjs` and `docs/home-overlay-phase-2.md`.
