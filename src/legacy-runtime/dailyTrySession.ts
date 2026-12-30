/**
 * Daily maze try session (MAZER-CHAL-001, lane DAILY-CLIENT 2026-12-20): the one place the daily screen talks to the server.
 * It reads the day (state RPC, the capability probe), starts the free try (start RPC, "Enter"), buys a paid retry (retry
 * RPC, "Try Again -5"), sends a finish (submit Edge Function) and reads the board (leaderboard RPC).
 *
 * Rules (server contract of commit 034140de, re-read at 7d4ccf4b, README "Client contract"):
 *  - The server decides every spend; nothing here predicts one. The balance is the server's `spendable`, never a local
 *    deduction; a retry answer carries the new one, a finish re-reads the state.
 *  - Each Try Again tap gets a fresh request id. The id is kept ONLY when the call got no answer (network), so the next tap
 *    re-sends the same id and the server answers `replayed` instead of charging again.
 *  - The clock is the server's: `startedAt` / `deadline` / `serverNow` of the try. The time left is the deadline minus the
 *    server's now, estimated from the offset between `serverNow` and the local clock when the answer came.
 *  - A missing function (SQL rolled back), no client or a guest fall back to `local` (`localReason` says which); the mount shows
 *    the screen for that reason (sign in, offline, not open yet), sample data only for a lab tester.
 *  - A finish that paid coins calls `onEarned` (and a paid retry `onSpent`) so the device pulls the account coin balance.
 *  - Never throws, never rejects. Listeners are called after every change.
 */
import { MAZER_SUBMIT_CONTRACT, mazerMazeFingerprint, type MazerPlayedMaze } from './mazerGeneratorModes';
import type { MazerDeviceShape } from './mazerGeneratorReplay';
import {
  DAILY_LEADERBOARD_RPC,
  DAILY_RETRY_RPC,
  DAILY_SERVER_MAZE_VERSION,
  DAILY_START_RPC,
  DAILY_STATE_RPC,
  type DailyRetryRefusal
} from './dailyRetryContract';
import {
  classifyDailyRpcError,
  newDailyRequestId,
  parseDailyBoardSummary,
  parseDailyRetryAnswer,
  parseDailyStartAnswer,
  parseDailyStateAnswer,
  parseDailySubmitAnswer,
  type DailyBoardSummary,
  type DailyCallFailure,
  type DailyDayStatus,
  type DailyServerState,
  type DailyServerTransport,
  type DailyServerTry,
  type DailySubmitOutcome,
  type DailyTryStatus,
  type DailyUpcomingTry
} from './dailyServerClient';

/** Why the last action did not go through (shown as a calm in-flow notice, never red text). */
export type DailyTryNoticeKind = DailyRetryRefusal | DailyCallFailure | 'stale' | 'kept' | 'bad-answer';

export interface DailyTryNotice {
  readonly kind: DailyTryNoticeKind;
  /** The balance the refusal reported (not-enough-coins), when it did. */
  readonly spendable: number | null;
}

export type DailyTryMode = 'loading' | 'local' | 'server';

export interface DailyTrySnapshot {
  readonly mode: DailyTryMode;
  /** Why the session fell back to the local lab (mode `local`). */
  readonly localReason: DailyCallFailure | 'guest' | 'bad-answer' | null;
  /** The server's today (YYYY-MM-DD UTC). */
  readonly day: string | null;
  readonly dayStatus: DailyDayStatus;
  readonly tryNo: number | null;
  readonly tryStatus: DailyTryStatus | null;
  readonly triesUsed: number;
  readonly retriesLeft: number;
  readonly retryCost: number | null;
  /** The server's spendable balance, or null before it is known. */
  readonly spendable: number | null;
  readonly streak: number;
  /** The running try (salt and the server clock), when one is running. */
  readonly attempt: DailyServerTry | null;
  /** The salt the server announced for the NEXT try (free first try or a paid retry), read-only: nothing started or spent. */
  readonly upcoming: DailyUpcomingTry | null;
  /** The day's best finished try (fastest server time, then fewest moves). */
  readonly best: { readonly serverMs: number; readonly moves: number | null } | null;
  /** The finish this session sent last (this try's time, the day's best, coins). */
  readonly last: DailySubmitOutcome | null;
  readonly board: DailyBoardSummary | null;
  readonly notice: DailyTryNotice | null;
  readonly busy: boolean;
}

