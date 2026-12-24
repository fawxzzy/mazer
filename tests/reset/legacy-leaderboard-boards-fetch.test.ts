import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  LEGACY_RUNTIME_DIAGNOSTICS_AUTH_FIXTURE_USER_ID,
  getLegacyAuthClient
} from '../../src/legacy-runtime/legacyAuth';
import { fetchLegacyLeaderboardBoard } from '../../src/legacy-runtime/legacyLeaderboard';

vi.mock('../../src/legacy-runtime/legacyAuth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/legacy-runtime/legacyAuth')>();
  return { ...actual, getLegacyAuthClient: vi.fn(async () => null) };
});

beforeEach(() => {
  vi.mocked(getLegacyAuthClient).mockReset();
});

const clientWith = (answer: { data: unknown; error: { message: string } | null }) => {
  const rpc = vi.fn(async () => answer);
  vi.mocked(getLegacyAuthClient).mockResolvedValueOnce({ rpc } as never);
  return rpc;
};

describe('fetchLegacyLeaderboardBoard (boards, live behind the probe)', () => {
  test('calls the board function with the bounded limit and parses rows + self', async () => {
    const rpc = clientWith({
      data: { rows: [{ isRequestingUser: true, rank: 1, username: 'me', value: 9 }], self: { hasUsername: true, rank: 1, value: 9 } },
      error: null
    });
    await expect(fetchLegacyLeaderboardBoard('coins')).resolves.toEqual({
      entries: [{ isRequestingUser: true, playerLevel: '9', rank: '1', username: 'me' }],
      error: null,
      selfRank: { hasUsername: true, playerLevel: '9', rank: '1' }
    });
    expect(rpc).toHaveBeenCalledWith('mazer_leaderboard_coins_v1', { p_limit: 50 });
  });

  test('the streak board reads the streak function', async () => {
    const rpc = clientWith({ data: { rows: [], self: null }, error: null });
    await expect(fetchLegacyLeaderboardBoard('streak')).resolves.toEqual({ entries: [], error: null, selfRank: null });
    expect(rpc).toHaveBeenCalledWith('mazer_leaderboard_streak_v1', { p_limit: 50 });
  });

  test('function not applied yet: the friendly "not set up yet" copy, never the raw message', async () => {
    clientWith({ data: null, error: { message: 'Could not find the function mazer.mazer_leaderboard_coins_v1 (PGRST202)' } });
    const result = await fetchLegacyLeaderboardBoard('coins');
    expect(result.error).toBe('The leaderboard is not set up yet.');
    expect(result.entries).toEqual([]);
  });

  test('offline and no client', async () => {
    clientWith({ data: null, error: { message: 'TypeError: Failed to fetch' } });
    expect((await fetchLegacyLeaderboardBoard('streak')).error).toBe('Could not reach the leaderboard. Check your connection and try again.');
    vi.mocked(getLegacyAuthClient).mockResolvedValueOnce(null);
    expect((await fetchLegacyLeaderboardBoard('streak')).error).toBe('The leaderboard is not available right now.');
  });

  test('the diagnostics fixture stays provider-inert', async () => {
    const fixture = { status: 'authenticated' as const, userId: LEGACY_RUNTIME_DIAGNOSTICS_AUTH_FIXTURE_USER_ID };
    await expect(fetchLegacyLeaderboardBoard('coins', fixture)).resolves.toEqual({ entries: [], error: null, selfRank: null });
    expect(getLegacyAuthClient).not.toHaveBeenCalled();
  });
});
