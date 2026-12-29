# Login streak from finished levels (receipt trigger) - SQL proposal

Status: **PROPOSED, NOT APPLIED.** Written 2026-12-29 for Zac's report: "the streak board shows me and max5th, but
unicornxxbb played yesterday and her streak never went to 1 and she isn't on the board."
Applying needs, per `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`: a fresh read-only `preimage.sql`, an independent review, and
Zac's owner box naming the sha256 of `apply.sql` (full hashes in `SHA256SUMS.txt`). `repair.sql` is a SEPARATE box
after the apply, and it is **not needed as of 2026-12-29 21:10 UTC**: the reported player reloaded onto a build with the
streak code and signed in at 21:00:29 UTC, which created her streak row `1/1/2026-12-29`, and a fresh read-only
`preimage.sql` at 21:10:57 UTC shows `repair_candidates = 0` (`readback-fresh-20261229.txt`). Run `repair.sql` only if a
fresh preimage shows `repair_candidates` above 0 (see Order step 4).

**Dependency (the preflight refuses otherwise):** the login-streak proposal applied 2026-12-27
(`mazer-streak-login-20261227`). The guard pins the LIVE body of `mazer.mazer_streak_login_v1(uuid)` to md5
`ea47cde1e9689ef709d69c998f3943f5` (read-only readback 2026-12-29 = the 12-27 file body). Any other body refuses with
`MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_LOGIN_MD5 live=<md5>` and writes nothing.

## Why (evidence, read-only, 2026-12-29)

- The account is a real signed-in (non-anonymous) account that passes the board filter (named, not hidden), and it has
  no streak row. Saved read-only output: `readback-20261229.txt` (ran 2026-12-29T20:41:41Z, usernames only). That file
  is earlier output the worker reformatted: its column names follow an earlier wording of `readback-cause-20261229.sql`
  and `readback-builds-20261229.sql`, and the rows cannot be re-run to the same result because the account self-healed
  at 21:00:29 UTC. The re-runs of both committed queries, with run time and query text, are in `readback-fresh-20261229.txt`.
- At 20:41 UTC it had **no** `mazer_streak_states` row (`has_streak_row = false`), while it had 15 cycle receipts on
  UTC 2026-12-29, the last at 04:58:57 (`last_receipt_utc` in `readback-fresh-20261229.txt`), and no coin event before
  21:00:59 UTC (its first, same file).
