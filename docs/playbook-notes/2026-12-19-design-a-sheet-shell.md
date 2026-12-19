WHAT changed: design batch A part 1 (Zac 2026-12-19). One shared sheet shell, `src/legacy-runtime/legacySheetShell.ts` (frame, card placement, CSS vars for DOM sheets, exit labels), extracted from the Leaderboard plan (layout C, #870) with no visual change; the Settings sheet (menu context) now hangs from it: the header Menu button turns into a back arrow (`src/render/sheetBackControl.ts`, the Beacon block plus a left arrow) that closes the sheet and reopens the Menu dropdown, and the "Back to menu" row is gone. F8: the "Dark mode" row is now "Purple theme" (caption "Darker look with purple accents. ..."), Guide copy and pins follow. F9: the Menu Sound row toasts "Sound on." / "Sound off." (`resolveLegacySoundToggleMessage`). Mail entry 2026-12-19-c.

WHY it changed: Zac asked for Help, Guide and Settings to share the Leaderboard layout C look on one code path, for the header X to become a back control in sheets opened from the dropdown, and for two small fixes (the confusing Dark mode label, a silent Sound toggle).

Rule: a sheet's frame comes from the shell, never from its own copy of the card maths; a new sheet passes `headerControl` and reads `exit`.

Pattern: the exit control sits on the header Menu button's Beacon block, so the way out is exactly where the player tapped in.

Failure Mode: two sheets carried the same card width / centring maths (Settings and Leaderboard), so a fix in one drifted from the other; the shell-equality test now pins Leaderboard and Settings to the same frame.

Decision: (1) The pause Settings sheet keeps its Resume row and gets no header arrow: the in-game header belongs to the HUD (design B lane). (2) Toast copy keeps the trailing period every other toast uses. (3) "Purple theme" replaces "Dark mode" because the default look is already dark.

Evidence: tsc clean; vitest sheet-shell 6, settings plan 88, leaderboard plan 162, hit targets 6, header wiring 10, message copy 3, dark mode 12, guide drift 51, message inventory 13; Chromium headless captures at 390x844 and 320x568 (Settings, back to dropdown, Leaderboard after), every PNG read. Not checked on a real phone; WebKit not run.

Follow-up: design batch A part 2: Guide list + detail with live previews on the shell, Help (DOM) on the shell via the CSS vars.

Status: source change, PR open, not merged or deployed.
