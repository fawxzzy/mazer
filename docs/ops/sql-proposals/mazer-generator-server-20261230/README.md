# Mazer Generator server step (Daily goes live) - Edge Function only, DEPLOYED 2026-12-30

**DEPLOYED 2026-12-30 09:49:48 ET (Zac approved the sha256 in the box, 2026-12-30 morning):** Edge Function `mazer-daily-submit` is now v2 (ACTIVE, `verify_jwt` on), the downloaded `index.ts` sha256 equals the approved `7e7f84782f6141025f2934b14a934848ffe91daa531fd1f6152d819d7b0535e1`. Pre-deploy download was v1 `22580b09...7005` (equal to `rollback/index.ts`). Unsigned POST answers 401. The live player flip (two constants) is a separate PR. Note: main now also holds the fox-icon change (#967); regenerating the bundle on main gives sha256 `9aeab86f4a1e39d3788fe63232cd3319e9c2067466c7c9e4fa02b9dbb649625f`, which differs from the deployed bundle ONLY in the brand icon constants (cache version v2 to v3, icon sha256 and byte sizes, one comment); no logic differs, so it was not redeployed. Rollback: redeploy `rollback/index.ts`.

**Status (before the deploy above): PROPOSAL (2026-12-30, lane `daily-server-live-20261230`, reworked 2026-12-29 late to Option A).** Nothing here has touched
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
| `hudKeepOut` | cells the Menu icon and key counter cover, kept free of start/star/keys, or null | at most 6 rects, left/top 0..200, cols/rows 1..18, 256 cells in all (the real HUD on a phone, tablet or desktop is up to 80 cells; odd tiny screens under 320 x 480 reach 231) |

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
the aspect clamp and the growth cap are the game's own; the 0.9x scale floor, the 800..3000-cell window and the keep-out caps (18 per side, 256 cells) are mine and are for Zac / the
reviewer to confirm. The keep-out caps were first set from a hand-made shape (12 per side, 60 cells) and that REFUSED real phones: a sweep of the real resolver (below) showed a 320 x 568 screen needs 68 to 72 cells on Fri/Sat/Sun. They are now sized from the sweep, not from a guess. A legitimate screen that needs a scale below 0.9x the level's (a viewport narrower than about 160 px; the smallest real phones reach 0.99x) is refused and keeps its
try: it fails safe, it does not lose a try. Sweep result: across 1,101,989 real-resolver runs (157,427 screens, 200..1600 wide x 320..2400 tall, every day of the window, two salts) NOTHING was refused by the new bounds (before: 46,023 runs refused, all by the 60-cell keep-out). Largest values seen: keep-out 15 per side, 231 cells; board 861 to 2875 cells; scale share 0.9934 and up; aspect 0.45 to 2.2; growth 60 (the cap exactly, the game's own clamp); keep-out origin 54 of 200; 3 rects of 6. The sweep is a test (`tests/legacy-runtime/mazerScreenBounds.test.ts`) so a later change to the HUD or the resolver that outgrows a bound fails CI. `?staircase=1` (QA) and other client overrides that change the maze are the same
fail-safe (fingerprint client fault).

## No SQL change (deviation from the 2026-12-28 size proposal)

`mazer-daily-size-20261228` planned `mazeVersion 3` plus SQL. This lane does not need it: the record RPC keeps its 16-hex
`maze_fingerprint` constraint, so the function stores `fingerprint.slice(0, 16)` (the full 32 hex is compared before that);
`ctx.mazeVersion` stays 2 and the `DAILY_MAZE_VERSION = 2` check is kept. Result: the live SQL (v3 package, applied 2026-12-24) is untouched.
The device shape is not stored (no column for it); the fingerprint plus the move list are what the record keeps.

## Files and hashes (the Zac box)

| file | sha256 |
|---|---|
| `bundle/index.ts` (what gets deployed as `mazer-daily-submit/index.ts`, `verify_jwt` on) | `7e7f84782f6141025f2934b14a934848ffe91daa531fd1f6152d819d7b0535e1` |
| `rollback/index.ts` (the LIVE v1 bundle, reproduced) | `22580b099ec3c21ac8eb8c9faf69bd235aacf725810b6a026a11a163c21f7005` |

Re-derive: `node scripts/daily/bundle-daily-submit.mjs --check 7e7f84782f6141025f2934b14a934848ffe91daa531fd1f6152d819d7b0535e1`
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
- Keep-out sweep (`scratch-test/keepout-sweep.mjs`, also a test): see the sweep result above; 0 refused at the new caps.
- Timing, 2026-12-30 (`scratch-test/cpu-scan.mjs`, `ab-timing.mjs`; build + fingerprint + replay of one move, wall clock). **Honest caveat: the AFTER runs and the Deno runs happened
  while other sessions held the machine at 46 to 62% CPU, so every AFTER number is inflated roughly 1.5x against an idle machine; same-shape cases that pass old and new bounds identically
  (320x568 on 2027-02-04: 1587 ms before, 2302 ms after; 360x640: 1462 vs 2005) show the inflation. A fresh idle rerun is still to do.** The AFTER legit medians and percentiles also include the 70 screens the old bound refused (now admitted and timed, and the heaviest of the set), so load inflation and newly admitted heavy screens are mixed in the BEFORE/AFTER difference; the paired A/B below is the only like-for-like comparison.
  - Legit screens (12 real screens x 45 days x 2 salts, pass 1 once, the top 8 re-timed 3x). BEFORE (old caps): 1010 timed, 70 REFUSED (all keep-out), median 132 ms, p90 722, p99 1317, max 1714, 32 over 1 s, 0 over 2 s.
    AFTER (new caps): 1080 timed, 0 refused, median 231, p90 1194, p99 2555, max 4839 (first pass), 138 over 1 s, 26 over 2 s, worst of 3 re-times 2334 ms (412x915, 2027-01-16, salt a1b2). The AFTER set
    includes the screens the old bound refused, which are now timed, plus load inflation.
  - Forged shapes. BEFORE (old caps): 690 timed, 174 refused, median 167, p90 900, max 2029, 34 over 1 s, 1 over 2 s. AFTER (new caps): 828 timed, 36 refused, median 317, p90 1321, p99 2322, max 3311,
    155 over 1 s, 11 over 2 s, worst of 3 re-times 3477 ms (18x14 keep-out, 0.45 aspect, 2027-01-10).
  - Paired load-fair A/B (`ab-timing.mjs 5`, one process, round robin, so both arms see the same load): the worst forged case under the OLD caps min 2566 / median 2833 ms; under the NEW caps min 2533 /
    median 2491 to 2726 ms in this run; a reviewer rerun of the same script gave NEW-cap 18x14 low 2866 to 3010 ms against the OLD worst 2648 ms, and the cpu-scan re-time gave 3477 ms. So the forged worst is about 2.5 to 3.5 s on a loaded machine and the larger cap raises it by roughly 10 to 30 percent. It is not a new abuse path (there is no rate limit anyway, and the legitimate tail below is already worse); cost is mostly the generator's quality search. Legit worst
    (min of 5, loaded): 320x568 02-04 1980 ms, 412x915 01-16 1930, 320x480 01-18 1907, 280x653 02-11 1656; 320x568 on Sunday 2027-01-03 (previously refused) 796.
  - Correction to the earlier figure: the "tall phone worst 3.6 s on 2027-01-04" in the previous draft is NOT reproducible. With the same shape builder, tall phone on 2027-01-04 takes 131 to 264 ms and the small phone
    768 to 1196 ms (salt dependent: a1b2 is slower than 0123). The 3.6 s was a one-run reading on a loaded machine. The slow days are screen-, day- and salt-specific; the repeatable table above replaces it.
  - **Deno (local desktop deno 2.9.10, bundle with the jsr supabase import stubbed; 5 reps, min / median ms, same loaded machine; Node paired min in brackets):** 320x568 02-04 3764 / 3978 (1980); 280x653 02-11 2219 / 2428 (1656);
    412x915 01-16 2788 / 2961 (1930); 390x844 01-16 2619 / 2655 (1812); 320x568 01-03 903 / 918 (796); 320x480 01-18 2306 / 2363 (1907). Forged: old-cap worst 2365 / 2790 (2566); new-cap 6 rects of 14x3 2241 / 2373 (2104);
    new-cap 18x14 low 3080 / 3166 (2533). Deno ran about 1.0x to 1.9x the Node time. **The slowest legitimate case (320x568 on 2027-02-04, 989 cells) took about 3.8 to 4.0 s under local Deno on a loaded machine, above a 2 s Edge
    limit if that limit applies as wall time.** About 8% of legitimate finishes cost over 1 s of CPU and a few percent over 2 s. The Edge limit itself was not measured here.
  - Consequence if the limit bites: the request fails, the client keeps the try and retries; the same day, salt and shape build the same maze every try, so a device whose verify times out times out on EVERY retry until the try window ends:
    it plays but gets no verified finish that day. Possible fixes (follow-up card): the client sends the attempt index the build settled on so the server builds once, or a cheaper generator retry.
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

- Edge CPU limit (about 2 s): UNVERIFIED. Only local Node and a local deno 2.9.10 with stubs were run, on a loaded machine. Run a deployed probe on 320x568 and 412x915 before flipping Daily live; rollback `22580b09...7005` stays ready.
- Heaviest legitimate case: 320x568 on 2027-02-04 took about 2.0 to 2.3 s on Node and 3.8 to 4.0 s on local Deno (loaded machine). If the limit bites, that device cannot verify that day (the try is kept, there is no verified finish and no rank).
- Locally about 2% of legitimate finishes are over 2 s and about 8% over 1 s (loaded machine, so likely high).
- Forged worst case: about 2.5 to 3.5 s; the larger keep-out cap adds roughly 10 to 30 percent to it. There is no rate limit on the function.
- The floors: scale 0.9x, 800 to 3000 cells, keep-out 18 per side and 256 cells (mine, now sized from the sweep; a screen outside them is refused and keeps its try but can never verify).
- Forgery: a forger can snap to the easiest in-bounds shape (about 0.9x scale) and send a finish for that board: faster time and rank on the Daily board, no extra coins or tries.
- Approve knowing that some device and day combinations may never verify.

## Not verified (UNVERIFIED)

- Supabase Edge runtime: UNVERIFIED. The bundle was run under Node and under a LOCAL deno 2.9.10 (npm package, `--allow-read`) with the `jsr:@supabase/supabase-js@2` import stubbed and `Deno.serve` replaced, so the verifier ran but the real handler wiring, the jsr import and the Edge CPU limit (about 2 s, not enforced locally) were not exercised. A test asserts the bundle holds no `window`, `document`, `localStorage` or Phaser.
  **CPU risk:** see the Deno numbers in Evidence; the slowest legitimate finish measured is about 3.8 to 4.0 s under local Deno on a loaded machine. If it exceeds the limit the request fails and the client keeps the try (fails safe) but cannot verify that day. Zac / the reviewer should weigh this before approving; an idle rerun and a deployed probe would settle it.
- Not fixed here (follow-up cards): no rate limit on the function; a forger can still pick the easiest in-bounds shape; the fingerprint does not cover keys or Switches (see Evidence).
- Real phone: nothing was checked on a real phone.
- Whether the 0.9x scale floor and 800-cell floor refuse a real device: the full emulation harness (`--preset default --scenario all`, 7 presets: iPhone SE, iPhone 15, iPhone 15 WebKit, iPhone 15 standalone, Android small, iPad portrait, desktop 720; stub server with `verify: true`, i.e. the real verifier) ran 182 pass, 14 pass-with-skips, 0 fail on this branch's head, and no `daily-*` scenario hit a 422 fingerprint refusal. Real phones were not tried; a screen smaller than these presets is the only case left (it is refused and keeps its try). The harness presets are not the evidence for the bounds; the 1.1 M run sweep above is.
- Live preimage (above).
