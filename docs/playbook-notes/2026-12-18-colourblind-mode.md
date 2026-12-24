# Colour-blind mode (MAZER-A11Y-001), dormant behind `?lab=colourblind`

- WHAT changed: Three alternate palettes, a CVD simulator for captures, a hue-family remap installed at the canvas boundary and on the CSS tokens, an account-synced `cb` preference and `cbask` flag (marker channel, no SQL), a lab-gated Settings row, a lab-gated one-time question after sign-in, and an options page (`colour-blind-options.html`, not a build input).
- WHY it changed: shipping green / cyan / gold / red collapse for red-green and blue-yellow viewers (colour difference 9 to 23 where the new sets hold >= 31).
- Rule: new accessibility modes ship dormant (`COLOUR_BLIND_BUILD_DEFAULT = false`) until the owner picks a palette; meaning is carried by shape or text wherever it already is (see docs/ops/MAZER-COLOURBLIND-AUDIT-2026-12-18.md).
- Evidence: tests/theme/colourBlindPalettes.test.ts, colourBlindLab.test.ts, tests/reset/legacy-colour-blind-prompt.test.ts, legacy-preference-account-sync.test.ts, tests/architecture/colour-blind-options-dormant.test.ts; options-page lint 0 FAIL; emulated captures chrome and webkit (not a phone).
- Status: source-proven, dormant, not deployed, not phone-checked.
