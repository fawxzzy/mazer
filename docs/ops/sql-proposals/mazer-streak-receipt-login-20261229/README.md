# Login streak from finished levels (receipt trigger) - SQL proposal

Status: **PROPOSED, NOT APPLIED.** Written 2026-12-29 for Zac's report: "the streak board shows me and max5th, but
unicornxxbb played yesterday and her streak never went to 1 and she isn't on the board."
Applying needs, per `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`: a fresh read-only `preimage.sql`, an independent review, and
Zac's owner box naming the sha256 of `apply.sql` (full hashes in `SHA256SUMS.txt`). `repair.sql` is a SEPARATE box
after the apply. It is needed for the reported player: `apply.sql` alone records only days after it is applied.

**Dependency (the preflight refuses otherwise):** the login-streak proposal applied 2026-12-27
(`mazer-streak-login-20261227`). The guard pins the LIVE body of `mazer.mazer_streak_login_v1(uuid)` to md5
`ea47cde1e9689ef709d69c998f3943f5` (read-only readback 2026-12-29 = the 12-27 file body). Any other body refuses with
`MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_LOGIN_MD5 live=<md5>` and writes nothing.

## Why (evidence, read-only, 2026-12-29)

- The account is a real signed-in (non-anonymous) account that passes the board filter (named, not hidden), and it has
  no streak row. Saved read-only output: `readback-20261229.txt` (query `readback-cause-20261229.sql`, ran
  2026-12-29T20:41:41Z, usernames only).
- It has **no** `mazer_streak_states` row, while it has 15 cycle receipts on UTC 2026-12-29 (04:38-04:58), and no coin
  events, seen markers, mail rows or daily attempts at all.
- Those receipts carry `hazardScheduleVersion` 3; current builds send 4. The build that sent them predates the streak,
  coin and seen-marker code: a weeks-old copy served by the PWA precache. MAZER-PWA-006 applies an update only when the
  page is hidden AND the menu is idle, so a returning player plays the whole visible session on the old build.
- The login streak is written only by client calls: `mazer_streak_login_v1` (12-27) and its fallback
  `mazer_streak_play_v1` (`src/legacy-runtime/legacyStreakSync.ts`, same rule). An old build makes neither, so
  the row is never created, the badge cannot reach 1, and the board (which lists only accounts with a row, 12-27
  Decision 4) leaves the player out.
- She is the only account affected right now. Since 2026-12-24, receipts came from 2 accounts (`readback-20261229.txt`,
  query `readback-builds-20261229.sql`): hers, and one with a single receipt on 2026-12-26 with no hazard version in
  it. That second account already has a streak row, so it is not affected. An earlier draft of this README called it
  a second case; the saved readback does not support that, so the claim is withdrawn.
- Every build since 2026-08 writes a cycle receipt through the security-definer completion RPCs
  (`mazer_complete_level`, `mazer_complete_ai_level`), so a receipt is a server-seen proof that the account played on
  that UTC day, whatever build it runs.

Category: **claim path** (the only writer is a client call). Not account vs guest, not the board filter; the UTC day
boundary (12-27 Decision 5) only explains why her evening "yesterday" is UTC 2026-12-29.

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
`authenticated` role has `statement_timeout=8s`, `readback-20261229.txt`). The trigger's `lock_timeout 3s` ends its
wait for the streak row first, with a WARNING (`55P03`), and the receipt commits (PG17 `cost-concurrency` (c)). So a
streak error never fails a level completion, except when the completion has already spent about 5 s or more before
its receipt insert. That case would hit the same timeout without the trigger.

Lock order (live bodies, read-only 2026-12-29; md5 in brackets):
- `mazer_complete_level` [d129e058] and `mazer_complete_ai_level` [4cdfa990]: lock the account's progression row
  (`for update`), insert the receipt (the trigger then locks the streak row), update the progression row, commit.
- `mazer_streak_login_v1` [ea47cde1], `mazer_streak_play_v1` [038e4e76] and `mazer_streak_claim_v1` [03e81eec]: lock
  only the streak row.
- `mazer_coin_sync_v1` [0858cba1]: takes its own advisory lock, then plain-reads the progression and streak rows (no
  row lock).
- No other live `mazer` function touches `mazer_streak_states`.

No function holds the streak row while it waits for a progression row, so there is no lock cycle and no deadlock
between these calls. A sign-in or claim that races the same player's level finish waits until that completion
commits. A completion waits for an open sign-in for at most 3 s. Measured: (a) 1.30 s and (b) 1.15 s of waiting behind a
held 1.5 s transaction; (c) shows the 3 s cut-off (3.07 s).

Cost (PG17 stand-in, 2,000 receipts, median of 3 runs): the trigger adds 0.038 ms per receipt in the steady state (the
row already holds today; 0.009 ms off, 0.047 ms on, committed log). The first receipt of a player's UTC day inserts or updates one row, once.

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
5. **Repair is its own box, and the reported player needs it.** `apply.sql` writes no existing row. With `apply.sql`
   alone, the reported account stays off the board until she finishes another level after the apply, and her 12-29
   day is never recorded. Only `repair.sql` gives her `1/1/2026-12-29` now. It replays receipt days on or after
   2026-12-27 (the day the login streak went live) for signed-in accounts whose row does not hold that day. Read-only
   readback 2026-12-29: exactly 1 account (no row; receipts on 2026-12-29 only) -> `1/1/2026-12-29`.
   - It never lowers `best_streak` and never moves `last_play_day` back; its postcondition checks both.
   - `current_streak` follows the login rule, so a gap before a replayed day resets it to 1. The postcondition does
     not check `current_streak`; the PG17 repair-pair log shows each row's designed value.
