# Daily maze database proposal (MAZER-CHAL-001), package v3 - APPLIED 2026-12-24

**Status: APPLIED to production 2026-12-24 00:51 ET** (write log: `apply.sql` sha256
`cfd96f9bdfb19cee9fd668ec84fcbf3afc87a2248a563669b7980013ed3b0cd1`, exit 0). Readback (2026-12-24, read-only wrapper):
all 11 live function body md5s equal this folder's. The Edge Function `mazer-daily-submit` is deployed (v1 ACTIVE,
`verify_jwt` on); its downloaded `index.ts` sha256 `22580b099ec3c21ac8eb8c9faf69bd235aacf725810b6a026a11a163c21f7005`
equals the approved bundle hash below. Rollback: `rollback.sql` sha256
`5c6ffaa88acdde788a958806e96954043c9c8014bebbff0ae9d3d6260435c553`, run AFTER the bad-word rollback
(`../mazer-daily-badwords-20261224`). The text below is the pre-apply proposal, kept as reviewed.

Process: `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`. Nothing here has touched the live database and the Edge Function was
never deployed. The apply needs Zac's box on the exact `apply.sql` sha256 and the exact function bundle sha256 below,
after the open items in the checklist. Design and core contract: `docs/ops/MAZER-DAILY-MAZE.md`
(`src/legacy-runtime/dailyMazeCore.ts`).

**Package v3 (2026-12-20) is ONE package that supersedes PR #900 (SQL v2 + paid retry) and PR #901 (Edge Function +
SQL revision 4).** It carries both: the paid retry of #900 and the Q1 rank gate, the `auth.users` preflight and the
Edge Function home `supabase/functions/mazer-daily-submit/` of #901, with the Edge Function ported to the paid-retry
contract (`tryNo`, answer `409 stale-try`). Never approve or apply the #900 or #901 hashes (list under Hashes), and the
older `mazer-daily-maze-20261218/` folder is SUPERSEDED history (it stays untouched). Corrections against those two
READMEs: 11 functions and 5 tables (not 9 functions), the rank rule needs the Q1 gate, the live preimage reads 8
columns, the Edge Function lives under `supabase/functions` (not in this folder), the paid retry is built (no longer
"CLOSED"/out of scope) and S10 (`mazer-streak-payout-20261219`) is live (read 2026-12-20).

**Q1 default was taken, no tap was recorded.** The Mazer Picks DB (`picks` docs) holds NO answer for Q1; the 7-day,
confirmed-email gate is the default Zac named on 2026-12-20, taken as the standing answer. It is ONE constant in
`mazer_daily_record_v1` (`c_rank_gate_on constant boolean := true;`, age `c_min_account_age = interval '7 days'`):
set `c_rank_gate_on` to `false` (gate off, username + not hidden only) or change the age BEFORE the apply; the hash
changes with it and the box must name the new sha256. `scratch-test` runs the gate-off variant as a mutant.

## Paid retry and gate: what changed against revision 4

- Paid retry (from #900): the first try of a day is free, up to 3 more cost 5 coins each (`c_retry_cost_coins`,
  `c_max_paid_retries`); the day ranks its BEST finished try; finish and streak coins are paid once, on the day's first
  finish; `mazer_coin_spends` is its own spend ledger (never a negative grant); spend and new try are ONE transaction
  under a per-account advisory lock, idempotent on the client request id. `mazer_daily_record_v1` takes 9 arguments
  (`p_try_no` third); the Edge Function sends `p_try_no: ctx.tryNo` and answers `409 stale-try` when the body `tryNo`
  is not the current try.
- The gate is evaluated per try, when that try's finish is stored (`mazer_daily_tries.rank_eligible`, copied to the
  day row with the best try).
- The S10 preflight (`MAZER_DAILY_PREIMAGE_COIN_BALANCE_NOT_S10`) refuses unless the live `mazer_coin_state_v1` body
  md5 is `9057c7abd86dd980f8db257229df6ccc`; read live 2026-12-20: APPLIED.
- `rollback.sql` is guarded: it raises `MAZER_DAILY_ROLLBACK_STATE_MISMATCH` unless the live daily functions are the v3
  set (9-argument `record_v1` and `retry_v1` present); no daily function at all passes (idempotent re-run).

## Revision 4 contents (kept; the first column of changes of this package)

(Revision 4 of 2026-12-20 superseded rounds 1-3 of `mazer-daily-maze-20261218/`, apply sha `a6636878...` and
`97ef9192...`, which stay untouched in that folder and must never be approved.)

- Maze version 2: `c_version` is now 2, to match the client daily rules v2 (keys AND Switches every day, tile-edge
  wraps; PR #879). The r3 SQL still pinned version 1 and would have refused every v2 start.
- Owner pick Q1 (default, Zac 2026-12-20): an account appears on the daily board and earns RANK coins only after it is
  at least 7 days old AND has a confirmed email (`auth.users.created_at` / `email_confirmed_at`), on top of the
  existing username and not-hidden rules. A younger or unconfirmed account still finishes and still earns the finish
  and streak coins; it is just not ranked. The gate is read ONCE, when the finish is stored (`rank_eligible`), so a late
  confirmation never reshuffles a settled board. This closes the two OPEN rows of the r3 cheat-proof audit.
- The Edge Function now lives at `supabase/functions/mazer-daily-submit/` (`index.ts`, `submit.ts`, `verify.ts`) and
  imports the client core `src/legacy-runtime/dailyMazeCore.ts` directly: ONE copy of the rules, no byte copy. A
  bundler (`scripts/daily/bundle-daily-submit.mjs`) inlines it into one file for the deploy; the bundle hash is the
  second thing the owner approves.

## Client contract

What the client calls; every other function is owner-only or `service_role`. All RPCs are PostgREST `rpc/<name>` in
schema `mazer`. Times are ISO strings, `day` is `YYYY-MM-DD` (UTC). Authenticated RPCs raise SQLSTATE `28000` when
`p_expected_user_id` is not the token's account. Shared constants (one copy each, pinned by
`tests/fixtures/daily-maze-retry-contract.v1.json` and `dailyMazeServerParity.test.ts`): retry cost `5` coins
(`c_retry_cost_coins`), max paid retries per day `3` (`c_max_paid_retries`, 4 tries a day), maze version `2`.
UI copy: first try button `Enter`; after a try ends `Try Again  -5` with the coin icon.

