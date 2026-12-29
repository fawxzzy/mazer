# Login streak from finished levels (receipt trigger) - SQL proposal

Status: **PROPOSED, NOT APPLIED.** Written 2026-12-29 for Zac's report: "the streak board shows me and max5th, but
unicornxxbb played yesterday and her streak never went to 1 and she isn't on the board."
Applying needs, per `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`: a fresh read-only `preimage.sql`, an independent review, and
Zac's owner box naming the sha256 of `apply.sql` (full hashes in `SHA256SUMS.txt`). `repair.sql` is a SEPARATE optional
box after the apply.

**Dependency (the preflight refuses otherwise):** the login-streak proposal applied 2026-12-27
(`mazer-streak-login-20261227`). The guard pins the LIVE body of `mazer.mazer_streak_login_v1(uuid)` to md5
`ea47cde1e9689ef709d69c998f3943f5` (read-only readback 2026-12-29 = the 12-27 file body). Any other body refuses with
`MAZER_STREAK_RECEIPT_LOGIN_PREIMAGE_LOGIN_MD5 live=<md5>` and writes nothing.

## Why (evidence, read-only, 2026-12-29)

- The account is a real signed-in (non-anonymous) account that passes the board filter (named, not hidden).
- It has **no** `mazer_streak_states` row, while it has 15 cycle receipts on UTC 2026-12-29 (04:38-04:58), and no coin
  events, seen markers, mail rows or daily attempts at all.
- Those receipts carry `hazardScheduleVersion` 3; current builds send 4. The build that sent them predates the streak,
  coin and seen-marker code: a weeks-old copy served by the PWA precache. MAZER-PWA-006 applies an update only when the
  page is hidden AND the menu is idle, so a returning player plays the whole visible session on the old build.
- The login streak is written only by client calls: `mazer_streak_login_v1` (12-27) and its fallback
  `mazer_streak_play_v1` (`src/legacy-runtime/legacyStreakSync.ts`, same rule). An old build makes neither, so
  the row is never created, the badge cannot reach 1, and the board (which lists only accounts with a row, 12-27
  Decision 4) leaves the player out. Same pattern: one more signed-in account sent a receipt on 2026-12-26 from a
  pre-2026-11-29 build.
- Every build since 2026-08 writes a cycle receipt through the security-definer completion RPCs
  (`mazer_complete_level`, `mazer_complete_ai_level`), so a receipt is a server-seen proof that the account played on
  that UTC day, whatever build it runs.

Category: **claim path** (the only writer is a client call). Not account vs guest, not the board filter; the UTC day
boundary (12-27 Decision 5) only explains why her evening "yesterday" is UTC 2026-12-29.

## What changes

| Object | Change |
| --- | --- |
| `mazer.mazer_streak_receipt_login_v1() -> trigger` | NEW. SECURITY DEFINER (owner postgres), `search_path ''`, `lock_timeout 3s`. For `new.user_id`, on the server's UTC day, runs the SAME upsert as `mazer_streak_login_v1` (first day 1, yesterday +1, gap 1, best = max, once per UTC day). Skips anonymous accounts. Everything that touches another table is inside one `exception when others` block that raises a WARNING: a streak problem never fails a level completion. No client role may execute it. |
| trigger `mazer_streak_receipt_login_after_insert` | NEW. `AFTER INSERT ON mazer.mazer_cycle_receipts FOR EACH ROW`. The existing BEFORE INSERT hook is untouched. |

Not changed: the `mazer_streak_states` shape, the login/state/play/claim/board functions, receipt columns, coins, any
existing row. No client change. On a current build the sign-in call usually records the day first and the trigger's
`where t.last_play_day < v_today` then does nothing. Exception (not verified on a device): a session that runs past
UTC midnight now gets the new day from its first finished level instead of at the next sign-in.

Known costs (review 2026-12-29, P3): the upsert's ON CONFLICT locks the player's streak row even when its WHERE is false,
until the completion RPC commits; a sign-in or claim racing the same player's level finish can wait or be the deadlock
victim (trigger-side errors are caught, the receipt stays). The trigger uses `now()`, so a future receipt backfill would
stamp today for every account it touches: disable the trigger for any backfill.

## Decisions

1. **Trust model** stays the 12-27 one (Decision 2): the day is the server's clock, never a client time. A receipt is
   written only by the authenticated completion RPCs, so it proves "this account played today" at least as well as the
   sign-in call does.
2. **Claim** is unchanged (12-27 Decision 6): a finished level qualifies the day the same way a sign-in does.
3. **Anonymous accounts are skipped**, matching the client gate that never syncs them.
4. **Never fail the receipt.** A receipt is the record of a finished level; the streak is secondary. Any error in the
   trigger body is caught and logged as a WARNING.
5. **Repair is its own box.** `apply.sql` writes no existing row. `repair.sql` (optional) replays receipt days on or
   after 2026-12-27 (the day the login streak went live) for signed-in accounts whose row does not hold that day.
   Read-only readback 2026-12-29: exactly 1 account (no row; receipts on 2026-12-29 only) -> `1/1/2026-12-29`.
6. **Follow-up, not here:** making a returning player reload onto the current build sooner changes what the player
   sees during boot (PERF-010 history), so it needs Zac's pick.

## Order

1. `preimage.sql` (read-only, wrapper-safe). Expect `login_md5 = ea47cde1...`, `receipt_fn_absent`, `receipt_hook_absent`,
   `receipt_user_triggers = 1`, `audit_absent`. `repair_candidates` = the count `repair.sql` would touch.
2. `apply.sql` (owner box on its sha256).
3. `postimage-readback.sql` (read-only). Expect present, `hook_enabled = 'O'`, definer, `fn_md5` = the body md5 printed
   by `scratch-test/make-sums.mjs`, `client_exec = false`, login md5 unchanged.
4. Optional, own owner box: `repair.sql`, then `postimage-readback.sql` again (`audit_present = 1`, `repair_candidates = 0`).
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
- `scratch-test/pglite/run-pglite.cjs` (in-memory, superuser session): 29 checks PASS, `run-pglite.txt`.
- Stand-in gap: the scratch receipts table lets `authenticated` insert directly (`check (true)`); live has FORCE RLS,
  select-only for clients, and inserts through definer RPCs with `on conflict do nothing`. Not covered: the trigger
  firing inside those RPCs, and an AFTER trigger on a suppressed duplicate (it does not fire, which is harmless).
- `rollback-repair.sql` deletes a repair-created row even if the player really signed in later that day; her next
  sign-in recreates it.
- NOT exercised: lock waits between two live sessions. The repair takes the same share-row-exclusive lock as the 12-27
  backfill, whose concurrency run is `mazer-streak-login-20261227/scratch-test/pg17/run-pg17-concurrency.txt`.
- Repo pin test: `tests/reset/mazer-streak-receipt-login-sql.test.ts` (trigger upsert = login upsert, guards, hashes).
