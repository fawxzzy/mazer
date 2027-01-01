# 2027-01-01 - The opened drop-down's X is the mode selector's X (one shared painter)

- WHAT changed:
  - `src/render/menuCloseX.ts` is the one painter and the one set of constants for the close X (chip-glyph X, rainbow border, dark glass, rounded-square frame). `src/render/menuCloseXImage.ts` hosts it as a Phaser canvas-texture Image over the drop-down toggle; `menuDropdownButtons.ts` shows it when the menu is open (fade from half open). The mode selector's front-door Back X (`modeSelectFx.ts`) now paints through the same module; its local constants were removed.
  - `tests/render/menu-close-x-shared.test.ts` pins that both call sites import the shared module and that neither re-declares the look.
- WHY: owner 2027-01-01: "the x button from the opened drop down menu should be made to look the same as the x button in game mode selection screen". Before, the drop-down X was a teal plate with a dark cross (`drawMenuToggle` at progress 1).
- Rule: a control shown on two surfaces is one module with one set of numbers; a surface hosts it, never redraws it.
- Failure Mode: the host first dimmed the X to the toggle's idle alpha (0.85), which made it visibly dimmer than the selector's X; only a pixel measurement (brightness max 254 vs 253 after the fix) caught it.
- Follow-ups (not in this change): other `drawMenuToggle` progress-1 users still draw the old teal X (`MenuScene` leaderboard exit X, `sheetBackControl.ts`, guide icon, in-game menu button, update badge).
- Status: source and emulation only. Real-phone look not verified. No press state was added (the selector's X has none).
