# Level star ratings account sync (stars preview) - SQL proposal

Status: **APPLIED to production on 2026-12-19 (20:44 ET)**, readback matches (live function body md5 `ebfa3e5c`). `apply.sql`
sha256 `f31847f9f14c617ecc4dfb7d1b8a5d0fecd5d6c09b70fc7dad54c3d285fc1c2c` (see `SHA256SUMS.txt`). The table was empty after the
apply and `mazer.mazer_level_stars_sync_v1` exists; whether PostgREST exposes the function to the client is **UNVERIFIED**
(until it does, the client sees PGRST202, stops syncing for the session and keeps the device copy). Draft of 2026-12-18, applied
under the owner box and review in `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`. The files below are the reviewed proposal and stay unchanged.

## Why

Level stars (on for everyone since the 2026-12-19 default flip; `?stars=off` hides them) keep each level's best result on the device in
`mazer.stars.v1:<scope>` (`src/legacy-runtime/legacyLevelStarsStore.ts`). Signed-in players should see the same stars on
every device, so the client (`src/legacy-runtime/legacyLevelStarsSync.ts`) pushes better local results to, and pulls the
account's results from, `mazer.mazer_level_stars_sync_v1`. If the function is missing or not exposed the client sees "function does not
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
a better-looking result for its own account (no other account is reachable).

**Not in v1, stated plainly:** there is no server-side rate limit and no per-account row cap. The client throttles itself (one call per
20 s, `LEVEL_STARS_SYNC_MIN_INTERVAL_MS`), but a modified client can call as often as the platform allows. The table is bounded only by
`level` 1..100000 per account, i.e. at most 100000 small rows per account; the answer lists them all (see the size note below). `par` is
set by the client; the server checks only that `stars` matches the Balanced rule for the `(bestMoves, par)` it is given.
The client sends only records that already match that rule (`levelStarsAheadOf` in `legacyLevelStarsSync.ts`): one mismatching stored
record used to make the whole call fail with 22023, so it is now skipped locally and never sent.

**Rollback with rows keeps the table.** `rollback.sql` drops the function always, but the table only when it is empty. With player rows
present it raises the notice `MAZER_STARS_ROLLBACK_KEPT_TABLE rows=N` and keeps the table and every row (data kept on purpose). The
catalog afterwards is therefore NOT equal to the preimage (the table remains, RLS on, no client privilege, no function), and a
re-apply is refused by the `MAZER_STARS_PREIMAGE_TABLE_EXISTS` preflight until the owner deals with the kept table (empty it, or
rename it) - by design, never an automatic delete. After a rollback of an EMPTY table the catalog equals the preimage (pair run below). The answer lists every level of the account;
at ~45 bytes per level that is ~45 KB at 1000 levels, fine for v1, a paged v2 if it ever matters. A rule change needs a v2
function (v1 refuses a mismatching `stars`).

## Files

| File | Use |
| --- | --- |
| `apply.sql` | The change (one transaction, preflight refuses if anything exists, postcondition aborts on unexpected access) |
| `rollback.sql` | Drops the function; drops the table only when empty, else keeps it and raises `MAZER_STARS_ROLLBACK_KEPT_TABLE` |
| `preimage-absence.sql` | Read-only, right before the apply (expected values in its header) |
| `postimage-readback.sql` | Read-only, after the apply; `body_md5` must equal the md5 below. The read-only wrapper/screen REFUSES this file (its privilege-list literals contain write words); keep it for the record |
| `postimage-readback-wrapper-safe.sql` | Same facts via `aclexplode(relacl)`, plus columns, primary key, foreign key and check constraints; screens clean (`sql-screen.mjs`: no danger word, one statement). Use this one live |
| `readback-after-rollback.sql` | Read-only, after a rollback |
| `scratch-test/pg17/*.sql` | Stubs, seed and `check.sql` (9 checks), psql-compatible |
| `scratch-test/pg17/pg17-extra.mjs` + `run-pg17-extra.txt` | PG17 lifecycle, read-back twin comparison, rollback-keeps-rows driver and its transcript (127.0.0.1 only, refuses live ports) |
| `scratch-test/pg17/run-pg17-pair.txt` | Transcript of `scripts/db-scratch/scratch-pg.mjs pair` |
| `scratch-test/pglite/run-pglite.cjs` + `run-pglite.txt` | In-memory run and its transcript |
| `scratch-test/make-sums.mjs` | Writes / `--check`s `SHA256SUMS.txt` and prints the function-body md5 |

## Evidence so far

- pglite run 2026-12-18 (`scratch-test/pglite/run-pglite.txt`): apply, 9/9 checks, second apply refused by preflight,
  rollback of an empty table drops everything, rollback with a row keeps the table (read-back true, 1, 0), clean re-apply,
  postimage read-back as expected, stored body md5 = file body md5 `ebfa3e5cef615d644f5ac417e55467e0`.
- PG17.9 run 2026-12-19, throwaway local cluster on 127.0.0.1:55471 (scratch-pg.mjs; the runner `postgres` is NOT a superuser and not a
  member of `supabase_auth_admin`; `auth.users` is a stub). Both transcripts start with `### tested_file=... sha256=...` headers for the exact
  `apply.sql` / `rollback.sql` bytes (hashes above).
  - `scratch-test/pg17/run-pg17-pair.txt` (`scratch-pg.mjs pair --reapply`): apply clean, catalog changed, `check.sql` passes (9 checks), second
    apply refused by its own preflight, rollback clean, **catalog after rollback equals the catalog before the apply** (empty table).
  - `scratch-test/pg17/run-pg17-extra.txt` (27 PASS): runner is a non-superuser; both read-backs agree (function, body md5
    `ebfa3e5cef615d644f5ac417e55467e0`, grants, RLS, 0 policies, 0 rows); the twin also shows 7 columns, primary key `(user_id, level)`, FK to
    `auth.users(id)` on delete cascade, 4 check constraints; rollback **with 2 rows present** keeps the table and every row byte-identical
    (`readback-after-rollback` = `t|2|0`, no client privilege, RLS on), is idempotent, and a re-apply over the kept table is refused by
    `MAZER_STARS_PREIMAGE_TABLE_EXISTS`; after the owner empties it the rollback drops it and a clean re-apply reproduces the md5.
- pglite is a superuser runner, so it stays a second engine; PG17 is the authoritative scratch result.
- Still to do at apply time (coordinator): the live preimage pack and the independent re-review.

## Apply order (coordinator, after Zac's box)

1. Generic preimage pack (`scripts/db-scratch/run-preimage-pack.ps1 -IncludeVolatile`) + `preimage-absence.sql`: every value as expected.
2. `node scratch-test/make-sums.mjs --check` on the exact commit (a vitest pin, `tests/reset/mazer-level-stars-sql.test.ts`, compares the list to the folder); the box names the `apply.sql` sha256.
3. Apply in a low-traffic window; then `postimage-readback-wrapper-safe.sql` (md5 match).
4. Rollback if needed: `rollback.sql`, then `readback-after-rollback.sql`.
