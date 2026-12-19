# Lifetime-coins board + best-streak board (leaderboard tabs) - SQL proposal

Status: **PROPOSED, NOT APPLIED.** Draft of 2026-12-19. Nothing here has run against production. An apply needs Zac's box on
the sha256 of `apply.sql` (see `SHA256SUMS.txt`), a fresh live preimage, and an independent review, per
`docs/ops/MAZER-SQL-CHANGE-PROCESS.md`. **Dependency: the streak-claim proposal
(`docs/ops/sql-proposals/mazer-streak-claim-20261219`) must be applied first**; this preflight refuses otherwise
(`MAZER_BOARDS_PREIMAGE_STREAK_NOT_APPLIED`).

## Why

Zac's picks (2026-12-18/19): boards live in TABS on the leaderboard sheet (pick B, layout C); the streak board ranks the
BEST-EVER streak; the coins board ranks LIFETIME coins (total earned, never reduced by spending); account-based only;
usernames are public; QA accounts are hidden exactly like the live Endless board. The client tabs ship behind
`?lab=boards` (default OFF) and show an error state until these two functions exist.

## What it creates (new objects only)

| Object | Shape |
| --- | --- |
| `mazer.mazer_leaderboard_coins_v1(p_limit integer default 50)` | top N by lifetime coins + the caller's own row |
| `mazer.mazer_leaderboard_streak_v1(p_limit integer default 50)` | top N by best-ever streak + the caller's own row |

Both: `language sql`, `STABLE`, SECURITY DEFINER, `search_path ''`, no DML (read-only, so no md5 guard), EXECUTE for
`authenticated` only (anon, public, service_role: nothing). N = `least(greatest(coalesce(p_limit, 50), 1), 100)`.

Answer: `{"rows": [{rank, username, value, isRequestingUser}] (rank asc), "self": null | {rank: int|null, value, hasUsername}}`.
Only a username, a rank and a number leave the server: never a user id, an address or a coin event.

## Sources: which number is authoritative

| Board | Source (exact) | Live? | Notes |
| --- | --- | --- | --- |
| Coins | `mazer.mazer_coin_events`, `sum(amount)` where `kind = 'grant'` | APPLIED 2026-12-12 (`supabase/migrations/20261212155959_mazer_coin_seen_sync_v1.sql`) | append-only, one row per collected coin, amount 1 |
| Streak | `mazer.mazer_streak_states.best_streak` | PROPOSED (streak-claim apply.sql:72, written at :157) | never goes down |

**Lifetime coins are split across three stores today** (independent review, 2026-12-19). Only the first is live:

1. `mazer_coin_events` grant rows: coins collected on boards. LIVE, and today the only account-bound coin store, so today it
   IS the whole lifetime total. This board counts it.
2. `mazer_daily_*` rows (`coins_finish/streak/rank`, daily-maze proposal 20261218): PROPOSED, not applied. Not counted.
3. `mazer_streak_states.claimed_coins_total` (daily claim): PROPOSED, not applied, and not in the spendable balance. Not counted.

Decision for the owner (flagged, not assumed): when 2 and 3 are applied, either (a) a `mazer_leaderboard_coins_v2` sums all
three stores, or (b) both pay through one ledger first and v1 keeps working unchanged. Recommendation: (b), one ledger is
the only shape where "lifetime" and "balance" cannot drift; (a) is the fallback if the ledger stays level-bound. Until then
the tab caption says "Coins collected, all time", which is exactly what v1 counts.

Spends (ECON-001, unsigned) will be rows of another `kind`; the `kind = 'grant'` filter keeps them out, so spending never
lowers a lifetime total (check 11).

## Ranking, ties, population

- Population = the live Endless board's (`mazer_leaderboard_page`): username set AND `not leaderboard_hidden` (QA and
  scripted accounts, MAZER-ACCT-044; the flag is operator-only behind `mazer_protect_leaderboard_hidden`). A zero total is
  not listed. The caller always gets `self` (rank null when not listed), like `mazer_leaderboard_self_rank`.
- Rank = `row_number()`: dense 1..N, no shared places, same as the live board.
- Coins tie-break: the newest counted grant's `created_at` asc (= the moment that total was reached), then `user_id`.
- Streak tie-break: the streak row's `created_at` asc (first recorded play), then `user_id`. **Gap:** the streak table keeps
  no "best reached on" day, so two players on best 7 are ordered by who started playing first, not who reached 7 first.
  Follow-up for the streak-claim lane (not edited here, it owns that file): add `best_streak_reached_day date` written when
  `best_streak` rises, before that proposal is applied; this board then orders by it with no answer-shape change.
