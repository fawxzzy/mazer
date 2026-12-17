WHAT changed: The Menu (dropdown) toggle is now a "chip": a 40 px dark plate with an accent keyline, the three-line glyph (open: X) drawn on top at full strength. New `src/render/menuToggleArt.ts` (`drawMenuToggle`, `drawMenuTogglePlate`, `resolveMenuTogglePlatePlan`); `src/render/menuDropdownButtons.ts` (main menu closed/open toggle), `src/scenes/MenuScene.ts` (in-game Menu control and the Guide Menu row) now call it. The blink drives the keyline, not the glyph alpha. Reduced Motion still holds it still. Pins updated in `tests/scenes/menu-render-frame.test.ts`, `tests/render/button-icons.test.ts`, `tests/reset/legacy-guide-content-drift.test.ts`; new `tests/render/menu-toggle-art.test.ts`. Mail update entry `content/updates/entries/2026-12-17-b.json`.

WHY it changed: Measured baseline: the bare glyph inked 5-7% of its hit box and the blink trough fell to 1.8:1 over dark boards and 1.2:1 over walls, so the button was easy to miss. The plate keeps the glyph at >= 15:1 by construction (glyph ink over a ~0.9-alpha dark plate), at every blink phase.

Rule: a control that blinks must blink its frame, never its only glyph; draw a plate under any glyph that sits over the board.

Failure Mode: a whole-graphics alpha blink also dims the glyph, so the contrast floor is the trough, not the peak.

Decision (delegated): chip over pill ("MEN" clipped at 320 px) and beacon (filled block, hides the glyph); both were captured and rejected.

Evidence: 6 new unit tests plus the 72 pin tests; captures at 320x568, 375x667, 390x844 (menu, L13, L60, L150; closed and open) and the Guide row in the worktree's gitignored `tmp/menubtn-evidence/`. Generation, trail cost and hazard code are not touched.

Follow-up: the unread Mail envelope used to overlap the chip corner; it now sits left of the plate on the same row (`resolveMailSymbolPlan` `plateSize`), pinned by a no-overlap test in `tests/render/mail-art.test.ts`; captures at 320, 375, 390 in `tmp/menubtn-evidence/mail/`.

Status: source change; CI pending at time of writing. Not verified on a real phone.
