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
| `scale` | board scale the generator builds at (the level's scale; lower only on a screen too narrow for the tile floor) | 0.5x the level's scale .. the level's scale |
| `fraction` | how close the scale sits to the device ceiling (feeds the feeder count) | 0 .. 1 |
| `gridGrowth` | extra rows/cols that fill the screen height, or null | each 0 .. 60 (the generator's own cap) |
| `hudKeepOut` | cells the Menu icon and key counter cover, kept free of start/star/keys, or null | at most 6 rects, left/top 0..200, cols/rows 1..24 |

Plus one cap on the product: the board may not exceed 3000 cells (a real screen builds 800 to 1500). The server rebuilds with the SAME
pure module the game uses (`resolveMazerShapedProfile`, `buildMazerPlayableMaze`), so the client and the server cannot drift. The same
device builds the same maze on every try (same day, salt and shape in, same maze out); two devices of different shape get different
mazes on the same day, by design. A missing, malformed or out-of-bounds shape is answered as client fault `fingerprint` (422, the try
is kept); a malformed body is 400 `bad-body`.

**What the server can check:** the maze is a genuine Generator output for (day, salt, a shape inside the bounds); the fingerprint
the client sent is that maze's; every move is legal (walls, wraps, Switch gates), the keys were taken in order, and the end star
was reached after the last key; no move after the star; the move cap; one record per try.

**What the server cannot check:** that the shape matches a real screen. The server never sees the device. A forger can pick the
easiest shape inside the bounds (scale at 0.5x the level's, an extreme aspect) and send a finish for that smaller or simpler board.
The bounds limit how easy, and how costly (CPU), a forged board can be; they do not remove it. A forged easy board gets a faster
time and rank on the Daily board but not more coins (the Daily maze has none) and not more tries. Bounds are judgement calls:
the aspect clamp and the growth cap are the game's own; the 0.5x scale floor and the 3000-cell cap are mine and are for Zac / the
reviewer to confirm. A legitimate screen that needs a scale below 0.5x the level's (a very small viewport) is refused and keeps its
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
| `bundle/index.ts` (what gets deployed as `mazer-daily-submit/index.ts`, `verify_jwt` on) | `bfbf5e70c3cd15434bea72c608ae2495555b83b5eaa024760682a011f3ddd85a` |
| `rollback/index.ts` (the LIVE v1 bundle, reproduced) | `22580b099ec3c21ac8eb8c9faf69bd235aacf725810b6a026a11a163c21f7005` |

Re-derive: `node scripts/daily/bundle-daily-submit.mjs --check bfbf5e70c3cd15434bea72c608ae2495555b83b5eaa024760682a011f3ddd85a`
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
- Timing under Node (`scratch-test/timing.mjs`, build + fingerprint + replay, one run, wall clock; Deno unmeasured):
  real finishes, one per weekday (12-21..12-27): tall phone 56 to 902 ms, tablet 33 to 119 ms, desktop 84 to 341 ms, and a small
  phone at 0.8x scale 198 to **1446 ms** (that board is smaller, 17x33..21x41, but the generator takes longer on it: a finding, see
  below). The largest board the 3000-cell cap allows: about 250 ms per build.
  A second run while the machine was at 100% CPU (another harness running) read about 2x those numbers (small phone up to 2.4 s, worst capped board up to 1.3 s per build+verify), so
  treat the figures as noisy: the risk to weigh is the small-phone path against the ~2 s Edge CPU limit.

## Not verified (UNVERIFIED)

- Deno: no Deno installed here, so the bundle was run under Node only. CPU time and import resolution under the Supabase Edge runtime are unproven (the bundle is
  one self-contained file with only `jsr:@supabase/supabase-js@2` external, and a test asserts it holds no `window`, `document`, `localStorage` or Phaser).
  **CPU risk:** the slowest legitimate finish measured under Node is 1.4 s (a small phone shape at 0.8x scale); the Edge Function CPU
  limit is about 2 s and Deno may be slower or faster. If it exceeds the limit the request fails and the client keeps the try (it fails
  safe); the fix would be to cache nothing and cut generator time, or to move the check to a worker. Zac / the reviewer should weigh this before approving.
- Real phone: nothing was checked on a real phone.
- Whether the 0.5x scale floor refuses a real device: the emulation harness (stub server with `verify: true`, i.e. the real verifier) accepted the scene's
  real Daily finish on iPhone SE, iPhone 15, Android small and iPad portrait (28 scenario runs, 0 fail); devices smaller than those, desktop, WebKit and standalone were not run.
- Live preimage (above).
