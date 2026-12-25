import {
  getLegacyAuthClient,
  isLegacyRuntimeDiagnosticsAuthFixtureSnapshot,
  type LegacyAuthSessionSnapshot
} from './legacyAuth';
import {
  buildLegacyLeaderboardFixtureData,
  readLegacyLeaderboardFixtureShape
} from './legacyLeaderboardFixture';
import {
  fillLegacyLeaderboardDailyFixture,
  parseLegacyLeaderboardBoardAnswer,
  reValueLegacyLeaderboardFixture,
  resolveLegacyLeaderboardBoard,
  type LegacyLeaderboardBoardId
} from './legacyLeaderboardBoards';
import { buildDailyBoardRpcArgs, parseLegacyLeaderboardDailyAnswer } from './legacyLeaderboardDaily';
import { isLegacyLeaderboardFunctionAbsent } from './legacyLeaderboardBoardsLive';
import {
  compareLegacyProgressionOrdinals,
  resolveLegacyProgressionOrdinal,
  type LegacyProgressionOrdinal
} from './legacyProgression';

// Mirrors checkLegacyUsernameAvailable's exact pattern: both RPCs
// (mazer_leaderboard_page, mazer_leaderboard_self_rank -- see
// supabase/migrations/20260822000200_mazer_leaderboard_rpc.sql) are
// SECURITY DEFINER functions that bypass RLS internally but only ever
// return rank/username/level, never anything private. This module is safe
// to call as soon as those migrations are actually applied to the live
// database -- until then every call below resolves to the 'unavailable'
// error shape, the same graceful fallback every other remote call in this
// codebase already uses when the client or a table/function isn't reachable.

export const LEGACY_LEADERBOARD_PAGE_SIZE = 25;
export const LEGACY_LEADERBOARD_MAX_PAGE_SIZE = 100;
/** Top N for the Streak and Coins boards (the server bounds it to 1..100 itself). */
export const LEGACY_LEADERBOARD_BOARD_LIMIT = 50;

export interface LegacyLeaderboardEntry {
  readonly isRequestingUser: boolean;
  readonly playerLevel: LegacyProgressionOrdinal;
  readonly rank: LegacyProgressionOrdinal;
  readonly username: string;
}

export interface LegacyLeaderboardPageResult {
  readonly entries: readonly LegacyLeaderboardEntry[];
  readonly error: string | null;
}

export interface LegacyLeaderboardSelfRank {
  readonly hasUsername: boolean;
  readonly playerLevel: LegacyProgressionOrdinal;
  readonly rank: LegacyProgressionOrdinal | null;
}

export interface LegacyLeaderboardSelfRankResult {
  readonly error: string | null;
  readonly selfRank: LegacyLeaderboardSelfRank | null;
}

export const resolveLegacyLeaderboardUnavailableMessage = (): string => (
  'The leaderboard is not available right now.'
);

// Same cross-browser network-failure wording this codebase already had to
// learn the hard way for auth (see resolveLegacyAuthFeedbackMessage) --
// Chrome says "Failed to fetch", Safari says "Load failed", neither is
// something a player should ever see verbatim. "function ... does not
// exist" / PGRST-style codes cover the RPC genuinely not being deployed yet
// (the actual current state until the leaderboard migrations are applied),
// which is a distinct, non-alarming case worth its own copy.
export const resolveLegacyLeaderboardFriendlyError = (rawError: string): string => {
  const normalized = rawError.trim().toLowerCase();
  if (
    normalized.includes('failed to fetch')
    || normalized.includes('load failed')
    || normalized.includes('network')
    || normalized.includes('could not be found')
    || normalized.includes('internet connection')
  ) {
    return 'Could not reach the leaderboard. Check your connection and try again.';
  }
  if (normalized.includes('does not exist') || normalized.includes('pgrst')) {
    return 'The leaderboard is not set up yet.';
  }
  return resolveLegacyLeaderboardUnavailableMessage();
};

