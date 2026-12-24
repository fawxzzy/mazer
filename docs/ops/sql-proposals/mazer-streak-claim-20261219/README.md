# Play streak + daily coin claim, account sync (streak lab) - SQL proposal

Status: **APPLIED to production on 2026-12-19 at 21:14 ET (2026-12-20 02:14Z).** `apply.sql` sha256
`b315e9a5815aad59c386ecdf7097889b93aafc91f3c2bb3293aa2d02f5459cae` (unchanged; see `SHA256SUMS.txt`). Post-apply readback
matched: the 4 function-body md5s agree and the new table is empty. Rollback: `rollback.sql`, then
`readback-after-rollback.sql`. The client that calls these functions is the streak wiring (build default on, branch
`claude/streak-wiring-20261219`); no signed-in production call has been verified yet, and the client still shows no badge
when a function is missing. Leaderboards are NOT part of this change: nothing here is readable across accounts. The sections
below are the original proposal text and are kept as written.

## Why

The streak lab (`?lab=streak`, build default off; Zac's picks 2026-12-18: Star spark symbol, tap-to-claim coin) shows sample
data only. Streak days and the daily claim are account data, never device data, so a server has to own them before the lab
can show real numbers. Until this SQL is applied nothing calls these functions; the lab keeps its sample state.

## What it creates (new objects only)

| Object | Shape |
| --- | --- |
| `mazer.mazer_streak_states` | pk `user_id`, FK `auth.users` on delete cascade; `current_streak`, `best_streak` 1..100000, `last_play_day`, `last_claim_day` (UTC dates), `claimed_coins_total`; RLS on, no policy; no client privilege; `service_role` SELECT only |
| `mazer.mazer_streak_state_v1(p_expected_user_id)` | pure read, writes nothing |
| `mazer.mazer_streak_play_v1(p_expected_user_id)` | records "played today", idempotent per UTC day, rolls the streak |
| `mazer.mazer_streak_claim_v1(p_expected_user_id)` | pays 3 coins once per UTC day, only after a play today |
| `mazer.mazer_streak_state_build_v1(p_user_id, p_today)` | internal answer builder, executable by nobody but the owner |

The three client functions are SECURITY DEFINER, `search_path ''`, `lock_timeout 3s`, EXECUTE for `authenticated` only, and
return 28000 when `auth.uid()` is null or differs from `p_expected_user_id` (same contract as coin/seen/mail/stars sync).

Answer (all three): `{today, currentStreak, bestStreak, lastPlayDay, lastClaimDay, playedToday, claimable, claimCoins,
claimedCoinsTotal}`; claim adds `status`: `claimed | already_claimed | not_played`.

Rules: days are server UTC dates. First play or a gap of more than a day: streak 1; the day after: +1; same day: nothing
changes. The read shows `currentStreak` 0 when a full day was missed (no write). `bestStreak` never goes down.

## Decisions for the owner (flagged, not assumed)

1. **Claim needs a play today.** The claim becomes available after the first level played that UTC day. The lab sample shows
   it from the start; say if the claim should be open on the first menu visit instead (one line in `claim_v1`).
2. **Flat 3 coins** (the lab's `+3`). A growing amount per tier is a v2 function.
3. **The coin balance is not wired.** The coin ledger's event ids are level-bound, so paying through it means replacing a
   live function (md5 guard, own proposal). Here the claim is recorded in `claimed_coins_total` only.
4. UTC midnight is the day boundary for everyone (a player far from UTC sees the day roll mid-afternoon or mid-night).

## Files

| File | Use |
| --- | --- |
| `apply.sql` | The change (one transaction, preflight refuses if anything exists, postcondition aborts on unexpected access) |
| `rollback.sql` | Drops the four functions; drops the table only when empty, else keeps it and raises `MAZER_STREAK_ROLLBACK_KEPT_TABLE` |
| `preimage-absence.sql` | Read-only, right before the apply (expected values in its header) |
| `postimage-readback.sql` | Read-only, after the apply, ONE wrapper-safe statement (no danger word in any literal; table ACL read with `aclexplode`): four rows, each with `body_md5` (must equal the md5s below), privileges, columns, cascade FK and schema USAGE. Checked in CI by `tests/core/db-scratch/proposal-readbacks-wrapper-safe.test.mjs` |
| `readback-after-rollback.sql` | Read-only, after a rollback |
| `scratch-test/pg17/*.sql` | Stubs, seed and `check.sql` (10 checks), psql-compatible |
| `scratch-test/pglite/run-pglite.cjs` + `run-pglite.txt` | In-memory run and its transcript |
| `scratch-test/make-sums.mjs` | Writes / `--check`s `SHA256SUMS.txt` and prints the four function-body md5 values |

## Evidence so far

- pglite run 2026-12-19 (`scratch-test/pglite/run-pglite.txt`): apply, 10/10 checks (catalog shape, account binding, empty
  read writes nothing, play idempotent, next day / gap / dead streak, claim once per day and refused before a play, account
  isolation, client roles denied, cascade), second apply refused by preflight, rollback of an empty table drops everything,
  rollback with a row keeps the table (read-back true, 1, 0), clean re-apply, stored body md5 values equal the file bodies:
  build `7c106af9f8016cc3ea77639f92ca1d76`, state `52363f05a29033185eff0d44da03386d`, play
  `038e4e7680d96194204d81535eefa06d`, claim `03e81eec77c827f4a94d951bb759f551`.
- PG17 runs (#871): `scratch-test/pg17/run-pg17-pair.txt` (the `scratch-pg.mjs pair` run, non-superuser runner on a real
  clone) and `scratch-test/pg17/run-pg17-extra.txt` (driver `pg17-extra.mjs`, extra and concurrency cases). Two
  simultaneous claims are serialised by the row lock; read the transcripts for the exact cases.
- Independent review of the SQL: PASS (2026-12-19). This section's doc fixes came from it.
- NOT done yet: lock measurements on `auth.users` (the cascade FK adds a lock on it at apply time) and the live preimage
  pack.

## Rollback order with the boards proposal

If `mazer-boards-20261219` is applied too, roll back boards BEFORE this rollback: its coins board reads
`mazer_streak_states.claimed_coins_total`, so dropping the table first makes the board fail with 42P01 (relation missing).
`rollback.sql` is unchanged by this note.

## Known limit: play is taken on the client's word

`mazer_streak_play_v1` records a play when the signed-in client says it played; the server cannot verify a real game. A
signed-in script can therefore claim 3 coins per day per account. Harmless while the coins are not spendable; it matters
once they are wired to a balance or to the boards Coins total.

## Apply order (coordinator, after Zac's box)

1. Fresh live preimage pack plus `preimage-absence.sql` (all expected values in its header).
2. Run `apply.sql` through the wrapper in a low-traffic window after a waiting-locks read.
3. `postimage-readback.sql` (one statement, four rows, passes the wrapper's read-only screen); compare the four `body_md5` values with this README and the other columns with the header expectation. Any difference: stop and report.
4. Keep `rollback.sql` and `readback-after-rollback.sql` ready. Rollback never deletes player rows.
