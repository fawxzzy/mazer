/**
 * ONE wording pin: the Coins sentence is the SAME text in the tab note, the Help row answer and the SQL proposal
 * README, so the tab can never promise something the Help row or the server does not (Zac 2026-12-20).
 *
 * The Streak tab shows only its caption "Longest Login Streak" (Zac 2026-12-29): the streak counts sign-in days only,
 * so there is no Daily wording and no release-order gate any more (the login SQL is applied, 2026-12-27). Its Help row
 * says what it counts in its own sentence (LEGACY_LEADERBOARD_STREAK_HELP_ANSWER).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  LEGACY_LEADERBOARD_BOARDS,
  LEGACY_LEADERBOARD_COINS_NOTE,
  LEGACY_LEADERBOARD_STREAK_HELP_ANSWER
} from '../../src/legacy-runtime/legacyLeaderboardBoards';
import { HELP_FAQ_ROWS } from '../../src/ui/help/helpState';

const readOf = (folder: string): string => readFileSync(join(process.cwd(), 'docs/ops/sql-proposals', folder, 'README.md'), 'utf8').replace(/\r\n/g, '\n');
const COINS_README = readOf('mazer-boards-20261219');
const boardOf = (id: string) => LEGACY_LEADERBOARD_BOARDS.find((board) => board.id === id)!;
const helpAnswer = (id: string) => HELP_FAQ_ROWS.find((row) => row.id === id)?.answer;

describe('board notes: tab, Help row and proposal README', () => {
  test('exact sentences', () => {
    expect(LEGACY_LEADERBOARD_COINS_NOTE).toBe('Counts every coin you have ever earned. Spending coins never lowers it.');
    expect(LEGACY_LEADERBOARD_STREAK_HELP_ANSWER).toBe('Your longest run of days signed in back to back. Finishing a maze does not count.');
  });

  test('streak: caption only, login wording only, and Help says logins and never a maze finish', () => {
    const streak = boardOf('streak');
    expect(streak.caption).toBe('Longest Login Streak');
    expect(streak.note).toBeNull();
    expect(streak.emptyBody).toBe('Sign in on back-to-back days to build a streak.');
    expect(`${streak.caption} ${streak.emptyBody}`).not.toMatch(/daily maze|finish/i);
    expect(helpAnswer('streak-board')).toBe(LEGACY_LEADERBOARD_STREAK_HELP_ANSWER);
    expect(LEGACY_LEADERBOARD_STREAK_HELP_ANSWER).toMatch(/signed in/);
    // The Help answer is not a tab note: no board shows it under a tab.
    for (const board of LEGACY_LEADERBOARD_BOARDS) expect(board.note, board.id).not.toBe(LEGACY_LEADERBOARD_STREAK_HELP_ANSWER);
  });

  test('coins: tab note, Help row and README', () => {
    expect(boardOf('coins').note).toBe(LEGACY_LEADERBOARD_COINS_NOTE);
    expect(helpAnswer('coins-board')).toBe(LEGACY_LEADERBOARD_COINS_NOTE);
    expect(COINS_README).toContain(LEGACY_LEADERBOARD_COINS_NOTE);
  });

  test('the Level board has no note', () => {
    expect(boardOf('level').note).toBeNull();
  });
});