6. **Follow-up, not here:** making a returning player reload onto the current build sooner changes what the player
   sees during boot (PERF-010 history), so it needs Zac's pick.

## Order

1. `preimage.sql` (read-only, wrapper-safe). Expect `login_md5 = ea47cde1...`, `receipt_fn_absent`, `receipt_hook_absent`,
   `receipt_user_triggers = 1`, `audit_absent`. `repair_candidates` = the count `repair.sql` would touch.
2. `apply.sql` (owner box on its sha256).
3. `postimage-readback.sql` (read-only). Expect present, `hook_enabled = 'O'`, definer, `fn_md5` = the body md5 printed
   by `scratch-test/make-sums.mjs`, `client_exec = false`, login md5 unchanged.
4. Own owner box, needed for the reported player (Decision 5): `repair.sql`, then `postimage-readback.sql` again (`audit_present = 1`, `repair_candidates = 0`).
   Before it, read `receipt_rows` from `preimage.sql`: the scan on `created_at` has no index and holds SHARE ROW
   EXCLUSIVE, so sign-ins queue (up to the 3 s lock timeout) while it runs. The repair fills only days after
   `last_play_day`, never a hole inside a streak. Read-only readback 2026-12-29 20:22 UTC: `receipt_rows = 28084`,
   `repair_candidates = 1`, and `missed_today = 1` before any apply (the live check already sees the miss).
5. Next full UTC day after the apply: `postimage-readback.sql` again, expect `missed_today = 0`. The trigger's catch-all
   only warns into the Postgres log, so this is the proof it writes. Nonzero = open the logs for
   `mazer_streak_receipt_login_v1 skipped` and run `rollback.sql` if the cause is not clear.

## Rollback

- `rollback-repair.sql` (run first if the repair ran): rows still exactly as the repair left them go back (a created,
  never-claimed row is deleted; an existing row gets its old values if its claim day is unchanged); rows that moved on
  since are kept and counted; the audit table is dropped.
- `rollback.sql`: drops the trigger and the function. Rows written by the trigger stay (same shape as sign-in rows).

## SQL proposal checklist (`docs/ops/MAZER-SQL-CHANGE-PROCESS.md`)

- [x] **Live capture**: `run-preimage-pack.ps1 -Schemas mazer -Function mazer.mazer_streak_login_v1`, run read-only
  on 2026-12-29. The folder is kept on the workstation (`tmp/streak-receipt-preimage-20261229` under the stack root); its
  `EVIDENCE.txt` is copied here as `live-capture-EVIDENCE-20261229.txt`. The completion and coin-sync bodies for the
  lock order came from read-only `pg_proc` readbacks the same day (md5s listed above).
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
- [x] **Mutation and abort tests**: changed login body (PG17 pair, `PREIMAGE_LOGIN_MD5`, catalog unchanged); login
  function missing and repair before apply (`run-pglite.txt`). Wrong owner: N/A. The guard pins a body, not an owner,
  and the new function is created by the applier, so a different login owner does not change what this apply does.
- [x] **Concurrency and cost**: `run-pg17-cost-concurrency.txt`. Numbers and lock order are in "What changes" above.
- [x] **Evidence logs carry sha256 headers**: the three `run-pg17-*.txt` logs and `readback-20261229.txt` carry
  `### tested_file=... sha256=...`. `run-pglite.txt` does not (supplementary run). `SHA256SUMS.txt` lists every file.
- [x] **Independent review**: HOLD on `35ff98e3` and HOLD on `b77d0d2d`; both sets of findings are fixed in the next
  commit. A new review of this head is still required before any apply.
- [ ] **Fresh read-only preimage** immediately before the apply, with `-IncludeVolatile`: Zac's step, at apply time.
- [ ] **Boxes**: Zac's step. Two separate boxes: `apply.sql` sha256, then `repair.sql` sha256 (the reported player
  needs the second one, Decision 5). Rollback files and hashes are in `SHA256SUMS.txt`.

## Scratch evidence

- `scratch-test/pg17/run-pg17.mjs` on PostgreSQL 17.9, applier = non-superuser `postgres`, live shape built from the real
  applied files (coin ledger, streak claim, streak payout, daily maze v3, boards, login 12-27) plus stand-ins for
  `auth.users.is_anonymous` and a minimal `mazer.mazer_cycle_receipts` with a BEFORE INSERT hook:
  `run-pg17-pair.txt` (apply/rollback pair, catalog equal after rollback, second apply refused; receipts written as
  `authenticated`: no row -> 1, same day no change, gap -> 1 best kept, anonymous skipped, a failing upsert warns and
  the receipt stays, no client execute, md5 = file body, preimage/postimage run; a drifted login body makes the apply
  refuse with `PREIMAGE_LOGIN_MD5` and leaves the catalog unchanged; `missed_today` = 0 with the trigger and 1 for a
  receipt without it) and `run-pg17-repair-pair.txt`
  (repair/rollback-repair pair, rows as designed, every row equal to before after rollback-repair). Both PASS.
- `scratch-test/pglite/run-pglite.cjs` (in-memory, superuser session): 32 checks PASS, `run-pglite.txt`. These include
  the abort tests: login function missing (`PREIMAGE_MISSING_LOGIN`), repair before apply (`REPAIR_NEEDS_APPLY`),
  second apply, and second repair.
- Stand-in gap: the scratch receipts table lets `authenticated` insert directly (`check (true)`); live has FORCE RLS,
  select-only for clients, and inserts through definer RPCs with `on conflict do nothing`. Not covered: the trigger
  firing inside those RPCs, and an AFTER trigger on a suppressed duplicate (it does not fire, which is harmless).
- `rollback-repair.sql` deletes a repair-created row even if the player really signed in later that day; her next
  sign-in recreates it.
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
