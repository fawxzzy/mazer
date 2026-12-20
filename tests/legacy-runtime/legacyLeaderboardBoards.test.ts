import { describe, expect, test } from 'vitest';
import {
  BOARDS_LAB_STORAGE_KEY,
  LEGACY_LEADERBOARD_BOARDS,
  LEGACY_LEADERBOARD_FIRST_BOARD,
  buildLegacyLeaderboardBoardTabs,
  parseLegacyLeaderboardBoardAnswer,
  readBoardsLabStored,
  reValueLegacyLeaderboardFixture,
  resolveBoardsLabState,
  resolveBoardsLabStateFromWindow,
  resolveLegacyLeaderboardBoard,
  type BoardsLabStorage
} from '../../src/legacy-runtime/legacyLeaderboardBoards';

const memory = (initial: Record<string, string> = {}): BoardsLabStorage & { values: Map<string, string> } => {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, value); },
    values
  };
};

describe('boards lab switch (default OFF)', () => {
  test('nothing asks for it: off, and nothing is written', () => {
    const storage = memory();
    expect(resolveBoardsLabState({ search: '', storage })).toEqual({ enabled: false });
    expect(resolveBoardsLabState()).toEqual({ enabled: false });
    expect(storage.values.size).toBe(0);
    expect(resolveBoardsLabStateFromWindow().enabled).toBe(false);
  });

  test('?lab=boards turns it on and remembers only the switch; ?lab=off clears it', () => {
    const storage = memory();
    expect(resolveBoardsLabState({ search: '?lab=boards', storage }).enabled).toBe(true);
    expect([...storage.values.keys()]).toEqual([BOARDS_LAB_STORAGE_KEY]);
    expect(BOARDS_LAB_STORAGE_KEY).toBe('mazer.lab.boards.v1');
    expect(readBoardsLabStored(storage)).toBe(true);
    expect(resolveBoardsLabState({ search: '', storage }).enabled).toBe(true);
    expect(resolveBoardsLabState({ search: '?lab=off', storage }).enabled).toBe(false);
    expect(storage.values.size).toBe(0);
  });

  test('other labs ride along as repeated lab params; another lab alone does not turn it on', () => {
    expect(resolveBoardsLabState({ search: '?lab=streak&lab=boards', storage: memory() }).enabled).toBe(true);
    expect(resolveBoardsLabState({ search: '?lab=streak', storage: memory() }).enabled).toBe(false);
    expect(resolveBoardsLabState({ search: new URLSearchParams('lab=boards'), storage: null }).enabled).toBe(true);
  });

  test('a throwing storage never breaks the load', () => {
    const broken: BoardsLabStorage = {
      getItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); }
    };
    expect(resolveBoardsLabState({ search: '?lab=boards', storage: broken }).enabled).toBe(true);
    expect(resolveBoardsLabState({ search: '', storage: broken }).enabled).toBe(false);
  });
});

describe('boards', () => {
  test('Level | Streak | Coins | Daily, the sheet opens on Level, wording as picked', () => {
    expect(LEGACY_LEADERBOARD_BOARDS.map((b) => b.label)).toEqual(['Level', 'Streak', 'Coins', 'Daily']);
    expect(LEGACY_LEADERBOARD_FIRST_BOARD).toBe('level');
    expect(LEGACY_LEADERBOARD_BOARDS[0]!.id).toBe(LEGACY_LEADERBOARD_FIRST_BOARD);
    expect(LEGACY_LEADERBOARD_BOARDS.map((b) => b.caption)).toEqual([
      'Highest level reached', 'Longest play streak (days)', 'Coins collected, all time', "Today's fastest times"
    ]);
    expect(LEGACY_LEADERBOARD_BOARDS.map((b) => b.column)).toEqual(['LEVEL', 'DAYS', 'COINS', 'TIME']);
    expect(LEGACY_LEADERBOARD_BOARDS.map((b) => b.rpc)).toEqual([null, 'mazer_leaderboard_streak_v1', 'mazer_leaderboard_coins_v1', 'mazer_daily_leaderboard_v1']);
  });

  test('spoken units', () => {
    const [level, streak, coins, daily] = LEGACY_LEADERBOARD_BOARDS;
    expect(level!.speak('12')).toBe('level 12');
    expect(streak!.speak('1')).toBe('1 day');
    expect(streak!.speak('7')).toBe('7 days');
    expect(coins!.speak('1,204')).toBe('1,204 coins');
    expect(daily!.speak('0:21.437')).toBe('finished in 0:21.437');
  });

  test('an unknown board id falls back to the first board', () => {
    expect(resolveLegacyLeaderboardBoard('nope').id).toBe('level');
    expect(resolveLegacyLeaderboardBoard(undefined).id).toBe('level');
    expect(resolveLegacyLeaderboardBoard('coins').id).toBe('coins');
  });

  test('tab model: exactly one selected, spoken as selected', () => {
    const model = buildLegacyLeaderboardBoardTabs('streak');
    expect(model.selectedId).toBe('streak');
    expect(model.tabs.filter((t) => t.selected).map((t) => t.id)).toEqual(['streak']);
    expect(model.tabs.map((t) => t.accessibilityLabel)).toEqual(['Level board', 'Streak board, selected', 'Coins board', 'Daily board']);
    expect(buildLegacyLeaderboardBoardTabs(null).selectedId).toBe('level');
    expect(buildLegacyLeaderboardBoardTabs('daily').selectedId).toBe('daily');
  });
});

