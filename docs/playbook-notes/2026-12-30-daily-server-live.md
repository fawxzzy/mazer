# Playbook note: Daily server contract, Option A (each device keeps its own board shape) (2026-12-30)

WHAT: lane `daily-server-live-20261230`. The Edge Function `mazer-daily-submit` gets a second request branch, contract `mazer-generator-v1`: it rebuilds the Daily maze with the real Mazer Generator and the Daily mode config (`src/legacy-runtime/mazerGeneratorReplay.ts`, one pure module the game and the function both import), compares the 32-hex fingerprint and replays the moves with the game's own step. The old v1 body keeps its path. Zac 2026-12-29: "Option A, not B. Don't force one shape; each device uses its own shape, consistent per device." So the client reduces its screen to five numbers (`MazerDeviceShape`: aspectRatio, scale, fraction, gridGrowth, hudKeepOut), builds with them, and sends them with the finish; the server bounds them (`MAZER_SHAPE_BOUNDS`, incl. a 3000-cell cap) and rebuilds with the same numbers. The Daily weekday ladder moves to the mode config (`DAILY_MODE_SIZE_BY_WEEKDAY`, 31..37). Nothing is applied, deployed or flipped by this PR: the Edge Function bundle and its sha256 are the box in `docs/ops/sql-proposals/mazer-generator-server-20261230/`; the flag flip is a separate PR.

WHY: the Daily live card is "Coming soon" because the deployed server replays only the frozen v1 maze, which the game no longer builds.

Rule: a mode that submits to the server is a CONFIG of the one Generator (`mazerGeneratorModes.ts`); the server never carries a second maze copy. A test (`dailyMazeServerParity`, `parityImportGraph`) fails when one appears.

Failure mode: a regex that carried literal backspace characters (a Python `\b` in a string) made the "no browser in the bundle" test vacuous; fixed to a real `\b` and the control-character grep is the sweep.

Limits (the server cannot see the screen): a forger can pick the easiest in-bounds shape. The server guarantees only that the maze is a genuine Generator output for (day, salt, shape in bounds), the fingerprint matches, and the moves are legal. Not run under Deno (none installed); CPU measured under Node only.

Evidence: `tests/legacy-runtime/mazerGeneratorReplay.test.ts`, `mazerGeneratorSubmit.test.ts`, `dailySubmitBundle.test.ts` (runs the deployed bundle), `dailyStubVerify.test.ts`, harness scenarios `daily-*`.