const parseLegacyLeaderboardRow = (row: unknown): LegacyLeaderboardEntry | null => {
  if (row === null || typeof row !== 'object') {
    return null;
  }

  const candidate = row as Record<string, unknown>;
  const rank = resolveLegacyProgressionOrdinal(candidate.rank);
  const playerLevel = resolveLegacyProgressionOrdinal(candidate.player_level);
  const username = typeof candidate.username === 'string' ? candidate.username : null;

  if (
    rank === null
    || playerLevel === null
    || compareLegacyProgressionOrdinals(rank, '1') < 0
    || compareLegacyProgressionOrdinals(playerLevel, '1') < 0
    || username === null
  ) {
    return null;
  }

  return {
    isRequestingUser: candidate.is_requesting_user === true,
    playerLevel,
    rank,
    username
  };
};

export const fetchLegacyLeaderboardPage = async (
  offset: number,
  limit: number = LEGACY_LEADERBOARD_PAGE_SIZE,
  authSnapshot?: Pick<LegacyAuthSessionSnapshot, 'status' | 'userId'>
): Promise<LegacyLeaderboardPageResult> => {
  if (authSnapshot && isLegacyRuntimeDiagnosticsAuthFixtureSnapshot(authSnapshot)) {
    // Dev/test-only seed (see legacyLeaderboardFixture.ts): inert unless the URL asks for a shape.
    const shape = readLegacyLeaderboardFixtureShape();
    if (shape === 'loading') {
      return new Promise<LegacyLeaderboardPageResult>(() => undefined);
    }
    if (shape === 'error' || shape === 'offline') {
      return {
        entries: [],
        error: shape === 'offline'
          ? resolveLegacyLeaderboardFriendlyError('Failed to fetch')
          : resolveLegacyLeaderboardUnavailableMessage()
      };
    }
    return { entries: shape === null ? [] : buildLegacyLeaderboardFixtureData(shape).entries, error: null };
  }
  const client = await getLegacyAuthClient();
  if (!client) {
    return { entries: [], error: resolveLegacyLeaderboardUnavailableMessage() };
  }

  const boundedLimit = Math.min(LEGACY_LEADERBOARD_MAX_PAGE_SIZE, Math.max(1, Math.round(limit)));
  const boundedOffset = Math.max(0, Math.round(offset));

  const { data, error } = await client.rpc('mazer_leaderboard_page', {
    p_limit: boundedLimit,
    p_offset: boundedOffset
  });

  if (error) {
    return { entries: [], error: resolveLegacyLeaderboardFriendlyError(error.message) };
  }

  const rows = Array.isArray(data) ? data : [];
  const entries = rows
    .map((row) => parseLegacyLeaderboardRow(row))
    .filter((entry): entry is LegacyLeaderboardEntry => entry !== null);

  return { entries, error: null };
};

export interface LegacyLeaderboardBoardResult {
  readonly entries: readonly LegacyLeaderboardEntry[];
  readonly error: string | null;
  /** True when the failure says the board's server function is missing (the SQL is not applied): the tab goes away. */
  readonly functionAbsent?: boolean;
  readonly selfRank: LegacyLeaderboardSelfRank | null;
}

/**
 * One call for a Streak or Coins board (boards, build default ON, tabs gated by the capability probe): `mazer_leaderboard_<board>_v1(p_limit)` answers the
 * top N and the caller's own row in one jsonb (docs/ops/sql-proposals/mazer-boards-20261219, APPLIED 2026-12-24; on a server without it the
 * probe finds no function, no tab shows and this is never called; a function that vanishes later sets `functionAbsent`). The Level board keeps its own two calls above.
 */
