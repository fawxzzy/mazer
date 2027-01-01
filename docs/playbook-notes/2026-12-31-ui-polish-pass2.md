# 2026-12-31 - UI polish pass 2: first-tap audio cost (`?polish2=on|off`, build default OFF)

- WHAT changed:
  - One flag module `src/legacy-runtime/uiPolish2Flag.ts` (query `polish2=on|off`, root attribute `data-mazer-pass2="on"`, `UI_POLISH2_BUILD_DEFAULT = false`); boot sets the attribute before Phaser. Harness row in `src/testHarness/flagOverrides.ts`.
  - Pure plan `src/ui/polish/uiPolish2Plan.ts`: `resolveMenuAudioPrepareDelayMs(polish2)` returns null with the flag off (today's behaviour) and 1800 ms with it on.
  - `LegacySoundEffects.prepare(enabled)` builds the `AudioContext` while suspended (outside a gesture, so no autoplay block); `unlock()` then only `resume()`s inside the first tap. `MenuScene` calls `prepare` from a delayed call after the chunk prefetch, flag on only.
- WHY: owner asked for another smoothing pass (2026-12-31, "Ship it all. Then let's do another smoothing pass"); same look and mechanics, no visual cuts.
- Root cause (measured): the first pointerdown anywhere ran the audio-unlock listener, which did `new AudioContext()` synchronously in the tap: Long Animation Frame script `onpointerdown@legacySoundEffects` 243-484 ms, long task 250-398 ms (Chromium phone emulation 390x844 DPR3, dev server). Explains the first menu-open and Start-tap stalls.
- Rule: never construct a heavy platform object (AudioContext, decoders, workers) inside the first user gesture when it can be built suspended ahead of time; the gesture only resumes it.
- Pattern: a polish pass lives behind one flag read in one module, flag-off values pinned to today's (`tests/architecture/ui-polish2-flag-contained.test.ts`, `tests/legacy-runtime/ui-polish2-plan.test.ts`); build-default-off flags get an `OFF_REASONS` row in `tests/legacy-runtime/build-default-flags-sweep.test.ts`.
- Failure Mode: pass-1 containment test bans the substrings `data-mazer-polish` / `mazerPolish`; the pass-2 attribute is `data-mazer-pass2`.
- Status: source only until merged and deployed; default off, so shipping behaviour is unchanged. Real-phone feel not verified. Follow-up (phone check): the 330-480 ms first-paint GPU raster frame of the mode selector (full-viewport starfield canvas at DPR3) is present with the flag off and on and is not fixed here.
