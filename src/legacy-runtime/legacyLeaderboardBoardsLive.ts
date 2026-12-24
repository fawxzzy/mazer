// Leaderboard boards, live: the capability probe that decides whether the Streak, Coins and Daily tabs exist at all.
//
// The boards read server functions that are a SQL PROPOSAL until the owner applies them
// (docs/ops/sql-proposals/mazer-boards-20261219). The build default is ON (legacyLeaderboardBoards.ts), so this module
// is what keeps that safe: a board gets its tab ONLY when its function answered a one-row probe. An absent function
// (PostgREST PGRST202 / Postgres 42883 / "could not find the function" / "does not exist") means NO tab, the sheet is the
// old Level-only sheet, and nothing is ever shown as an error. Any other failure (offline, auth, a 500) is "unknown":
// no tab this time and the next open probes again, so a flaky network never hides the tabs for the whole session.
//
// Cache: per page load, per board. `present` and `absent` are definitive (the owner applying the SQL shows up on the
// next load; there is no mid-session churn). `unknown` is never cached. Nothing is stored on disk.
//
// The Level tab is always there and keeps its own two live calls (mazer_leaderboard_page / _self_rank); the proposal's
// mazer_leaderboard_level_v1 is not read by the client (a follow-up now that the SQL is applied).
import { getLegacyAuthClient, isLegacyRuntimeDiagnosticsAuthFixtureSnapshot, type LegacyAuthSessionSnapshot } from './legacyAuth';
import {
  LEGACY_LEADERBOARD_BOARDS,
  LEGACY_LEADERBOARD_FIRST_BOARD,
  type LegacyLeaderboardBoardId
} from './legacyLeaderboardBoards';
import { buildDailyBoardRpcArgs } from './legacyLeaderboardDaily';

export type LegacyLeaderboardBoardCapability = 'present' | 'absent' | 'unknown';

/** The boards that need a server function (everything but Level). */
export type LegacyLeaderboardProbedBoardId = Exclude<LegacyLeaderboardBoardId, 'level'>;

export const LEGACY_LEADERBOARD_PROBED_BOARDS: readonly LegacyLeaderboardProbedBoardId[] = Object.freeze(['streak', 'coins', 'daily']);

/** The probe asks for ONE row; the real calls ask for LEGACY_LEADERBOARD_BOARD_LIMIT. */
export const LEGACY_LEADERBOARD_PROBE_LIMIT = 1;

const capabilities = new Map<LegacyLeaderboardProbedBoardId, LegacyLeaderboardBoardCapability>();
let inFlight: Promise<boolean> | null = null;

/** True when the error says the function itself is missing (the SQL is not applied), not that a call failed. */
export const isLegacyLeaderboardFunctionAbsent = (
  error: { readonly code?: string | null; readonly message?: string | null } | null | undefined
): boolean => {
  if (error === null || error === undefined) return false;
  const code = (error.code ?? '').trim().toUpperCase();
  if (code === 'PGRST202' || code === '42883') return true;
  const message = (error.message ?? '').toLowerCase();
  return message.includes('could not find the function') || (message.includes('function') && message.includes('does not exist'));
};

export const getLegacyLeaderboardBoardCapability = (board: LegacyLeaderboardBoardId): LegacyLeaderboardBoardCapability => (
  board === LEGACY_LEADERBOARD_FIRST_BOARD ? 'present' : (capabilities.get(board as LegacyLeaderboardProbedBoardId) ?? 'unknown')
);

/** The boards whose tab may show right now: Level plus every board whose function answered. Level only while unknown. */
export const getLegacyLeaderboardAvailableBoards = (): readonly LegacyLeaderboardBoardId[] => (
  LEGACY_LEADERBOARD_BOARDS.map((board) => board.id).filter((id) => getLegacyLeaderboardBoardCapability(id) === 'present')
);

/**
 * The board the sheet is on. Null = the old Level-only sheet (flag off, or no other board has answered): no tabs, the
 * ENDLESS eyebrow, exactly as before. A selected board that is not available falls back to Level.
 */
