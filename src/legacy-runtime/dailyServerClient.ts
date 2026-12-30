/**
 * Daily maze server client (MAZER-CHAL-001, lane DAILY-CLIENT 2026-12-20): the transport seam and the answer parsers for
 * the four RPCs and the submit Edge Function of the daily SQL proposal (docs/ops/sql-proposals/mazer-daily-maze-20261218,
 * README "Client contract"; applied to production 2026-12-24 as package mazer-daily-maze-20261220-v3). Built against the contract draft of commit 034140de, re-read at 7d4ccf4b.
 *
 * Rules:
 *  - Never throws: a missing client, a thrown fetch or an RPC error come back as `{ data: null, error }`.
 *  - A parser returns null for any answer that does not have the contract's shape, so a half-read answer is never shown.
 *  - Nothing is logged (an error text can echo a request) and nothing here is player copy (src/ui/daily/dailyTryCopy.ts).
 *
 * Pure except createDailyServerSupabaseTransport (the shared Mazer auth client, loaded lazily).
 */
import { isValidDailySalt } from './dailyCalendar';
import {
  DAILY_RETRY_REFUSALS,
  DAILY_SUBMIT_FUNCTION,
  type DailyRetryRefusal,
  type DailyRpcName
} from './dailyRetryContract';

export interface DailyRpcError { readonly code?: string; readonly message: string }
export interface DailyRpcResult { readonly data: unknown; readonly error: DailyRpcError | null }
/** The submit Edge Function's answer: the HTTP status (null = no answer at all) and the JSON body. */
export interface DailySubmitResult { readonly status: number | null; readonly data: unknown }

export interface DailySubmitBody {
  readonly day: string;
  readonly moves: string;
  readonly clientMs: number;
  readonly fingerprint: string;
  readonly tryNo?: number;
  /** `mazer-generator-v1`: the fingerprint is of the maze the Mazer Generator built and the player played (new contract). */
  readonly contract?: string;
  /** The played maze's width and height (the server rebuilds the maze at this size and compares). */
  readonly width?: number;
  readonly height?: number;
  /** The board shape this screen built the maze with (Option A): the server bounds it and rebuilds with it. */
  readonly shape?: unknown;
}

export interface DailyServerTransport {
  /** The signed-in account id, or null (guest / no client). */
  userId(): Promise<string | null>;
  rpc(name: DailyRpcName, args: Readonly<Record<string, unknown>>): Promise<DailyRpcResult>;
  submit(body: DailySubmitBody): Promise<DailySubmitResult>;
}

export const DAILY_MISSING_CLIENT = 'missing-client';
export const DAILY_REQUEST_FAILED = 'request-failed';

/**
 * What a failed call means:
 *  - `unavailable`: the function does not exist (SQL rolled back: PGRST202 / 42883) or no client. The
 *                   screen falls back to the local lab (exactly today's behaviour).
 *  - `account`:     28000 (the token is not this account) or no session. Stop; never retry under another account.
 *  - `payload`:     22023 (a bad argument). Stop: the same call fails the same way.
 *  - `network`:     anything else (fetch failed, 5xx, timeout). A paid retry tap reuses its request id on the next tap.
 */
export type DailyCallFailure = 'unavailable' | 'account' | 'payload' | 'network';

export const classifyDailyRpcError = (error: DailyRpcError): DailyCallFailure => {
  const code = typeof error.code === 'string' ? error.code.trim().toUpperCase() : '';
  if (code === 'PGRST202' || code === '42883' || code === DAILY_MISSING_CLIENT.toUpperCase()) return 'unavailable';
  if (code === '28000') return 'account';
  if (code === '22023') return 'payload';
  return 'network';
};

// ------------------------------------------------------------------------------------------------ parse helpers

type Obj = Record<string, unknown>;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const asObj = (value: unknown): Obj | null => (value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Obj : null);
const isDay = (value: unknown): value is string => typeof value === 'string' && DAY_RE.test(value);
const count = (value: unknown, min = 0): number | null => (
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= 1_000_000_000 ? value : null
);
const timeMs = (value: unknown): number | null => {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
};

