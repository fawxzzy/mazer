# Level star ratings account sync (stars preview) - SQL proposal

Status: **PROPOSED, NOT APPLIED.** Draft of 2026-12-18. Nothing here has run against production. An apply needs Zac's box on
the sha256 of `apply.sql` (see `SHA256SUMS.txt`), a fresh live preimage, and an independent review, per
`docs/ops/MAZER-SQL-CHANGE-PROCESS.md`.

## Why

The stars preview (`?stars=on`, build default off) keeps each level's best result on the device in
`mazer.stars.v1:<scope>` (`src/legacy-runtime/legacyLevelStarsStore.ts`). Signed-in players should see the same stars on
every device, so the client (`src/legacy-runtime/legacyLevelStarsSync.ts`) pushes better local results to, and pulls the
account's results from, `mazer.mazer_level_stars_sync_v1`. Until this SQL is applied the client sees "function does not
exist" (PGRST202 / 42883), stops syncing for the session and keeps the device copy: nothing breaks.

## What it creates (new objects only)

| Object | Shape |
| --- | --- |
| `mazer.mazer_level_stars` | pk `(user_id, level)`, FK `auth.users` on delete cascade; `level` 1..100000, `stars` 1..3, `best_moves` 1..1000000, `par` 1..1000000; RLS on, no policy; no client privilege; `service_role` SELECT only |
| `mazer.mazer_level_stars_sync_v1(p_expected_user_id uuid, p_levels jsonb)` | SECURITY DEFINER, `search_path ''`, `lock_timeout 3s`; EXECUTE for `authenticated` only |

Contract:

- 28000 when `auth.uid()` is null or differs from `p_expected_user_id` (same as the coin/seen/mail sync).
- 22023, nothing written, payload never echoed: not an array, > 200 items, > 16384 bytes, an item that is not
  `{level, stars, bestMoves, par}` with whole numbers in range, or `stars` that does not match the Balanced rule for
  `(bestMoves, par)` (3 when `bestMoves <= par + ceil(par/10)`, 2 when `bestMoves <= ceil(1.5 * par)`, else 1). One bad item
  refuses the whole call.
- Upsert only when strictly better: more stars, then fewer moves, then lower par (the client's `isLevelStarRecordBetter`).
  Duplicates of one level in a call collapse to their best. `[]` is a pure pull and writes nothing.
- Answer: `{ "levels": [{level, stars, bestMoves, par}, ...] (level order), "total": <sum of stars> }`.

Limits stated plainly: `par` is planned by the client and cannot be checked by the server, so a modified client can store
a better-looking result for its own account (no other account is reachable). The answer lists every level of the account;
at ~45 bytes per level that is ~45 KB at 1000 levels, fine for v1, a paged v2 if it ever matters. A rule change needs a v2
function (v1 refuses a mismatching `stars`).

## Files

| File | Use |
| --- | --- |
| `apply.sql` | The change (one transaction, preflight refuses if anything exists, postcondition aborts on unexpected access) |
| `rollback.sql` | Drops the function; drops the table only when empty, else keeps it and raises `MAZER_STARS_ROLLBACK_KEPT_TABLE` |
| `preimage-absence.sql` | Read-only, right before the apply (expected values in its header) |
| `postimage-readback.sql` | Read-only, after the apply; `body_md5` must equal the md5 below |
| `readback-after-rollback.sql` | Read-only, after a rollback |
| `scratch-test/pg17/*.sql` | Stubs, seed and `check.sql` (9 checks), psql-compatible |
| `scratch-test/pglite/run-pglite.cjs` + `run-pglite.txt` | In-memory run and its transcript |
| `scratch-test/make-sums.mjs` | Writes / `--check`s `SHA256SUMS.txt` and prints the function-body md5 |

## Evidence so far

- pglite run 2026-12-18 (`scratch-test/pglite/run-pglite.txt`): apply, 9/9 checks, second apply refused by preflight,
  rollback of an empty table drops everything, rollback with a row keeps the table (read-back true, 1, 0), clean re-apply,
  postimage read-back as expected, stored body md5 = file body md5 `ebfa3e5cef615d644f5ac417e55467e0`.
- NOT done yet: the PG17 `scratch-pg.mjs pair` run (non-superuser runner, real clone, lock measurements), the live
  preimage pack, the independent review. pglite's runner is a superuser, so it is a second engine, not the authoritative one.

## Apply order (coordinator, after Zac's box)

1. Generic preimage pack (`scripts/db-scratch/run-preimage-pack.ps1 -IncludeVolatile`) + `preimage-absence.sql`: every value as expected.
2. `node scratch-test/make-sums.mjs --check` on the exact commit; the box names the `apply.sql` sha256.
3. Apply in a low-traffic window; then `postimage-readback.sql` (md5 match).
4. Rollback if needed: `rollback.sql`, then `readback-after-rollback.sql`.
