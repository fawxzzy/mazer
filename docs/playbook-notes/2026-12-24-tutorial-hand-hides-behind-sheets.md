# Tutorial ghost finger hides while a sheet is open

- WHAT changed: the browser-tab tutorial's ghost finger (ball, ring, arrow on `#mazer-browser-tutorial`) now draws only while the scene is in play with `overlay === 'none'` (`shouldShowTutorialHand`, legacyBrowserTutorialLab.ts, used by browserTutorialOverlay.ts). Before, it drew whenever `mode === 'play'`, so it painted over Settings, Pause, Help and every other sheet.
- WHY it changed: new-player playthrough 2026-12-24 on the live build (236b6719): the finger sat on top of the Settings sheet (probe: 8884 opaque pixels over 6 s with overlay `options`, 8909 with `pause`). Same defect class as the level-1 control hint, which already requires `overlay === 'none'` (legacyControlHint.ts shouldShowLegacyControlHint).
- Rule: any DOM layer stacked above the game canvas must follow the scene's `overlay` field; a layer that only checks `mode` paints over sheets.
- Evidence: tests/legacy-runtime/legacyBrowserTutorialLab.test.ts (helper truth table + source pin); dev-server probe with the fix: 0 hand pixels with overlay `options` and `pause`.
- Status: fix in PR; no real phone check.
