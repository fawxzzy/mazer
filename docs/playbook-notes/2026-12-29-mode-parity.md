# Playbook note: mode parity check (2026-12-29)

WHAT: Added a parity check to the emulation harness (`npm run test:parity`, scenario `mode-parity`, manifest list `parityModes` in `docs/emulation-harness.json`, code in `scripts/test-harness/parity/`). It plays a variant mode and its baseline side by side in the same phone emulation (Chromium + WebKit), compares board-to-screen-edge space, tile size and tile id, grid, build-in, announcer label and the static import graph (no second maze generator), and writes `.playbook/parity-receipt.json` (`parity-receipt.v1`) plus `parity-<variant>-vs-<baseline>.png`. CI runs it after the emulation playthrough.

WHY: Daily was specified as "the same game as Endless with only Daily values tweaked"; workers built a separate Daily screen and a separate Daily maze generator, so Daily had different tiles, a board that did not reach the screen edges, and no build-in or label. Zac: "before any preview is shown, the harness must show the new mode side by side with the existing one and pass a match check."

Rule: a new mode, variant or skin of an existing game is built as config on the existing core, and its manifest entry in `parityModes` is written first; differences are listed in `allowedDiffs` with a reason or the check fails. No preview is shown while `node scripts/test-harness/parity/gate.mjs` fails.

Evidence: unit tests `tests/test-harness/parity*.test.ts` prove FAIL on a different board inset, a missing label, a different tile id, a missing build-in and a second generator on the launch path, and PASS on identical modes; the real run passes the Endless-vs-Endless control on `iphone-15` and `iphone-15-webkit` and fails `daily-vs-endless` for the real reasons (separate DOM screen, board inset, no build-in, no label, `buildDailyMaze`). Details: `docs/ops/MAZER-TEST-HARNESS.md` "Mode parity".

Status: `daily-vs-endless` is `knownFailing` in the manifest because main still ships the old separate Daily; the run reports it as WARN and fails if it ever starts to pass without the mark being removed. Follow-up: a Playbook-side `requireParityReceipt` rule (needs the Playbook repo), and wiring `parity/gate.mjs` into the PR gate.