export type DailyDayStatus = 'none' | 'started' | 'finished' | 'rejected';
export type DailyTryStatus = 'started' | 'finished' | 'rejected';
const DAY_STATUSES: readonly string[] = ['none', 'started', 'finished', 'rejected'];
const TRY_STATUSES: readonly string[] = ['started', 'finished', 'rejected'];
const dayStatus = (value: unknown): DailyDayStatus | null => (typeof value === 'string' && DAY_STATUSES.includes(value) ? value as DailyDayStatus : null);
const tryStatus = (value: unknown): DailyTryStatus | null => (typeof value === 'string' && TRY_STATUSES.includes(value) ? value as DailyTryStatus : null);

/** One try as the server handed it out: the maze salt and the server's clock for it. */
export interface DailyServerTry {
  readonly day: string;
  readonly tryNo: number;
  readonly salt: string;
  readonly tryStatus: DailyTryStatus;
  readonly startedAtMs: number;
  readonly deadlineMs: number;
  readonly triesUsed: number;
  readonly retriesLeft: number;
  readonly retryCost: number;
  readonly serverNowMs: number;
}

const parseTry = (o: Obj): DailyServerTry | null => {
  const day = isDay(o.day) ? o.day : null;
  const tryNo = count(o.tryNo, 1);
  const salt = typeof o.salt === 'string' && isValidDailySalt(o.salt) ? o.salt : null;
  const status = tryStatus(o.tryStatus);
  const startedAtMs = timeMs(o.startedAt);
  const deadlineMs = timeMs(o.deadline);
  const triesUsed = count(o.triesUsed, 1);
  const retriesLeft = count(o.retriesLeft);
  const retryCost = count(o.retryCost);
  const serverNowMs = timeMs(o.serverNow);
  if (day === null || tryNo === null || salt === null || status === null || startedAtMs === null || deadlineMs === null
    || triesUsed === null || retriesLeft === null || retryCost === null || serverNowMs === null) return null;
  return { day, deadlineMs, retriesLeft, retryCost, salt, serverNowMs, startedAtMs, triesUsed, tryNo, tryStatus: status };
};

export type DailyStartAnswer =
  | { readonly ok: true; readonly firstTry: boolean; readonly dayStatus: DailyDayStatus; readonly attempt: DailyServerTry }
  | { readonly ok: false; readonly reason: 'wrong-day' | 'maze-version'; readonly today: string | null };

export const parseDailyStartAnswer = (data: unknown): DailyStartAnswer | null => {
  const o = asObj(data);
  if (o === null) return null;
  if (o.ok === false) {
    if (o.reason !== 'wrong-day' && o.reason !== 'maze-version') return null;
    return { ok: false, reason: o.reason, today: isDay(o.today) ? o.today : null };
  }
  if (o.ok !== true) return null;
  const attempt = parseTry(o);
  const status = dayStatus(o.status);
  if (attempt === null || status === null) return null;
  return { attempt, dayStatus: status, firstTry: o.firstTry === true, ok: true };
};

export type DailyRetryAnswer =
  | { readonly ok: true; readonly replayed: boolean; readonly spent: number; readonly spendable: number; readonly attempt: DailyServerTry }
  | { readonly ok: false; readonly reason: DailyRetryRefusal; readonly retryCost: number | null; readonly retriesLeft: number | null; readonly spendable: number | null };

export const parseDailyRetryAnswer = (data: unknown): DailyRetryAnswer | null => {
  const o = asObj(data);
  if (o === null) return null;
  if (o.ok === false) {
    if (typeof o.reason !== 'string' || !(DAILY_RETRY_REFUSALS as readonly string[]).includes(o.reason)) return null;
    return { ok: false, reason: o.reason as DailyRetryRefusal, retriesLeft: count(o.retriesLeft), retryCost: count(o.retryCost), spendable: count(o.spendable) };
  }
  if (o.ok !== true) return null;
  const attempt = parseTry(o);
  const spent = count(o.spent);
  const spendable = count(o.spendable);
  if (attempt === null || spent === null || spendable === null) return null;
  return { attempt, ok: true, replayed: o.replayed === true, spendable, spent };
};

/** The salt the server will hand the NEXT try, issued early so the client can build the maze before Enter. */
export interface DailyUpcomingTry {
  readonly tryNo: number;
  readonly salt: string;
}