- Those receipts carry `hazardScheduleVersion` 3. Builds from 2026-12-10 (#813) to 2026-12-24 sent 4, and builds since
  #921 (2026-12-24) send no `hazardScheduleVersion` at all (that PR removed the receipt field). So version 3 means a
  build older than 2026-12-10: it predates the streak, coin and seen-marker code, a weeks-old copy served by the PWA
  precache. MAZER-PWA-006 applies an update only when the page is hidden AND the menu is idle, so a returning player
  plays the whole visible session on the old build.
- The same account then reloaded onto a build with the streak code: at 2026-12-29 21:00:29 UTC its streak row was
  created `1/1/2026-12-29` with `last_claim_day 2026-12-29`, and 3 coin events followed at 21:00:59-21:01:07. Its last
  receipt is still 04:58:57 (207 receipts since 2026-11-12). Saved: `readback-fresh-20261229.txt` (query
  `readback-followup-20261229.sql`, ran 2026-12-29T21:10:15Z). That is the claim path working once the client calls it.
- The login streak is written only by client calls: `mazer_streak_login_v1` (12-27) and its fallback
  `mazer_streak_play_v1` (`src/legacy-runtime/legacyStreakSync.ts`, same rule). An old build makes neither, so
  the row is never created, the badge cannot reach 1, and the board (which lists only accounts with a row, 12-27
  Decision 4) leaves the player out.
- What the counts cover: `repair_candidates` counts signed-in accounts with a receipt on a UTC day on or after
  2026-12-27 that their streak row does not hold. At 20:41 UTC it was 1 (her), INFERRED, not a saved count: no query
  returned `repair_candidates` then; `readback-20261229.txt` shows her `has_streak_row = false`, and its builds rows show
  2026-12-29 as the only receipt day on or after 2026-12-27, with 1 account and `any_without_streak_row = true`. The
  saved count is 0 at 21:10:57 UTC (`preimage.sql`, `readback-fresh-20261229.txt`). Since 2026-12-24, receipts came from 2 accounts (query
  `readback-builds-20261229.sql`): hers, and one with a single receipt on 2026-12-26 with no hazard version (current builds
  send none, but so did some receipts on 2026-12-01, so the build is not proven); that account has a streak row. An old-build player who finished no level, or whose build uploads no
  receipts, leaves no trace these counts can see, so "no other case" means only "no other case in the receipt data".
- Receipts are uploaded only by builds made with `VITE_MAZER_REMOTE_PROGRESSION` on (code default off, `.env.example`
  false): the receipt upload (`src/legacy-runtime/legacyRemoteProgression.ts:1803`) and the streak, coin, mail and
  star sync (`src/legacy-runtime/legacyAccountSync.ts`, `resolveLegacyAccountSyncUserId`) are gated by that same flag.
  A build that uploads receipts writes them through the security-definer completion RPCs (`mazer_complete_level`,
  `mazer_complete_ai_level`), so a receipt is a server-seen proof that the account played on that UTC day. The trigger
  therefore covers any build that uploads level receipts, old ones included (her version-3 build did). A build with
  the flag off makes no receipt and no streak call, so nothing here can help it. The build she ran at 21:00 UTC has
  the flag on (it wrote her streak row, claim and coins). Daily activity since 2026-12-01 (receipts per hazard version
  per day, coin grants, stars, progression, streak touches; counts only): `readback-fresh-20261229.txt`, query
  `readback-activity-20261229.sql`. Few receipts since 2026-12-24 (16 from 2 accounts) is what that data shows; it does
  not say whether the flag or the players explain it, and this proposal does not depend on which.

Category: **claim path** (the only writer is a client call; her row appeared the moment a build with the streak code
called it at 21:00:29 UTC). Not account vs guest (non-anonymous account), not the board filter (named, not hidden,
`passes_board_filter = true`); the UTC day boundary (12-27 Decision 5) only explains why her evening "yesterday" is
UTC 2026-12-29.

## What changes

| Object | Change |
| --- | --- |
| `mazer.mazer_streak_receipt_login_v1() -> trigger` | NEW. SECURITY DEFINER (owner postgres), `search_path ''`, `lock_timeout 3s`. For `new.user_id`, on the server's UTC day, runs the SAME upsert as `mazer_streak_login_v1` (first day 1, yesterday +1, gap 1, best = max, once per UTC day). Skips anonymous accounts. Everything that touches another table is inside one `exception when others` block that raises a WARNING: a streak error other than a statement cancel never fails a level completion (see below). No client role may execute it. |
| trigger `mazer_streak_receipt_login_after_insert` | NEW. `AFTER INSERT ON mazer.mazer_cycle_receipts FOR EACH ROW`. The existing BEFORE INSERT hook is untouched. |

Not changed: the `mazer_streak_states` shape, the login/state/play/claim/board functions, receipt columns, coins, any
existing row. No client change. On a current build the sign-in call usually records the day first and the trigger's
`where t.last_play_day < v_today` then does nothing. Exception (not verified on a device): a session that runs past
UTC midnight now gets the new day from its first finished level instead of at the next sign-in.

What "does not fail a completion" means exactly: plpgsql `when others` catches every error except `query_canceled`
and `assert_failure`. The trigger body has no assert. `query_canceled` comes from `statement_timeout` (the
`authenticated` role has `statement_timeout=8s`, `readback-20261229.txt` and `readback-fresh-20261229.txt`). The
trigger's `lock_timeout 3s` normally ends its wait for the streak row first, with a WARNING (`55P03`), and the receipt
commits (PG17 `cost-concurrency` (c)). The exception: a completion that has already spent about 5 to 8 s when its
receipt insert runs, and then meets a busy streak row (an open sign-in, play or claim for the same account). Without
the trigger it would commit inside 8 s; with the trigger waiting up to 3 s it can pass 8 s and be cancelled with
`query_canceled`, which `when others` does not catch, so that level completion fails. Not measured on live; it needs a
slow completion and a same-account streak call at the same moment.

Lock order (live bodies, read-only 2026-12-29; full md5(prosrc) in brackets, captured at 20:37 UTC in the off-repo
`01-functions.json` and confirmed by `readback-lock-bodies-20261229.sql` at 21:09:56 UTC, `readback-fresh-20261229.txt`):
- `mazer_complete_level` [d129e05890030950a57f886cda01f836] and `mazer_complete_ai_level`
  [4cdfa9905ad8230f4214c9a003557ff6]: lock the account's progression row (`for update`), insert the receipt (the
  trigger then locks the streak row), update the progression row, commit. Repo body with the same md5 (LF):
  `supabase/migrations/20260828153000_mazer_maze_seed_unsigned32_widen.sql`.
