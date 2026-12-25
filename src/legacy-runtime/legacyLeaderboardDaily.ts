// The Daily tab of the leaderboard sheet (picks D2-A, 2026-12-20): today's fastest finishers, read from
// `mazer_daily_leaderboard_v1(p_day date)` (docs/ops/sql-proposals/mazer-daily-maze-20261220-v3, APPLIED 2026-12-24; a server without it
// shows the board's designed "not ready" state, never fake rows). Shown by the boards switch (BOARDS_BUILD_DEFAULT, on) once the
// capability probe answers, like the Streak and Coins tabs.
//
// Answer: `{day, final, settled, finishers, top: [{rank, name, serverMs, moves, isSelf}], self: null | {status, rank,
// serverMs, moves, hasUsername, rankEligible}}`. Mapped onto the live board's entry shape (the time in whole milliseconds
// rides in `playerLevel`, a decimal string; the view formats it with `formatDailyBoardTime`). Rules from the proposal's
// README: tied rows share a rank (1, 2, 2, 4), so a row is never keyed or de-duplicated by `rank`; the time is the server's
// whole milliseconds, never rounded to tenths; `review_flag` is server-only (not in the answer).
//
// Pure: no Phaser, no DOM, no network.
import { dailyDateKeyForInstant } from './dailyMazeCore';
import type { LegacyLeaderboardEntry, LegacyLeaderboardSelfRank } from './legacyLeaderboard';
import type { LegacyLeaderboardBoardAnswer } from './legacyLeaderboardBoards';

/** Rows the Daily tab shows: the server's own top (c_top = 100 in mazer_daily_leaderboard_v1), pinned to the SQL by a test. */
export const LEGACY_LEADERBOARD_DAILY_TOP_N = 100;

/** The server function. */
export const DAILY_BOARD_RPC = 'mazer_daily_leaderboard_v1';

/** The call's argument: today's UTC date (the server raises for a future day, so never a local date). */
export const buildDailyBoardRpcArgs = (nowMs: number): { p_day: string } => ({ p_day: dailyDateKeyForInstant(nowMs) });

/** "0:21.437": minutes, seconds and the server's whole milliseconds. An unreadable value shows a dash. */
export const formatDailyBoardTime = (value: string): string => {
  if (!/^\d+$/.test(value)) return '–';
  const ms = Number(value);
  const total = Math.round(ms);
  const minutes = Math.floor(total / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(total % 1000).padStart(3, '0')}`;
};

const wholeNumber = (value: unknown, min: number): string | null => (
  typeof value === 'number' && Number.isInteger(value) && value >= min ? String(value) : null
);

export const parseLegacyLeaderboardDailyAnswer = (data: unknown): LegacyLeaderboardBoardAnswer => {
  const root = data !== null && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : {};
  const top = Array.isArray(root.top) ? root.top : [];
  const entries: LegacyLeaderboardEntry[] = [];
  for (const row of top) {
    if (row === null || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const rank = wholeNumber(r.rank, 1);
    const ms = wholeNumber(r.serverMs, 1);
    if (rank === null || ms === null || typeof r.name !== 'string') continue;
    entries.push({ isRequestingUser: r.isSelf === true, playerLevel: ms, rank, username: r.name });
  }
  let selfRank: LegacyLeaderboardSelfRank | null = null;
  const self = root.self;
  if (self !== null && typeof self === 'object' && !Array.isArray(self)) {
    const s = self as Record<string, unknown>;
    const rank = wholeNumber(s.rank, 1);
    const ms = wholeNumber(s.serverMs, 1);
    // Unranked (no finish, no username, hidden) = null: the sheet then shows the dash row for a named player.
    if (rank !== null && ms !== null && s.hasUsername === true && s.status === 'finished') {
      selfRank = { hasUsername: true, playerLevel: ms, rank };
    }
  }
  return { entries, selfRank };
};
