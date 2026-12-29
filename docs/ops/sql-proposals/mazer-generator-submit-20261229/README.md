# Mazer Generator submit contract - PROPOSAL, NOT APPLIED

**Status: PROPOSAL only (2026-12-29, lane daily-redo, PR #955).** Nothing here has touched the live database or the
deployed Edge Function. There is no `apply.sql` on purpose: the change is written from this plan, scratch-tested and hashed
in its own package, and applied only after Zac's box on the exact Edge Function bundle sha256
(`docs/ops/MAZER-SQL-CHANGE-PROCESS.md`). Sibling proposals: `../mazer-daily-salt-early-20261229/README.md`,
`../mazer-daily-size-20261228/README.md`.

## Why

Zac 2026-12-29: the game has ONE maze generator (the Mazer Generator, `createLegacyMaze`) and every mode is a config over
it. PR #955 deleted the client's second generator (`buildDailyMaze`) and its Daily screens. The deployed Edge Function
`mazer-daily-submit` still rebuilds the maze with the frozen v1 copy of that second generator
(`supabase/functions/mazer-daily-submit/dailyMazeCore.ts`) and replays the move list on it, so a finish from the new client
would be rejected as a maze mismatch.

**Consequence until this is applied: live Daily play is OFF.** The client ships the Daily mode config and the new submit
call, but `DAILY_SERVER_ACCEPTS_MAZER_GENERATOR = false` (`src/legacy-runtime/dailyRetryContract.ts`) keeps the app on the
calm "not open yet" screen (`src/ui/daily/dailyUnavailableScreen.ts`). Flip that constant and the `dailyRedo` default only
after the server change below is applied and read back.

**Daily mazes carry no coins (Zac 2026-12-29).** The Daily mode config sets `coins: 'none'`; level coins are planned on the client after the maze is built, so the maze the server re-derives is unchanged and Option A and Option B are unaffected. The server's own Daily payouts (finish, streak, rank coins) are untouched.

## Client contract (built)

Request body of `mazer-daily-submit`, new `contract: "mazer-generator-v1"`:

| field | meaning |
|---|---|
| `contract` | the literal `mazer-generator-v1` (a missing value means the old v1 body) |
| `day`, `tryNo` | as today |
| `moves` | `U D L R` string, as today |
| `clientMs` | as today (informational; the server ranks by its own clock) |
| `width`, `height` | tiles of the maze the player played |
| `fingerprint` | `mazerMazeFingerprint` (`src/legacy-runtime/mazerGeneratorModes.ts`): 32 hex = four FNV-1a passes over `mazer-generator-v1\|WxH\|rows\|s<start>\|g<goal>\|r<seed>` |

## Server change needed (Edge Function, no table change)

1. Bundle the Mazer Generator (`createLegacyMaze` and the Daily mode config in `mazerGeneratorModes.ts`) into the function,
   the way `scripts/daily/bundle-daily-submit.mjs` bundles the v1 core today (one self-contained file, owner approves its
   sha256). Keep the frozen v1 core in the bundle until no client sends the old body.
2. `verify.ts`, new branch for `contract === "mazer-generator-v1"`: re-derive today's maze from (day, salt, tryNo) and the
   Daily mode config, compare `fingerprint`, then replay `moves` with the game's own step rules (keys and Switches included),
   same verdicts and failure reasons as today.
3. Plausibility and ranking are unchanged (`isPlausibleDailyTime`, server clock, tie order).
4. Old-body requests keep going to the v1 path, so rollback of the client is not blocked.

## Open: viewport dependence of the maze (owner pick)

The Mazer Generator sizes a board from the screen (aspect ratio, grid growth, HUD keep-out, scale). One shared Daily maze
must not depend on the phone. Options:

- **A.** The client also reports the generator inputs (`aspectRatio`, `gridGrowth`, `hudKeepOut`, `scale`, device profile)
  and the server clamps them to an allowed envelope before re-deriving. Keeps the player's real board; the server must trust
  and bound client inputs, so the "same maze for everyone" promise weakens to "same seed".
- **B (recommended).** Pin the viewport inputs inside the Daily mode config (one fixed profile, the weekday size ladder
  gives width x height). Everyone gets the identical maze and the server needs no client inputs. Changes the look of the
  Daily on phones that are not the pinned shape (letterboxed board), so it is Zac's pick.

The client already sends `width`/`height`; today the Daily config sizes from the ladder (`DAILY_REDO_SIZE_BY_WEEKDAY`).

## Not verified (UNVERIFIED)

- Server CPU cost of `createLegacyMaze` inside the Edge Function (the level generator takes up to about 3 s per board in the
  worker; a bundled Daily-size build must be timed under Deno before the box).
- The Key / Switch layer is applied after the base maze; the fingerprint covers grid, size, start, goal and seed only. The
  replay must apply the same layer from the same seed, or a route through a Key gate could be mis-judged. A scratch test must
  cover it.
- Whether the Deno bundler follows the Generator's import graph (the same doubt that made the v1 core import-free).

## Rollback

Edge Function only: redeploy the previous bundle (v1 core, current sha256 in
`docs/ops/sql-proposals/mazer-daily-maze-20261220-v3/`). The client then stays on the "not open yet" screen
(`DAILY_SERVER_ACCEPTS_MAZER_GENERATOR = false`). No data change to undo.

## Needs Zac (owner box)

- Pick A or B above.
- The Edge Function bundle sha256 (after scratch test and independent review), not deployed.
- Then the one-PR flip: `DAILY_SERVER_ACCEPTS_MAZER_GENERATOR = true` and the `dailyRedo` default.
