# Mazer test harness (emulation harness, 2026-12-28)

Standing rule (Zac, 2026-12-28): every app must be fully emulatable by Claude on any device. UI work that cannot be reached in test mode is incomplete. Manifest: `docs/emulation-harness.json`.

## What it is
- **Test mode**: `?testmode=<scenario id>` on a DEV build (`npm run dev`) opens a screen in a known state with a mocked Supabase server. Optional: `&mock=fresh|empty|error|offline|slow`, `&clock=<ISO instant>` (default `2026-12-28T15:00:00Z`, keeps ticking), `&flag.<name>=<value>` (names and allowed values in `src/testHarness/flagOverrides.ts`).
- **Scenarios** (`src/testHarness/scenarios.ts`, one entry each; the runner reads the list from `window.__MAZER_TEST__.scenarios`): menu, menu-empty, menu-server-error, menu-offline, menu-slow, mode-select, signed-out, age-gate, daily-fresh, daily-free-run-use, mode-parity (Mode parity, below)d, daily-redo-pay, daily-cap, daily-best, daily-offline, daily-session-ended, daily-finish, streak-day-7, streak-broken, streak-claimed, level-1, level-30, level-120, endless, playthrough.
- **Runner** `scripts/test-harness/run.mjs`: `node scripts/test-harness/run.mjs --preset default --scenario menu,daily-fresh` (also `--preset all|<ids>`, `--scenario all`, `--url <running dev server>`, `--out <dir>`, `--list`, `--no-shots`). It starts its own dev server unless `--url` is given, saves a screenshot per step, and checks layout shift (budget 0.25), console and page errors, failed requests, any attempt at the live network, horizontal overflow and key elements outside the viewport. A step it cannot perform is a SKIP with a reason, never a pass. Exit 1 on any fail. Output: `report.json`, `report.md`, PNGs (default `tmp/test-harness/`, gitignored).
- **Device presets** (`scripts/test-harness/presets.mjs`): iphone-se, iphone-13-mini, iphone-15, iphone-pro-max, ipad-portrait, ipad-landscape, android-small, android-large, desktop-720, desktop-900, iphone-15-webkit, desktop-webkit, iphone-15-standalone. `default` = one per category (small iPhone, large iPhone, iPad, Android, desktop, WebKit, standalone).

## Threat model: nothing real, nothing for players
1. Build time: the only caller passes `import.meta.env.DEV`, a literal `false` in production, so the boot hook, registry and mock are removed. CI step "Assert the production bundle carries no test-harness code" (`scripts/test-harness/assert-prod-bundle-clean.mjs dist`) fails on any marker.
2. Run time: `resolveTestModeRequest` returns null unless `dev === true` (`tests/test-harness/testModeGate.test.ts`).
3. The mock transport only accepts `https://<name>.mazer.test` and mock keys; a live URL or real-looking key throws before any request (`mockSupabaseTransport.test.ts`). The network guard wraps `fetch` and `WebSocket`: live Supabase hosts get a 503 and are recorded, and the runner fails the run on any recorded call. The hard-coded sign-in provider probe is answered locally.
4. Nothing is stored: test mode writes no storage a player could keep, and grants no coins, items or accounts.

## Limits
- Emulation only: nothing here was checked on a real phone. WebKit is the Playwright engine, not Safari on iOS; safe-area insets are CSS-variable only on WebKit.
- Text drawn in the Phaser canvas (menu, sign-in lead) is not in the DOM, so scenarios assert through screenshots and the hidden accessibility buttons, not text.
- Mounting `src/testHarness/*` in the app is a small DEV-only seam in `src/boot/main.ts` and `src/legacy-runtime/legacyAuth.ts`.

## Adding a scenario or flag
Add one entry to `scenarios.ts` (and a flag row to `flagOverrides.ts` if a new switch is needed); `tests/test-harness/scenarios.test.ts` checks ids, presets and flag names. Run `node scripts/test-harness/run.mjs --preset default --scenario <id>` for every screen you touch before the PR.

## Playbook receipt (2026-12-28)

`playbook.config.json` enables `requireEmulationHarness` with `requireReceipt`. After every run the runner writes `.playbook/emulation-receipt.json` (`emulation-receipt.v1`, gitignored; `scripts/test-harness/run-receipt.mjs`, helper vendored from Playbook). `npm run playbook:verify` fails with `receipt-missing` / `receipt-stale` / `receipt-device-category-missing` etc. until a default-preset run on the current commit exists. Not written with `--no-shots` or an `--out` outside the repo. CI runs the playthrough in the Playbook clean-environment job. Emulation only; nothing here was checked on a real phone.

## Mode parity (2026-12-29)

Why: Daily was specified as "the same game as Endless with only Daily values tweaked". Workers built a separate Daily screen and then a separate Daily maze generator injected into the game, so Daily had different tiles, a board that did not reach the screen edges, and no build-in or label. Spec (Zac): "before any preview is shown, the harness must show the new mode side by side with the existing one and pass a match check."

