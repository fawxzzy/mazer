# Mazer Generator server step (Daily goes live) - Edge Function only, NOT APPLIED

**Status: PROPOSAL (2026-12-30, lane `daily-server-live-20261230`, reworked 2026-12-29 late to Option A).** Nothing here has touched
the live database or the deployed Edge Function. There is NO SQL in this package: the change is one Edge Function bundle.
Process: `docs/ops/MAZER-SQL-CHANGE-PROCESS.md` (Edge Function deploys follow the same box rules). Supersedes the plan in
`../mazer-generator-submit-20261229/README.md` (same contract, now built) and deviates from `../mazer-daily-size-20261228/README.md`
on one point, see "No SQL" below.

Spec (Zac): "Turn Daily on live (no "Coming soon") as soon as the #955 deploy is done and verified, and tell me when I can play it."
Board shape (Zac, 2026-12-29): "Option A, not B. Don't force one shape; each device uses its own shape, consistent per device."

## What changes on the server

`supabase/functions/mazer-daily-submit/` (source; the deployed file is the bundle, `bundle/index.ts` here):

- `submit.ts`: a body with `contract: "mazer-generator-v1"` (32-hex `fingerprint`, optional `width`/`height` 1..250, and `shape`)
  goes to the new branch; any other `contract` value is a 400; a body with no `contract` and a 16-hex fingerprint keeps the old v1
  path byte for byte (the frozen `dailyMazeCore.ts` is still bundled, so an old client keeps working).
- `verify.ts`: `verifyMazerGeneratorSubmission` bounds the `shape`, re-derives today's maze from (day, salt, shape) with the real
  Mazer Generator and the Daily mode config (`DAILY_MODE_CONFIG`, `src/legacy-runtime/mazerGeneratorModes.ts`), compares the
  fingerprint (mismatch = client fault, 422, try kept, like v1), then replays `moves` with the game's own step function
  (`advanceLegacyPlayStep`, Keys in order, locked end star, Switch gates, wraps; `src/legacy-runtime/mazerGeneratorReplay.ts`).
  Verdicts and reasons are the v1 ones: `empty`, `too-long` (the cap is the v1 `w*h*8` and never above 5000 moves), `bad-move`,
  `blocked`, `moves-after-goal`, `not-finished`. One maze per day per device shape: `tryNo` is not part of the maze.