export const resolveLegacyLeaderboardActiveBoard = (
  labEnabled: boolean,
  selected: LegacyLeaderboardBoardId
): LegacyLeaderboardBoardId | null => {
  if (!labEnabled) return null;
  const available = getLegacyLeaderboardAvailableBoards();
  if (available.length < 2) return null;
  return available.includes(selected) ? selected : LEGACY_LEADERBOARD_FIRST_BOARD;
};

/** A board whose function vanished mid-session (the SQL was rolled back): its tab goes away. */
export const markLegacyLeaderboardBoardAbsent = (board: LegacyLeaderboardBoardId): void => {
  if (board !== LEGACY_LEADERBOARD_FIRST_BOARD) capabilities.set(board as LegacyLeaderboardProbedBoardId, 'absent');
};

/** Test seam: forget everything (a fresh page load). */
export const resetLegacyLeaderboardBoardCapabilities = (): void => {
  capabilities.clear();
  inFlight = null;
};

/**
 * Dev/test-only (runtimeDiagnostics auth fixture): `&boardsFixture=off` plays the "SQL not applied yet" server, so the
 * absent path (no tabs, old sheet) can be captured. Anything else (or no param) plays the applied server. Needs the
 * fixture identity, so a real account can never reach it.
 */
export const readLegacyLeaderboardBoardsFixtureOff = (
  search: string | null | undefined = typeof window === 'undefined' ? null : window.location.search
): boolean => {
  if (typeof search !== 'string' || search.length === 0) return false;
  try {
    return new URLSearchParams(search).get('boardsFixture')?.trim().toLowerCase() === 'off';
  } catch {
    return false;
  }
};

const probeOne = async (
  board: LegacyLeaderboardProbedBoardId,
  authSnapshot: Pick<LegacyAuthSessionSnapshot, 'status' | 'userId'>
): Promise<LegacyLeaderboardBoardCapability> => {
  if (isLegacyRuntimeDiagnosticsAuthFixtureSnapshot(authSnapshot)) {
    return readLegacyLeaderboardBoardsFixtureOff() ? 'absent' : 'present';
  }
  const rpc = LEGACY_LEADERBOARD_BOARDS.find((def) => def.id === board)?.rpc ?? null;
  if (rpc === null) return 'absent';
  try {
    const client = await getLegacyAuthClient();
    if (!client) return 'unknown';
    const { error } = await client.rpc(rpc, board === 'daily' ? buildDailyBoardRpcArgs(Date.now()) : { p_limit: LEGACY_LEADERBOARD_PROBE_LIMIT });
    if (error === null || error === undefined) return 'present';
    return isLegacyLeaderboardFunctionAbsent(error) ? 'absent' : 'unknown';
  } catch {
    return 'unknown';
  }
};

/**
 * Probes every board that has no definitive answer yet (signed-in players only: a signed-out player sees the sign-in
 * state and the probe would only fail on auth). Resolves true when the available boards changed, so the caller can
 * rebuild the sheet. Never throws, never rejects; concurrent calls share one run.
 */
export const probeLegacyLeaderboardBoards = (
  authSnapshot: Pick<LegacyAuthSessionSnapshot, 'status' | 'userId'>
): Promise<boolean> => {
  if (authSnapshot.status !== 'authenticated') return Promise.resolve(false);
  const pending = LEGACY_LEADERBOARD_PROBED_BOARDS.filter((board) => {
    const known = capabilities.get(board);
    return known !== 'present' && known !== 'absent';
  });
  if (pending.length === 0) return Promise.resolve(false);
  if (inFlight !== null) return inFlight;
  const run = (async (): Promise<boolean> => {
    const before = getLegacyLeaderboardAvailableBoards().join(',');
    const answers = await Promise.all(pending.map(async (board) => [board, await probeOne(board, authSnapshot)] as const));
    for (const [board, answer] of answers) {
      if (answer === 'unknown') capabilities.delete(board);
      else capabilities.set(board, answer);
    }
    return getLegacyLeaderboardAvailableBoards().join(',') !== before;
  })().finally(() => {
    inFlight = null;
  });
  inFlight = run;
  return run;
};