What: scenario `mode-parity` (signed in, fresh mock, `DAILY_STUB` + `dailyStub=fresh`) drives, for every pair in the manifest list `parityModes` (`docs/emulation-harness.json`), a baseline leg and a variant leg in the same phone emulation (default `iphone-15` + `iphone-15-webkit`: DPR 3, portrait, Chromium and WebKit), measures facts from each, and compares them.

Run: `npm run test:parity` (same as `node scripts/test-harness/parity-run.mjs`; extra args go to `run.mjs`, for example `--out tmp/parity`). It deletes the old receipt, runs the scenario, then the gate. CI runs it in job "Playbook clean-environment validation" right after the emulation playthrough.

Facts and checks (`scripts/test-harness/parity/`, pure compare in `compare.mjs`, measured in the page by `probe.mjs`):

| Check | Fails when |
|---|---|
| `renderer` | the variant is not drawn by the same screen (Daily on the DOM overlay `.mazer-daily-lab` vs the Phaser play scene) |
| `board-inset` | the space from board edge to screen edge differs (more than 1 px). Same grid: all four edges. Different grid: left and right edges only (a taller board moves top and bottom by itself) |
| `tile-size` | the tile size differs (same grid), or the tiles fill a different share of the board width (different grid) |
| `tile-id` | the tile texture or board tile style differs |
| `grid-size`, `seed-source` | columns x rows, or the maze seed, differ |
| `layer-roles` | a role the baseline draws (backdrop, board tile layer, goal and player marker, announcer, build-in) is missing in the variant, or the variant adds one |
| `build-in` | the variant never shows the build-in animation (the play scene's `building` draw phase); the baseline must show it too, so a blind probe cannot pass |
| `label` | the variant has no announcer label, or it sits somewhere else (2 px). The "label" is what the app announces on entry: the level number glyph (the `LEVEL` Text exists but the app keeps it hidden, `MenuScene.drawLegacyLevelAnnouncer`) |
| `label-text` | the announced text differs |
| `generator-path` | the variant's launch files import a second maze generator (static import graph, `importGraph.mjs`; type-only imports ignored, transitive imports followed inside `generator.scope`) |

A fact the probe cannot read is `unavailable`, which fails like a diff, so a probe that reads nothing never passes.

Add a pair: add one object to `parityModes`: `id`, `variant`, `baseline` (mode ids from the mode rail), `viewports`, `variantPaths` (path prefixes that make up the variant; a change there makes the gate demand a receipt), optional `variantFlags`, `variantEnterSelectors` (controls tapped after Play to enter the variant), `allowedDiffs`, and `generator` (`baseline {file, symbol}`, `launchFiles`, `optionalLaunchFiles`, `scope` regexes, `forbidden [{file, symbol, reason}]`). `control: true` pairs a mode with itself (no generator) to prove the probe is steady.

Only listed values may differ: `allowedDiffs: [{ check, reason }]`, one row per check with a written reason of at least 10 characters (Daily: `seed-source`, `grid-size`, `label-text`). Anything else that differs fails.

Known failing (ratchet): `knownFailing: { reason, clearWhen }` keeps CI green while a mode is still the old separate implementation. The run prints `WARN` and keeps the result `fail` in the receipt; it never hides it. A known-failing pair that starts to pass FAILS the run until the mark is deleted, so the mark can only be removed, never forgotten. Today `daily-vs-endless` is knownFailing: main's Daily is the old DOM screen with `buildDailyMaze`. PR #955 (flag `dailyRedo`) is meant to clear it; it still imports `buildDailyMaze` through `legacyDailyGameHost.ts` and `dailyGameRun.ts`, so the generator check would still flag it until that is dropped or justified.

Output (per viewport folder of the run): `parity-<variant>-vs-<baseline>.png` (baseline left, variant right, the differences listed under it), the two leg screenshots, and `.playbook/parity-receipt.json` (`parity-receipt.v1`, gitignored, names the commit; `results[]` has one row per pair and viewport with `status`, `knownFailing`, `checks[]`, `diffs[]`).

Gate: `node scripts/test-harness/parity/gate.mjs [--base origin/main] [--all]` fails when a variant's files (or the parity code or manifest) changed and the receipt is missing, for another commit, lacks a viewport, or holds an unexpected failure. This is the check a preview step reads: do not show a preview of a mode that has a variant entry until it prints `parity gate: PASS`. A Playbook-side rule is not possible from this repo (rule engine lives in the Playbook repo), so the CI step plus this script are the enforcement; a `requireParityReceipt` rule is the follow-up.

Limits: emulation only, nothing on a real phone. The label box of the level number is its anchor point (Phaser Graphics have no bounds), so its size is not compared. Facts about the shared play scene come from private `MenuScene` fields; `tests/test-harness/parityProbeFields.test.ts` pins every name so a rename fails a test, not the probe.
