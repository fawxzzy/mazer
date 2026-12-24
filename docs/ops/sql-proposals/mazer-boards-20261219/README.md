# Coins, streak and level boards (leaderboard tabs) - SQL proposal - APPLIED 2026-12-24

**Status: APPLIED to production 2026-12-24 01:02 ET** (write log: `apply.sql` sha256
`09e997ce1695ec3842f4588648afd67cb3c4a859c470f9c804c91af0c18ee811`, exit 0). Readback (2026-12-24, read-only wrapper):
the 3 leaderboard function body md5s equal this folder's. Rollback: `rollback.sql` sha256
`4067b20cc519d238a40232eaedf49cc1aae6f7cedba6e3657629fe4b52c9c5a5`. The status paragraph below is the pre-apply
proposal, kept as reviewed.

Status: **PROPOSED, NOT APPLIED.** Round 3 of 2026-12-19 (Zac's decisions of 2026-12-19). Nothing here has run against
production. An apply needs Zac's box on the sha256 of `apply.sql` (below and in `SHA256SUMS.txt`), a fresh live
preimage, and an independent review, per `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`.

**Dependencies (the preflight refuses otherwise):** the streak-claim proposal
(`docs/ops/sql-proposals/mazer-streak-claim-20261219`, `MAZER_BOARDS_PREIMAGE_STREAK_NOT_APPLIED`) and the daily-maze
proposal (`docs/ops/sql-proposals/mazer-daily-maze-20261220-v3`, `MAZER_BOARDS_PREIMAGE_DAILY_NOT_APPLIED`) must be applied
first. Apply order: coin ledger (live since 2026-12-12) -> streak-claim -> daily-maze -> this boards proposal.

## Why

Zac's picks (2026-12-18/19): boards live in TABS on the leaderboard sheet (pick B, layout C): Level, Streak, Coins;
account-based only; usernames are public; QA accounts are hidden exactly like the live Endless board. The client tabs are live
(build default ON, `?lab=off` switches them off) but each tab appears ONLY after its function answers a one-row probe:
until this SQL is applied the sheet stays the old Level-only sheet, with no tabs and no error. Applying this file is what
turns the Streak and Coins tabs on, with no client change.

The two tab notes (the same sentences the client shows under the tab and in the Help list; pinned across all three places in
`tests/legacy-runtime/legacyLeaderboardBoardsWording.test.ts`):

- Coins: "Counts every coin you have ever earned. Spending coins never lowers it."
- Streak: "Your longest run of daily mazes finished on back-to-back days, shown in days."

## Decisions

Zac 2026-12-19: "ties share a rank on every board" (daily, level, streak, coins). The three choices below were delegated
("go with your recommendation"); each names the reason and the alternative it beat.

| # | Decision | Reason | Rejected alternative (why it loses) |
| --- | --- | --- | --- |
| 1 | **Ties share a rank, competition style 1, 2, 2, 4** (`rank()`), on all three boards here and on the daily board | Zac's call. Equal value = equal place; the next place counts the players ahead (standard sports ranking) | `row_number()` (round 2): two equal players got different places by a hidden key. `dense_rank()` (1, 2, 2, 3): understates how many are ahead |
| 2 | **Streak = best streak of SERVER-VERIFIED daily-maze finishes** (`max(mazer_daily_attempts.streak)` over status `finished`) | The daily streak is computed by `mazer_daily_record_v1` from the previous day's stored, replay-verified finish; the client sends no counter, so a public board cannot be farmed by a scripted client | `mazer_streak_states.best_streak` (round 2): a **client-attested** play streak (`mazer_streak_play_v1` records a play when the client says so). Kept for the streak claim, never ranked |
| 3 | **Lifetime coins = every coin EARNED**: grant rows + daily coins (finish + streak + rank) + `claimed_coins_total`; never reduced by spending | Every amount is set by the server (grant amount 1 by a check constraint, one per coin id; daily coins written only by the daily functions on a verified finish; a claim is a server constant once per UTC day), so the client cannot inflate it | (a) grants only (round 2): understates the total once the daily and claim stores exist. (b) one ledger first: right long-term, but it is a write-path migration of two unapplied proposals; this board needs no change when that happens if the stores stay additive |
| 4 | **Order inside a tie** (display only, never splits the rank): streak = the FIRST day that best streak was reached asc (got there first), then `user_id`; level = `level_reached_at` asc nulls last (the live board's own key), then `user_id`; coins = username (`collate "C"`), then `user_id` | "Got there first" is the fairest visible tie order; coins has no shared "reached at" across three stores, so no invented precision | Latest day / `created_at` of the streak row (round 2: first play, not first time at that streak) |

Known edge (also on the daily board): the list is cut at N rows, so a tie that straddles row N shows only the first rows
of that tie; every player of it still gets the shared rank in `self`.

## What it creates (new objects only)

| Object | Shape |
| --- | --- |
| `mazer.mazer_leaderboard_coins_v1(p_limit integer default 50)` | top N by lifetime coins earned + the caller's own row |
| `mazer.mazer_leaderboard_streak_v1(p_limit integer default 50)` | top N by best server-verified daily streak + the caller's own row |
| `mazer.mazer_leaderboard_level_v1(p_limit integer default 50)` | top N by highest Endless level (shared ranks) + the caller's own row |

All three: `language sql`, `STABLE`, SECURITY DEFINER, `search_path ''`, no DML (read-only, so no md5 guard), EXECUTE for
`authenticated` only (anon, public, service_role: nothing). N = `least(greatest(coalesce(p_limit, 50), 1), 100)`.

Answer: `{"rows": [{rank, username, value, isRequestingUser}] (display order; ranks can repeat), "self": null | {rank:
int|null, value, hasUsername}}`. Only a username, a rank and a number leave the server: never a user id, an address, a
coin event or a day.

## Sources: which number is authoritative

| Board | Source (exact) | Live? |
| --- | --- | --- |
| Coins | `mazer_coin_events` `amount` where `kind = 'grant'` + `mazer_daily_attempts` `coins_finish + coins_streak + coins_rank` + `mazer_streak_states.claimed_coins_total` | ledger APPLIED 2026-12-12; daily + claim PROPOSED |
| Streak | `max(mazer_daily_attempts.streak)` where `status = 'finished'`, first day reached | PROPOSED (daily-maze) |
| Level | `mazer_progression_states.player_level` where `mode = 'endless'`, ties by `level_reached_at` | LIVE table (the live Endless board's number) |

Spends (ECON-001, unsigned) will be rows of another `kind`; the `kind = 'grant'` filter keeps them out (check 13).
The client-attested play streak (`mazer_streak_states.best_streak` / `current_streak`, written by `mazer_streak_play_v1`)
is not read by any board. Any future "current streak" board must treat a row as live only when
`last_play_day >= today - 1` (UTC), as `mazer_streak_state_v1` does.

The live Endless board (`mazer_leaderboard_page` / `_self_rank`, last defined in
`supabase/migrations/20260828170000_mazer_leaderboard_game_mode.sql`) is NOT touched and still splits ties with `row_number()`.
`mazer_leaderboard_level_v1` is the shared-rank version for the Level tab (TS follow-up 1). Changing the live board is a
body replacement that needs a live md5 pin: its own proposal (follow-up).

## Population

Username set AND `not leaderboard_hidden` (QA and scripted accounts, MAZER-ACCT-044; the flag is operator-only behind
`mazer_protect_leaderboard_hidden`). A zero coins total or no daily finish is not listed. The caller always gets `self`
(rank null when not listed, the real value still shown), like `mazer_leaderboard_self_rank`.

## Cost and locks

Coins and streak aggregate their whole source tables per call (seq scan + hash aggregate). Fine at today's size;
`preimage-absence.sql` reads the row counts. Follow-up if they grow: a per-account totals table maintained by the writers.
Locks: CREATE FUNCTION + GRANT only; `lock_timeout 3s`, `statement_timeout 15s`.

## Files

| File | Use |
| --- | --- |
| `apply.sql` | The change (one transaction; preflight refuses on a missing source or an existing function; postcondition aborts on unexpected access or shape) |
| `rollback.sql` | Drops the three functions; never touches a table |
| `preimage-absence.sql` | Read-only, right before the apply (expected values in its header) |
| `postimage-readback.sql` | Read-only, after the apply; three `body_md5` values must equal the md5s below |
| `readback-after-rollback.sql` | Read-only, after a rollback (functions 0, all four source tables present) |
| `scratch-test/pg17/*.sql` | Stubs, seed and `check.sql` (16 checks, one rolled-back transaction), psql-compatible |
| `scratch-test/pg17/run-pg17.mjs` | Reruns the PG17 evidence on a NEW scratch cluster; writes `run-pg17-pair.txt` and `run-pg17-mutants.txt` with `### tested_file=` sha256 headers |
| `scratch-test/pglite/run-pglite.cjs` + `run-pglite.txt` | In-memory run and its transcript |
| `scratch-test/make-sums.mjs` | Writes / `--check`s `SHA256SUMS.txt` and prints the three function-body md5 values |

## Hashes

- apply.sql `09e997ce1695ec3842f4588648afd67cb3c4a859c470f9c804c91af0c18ee811` (round 3).
- rollback.sql `4067b20cc519d238a40232eaedf49cc1aae6f7cedba6e3657629fe4b52c9c5a5`: **CHANGED** from round 2 (it now also drops `mazer_leaderboard_level_v1`).
- Function body md5 (between `as $$` and `$$;`, LF): coins `07d7f9a972ef4fb8b270ab2f8aa3f969`, streak
  `667fe75d13acf24bf6de8eb89fc6ac9c`, level `2a2e2381e224c2ca500e0195ec34ce6b`.

SUPERSEDED (never approve or apply these): round 2 (PR #873) apply.sql
`62adf1ec50251970c5633e8a27ced162a2d93e481d0881c5505c9124d6df0da7`, rollback.sql
`0bd35b722241a2525210786898963bc77b18de3b837fa36ed4fab7a04f4cfcee`, body md5 coins `97064c722154fa7db0761a2580b7ef6a`,
streak `10d46795fcaf0d18dd7ee26f392d6029`.

Verify from the repo root: `node docs/ops/sql-proposals/mazer-boards-20261219/scratch-test/make-sums.mjs --check`.

## Evidence

Both engines load the REAL coin migration file and the REAL streak-claim and daily-maze `apply.sql` files unchanged before
this apply.

- PostgreSQL 17.9, 2026-12-19, `node docs/ops/sql-proposals/mazer-boards-20261219/scratch-test/pg17/run-pg17.mjs --dir
  <new dir under C:\ATLAS\tmp> --port <free port>` (new cluster, runner `postgres` NOT a superuser, `bypassrls` on as on
  Supabase, cluster destroyed after):
  - `run-pg17-pair.txt` (12 tested_file headers, 11 PASS): `scratch-pg.mjs pair` 6 PASS (apply clean, catalog changed, check
    passes, second apply refused by its guard, rollback clean, catalog after rollback equals before); separate clone:
    `preimage-absence.sql` returns the expected values, 16 CHECK_PASS / 0 CHECK_FAILED, md5(prosrc) x3 = the file bodies,
    `postimage-readback.sql` 3 rows (security definer, `s`, `search_path=""`, authenticated only).
  - `run-pg17-mutants.txt` (9 tested_file headers): 14 mutants, each caught by `check.sql`: shown rank by
    `row_number()` (coins, streak, level), daily store dropped, claim store dropped, non-grant (spend) rows counted,
    streak status filter removed, streak read from the client play table, streak tie order by the latest day, coins tie
    order reversed, level nulls first, level mode filter removed, row cap removed, QA hidden listed.
- pglite 0.5.13 (`scratch-test/pglite/run-pglite.txt`; NOT re-run against v3, the pglite runner has no streak-payout prereq, the PG17 pair is the current proof): apply; 16/16 checks; second apply refused
  (`MAZER_BOARDS_PREIMAGE_FUNCTION_EXISTS`); rollback; read-back functions 0 and all four tables present; clean
  re-apply; stored body md5 = file body md5. pglite runs as a superuser (the PG17 run is the least-privilege proof).
- `check.sql` covers: catalog shape; anon refused 42501; coins 20 > 12 = 12 = 12 (ranks 1, 2, 2, 2, 5) and each total =
  grants + daily + claims; streak 5 > 3 = 3 (bravo reached 3 first on 12-03 and again on 12-12, alpha on 12-08: bravo is
  listed first) > 1; client streak rows and a rejected attempt never count; level 40 > 30 x3 (09:00, 10:00, no time last)
  > 12; QA hidden; no username; zero / no finish / non-endless row / no profile; no caller; answer keys; a future spend
  row not counted; hiding an account re-ranks all three boards with shared ranks; N bounds and a 120-way tie cut at N
  with `self` keeping the shared rank; read-only row counts.
- NOT done: the live preimage pack, the independent review of this round. No live database was read.

## TS follow-ups (not edited here; `src/` is out of this lane's scope)

1. `src/legacy-runtime/legacyLeaderboardBoards.ts`: the Level tab calls `mazer_leaderboard_level_v1` (shared ranks), not
   the live Endless page RPC.
2. Streak tab caption / empty body: daily-maze wording ("Best daily maze streak"; empty = "Finish a daily maze to start a
   streak").
3. Coins tab caption: "Coins earned, all time".
4. The sheet must not key or dedupe rows by `rank` (ranks repeat); key by row index or username.

## Apply order (coordinator, after Zac's box)

1. Streak-claim and daily-maze proposals applied and read back first.
2. Fresh live preimage pack plus `preimage-absence.sql`.
3. Run `apply.sql` through the wrapper.
4. `postimage-readback.sql`; compare the three md5 values with this README. Any difference: stop and report.
5. Keep `rollback.sql` and `readback-after-rollback.sql` ready. Rollback deletes no data.
