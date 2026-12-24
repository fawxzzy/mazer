# Mazer colour-blind mode audit (MAZER-A11Y-001, 2026-12-18)

Scope: where the game uses hue to carry meaning, whether a shape or text already carries it, and what the new mode does.
Mode state: ON since 2026-12-18 (Zac picked B on every round-2 decision: palette "Sky and sun" = variant a, the goal target ring, the question on the first main menu after sign-in, the last row in Settings). `COLOUR_BLIND_BUILD_DEFAULT = true`: every signed-in account sees the Settings row and is asked once. The palette and the ring apply only to an account that turned the mode on, on every device; guests get no stored setting. `?lab=colourblind-off` is the per-load kill switch; `?cbvariant=a|b|c` forces a palette only together with `?lab=colourblind`.

## Measured problem (CIE76 colour difference, Machado 2009 matrices, severity 1.0; 2.3 is one just-noticeable step)

| Pair | Shipping | Worst case in the new palettes |
| --- | --- | --- |
| energy / info | 9 (tritan) | >= 31 |
| energy / danger | 21 (deutan) | >= 31 |
| energy / reward | 23 (protan) | >= 31 |

Pinned by `tests/theme/colourBlindPalettes.test.ts` (every role pair, every variant, protan / deutan / tritan).

## Audit table: spot | file | same bug? | action

| Spot | File | Same bug (meaning only in hue)? | Action |
| --- | --- | --- | --- |
| Meaning colours energy / info / reward / danger / anomaly | `src/theme/tokens.css` | Yes: the root of it | Remapped by the mode (CSS custom properties and canvas colours) |
| Canvas drawing (board, pickups, gates, HUD) | `src/theme/darkThemeCanvasBridge.ts` | Yes: colours are literals at draw time | One shared mapper installed at the canvas boundary; no per-draw-site edits, no frame cost growth |
| Hazard gates | legacy runtime hazard layer | No: solid vs dashed carry the meaning | None |
| Locked star | board pickups | No: padlock shape | None |
| Key counter | HUD | No: alpha and count text | None |
| Switch tile | Switch render | No: chevrons plus asleep halo shape | None |
| Coin and star pickups | pickups | No: distinct shapes | None |
| Player, trail, start and end marks | `withCosmeticColours` | Cosmetic, skin choice | Exempt, not remapped as meaning |
| Shard tone hue cycle | shard render | No: luminance-matched to gold, hue carries nothing | Left as is |
| Tile ramp (cool ladder) | `KEYLINE_BAND_PALETTES` | No: decorative, band readability is lightness | Greys and low-saturation ramps barely move; band floor tested |
| Neon text skin success / warning / error | `src/ui/skin/neonTextSkin.ts` | No: words carry it | None |
| Goal star under deutan simulation | f-02 capture | Weak: pale on pale wall, but halo and star shape remain | Fixed 2026-12-18: the mode-only white target ring (2B) |

Shape cue (round 2, option 2B "Goal target", Zac 2026-12-18): with the mode on, a white target ring with four notches over a dark edge sits round the goal (`src/render/colourBlindGoalRing.ts`, drawn after the goal marker in `MenuScene.fillPlayDynamicMarkerTile`; 10 strokes, fixed, theme colours bg.canvas + text.primary). It closes the one weak row above (goal star under deutan at L50). Every other meaning already had a shape; the full meaning-to-cue table is `COLOUR_BLIND_MEANING_CUES` in `src/theme/colourBlind/colourBlindLab.ts`, pinned by `tests/theme/colourBlindShapeCues.test.ts`. Not picked: 2C (coin circle, key square, Switch diamond outlines) and the trail stripe (dropped in the lab). The Guide Goal row says the mode rings the stars; its icon stays the default goal.

## Known edges (follow-ups)

- Fixed 2026-12-18 (lane cb-account): the value and the asked marker are per-account caches (`mazer.colour-blind.v1:user:<id>`, `mazer.colour-blind-asked.v1:user:<id>`) the account sync overwrites; the device-wide keys and the lab memory `mazer.lab.colourblind.v1` are removed at boot and never read. The question waits until the page has read the account, so a new device never asks twice. Pinned by tests/reset/legacy-colour-blind-account-only.test.ts.
- No account-creation timestamp reaches the client snapshot, so "after sign-up" is "first idle main menu after sign-in with the question unanswered"; existing accounts are asked once as well.
- Real-phone check and a check with a person who has colour-vision deficiency: not done.
