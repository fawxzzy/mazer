# Playbook note: Daily goes live, the two release flags flip (2026-12-30)

WHAT: `DAILY_SERVER_ACCEPTS_MAZER_GENERATOR` (`src/legacy-runtime/dailyRetryContract.ts`) and `DAILY_REDO_BUILD_DEFAULT` (`src/legacy-runtime/dailyRedo.ts`) become `true`; the build-default sweep test now lists `DAILY_REDO_BUILD_DEFAULT` as on and has no off flag left; stale "build default off" comments are fixed; a Mail update message ("Daily is open") is added.

WHY: Zac 2026-12-30: "Turn Daily on live (no "Coming soon") as soon as the #955 deploy is done and verified, and tell me when I can play it." The server step (Edge Function bundle, `docs/ops/sql-proposals/mazer-generator-server-20261230/`) is a separate PR and a separate owner box; this PR is the flag flip only.

Rule: merge ONLY after (1) the server-step PR is merged, (2) the Edge Function bundle is deployed and read back (sha256 equal to the approved one), (3) the live function answered a probe. Before that a finish from the live app would be rejected by the old v1 function and the paid retry lost. Rollback: revert this PR (or set both constants to false) and redeploy the previous function bundle.

Evidence: tests/legacy-runtime/dailyRedo.test.ts, legacyDailyLabHost.test.ts (live server path now used), build-default-flags-sweep.test.ts; full tests/legacy-runtime + tests/test-harness + tests/scenes pass (111 files, 1430 tests).
Status: the server step is done (PR #966 merged f4119145; Edge Function mazer-daily-submit v2 deployed 2026-12-30 09:49 ET, readback sha256 equal to the approved 7e7f8478...; live probe 2026-12-30 ~09:59 ET as the QA account: wrong-fingerprint requests on six screens all answered 422 fingerprint with the try kept, no 5xx). This PR is the client flip; merge on its exact green head, then deploy the app.

Harness: stepArrow in scripts/test-harness/run.mjs now waits up to 4000 ms per attempt and tries 5 times (was 1500 ms x 3). On a loaded machine the WebKit preset dropped the keypress budget at a different move each run (move 48, 77, 133), also on origin/main with no change of ours; with the larger wait daily-game-match passes on origin/main. No product code is touched by this.
