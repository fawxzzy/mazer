/**
 * Boards live (2026-12-20): the Streak and Coins tabs exist only when their server function answered the capability
 * probe. Covers the probe (present / absent / unknown / fixture), the cache rules, the active-board resolver, and a
 * stubbed RPC end to end through the parser and the view model (ties, the pinned You row, isOwn).
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  LEGACY_RUNTIME_DIAGNOSTICS_AUTH_FIXTURE_USER_ID,
  getLegacyAuthClient
} from '../../src/legacy-runtime/legacyAuth';
import { fetchLegacyLeaderboardBoard } from '../../src/legacy-runtime/legacyLeaderboard';
import {
  LEGACY_LEADERBOARD_PROBE_LIMIT,
  getLegacyLeaderboardAvailableBoards,
  getLegacyLeaderboardBoardCapability,
  isLegacyLeaderboardFunctionAbsent,
  markLegacyLeaderboardBoardAbsent,
  probeLegacyLeaderboardBoards,
  readLegacyLeaderboardBoardsFixtureOff,
  resetLegacyLeaderboardBoardCapabilities,
  resolveLegacyLeaderboardActiveBoard
} from '../../src/legacy-runtime/legacyLeaderboardBoardsLive';
import { buildLegacyLeaderboardViewModel } from '../../src/legacy-runtime/legacyLeaderboardView';

vi.mock('../../src/legacy-runtime/legacyAuth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/legacy-runtime/legacyAuth')>();
  return { ...actual, getLegacyAuthClient: vi.fn(async () => null) };
});

type RpcAnswer = { data: unknown; error: { code?: string; message: string } | null };
const OK: RpcAnswer = { data: { rows: [], self: null }, error: null };
const ABSENT: RpcAnswer = { data: null, error: { code: 'PGRST202', message: 'Could not find the function mazer.x in the schema cache (PGRST202)' } };

/** A client whose rpc answers per function name. */
const clientAnswering = (answers: Record<string, RpcAnswer | (() => RpcAnswer)>) => {
  const rpc = vi.fn(async (name: string) => {
    const answer = answers[name];
    if (answer === undefined) throw new Error(`unexpected rpc ${name}`);
    return typeof answer === 'function' ? answer() : answer;
  });
  vi.mocked(getLegacyAuthClient).mockResolvedValue({ rpc } as never);
  return rpc;
};

const signedIn = { status: 'authenticated' as const, userId: 'user-1' };

beforeEach(() => {
  vi.mocked(getLegacyAuthClient).mockReset();
  vi.mocked(getLegacyAuthClient).mockResolvedValue(null);
  resetLegacyLeaderboardBoardCapabilities();
  vi.unstubAllGlobals();
});

describe('isLegacyLeaderboardFunctionAbsent', () => {
  test('missing function = PGRST202, 42883 or the plain-words message; anything else is not absence', () => {
    expect(isLegacyLeaderboardFunctionAbsent({ code: 'PGRST202', message: 'x' })).toBe(true);
    expect(isLegacyLeaderboardFunctionAbsent({ code: '42883', message: 'x' })).toBe(true);
    expect(isLegacyLeaderboardFunctionAbsent({ message: 'Could not find the function mazer.mazer_leaderboard_coins_v1' })).toBe(true);
    expect(isLegacyLeaderboardFunctionAbsent({ message: 'function mazer.foo(integer) does not exist' })).toBe(true);
    expect(isLegacyLeaderboardFunctionAbsent({ message: 'TypeError: Failed to fetch' })).toBe(false);
    expect(isLegacyLeaderboardFunctionAbsent({ code: '42501', message: 'permission denied for function' })).toBe(false);
    expect(isLegacyLeaderboardFunctionAbsent({ code: '500', message: 'relation does not exist' })).toBe(false);
    expect(isLegacyLeaderboardFunctionAbsent(null)).toBe(false);
    expect(isLegacyLeaderboardFunctionAbsent(undefined)).toBe(false);
  });
});

