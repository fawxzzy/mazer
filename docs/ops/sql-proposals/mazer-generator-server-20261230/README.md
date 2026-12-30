# Mazer Generator server step (Daily goes live) - Edge Function only, NOT APPLIED

**Status: PROPOSAL (2026-12-30, lane `daily-server-live-20261230`).** Nothing here has touched the live database or the
deployed Edge Function. There is NO SQL in this package: the change is one Edge Function bundle. Process:
`docs/ops/MAZER-SQL-CHANGE-PROCESS.md` (Edge Function deploys follow the same box rules). Supersedes the plan in
`../mazer-generator-submit-20261229/README.md` (same contract, now built) and deviates from `../mazer-daily-size-20261228/README.md`
on one point, see "No SQL" below.

Spec (Zac): "Turn Daily on live (no "Coming soon") as soon as the #955 deploy is done and verified, and tell me when I can play it."

## What changes on the server

`supabase/functions/mazer-daily-submit/` (source; the deployed file is the bundle, `bundle/index.ts` here):

- `submit.ts`: a body with `contract: "mazer-generator-v1"` (32-hex `fingerprint`, optional `width`/`height` 1..101) goes to
  the new branch; any other `contract` value is a 400; a body with no `contract` and a 16-hex fingerprint keeps the old v1
  path byte for byte (the frozen `dailyMazeCore.ts` is still bundled, so an old client keeps working).
- `verify.ts`: `verifyMazerGeneratorSubmission` re-derives today's maze from (day, salt, tryNo) with the real Mazer Generator
  and the Daily mode config (`DAILY_MODE_CONFIG`, `src/legacy-runtime/mazerGeneratorModes.ts`), compares the fingerprint
  (mismatch = client fault, 422, try kept, like v1), then replays `moves` with the game's own step function
  (`advanceLegacyPlayStep`, Keys, Switch gates, wraps; `src/legacy-runtime/mazerGeneratorReplay.ts`). Verdicts and reasons are
  the v1 ones: `empty`, `too-long` (the cap is the v1 `w*h*8` and never above 5000 moves), `bad-move`, `blocked`,
  `moves-after-goal`, `not-finished`. One shared maze per day: `tryNo` is not part of the maze.
- Daily size ladder is Mon..Sun `[31,31,33,33,35,35,37]` (`DAILY_MODE_SIZE_BY_WEEKDAY`; Zac's L100 pick). It lives in the
  mode config, so the client and the server read one table. The live v1 ladder (15..25) stays for the old path.
- Option B (Zac: "go with your picks on everything", #955): the Daily mode pins the viewport inputs (square aspect, pinned
  scale, no full-height grid growth, no HUD keep-out), so the server needs NO client viewport inputs and every phone gets the
  identical maze. Look on a tall phone: a square board letterboxed in the play area. Option A (client reports aspect,
  gridGrowth, HUD keep-out and scale; server clamps and rebuilds) would need those fields in the body, an allowed envelope, and
  weakens "same maze for everyone" to "same seed"; it is not built.

## No SQL change (deviation from the 2026-12-28 size proposal)

`mazer-daily-size-20261228` planned `mazeVersion 3` plus SQL. This lane does not need it: the record RPC keeps its 16-hex
`maze_fingerprint` constraint, so the function stores `fingerprint.slice(0, 16)` (the full 32 hex is compared before that);
`ctx.mazeVersion` stays 2 and the `DAILY_MAZE_VERSION = 2` check is kept. Result: the live SQL (v3 package, applied 2026-12-24) is untouched.

## Files and hashes (the Zac box)

| file | sha256 |
|---|---|
| `bundle/index.ts` (what gets deployed as `mazer-daily-submit/index.ts`, `verify_jwt` on) | `8bd26bdc94c027bbbadcd2b3362968ccaa32cde00f52b784c8d36d9ad88a551d` |
| `rollback/index.ts` (the LIVE v1 bundle, reproduced) | `22580b099ec3c21ac8eb8c9faf69bd235aacf725810b6a026a11a163c21f7005` |

Re-derive: `node scripts/daily/bundle-daily-submit.mjs --check 8bd26bdc94c027bbbadcd2b3362968ccaa32cde00f52b784c8d36d9ad88a551d`
(a test, `tests/legacy-runtime/dailySubmitBundle.test.ts`, rebuilds the bundle and runs it). The full per-file list is `SHA256SUMS.txt`
(`node scratch-test/make-sums.mjs --check`). Salt-early (separate, proposal only, NOT part of this box):
`../mazer-daily-salt-early-20261229/README.md` (sha256 `b2fe8f911c2bf603529fe2f0836c9a14a536c74c7667bb6d1f1586b78a2580fe`, no `apply.sql` yet); it needs state-function SQL, a
`salt_issued_at` column and an Edge Function change and is not bundled here.

## Order to ship (separate steps, each reversible)

1. Zac approves the bundle sha256 above. Deploy: the Edge Function `mazer-daily-submit` only (no SQL), `verify_jwt` on. Probe unsigned
   (401 / 400). Read back `functions list` version and `functions download` sha256 = the approved hash.
2. After the readback: merge the SEPARATE flip PR (two constants: `DAILY_SERVER_ACCEPTS_MAZER_GENERATOR` in
   `src/legacy-runtime/dailyRetryContract.ts` and `DAILY_REDO_BUILD_DEFAULT` in `src/legacy-runtime/dailyRedo.ts`, both `true`) and deploy the app.
   Until step 2 the client keeps the calm "not open yet" screen (the flag is false), so step 1 alone changes nothing a player sees.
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
  `dailySubmitBundle.test.ts`): real client finishes for 14 days across sizes 31..37 accepted; tampered fingerprint -> 422 try kept;
  tampered / cut / wall-bump / extra moves -> rejected with the v1 reasons; old-body requests still hit v1 (`mazerGeneratorReplay.test.ts`, 22 tests).
- DEV fake server (`?dailyServer=stub`, `verify: true`): `tests/legacy-runtime/dailyStubVerify.test.ts`.
- Timing under Node (`scratch-test/timing.mjs`, one real finish per weekday, build + replay): 59 to 292 ms (Mon 139, Tue 292, Wed 90, Thu 226, Fri 59, Sat 140, Sun 82).

## Not verified (UNVERIFIED)

- Deno: no Deno installed here, so the bundle was run under Node only. CPU time and import resolution under the Supabase Edge runtime are unproven (the bundle is
  one self-contained file with only `jsr:@supabase/supabase-js@2` external, and a test asserts it holds no `window`, `document`, `localStorage` or Phaser).
- Real phone: nothing was checked on a real phone.
- The QA flag `?staircase=1` can change the client maze; the server never sees it, so such a finish fails safe (fingerprint client fault, try kept).
- Live preimage (above).
