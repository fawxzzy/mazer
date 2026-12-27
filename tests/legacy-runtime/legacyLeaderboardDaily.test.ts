import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildDailyBoardRpcArgs,
  DAILY_BOARD_RPC,
  formatDailyBoardTime,
  LEGACY_LEADERBOARD_DAILY_TOP_N,
  parseLegacyLeaderboardDailyAnswer
} from '../../src/legacy-runtime/legacyLeaderboardDaily';
import {
  fillLegacyLeaderboardDailyFixture,
  LEGACY_LEADERBOARD_BOARDS,
  LEGACY_LEADERBOARD_DAILY_FIXTURE_OUTSIDE_RANK,
  reValueLegacyLeaderboardFixture
} from '../../src/legacy-runtime/legacyLeaderboardBoards';
import { buildLegacyLeaderboardFixtureData } from '../../src/legacy-runtime/legacyLeaderboardFixture';
import { buildLegacyLeaderboardViewModel, LEGACY_LEADERBOARD_TOP_N, type LegacyLeaderboardViewState } from '../../src/legacy-runtime/legacyLeaderboardView';

// Picks D2-A (2026-12-20): the Daily tab of the leaderboard sheet. The server function is in the daily maze v3 SQL
// (docs/ops/sql-proposals/mazer-daily-maze-20261220-v3, APPLIED to production 2026-12-24 00:51 ET per its README); these
// tests pin that CONTRACT and the sheet's states, not a live answer.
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

  it('server not set up (function missing, e.g. a rolled-back database) shows the designed "not ready" state, with tabs', () => {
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

// Top 100 + own rank + ties (Zac 2026-12-24). The server answers at most 100 rows and the caller's own row; the sheet lists all
// of them for the Daily tab (the other boards keep their 50) and pins the player's own place below the list.
describe('daily top 100, own rank and ties', () => {
  const sqlTop = Number(/c_top constant integer := (\d+);/.exec(
    readFileSync(resolve(__dirname, '../../docs/ops/sql-proposals/mazer-daily-maze-20261220-v3/apply.sql'), 'utf8')
  )![1]);

  // Competition ranking: the 2nd and 3rd rows tie at 2, the next player is 4th.
  const rankOf = (position: number): number => (position === 3 ? 2 : position);
  const serverTop = (count: number, selfPosition: number | null = null) => Array.from({ length: count }, (_, i) => ({
    isSelf: selfPosition === i + 1,
    moves: 40 + i,
    name: `p${i + 1}`,
    rank: rankOf(i + 1),
    serverMs: 20_000 + rankOf(i + 1) * 100
  }));
  const state = (entries: ReturnType<typeof parseLegacyLeaderboardDailyAnswer>['entries'], selfRank: LegacyLeaderboardViewState['selfRank'], patch: Partial<LegacyLeaderboardViewState> = {}): LegacyLeaderboardViewState => ({
    entries, errorMessage: null, online: true, selfRank, selfUsername: 'me', signedIn: true, status: 'ready', usernameGate: 'ok', ...patch
  });

  it('the Daily tab lists as many rows as the server sends, up to the SQL top; the other boards keep 50', () => {
    expect(LEGACY_LEADERBOARD_DAILY_TOP_N).toBe(sqlTop);
    expect(LEGACY_LEADERBOARD_DAILY_TOP_N).toBe(100);
    const entries = parseLegacyLeaderboardDailyAnswer({ top: serverTop(100) }).entries;
    expect(entries).toHaveLength(100);
    const daily = buildLegacyLeaderboardViewModel(state(entries, null), { board: 'daily' });
    expect(daily.rows).toHaveLength(100);
    expect(daily.rows[99]!.rankText).toBe('100');
    expect(buildLegacyLeaderboardViewModel(state(entries, null), { board: 'coins' }).rows).toHaveLength(LEGACY_LEADERBOARD_TOP_N);
    expect(buildLegacyLeaderboardViewModel(state(entries, null), { board: 'level' }).rows).toHaveLength(LEGACY_LEADERBOARD_TOP_N);
  });

  it('never paints more than 100 even if a server sent more', () => {
    const entries = parseLegacyLeaderboardDailyAnswer({ top: serverTop(130) }).entries;
    expect(buildLegacyLeaderboardViewModel(state(entries, null), { board: 'daily' }).rows).toHaveLength(100);
  });

  it('tied rows share a rank and the next rank skips (1, 2, 2, 4); no row is keyed by rank', () => {
    const entries = parseLegacyLeaderboardDailyAnswer({ top: serverTop(5) }).entries;
    const view = buildLegacyLeaderboardViewModel(state(entries, null), { board: 'daily' });
    expect(view.rows.map((r) => r.rankText)).toEqual(['1', '2', '2', '4', '5']);
    expect(view.rows.map((r) => r.usernameText)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
    expect(view.rows[1]!.levelText).toBe(view.rows[2]!.levelText);
  });

  it('own rank outside the top 100 is pinned below the list with the real rank and time, not in it', () => {
    const entries = parseLegacyLeaderboardDailyAnswer({ top: serverTop(100) }).entries;
    const self = parseLegacyLeaderboardDailyAnswer({
      self: { hasUsername: true, moves: 90, rank: 412, rankEligible: true, serverMs: 83_005, status: 'finished' }, top: serverTop(100)
    }).selfRank;
    expect(self).toEqual({ hasUsername: true, playerLevel: '83005', rank: '412' });
    const view = buildLegacyLeaderboardViewModel(state(entries, self), { board: 'daily' });
    expect(view.rows).toHaveLength(100);
    expect(view.rows.some((r) => r.isOwn)).toBe(false);
    expect(view.selfRow).toMatchObject({ inList: false, levelText: '1:23.005', ranked: true, rankText: '412', usernameText: 'me' });
    expect(view.selfRow?.accessibilityLabel).toBe('You are at position 412, finished in 1:23.005.');
  });

  it('own rank inside the list is highlighted in the list and still pinned (inList)', () => {
    const answer = { self: { hasUsername: true, moves: 41, rank: 2, rankEligible: true, serverMs: 20_200, status: 'finished' }, top: serverTop(100, 2) };
    const parsed = parseLegacyLeaderboardDailyAnswer(answer);
    const view = buildLegacyLeaderboardViewModel(state(parsed.entries, parsed.selfRank), { board: 'daily' });
    expect(view.rows[1]!.isOwn).toBe(true);
    expect(view.rows.filter((r) => r.isOwn)).toHaveLength(1);
    expect(view.selfRow).toMatchObject({ inList: true, rankText: '2' });
  });

  it('a player who is not rank-eligible has no rank from the server: the pinned row is the dash, never a made-up place', () => {
    const parsed = parseLegacyLeaderboardDailyAnswer({
      self: { hasUsername: true, moves: 41, rank: null, rankEligible: false, serverMs: 20_200, status: 'finished' }, top: serverTop(3)
    });
    expect(parsed.selfRank).toBeNull();
    const view = buildLegacyLeaderboardViewModel(state(parsed.entries, parsed.selfRank), { board: 'daily' });
    expect(view.selfRow).toMatchObject({ ranked: false, rankText: '–' });
  });

  it('the fixture fills the board to 100 with tie groups and puts a player the Level fixture left outside past rank 100', () => {
    const level = buildLegacyLeaderboardFixtureData('rank57');
    const out = fillLegacyLeaderboardDailyFixture(reValueLegacyLeaderboardFixture('daily', level));
    expect(out.entries).toHaveLength(100);
    expect(out.entries.slice(0, 4).map((e) => e.rank)).toEqual(['1', '2', '2', '4']);
    expect(out.selfRank?.rank).toBe(String(LEGACY_LEADERBOARD_DAILY_FIXTURE_OUTSIDE_RANK));
    expect(Number(out.selfRank!.rank)).toBeGreaterThan(100);
    const inside = fillLegacyLeaderboardDailyFixture(reValueLegacyLeaderboardFixture('daily', buildLegacyLeaderboardFixtureData('top3')));
    expect(inside.selfRank?.rank).toBe('2');
  });
});
