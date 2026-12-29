# Mazer test harness (emulation harness, 2026-12-28)

Standing rule (Zac, 2026-12-28): every app must be fully emulatable by Claude on any device. UI work that cannot be reached in test mode is incomplete. Manifest: `docs/emulation-harness.json`.

## What it is
- **Test mode**: `?testmode=<scenario id>` on a DEV build (`npm run dev`) opens a screen in a known state with a mocked Supabase server. Optional: `&mock=fresh|empty|error|offline|slow`, `&clock=<ISO instant>` (default `2026-12-28T15:00:00Z`, keeps ticking), `&flag.<name>=<value>` (names and allowed values in `src/testHarness/flagOverrides.ts`).
- **Scenarios** (`src/testHarness/scenarios.ts`, one entry each; the runner reads the list from `window.__MAZER_TEST__.scenarios`): menu, menu-empty, menu-server-error, menu-offline, menu-slow, mode-select, signed-out, age-gate, daily-fresh, daily-free-run-used, daily-redo-pay, daily-cap, daily-best, daily-offline, daily-session-ended, daily-finish, streak-day-7, streak-broken, streak-claimed, level-1, level-30, level-120, endless, playthrough.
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
