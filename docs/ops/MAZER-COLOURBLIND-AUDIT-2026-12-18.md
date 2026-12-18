# Mazer colour-blind mode audit (MAZER-A11Y-001, 2026-12-18)

Scope: where the game uses hue to carry meaning, whether a shape or text already carries it, and what the new mode does.
Mode state: dormant. `COLOUR_BLIND_BUILD_DEFAULT = false`; only `?lab=colourblind` (remembered on the device) turns the Settings row, the post-sign-in question and the palette on. Flip the single constant once Zac picks a palette.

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
| Goal star under deutan simulation | f-02 capture | Weak: pale on pale wall, but halo and star shape remain | Follow-up: watch on phone; shape cue only if testers lose it |

Shape cues were NOT added: the simulated captures (protan, deutan, tritan, gray; variant a, levels 13 and 50) showed no collapsed pair that a shape does not already carry.

## Known edges (follow-ups)

- `mazer.colour-blind.v1` and `mazer.colour-blind-asked.v1` are device keys, not user-scoped: a second account on one device inherits the value through sync. Same as the shard notice flag.
- No account-creation timestamp reaches the client snapshot, so "after sign-up" is "first idle main menu after sign-in with the question unanswered"; existing accounts are asked once as well.
- Real-phone check and a check with a person who has colour-vision deficiency: not done.