export interface DailyServerState {
  readonly today: string;
  /** Optional `nextTry` of the state answer (docs/ops/sql-proposals/mazer-daily-salt-early-20261229); null when absent or invalid. */
  readonly upcoming: DailyUpcomingTry | null;
  readonly todayStatus: DailyDayStatus;
  /** The day's BEST finished try (fastest server time, then fewest moves) once todayStatus is `finished`. */
  readonly todayServerMs: number | null;
  readonly todayMoves: number | null;
  readonly todayRejectReason: string | null;
  readonly todayTryNo: number | null;
  readonly todayTryStatus: DailyTryStatus | null;
  readonly triesUsed: number;
  readonly retriesLeft: number;
  readonly retryCost: number;
  readonly streak: number;
  readonly spendable: number;
  readonly serverNowMs: number;
}

const parseUpcoming = (value: unknown): DailyUpcomingTry | null => {
  const o = asObj(value);
  if (o === null) return null;
  const tryNo = count(o.tryNo, 1);
  const salt = typeof o.salt === 'string' && isValidDailySalt(o.salt) ? o.salt : null;
  return tryNo === null || salt === null ? null : { salt, tryNo };
};

export const parseDailyStateAnswer = (data: unknown): DailyServerState | null => {
  const o = asObj(data);
  if (o === null) return null;
  const today = isDay(o.today) ? o.today : null;
  const status = dayStatus(o.todayStatus);
  const triesUsed = count(o.triesUsed);
  const retriesLeft = count(o.retriesLeft);
  const retryCost = count(o.retryCost);
  const streak = count(o.streak);
  const spendable = count(o.spendable);
  const serverNowMs = timeMs(o.serverNow);
  if (today === null || status === null || triesUsed === null || retriesLeft === null || retryCost === null
    || streak === null || spendable === null || serverNowMs === null) return null;
  return {
    retriesLeft,
    retryCost,
    serverNowMs,
    spendable,
    streak,
    today,
    todayMoves: count(o.todayMoves),
    todayRejectReason: typeof o.todayRejectReason === 'string' ? o.todayRejectReason : null,
    todayServerMs: count(o.todayServerMs, 1),
    todayStatus: status,
    todayTryNo: count(o.todayTryNo, 1),
    todayTryStatus: tryStatus(o.todayTryStatus),
    triesUsed,
    upcoming: parseUpcoming(o.nextTry)
  };
};

/** A recorded finish (HTTP 200). `serverMs` / `moves` are THIS try's; `best*` are the day's best finished try. */
export interface DailySubmitOutcome {
  readonly tryNo: number;
  readonly status: 'finished' | 'rejected';
  readonly rejectReason: string | null;
  readonly serverMs: number | null;
  readonly moves: number | null;
  readonly dayStatus: DailyDayStatus;
  readonly bestTryNo: number | null;
  readonly bestServerMs: number | null;
  readonly bestMoves: number | null;
  readonly improved: boolean;
  readonly streak: number;
  readonly coinsFinish: number;
  readonly coinsStreak: number;
  readonly rankEligible: boolean;
}

export type DailySubmitAnswer =
  | { readonly kind: 'recorded'; readonly outcome: DailySubmitOutcome }
  /** 422 empty / fingerprint: nothing recorded, the try is still running. */
  | { readonly kind: 'kept'; readonly reason: string }
  /** 409 no-attempt / stale-try: the sent try is not the current one; read the state again. */
  | { readonly kind: 'stale'; readonly reason: string }
  | { readonly kind: 'failed'; readonly failure: DailyCallFailure };

