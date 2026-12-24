import { describe, expect, it } from 'vitest';
import {
  buildDailyBoardRpcArgs,
  DAILY_BOARD_RPC,
  formatDailyBoardTime,
  parseLegacyLeaderboardDailyAnswer
} from '../../src/legacy-runtime/legacyLeaderboardDaily';
import { LEGACY_LEADERBOARD_BOARDS } from '../../src/legacy-runtime/legacyLeaderboardBoards';
import { buildLegacyLeaderboardViewModel, type LegacyLeaderboardViewState } from '../../src/legacy-runtime/legacyLeaderboardView';

// Picks D2-A (2026-12-20): the Daily tab of the leaderboard sheet. The server function is a SQL PROPOSAL (not applied), so
// these tests pin the CONTRACT in docs/ops/sql-proposals/mazer-daily-maze-20261220-v3 and the sheet's states, not a live answer.
describe('daily board rpc call', () => {
  it('asks for one UTC day, never the local date', () => {
    expect(DAILY_BOARD_RPC).toBe('mazer_daily_leaderboard_v1');
    expect(buildDailyBoardRpcArgs(Date.UTC(2026, 11, 20, 23, 59, 59))).toEqual({ p_day: '2026-12-20' });
    expect(buildDailyBoardRpcArgs(Date.UTC(2026, 11, 21, 0, 0, 1))).toEqual({ p_day: '2026-12-21' });
  });

  it('the Daily board def points at that function', () => {
    const daily = LEGACY_LEADERBOARD_BOARDS.find((b) => b.id === 'daily')!;
    expect(daily.rpc).toBe(DAILY_BOARD_RPC);
    expect(daily.formatValue).toBe(formatDailyBoardTime);
  });
});

describe('daily board time', () => {
  it('shows whole milliseconds, never rounded to tenths', () => {
    expect(formatDailyBoardTime('21437')).toBe('0:21.437');
    expect(formatDailyBoardTime('21400')).toBe('0:21.400');
    expect(formatDailyBoardTime('83005')).toBe('1:23.005');
    expect(formatDailyBoardTime('600000')).toBe('10:00.000');
  });

  it('an unreadable value is a dash', () => {
    for (const bad of ['', 'abc', '-5']) expect(formatDailyBoardTime(bad)).toBe('–');
  });
});

describe('daily board answer', () => {
  const answer = {
    day: '2026-12-20', final: false, finishers: 4, settled: false,
    self: { hasUsername: true, moves: 40, rank: 2, rankEligible: true, serverMs: 22_100, status: 'finished' },
    top: [
      { isSelf: false, moves: 38, name: 'ana', rank: 1, serverMs: 21_437 },
      { isSelf: true, moves: 40, name: 'me', rank: 2, serverMs: 22_100 },
      { isSelf: false, moves: 41, name: 'bo', rank: 2, serverMs: 22_100 },
      { isSelf: false, moves: 50, name: 'cy', rank: 4, serverMs: 30_000 }
    ]
  };

  it('maps rows into the live entry shape; tied rows keep the SAME rank (1, 2, 2, 4)', () => {
    const out = parseLegacyLeaderboardDailyAnswer(answer);
    expect(out.entries.map((e) => [e.rank, e.username, e.playerLevel, e.isRequestingUser])).toEqual([
      ['1', 'ana', '21437', false], ['2', 'me', '22100', true], ['2', 'bo', '22100', false], ['4', 'cy', '30000', false]
    ]);
    expect(out.selfRank).toEqual({ hasUsername: true, playerLevel: '22100', rank: '2' });
  });

  it('a self row that is not a ranked finish (no run, no username, hidden) is no self rank', () => {
    for (const self of [
      null,
      { ...answer.self, status: 'none', rank: null, serverMs: null },
      { ...answer.self, hasUsername: false },
      { ...answer.self, rank: null }
    ]) {
      expect(parseLegacyLeaderboardDailyAnswer({ ...answer, self }).selfRank).toBeNull();
    }
  });

  it('malformed rows are dropped and a malformed answer is an empty board', () => {
    const out = parseLegacyLeaderboardDailyAnswer({ top: [null, { rank: 0, name: 'z', serverMs: 5 }, { rank: 1, name: 7, serverMs: 5 }, { rank: 1, name: 'ok', serverMs: 0 }, { rank: 3, name: 'fine', serverMs: 9 }] });
    expect(out.entries.map((e) => e.username)).toEqual(['fine']);
    for (const bad of [null, undefined, 'x', 5, [], {}]) {
      expect(parseLegacyLeaderboardDailyAnswer(bad)).toEqual({ entries: [], selfRank: null });
    }
  });

  it('never carries the server-only review flag onto a row', () => {
    const out = parseLegacyLeaderboardDailyAnswer({ top: [{ isSelf: false, name: 'a', rank: 1, review_flag: true, serverMs: 5 }] });
    expect(Object.keys(out.entries[0]!).sort()).toEqual(['isRequestingUser', 'playerLevel', 'rank', 'username']);
  });
});

describe('daily tab on the sheet', () => {
  const state = (patch: Partial<LegacyLeaderboardViewState> = {}): LegacyLeaderboardViewState => ({
    entries: parseLegacyLeaderboardDailyAnswer({
      top: [{ isSelf: false, name: 'ana', rank: 1, serverMs: 21_437 }, { isSelf: true, name: 'me', rank: 2, serverMs: 22_100 }]
    }).entries,
    errorMessage: null,
    online: true,
    selfRank: { hasUsername: true, playerLevel: '22100', rank: '2' },
    selfUsername: 'me',
    signedIn: true,
    status: 'ready',
    usernameGate: 'ok',
    ...patch
  });

  it('paints times, a TIME column and a spoken time (not a grouped count)', () => {
    const view = buildLegacyLeaderboardViewModel(state(), { board: 'daily' });
    expect(view.columns?.level).toBe('TIME');
    expect(view.modeHeader?.eyebrow).toBe('DAILY');
    expect(view.rows.map((r) => r.levelText)).toEqual(['0:21.437', '0:22.100']);
    expect(view.rows[0]!.accessibilityLabel).toBe('Position 1, ana, finished in 0:21.437');
    expect(view.rows[1]!.accessibilityLabel).toBe('Position 2, me, finished in 0:22.100, you');
    expect(view.selfRow?.levelText).toBe('0:22.100');
    expect(view.boardTabs?.tabs.map((t) => t.id)).toEqual(['level', 'streak', 'coins', 'daily']);
  });

  it('empty day: its own line; the tabs stay so the player can switch', () => {
    const view = buildLegacyLeaderboardViewModel(state({ entries: [], selfRank: null, status: 'empty' }), { board: 'daily' });
    expect(view.state?.text).toBe("Be the first to finish today's maze.");
    expect(view.boardTabs).not.toBeNull();
  });

  it('server not set up (the SQL is not applied today) shows the designed "not ready" state, with tabs', () => {
    const view = buildLegacyLeaderboardViewModel(
      state({ entries: [], errorMessage: 'The leaderboard is not set up yet.', selfRank: null, status: 'error' }),
      { board: 'daily' }
    );
    expect(view.state?.kind).toBe('not-set-up');
    expect(view.boardTabs?.tabs.find((t) => t.selected)?.id).toBe('daily');
  });

  it('the other boards still paint grouped counts (no Daily formatter leaks)', () => {
    const view = buildLegacyLeaderboardViewModel(state({ entries: [{ isRequestingUser: false, playerLevel: '12480', rank: '1', username: 'a' }] }), { board: 'coins' });
    expect(view.rows[0]!.levelText).toBe('12,480');
  });
});