describe('board answer parsing', () => {
  test('rows and self map into the live entry shape', () => {
    const answer = parseLegacyLeaderboardBoardAnswer({
      rows: [
        { isRequestingUser: false, rank: 1, username: 'alpha', value: 310 },
        { isRequestingUser: true, rank: 2, username: 'me', value: '42' }
      ],
      self: { hasUsername: true, rank: 2, value: 42 }
    });
    expect(answer.entries).toEqual([
      { isRequestingUser: false, playerLevel: '310', rank: '1', username: 'alpha' },
      { isRequestingUser: true, playerLevel: '42', rank: '2', username: 'me' }
    ]);
    expect(answer.selfRank).toEqual({ hasUsername: true, playerLevel: '42', rank: '2' });
  });

  test('self not listed (rank null: hidden, unnamed or zero) is null, so the sheet shows the dash row', () => {
    expect(parseLegacyLeaderboardBoardAnswer({ rows: [], self: { hasUsername: true, rank: null, value: 0 } }).selfRank).toBeNull();
    expect(parseLegacyLeaderboardBoardAnswer({ rows: [], self: { hasUsername: false, rank: null, value: 5 } }).selfRank).toBeNull();
    expect(parseLegacyLeaderboardBoardAnswer({ rows: [], self: null }).selfRank).toBeNull();
  });

  test('malformed answers are an empty board; malformed rows are dropped', () => {
    for (const bad of [null, undefined, 7, 'x', [], { rows: 'x' }]) {
      expect(parseLegacyLeaderboardBoardAnswer(bad)).toEqual({ entries: [], selfRank: null });
    }
    const answer = parseLegacyLeaderboardBoardAnswer({
      rows: [null, { rank: 0, username: 'z', value: 3 }, { rank: 1, username: 7, value: 3 }, { rank: 1, username: 'ok', value: 0 }, { rank: 2, username: 'ok', value: 3 }]
    });
    expect(answer.entries.map((e) => e.username + e.rank)).toEqual(['ok2']);
  });

  test('fixture re-valuing keeps the board order strictly falling and leaves Level alone', () => {
    const level = {
      entries: [1, 2, 3].map((n) => ({ isRequestingUser: n === 2, playerLevel: String(400 - n), rank: String(n), username: `p${n}` })),
      selfRank: { hasUsername: true, playerLevel: '398', rank: '2' }
    };
    expect(reValueLegacyLeaderboardFixture('level', level)).toBe(level);
    for (const board of ['streak', 'coins', 'daily'] as const) {
      const out = reValueLegacyLeaderboardFixture(board, level);
      const values = out.entries.map((e) => Number(e.playerLevel));
      // Level, Streak and Coins fall down the board; Daily is a time, so it RISES (the fastest is first).
      expect(values).toEqual([...values].sort((a, b) => (board === 'daily' ? a - b : b - a)));
      expect(new Set(values).size).toBe(values.length);
      expect(out.selfRank?.playerLevel).toBe(out.entries[1]!.playerLevel);
    }
  });
});
