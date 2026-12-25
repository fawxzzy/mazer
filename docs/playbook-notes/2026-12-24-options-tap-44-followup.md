# Options pages: tap-target follow-up (feedback stars 43 px)

- WHAT changed: feedback stars have a 44 px width floor (`min-width: 44px`, was `0`) and the sheet layout star gap is 4 px (was 8) so five stars still fit at 320 px; the theme link on the four options pages and the help attach checkbox row are 44 px tall. New `scripts/visual/options-tap-audit.mjs` (chromium + webkit, 320x640 and 390x844) and three more pins in options-pages-phone-rules.test.ts.
- WHY: root cause was `flex: 0 1 52px` with `min-width: 0` on `.mazer-feedback__star`: the row shrank the stars to 43.2 px (sheet) and 42.8 px (compact) under the 44 px rule of #922. The same class: 18 px inline theme links (4 pages) and a 36 px checkbox label. The star CSS is shared with the in-game feedback popup, so narrow phones get the 44 px stars there too (no change where they already fit).
- Rule: a flex child with a tap-target size needs a min-width floor, not `min-width: 0`.
- Evidence: audit before the fix lists 104 controls under 44 px, after the fix 0, across 13 pages and states in both engines.
- Status: in review.