- The board ranks BEST, never `current_streak`. `current_streak` is stale after a missed day (the row is only rewritten on a
  play); any future "current streak" board must treat a row as live only when `last_play_day >= today - 1` (UTC), as
  `mazer_streak_state_v1` does.

## Trust: a streak "play" is client-attested

`mazer_streak_play_v1` records a play when the signed-in client says one happened; the server does not see the level finish.
So the streak board ranks a client-attested number (one write per UTC day per account bounds the damage; a scripted client
can still keep a streak alive without playing). **Zac decision pending** on whether that is acceptable for a public board
or the play must be tied to a server-seen event (a progression write or a coin grant that day). This proposal does not
change the play rule; the client tab stays behind the default-off flag until that decision. The coins board has the same
trust level as the live coin sync (client-sent grants, amount 1, level-bound event ids, unique per account).

## Cost and locks

Coins sums the whole grant ledger per call (seq scan + hash aggregate). Fine at today's size; `preimage-absence.sql` reads
the row count. Follow-up if it grows: a per-account totals table maintained by the grant writer. Locks: CREATE FUNCTION +
GRANT only; `lock_timeout 3s`, `statement_timeout 15s`.

## Files

| File | Use |
| --- | --- |
| `apply.sql` | The change (one transaction; preflight refuses on a missing source or an existing function; postcondition aborts on unexpected access or shape) |
| `rollback.sql` | Drops both functions; never touches a table |
| `preimage-absence.sql` | Read-only, right before the apply (expected values in its header) |
| `postimage-readback.sql` | Read-only, after the apply; two `body_md5` values must equal the md5s below |
| `readback-after-rollback.sql` | Read-only, after a rollback (functions 0, coin_ledger true, streak_table true) |
| `scratch-test/pg17/*.sql` | Stubs, seed and `check.sql` (13 checks, one rolled-back transaction), psql-compatible |
| `scratch-test/pg17/run-pg17-pair.txt` | PG17 pair transcript |
| `scratch-test/pglite/run-pglite.cjs` + `run-pglite.txt` | In-memory run and its transcript |
| `scratch-test/make-sums.mjs` | Writes / `--check`s `SHA256SUMS.txt` and prints the two function-body md5 values |

## Evidence

Both engines load the REAL coin migration file and the REAL streak-claim `apply.sql` unchanged before this apply.

- pglite 0.5.13, 2026-12-19 (`scratch-test/pglite/run-pglite.txt`): apply; 13/13 checks (catalog shape, anon refused 42501,
  coins order + tie-break + own flag, streak order + tie-break, QA hidden on both boards with its own row unranked, no
  username, zero totals and missing rows, no caller, answer keys carry no user id, N bounds 1/50/100 and self rank beyond N,
  a future spend row not counted, hiding re-ranks densely, read-only row counts); second apply refused
  (`MAZER_BOARDS_PREIMAGE_FUNCTION_EXISTS`); rollback; read-back `{functions 0, coin_ledger true, streak_table true}`;
  clean re-apply; stored body md5 = file body md5.
- PostgreSQL 17.9 `scratch-pg.mjs pair`, 2026-12-19 (`scratch-test/pg17/run-pg17-pair.txt`, non-superuser runner, cluster
  stopped and destroyed after): apply clean, catalog changed, check passes (13 CHECK_PASS, 0 CHECK_FAILED in a separate
  clone), second apply refused by its guard, rollback clean, catalog after rollback equals the catalog before apply.
- Function body md5 (between `as $$` and `$$;`, LF): coins `97064c722154fa7db0761a2580b7ef6a`, streak
  `10d46795fcaf0d18dd7ee26f392d6029`. File sha256 values: `SHA256SUMS.txt`.
- NOT done: the live preimage pack, the independent review of this file. No live database was read.

## Apply order (coordinator, after Zac's box)

1. Streak-claim proposal applied and read back first.
2. Fresh live preimage pack plus `preimage-absence.sql`.
3. Run `apply.sql` through the wrapper.
4. `postimage-readback.sql`; compare the two md5 values with this README. Any difference: stop and report.
5. Keep `rollback.sql` and `readback-after-rollback.sql` ready. Rollback deletes no data.
