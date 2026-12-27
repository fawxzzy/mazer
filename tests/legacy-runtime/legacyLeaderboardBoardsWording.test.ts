/**
 * ONE wording pin: the two sentences that say what the Streak and Coins boards count are the SAME text in the tab note,
 * the Help row answer and the SQL proposal README, so the tab can never promise something the Help row or the server
 * does not (Zac 2026-12-20).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  LEGACY_LEADERBOARD_BOARDS,
  LEGACY_LEADERBOARD_COINS_NOTE,
  LEGACY_LEADERBOARD_STREAK_NOTE
} from '../../src/legacy-runtime/legacyLeaderboardBoards';
import { HELP_FAQ_ROWS } from '../../src/ui/help/helpState';

const readOf = (folder: string): string => readFileSync(join(process.cwd(), 'docs/ops/sql-proposals', folder, 'README.md'), 'utf8').replace(/\r\n/g, '\n');
// The Streak board's source moved to the login streak (Zac 2026-12-27): its sentence lives in that proposal's README.
const README_OF = { coins: readOf('mazer-boards-20261219'), streak: readOf('mazer-streak-login-20261227') } as const;

describe('board notes: tab, Help row and proposal README say the same sentence', () => {
  test('exact sentences', () => {
    expect(LEGACY_LEADERBOARD_COINS_NOTE).toBe('Counts every coin you have ever earned. Spending coins never lowers it.');
    expect(LEGACY_LEADERBOARD_STREAK_NOTE).toBe('Your longest run of days signed in back to back, shown in days.');
  });

  test.each([
    ['streak', 'streak-board', LEGACY_LEADERBOARD_STREAK_NOTE],
    ['coins', 'coins-board', LEGACY_LEADERBOARD_COINS_NOTE]
  ] as const)('%s: tab note, Help row and README', (boardId, helpId, sentence) => {
    expect(LEGACY_LEADERBOARD_BOARDS.find((board) => board.id === boardId)?.note).toBe(sentence);
    expect(HELP_FAQ_ROWS.find((row) => row.id === helpId)?.answer).toBe(sentence);
    expect(README_OF[boardId]).toContain(sentence);
  });

  test('the Level board has no note', () => {
    expect(LEGACY_LEADERBOARD_BOARDS.find((board) => board.id === 'level')?.note).toBeNull();
  });
});
