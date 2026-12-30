import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  BOARDS_BUILD_DEFAULT,
  BOARDS_LAB_STORAGE_KEY,
  LEGACY_LEADERBOARD_BOARD_ORDER,
  LEGACY_LEADERBOARD_BOARDS,
  LEGACY_LEADERBOARD_CAPTIONS,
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
import { LEGACY_LEADERBOARD_MODE_CAPTIONS } from '../../src/legacy-runtime/legacyLeaderboardView';

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : /\.(ts|mjs|js)$/.test(name) ? [path] : [];
  });

const memory = (initial: Record<string, string> = {}): BoardsLabStorage & { values: Map<string, string> } => {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, value); },
    values
  };
};

describe('boards switch (build default ON, ?lab=off turns it off)', () => {
  test('nothing asks for it: on by the build default, and nothing is written', () => {
    const storage = memory();
    expect(BOARDS_BUILD_DEFAULT).toBe(true);
    expect(resolveBoardsLabState({ search: '', storage })).toEqual({ enabled: true });
    expect(resolveBoardsLabState()).toEqual({ enabled: true });
    expect(storage.values.size).toBe(0);
    expect(resolveBoardsLabStateFromWindow().enabled).toBe(true);
  });

  test('?lab=boards remembers only the switch; ?lab=off turns it off and clears it', () => {
    const storage = memory();
    expect(resolveBoardsLabState({ search: '?lab=boards', storage }).enabled).toBe(true);
    expect([...storage.values.keys()]).toEqual([BOARDS_LAB_STORAGE_KEY]);
    expect(BOARDS_LAB_STORAGE_KEY).toBe('mazer.lab.boards.v1');
    expect(readBoardsLabStored(storage)).toBe(true);
    expect(resolveBoardsLabState({ search: '', storage }).enabled).toBe(true);
    expect(resolveBoardsLabState({ search: '?lab=off', storage }).enabled).toBe(false);
    expect(storage.values.size).toBe(0);
    expect(resolveBoardsLabState({ search: '?lab=off&lab=boards', storage: memory() }).enabled).toBe(false);
    expect(resolveBoardsLabState({ search: '', storage }).enabled).toBe(true);
  });

  test('other labs ride along as repeated lab params; another lab alone leaves the default', () => {
    expect(resolveBoardsLabState({ search: '?lab=streak&lab=boards', storage: memory() }).enabled).toBe(true);
    expect(resolveBoardsLabState({ search: '?lab=streak', storage: memory() }).enabled).toBe(true);
    expect(resolveBoardsLabState({ search: '?lab=streak&lab=off', storage: memory() }).enabled).toBe(false);
    expect(resolveBoardsLabState({ search: new URLSearchParams('lab=boards'), storage: null }).enabled).toBe(true);
  });

  test('a throwing storage never breaks the load', () => {
    const broken: BoardsLabStorage = {
      getItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); }
    };
    expect(resolveBoardsLabState({ search: '?lab=boards', storage: broken }).enabled).toBe(true);
    expect(resolveBoardsLabState({ search: '', storage: broken }).enabled).toBe(true);
    expect(resolveBoardsLabState({ search: '?lab=off', storage: broken }).enabled).toBe(false);
  });
});

describe('boards', () => {
  test('Zac 2026-12-29: Level | Daily | Coins | Streak, the sheet opens on Level, captions as spelled', () => {
    expect(LEGACY_LEADERBOARD_BOARDS.map((b) => b.label)).toEqual(['Level', 'Daily', 'Coins', 'Streak']);
    expect(LEGACY_LEADERBOARD_FIRST_BOARD).toBe('level');
    expect(LEGACY_LEADERBOARD_BOARDS[0]!.id).toBe(LEGACY_LEADERBOARD_FIRST_BOARD);
    expect(LEGACY_LEADERBOARD_BOARDS.map((b) => b.caption)).toEqual([
      'Highest level rankings', 'Daily level rankings', 'Total coins earned', 'Longest Login Streak'
    ]);
    expect(LEGACY_LEADERBOARD_BOARDS.map((b) => b.column)).toEqual(['LEVEL', 'TIME', 'COINS', 'DAYS']);
    expect(LEGACY_LEADERBOARD_BOARDS.map((b) => b.rpc)).toEqual([null, 'mazer_daily_leaderboard_v1', 'mazer_leaderboard_coins_v1', 'mazer_leaderboard_streak_v1']);
  });

  test('one copy source: order and captions come from LEGACY_LEADERBOARD_BOARD_ORDER / _CAPTIONS, nowhere else', () => {
    expect(LEGACY_LEADERBOARD_BOARDS.map((b) => b.id)).toEqual([...LEGACY_LEADERBOARD_BOARD_ORDER]);
    expect(new Set(LEGACY_LEADERBOARD_BOARD_ORDER).size).toBe(LEGACY_LEADERBOARD_BOARD_ORDER.length);
    for (const board of LEGACY_LEADERBOARD_BOARDS) expect(board.caption, board.id).toBe(LEGACY_LEADERBOARD_CAPTIONS[board.id]);
    // The Endless mode header and the Level board say the same words.
    expect(LEGACY_LEADERBOARD_MODE_CAPTIONS.endless).toBe(LEGACY_LEADERBOARD_CAPTIONS.level);
    // No source file spells a retired caption (legacyGameModes' scoreMeaning "Highest level reached on the generated
    // ladder." is a longer, never-rendered sentence, so the pattern needs the closing quote).
    const retired = [/'Highest level reached'/, /Best login streak/, /Best daily maze streak/, /Coins earned, all time/, /Today's fastest times|Today\\'s fastest times/];
    const offenders: string[] = [];
    for (const file of sourceFiles(join(process.cwd(), 'src'))) {
      const text = readFileSync(file, 'utf8');
      for (const pattern of retired) if (pattern.test(text)) offenders.push(`${file}: ${pattern}`);
    }
    expect(offenders).toEqual([]);
  });

  test('spoken units', () => {
    const [level, daily, coins, streak] = LEGACY_LEADERBOARD_BOARDS;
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
    expect(model.tabs.map((t) => t.accessibilityLabel)).toEqual(['Level board', 'Daily board', 'Coins board', 'Streak board, selected']);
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
      if (board === 'daily') {
        // Daily is a time, so it RISES (the fastest is first); positions 2 and 3 tie (same time, same rank: 1, 2, 2).
        expect(values).toEqual([...values].sort((a, b) => a - b));
        expect(out.entries.map((e) => e.rank)).toEqual(['1', '2', '2']);
        expect(values[1]).toBe(values[2]);
        expect(values[0]).toBeLessThan(values[1]!);
      } else {
        expect(values).toEqual([...values].sort((a, b) => b - a));
        // positions 2 and 3 tie: same value, same (first) rank, like the server's rank()
        expect(out.entries.map((e) => e.rank)).toEqual(['1', '2', '2']);
        expect(values[1]).toBe(values[2]);
        expect(values[0]).toBeGreaterThan(values[1]!);
      }
      expect(out.selfRank?.playerLevel).toBe(out.entries[1]!.playerLevel);
    }
  });
});
