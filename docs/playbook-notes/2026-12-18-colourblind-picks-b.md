# Colour-blind mode ON with Zac's round-2 picks (MAZER-A11Y-001)

- WHAT changed: `COLOUR_BLIND_BUILD_DEFAULT` is now true, so every signed-in account gets the last Settings row and the one-time question on the first main menu after sign-in (3B, 4B). The palette stays variant a "Sky and sun" (1B). New mode-only shape cue 2B: a white target ring with four notches round the goal (`src/render/colourBlindGoalRing.ts`). A bare `?cbvariant=` now needs `?lab=colourblind` too. Guide Goal row, player-message inventory and a release message updated.
- WHY it changed: Zac picked B on every decision of the round-2 options page (2026-12-18).
- Rule: an accessibility cue is drawn only while its mode is on, and the default board must stay pixel-identical (capture diff mode-off vs origin/main). Every tile meaning keeps a non-colour cue, listed in `COLOUR_BLIND_MEANING_CUES` and checked by a test.
- Failure Mode: flipping a lab build default to true also widens every per-load preview lever behind it (`?cbvariant` would have painted an unpicked palette for any player); re-gate such levers on the explicit lab query in the same change.
- Evidence: tests/theme/colourBlindShapeCues.test.ts, tests/theme/colourBlindLab.test.ts, tests/reset/legacy-guide-content-drift.test.ts, tests/reset/legacy-player-message-inventory.test.ts; emulated chrome + webkit captures at 320 and 390 (not a phone).
- Status: source-proven, PR only, not merged, not deployed, not phone-checked.