| Use | Call | Answer (JSON) |
| --- | --- | --- |
| Start try (free, try 1) | `mazer_daily_start_v1(p_expected_user_id uuid, p_day date, p_maze_version integer)` | `{ok:true, firstTry, day, mazeVersion, salt, status, tryNo, tryStatus, startedAt, deadline, triesUsed, retriesLeft, retryCost, serverNow}`; refusals `{ok:false, reason:'wrong-day', today, serverNow}`, `{ok:false, reason:'maze-version', mazeVersion}`. A second call returns the CURRENT try and never resets its clock. |
| Retry (paid) | `mazer_daily_retry_v1(p_expected_user_id uuid, p_day date, p_maze_version integer, p_request_id uuid)` | `{ok:true, replayed, day, mazeVersion, salt, tryNo, tryStatus:'started', startedAt, deadline, triesUsed, retriesLeft, retryCost, spent, spendable, serverNow}`; refusals `{ok:false, reason, retryCost, retriesLeft, spendable}` with reason `wrong-day` / `maze-version` / `no-first-try` / `retry-cap` / `not-enough-coins`. `p_request_id` = one new uuid per tap, reused on a network retry: the same id never spends twice (`replayed:true` answers the try it bought). A still-running try is closed as `rejected` `abandoned` first. Null id: `22023`. |
| Record finish | Edge Function `POST /functions/v1/mazer-daily-submit`, body `{day, moves, clientMs, fingerprint, tryNo}` (`tryNo` optional, integer 1..4) | `200 {ok:true, tryNo, status, rejectReason, serverMs, moves, switchLit, dayStatus, bestTryNo, bestServerMs, bestMoves, improved, streak, coinsFinish, coinsStreak, rankEligible}`; `400 bad-body` (also a `tryNo` outside 1..4), `401 auth`, `409 no-attempt` / `stale-try` (sent `tryNo` is not the current try; the answer carries the current `tryNo`), `413 too-large`, `422 empty` / `fingerprint` (`tryKept:true`, nothing recorded), `502 context` / `record`. |
| State | `mazer_daily_state_v1(p_expected_user_id uuid)` | `{today, todayStatus, todayServerMs, todayMoves, todayRejectReason, todayTryNo, todayTryStatus, triesUsed, retriesLeft, retryCost, streak, coinsTotal, coinsSpent, spendable, serverNow}` |
| Leaderboard | `mazer_daily_leaderboard_v1(p_day date)` (anon or authenticated) | `{day, final, settled, finishers, top:[{rank, name, serverMs, moves, isSelf}], self:{status, rank, serverMs, moves, hasUsername, rankEligible, triesUsed} or null}` |

Meanings: `status` / `todayStatus` / `dayStatus` = the DAY (`none` / `started` / `finished` / `rejected`): `finished`
once any try of the day finished, and then `serverMs` / `moves` of the day are the BEST finished try (fastest server
time, then fewest moves). `tryStatus` / `todayTryStatus` = the current try. `coinsTotal` = daily coins earned (finish +
streak + rank, never reduced); `coinsSpent` = every coin spend of the account; `spendable` = the server's spendable
balance (`mazer_coin_spendable_v1`: coin grants + claimed streak coins (S10) + daily coins - spends). Shown balance =
`spendable`.

## What and why

One shared maze per UTC day; the FIRST try of a day is free and each of up to 3 paid retries (5 coins) is a new try; the
day ranks its BEST finished try by the SERVER's start-to-finish clock (equal times
share a rank; fewer moves only list first inside a tie); the server replays the submitted move list before it accepts a finish; everything is keyed on the account.

- `mazer.mazer_daily_salts`: one random 16-hex salt per UTC day, created when the first player starts. The maze depends
  on it (core `buildDailyMaze(date, salt)`), so nobody can build or pre-solve the day's maze before their try starts.
  No client role and not even `service_role` can read the table directly; the salt leaves only through
  `mazer_daily_start_v1` (to the player who started) and `mazer_daily_replay_context_v1` (to the Edge Function).
- `mazer.mazer_daily_attempts`: one row per account and day (primary key `user_id, day`): status
  `started | finished | rejected`, server `started_at` / `finished_at` / `server_ms`, moves, client time (kept, never
  ranked), reject reason, streak, coins (finish, streak, rank), `rank_eligible` (fixed when the finish is stored),
  `rank_final`, `rank_settled` and `review_flag` (null, or `near-floor` on a finished try faster than 60 ms per move;
  support only, never in any answer). RLS on, no policy.
- `mazer.mazer_daily_bad_words`: EMPTY on purpose (see Needs Zac). A public name containing a listed word, after
  lower-casing, stripping non `a-z0-9` and folding leet digits `0 1 3 4 5 7` to `o i e a s t`, shows as `Player xxxx`.
- `mazer.mazer_daily_tries` (one row per try: clock, verdict, `rank_eligible`, `review_flag`; `try_no` 1..4) and
  `mazer.mazer_coin_spends` (the spend ledger, `kind 'daily-retry'`, one row per bought try; the attempts row above is
  the DAY and mirrors the best finished try). Both RLS on, no policy.
