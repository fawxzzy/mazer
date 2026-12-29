# Daily salt early (Enter has no wait) - PROPOSAL, NOT APPLIED

**Status: PROPOSAL only (2026-12-29, lane daily-redo, PR #955).** Nothing here has touched the live database or the
deployed Edge Function, and the client change behind it is stub-only (flag `dailyRedo`, fake server). There is no
`apply.sql` yet on purpose: the SQL is written from this plan, scratch-tested and hashed in its own package, and applied
only after Zac's box on the exact `apply.sql` sha256 and the exact Edge Function bundle sha256
(`docs/ops/MAZER-SQL-CHANGE-PROCESS.md`). Sibling proposal: `../mazer-daily-size-20261228/README.md`.

## The pick

Zac 2026-12-29: "the server hands out the try salt early so Daily Enter has no wait". Today the salt (and so the seed,
`dailySeedForDate(day, salt)`) arrives only in the `mazer_daily_start_v1` / retry answer after Enter, so the worker can
build the maze only after the tap: 1.0-1.4 s of wait (iPhone SE harness: 1117 ms, `scripts/test-harness/dailyMatch.mjs`).
With the salt known while the player rests on the Daily card, the worker builds the maze first and Enter finds it ready.

## Client contract (built, stub-only)

- `mazer_daily_state_v1` answer gains an optional `nextTry: { tryNo, salt }`:
  `src/legacy-runtime/dailyServerClient.ts` `parseUpcoming` (missing or invalid -> `null`; the state read never fails on it),
  `DailyServerState.upcoming`, `DailyTrySnapshot.upcoming`, `session.refresh()` (read-only re-read).
- The mode select announces it (`legacyModeSelectLayer.ts` `announceUpcomingTry`), the scene builds that seed in the worker
  slot only while the Daily card is selected (`MenuScene.prefetchDailyGameMaze`), Enter takes the finished maze
  (`armDailyGameMazeHold`). The fake server (`dailyStubServer.ts`) already answers `nextTry`.
- The live path is untouched: `if (!server.stub)` skips the announce, so with the live server nothing is built early and
  Enter behaves exactly as shipped.

## Server change needed (Edge Function + SQL)

1. `mazer_daily_state_v1`: add `nextTry` to the answer.
   - `tryNo` = the running try's own number, else the next one: free try 1 only when the user has no try today; a paid
     retry only while `retriesLeft > 0` (and the user can afford it; otherwise `nextTry` is absent).
   - `salt` = `HMAC(server secret, user_id | day | tryNo)` (hex, the same 16-char shape `isValidDailySalt` accepts), so it
     is idempotent: reading state twice, then Enter (`mazer_daily_start_v1`) or retry returns the SAME salt. Start/retry
     must derive their salt the same way so the early salt and the started try's salt are one value.
   - Issuing a salt consumes no try, no coins and writes no attempt row; it is a pure function of (secret, user, day, tryNo).
2. Only the authenticated user gets their own salt; never in a leaderboard or share payload.
3. Fairness (the salt exists so nobody can pre-solve before a scored try): record `salt_issued_at` the first time a
   `nextTry` is served per (user, day, tryNo). The ranking clock becomes
   `finishAt - min(enterAt, salt_issued_at + PREFETCH_GRACE_MS)` with `PREFETCH_GRACE_MS` about 3000, so resting on the card
   and pre-solving buys at most the grace; the maze is never shown before Enter (the client builds it in the worker only).
   Pick: the grace length (default 3000 ms).
4. Replay and verification are unchanged: `mazer-daily-submit` still replays the finish against the Daily core maze for the
   try's salt and tryNo (`submit.ts`, `verify.ts`).
5. The redo path stays stub-only until the live server also replays against the Endless engine maze (a separate card): this
   proposal is only worth shipping together with that.

## Rollback

`nextTry` is additive. Drop it from the state answer (or ignore it): the client treats a missing `nextTry` as "no early
salt" and Enter waits as before. No table change except the `salt_issued_at` column (additive, nullable).

## Needs Zac (database item, owner box)

- The SQL (state function + `salt_issued_at`) and the Edge Function bundle, each with its sha256, not applied, not deployed.
- Pick: `PREFETCH_GRACE_MS` (3000 default).
