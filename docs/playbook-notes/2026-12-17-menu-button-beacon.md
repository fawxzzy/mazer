WHAT changed: The Menu (dropdown) toggle is now a "Beacon": a 40 px filled accent block (alpha 0.92, theme accent) with the three-line glyph (open: X) drawn on it in the dark control ink at full strength, plus a soft ring that grows out of the block's edge and fades once per header blink loop. `src/render/menuToggleArt.ts` (`drawMenuToggle`, `drawMenuTogglePlate`, `resolveMenuTogglePlatePlan`, `resolveMenuToggleRingPhase`); `src/render/menuDropdownButtons.ts` (main menu closed/open toggle; the host method is now `ringPhase`, replacing `blinkAlpha`), `src/scenes/MenuScene.ts` (in-game Menu control and the Guide Menu row) call it. The header blink drives the ring, never the glyph. Pressed dims the block; Reduced Motion holds the ring still. Pins updated in `tests/scenes/menu-render-frame.test.ts`, `tests/render/button-icons.test.ts`, `tests/reset/legacy-guide-content-drift.test.ts`; host mocks renamed in three render tests; `tests/render/menu-toggle-art.test.ts` rewritten. Mail update entry `content/updates/entries/2026-12-17-b.json`.

WHY it changed: Measured baseline: the bare glyph inked 5-7% of its hit box and the blink trough fell to 1.8:1 over dark boards and 1.2:1 over walls, so the button was easy to miss. A solid accent block is the one filled control in the header (the Guide and Sound chips are dark glass) and the dark lines on it hold contrast at every pulse phase.

Rule: a control that blinks must pulse its frame, never its only glyph; give any glyph that sits over the board a solid ground.

Failure Mode: a whole-graphics alpha blink also dims the glyph, so the contrast floor is the trough, not the peak. A per-frame sawtooth ring would redraw Graphics every frame; the phase is quantised to 20 steps per loop (about 8 redraws a second).

Decision: Zac picked Beacon from the chip / pill / beacon options page on 2026-12-17. The earlier chip build (PR #835 head 04f6bd3e) was replaced; the pill ("MEN" clipped at 320 px) was not built. Differences from the options-page lab, on purpose: the ring pulse is always on (the lab's "first sessions only" has no session-count source), it is held still under Reduced Motion, the block colour follows the theme accent, and the Mail envelope stays left of the block instead of overlapping its corner.

Evidence: unit tests for the plan, ring phase and draw order plus the pin tests; captures at 320x568, 375x667, 390x844 (menu, L13, L60, L150; closed, pressed and open) and the Guide row in the worktree's gitignored `tmp/menubtn-evidence/`. Generation, trail cost and hazard code are not touched.

Follow-up: the unread Mail envelope sits left of the block on the same row (`resolveMailSymbolPlan` `plateSize`), pinned by a no-overlap test in `tests/render/mail-art.test.ts`. The icon set's spark dot is the same cyan as the block, so it is invisible on the block by design.

Status: source change; CI pending at time of writing. Not verified on a real phone.