- `mazer_streak_login_v1` [ea47cde1e9689ef709d69c998f3943f5], `mazer_streak_play_v1` [038e4e7680d96194204d81535eefa06d]
  and `mazer_streak_claim_v1` [03e81eec77c827f4a94d951bb759f551]: lock only the streak row. Repo bodies: 12-27 login
  `apply.sql`; play and claim in `mazer-streak-claim-20261219/apply.sql`.
- `mazer_coin_sync_v1` [0858cba14f09780c064bec27e27c7b5f]: takes its own advisory lock, then plain-reads the progression
  and streak rows (no row lock). Repo body: `mazer-streak-payout-20261219/apply.sql`.
- Live scan (read-only, 2026-12-29T21:55:14Z, query `readback-streak-states-scan-20261229.sql`, saved in
  `readback-streak-states-scan-20261229.txt`): nine live functions mention `mazer_streak_states`, and there is no view
  and no user trigger on the table. Four are the bodies above: login, play and claim (they write and lock the streak
  row) and the coin sync (plain read). The other five
  only plain-read the table (no `for update`/`for share`, no insert/update/delete, no `lock table`; each repo body is
  `stable`, and its md5(prosrc) equals the live md5 in the scan, pin test):
  `mazer_coin_spendable_v1` [2d57e8603d1ff7a9d4d66441b55ca40a] (`mazer-daily-maze-20261220-v3/apply.sql`),
  `mazer_coin_state_v1` [9057c7abd86dd980f8db257229df6ccc] (`mazer-streak-payout-20261219/apply.sql`),
  `mazer_leaderboard_coins_v1` [07d7f9a972ef4fb8b270ab2f8aa3f969] (`mazer-boards-20261219/apply.sql`),
  `mazer_leaderboard_streak_v1` [bf9213b0460b29ebeadf4635dae05c15] (`mazer-streak-login-20261227/apply.sql`),
  `mazer_streak_state_build_v1` [7c106af9f8016cc3ea77639f92ca1d76] (`mazer-streak-claim-20261219/apply.sql`).
  A plain read takes no row lock, so none of them changes the lock order. The guard does not pin these five (a later
  change to one of them would not refuse the apply); `preimage.sql` does not re-check them.
- Guard: `apply.sql`'s preflight checks all five non-login md5s above (plus the login one). A missing body refuses with
  `MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_MISSING_LOCK_FN`, a changed one with `..._PREIMAGE_LOCK_MD5`; either way nothing
  is written, because a changed body may change the lock order this argument rests on. `preimage.sql` shows
  `lock_bodies_match = 5` when all five match (21:10:57 UTC: 5).

No function holds the streak row while it waits for a progression row, so there is no lock cycle and no deadlock
between these calls. A sign-in or claim that races the same player's level finish waits until that completion
commits. A completion waits for an open sign-in for at most 3 s. Measured (2026-12-29 rerun): (a) 1.29 s and
(b) 1.19 s of waiting behind a held 1.5 s transaction; (c) shows the 3 s cut-off (3.09 s).

Cost (PG17 stand-in, 2,000 receipts, median of 3 runs): the trigger adds 0.116 ms per receipt in the steady state (the
row already holds today; 0.022 ms off, 0.138 ms on, committed log; an earlier run measured 0.038 ms, so treat it as
"well under 1 ms", which is what the run asserts). The first receipt of a player's UTC day inserts or updates one row, once.

The trigger uses `now()`, so a future receipt backfill would stamp today for every account it touches. Disable the
trigger for any backfill.

## Decisions

1. **Trust model** stays the 12-27 one (Decision 2): the day is the server's clock, never a client time. A receipt is
   written only by the authenticated completion RPCs, so it proves "this account played today" at least as well as the
   sign-in call does.