export const parseDailySubmitAnswer = (result: DailySubmitResult): DailySubmitAnswer => {
  const o = asObj(result.data);
  const reason = o !== null && typeof o.reason === 'string' ? o.reason : o !== null && typeof o.error === 'string' ? o.error : '';
  if (result.status === 200 && o !== null && o.ok === true) {
    const tryNo = count(o.tryNo, 1);
    const status = o.status === 'finished' || o.status === 'rejected' ? o.status : null;
    const day = dayStatus(o.dayStatus);
    if (tryNo === null || status === null || day === null) return { failure: 'network', kind: 'failed' };
    return {
      kind: 'recorded',
      outcome: {
        bestMoves: count(o.bestMoves),
        bestServerMs: count(o.bestServerMs, 1),
        bestTryNo: count(o.bestTryNo, 1),
        coinsFinish: count(o.coinsFinish) ?? 0,
        coinsStreak: count(o.coinsStreak) ?? 0,
        dayStatus: day,
        improved: o.improved === true,
        moves: count(o.moves),
        rankEligible: o.rankEligible === true,
        rejectReason: typeof o.rejectReason === 'string' ? o.rejectReason : null,
        serverMs: count(o.serverMs, 1),
        status,
        streak: count(o.streak) ?? 0,
        tryNo
      }
    };
  }
  if (result.status === 422) return { kind: 'kept', reason };
  if (result.status === 409) return { kind: 'stale', reason };
  if (result.status === 401) return { failure: 'account', kind: 'failed' };
  if (result.status === 404) return { failure: 'unavailable', kind: 'failed' };
  if (result.status === 400 || result.status === 413) return { failure: 'payload', kind: 'failed' };
  return { failure: 'network', kind: 'failed' };
};

export interface DailyBoardSelf {
  readonly rank: number | null;
  readonly serverMs: number | null;
  readonly moves: number | null;
  readonly rankEligible: boolean;
  /** The account has a username (the board lists names). Lets the result card say WHY a finish is not on the board. */
  readonly hasUsername: boolean;
}

export interface DailyBoardSummary {
  readonly day: string;
  readonly settled: boolean;
  readonly finishers: number;
  readonly self: DailyBoardSelf | null;
}

/** The leaderboard answer, reduced to what the result screen shows (the Top 100 rows live in the leaderboard sheet). */
export const parseDailyBoardSummary = (data: unknown): DailyBoardSummary | null => {
  const o = asObj(data);
  if (o === null || !isDay(o.day)) return null;
  const finishers = count(o.finishers);
  if (finishers === null) return null;
  const s = asObj(o.self);
  return {
    day: o.day,
    finishers,
    self: s === null ? null : {
      hasUsername: s.hasUsername === true,
      moves: count(s.moves),
      rank: count(s.rank, 1),
      rankEligible: s.rankEligible === true,
      serverMs: count(s.serverMs, 1)
    },
    settled: o.settled === true
  };
};

// ------------------------------------------------------------------------------------------------ production transport

/** A new request id for a paid retry tap (uuid v4). */
export const newDailyRequestId = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const hex = (n: number): string => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${(8 + Math.floor(Math.random() * 4)).toString(16)}${hex(3)}-${hex(12)}`;
};

/** The live transport: the shared Mazer auth client (schema binding and session live there). Loaded lazily. */
export const createDailyServerSupabaseTransport = (): DailyServerTransport => {
  const client = async () => (await import('./legacyAuth')).getLegacyAuthClient();
  return {
    rpc: async (name, args) => {
      try {
        const c = await client();
        if (!c) return { data: null, error: { code: DAILY_MISSING_CLIENT, message: DAILY_MISSING_CLIENT } };
        const response = await c.rpc(name, { ...args });
        return { data: response.data, error: response.error ? { code: response.error.code, message: response.error.message } : null };
      } catch {
        return { data: null, error: { message: DAILY_REQUEST_FAILED } };
      }
    },
    submit: async (body) => {
      try {
        const c = await client();
        if (!c) return { data: null, status: 404 };
        const { data, error } = await c.functions.invoke(DAILY_SUBMIT_FUNCTION, { body });
        if (!error) return { data, status: 200 };
        const response = (error as { context?: unknown }).context;
        if (response instanceof Response) {
          let json: unknown = null;
          try {
            json = await response.json();
          } catch {
            json = null;
          }
          return { data: json, status: response.status };
        }
        return { data: null, status: null };
      } catch {
        return { data: null, status: null };
      }
    },
    userId: async () => {
      try {
        const c = await client();
        if (!c) return null;
        const { data } = await c.auth.getSession();
        return data.session?.user?.id ?? null;
      } catch {
        return null;
      }
    }
  };
};
