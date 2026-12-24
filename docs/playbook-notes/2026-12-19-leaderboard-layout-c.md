# 2026-12-19 - Leaderboard layout C "Menu X"

- WHAT changed: the Leaderboard sheet exits with an X in the title row (the header Menu button's Beacon drawn open, hit area >= 44x44) instead of a Back row. One left-aligned underline tab (Endless/Level), the meaning line on its own row with the online counter at its right. Names of 15+ letters end in an ellipsis so the level stays visible at 320 (new pure module `legacyLeaderboardNameFit.ts`). Removed `legacyLeaderboardHeaderRule.ts` (the centred title rules are gone). Fixture shape `longnames` added. The sheet always opens on the Level tab (registry default; no tab memory exists; regression tests in `legacy-leaderboard-overlay-plan.test.ts`).
- WHY: owner pick of layout C (Zac 2026-12-19) after the Back row crowded the sheet at 320 and long names pushed the score out of view.
- Rule: a name column that shares a row with a score must truncate with an ellipsis; `legacy-leaderboard-name-fit.test.ts` pins that every leaderboard name painter passes `ellipsis: true`.
- Rule: private helpers added to MenuScene must not sit between `requestLegacyPlayStart` and `buildLeaderboardOverlay` if their names contain words the mode-select source guard forbids ("leaderboard").
- Real-canvas CI check `verify-menu-online-counter.mjs` now asserts layout C (left tab, own meaning row, counter at its right).
- Evidence: see the PR body. Status: source only until merged and deployed. Not covered: a real phone.