- 11 functions. The 6 RPC/record functions are `security definer`, `search_path` empty, `lock_timeout 3s` (1s in
  `mazer_daily_state_v1`); the 5 owner-only helpers below are plain `sql stable` functions revoked from every role (review
  2026-12-20, finding 4):
  - owner-only helpers: `mazer_daily_today_v1`, `mazer_daily_public_name_v1`, `mazer_daily_ranked_v1(day)`,
    `mazer_coin_spendable_v1(uuid)` (the spendable balance), `mazer_daily_outcome_v1(uuid, date, int)` (the stored
    outcome of one try, in the record RPC's answer shape).
  - `mazer_daily_retry_v1(uuid, date, int, uuid)` (authenticated): the paid retry, see Client contract; balance check,
    spend row and new try in one transaction under the account's advisory lock; locks the day row `for update`.
  - `mazer_daily_start_v1(uuid, date, int)` (authenticated): binds to `auth.uid()` (`28000` on a mismatch); a wrong day
    or maze version returns `ok:false` and writes nothing; a second call returns the existing try and NEVER resets the
    clock; returns the salt.
  - `mazer_daily_replay_context_v1(uuid, date)` (service_role): the salt, the CURRENT try (`tryNo`, state, `dayStatus`) the Edge Function
    needs, plus the stored outcome once that try is no longer `started`, so a retry is answered without rebuilding the maze.
  - `mazer_daily_record_v1(uuid, date, int, text, text, int, boolean, text, text)` (service_role, 9 arguments, `p_try_no` third): writes the verdict of ONE try; the day keeps its best finished try (fastest `server_ms`, then fewest moves). Late (more than 3 h after the start), a time below
    `moves * 40 ms`, or a failed replay is `rejected` with a reason; a finish gets 10 coins plus the streak bonus. A
    finish under `moves * 60 ms` (`c_review_ms_per_move`) still ranks and pays and is stored with `review_flag
    'near-floor'`.
    Idempotent: a second record for the same try changes nothing and returns the stored outcome. A finish of day D
    after midnight also re-counts an already finished day D+1 (streak fix-up), so finish order never changes a streak.
    It locks the day D-1 row `for update` before it reads the previous streak, so D-1 and D recorded at the same time
    cannot both miss each other. No lock cycle: a record of D locks D, then D-1, and only while D is `started`; the
    fix-up of a record of D-1 touches D only when D is already `finished`, and then D's record never locks D-1.
  - `mazer_daily_leaderboard_v1(date)` (anon + authenticated): top 100 finishers with masked public names (no raw
    username, no user id), population, `final` once the day is 27 h 10 min old, `settled` once every finisher of the
    day is frozen, and the caller's own row (status, rank, whether they have a username). A future day raises `22023`.
    Frozen rows show their stored `rank_final` (never recomputed); unfrozen rows rank after the day's highest frozen rank.
  - `mazer_daily_state_v1(uuid)` (authenticated): freezes the closed, not yet settled days this account finished, for
    ALL their finishers, in rank order, at most 2000 rows and 1500 ms per call, under a per-day advisory lock (the next
    call by any finisher continues). Then returns today's status, the streak and the caller's `coinsTotal`. Today is
    never settled.
- Ranking population: finished tries whose account was ELIGIBLE WHEN THE FINISH WAS STORED (had a username, not
  `leaderboard_hidden`, a confirmed email and an account at least `c_min_account_age` = 7 days old; column
  `rank_eligible`; owner pick Q1, see **Decisions** d) and is not hidden now. A username added later never ranks that try, so
  the unsettled order cannot shift by a late username; a rename changes only the shown name; an owner hide removes the
  account from a day that is not settled yet. Rank = competition rank of `server_ms` (whole ms, as stored): equal times
  share one rank (1, 2, 2, 4); moves, `finished_at`, `user_id` only order rows INSIDE a rank (display and settle order).
  Once a row is frozen its rank never moves: an account hidden after the freeze keeps its rank and paid coins but leaves
  the public list, so its rank is a gap in the shown ranks (`finishers` still counts it).
- Ties across a settle batch boundary: the 2000-row cap can freeze part of a tie group. A live row whose `server_ms`
  equals the time of the highest frozen rank takes that rank; any other live row takes (frozen ranked rows) + its live
  `rank()`, which equals its competition rank when the frozen rows are the day's best. So a tie split by a batch is still
  one rank and is paid one band (`run-pg17-check.txt` section 6t, `run-pg17-concurrency.txt` part T).
- Rank coins come from the shared rank, so tied players get the same band: two tied 1st both get 50, the next is 3rd
  (30); a tie at 100th pays every player of it (part T: 102 paid rows). The public top list is cut at 100 rows, so a
  tie straddling row 100 shows its first rows only; every player of it sees the shared rank in `self`.
- Known edge: an account unhidden between two settle batches with a better time than the frozen part ranks after the
  frozen part (frozen ranks never move). Rare (an owner unhide during the 03:10 UTC settle window); accepted.
- Daily coins live in these rows, NOT in the live coin ledger (`mazer_coin_*` only accepts amount 1 per level id); the
  client adds `coinsTotal` to its balance (PR 3).
- `supabase/functions/mazer-daily-submit/` (outside this folder): Deno source, NOT deployed. `verify_jwt` on; the
  account comes from the token (`getUser`), never the body. `index.ts` wires the clients; `submit.ts` holds the flow
  (replay context, rebuild the maze with the client core, check the fingerprint, replay, call `mazer_daily_record_v1`);
  `verify.ts` is the pure verdict. A body `tryNo` that is not the current try is answered `409 stale-try`; the record call sends `p_try_no`. Its README has the deploy and approval notes.

## Files

| File | What |
|---|---|
| `apply.sql` | one transaction, `lock_timeout 3s`; preflight refuses when the schema, `auth.users`, `auth.uid()` or `mazer_profiles.username` / `leaderboard_hidden` are missing, when the live `mazer_coin_state_v1` is not the S10 body (md5 `9057c7ab...`), or when any `mazer_daily_*` table or function already exists; postcondition block aborts before commit on a wrong privilege or a missing object |
| `rollback.sql` | GUARD first (`MAZER_DAILY_ROLLBACK_STATE_MISMATCH` unless the live set is the v3 one), then drops the 11 functions; drops each table only when EMPTY, else keeps it and raises NOTICE `MAZER_DAILY_ROLLBACK_KEPT_TABLE`; idempotent |
| `postimage-readback.sql` / `readback-after-rollback.sql` | read-only catalog reads for after the apply (11 functions, 5 tables, grants, RLS) and after a rollback |
| `preimage/live-preimage-20261220.{sql,json}` | the read-only live catalog read of 2026-12-20T17:06:07Z (no data, no secrets) |
| `preimage-absence.sql` | read-only, one statement: dependencies present, daily tables absent, `mazer_daily_%` functions counted by pattern. Expected `t|t|t|t|t|t|t|0` |
| `supabase/functions/mazer-daily-submit/{index,submit,verify}.ts` | the Edge Function source (NOT in this folder; no copy of the rules here, the function imports `src/legacy-runtime/dailyMazeCore.ts`) |
| `scripts/daily/bundle-daily-submit.mjs` | esbuild bundle of the function into one deployable `index.ts`; `--check <sha>` verifies the approved hash |
| `scratch-test/run-evidence.mjs` | runs all 7 evidence sections on ONE new PG 17 scratch cluster and writes every log with sha256 headers |
| `scratch-test/e2e-submit.ts` | drives the real `submit.ts` (and the client core through the bundle path) against the scratch database (13 cases) |
| `scratch-test/pg17/` | `app-stub.sql`, `stub-super.sql`, `seed.sql`, `check.sql`, and the 7 `run-pg17-*.txt` logs |
| `scratch-test/make-sums.mjs` | writes / verifies `SHA256SUMS.txt`; `--file <path>` prints one hash |
| `SHA256SUMS.txt` | sha256 of every file here, from the committed bytes (LF; `.gitattributes` forces `eol=lf`) |

## Hashes (sha256 of the committed bytes)

- apply.sql `cfd96f9bdfb19cee9fd668ec84fcbf3afc87a2248a563669b7980013ed3b0cd1` (v3, 2026-12-20: version 2 daily rules,
  paid retry with 9-argument `mazer_daily_record_v1`, Q1 rank gate as the constant `c_rank_gate_on`, S10 preflight
  by md5, `auth.users` column preflight)
- rollback.sql `5c6ffaa88acdde788a958806e96954043c9c8014bebbff0ae9d3d6260435c553` (guarded: refuses unless the live
  set is the v3 one, then drops the 11 functions and each table only when empty)
- Edge Function bundle (`node scripts/daily/bundle-daily-submit.mjs`, esbuild as pinned in `package-lock.json`)
  `22580b099ec3c21ac8eb8c9faf69bd235aacf725810b6a026a11a163c21f7005`. Re-derive it from the committed head with
  `node scripts/daily/bundle-daily-submit.mjs --check 22580b099ec3c21ac8eb8c9faf69bd235aacf725810b6a026a11a163c21f7005`;
  a different esbuild version can change the bytes, so deploy only a bundle whose hash equals this one.

SUPERSEDED (never approve or apply these):
- PR #900 (SQL v2 plus paid retry): apply.sql `cb28df2740ae2ba109d7c8d2865f05b17a7d8171ed944b2dc3489282372ceb72`,
  rollback.sql `b69a65546da0539140e78da7c8a83c61537949ce13eeeadb76ded55d3e0f569e` (no rank gate, no S10 abort case, no
  rollback guard).
- PR #901 (Edge Function plus SQL r4): apply.sql `7ce3897b6cd56199682578f0df7305d2df1fc1639c8a511501133389881b3cfe`
  (no paid retry), Edge bundle `0b343d05625dea60b0dbf1c25b554d4dd3badccf431378b6a169c5a73905ef60` (no `tryNo`).
- rollback.sql `464b9021ccb0c651a41aeda4f0f91d2b961d2142a4b6253496cbd9a33653b87d` (revision 3 and 4; unguarded, 7
  functions).
- apply.sql `a6636878422e9a5bda565071eecee31092de3fe56da400ac25ba042acd99b7d2` (PR #877, round 3, `c_version` 1: a
  client on daily rules v2 would be refused).
- apply.sql `97ef9192e15c254663cdbd75c3ff18970184c2fb2556e5a27ad85653fea01543` (PR #875, review round 2, before Zac's
  2026-12-19 decisions: ties split by moves, no review flag).
- apply.sql `b62be2170057584b06d660d454accf39061dec928e054b88c3b2767c17158d58` (PR #872, before review round 2).
- draft of 2026-12-18, before the first review fixes: apply.sql
  `a3edc2c37f2e3e3718d5e6f4b5ba61dbedea853b8b5385729c62dda5198cc91b`, rollback.sql
  `5df62a5997f14096d3de6dfb068d4f1537f22311e2fc6667d5b407be885d5208`. The folder `mazer-daily-maze-20261218` is
  superseded by this one.

No function-body md5 pin of a live body to replace: every object is new. The ONE pinned live body is S10
`mazer_coin_state_v1` (md5 `9057c7abd86dd980f8db257229df6ccc`, read live 2026-12-20: APPLIED).
Verify from the repo root: `node docs/ops/sql-proposals/mazer-daily-maze-20261220-v3/scratch-test/make-sums.mjs --check`.

## Evidence

All seven logs came from ONE run of `run-evidence.mjs` on a fresh PostgreSQL 17.9 scratch cluster (2026-12-20,
`scripts/db-scratch/scratch-pg.mjs`, runner `postgres` NOT a superuser, `bypassrls` on as on Supabase, cluster destroyed
after). Rerun: `node docs/ops/sql-proposals/mazer-daily-maze-20261220-v3/scratch-test/run-evidence.mjs --dir <new dir under
C:\ATLAS\tmp> --port <free port>`. Every log ends with a `SECTION <name>: PASS|FAIL` line.

| Log | sha256 headers | Result |
|---|---|---|
| `run-pg17-pair.txt` | HASH (10 files) | 7 PASS: apply clean, catalog changed, check passes, re-apply refused by its guard, rollback clean, catalog after rollback equals before |
| `run-pg17-check.txt` | HASH (9 files) | 107 CHECK_PASS (incl. the paid retry: price 5, cap 3, spendable check, best try ranks, finish and streak coins paid once, request-id replay; and the Q1 rank gate: a young, an unconfirmed and a 6 d 23 h account finish and earn finish coins but are not rank-eligible; exactly 7 days is; a late confirmation never re-ranks a stored finish): near-floor finish accepted and flagged (never in the answer), live ties share a rank (1,1,3,3,5,5,5,8; fewer moves first inside a tie), a tie split by a batch boundary keeps one rank and one band, privileges, start / second start / shared salt, wrong day / version / account write nothing, server clock ranked over the client time, streak coins and fix-ups, idempotent record, late, implausible time, leaderboard order / population / masked name / no raw name or id, `rank_eligible`, hidden later, 121 finishers cap at 100, settle pays the bands and freezes every finisher once, today never settled, settle idempotent, a hide AFTER the settle keeps the frozen ranks (the hidden row leaves the list, the next shows its frozen rank 3, `finishers` 121, `settled` true, the self view keeps rank 2), `authenticated` denied on tables and service RPCs |
| `run-pg17-extra.txt` | HASH (9 files) | 4 PASS: rollback with rows keeps the non-empty tables, drops the empty ones and all 11 functions; a second rollback is idempotent |
| `run-pg17-aborts.txt` | HASH (8 files) | 19 PASS lines: preflight refusals (pre-created table, existing function, `mazer_profiles` columns missing x2, S10 not applied x2 = body differs and function missing, each with "leaves nothing behind"), 4 postcondition mutants abort before commit, the rollback guard refuses a non-v3 state and drops nothing, widened default privileges leak nothing |
| `run-pg17-mutants.txt` | HASH (9 files) | 16 PASS: `check.sql` catches paid retry without the spendable check, without the per-day cap, a reversed best-try comparison, the rank gate switched off (`c_rank_gate_on := false`), the account-age and confirmed-address gate conditions removed, a changed rank band, a removed `rank_eligible` condition, a removed streak fix-up, a removed streak cap, frozen ranks recomputed live among not-hidden rows, hidden-now frozen rows kept on the public list, ties split by `row_number()`, moves made part of the ranked score, the batch-boundary tie rule removed, and the near-floor flag never written |
| `run-pg17-concurrency.txt` | HASH (8 files) | 28 PASS: batched settle (A), advisory-lock skip (B), row-lock skip (B2), 26000 finishers + hide between batches + timeout probe (C), streak race both orders + mutant (D), record retry race, 4500 finishers in 3-way ties split by the batch cap (T), 8 starts, double-retry race (R1 same request id, R2 different ids) with two mutants (spend lock removed, request-id idempotency removed); see Concurrency and cost |
| `run-pg17-e2e.txt` | HASH (12 files) | 13 PASS: verified finish timed by the DB clock, retry answered with 1 RPC, fingerprint 422 kept, empty 422, wall bump rejected, no-username unranked, time-implausible, 413, 401, 409, anon board shows only the ranked player |
| `SHA256SUMS.txt` | no hash (it is the hash list) | `make-sums.mjs --check` OK |
| `README.md` | no log header (written last; hashed only in `SHA256SUMS.txt`) | - |

Every `### tested_file=` header (65 in all) equals the sha256 of the committed file it names.
Client tests: `tests/legacy-runtime/dailyMazeServerParity.test.ts` (one copy of the rules, SQL constants equal the
core's, reject reasons fit the column check, the function calls only the 2 service RPCs with known arguments, the
account comes from the token, the Q1 gate pins), `tests/legacy-runtime/dailyMazeVerify.test.ts` (the pure verdict, 52
table-driven cases), `tests/legacy-runtime/dailyMazeSubmit.test.ts` (the client core) and
`tests/legacy-runtime/dailySubmitBundle.test.ts` (the bundle is deterministic, imports nothing outside itself, and
runs under a stubbed Deno).

Replay limitation: no real player move lists exist yet (the daily mode is not live), so the replay and e2e cases use
routes the test builds from the day's maze, not recorded human play.

## Concurrency and cost

- **Before (superseded draft):** the settle joined the day's rows with `mazer_daily_ranked_v1(day)`. A new day has no
  planner statistics, the join became a nested loop: EXPLAIN ANALYZE 12.6 s for 6000 finishers (35,994,000 rows removed
  by the join filter). This number is a scratch measurement made during the fix, not in the logs.
- **First fix (PR #872):** a loop over `mazer_daily_ranked_v1` with one primary-key update per ranked row, then one
  single-table update for the rest. Cold statistics, 6002 finishers: 1688 ms (about 0.28 ms per finisher, linear).
  Considered and not chosen: the set-based update with a function-level `set enable_nestloop = off` measured 76 ms,
  but its speed still depends on the plan.
- **Why a cap (review round 2, P2-2):** the RPC is ONE statement under the caller's `statement_timeout`. Live
  `authenticator` rolconfig is `statement_timeout=8s, lock_timeout=8s` (read 2026-11-26,
  `docs/ops/sql-proposals/mazer-help-requests-20261126/preimage/c_help_v1.json`). The `anon` / `authenticated`
  rolconfig is **UNVERIFIED** (Supabase docs give anon 3s, authenticated 8s; add the read to the live preimage below).
  A function-level `statement_timeout` does NOT extend the running statement (part C probe: a function set to 60s
  still fails under a 1s session timeout). An uncapped single call is linear in the day's finishers: about 4.7 s at
  the round 2 run's 0.18 ms per row, about 7.3 s at the earlier 0.28 ms per row, for 26000 finishers, so a big day fails
  every call and never settles. Production hardware speed is not measured.
- **Now:** each `mazer_daily_state_v1` call freezes at most `c_settle_max_rows` = 2000 rows and starts no new day after
  `c_settle_max_ms` = 1500 ms, in rank order; the next call by any finisher of that day continues (resumable, a part
  frozen day ranks the rest after its highest frozen rank). Rank coins go only to ranks 1..100, which the first batch
  of a day always freezes; a finisher further down sees `rank_final` once a later call reaches its row.
- Measured (`run-pg17-concurrency.txt`, round 3 run, cold statistics): 6002 finishers (distinct times), first batch of
  2000 in 354 ms, the day done in 4 calls, ranks 1..6002 each given once, top 100 paid. 26000 finishers: 13 calls of
  358-556 ms (max 556 ms, every call ok under an 8s statement_timeout), ranks 1..25999 each once; a hide between batches
  keeps the frozen rank 1500, drops the not yet frozen account and moves the next one up; the board says `settled` with
  top 100 = ranks 1..100. A call on a settled day: 6.3 ms.
- Part T (round 3): 4500 finishers in 3-way ties; the first batch stops inside the tie group at ranks 1999-2001 (2 of 3
  frozen), the third row still ranks 1999 live; after the day settles no rank is wrong, 1500 distinct ranks, the split
  group shares 1999, 102 rows paid (the 3-way tie at rank 100 pays all three).
- Two sessions settling the same day: no deadlock, no lock timeout; the second waits on the advisory lock (971 ms)
  and freezes the next batch.
- `lock_timeout 1s` in `mazer_daily_state_v1` bounds the advisory lock wait: a waiter past 1 s skips the unsettled day
  and returns ok (1066 ms, without those rank coins); its next call sees them (+30).
- P3-4: a ROW lock held past 1 s during the settle (for example a record retry holding a row of that day) undoes that
  day's batch (subtransaction, no half-frozen day) and the call returns ok (1070 ms); the next call freezes the day.
- P3-3 streak race: D-1 and D of one account recorded at the same time end at streaks 3, 4, 5 in both orders (the
  second recorder waits 944 / 839 ms), no deadlock. The mutant without the previous-day `for update` ends at 3, 4, 1.
- 8 sessions starting the same day at once: all succeed, one salt row, one salt returned to all.
- Two `mazer_daily_record_v1` calls for the same try at once (Edge retry race): both succeed with the same outcome, one row.
- Double paid retry (R1): two `mazer_daily_retry_v1` calls with the same request id at once: both ok, both answer try 2, the second is the replay, exactly one spend. (R2) different request ids: exactly one retry bought, the other refused `not-enough-coins`, one spend, current try 2. The per-account advisory lock and the request-id idempotency each carry a mutant that this test catches.

## Live preimage (READ-ONLY, captured 2026-12-20T17:06:07Z; saved in `preimage/live-preimage-20261220.{sql,json}`)

Catalog only (no row data, no secrets), read through `sb-query.ps1` as `postgres`. What it says:

- `daily_functions` 0 and no daily object, no `mazer_coin_spends`: the apply creates new objects only.
- S10 is APPLIED: md5(prosrc) of `mazer.mazer_coin_state_v1` = `9057c7abd86dd980f8db257229df6ccc`, the value the apply
  preflight pins.
- `auth.users` has `id`, `email`, `email_confirmed_at`, `created_at` and `is_anonymous` (not null); four triggers on it
  (`account_guard_username_claim`, `mazer_claim_signup_username_after_insert`, `mazer_register_user_after_insert`,
  `sync_username_signin_index`), none touched by this package. An anonymous or unconfirmed account has no
  `email_confirmed_at` and so never ranks. The apply preflight reads `created_at` and `email_confirmed_at`.
- `rolconfig`: `anon` statement_timeout 3s, `authenticated` 8s, `authenticator` 8s (lock timeout 8s). The settle cap
  (2000 rows, 1500 ms) stays under all three; the earlier UNVERIFIED line for `anon` / `authenticated` is closed.
- PostgreSQL 17.6 live (scratch evidence ran on 17.9). `mazer_profiles` is owned by `postgres`. Default privileges in
  schema `mazer`: functions created by `platform_ops_owner` revoke PUBLIC execute; the apply runs as `postgres` and its
  postcondition aborts on any widened grant. No long-running transaction (`long_xacts` 0).
- Right before the apply `preimage-absence.sql` is run again (it is re-run, not trusted from this file). It returns 8
  columns: `t|t|t|t|t|t|t|0` (schema, `auth.users`, `auth.uid()`, `mazer_profiles`, coin ledger and streak tables, S10
  balance body, the 5 daily tables absent, count of daily functions 0).
- Not read: whether `mazer` is among the PostgREST exposed schemas for the new RPCs (the existing `mazer_*` RPCs already
  work from the app, so it is, but this was not re-read for this package).

## Rollback note (spend path)

`rollback.sql` keeps any table that has rows, so player rows survive. The client adds `coinsTotal` from
`mazer_daily_state_v1` to its balance (PR 3); after a rollback that function is gone and those coins vanish from the
balance. The paid retry (`mazer_daily_retry_v1`, 5 coins) now spends them, so a rollback after players have bought a retry
loses those spends (the tables are kept when non-empty, the functions are not): roll back the client first, or keep the
functions. Two coin balances exist after the apply: S10 `mazer_coin_state_v1`/`sync_v1` ignore daily coins and spends, so
the client must show `spendable` (from `mazer_daily_state_v1`) before the retry flag goes on (review finding 3). Retry
checks the spendable balance under the account lock, so a double spend is not possible.

## Independent review 2026-12-20 (pre-push, local head a1a19064): PASS, no P0/P1

Hashes re-derived by the reviewer equal this README's. Open P2/P3 items, none blocks the DB apply:

| # | Finding | Decision |
|---|---|---|
| 1 | P2: merge conflict with #905 in `mazer-boards-20261219/SHA256SUMS.txt` | The second of v3 / #905 to merge reruns `make-sums.mjs` and the boards PG17 pair |
| 2 | P3: submit body `tryNo` is optional (`submit.ts` 79-83, 139); a body without it runs against the current paid try | Accepted risk: the shipped client always sends it (`dailyTrySession.ts`), the only victim of a hand-made request is its own try. Making it required changes the approved Edge bundle hash, so it is a follow-up before the retry flag is switched on |
| 3 | P3: two coin balances (S10 state ignores daily coins) | Client must show `spendable` before the retry flag goes on (see Rollback note) |
| 4 | P3: helper functions are not `security definer` | README corrected above |
| 5 | P3: `rollback.sql` guard does not refuse while the boards functions exist; it drops shared `mazer_coin_spendable_v1` / `mazer_coin_spends` | Roll back the boards package first (order in the `rollback.sql` header); follow-up: add a guard check |
| 6 | P3: daily name mask reads the empty `mazer_daily_bad_words`, the approved list is `mazer_name_terms` | Follow-up: point the mask at `mazer_name_terms` (two owners for one fact) |
| 7 | P3: missing day/try row answers HTTP 200 `ok:false 'no-attempt'` (`submit.ts` 180) | Follow-up: 409/422 |
| 8 | P3: no PG end-to-end case for stale-try / paid try 2 through the real `submit.ts` | Follow-up; mocks and check.sql cover it |
| 9 | P3: audit row said CLOSED for retry | Reworded to ACCEPTED RISK |
| 10 | note: Q1 rank gate does not apply to the Coins and Streak boards | Settled owner design (Streak = best-ever streak) |

## SQL proposal checklist

- [x] **Live capture**: read-only preimage of 2026-12-20T17:06:07Z, saved in `preimage/` (S10 applied, no daily object, `auth.users` columns present, rolconfig read). Re-run `preimage-absence.sql` right before the apply.
- [x] Pin source: new objects only; the one live body pinned is S10 `mazer_coin_state_v1` (md5 `9057c7ab...`, read live 2026-12-20: APPLIED), with an abort test (`run-pg17-aborts.txt`).
- [x] Faithful scratch stub: PG 17.9, `app-stub.sql`, `stub-super.sql` harness-only role memberships, runner not superuser.
- [x] Apply and rollback pair: `run-pg17-pair.txt` 7 PASS; rollback guard refuses a non-v3 state (`run-pg17-aborts.txt`).
- [x] Rollback works for the runner role: no trigger on `auth.users`; `run-pg17-extra.txt`.
- [x] Mutation and abort tests: `run-pg17-aborts.txt`, `run-pg17-mutants.txt`.
- [x] Concurrency and cost: `run-pg17-concurrency.txt`, numbers above.
- [x] Evidence logs carry sha256 headers; index above.
- [ ] **Independent review**: first review HOLD (2026-12-18), findings fixed in PR #872; review round 2 of #872 (P2-1,
  P2-2, P3-3, P3-4) fixed in PR #875; round 3 (Zac's decisions: shared ranks, review flag) changed the ranking
  function, the settle order and the leaderboard; r4 adds the version bump, the Q1 gate and the function move. An
  independent review of THIS head is NOT done (v3 merges #900 and #901 and adds the S10 abort, the rollback guard and the double-retry race).
- [ ] **Fresh read-only preimage** right before the apply: `preimage-absence.sql` must print `t|t|t|t|t|t|t|0`.
- [ ] **Box**: Zac's yes on the exact apply sha256; apply through `sb-query.ps1 -Write -ApprovedSha256`; rollback.sql on hand.
- [ ] **Box 2, the Edge Function deploy** (separate step, after the SQL; a second owner box on the bundle sha256 above):
  build `node scripts/daily/bundle-daily-submit.mjs --out <dir>`, confirm the printed sha256 equals the approved one,
  deploy that one file with `verify_jwt` ON. Needs no new secret (`SUPABASE_URL`, `SUPABASE_ANON_KEY` and
  `SUPABASE_SERVICE_ROLE_KEY` are provided by Supabase to every function). See
  `supabase/functions/mazer-daily-submit/README.md`.
- [x] Live check (read-only) that `auth.users` has `created_at` and `email_confirmed_at`: DONE 2026-12-20 (see Live preimage).
- [x] Live check that S10 is applied: DONE 2026-12-20, md5 `9057c7abd86dd980f8db257229df6ccc`.
- [ ] After the apply: `postimage-readback.sql` live, evidence saved; after the Edge deploy, read the function back.

## Decisions

Both items that were OPEN in round 2 are DECIDED. Zac, 2026-12-19: "go with your recommendation".

a. **Time floor of 40 ms per move: DECIDED, option (3)**: keep 40 ms (`c_min_ms_per_move`; a faster finish is rejected
   `time-implausible`) and flag finishes near the floor for a support review. Built in this round (round 2 said "add a
   review flag later"): a verified finish under 60 ms per move (`c_review_ms_per_move`) still ranks and pays and is
   stored with `review_flag 'near-floor'`; no answer carries it. Rejected: (1) 40 ms alone (a bot at the floor is
   invisible); (2) raise the floor to 60 ms (rejects real fast swipers for good; a flag costs them nothing).
b. **Reward bands: DECIDED, the proposed defaults**: 1st 50, 2nd-3rd 30, 4th-10th 20, 11th-100th 10; streak day 1 +0,
   +2 per consecutive day from day 2, cap +10 from day 6; finish 10. Honest note: the round 2 README listed these as
   "Current" with one alternative (50 / 30 / 20 / 10 for places 1-4 only) and had NO explicit recommendation line; the
   proposed defaults were the standing proposal, so they are what "your recommendation" picks. Rejected: the per-place
   alternative (pays only 4 players a day, nothing for ranks 5-100).
c. **Ties: DECIDED by Zac**: equal `server_ms` share a rank on every board, competition style 1, 2, 2, 4; rank coins
   follow the shared rank; frozen `rank_final` semantics are unchanged; the settle cap keeps one rank across a batch
   boundary. Rejected: moves as a tie-break inside the score (round 2; two equal times got different places and coins).

d. **Rank gate (owner pick Q1, default recorded 2026-12-20): an account must be at least 7 days old and have a
   confirmed email to appear on the daily board and earn rank coins.** Built as `c_min_account_age` (`interval '7
   days'`) plus `email_confirmed_at is not null`, evaluated once when the finish is stored (`rank_eligible`). Younger or
   unconfirmed accounts keep finish and streak coins. Rejected: no gate (alt accounts farm rank coins and scout), a
   gate that re-evaluates at settle time (a late confirmation would reshuffle a published board). The 7 days is Zac's
   default and a one-line constant; change it before the apply, not after.

e. **Paid retry (from #900, Zac 2026-12-19/20)**: first try free, retry cost 5 coins, at most 3 paid retries (4 tries a day); an abandoned try stays on record and is not refunded; no refunds; the day ranks its best finished try; finish and streak coins are paid once, on the first finish of the day. Rejected: a free retry (no cost to farm a better time), refunds (an unfinished try would hand coins back).

f. **Q1 default taken, no tap recorded**: see the top of this file; the Picks DB has no answer, so the 7-day and confirmed-email default stands until Zac changes `c_rank_gate_on` / `c_min_account_age`.

## Cheat-proof audit (daily maze)

| Attack | Status | How (where) | Owner of the rest |
| --- | --- | --- | --- |
| Forged replay (a made-up move list) | CLOSED by design | the Edge Function rebuilds the day's maze from the server salt, checks the fingerprint, replays every move; a mismatch is `rejected` (`submit.ts`, e2e 422 cases) | - |
| Speed hack (fake client time) | CLOSED by design | only the server clock is ranked (`started_at` to `finished_at`, DB time); `client_ms` is stored, never ranked (check.sql "server clock ranked over the client time") | - |
| Clock / date games (device date, time zone) | CLOSED by design | the day is the server UTC day (`mazer_daily_today_v1`); a wrong day writes nothing; a finish more than 3 h after the start is `rejected` late | - |
| Re-submit / retry for a better time | ACCEPTED RISK (paid retry built; try 1 has unlimited study time before the 5-coin retry) | one day row per account, a second start never resets the clock; a better time needs a NEW try bought with 5 coins (max 3 paid, spend ledger, per-account lock, request-id idempotent; double-retry race R1/R2); the day ranks the BEST try; `record` is idempotent per try; a stale `tryNo` is answered `409 stale-try` (check.sql, concurrency, `submit.ts`) | - |
| Calling the record RPC directly | CLOSED by design | `mazer_daily_record_v1` is `service_role` only; clients are denied (check.sql privilege checks) | - |
| Account spoof (submit as someone else) | CLOSED by design | the account comes from `auth.uid()` / the JWT `getUser`, never the body; a mismatch raises `28000` | - |
| Fake move count | CLOSED by design | moves are derived by the server replay, not sent as a number | - |
| Bot at or just above the floor | CLOSED NOW in SQL (detection) | `review_flag 'near-floor'` under 60 ms per move (this round; check.sql near-floor case, mutant) | Calibrate the 60 ms threshold on real play and build the support view: Zac / support (follow-up) |
| Multi-account scouting (account A starts, learns the maze via the shared salt, account B plays it fast) | MITIGATED (r4, Q1 gate) | the salt is per day by spec (shared maze); a scout must now be a 7-day-old confirmed account to rank; B's clock still starts at B's own start | - (a determined farm of aged accounts is not closed) |
| Alt-account coin farming (many accounts collect finish coins) | MITIGATED for RANK coins (r4, Q1 gate) | rank coins need a 7-day-old confirmed account; each account earns at most one finish + streak per day, which an unranked account still gets | Zac: finish-coin farming by new accounts is accepted (10 coins plus the streak bonus per account per day) |
| Upload latency counted in the time | ACCEPTED | the clock stops when the Edge Function records; small and the same for all | - |

## TS follow-ups (not edited here; `src/` is out of this lane's scope)

1. Daily board UI: rows may share a rank; never key or dedupe rows by `rank` (key by position or name).
2. Daily time display: show the stored whole-ms `serverMs` (equal shown times must mean equal ranks; do not round to
   tenths in a way that hides a tie break that no longer exists, or shows two different times as equal).
3. `review_flag` is server-only: no client type, no display.

## Needs Zac (other)

1. The bad-word list content (the table ships EMPTY; adding words is a data insert, its own box).
2. The two owner boxes: the apply (`apply.sql` sha256) and then the Edge Function deploy (bundle sha256), (the live `auth.users` column check and the S10 check are done).
3. Confirm the Q1 default (7 days, confirmed email; no tap recorded in the Picks DB) or change `c_rank_gate_on` / `c_min_account_age` before the apply.
4. The 60 ms per move review threshold is a starting value: recalibrate it on real play once the daily mode is live.

## Follow-ups (other lanes)

- Closed in r4: the v2 core sync. There is no second copy to sync any more. If the client core
  (`src/legacy-runtime/dailyMazeCore.ts`) changes a rule or `DAILY_MAZE_VERSION`, the bundle hash changes and the
  parity test pins `c_version` and the SQL limits, so a stale apply or function fails a test first.
- Client wiring (separate lane, not here): the daily lab's submit call to `mazer-daily-submit` and the paid retry.
- Daily board UI must show an "unranked until your account is 7 days old" hint to a finisher with `rankEligible`
  false (the leaderboard `self` row already says so); not built here.

## Risks (accepted or open)

- A player who already started can pass the day's salt to someone else (the multi-account scouting row of the audit).
  Accepted for the shared-maze spec: a per-player salt would give each player a different maze. The scored clock still
  starts at each player's own start call. The Q1 gate (7-day-old confirmed accounts only) narrows it for rank coins.
- Upload latency counts in the server time (the clock stops when the Edge Function records). Small and the same for all.
- Locks: `apply.sql` creates foreign keys to `auth.users` (takes ShareRowExclusive until commit); `lock_timeout 3s` makes a
  queued apply give up and change nothing. Low-traffic window, fresh waiting-locks read first.
