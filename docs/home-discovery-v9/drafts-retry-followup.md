# Home Discovery drafts: retryable conflict SQLSTATE (follow-up note)

**Status: resolved (2026-12-13).** Reconciled from the documentation branch
`claude/hotfix-preflight-docs-1797105038` (commit `caee4d4`, preserved
unchanged). The fix is PR #222 and its atomic successor. Corrected bodies
are in Production, verified by read-only catalog checks. Full record:
`docs/home-discovery-v9/drafts-conflict-hotfix.md`.

Corrections to the original note:
- The D1 hotfix doc first said "eight" raises. There are **seven**; the
  eighth match was a comment.
- The note's proposed fix restated the grants. The shipped migration
  re-states **no** grant: `CREATE OR REPLACE` keeps them, and verification
  compares the full ACL (including `service_role`).
- The note's local evidence used PostgREST 12.2.3. The fix was also tested
  with PostgREST 14.5, the Production version, on PostgreSQL 16.15 (not
  17.6).
- Fingerprints are compared after normalising CRLF to LF only (see below).
  The raw md5s first reported from Production differed only because of CRLF
  line endings.

## Defect (as found)

PostgREST treats SQLSTATE `40001` (serialization_failure) as transient and
retries the whole request transaction with no limit.
`supabase/migrations/2026-12-09-home-discovery-drafts.sql` used `40001` for
deterministic optimistic-concurrency conflicts. A stale request therefore
never answered, kept one pooled connection busy, and rolled back a
transaction on each attempt.

## The seven raises (2026-12-09 file, line numbers)

| RPC | Line | Message | Condition |
|---|---|---|---|
| `save_home_discovery_draft(uuid, integer, jsonb)` | 169 | `home_discovery_draft_conflict` | expected revision ≠ 0 but no draft row |
| | 177 | `home_discovery_draft_conflict` | insert hit `unique_violation` (concurrent first save) |
| | 181 | `home_discovery_draft_conflict` | expected revision ≠ stored revision |
| `confirm_home_discovery_draft(uuid, integer, uuid, jsonb, jsonb, jsonb)` | 262 | `home_discovery_draft_conflict` | draft already confirmed by another confirmation |
| | 265 | `home_discovery_draft_conflict` | draft revision mismatch |
| | 274 | `home_discovery_priorities_changed` | confirmed priorities changed since the draft began |
| | 286 | `home_discovery_priorities_changed` | first confirmed row saved concurrently (`unique_violation`) |

All seven now raise `PT409` (HTTP 409). No public function contains the
literal `'40001'` in Production (founder-verified).

## Exposure (as it was)

- **Privileges:** `EXECUTE` for `authenticated` and `service_role`; not for
  `anon` or `PUBLIC`.
- **Through the app:** reachable only with Home Discovery V9 on (it is off).
- **Directly:** reachable by any signed-in user, whatever the flag, calling
  the RPC on their own search with a stale revision.
- This exposure is closed now that the corrected bodies are in Production.

## Normalised fingerprints

`md5(replace(prosrc, E'\r\n', E'\n'))`; normalise nothing else.

| | before (2026-12-09) | after (corrected) |
|---|---|---|
| save | `1d5b278c62778c37c99805cb88871a09` | `80c6f91a26e23eb1320c3ab8bd9d1d61` |
| confirm | `7f5ee3c23be300bf4f238aee8b672003` | `71d769599157a3482bfb3f8a32080835` |
