# Playbook note: one Mazer Generator, per-mode configs (2026-12-29)

WHAT: The client now has ONE maze generator, `createLegacyMaze` (the Mazer Generator). Modes are configs over it: `src/legacy-runtime/mazerGeneratorModes.ts` (Endless, Daily), `dailyCalendar.ts` (date key, weekday, seed salt), `dailyGameRun.ts` (Daily mode config on the game's own play path). Deleted: the client's second generator `src/legacy-runtime/dailyMazeCore.ts` (frozen v1 copy now only at `supabase/functions/mazer-daily-submit/dailyMazeCore.ts`), the old Daily screens (play view, try screen, lab mount and their tests), and the flag-off lab screen. New: `src/ui/daily/dailyUnavailableScreen.ts` (the calm "not open yet" screen).

WHY: Zac 2026-12-28/29: "no new Daily engine/screen/UI", every mode is the same game with config. The old Daily had its own generator, screens and look.

Rule: a new mode is a config in `mazerGeneratorModes.ts`; a second generator or a second play screen is rejected by the parity gate (`docs/emulation-harness.json` row `generator-path`, `npm run test:parity`) and by `tests/legacy-runtime/mazerGeneratorModes.test.ts`.

Server: NOT changed. The deployed `mazer-daily-submit` still verifies the frozen v1 core, so live Daily is OFF (`DAILY_SERVER_ACCEPTS_MAZER_GENERATOR = false`) until the proposal `docs/ops/sql-proposals/mazer-generator-submit-20261229/README.md` is applied and the flag and `dailyRedo` default flip.

Evidence: Endless golden hashes (`tests/legacy-runtime/mazerGeneratorGolden.test.ts`, captured on e047e16f before the refactor) pass unchanged; the parity gate row `generator-path` passes without `knownFailing`.

Coins (Zac 2026-12-29): `MazerModeConfig.coins` is `'by-level'` (Endless) or `'none'` (Daily). `planMazerModeCoins` and the scene's coin install read only that field; no Daily-only coin path. Test: `tests/legacy-runtime/mazerModeCoins.test.ts`. Endless golden unchanged.
