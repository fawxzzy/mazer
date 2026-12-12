# 2026-12-12 - Coins review HOLD fixes: +1 under the coin pill, fixed-width count, L1 footprint, tolerant coin store (MAZER-ECON-002)

- WHAT changed:
  - The pickup "+1" now rises from under the coin pill, left-aligned with the count (`resolveCoinPlusOneRect`). Before, it sat at the coin pill's right edge + 4 px, which is where the key pill starts on every key level.
  - New pure helper `src/render/hudTransientLabels.ts`, tested by `tests/render/hud-transient-labels.test.ts`. It lists every short-lived HUD mark: the coin +1 over its rise and under Reduced Motion, the coin arrival ring and the key arrival rings. Each mark is checked against every pill (Menu glyph, coin, key).
  - Counts from 1000 are compact, rounded down: "1.0k", "9.9k", "10k", "1.0M", never more than 4 glyphs.
  - In the fixed slot the count draws full size up to the slot plus half the right padding (25 px). It scales down only when wider. Measured in headless Chrome and WebKit at 500 12px: 999 is 22.1 px, 1.0k 22.7, 9.9k 24.6, 999k 28.8.
  - The coin keep-out rect applies only from COIN_FIRST_LEVEL, so L1 builds its pre-coin board.
  - `parseCoinStoreRecord` drops each bad part on its own. A record that cannot be read at all is copied to `<key>:unreadable` once, before the first overwrite.
  - `scripts/analysis/switch-gate-census.ts` counts Switch gates per board with the pre-coin HUD vs the shipped HUD.
- WHY it changed: an independent review held PR #823 because:
  - the +1 painted over the first key slot;
  - the count could outgrow its reserved width;
  - a comment wrongly said production never takes the keyPill-coin branch;
  - one bad stored entry wiped the whole balance.
- Rule: every short-lived HUD label (a +1, a ring, a toast) is listed in `resolveHudTransientLayout` and must clear every pill except its own. A new mark joins the list, and the test covers it at 320/390/430 for 0..8 keys.
- Failure Mode: placing a label "just right of" its owner pill in an arrangement where another pill now sits there. A pure geometry test catches it. A capture on a level without the neighbour (pre-key levels) does not.
- Failure Mode: reserving text width from a glyph-share estimate (0.56 em). Real faces run wider: "999" is 22.1 px against the 21 px estimate. Measure in the browser before scaling, or the look below 1000 changes.
- Evidence: Switch-gate census L1-600, 2 seeds x 320/390/430 = 3600 boards. Gated boards: 2120 with the pre-coin HUD, 2131 shipped. 27 lose their gate and 38 gain one. Boards at or below L100 that lose it: L24, L59 and L69, all at 320. The pre-coin arrangement matches main on all 900 boards of L1-150.
- Status: PR #823 fix round. Real phone not checked.
