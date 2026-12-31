# 2026-12-30 - UI polish pass behind one flag (`?polish=on`, build default off)

- WHAT changed:
  - One flag module `src/legacy-runtime/uiPolishFlag.ts` (query `polish=on|off`, root attribute `data-mazer-polish="on"`, `UI_POLISH_BUILD_DEFAULT = false`); boot sets the attribute before Phaser. Harness row in `src/testHarness/flagOverrides.ts`.
  - DOM snaps and motion in ONE stylesheet `src/styles/uiPolish.css`, every rule under `:root[data-mazer-polish='on']`: sheet enter fade/rise and exit fade on the `base` / `fast` steps, Play effect canvas sized 0 until measured (layout shift), first-frame pressed state, no tap flash, literal durations onto the motion ladder, banner and Mail card radius / padding / gap on the token scale.
  - Canvas / JS snaps through the pure plan `src/ui/polish/uiPolishPlan.ts` (each resolver returns today's value with the flag off): canvas sheet title 24/28/34 -> 28, dropdown 180/140 ms -> 200/120, dropdown row label 15 -> 16, in-game Menu dim follows the open progress, chunk warm-up starts at 600 ms with the first-tap chunks first. DOM sheet exits go through `src/ui/polish/polishSheetExit.ts` (off: today's synchronous remove).
- WHY: owner request 2026-12-30 (polish pass, current look and mechanics kept, behind a flag, before/after preview first).
- Rule: a polish / consistency pass lives behind one flag read in one module; flag-off values are pinned to today's numbers so the shipping game is provably unchanged (`tests/architecture/ui-polish-flag-contained.test.ts`, `tests/legacy-runtime/ui-polish-plan.test.ts`).
- Pattern: CSS-only snaps scope under one root attribute; canvas values go through a resolver `(today, polish) -> value`; a new build-default flag that ships off gets an `OFF_REASONS` row in `tests/legacy-runtime/build-default-flags-sweep.test.ts`.
- Failure Mode: source-pin tests (mode select close order, dropdown progress call, prefetch chunks) pin the exact call text; a wrapper call breaks them even when behaviour is identical, so run pin-check before the first push.
- Status: source only, flag off by default; nothing merged or deployed. Real-device feel and Safari fonts not verified.
