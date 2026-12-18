WHAT changed: MAZER-CHAL-001 daily maze, PR 3 of 3 (options only). New dev-only preview `daily-preview.html` (not a build input, not imported by main.ts) renders the daily screen and results card from the real kit (`createMazerButton`, `createStatusBanner`, tokens) in three looks: Card, List, Hero, with fixed sample data. `daily-options.html` is the options-page standard shell with the real preview in the frame, three states and a star on A. Pure share text in `src/ui/daily/dailyShare.ts` (spoiler-free 7x7 route grid, time, moves, place, streak) with tests in `tests/ui/dailyShare.test.ts`. Nothing is wired into the game; no flag yet.

WHY it changed: Zac picks the UI first, then the build goes behind a flag that stays off until the SQL (#849) is applied.

Rule: the daily maze board must never be drawn on the pre-start screen, because the maze depends on the server day salt handed out at start; the screen shows size, Switch and streak only.
Pattern: a screen that does not exist in the app yet is previewed through a dev-only page built from the real kit, and the options page says so in its build note.
Failure Mode: an options page with an empty-query option A normally means "live now"; here nothing is live, so lint `today-option` WARNs by design.

Status: source only; lint 0 FAIL (33 PASS, 2 WARN); not verified on a real phone.