export interface DailyTrySessionOptions {
  readonly transport: DailyServerTransport;
  readonly now?: () => number;
  /** A paid retry went through: pull the account coin balance (the coin sync), never a local deduction. */
  readonly onSpent?: (userId: string) => void;
  /** A finish paid coins (finish and streak coins, once a day): pull the account coin balance, never a local credit. */
  readonly onEarned?: (userId: string) => void;
}

export interface DailyTrySession {
  snapshot(): DailyTrySnapshot;
  subscribe(listener: (snapshot: DailyTrySnapshot) => void): () => void;
  /** The capability probe plus today's state; resumes a running try. */
  load(): Promise<void>;
  /** "Enter": the free first try (or the running one; a second start never resets the clock). */
  enter(): Promise<void>;
  /** "Try Again": a paid retry. */
  retry(): Promise<void>;
  /** Re-reads today's state only (no start, no spend): refreshes `upcoming` after a finish or a day change. */
  refresh(): Promise<void>;
  /** A finish of the running try. */
  /** Sends a finish. `played` is the maze the player actually played (the Mazer Generator's), whose fingerprint rides along. */
  submit(moves: string, clientMs: number, played: MazerPlayedMaze, shape: MazerDeviceShape): Promise<void>;
  /** Time left on the running try by the server's clock (ms, floored at 0), or null when none runs. */
  remainingMs(): number | null;
  /** The request id a network-failed retry tap will re-send (tests and the lab bar). */
  pendingRequestId(): string | null;
}

const EMPTY: DailyTrySnapshot = {
  attempt: null,
  best: null,
  board: null,
  busy: false,
  day: null,
  dayStatus: 'none',
  last: null,
  localReason: null,
  mode: 'loading',
  notice: null,
  retriesLeft: 0,
  retryCost: null,
  spendable: null,
  streak: 0,
  triesUsed: 0,
  tryNo: null,
  tryStatus: null,
  upcoming: null
};