2. **Claim** is unchanged (12-27 Decision 6): a finished level qualifies the day the same way a sign-in does.
3. **Anonymous accounts are skipped**, matching the client gate that never syncs them.
4. **Do not fail the receipt over the streak.** A receipt is the record of a finished level; the streak is secondary.
   Every error except a statement cancel (see "What 'does not fail a completion' means") is caught and logged as a
   WARNING.
5. **Repair is its own box, and it is not needed now.** `apply.sql` writes no existing row. `repair.sql` replays
   receipt days on or after 2026-12-27 (the day the login streak went live) for signed-in accounts whose row does not
   hold that day. At 20:41 UTC that was 1 account, INFERRED from `readback-20261229.txt` (no saved
   `repair_candidates` then; see "Why"): hers, no row, receipts on 2026-12-29 only, would become `1/1/2026-12-29`.
   `repair.sql`'s header comment says the same ("it would have been one account"); read it as this inference.
   At 21:00:29 UTC she got that row herself by signing in on a build with the streak code, and at
   21:10:57 UTC `repair_candidates = 0` (`readback-fresh-20261229.txt`). So `repair.sql` pins `v_expected = 0` and is
   not needed. If a fresh `preimage.sql` later shows `repair_candidates = N` above 0, set `v_expected` to N in
   `repair.sql` (that one line), regenerate `SHA256SUMS.txt`, and box the new sha256. Any other count refuses with
   `MAZER_STREAK_RECEIPT_REPAIR_ROW_COUNT expected=<v_expected> got=<n>` and writes nothing (PG17 repair-pair and
   pglite both run the verbatim file and see it refuse on their seeded 2 candidates).
   - It never lowers `best_streak` and never moves `last_play_day` back; its postcondition checks both.
   - `current_streak` follows the login rule, so a gap before a replayed day resets it to 1. The postcondition does
     not check `current_streak`; the PG17 repair-pair log shows each row's designed value.
6. **Follow-up, not here:** making a returning player reload onto the current build sooner changes what the player
   sees during boot (PERF-010 history), so it needs Zac's pick.

## Order

1. `preimage.sql` (read-only, wrapper-safe). Expect `login_md5 = ea47cde1...`, `receipt_fn_absent`, `receipt_hook_absent`,
   `receipt_user_triggers = 1`, `audit_absent`, `lock_bodies_match = 5`. `repair_candidates` = the count `repair.sql`
   would touch; it must equal `repair.sql`'s `v_expected` (0 at 21:10:57 UTC).
2. `apply.sql` (owner box on its sha256). `CREATE TRIGGER` takes a SHARE ROW EXCLUSIVE lock on
   `mazer_cycle_receipts` (lock_timeout 3s): while it waits for that lock and until the apply commits, level
   completions queue behind it, for up to about 3 s. If it cannot get the lock in 3 s, the apply fails and writes
   nothing; run it again.
3. `postimage-readback.sql` (read-only). Expect present, `hook_enabled = 'O'`, definer, `fn_md5` = the body md5 printed
   by `scratch-test/make-sums.mjs`, `client_exec = false`, login md5 unchanged.
4. Only if step 1 showed `repair_candidates` above 0 (Decision 5; not needed at 21:10:57 UTC): set `v_expected`, re-hash,
   own owner box, `repair.sql`, then `postimage-readback.sql` again (`audit_present = 1`, `repair_candidates = 0`).
   Lock window: while `repair.sql` holds SHARE ROW EXCLUSIVE on `mazer_streak_states` (from its lock to commit), every
   write to that table waits. Sign-in, play and claim calls wait up to their 3 s lock timeout and then fail with `55P03`.
   A finished level's receipt trigger waits up to its 3 s lock timeout, then gives up with a WARNING: the level and its
   receipt still commit, but that receipt does not record the day (a later receipt or sign-in that UTC day still does;
   if none comes, that day is lost). The window should be short: the scans read `mazer_cycle_receipts` without an index
   on `created_at`, `receipt_rows = 28084` at 21:10:57 UTC. Not measured on live. The repair fills only days after
   `last_play_day`, never a hole inside a streak.
5. Next full UTC day after the apply: `postimage-readback.sql` again. Pass only with `receipts_today > 0` AND
   `missed_today = 0`; with `receipts_today = 0` there was nothing to check, so run it again on a later day. The
   trigger's catch-all only warns into the Postgres log, so this is the proof it writes. `missed_today` above 0 = open
   the logs for `mazer_streak_receipt_login_v1 skipped` and run `rollback.sql` if the cause is not clear. Before any
   apply, at 21:09:48 UTC: `receipts_today = 15`, `missed_today = 0` (her row already holds 2026-12-29).