describe('capability probe', () => {
  test('before any answer only Level is available and the sheet is the old one (active board null)', () => {
    expect(getLegacyLeaderboardAvailableBoards()).toEqual(['level']);
    expect(getLegacyLeaderboardBoardCapability('streak')).toBe('unknown');
    expect(getLegacyLeaderboardBoardCapability('level')).toBe('present');
    expect(resolveLegacyLeaderboardActiveBoard(true, 'level')).toBeNull();
    expect(resolveLegacyLeaderboardActiveBoard(true, 'streak')).toBeNull();
  });

  test('all three functions answer: all tabs, one one-row call each (Daily asks for today), and a second probe asks nothing', async () => {
    const rpc = clientAnswering({ mazer_daily_leaderboard_v1: OK, mazer_leaderboard_coins_v1: OK, mazer_leaderboard_streak_v1: OK });
    await expect(probeLegacyLeaderboardBoards(signedIn)).resolves.toBe(true);
    expect(rpc).toHaveBeenCalledTimes(3);
    expect(rpc).toHaveBeenCalledWith('mazer_leaderboard_streak_v1', { p_limit: LEGACY_LEADERBOARD_PROBE_LIMIT });
    expect(rpc).toHaveBeenCalledWith('mazer_leaderboard_coins_v1', { p_limit: 1 });
    expect(rpc).toHaveBeenCalledWith('mazer_daily_leaderboard_v1', { p_day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(getLegacyLeaderboardAvailableBoards()).toEqual(['level', 'streak', 'coins', 'daily']);
    await expect(probeLegacyLeaderboardBoards(signedIn)).resolves.toBe(false);
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  test('SQL not applied (PGRST202, 42883, message): no tabs, no error, cached as absent', async () => {
    const answers = [
      ABSENT,
      { data: null, error: { code: '42883', message: 'function does not exist' } },
      { data: null, error: { message: 'Could not find the function mazer.mazer_leaderboard_streak_v1(p_limit)' } }
    ];
    for (const answer of answers) {
      resetLegacyLeaderboardBoardCapabilities();
      const rpc = clientAnswering({ mazer_daily_leaderboard_v1: answer, mazer_leaderboard_coins_v1: answer, mazer_leaderboard_streak_v1: answer });
      await expect(probeLegacyLeaderboardBoards(signedIn)).resolves.toBe(false);
      expect(getLegacyLeaderboardAvailableBoards()).toEqual(['level']);
      expect(getLegacyLeaderboardBoardCapability('coins')).toBe('absent');
      expect(resolveLegacyLeaderboardActiveBoard(true, 'coins')).toBeNull();
      await probeLegacyLeaderboardBoards(signedIn);
      expect(rpc).toHaveBeenCalledTimes(3);
    }
  });

  test('a mixed server: only the board that exists gets a tab', async () => {
    clientAnswering({ mazer_daily_leaderboard_v1: ABSENT, mazer_leaderboard_coins_v1: ABSENT, mazer_leaderboard_streak_v1: OK });
    await expect(probeLegacyLeaderboardBoards(signedIn)).resolves.toBe(true);
    expect(getLegacyLeaderboardAvailableBoards()).toEqual(['level', 'streak']);
    expect(resolveLegacyLeaderboardActiveBoard(true, 'streak')).toBe('streak');
    expect(resolveLegacyLeaderboardActiveBoard(true, 'coins')).toBe('level');
    expect(resolveLegacyLeaderboardActiveBoard(false, 'streak')).toBeNull();
  });

  test('unknown (offline, auth, 500, throw, no client) is never cached: the next open asks again', async () => {
    const offline: RpcAnswer = { data: null, error: { message: 'TypeError: Failed to fetch' } };
    const rpc = clientAnswering({ mazer_daily_leaderboard_v1: offline, mazer_leaderboard_coins_v1: offline, mazer_leaderboard_streak_v1: offline });
    await expect(probeLegacyLeaderboardBoards(signedIn)).resolves.toBe(false);
    expect(getLegacyLeaderboardBoardCapability('streak')).toBe('unknown');
    expect(getLegacyLeaderboardAvailableBoards()).toEqual(['level']);
    await probeLegacyLeaderboardBoards(signedIn);
    expect(rpc).toHaveBeenCalledTimes(6);
    rpc.mockImplementation(async () => { throw new Error('boom'); });
    await expect(probeLegacyLeaderboardBoards(signedIn)).resolves.toBe(false);
    vi.mocked(getLegacyAuthClient).mockResolvedValue(null);
    await expect(probeLegacyLeaderboardBoards(signedIn)).resolves.toBe(false);
    expect(getLegacyLeaderboardBoardCapability('coins')).toBe('unknown');
    clientAnswering({ mazer_daily_leaderboard_v1: OK, mazer_leaderboard_coins_v1: OK, mazer_leaderboard_streak_v1: OK });
    await expect(probeLegacyLeaderboardBoards(signedIn)).resolves.toBe(true);
    expect(getLegacyLeaderboardAvailableBoards()).toEqual(['level', 'streak', 'coins', 'daily']);
  });

  test('signed-out players are not probed', async () => {
    const rpc = clientAnswering({});
    await expect(probeLegacyLeaderboardBoards({ status: 'signed_out', userId: null } as never)).resolves.toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    expect(getLegacyAuthClient).not.toHaveBeenCalled();
  });

  test('concurrent probes share one run', async () => {
    const rpc = clientAnswering({ mazer_daily_leaderboard_v1: OK, mazer_leaderboard_coins_v1: OK, mazer_leaderboard_streak_v1: OK });
    const [a, b] = await Promise.all([probeLegacyLeaderboardBoards(signedIn), probeLegacyLeaderboardBoards(signedIn)]);
    expect([a, b]).toEqual([true, true]);
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  test('a board that vanishes mid-session loses its tab', async () => {
    clientAnswering({ mazer_daily_leaderboard_v1: OK, mazer_leaderboard_coins_v1: OK, mazer_leaderboard_streak_v1: OK });
    await probeLegacyLeaderboardBoards(signedIn);
    markLegacyLeaderboardBoardAbsent('coins');
    markLegacyLeaderboardBoardAbsent('level');
    expect(getLegacyLeaderboardAvailableBoards()).toEqual(['level', 'streak', 'daily']);
  });

  test('the diagnostics fixture is provider-inert: tabs by default, none with boardsFixture=off', async () => {
    const fixture = { status: 'authenticated' as const, userId: LEGACY_RUNTIME_DIAGNOSTICS_AUTH_FIXTURE_USER_ID };
    await expect(probeLegacyLeaderboardBoards(fixture)).resolves.toBe(true);
    expect(getLegacyLeaderboardAvailableBoards()).toEqual(['level', 'streak', 'coins', 'daily']);
    expect(getLegacyAuthClient).not.toHaveBeenCalled();
    resetLegacyLeaderboardBoardCapabilities();
    vi.stubGlobal('window', { location: { search: '?runtimeDiagnostics=1&boardsFixture=off' } });
    await expect(probeLegacyLeaderboardBoards(fixture)).resolves.toBe(false);
    expect(getLegacyLeaderboardAvailableBoards()).toEqual(['level']);
    expect(getLegacyAuthClient).not.toHaveBeenCalled();
  });

  test('boardsFixture=off reader', () => {
    expect(readLegacyLeaderboardBoardsFixtureOff('?boardsFixture=off')).toBe(true);
    expect(readLegacyLeaderboardBoardsFixtureOff('?boardsFixture=OFF&x=1')).toBe(true);
    expect(readLegacyLeaderboardBoardsFixtureOff('?boardsFixture=on')).toBe(false);
    expect(readLegacyLeaderboardBoardsFixtureOff('')).toBe(false);
    expect(readLegacyLeaderboardBoardsFixtureOff(null)).toBe(false);
  });
});

describe('stubbed server end to end (ties, the pinned You row, isOwn)', () => {
  const answer = {
    rows: [
      { isRequestingUser: false, rank: 1, username: 'alpha', value: 40 },
      { isRequestingUser: false, rank: 2, username: 'bravo', value: 30 },
      { isRequestingUser: false, rank: 2, username: 'charlie', value: 30 },
      { isRequestingUser: false, rank: 4, username: 'delta', value: 20 }
    ],
    self: { hasUsername: true, rank: 57, value: 3 }
  };
  const viewState = (result: Awaited<ReturnType<typeof fetchLegacyLeaderboardBoard>>) => ({
    entries: result.entries,
    errorMessage: result.error,
    online: true,
    selfRank: result.selfRank,
    selfUsername: 'me',
    signedIn: true,
    status: 'ready' as const,
    usernameGate: 'ok' as const
  });

  test('tied rows share a rank and render with unique keys; the You row is pinned outside the list', async () => {
    const rpc = clientAnswering({ mazer_leaderboard_streak_v1: { data: answer, error: null } });
    const result = await fetchLegacyLeaderboardBoard('streak', signedIn);
    expect(rpc).toHaveBeenCalledWith('mazer_leaderboard_streak_v1', { p_limit: 50 });
    const view = buildLegacyLeaderboardViewModel(viewState(result), { availableBoards: ['level', 'streak', 'coins'], board: 'streak' });
    expect(view.rows.map((row) => row.rankText)).toEqual(['1', '2', '2', '4']);
    expect(new Set(view.rows.map((row) => row.key)).size).toBe(view.rows.length);
    expect(view.selfRow?.inList).toBe(false);
    expect(view.selfRow?.rankText).toBe('57');
    expect(view.rows.some((row) => row.isOwn)).toBe(false);
  });

  test('a tie that includes the player: the own row is the one marked, and the You row is not pinned again', async () => {
    const own = {
      rows: answer.rows.map((row) => (row.username === 'charlie' ? { ...row, isRequestingUser: true } : row)),
      self: { hasUsername: true, rank: 2, value: 30 }
    };
    clientAnswering({ mazer_leaderboard_coins_v1: { data: own, error: null } });
    const result = await fetchLegacyLeaderboardBoard('coins', signedIn);
    const view = buildLegacyLeaderboardViewModel(viewState(result), { availableBoards: ['level', 'streak', 'coins'], board: 'coins' });
    expect(view.rows.filter((row) => row.isOwn).map((row) => row.usernameText)).toEqual(['charlie']);
    expect(view.selfRow?.inList).toBe(true);
  });

  test('a tie that does NOT include the player never counts the other tied row as theirs (same rank, not their row)', async () => {
    const other = { rows: answer.rows, self: { hasUsername: true, rank: 2, value: 30 } };
    clientAnswering({ mazer_leaderboard_coins_v1: { data: other, error: null } });
    const result = await fetchLegacyLeaderboardBoard('coins', signedIn);
    const view = buildLegacyLeaderboardViewModel(viewState(result), { availableBoards: ['level', 'streak', 'coins'], board: 'coins' });
    expect(view.selfRow?.inList).toBe(false);
  });

  test('a function that vanished after the probe comes back flagged functionAbsent, with the friendly copy', async () => {
    clientAnswering({ mazer_leaderboard_coins_v1: ABSENT });
    const result = await fetchLegacyLeaderboardBoard('coins', signedIn);
    expect(result.functionAbsent).toBe(true);
    expect(result.error).toBe('The leaderboard is not set up yet.');
    clientAnswering({ mazer_leaderboard_coins_v1: { data: null, error: { message: 'TypeError: Failed to fetch' } } });
    const offline = await fetchLegacyLeaderboardBoard('coins', signedIn);
    expect(offline.functionAbsent).toBe(false);
  });
});

describe('only the answered boards get a tab', () => {
  const base = {
    entries: [], errorMessage: null, online: true, selfRank: null, selfUsername: 'me', signedIn: true, status: 'empty' as const, usernameGate: 'ok' as const
  };

  test('availableBoards filters the tab strip; Level only means no strip (board null)', () => {
    const two = buildLegacyLeaderboardViewModel(base, { availableBoards: ['level', 'coins'], board: 'coins' });
    expect(two.boardTabs?.tabs.map((tab) => tab.id)).toEqual(['level', 'coins']);
    const none = buildLegacyLeaderboardViewModel(base, { availableBoards: ['level'], board: null });
    expect(none.boardTabs).toBeNull();
    expect(none.boardNote).toBeNull();
  });
});