export const createDailyTrySession = (options: DailyTrySessionOptions): DailyTrySession => {
  const { transport } = options;
  const now = options.now ?? (() => Date.now());
  let snap: DailyTrySnapshot = EMPTY;
  let userId: string | null = null;
  let clockOffsetMs = 0;
  let pendingRetryId: string | null = null;
  const listeners = new Set<(s: DailyTrySnapshot) => void>();

  const set = (patch: Partial<DailyTrySnapshot>): void => {
    snap = { ...snap, ...patch };
    for (const listener of listeners) {
      try {
        listener(snap);
      } catch {
        // A listener bug never breaks the session.
      }
    }
  };

  const syncClock = (serverNowMs: number): void => {
    clockOffsetMs = serverNowMs - now();
  };

  const fallBack = (reason: DailyCallFailure | 'guest' | 'bad-answer'): void => set({ busy: false, localReason: reason, mode: 'local' });

  const applyState = (state: DailyServerState): void => {
    syncClock(state.serverNowMs);
    set({
      best: state.todayStatus === 'finished' && state.todayServerMs !== null ? { moves: state.todayMoves, serverMs: state.todayServerMs } : null,
      day: state.today,
      dayStatus: state.todayStatus,
      mode: 'server',
      retriesLeft: state.retriesLeft,
      retryCost: state.retryCost,
      spendable: state.spendable,
      streak: state.streak,
      triesUsed: state.triesUsed,
      tryNo: state.todayTryNo,
      tryStatus: state.todayTryStatus,
      upcoming: state.upcoming
    });
  };

  const applyTry = (attempt: DailyServerTry, extra: Partial<DailyTrySnapshot> = {}): void => {
    syncClock(attempt.serverNowMs);
    set({
      attempt: attempt.tryStatus === 'started' ? attempt : null,
      day: attempt.day,
      retriesLeft: attempt.retriesLeft,
      retryCost: attempt.retryCost,
      triesUsed: attempt.triesUsed,
      tryNo: attempt.tryNo,
      tryStatus: attempt.tryStatus,
      upcoming: null,
      ...extra
    });
  };

  const args = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ p_expected_user_id: userId, ...extra });

  /** Reads the state (and the board once the day has an ended try). Returns false when the session fell back. */
  const readState = async (): Promise<boolean> => {
    const res = await transport.rpc(DAILY_STATE_RPC, args());
    if (res.error) {
      const failure = classifyDailyRpcError(res.error);
      if (snap.mode === 'server' && failure === 'network') {
        set({ notice: { kind: 'network', spendable: null } });
        return true;
      }
      fallBack(failure);
      return false;
    }
    const state = parseDailyStateAnswer(res.data);
    if (state === null) {
      if (snap.mode === 'server') {
        set({ notice: { kind: 'bad-answer', spendable: null } });
        return true;
      }
      fallBack('bad-answer');
      return false;
    }
    applyState(state);
    return true;
  };

  const readBoard = async (): Promise<void> => {
    if (snap.day === null) return;
    const res = await transport.rpc(DAILY_LEADERBOARD_RPC, { p_day: snap.day });
    if (res.error) return;
    const board = parseDailyBoardSummary(res.data);
    if (board !== null) set({ board });
  };

  /** A start answer: the running try (or the first one). A refusal re-reads the day. */
  const callStart = async (): Promise<void> => {
    const res = await transport.rpc(DAILY_START_RPC, args({ p_day: snap.day, p_maze_version: DAILY_SERVER_MAZE_VERSION }));
    if (res.error) {
      set({ notice: { kind: classifyDailyRpcError(res.error), spendable: null } });
      return;
    }
    const answer = parseDailyStartAnswer(res.data);
    if (answer === null) {
      set({ notice: { kind: 'bad-answer', spendable: null } });
      return;
    }
    if (!answer.ok) {
      set({ notice: { kind: answer.reason, spendable: null } });
      if (answer.reason === 'wrong-day') await readState();
      return;
    }
    applyTry(answer.attempt, { dayStatus: answer.dayStatus, notice: null });
  };

  const guard = async (work: () => Promise<void>): Promise<void> => {
    if (snap.busy || snap.mode !== 'server') return;
    set({ busy: true });
    try {
      await work();
    } catch {
      set({ notice: { kind: 'network', spendable: null } });
    } finally {
      set({ busy: false });
    }
  };

  return {
    enter: () => guard(callStart),
    load: async () => {
      try {
        set({ ...EMPTY, mode: 'loading' });
        userId = await transport.userId();
        if (userId === null) {
          fallBack('guest');
          return;
        }
        if (!(await readState())) return;
        if (snap.tryStatus === 'started') await callStart();
        else if (snap.tryStatus !== null) await readBoard();
      } catch {
        fallBack('network');
      }
    },
    pendingRequestId: () => pendingRetryId,
    refresh: async () => {
      if (snap.busy || snap.mode !== 'server') return;
      try {
        await readState();
      } catch {
        // Best effort: the prefetch is an optimisation, never a failure.
      }
    },
    remainingMs: () => (snap.attempt === null ? null : Math.max(0, snap.attempt.deadlineMs - (now() + clockOffsetMs))),
    retry: () => guard(async () => {
      // Fresh id per tap; reuse only the id of a tap that got no answer.
      const requestId = pendingRetryId ?? newDailyRequestId();
      pendingRetryId = requestId;
      const res = await transport.rpc(DAILY_RETRY_RPC, args({ p_day: snap.day, p_maze_version: DAILY_SERVER_MAZE_VERSION, p_request_id: requestId }));
      if (res.error) {
        const failure = classifyDailyRpcError(res.error);
        if (failure !== 'network') pendingRetryId = null;
        set({ notice: { kind: failure, spendable: null } });
        return;
      }
      const answer = parseDailyRetryAnswer(res.data);
      if (answer === null) {
        // An answer came, so the server decided; a new tap gets a new id (the server dedupes the old one anyway).
        pendingRetryId = null;
        set({ notice: { kind: 'bad-answer', spendable: null } });
        return;
      }
      pendingRetryId = null;
      if (!answer.ok) {
        set({
          notice: { kind: answer.reason, spendable: answer.spendable },
          ...(answer.spendable !== null ? { spendable: answer.spendable } : {}),
          ...(answer.retriesLeft !== null ? { retriesLeft: answer.retriesLeft } : {})
        });
        if (answer.reason === 'wrong-day' || answer.reason === 'no-first-try') await readState();
        return;
      }
      applyTry(answer.attempt, { last: null, notice: null, spendable: answer.spendable });
      if (userId !== null && answer.spent > 0) {
        try {
          options.onSpent?.(userId);
        } catch {
          // The coin pull is best effort; the shown balance is already the server's.
        }
      }
    }),
    snapshot: () => snap,
    submit: (moves, clientMs, played, shape) => guard(async () => {
      const attempt = snap.attempt;
      if (attempt === null) return;
      // The fingerprint is of the maze the Mazer Generator built and the player played, never of a second generator's maze.
      const result = await transport.submit({
        clientMs: Math.max(0, Math.round(clientMs)),
        contract: MAZER_SUBMIT_CONTRACT,
        day: attempt.day,
        fingerprint: mazerMazeFingerprint(played),
        height: played.height,
        moves,
        shape,
        tryNo: attempt.tryNo,
        width: played.width
      });
      const answer = parseDailySubmitAnswer(result);
      if (answer.kind === 'kept') {
        set({ notice: { kind: 'kept', spendable: null } });
        return;
      }
      if (answer.kind === 'failed') {
        set({ notice: { kind: answer.failure, spendable: null } });
        return;
      }
      if (answer.kind === 'stale') {
        set({ notice: null });
        await readState();
        if (snap.tryStatus === 'started') await callStart();
        // Say why the screen changed, unless the re-read itself left a failure notice.
        if (snap.notice === null) set({ notice: { kind: 'stale', spendable: null } });
        return;
      }
      // The record answer's coinsFinish / coinsStreak are the DAY's coins (the live SQL reads them off the day row), so a
      // later finish of an already finished day repeats them although it paid nothing. Only the day's first finish paid:
      // keep the numbers there, zero them on every later finish (no "+10 coins" banner, no coin pull for a paid retry).
      const firstFinish = snap.dayStatus !== 'finished';
      const o = firstFinish ? answer.outcome : { ...answer.outcome, coinsFinish: 0, coinsStreak: 0 };
      set({
        attempt: null,
        best: o.bestServerMs !== null ? { moves: o.bestMoves, serverMs: o.bestServerMs } : snap.best,
        dayStatus: o.dayStatus,
        last: o,
        notice: null,
        streak: o.streak,
        tryNo: o.tryNo,
        tryStatus: o.status
      });
      // The coins a finish pays (and the tries left) are the server's: read them back, then the board.
      await readState();
      await readBoard();
      if (userId !== null && o.coinsFinish + o.coinsStreak > 0) {
        try {
          options.onEarned?.(userId);
        } catch {
          // The coin pull is best effort; the earned line already shows the server's numbers.
        }
      }
    }),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
};
