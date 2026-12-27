/**
 * ONE wording pin: the two sentences that say what the Streak and Coins boards count are the SAME text in the tab note,
 * the Help row answer and the SQL proposal README, so the tab can never promise something the Help row or the server
 * does not (Zac 2026-12-20).
 *
 * Release-order gate (review HOLD on #951, 2026-12-27): the Streak login wording shows only once mazer_streak_login_v1
 * answered (legacyStreakLoginLive.ts). Before that the board still ranks Daily finishes, so the tab and Help say that.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  LEGACY_LEADERBOARD_BOARDS,
  LEGACY_LEADERBOARD_COINS_NOTE,
  LEGACY_LEADERBOARD_STREAK_NOTE,
  LEGACY_LEADERBOARD_STREAK_NOTE_DAILY
} from '../../src/legacy-runtime/legacyLeaderboardBoards';
import { resetLegacyStreakLoginLiveForTests, setLegacyStreakLoginLive } from '../../src/legacy-runtime/legacyStreakLoginLive';
import { HELP_FAQ_ROWS } from '../../src/ui/help/helpState';

const readOf = (folder: string): string => readFileSync(join(process.cwd(), 'docs/ops/sql-proposals', folder, 'README.md'), 'utf8').replace(/\r\n/g, '\n');
// The Streak board's source moved to the login streak (Zac 2026-12-27): its sentence lives in that proposal's README.
// Until that SQL is live the board is the boards proposal's Daily streak, whose README carries the Daily sentence.
const README_OF = { coins: readOf('mazer-boards-20261219'), streak: readOf('mazer-streak-login-20261227'), streakDaily: readOf('mazer-boards-20261219') } as const;
const streakBoard = () => LEGACY_LEADERBOARD_BOARDS.find((board) => board.id === 'streak')!;
const helpAnswer = (id: string) => HELP_FAQ_ROWS.find((row) => row.id === id)?.answer;

afterEach(() => resetLegacyStreakLoginLiveForTests());

describe('board notes: tab, Help row and proposal README say the same sentence', () => {
  test('exact sentences', () => {
    expect(LEGACY_LEADERBOARD_COINS_NOTE).toBe('Counts every coin you have ever earned. Spending coins never lowers it.');
    expect(LEGACY_LEADERBOARD_STREAK_NOTE).toBe('Your longest run of days signed in back to back, shown in days.');
    expect(LEGACY_LEADERBOARD_STREAK_NOTE_DAILY).toBe('Your longest run of daily mazes finished on back-to-back days, shown in days.');
  });

  test('streak, login SQL live: tab note, Help row and README say the login sentence', () => {
    setLegacyStreakLoginLive(true);
    expect(streakBoard().note).toBe(LEGACY_LEADERBOARD_STREAK_NOTE);
    expect(streakBoard().caption).toBe('Best login streak');
    expect(streakBoard().emptyBody).toBe('Sign in on back-to-back days to build a streak.');
    expect(helpAnswer('streak-board')).toBe(LEGACY_LEADERBOARD_STREAK_NOTE);
    expect(README_OF.streak).toContain(LEGACY_LEADERBOARD_STREAK_NOTE);
  });

  test('streak, login SQL not live (deploy before the apply): the Daily wording, never "signed in"', () => {
    for (const run of [() => undefined, () => { setLegacyStreakLoginLive(true); setLegacyStreakLoginLive(false); }]) {
      run();
      expect(streakBoard().note).toBe(LEGACY_LEADERBOARD_STREAK_NOTE_DAILY);
      expect(streakBoard().caption).toBe('Best daily maze streak');
      expect(streakBoard().emptyBody).toBe('Finish a daily maze to start a streak.');
      expect(helpAnswer('streak-board')).toBe(LEGACY_LEADERBOARD_STREAK_NOTE_DAILY);
      expect(`${streakBoard().note} ${streakBoard().caption} ${streakBoard().emptyBody}`).not.toMatch(/sign|login/i);
      expect(README_OF.streakDaily).toContain(LEGACY_LEADERBOARD_STREAK_NOTE_DAILY);
    }
  });

  test('coins: tab note, Help row and README', () => {
    expect(LEGACY_LEADERBOARD_BOARDS.find((board) => board.id === 'coins')?.note).toBe(LEGACY_LEADERBOARD_COINS_NOTE);
    expect(helpAnswer('coins-board')).toBe(LEGACY_LEADERBOARD_COINS_NOTE);
    expect(README_OF.coins).toContain(LEGACY_LEADERBOARD_COINS_NOTE);
  });

  test('the Level board has no note', () => {
    expect(LEGACY_LEADERBOARD_BOARDS.find((board) => board.id === 'level')?.note).toBeNull();
  });
});
