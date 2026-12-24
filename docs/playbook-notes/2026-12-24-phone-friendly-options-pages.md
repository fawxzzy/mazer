# Phone-friendly options pages

- WHAT changed: the option bars of board-cost-options.html and trail-perf-options.html are a 44 px button grid and start collapsed behind an Info toggle on screens up to 480 px wide; the game-mode dial labels (game-mode-options.html only) and the sliders of the controls options doc page are 44 px tall targets. New pin test tests/architecture/options-pages-phone-rules.test.ts.
- WHY it changed: Zac wants every options page usable at 320 to 390 px. The bench bars had 26 px buttons and covered about 40% of a 320 px screen; the dial labels were 27 px.
- Rule: a dev-only options page has device-width viewport, tap targets of at least 44 px, no page-wide horizontal overflow, and long text behind a toggle on a phone. Shipped feedback stars (43 px wide at 320) are a follow-up, not changed here.
- Evidence: phone-shot and a tap-target audit at 390 and 320 in chrome and webkit before and after; dial rail height unchanged within 0.02 px.
- Status: in review.
