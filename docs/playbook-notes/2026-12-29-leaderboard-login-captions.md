# Playbook note: leaderboard captions, tab order and the login-only streak (2026-12-29)

WHAT: Zac 2026-12-29. Board captions are Level "Highest level rankings", Daily "Daily level rankings", Coins "Total coins earned", Streak "Longest Login Streak" (one copy: `LEGACY_LEADERBOARD_CAPTIONS` in `src/legacy-runtime/legacyLeaderboardBoards.ts`; the Endless header, the overlay plan, the online-counter row and the sheet header view read it). Tab order is Level, Daily, Coins, Streak (`LEGACY_LEADERBOARD_BOARD_ORDER`; the capability probe still skips a board whose function does not answer without reordering the others). The Streak board shows only its caption, no note, and its Help answer is its own sentence. The streak counts logins only: the `legacyStreakLoginLive` gate, the "Best daily maze streak" wording, the play fallback (`mazer_streak_play_v1`) and the finish hook in the menu badge presenter are gone; a maze finish never moves the streak. No SQL change.

WHY: the gate existed only to bridge the release order of the streak-login SQL, which has been applied since 2026-12-27; the play fallback made a maze finish count as a streak day, which is not what the streak means.

Server read: `mazer_leaderboard_streak_v1` ranks `mazer_streak_states.best_streak` (best ever, own row included; `docs/ops/sql-proposals/mazer-streak-login-20261227/apply.sql`). A player who missed a day keeps their best on the board, which matches "Longest Login Streak", so no SQL proposal is needed. The badge and the Daily chip show the current streak and read 0 (day 1 after the next login) after a missed day (`streakCurrentOnClientDay`, PR with commit edaf7f89).

Rule: a board's caption, tab position and note each live in ONE table in `legacyLeaderboardBoards.ts`; a test fails when a copy elsewhere drifts or a board is added without a place in the order table.

Evidence: `tests/legacy-runtime/legacyLeaderboardBoards.test.ts` ("one copy source"), `legacyLeaderboardBoardsWording.test.ts`, `legacyStreakSync.test.ts` ("a maze finish never moves the streak"), `tests/render/streakBadgePresenter.test.ts`, `tests/reset/legacy-player-message-inventory.test.ts`.
