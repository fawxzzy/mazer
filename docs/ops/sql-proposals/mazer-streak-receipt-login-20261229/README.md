# Login streak from the auth log-on (sign-in or token refresh) - SQL proposal

The folder name `mazer-streak-receipt-login-20261229` is historical (first draft used level receipts). Nothing here reads
or writes `mazer_cycle_receipts`: finishing a level never moves the streak.

Status: **APPLIED 2026-12-29 21:00 -05:00 (Zac approved: "yes, apply it (apply.sql and the 3-row repair.sql), then verify with a read-only readback").**
`apply.sql` (sha256 `84287a2e7174f0f2846254f6f453b414fb6f8bf55a97e7193beabbf2d8fdac04`) created `mazer.mazer_streak_session_login_v1()` (md5 `e2890c9e87e5bfdd1ad3e3db33c1aae4`) and its 2 hooks on `auth.sessions`;
`repair.sql` (sha256 `d1aaa5af1c6acf197b6d102bdae301b38e4471d170008daab834154657d3b48e`) inserted 3 streak rows (streak rows 4 to 7, `repair_candidates` 3 to 0, audit table 1 entry).
Read-only readback: the 4 original rows unchanged; the 3 new rows are current/best 1/1. Preimage, readbacks and the unrun `rollback.sql` / `rollback-repair.sql` are saved on the operator machine under `C:\ATLAS\tmp\supabase-applies\mazer-960-20261229\` (not committed).
The text below is the original proposal, kept as written. Written 2026-12-29 for Zac's report:
"the streak board shows me and max5th, but unicornxxbb played yesterday and her streak never went to 1 and she isn't on
the board", and his decision on PR #960: "change the logic so a streak day is recorded when the player logs on, not when
they complete a level. Remove the level-receipt trigger path from #960; nothing about finishing a level may move the
streak. Players on an old cached build must still get their login day counted (on sign-in or app open), and the
one-time repair for unicornxxbb stays. Show me the final SQL and row count before anything runs on the database."

Applying needs, per `docs/ops/MAZER-SQL-CHANGE-PROCESS.md`: a fresh read-only `preimage.sql`, an independent review, and
Zac's owner box naming the sha256 of `apply.sql` (full hashes in `SHA256SUMS.txt`). `repair.sql` is a SEPARATE box after
the apply. **Row count: `repair.sql` creates 3 rows** (`repair_candidates = 3`, fresh read-only preimage
2026-12-30 00:10:01 UTC = 2026-12-29 19:10 New York, `readback-preimage-20261229.txt`). `apply.sql` writes no row by itself.

**Dependency (the preflight refuses otherwise):** the login-streak proposal applied 2026-12-27
(`mazer-streak-login-20261227`). The guard pins the LIVE body of `mazer.mazer_streak_login_v1(uuid)` to md5
`ea47cde1e9689ef709d69c998f3943f5` (read-only readback = the 12-27 file body), and the two functions that lock the streak
row (`mazer_streak_play_v1`, `mazer_streak_claim_v1`) to their md5s. Any other body refuses and writes nothing.

## Why (evidence, read-only, 2026-12-29)

- The player ran a weeks-old cached build (`hazardScheduleVersion 3`, older than 2026-12-10, no streak code). It never
  calls `mazer_streak_login_v1` (that RPC exists since 12-27) and calls no RPC at app open (`readback-20261229.txt`,
  `readback-fresh-20261229.txt`). So the streak never moved and the board (best streak, `mazer_streak_states`) left her out.
- The auth server DID see her log on. `readback-login-moment-20261229.txt` (read-only, sb-query): her Mazer-client session
  was created 2026-11-27 and `auth.sessions.refreshed_at` moved to 2026-12-29 22:07:13 UTC, on a session with 5 refresh
  tokens. Over 7 days 57 sessions were touched; `refreshed_at` equals the newest refresh-token time within 2 s on 9 of
  them (the null ones never refreshed in 7 days). `auth.sessions` and `auth.refresh_tokens` are owned by
  `supabase_auth_admin`; the runner `postgres` may create triggers on them (`TRIGGER` privilege) but does not own them.
- Two OAuth clients exist: Mazer `da286bbf-2a57-43b1-a5ea-364f72cf461d` and Fawxzzy Finance `0b4c11cc-...` (created
  2026-12-29). Sessions in 30 days: 58 with the Mazer client, 59 with no client (`readback-oauth-clients-20261229.sql`
  block in `readback-login-moment-20261229.txt`). Auth is shared by every fawxzzy.com product, so the hook must skip other
  products. Player marker (`readback-player-marker-20261229.sql` in `readback-preimage-20261229.txt`): 138 auth users, 35
  Mazer progression rows, 4 streak rows, 0 streak rows without a progression row.
- Missed today: `postimage-readback.sql` reports `missed_today` (Mazer log-ons of the UTC day with no streak day) and `logons_today`. The saved
  run (2026-12-30 00:09 UTC, the UTC day had just rolled) shows 0 and 0 and `session_fn_present = false`, so the "after the apply" check below
  is a before/after comparison on the next full day. An earlier unsaved run the same evening saw 2 missed of 5 log-ons; that count is not evidence here.
- Repair candidates, same evidence basis as the hook: 3 accounts (flags only in `readback-preimage-20261229.txt`), none with
  a level receipt since 12-27. The reported player is not one of them: she signed in on a current build at
  2026-12-29 21:00:29 UTC and her row `1/1/2026-12-29` exists.

## What changes (`apply.sql`, one transaction)

Mechanism in three lines:

1. `mazer.mazer_streak_session_login_v1()` (trigger function, definer, `search_path ''`, `lock_timeout 1s`) runs the same
   upsert as `mazer_streak_login_v1` for the session's user on the server's UTC day.
2. Trigger `mazer_streak_session_login_after_insert` AFTER INSERT ON `auth.sessions` (a sign-in) and trigger
   `mazer_streak_session_login_after_refresh` AFTER UPDATE OF `refreshed_at` ON `auth.sessions` WHEN the value changed (a
   token refresh: the app opening after the 1 h access token expired, then about hourly while it stays open).
3. Skipped: anonymous accounts (the board excludes them), sessions of another OAuth client (Finance), and a session with no
   client unless the account has a `mazer_progression_states` row. The whole body sits inside one exception block that raises a
   WARNING: a streak error or a 1 s lock timeout never fails a sign-in or a token refresh.

The exact moment that counts as "logs on" is: a Mazer session is created (sign-in) OR its token is refreshed (app open
once the access token has expired). Why this moment: it is the only event the old build causes on the server (it calls no
RPC at app open), it is written by the auth server for every build, and it carries the user id and the client.

What each player does:

- (a) **Old build** (no streak code): its sign-in or its next token refresh records the day. First day 1, yesterday +1, a
  gap resets to 1, best kept, once per UTC day (the live login rule; a test pins the upsert equal line for line).
- (b) **New build** that also calls `mazer_streak_login_v1`: whichever runs first writes the day, the other is a same-day
  no-op in either order (`run-pg17-pair.txt`). No double count.
- (c) **Guests / anonymous accounts**: skipped (`auth.users.is_anonymous`), as the board already excludes them. Finance
  sessions and a no-client session of a non-Mazer account are skipped too.
- (d) **Long-lived session, no sign-in** (the reported player's case): the day IS counted at the first token refresh after the
  1 h access token expired, which is the normal app-open path. It is NOT counted if she opens the app within 1 h of the last
  refresh on a new UTC day and closes it before the next refresh (no log-on event reaches the server); a build with the
  streak code covers that by its own login call (the leaderboard lane below).

Moved nothing else: `mazer_cycle_receipts`, the streak table shape, login/state/play/claim/board functions, coins, any row.

## Decisions (and what was rejected)

1. **Server moment = auth.sessions insert + refreshed_at change** (not `auth.users.last_sign_in_at`: hers is 2026-11-27, a
   long-lived session, so it would miss her; not a write inside a state-read RPC: old builds call none at open).
2. **Level receipts rejected by Zac** (#960 first draft): removed everywhere; a pin test fails if any proposal SQL, comments
   stripped, mentions `mazer_cycle_receipts`.
3. **Trigger on a shared auth table is a risk, so it is contained**: catch-all exception block, `lock_timeout 1s` on the function,
   fast exit with no row lock when the day is already recorded (cost 0.077 ms per refresh, `run-pg17-cost.txt`). Not caught: a
   query cancel from outside (PL/pgSQL does not catch `QUERY_CANCELED`); `supabase_auth_admin` has no statement timeout, so only
   a manual cancel can do it. Applying takes a SHARE ROW EXCLUSIVE lock on `auth.sessions` for the CREATE TRIGGER; the apply's
   `lock_timeout 3s` means it gives up with nothing written rather than hold sign-ins.
4. **Lock order, no deadlock**: the hook holds the sessions row, then takes the streak row; `mazer_streak_login_v1`,
   `play_v1` and `claim_v1` take only the streak row (login_v1 is called after the session exists). Scratch tests (5) and (6)
   run both orders with holds up to 2.5 s: both succeed, no deadlock. The apply pins play and claim (the other row lockers).
5. **Repair stays, evidence basis changed**: it used receipts as proof of play; now it uses log-ons (below). Still creates a
   row only for an account that has none.
6. **Safer alternative if Zac declines the auth trigger**: no server hook; rely on the leaderboard lane's client login call plus
   the 3-row repair. Old builds then count only after they update.
7. **Rollback is DROP FUNCTION .. CASCADE** because postgres does not own `auth.sessions` (DROP TRIGGER fails); it is also the
   emergency stop.

## Repair (`repair.sql`, own box, after apply.sql)

CREATE-ONLY: for an account with no streak row, replay the login rule over its log-on days (UTC days of `auth.sessions.created_at`
or `auth.refresh_tokens.created_at` on or after 2026-12-27, with the same client/anonymous/progression filters as the hook), set-wise
(current = the last run of consecutive days, best = longest run). Every created row goes to
`mazer.mazer_streak_receipt_repair_20261229` (closed to clients) so `rollback-repair.sql` undoes exactly this; claims and coins
are never touched. `v_expected = 3`: any other count refuses with `MAZER_STREAK_RECEIPT_REPAIR_ROW_COUNT` and writes nothing, so a
sign-in that creates a row first makes the repair refuse (set `v_expected` to the new count, regenerate `SHA256SUMS.txt`, the new
sha256 is the box). Scratch: 3 rows with the expected values, a 4th candidate refuses, an existing row is untouched, the undo keeps a
claimed row and a row that moved on.

## Fit with the client rework (no client edit here)

The leaderboard lane (branch `claude/leaderboard-login-20261229`) removes the `mazer_streak_play_v1` client fallback and makes the
login call the one client path. This server hook does not depend on it and does not conflict: new builds call
`mazer_streak_login_v1`, old builds are covered by the hook, same-day writes are idempotent. `mazer_streak_play_v1` stays live in the
database (an older client may still call it); it moves the streak only when the client calls it, never a finished level.

## Same-class sweep: does any other proposal let a play or receipt event move a streak?

| spot | file | same bug? | action |
|---|---|---|---|
| `mazer_streak_play_v1` upsert (client play call) | `mazer-streak-claim-20261219/apply.sql:158` | a client-called play event, not a receipt or level trigger | none here; leaderboard lane removes the client fallback; function stays |
| `mazer_streak_claim_v1` update | `mazer-streak-claim-20261219/apply.sql:204` | updates claim fields only, not the day | none |
| `mazer_streak_login_v1` | `mazer-streak-login-20261227/apply.sql:83` | the intended login writer | none |
| login backfill from Daily attempts | `mazer-streak-login-20261227/backfill.sql:90` | one-time, raises from `mazer_daily_attempts` (signed-in proof), not receipts | none |
| triggers on `mazer_cycle_receipts` | `supabase/migrations/20260824170156_mazer_master_schema_parity.sql` | typed-column hook only, no streak write | none; pin test forbids ours |
| `mazer_complete_level` / `mazer_complete_ai_level` | `supabase/migrations/*` | no reference to `mazer_streak_states` in any migration | none |

## Order

1. `preimage.sql` (read-only, one statement, wrapper-safe). Expect `login_md5 = ea47cde1...`, `session_fn_absent`, `receipt_fn_absent`,
   `session_hooks_absent` true, `sessions_user_triggers = 0`, `sessions_owner = supabase_auth_admin`, `runner_can_trigger = true`,
   `lock_bodies_match = 2`.
2. Independent review, then Zac's owner box naming the sha256 of `apply.sql`.
3. `apply.sql`, then `postimage-readback.sql` (expect `session_fn_present`, `hooks_enabled = 2`, `definer`, `fn_md5` = the body md5 printed by
   `scratch-test/make-sums.mjs` = `e2890c9e87e5bfdd1ad3e3db33c1aae4`, `client_exec = false`, `receipt_fn_absent`).
4. Fresh `preimage.sql`; its `repair_candidates` must equal `v_expected` in `repair.sql` (3), then the `repair.sql` box (separate sha256),
   then `postimage-readback.sql` again (`audit_present = 1`, `repair_candidates = 0`).
5. Next full UTC day: `postimage-readback.sql` again; `missed_today = 0` with `logons_today > 0`.

## Rollback

`rollback-repair.sql` FIRST if the repair ran (deletes only untouched unclaimed rows, then drops the audit table), then `rollback.sql`
(one `DROP FUNCTION .. CASCADE`, postcondition: function and both triggers gone, login function present). Rows the hook wrote stay: they
have the shape a sign-in writes and the login rule keeps counting from them.

## SQL proposal checklist (`docs/ops/MAZER-SQL-CHANGE-PROCESS.md`)

- [x] **Live capture**: `live-capture-EVIDENCE-20261229.txt` (read-only preimage pack of the login function, 2026-12-29). Read-only
  readbacks since then: `readback-login-moment-20261229.txt`, `readback-preimage-20261229.txt`, `readback-fresh-20261229.txt`.
- [x] **Pin source**: guard md5 `ea47cde1e9689ef709d69c998f3943f5` = the 12-27 `apply.sql` login body (LF), pinned by the test; play
  `038e4e7680d96194204d81535eefa06d`, claim `03e81eec77c827f4a94d951bb759f551` = the repo bodies.
- [x] **Faithful scratch**: PG 17.9 (`scripts/db-scratch/scratch-pg.mjs`), applier `postgres` not a superuser, stand-in `auth.sessions` and
  `auth.refresh_tokens` owned by `supabase_auth_admin` (live owner), `is_anonymous` column, both OAuth clients' ids. Stand-in, not live:
  GoTrue itself (the "sign-in" and "refresh" are plain insert/update by the owner role).
- [x] **Apply and rollback pair**: `run-pg17-pair.txt`; repair pair: `run-pg17-repair-pair.txt`.
- [x] **Behaviour**: old-build sign-in counts once; same-day sign-in and refresh change nothing; gap -> 1 (best kept); next day +1; new build
  login either order no-op; receipt insert changes nothing (negative control); Finance, anonymous, no-marker skipped; board shows the player;
  rollback restores; drift and missing-column refusals.
- [x] **Failure never blocks auth**: `run-pg17-failure.txt`: upsert error, missing tables, locked row (commits after about 1 s with a warning),
  login_v1 in flight, search_path and lock_timeout settings.
- [x] **Cost**: `run-pg17-cost.txt`, median 0.077 ms extra per token refresh in the steady state.
- [x] **pglite**: not run. The earlier pglite runner modelled the receipt trigger; this design needs a table owned by a second role, two sessions
  and lock timeouts, which pglite (single connection) cannot model, so PG17 is the evidence.
- [x] **Evidence logs carry sha256 headers**: the four `run-pg17-*.txt` logs and the readback `.txt` files (pinned by the test). `SHA256SUMS.txt`
  lists every file.
- [ ] **Independent review** of this head: required before any apply.
- [ ] **Fresh read-only preimage** immediately before the apply: Zac's step. **Boxes**: the `apply.sql` sha256, then the `repair.sql` sha256.

## Not verified

No apply on any database. GoTrue's real write path is inferred from read-only readbacks of `auth.sessions` / `auth.refresh_tokens` (not exercised on
a live auth server). No real phone. The reported player's old build was not re-run.