## Rollback

- `rollback-repair.sql` (run first if the repair ran): rows still exactly as the repair left them go back (a created,
  never-claimed row is deleted; an existing row gets its old values if its claim day is unchanged); rows that moved on
  since are kept and counted; the audit table is dropped.
- `rollback.sql`: drops the trigger and the function. Rows written by the trigger stay (same shape as sign-in rows).

## SQL proposal checklist (`docs/ops/MAZER-SQL-CHANGE-PROCESS.md`)

- [x] **Live capture**: `run-preimage-pack.ps1 -Schemas mazer -Function mazer.mazer_streak_login_v1`, run read-only
  on 2026-12-29. The folder is kept on the workstation (`tmp/streak-receipt-preimage-20261229` under the stack root); its
  `EVIDENCE.txt` is copied here as `live-capture-EVIDENCE-20261229.txt`. The full md5s of the five lock-order bodies
  come from that folder's `01-functions.json` (20:37 UTC) and were confirmed live at 21:09:56 UTC by
  `readback-lock-bodies-20261229.sql` (`readback-fresh-20261229.txt`); each equals the md5 of the repo body named in
  "Lock order" (pin test).
- [x] **Pin source**: the guard md5 `ea47cde1e9689ef709d69c998f3943f5` = `md5_stored` from the capture
  (`guard-md5`: stored = recomputed, body transfer intact). Repository file as-is: the whole 12-27 `apply.sql` is not
  the body; the body between its `$$` markers matches as LF (pin test `mazer-streak-receipt-login-sql.test.ts`).
- [x] **Faithful scratch stub**: PG 17.9 via `scratch-pg.mjs`. `auth.users` is owned by the stub
  `supabase_auth_admin`; the applier `postgres` is not a superuser. The live 12-27 login body is installed from the
  applied file, LF. Stand-in, not live: `mazer_cycle_receipts` (see "Stand-in gap" below).
- [x] **Apply and rollback pair**: `run-pg17-pair.txt` (apply clean, second apply refused, rollback clean, catalog
  equal), and `run-pg17-repair-pair.txt` for the repair.
- [x] **Rollback works for the runner role**: `rollback.sql` drops a trigger on `mazer.mazer_cycle_receipts` (owned by
  the applier), never on `auth.users`, then the function it owns.
- [x] **Mutation and abort tests**: changed login body (PG17 pair, `PREIMAGE_LOGIN_MD5`, catalog unchanged); changed
  `mazer_complete_level` body (PG17 pair, `PREIMAGE_LOCK_MD5`, catalog unchanged); login function missing,
  `mazer_complete_level` missing (`PREIMAGE_MISSING_LOCK_FN`) and repair before apply (`run-pglite.txt`); verbatim
  `repair.sql` on 2 candidates refuses with `REPAIR_ROW_COUNT expected=0 got=2` and leaves no audit table (PG17
  repair-pair and pglite). Wrong owner: N/A. The guard pins a body, not an owner,
  and the new function is created by the applier, so a different login owner does not change what this apply does.
- [x] **Concurrency and cost**: `run-pg17-cost-concurrency.txt`. Numbers and lock order are in "What changes" above.
- [x] **Evidence logs carry sha256 headers**: the three `run-pg17-*.txt` logs, `readback-fresh-20261229.txt` and
  `readback-streak-states-scan-20261229.txt` carry `### tested_file=... sha256=...`; the two readbacks also carry each
  query's `ran_at` and full text, and the pin test checks that text against the committed query file.
  `readback-20261229.txt` is earlier reformatted output: its `### query_file_now=` lines give only the current query
  file's sha256, not proof that text produced its rows. `run-pglite.txt` carries none (supplementary run).
  `SHA256SUMS.txt` lists every file.
- [x] **Independent review**: HOLD on `35ff98e3`, `b77d0d2d`, `44c18151` and `16842388`; each set of findings is fixed
  in the next commit. A new review of this head is still required before any apply.
