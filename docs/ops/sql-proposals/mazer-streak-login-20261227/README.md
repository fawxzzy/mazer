# Login streak (badge + Streak board) - SQL proposal

Status: **APPLIED to production 2026-12-27 13:52 ET** (written 2026-12-27 for Zac's login-streak bug). `apply.sql` (sha256 `972465fd599fe922...`, full hash in `SHA256SUMS.txt`) and the optional `backfill.sql` (sha256 `68e05912f4bd8876...`) were both run.
Read-only postimage readback 2026-12-28 (`postimage-readback.sql`) matched the file bodies: `mazer_streak_login_v1` md5 `ea47cde1e9689ef709d69c998f3943f5`, `mazer_leaderboard_streak_v1` md5 `bf9213b0460b29ebeadf4635dae05c15`.
Rollback is unchanged and still available: `rollback.sql` (functions) and `rollback-backfill.sql` (backfill), see below. The original apply gate (Zac's box on the sha256, fresh live preimage `preimage.sql`, independent review, per `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`; the backfill was a separate box) is kept below as the record of how it was applied.

**Dependencies (the preflight refuses otherwise):** the streak-claim proposal (live, `mazer_streak_states` + the state,
play and claim functions) and the boards proposal applied 2026-12-24 (the guard pins the live body of
`mazer_leaderboard_streak_v1` to md5 `667fe75d13acf24bf6de8eb89fc6ac9c`; any other body refuses with
`MAZER_STREAK_LOGIN_PREIMAGE_BOARD_MD5 live=<md5>` and writes nothing).

## Why

Zac (2026-12-27): "The streak is a login streak: consecutive days the player has logged in, nothing else. The first day you
log in counts as 1, so a signed-in player's streak can never show 0." It drives the top-left streak badge AND the Streak
board, ranked by best-ever login streak (Dec 18/20).

Root cause found in the code:

1. Only `mazer_streak_play_v1` writes the streak, and the client sends it only when a level is FINISHED. Signing in wrote
   nothing, so a player who signed in but finished no level today or yesterday saw 0 (grey 0 if they never finished one).
2. The live Streak board ranks the best streak of finished Daily mazes (`mazer_daily_attempts`), a different number from
   the badge, so the badge and the board disagree for every player.

The client half ships in the same PR and works before this SQL: the badge never shows 0 for a signed-in player (day 1 is
the floor), and the client sends the login call first, falling back to the old state read + play call while this function
is missing (PGRST202 / 42883, no stop). Applying `apply.sql` is what makes the stored streak a real login streak and puts
the badge's own number on the board, with no further client change.

The Streak tab note (the same sentence the client shows under the tab and in the Help list; pinned in
`tests/legacy-runtime/legacyLeaderboardBoardsWording.test.ts`):

- Streak: "Your longest run of days signed in back to back, shown in days."

## What changes

| Object | Change |
| --- | --- |
| `mazer.mazer_streak_login_v1(uuid) -> jsonb` | NEW. SECURITY DEFINER, `search_path ''`, bound to `auth.uid()` (28000 on mismatch), execute for `authenticated` only. The same atomic upsert as `mazer_streak_play_v1`: first day 1, yesterday +1, gap 1, best = max, a second call on the same UTC day changes nothing. Returns `mazer_streak_state_build_v1` (same shape the client already reads). |
| `mazer.mazer_leaderboard_streak_v1(integer) -> jsonb` | REPLACED IN PLACE (same signature, default, return shape, owner, ACL). Reads `mazer_streak_states.best_streak` joined to named, unhidden profiles. `self.value` = the caller's own `best_streak` (0 when no row). |
| Rows | None. `apply.sql` writes no row. |

## Decisions

| # | Decision | Reason | Rejected alternative (why it loses) |
| --- | --- | --- | --- |
| 1 | **A new login function**, not a change to `mazer_streak_play_v1` | The play function stays exactly as live (the client keeps using it as the fallback until this is applied); rollback is one `drop` | Changing play_v1 in place: a rollback would have to restore its body too, and the name would lie ("play") |
| 2 | **Board source = `mazer_streak_states.best_streak`** (the badge's own row) | Zac's rule: one login streak drives both. One source, so the badge and the board cannot disagree. Trust: every write needs a signed-in session (`auth.uid()`), the server picks the UTC day and allows at most one step per day, so the only way to raise it is to sign in on more days, which IS the login streak. The 2026-12-19 boards decision rejected this table when it held a client-attested PLAY streak; it now records a server-seen sign-in | Keep the Daily-finish streak on the board: breaks Zac's rule and keeps the two numbers apart |
| 3 | **Ties share a rank** (`rank()`, 1, 2, 2, 4), as on every board (Zac 2026-12-19); display order inside a tie = username (`collate "C"`), then `user_id` | The login table keeps no "reached on" day, so no invented precision (the coins board does the same) | Adding a `best_reached_day` column: a table change for a display-only order |
| 4 | **Players with no row are not listed**; a signed-in player gets a row on their first sign-in after the apply (value 1) | The board lists real login streaks only; the badge already shows day 1 before the row exists | Listing every profile at 0: noise, and contradicts "never 0" |
| 5 | **UTC day**, the same boundary as every Mazer daily rule (claim, Daily maze) | One day boundary across the game; the client computes the same UTC day | Local day: needs the player's time zone on the server and two players' "days" would differ |
| 6 | **After the apply, signing in alone makes the 3-coin daily streak claim available every day.** The claim rule (`mazer_streak_claim_v1`: claimable when `last_play_day = today`, once per UTC day, flat 3 coins) is NOT changed; the login function now sets `last_play_day` on the first sign-in of the day, where before only a finished level did | Zac's rule: the streak is a login streak, and the claim has always followed the streak's day. Coin amounts are not changed (same amount, same once-per-day cap); what changes is that a sign-in with no level finished now qualifies | Keeping the claim tied to a finished level: a second "play" rule hidden behind a login streak, which is the tie Zac asked to remove |
| 7 | **Release order is safe either way.** The client deploy may land before the SQL: the Streak tab caption, empty line, note and Help answer keep the Daily wording until `mazer_streak_login_v1` answers a good state (`src/legacy-runtime/legacyStreakLoginLive.ts`), and switch back if it answers "missing" after a rollback. The 2026-12-27 update entry says only what is true without the SQL (signed in, never 0, day 1 = 1) | A deploy that precedes the SQL must not overstate what the board ranks | Documenting "apply SQL, then deploy" only: an order rule nobody enforces |

Not changed (follow-up for Zac): the Daily maze's own streak coins (`coins_streak` in `mazer_daily_record_v1`) still count
back-to-back Daily FINISHES. That is economy (coins), not the login streak; changing it is a Daily-maze SQL change.

## Apply order (each a separate step)

1. `preimage.sql` (read-only, one statement). STOP unless `board_md5 = 667fe75d13acf24bf6de8eb89fc6ac9c`, `login_absent`,
   `play_present`, `audit_absent`, `board_authenticated_exec` true and `board_anon_exec` false.
2. `apply.sql` (one transaction; preflight + postcondition abort with nothing written).
3. `postimage-readback.sql` (read-only): body md5s must equal the file bodies
   (`mazer_streak_login_v1` = `ea47cde1e9689ef709d69c998f3943f5`, `mazer_leaderboard_streak_v1` =
   `bf9213b0460b29ebeadf4635dae05c15`; `node scratch-test/make-sums.mjs` prints them), definer, authenticated only, the
   board reads no Daily table, `streak_rows` unchanged from the preimage.
4. Optional, separate box: `backfill.sql`, then re-run `postimage-readback.sql` and `preimage-zac.sql`.

Rollback: `rollback-backfill.sql` first if the backfill ran, then `rollback.sql` (drops the login function, restores the
exact 2026-12-24 board body and comment; its postcondition re-checks md5 `667fe75d...`), then
`readback-after-rollback.sql`. Rows the login function wrote stay: they have the same shape a play wrote. After a
rollback the client falls back to the old play path by itself.

Mid-session rollback: a client that already got a good login answer this session keeps the login wording (Streak tab,
Help answer, badge label) until its next login call, i.e. the next UTC day or a reload; that call answers "missing" and
the Daily / plain wording comes back (`legacyStreakLoginLive.ts`).

## Backfill plan for existing accounts (Zac's included)

Before the login function, a day only counted when a level was finished, so existing accounts hold a lower streak than
the days they signed in. `backfill.sql` raises each account to the login days the database can PROVE: every day with a
Daily-maze row of ANY status (starting a Daily needs a signed-in account) plus every day of the run already stored in
`mazer_streak_states`. Runs are found with gaps-and-islands; current = the run ending on the latest proven day, best =
max(old best, longest proven run). RAISE ONLY: no row is lowered, claims and coin totals are never touched. Sign-ins that
left no Daily row and no finished level cannot be recovered and are not invented. Every changed row goes to the audit
table `mazer.mazer_streak_login_backfill_20261227` (old and new values, closed to every client role);
`rollback-backfill.sql` restores rows still exactly as the backfill left them, deletes rows it inserted (if unclaimed),
KEEPS any row the player changed since (counted in its notice), then drops the audit table.

Ordering against live sign-ins: `backfill.sql` takes `lock table mazer.mazer_streak_states in share row exclusive mode`
before it reads, so a sign-in either commits first (and the backfill sees it) or waits until the backfill commits (and
lands on top). The upsert also refuses to move `last_play_day` backwards (`excluded.last_play_day >= t.last_play_day`).
`rollback-backfill.sql` never restores an audit row whose old values are null (it keeps that row and counts it), so it
cannot write NULL into a NOT NULL column.

`preimage-zac.sql` (read-only, one statement) shows Zac's row now (`badge_current`, `badge_best`, `last_login_day`), what
the live board ranks him by (`old_board_value`) and what the backfill would raise him to (`proven_*`). It matches
usernames containing "fawx"; edit the pattern if his username differs. **Not run by the author** (lane rule: no database
action); the coordinator runs it through the read-only wrapper.

## Scratch test (pglite, 2026-12-27)

`node scratch-test/pglite/run-pglite.cjs` builds the live shape from the real files (roles + auth stand-ins, boards
app-stub, coin ledger migration, streak-claim, streak-payout, daily-maze v3, boards seed, boards apply), then runs this
folder: 43 checks, `PGLITE RESULT: PASS` (transcript `scratch-test/pglite/run-pglite.txt`). Covered: live board md5 =
the guard; day 1, same day, consecutive, gap -> 1; the UTC day under two session time zones; 28000 for another account
and for no account; anon refused (42501); authenticated allowed; a sign-in opens the daily coin claim with no level
finished; board rows = `best_streak` for every ranked user and `self.value` = the badge state's `bestStreak` (after the
apply and after the backfill); second apply refused; backfill (Daily days of any status, merge with the stored run, best
raised, nothing lowered, audit closed) and its rollback (exact restore, keeps a row changed since, audit dropped);
rollback restores md5 `667fe75d...` and the old comment; the md5 guard refuses a changed board and writes nothing; clean
re-apply; catalog md5 = file-body md5; a first-login row made before the backfill is left alone by it and kept (no NULL
written) by its rollback; a login after the backfill lands on top and is kept by the rollback. pglite's session user is a
superuser, so the faithful run is the PG17 one below.

## Scratch test (PostgreSQL 17, 2026-12-27)

`node scratch-test/pg17/run-pg17.mjs --dir <empty scratch dir> --port <free port>` uses the repo's
`scripts/db-scratch/scratch-pg.mjs` (local PostgreSQL 17.9 cluster on 127.0.0.1, destroyed at the end) and applies as the
NON-superuser `postgres` role (`rolsuper=false`, `rolbypassrls=true`, as on Supabase). Template: the stub roles + boards
app-stub + coin-seen-sync, streak-claim, streak-payout, daily-maze v3 and boards apply. Result `run-pg17 PASSED (3
sections)`:

- `run-pg17-pair.txt`: guard md5 = `667fe75d...` before apply; apply clean; a second apply refused by its guard;
  rollback clean; catalog after rollback = catalog before apply; `scratch-test/pg17/check.sql` 8/8 (definer +
  authenticated-only ACL, no Daily table, day 1 = 1, same day, +1, gap -> 1 best kept, 28000, board = `best_streak`);
  catalog md5 = file bodies; postimage readback.
- `run-pg17-backfill-pair.txt`: on seed + apply: backfill (inserted 4, raised 2), rollback-backfill (deleted 4,
  restored 2, kept 0); rows equal after the round trip; catalog equal.
- `run-pg17-concurrency.txt`: two real sessions. (a) a sign-in transaction held open: the backfill waits for it (about
  1.2 s) and ends on top of it; (b) the backfill held open before its COMMIT: the sign-in waits (about 1.2 s) and lands
  on top. Both end with the same row (current 1, best 6, today).

## Checksums

`SHA256SUMS.txt` (LF-normalised bytes = the committed blobs; `node scratch-test/make-sums.mjs --check` verifies it).