export const fetchLegacyLeaderboardBoard = async (
  board: Exclude<LegacyLeaderboardBoardId, 'level'>,
  authSnapshot?: Pick<LegacyAuthSessionSnapshot, 'status' | 'userId'>
): Promise<LegacyLeaderboardBoardResult> => {
  if (authSnapshot && isLegacyRuntimeDiagnosticsAuthFixtureSnapshot(authSnapshot)) {
    const shape = readLegacyLeaderboardFixtureShape();
    if (shape === 'loading') {
      return new Promise<LegacyLeaderboardBoardResult>(() => undefined);
    }
    if (shape === 'error' || shape === 'offline') {
      return {
        entries: [],
        error: shape === 'offline'
          ? resolveLegacyLeaderboardFriendlyError('Failed to fetch')
          : resolveLegacyLeaderboardUnavailableMessage(),
        selfRank: null
      };
    }
    if (shape === null) return { entries: [], error: null, selfRank: null };
    const revalued = reValueLegacyLeaderboardFixture(board, buildLegacyLeaderboardFixtureData(shape));
    return { error: null, ...(board === 'daily' ? fillLegacyLeaderboardDailyFixture(revalued) : revalued) };
  }
  const client = await getLegacyAuthClient();
  if (!client) {
    return { entries: [], error: resolveLegacyLeaderboardUnavailableMessage(), selfRank: null };
  }
  const rpc = resolveLegacyLeaderboardBoard(board).rpc;
  if (rpc === null) {
    return { entries: [], error: resolveLegacyLeaderboardUnavailableMessage(), selfRank: null };
  }
  // The Daily board is asked for one UTC day (a different function and answer shape, legacyLeaderboardDaily.ts).
  const isDaily = board === 'daily';
  const { data, error } = await client.rpc(
    rpc,
    isDaily ? buildDailyBoardRpcArgs(Date.now()) : { p_limit: LEGACY_LEADERBOARD_BOARD_LIMIT }
  );
  if (error) {
    return {
      entries: [],
      error: resolveLegacyLeaderboardFriendlyError(error.message),
      functionAbsent: isLegacyLeaderboardFunctionAbsent(error),
      selfRank: null
    };
  }
  return { error: null, ...(isDaily ? parseLegacyLeaderboardDailyAnswer(data) : parseLegacyLeaderboardBoardAnswer(data)) };
};

export const fetchLegacyLeaderboardSelfRank = async (
  authSnapshot?: Pick<LegacyAuthSessionSnapshot, 'status' | 'userId'>
): Promise<LegacyLeaderboardSelfRankResult> => {
  if (authSnapshot && isLegacyRuntimeDiagnosticsAuthFixtureSnapshot(authSnapshot)) {
    const shape = readLegacyLeaderboardFixtureShape();
    return { error: null, selfRank: shape === null ? null : buildLegacyLeaderboardFixtureData(shape).selfRank };
  }
  const client = await getLegacyAuthClient();
  if (!client) {
    return { error: resolveLegacyLeaderboardUnavailableMessage(), selfRank: null };
  }

  const { data, error } = await client.rpc('mazer_leaderboard_self_rank');
  if (error) {
    return { error: resolveLegacyLeaderboardFriendlyError(error.message), selfRank: null };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (row === null || typeof row !== 'object') {
    return { error: null, selfRank: null };
  }

  const candidate = row as Record<string, unknown>;
  const hasUsername = candidate.has_username === true;
  // rank is genuinely null (not just absent) for a caller without a
  // username -- mazer_leaderboard_self_rank only ranks over the same
  // named-only population mazer_leaderboard_page shows, so there is no
  // number to report yet. Number(null) is 0, which would otherwise pass
  // Number.isFinite and silently masquerade as a real "#0" rank.
  const rank = candidate.rank === null
    ? null
    : resolveLegacyProgressionOrdinal(candidate.rank);
  const playerLevel = resolveLegacyProgressionOrdinal(candidate.player_level);

  if (
    playerLevel === null
    || compareLegacyProgressionOrdinals(playerLevel, '1') < 0
    || (rank !== null && compareLegacyProgressionOrdinals(rank, '1') < 0)
  ) {
    return { error: null, selfRank: null };
  }
  if (hasUsername && rank === null) {
    // A named caller should always have a real rank -- if the server ever
    // disagrees, treat it as "no usable self-rank" rather than displaying
    // a broken state.
    return { error: null, selfRank: null };
  }

  return {
    error: null,
    selfRank: {
      hasUsername,
      playerLevel,
      rank
    }
  };
};