- Daily size ladder is Mon..Sun `[31,31,33,33,35,35,37]` (`DAILY_MODE_SIZE_BY_WEEKDAY`; Zac's L100 pick). It lives in the
  mode config, so the client and the server read one table. The live v1 ladder (15..25) stays for the old path.

## Option A: each device keeps its own board shape (Zac 2026-12-29)

The day fixes the seed, the level, the key stage and the size ladder (the scale). The SCREEN fixes only the board's shape. The client
reduces its screen to five numbers, the scene's own generator inputs for that screen (`MazerDeviceShape`), builds with them, and
sends them with the finish:

| field | meaning | server bound (`MAZER_SHAPE_BOUNDS`) |
|---|---|---|
| `aspectRatio` | board width over height | 0.45 .. 2.2 (the scene's own clamp) |
| `scale` | board scale the generator builds at (the level's scale; lower only on a screen too narrow for the tile floor) | 0.9x the level's scale .. the level's scale (a real screen reaches 0.99x or more) |
| `fraction` | how close the scale sits to the device ceiling (feeds the feeder count) | 0 .. 1 |
| `gridGrowth` | extra rows/cols that fill the screen height, or null | each 0 .. 60 (the generator's own cap) |
| `hudKeepOut` | cells the Menu icon and key counter cover, kept free of start/star/keys, or null | at most 6 rects, left/top 0..200, cols/rows 1..12, 60 cells in all (the real HUD is under 30) |

Plus a window on the product: the board must have 800 to 3000 cells (a real screen builds 897 to about 1500; the Daily's size ladder never builds fewer than 897 at the level's scale). The server rebuilds with the SAME
pure module the game uses (`resolveMazerShapedProfile`, `buildMazerPlayableMaze`), so the client and the server cannot drift. The same
device builds the same maze on every try (same day, salt and shape in, same maze out); two devices of different shape get different
mazes on the same day, by design. A missing, malformed or out-of-bounds shape is answered as client fault `fingerprint` (422, the try
is kept); a malformed body is 400 `bad-body`.

**What the server can check (and the safe error):** a verifier that throws is answered as a 422 `fingerprint` client fault (try kept, logged `verify-error`), never an uncaught 500. The maze is a genuine Generator output for (day, salt, a shape inside the bounds); the fingerprint
the client sent is that maze's; every move is legal (walls, wraps, Switch gates), the keys were taken in order, and the end star
was reached after the last key; no move after the star; the move cap; one record per try.

**What the server cannot check:** that the shape matches a real screen. The server never sees the device. A forger can pick the
easiest shape inside the bounds (scale at 0.9x the level's, an extreme aspect) and send a finish for that smaller or simpler board.
The bounds limit how easy, and how costly (CPU), a forged board can be; they do not remove it. A forged easy board gets a faster
time and rank on the Daily board but not more coins (the Daily maze has none) and not more tries. Bounds are judgement calls:
the aspect clamp and the growth cap are the game's own; the 0.9x scale floor, the 800..3000-cell window and the 60-cell keep-out cap are mine and are for Zac / the
reviewer to confirm. A legitimate screen that needs a scale below 0.9x the level's (a viewport narrower than about 160 px; the smallest real phones reach 0.99x) is refused and keeps its
try: it fails safe, it does not lose a try. `?staircase=1` (QA) and other client overrides that change the maze are the same
fail-safe (fingerprint client fault).

## No SQL change (deviation from the 2026-12-28 size proposal)

`mazer-daily-size-20261228` planned `mazeVersion 3` plus SQL. This lane does not need it: the record RPC keeps its 16-hex
`maze_fingerprint` constraint, so the function stores `fingerprint.slice(0, 16)` (the full 32 hex is compared before that);
`ctx.mazeVersion` stays 2 and the `DAILY_MAZE_VERSION = 2` check is kept. Result: the live SQL (v3 package, applied 2026-12-24) is untouched.
The device shape is not stored (no column for it); the fingerprint plus the move list are what the record keeps.

## Files and hashes (the Zac box)

| file | sha256 |
|---|---|
| `bundle/index.ts` (what gets deployed as `mazer-daily-submit/index.ts`, `verify_jwt` on) | `877de49a4f8857ba4440059f8ee62f7d0224f2e4625b02faa77d65cf56ddb40c` |
| `rollback/index.ts` (the LIVE v1 bundle, reproduced) | `22580b099ec3c21ac8eb8c9faf69bd235aacf725810b6a026a11a163c21f7005` |

Re-derive: `node scripts/daily/bundle-daily-submit.mjs --check 877de49a4f8857ba4440059f8ee62f7d0224f2e4625b02faa77d65cf56ddb40c`
(a test, `tests/legacy-runtime/dailySubmitBundle.test.ts`, rebuilds the bundle and runs it). The full per-file list is `SHA256SUMS.txt`
(`node scratch-test/make-sums.mjs --check`). Salt-early (separate, proposal only, NOT part of this box):
`../mazer-daily-salt-early-20261229/README.md` (sha256 `b2fe8f911c2bf603529fe2f0836c9a14a536c74c7667bb6d1f1586b78a2580fe`, no `apply.sql` yet); it needs state-function SQL, a
`salt_issued_at` column and an Edge Function change and is not bundled here.

## Order to ship (separate steps, each reversible)

1. Zac approves the bundle sha256 above. Deploy: the Edge Function `mazer-daily-submit` only (no SQL), `verify_jwt` on. Probe unsigned
   (401 / 400). Read back `functions list` version and `functions download` sha256 = the approved hash.
2. After the readback: merge the SEPARATE flip PR (two constants: `DAILY_SERVER_ACCEPTS_MAZER_GENERATOR` in
   `src/legacy-runtime/dailyRetryContract.ts` and `DAILY_REDO_BUILD_DEFAULT` in `src/legacy-runtime/dailyRedo.ts`, both `true`) and deploy the app.
   The lane PR (the client that sends `shape`) must be in the app first. Until step 2 the client keeps the calm "not open yet" screen
   (the flag is false), so step 1 alone changes nothing a player sees.
3. Then Zac can play it live.

## Rollback

Function only, no data change: redeploy `rollback/index.ts` (sha256 `22580b09...7005`; it is the live bundle, rebuilt from commit
`4aff350c` and byte-identical to the downloaded copy recorded in `../mazer-daily-maze-20261220-v3/README.md`). If the flip PR is already live, also
revert it (or set `?dailyServer` off); a finish that arrives during a rollback gets a 400 and the client keeps the try.

## Preimage

`preimage/NOT-OBTAINED.md`: a live `functions download` was not run in this lane (no Supabase access taken). The recorded
pre-state is the 2026-12-24 download hash `22580b09...7005`, and `rollback/index.ts` reproduces exactly that hash from commit `4aff350c`. Before the deploy
the box step must run a fresh read-only `functions download` and compare its sha256 to `22580b09...7005`; a different hash stops the deploy.

## Evidence (all local, no network)

- Node harness: `handleDailySubmit` with fake rpc deps, source and BUNDLE handler (`tests/legacy-runtime/mazerGeneratorSubmit.test.ts`,
  `dailySubmitBundle.test.ts`): real client finishes for 14 days across sizes 31..37 and four device shapes (tall phone, small
  phone, tablet, desktop) accepted; tampered fingerprint -> 422 try kept; tampered / cut / wall-bump / extra moves -> rejected with
  the v1 reasons; missing, malformed, out-of-bounds or wrong-for-the-maze shapes -> 422 try kept; old-body requests still hit v1
  (`mazerGeneratorReplay.test.ts`).
- DEV fake server (`?dailyServer=stub`, `verify: true`): `tests/legacy-runtime/dailyStubVerify.test.ts`, and the emulation harness
  scenarios `daily-*` accept the scene's real finish on each device preset.
- Timing under Node, 2026-12-30 (`scratch-test/scan.mjs`, `timing.mjs`; build + fingerprint + replay of one move, wall clock, the machine at 8 to 17% CPU for the repeats; Deno unmeasured):
  - Forged shapes inside the OLD bounds (scale 0.5x, keep-out up to 24 x 24, no board floor): 864 shapes, worst 3.9 s, 358 over 1 s, 95 over 2 s. The slow
    tail was NOT the big boards but the small and keep-out-heavy ones (the generator retries its quality search).
  - Inside the NEW bounds (scale 0.9x, 800 to 3000 cells, keep-out 60 cells): 156 shapes, median 0.19 s, 15 over 1 s, worst 2.1 s (a loaded-machine
    reading of a shape that repeats at 1.1 s idle). Boards of 800 to 900 cells still take about 0.8 s at the median; they exist only at 0.9x to 0.95x scale, which no real screen uses.
  - **The bounds cannot take the worst case under 1 s, because the slow tail is now the slowest LEGITIMATE board.** Real finishes over 45 days
    (Jan 1 to Feb 14 2027), one run each: tall phone median 183 ms, worst **3.6 s** (2027-01-04, repeats 2.3 to 2.9 s idle), 3 of 45 days over 1 s; small phone worst 1.9 s,
    9 of 45 over 1 s; tablet worst 0.5 s; desktop worst 1.5 s, 3 of 45 over 1 s. So about 8% of legitimate finishes cost over 1 s of CPU under Node and
    the worst about 2.5 to 3.6 s. The Edge Function CPU limit is about 2 s: those finishes may fail on Deno (the client keeps the try and can retry; it
    never loses it, but it also never gets a verified finish for that day on that device). This is a generator cost (the quality search), not a bounds
    choice; fixing it means cutting generator time or letting the client send the attempt index the build settled on so the server builds once. Follow-up card.
- Safe error: a verifier that throws is answered as a 422 `fingerprint` client fault, try kept (`mazerGeneratorSubmit.test.ts`, "a verifier that throws").
- Key and Switch layer: the fingerprint (`mazerMazeFingerprint`) covers contract, size, grid, start, goal and seed, NOT the keys or Switches. The server never
  takes keys from the client: it rebuilds the key layer itself from the same maze and inputs and replays against it. A client whose key layer differs
  (same maze, other keys) passes the fingerprint and then fails the replay (`blocked` / `not-finished`): recorded `rejected`, the try IS burned. Adding the keys
  to the fingerprint would change every golden fingerprint and the client's played maze, so it is NOT done here; follow-up card.
- Brand import: the bundle carries `src/brand/mazerIconQualityTarget.ts` through `legacyIridescentMaterial.ts` and `render/trailPalette.ts` ->
  `render/cyberArcadeMaterial.ts`. Cutting it is not cheap (server code imports the palette modules). So any edit under `src/brand`,
  `src/render/cyberArcadeMaterial.ts` or `src/theme/tokens.ts` changes the bundle hash: **the deploy step must rerun
  `node scripts/daily/bundle-daily-submit.mjs --check <approved sha>` at the deploy sha** (`dailySubmitBundle.test.ts` also pins the bundle to the sources).

## What Zac must judge

- The floors: scale 0.9x, 800 to 3000 cells, keep-out 12 per side and 60 cells (mine; a screen outside them is refused and keeps its try but can never verify).
- Forgery: a forger can snap to the easiest in-bounds shape (about 0.9x scale) and send a finish for that board: faster time and rank on the Daily board, no extra coins or tries.
- No rate limit on the function; each request costs up to the CPU numbers above.
- Deno CPU is unmeasured, and the legitimate tail above may exceed the Edge limit on some days.

## Not verified (UNVERIFIED)

- Deno: no Deno installed here, so the bundle was run under Node only. CPU time and import resolution under the Supabase Edge runtime are unproven (the bundle is
  one self-contained file with only `jsr:@supabase/supabase-js@2` external, and a test asserts it holds no `window`, `document`, `localStorage` or Phaser).
  **CPU risk:** the slowest legitimate finish measured under Node is 3.6 s (a tall phone on 2027-01-04; see Timing above); the Edge Function CPU
  limit is about 2 s and Deno may be slower or faster. If it exceeds the limit the request fails and the client keeps the try (it fails
  safe); the fix would be to cache nothing and cut generator time, or to move the check to a worker. Zac / the reviewer should weigh this before approving.
- Real phone: nothing was checked on a real phone.
- Whether the 0.9x scale floor and 800-cell floor refuse a real device: the full emulation harness (`--preset default --scenario all`, 7 presets: iPhone SE, iPhone 15, iPhone 15 WebKit, iPhone 15 standalone, Android small, iPad portrait, desktop 720; stub server with `verify: true`, i.e. the real verifier) ran 182 pass, 14 pass-with-skips, 0 fail on this branch's head, and no `daily-*` scenario hit a 422 fingerprint refusal. Real phones were not tried; a screen smaller than these presets is the only case left (it is refused and keeps its try).
- Live preimage (above).