- [ ] **Fresh read-only preimage** immediately before the apply, with `-IncludeVolatile`: Zac's step, at apply time.
- [ ] **Boxes**: Zac's step. The `apply.sql` sha256. A `repair.sql` box only if that fresh preimage shows
  `repair_candidates` above 0 (Decision 5; 0 at 21:10:57 UTC). Rollback files and hashes are in `SHA256SUMS.txt`.

## Scratch evidence

- `scratch-test/pg17/run-pg17.mjs` on PostgreSQL 17.9, applier = non-superuser `postgres`, live shape built from the real
  applied files (coin ledger, streak claim, streak payout, daily maze v3, boards, login 12-27, and the two completion
  RPCs verbatim from the 20260828153000 migration, so `lock_bodies_match = 5`) plus stand-ins for
  `auth.users.is_anonymous` and a minimal `mazer.mazer_cycle_receipts` with a BEFORE INSERT hook:
  `run-pg17-pair.txt` (apply/rollback pair, catalog equal after rollback, second apply refused; receipts written as
  `authenticated`: no row -> 1, same day no change, gap -> 1 best kept, anonymous skipped, a failing upsert warns and
  the receipt stays, no client execute, md5 = file body, preimage/postimage run; a drifted login body makes the apply
  refuse with `PREIMAGE_LOGIN_MD5`, a drifted `mazer_complete_level` body with `PREIMAGE_LOCK_MD5`, each leaving the
  catalog unchanged; `missed_today` = 0 with `receipts_today` > 0 with the trigger, and 1 for a receipt without it)
  and `run-pg17-repair-pair.txt` (the verbatim `repair.sql` refuses `ROW_COUNT expected=0 got=2` on the seeded 2
  candidates; the pair and the row checks run a copy with only `v_expected = 2` changed, its sha256 in the log; rows as
  designed, every row equal to before after rollback-repair). Both PASS.
- `scratch-test/pglite/run-pglite.cjs` (in-memory, superuser session): 38 checks PASS, `run-pglite.txt`. These include
  the abort tests: login function missing (`PREIMAGE_MISSING_LOGIN`), `mazer_complete_level` missing
  (`PREIMAGE_MISSING_LOCK_FN`), repair before apply (`REPAIR_NEEDS_APPLY`), verbatim repair on 2 candidates
  (`REPAIR_ROW_COUNT`), second apply, and second repair (the repair runs the same `v_expected = 2` copy).
- Read-only readbacks: `readback-20261229.txt` (20:41 UTC, the cause; earlier output, reformatted, see its banner),
  `readback-fresh-20261229.txt` (21:09:48-21:10:57 UTC: preimage, postimage, lock bodies, activity since 2026-12-01,
  cause, builds since 2026-12-24, the reported account's row) and `readback-streak-states-scan-20261229.txt`
  (21:55:14 UTC: every live function, view and user trigger that mentions `mazer_streak_states`); the last two carry
  each block's query file sha256, run time and query text.
- Stand-in gap: the scratch receipts table lets `authenticated` insert directly (`check (true)`); live has FORCE RLS,
  select-only for clients, and inserts through definer RPCs with `on conflict do nothing`. Not covered: the trigger
  firing inside those RPCs, and an AFTER trigger on a suppressed duplicate (it does not fire, which is harmless).
- `rollback-repair.sql` cannot tell a repaired day from a real sign-in later that same UTC day (the sign-in finds the
  day already held and changes nothing). So it deletes a repair-created row, and it also puts an existing row's old
  values back (its claim day unchanged), even if the player really signed in later that day. Her next sign-in or
  finished level that day records the day again.
- `run-pg17-cost-concurrency.txt`: PASS. It covers:
  - cost: trigger off vs on, 2,000 receipts, 3 runs;
  - (a) sign-in held open, then a receipt for the same account;
  - (b) receipt transaction held open, then a sign-in;
  - (c) sign-in held 4.5 s: the receipt gives up the streak write at 3 s with a warning, and the receipt commits.
  - No deadlock in any run, and the end row is correct each time.
  - Not exercised: lock waits on the real completion RPC bodies; the lock order above is read from the live bodies.
  - The repair takes the same share-row-exclusive lock as the 12-27 backfill; that concurrency run is
    `mazer-streak-login-20261227/scratch-test/pg17/run-pg17-concurrency.txt`.
- Repo pin test: `tests/reset/mazer-streak-receipt-login-sql.test.ts` (trigger upsert = login upsert, guards, hashes).
