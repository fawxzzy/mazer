# Daily maze size v3 (Endless level-100 start) - PROPOSAL, NOT APPLIED

**Status: PROPOSAL only (2026-12-28, lane daily-redo, PR #955).** Nothing here has touched the live database or the
deployed Edge Function. There is no `apply.sql` yet on purpose: the SQL is written from this plan, scratch-tested and
hashed in its own package, and applied only after Zac's box on the exact `apply.sql` sha256 and the exact Edge Function
bundle sha256 (`docs/ops/MAZER-SQL-CHANGE-PROCESS.md`). Design: `docs/ops/MAZER-DAILY-MAZE.md` (section Daily redo).

## The pick

Zac 2026-12-28: "start the Daily at the size Endless reaches at level 100". Endless level 100 is scale 30.9459
(`src/legacy-runtime/legacyBoardScale.ts` `resolveLegacyBoardScaleForLevelRule3`, size rule 3 = `LEGACY_BOARD_SIZE_RULE_LATEST`;
the complexity clamp at 99 in `legacyProgression.ts` does not cap the board level). On a square board that is 31 x 31
(odd, the core's lattice); levels 99 and 101 give 31 x 31 too. Pinned by `tests/legacy-runtime/dailyRedo.test.ts`.

Proposed weekday ladder (Mon..Sun UTC): `[31, 31, 33, 33, 35, 35, 37]` (client constant `DAILY_REDO_SIZE_BY_WEEKDAY`
in `src/legacy-runtime/dailyRedo.ts`). It keeps the shipped ladder's weekly growth and stops at 37: build time on a
desktop (140 days each, 0 failures) p50/max 31: 2.4/21 ms, 35: 3.5/8 ms, 37: 8.3/131 ms, 41: 53.5/280 ms. Switch and
key counts per weekday stay as they are. A flat 31 every day is the one-line alternative (open choice for Zac).

## Why the size is server-pinned

There is ONE maze core, `src/legacy-runtime/dailyMazeCore.ts`. The client builds the maze from it and the Edge Function
`supabase/functions/mazer-daily-submit/` imports the same file (`submit.ts`, `verify.ts`) to replay every finish. The
deployed function is the esbuild bundle from `scripts/daily/bundle-daily-submit.mjs` (deployed sha256
`22580b099ec3c21ac8eb8c9faf69bd235aacf725810b6a026a11a163c21f7005`). The seed string and the fingerprint carry
`DAILY_MAZE_VERSION` (2) and the size, so a client on a new ladder against the old server fails every replay. The older
copy in `../mazer-daily-maze-20261218/edge-function/` is superseded history and stays untouched.

## Edit list (one PR, shipped together)

1. Core, `src/legacy-runtime/dailyMazeCore.ts`: `DAILY_SIZE_BY_WEEKDAY` to the ladder above; `DAILY_MAZE_VERSION` 2 -> 3.
   Recommended: keep the v2 ladder beside it and build by the attempt's version (`DAILY_SIZE_BY_VERSION = { 2: [...], 3: [...] }`)
   so a try started before the cutover still replays.
2. Client: nothing else; `DAILY_SERVER_MAZE_VERSION` follows the core (`dailyRetryContract.ts`), the preview override in
   `dailyRedo.ts` / `legacyDailyLabHost.ts` becomes unnecessary for the live ladder (keep `dailySize=N` for previews).
3. Edge Function: rebuild with `node scripts/daily/bundle-daily-submit.mjs`, record the new bundle sha256, redeploy
   `mazer-daily-submit` (owner box on that sha256). `submit.ts:153` checks `ctx.mazeVersion !== DAILY_MAZE_VERSION`:
   with the recommended version map it accepts 2 and 3 for the cutover day.
4. SQL (new package, from the live v3 functions in `../mazer-daily-maze-20261220-v3/apply.sql`): `c_version constant
   integer := 2` -> `3` in `mazer.mazer_daily_start_v1` and `mazer.mazer_daily_retry_v1` (the only two `c_version`
   constants; both reject other versions with reason `maze-version`). With the recommended cutover window, accept
   `p_maze_version in (2, 3)` for one UTC day, then a follow-up drops 2. No table change: `maze_version` is already a
   column (check `between 1 and 1000`). Rollback = the same two functions with `c_version := 2` (preimage read fresh,
   read-only, before the apply).
5. Tests that pin version 2 and move with it: `tests/legacy-runtime/dailyMazeCore.test.ts` (version),
   `dailyMazeServerParity.test.ts` (SQL `c_version` equals the core's), `dailyMazeVerify.test.ts`,
   `dailySubmitBundle.test.ts`, fixtures `tests/fixtures/daily-maze-retry-contract*.json` (`mazeVersion: 2`), and
   `tests/legacy-runtime/dailyRedo.test.ts` (live ladder still 15..25).

## Order and risk

- Ship at a UTC day boundary. Without the version map, any order leaves a window where one side says 2 and the other 3:
  old clients get `maze-version` on start/retry and in-flight tries fail replay. With the map plus `in (2, 3)` the
  window is closed: Edge Function first, then SQL, then the client deploy, then the drop-2 follow-up a day later.
- Phone cost: 37 x 37 builds in up to 131 ms on a desktop; check a real phone before the apply (not measured).
- Leaderboards: a bigger maze changes the time scale; the board is per day, so days do not mix.

## Needs Zac

- Pick: the ladder above or a flat 31.
- Box: the new SQL package sha256 and the new bundle sha256, after scratch-test and an independent review.
