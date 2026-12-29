/**
 * LOGIN streak + daily claim, account sync. A signed-in player's streak lives on the server only
 * (docs/ops/sql-proposals/mazer-streak-claim-20261219, applied 2026-12-19; login function proposed in
 * docs/ops/sql-proposals/mazer-streak-login-20261227): functions answering the same state object.
 *   mazer_streak_login_v1   "this account is signed in today" (idempotent per UTC day, rolls the streak). PROPOSED.
 *   mazer_streak_state_v1   read (writes nothing)
 *   mazer_streak_play_v1    "a level was finished today": only used while the login function is missing (fallback)
 *   mazer_streak_claim_v1   the daily claim (once per UTC day, once the day is recorded); answer adds `status`
 *
 * The streak is a LOGIN streak (Zac 2026-12-27): consecutive UTC days the account was signed in, nothing else. The
 * first signed-in day is day 1, a missed day starts again at 1, never 0. Between the missed day and that next login the
 * stored streak is dead: the server read answers 0, and a held answer from an earlier client day reads 0 too
 * (`currentStreakNow`, Zac 2026-12-29); a session left open over midnight sends the owed login itself (`noteClientDay`).
 * It is NOT tied to finishing a level, the Daily
 * maze or a coin claim: the first sight of the account each (client) day sends the login call, a level finish sends
 * nothing more. The answer's `lastPlayDay` / `playedToday` keep their SQL names and mean "the last recorded day" /
 * "today is recorded" (a login; before the login SQL, a play).
 *
 * Rules this client keeps:
 *  - Server truth only. There is no device copy of the streak and nothing is guessed: until a good answer arrives the
 *    state is null (no badge). Guests never reach this file (legacyAccountSync.ts gate).
 *  - Fail closed and quiet. 28000 (account), 22023 (payload) and a function that does not exist (PGRST202 / 42883, i.e.
 *    before the SQL is applied or after a rollback) stop the sync for the session AND drop the state (no badge). Any other
 *    error backs off and tries again; a play that failed is re-sent (a lost play would break a real streak).
 *  - One call at a time, in order, so an older answer can never land after a newer one. Within one server day an answer
 *    never lowers the streak, the best streak or the claimed total, and never turns a play or a claim back.
 *  - The claim is a tap: it is never retried on its own, and never sent while the state says nothing is claimable.
 *  - Pay out on tap (Zac 2026-12-19, replaces README decision 3): the server adds the claimed coins to the spendable
 *    balance (mazer_coin_state_v1 / sync_v1 `balance` includes claimed_coins_total once the payout SQL is applied). Nothing
 *    here touches the coin store; the badge presenter asks legacyStreakCoinPayout.ts to pull the balance after a claim.
 */
import {
  LEGACY_STREAK_CLAIM_RPC,
  LEGACY_STREAK_LOGIN_RPC,
  LEGACY_STREAK_PLAY_RPC,
  LEGACY_STREAK_STATE_RPC,
  classifyLegacyAccountSyncError,
  type LegacyAccountSyncFailure,
  type LegacyAccountSyncRpcName,
  type LegacyAccountSyncTransport
} from './legacyAccountSyncTransport';
import { resetLegacyStreakLoginLiveForTests, setLegacyStreakLoginLive } from './legacyStreakLoginLive';

/** A state read is skipped when the last good answer is younger than this (menu visits refresh it). */
export const STREAK_SYNC_REFRESH_MIN_MS = 60_000;
export const STREAK_SYNC_BACKOFF_MIN_MS = 2_000;
export const STREAK_SYNC_BACKOFF_MAX_MS = 300_000;
/** The SQL's own limits (check constraints on mazer_streak_states). */
export const STREAK_SYNC_MAX_DAYS = 100_000;
export const STREAK_SYNC_MAX_COINS = 1_000_000_000;

export interface StreakServerState {
  /** Server UTC date, `YYYY-MM-DD`. */
  readonly today: string;
  readonly currentStreak: number;
  readonly bestStreak: number;
  readonly lastPlayDay: string | null;
  readonly lastClaimDay: string | null;
  readonly playedToday: boolean;
  readonly claimable: boolean;
  readonly claimCoins: number;
  readonly claimedCoinsTotal: number;
}

export type StreakClaimStatus = 'claimed' | 'already_claimed' | 'not_played';
/** What a claim tap came back with: a server status, `skipped` (nothing claimable / one already out) or `failed`. */
export type StreakClaimOutcome = StreakClaimStatus | 'skipped' | 'failed';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (value: unknown): value is string => typeof value === 'string' && DAY_RE.test(value);
const isCount = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max;

/** Pure: a server answer as a state, or null when it is not exactly that shape (never half-read, never filled in). */
export const parseStreakServerState = (value: unknown): StreakServerState | null => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (!isDay(v.today)) return null;
  if (!isCount(v.currentStreak, STREAK_SYNC_MAX_DAYS) || !isCount(v.bestStreak, STREAK_SYNC_MAX_DAYS)) return null;
  if (v.currentStreak > v.bestStreak) return null;
  if (!(v.lastPlayDay === null || isDay(v.lastPlayDay)) || !(v.lastClaimDay === null || isDay(v.lastClaimDay))) return null;
  if (typeof v.playedToday !== 'boolean' || typeof v.claimable !== 'boolean') return null;
  if (!isCount(v.claimCoins, 1000) || v.claimCoins === 0 || !isCount(v.claimedCoinsTotal, STREAK_SYNC_MAX_COINS)) return null;
  // The server's own invariants: a claim needs a play today; a play today means a running streak.
  if (v.claimable && !v.playedToday) return null;
  if (v.playedToday && v.currentStreak < 1) return null;
  return {
    bestStreak: v.bestStreak,
    claimCoins: v.claimCoins,
    claimable: v.claimable,
    claimedCoinsTotal: v.claimedCoinsTotal,
    currentStreak: v.currentStreak,
    lastClaimDay: v.lastClaimDay,
    lastPlayDay: v.lastPlayDay,
    playedToday: v.playedToday,
    today: v.today
  };
};

export const parseStreakClaimStatus = (value: unknown): StreakClaimStatus | null => {
  const status = (value as { status?: unknown } | null)?.status;
  return status === 'claimed' || status === 'already_claimed' || status === 'not_played' ? status : null;
};

/**
 * Pure: the state to hold after `next` arrives. A new server day replaces the state (the streak may legitimately read 0
 * after a missed day; the best streak still never drops). The same day never goes backwards: a lower streak, a lost
 * play or an un-claimed claim from the same day keeps what was held.
 */
export const mergeStreakServerState = (held: StreakServerState | null, next: StreakServerState): StreakServerState => {
  if (held === null) return next;
  if (next.today < held.today) return held;
  if (next.today > held.today) return { ...next, bestStreak: Math.max(next.bestStreak, held.bestStreak) };
  const claimedToday = held.lastClaimDay === held.today || next.lastClaimDay === next.today;
  const playedToday = held.playedToday || next.playedToday;
  const currentStreak = Math.max(held.currentStreak, next.currentStreak);
  return {
    ...next,
    bestStreak: Math.max(held.bestStreak, next.bestStreak, currentStreak),
    claimable: playedToday && !claimedToday && next.claimable,
    claimedCoinsTotal: Math.max(held.claimedCoinsTotal, next.claimedCoinsTotal),
    currentStreak,
    lastClaimDay: claimedToday ? next.today : next.lastClaimDay,
    lastPlayDay: playedToday ? next.today : next.lastPlayDay,
    playedToday
  };
};

export interface StreakSyncScheduler {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

export interface LegacyStreakAccountSyncOptions {
  readonly userId: string;
  readonly transport: LegacyAccountSyncTransport;
  readonly scheduler?: StreakSyncScheduler;
  readonly random?: () => number;
}

export interface LegacyStreakAccountSync {
  readonly userId: string;
  /** The last good server answer, or null (none yet, or stopped). */
  readonly state: StreakServerState | null;
  readonly stoppedBy: Exclude<LegacyAccountSyncFailure, 'retry'> | 'storage' | null;
  /**
   * Record today's sign-in if it is still owed (login call), else read the state unless a good answer is younger than
   * STREAK_SYNC_REFRESH_MIN_MS. Never rejects.
   */
  refresh(): Promise<void>;
  /**
   * A level was finished. Login streak: nothing to send once today is recorded (an owed login goes out). Only while the
   * login function is missing: record today's play (finishes during a call collapse into one more).
   */
  recordPlay(): Promise<void>;
  /** False once the login function answered "missing" (the proposal is not applied): the play fallback is in use. */
  readonly loginAvailable: boolean;
  /** The claim coin was tapped. Never retried on its own; never sent while nothing is claimable. */
  claim(): Promise<StreakClaimOutcome>;
  readonly claiming: boolean;
  /**
   * The current streak to show now: `state.currentStreak`, or 0 once the client's UTC day has moved past the held answer
   * with a full day missed (streakCurrentOnClientDay). Null while nothing is held.
   */
  currentStreakNow(): number | null;
  /**
   * Called once per frame by the badge presenter: when the client's UTC day changes while the session stays open (an app
   * left on the menu over midnight), sends the owed login call (or, before the login SQL, a state read) once. Cheap and
   * allocation-free on every other frame.
   */
  noteClientDay(): void;
  /** Called whenever `state` (or stoppedBy) changes. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

const defaultScheduler: StreakSyncScheduler = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
  now: () => Date.now()
};

type Job = 'state' | 'play' | 'claim' | 'login';
const RPC_OF: Record<Job, LegacyAccountSyncRpcName> = {
  claim: LEGACY_STREAK_CLAIM_RPC,
  login: LEGACY_STREAK_LOGIN_RPC,
  play: LEGACY_STREAK_PLAY_RPC,
  state: LEGACY_STREAK_STATE_RPC
};

/** The login call answered "function missing": fall back to the state read (and plays) for this session. */
const LOGIN_MISSING = Symbol('login-missing');

/** Pure: the UTC calendar day of a clock reading, `YYYY-MM-DD` (the same day boundary the SQL uses). */
export const streakUtcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/**
 * Pure: does this account still owe today's login call? Yes while nothing is held, while the held answer does not say
 * today is recorded, or when the client's own UTC day moved on since the last login answer (a session left open over
 * midnight). Comparing the client's day with the client's day (never with the server's `today`) keeps a skewed device
 * clock from either skipping the call or sending it on every refresh.
 */
export const streakLoginOwed = (held: StreakServerState | null, loginClientDay: string | null, clientDay: string): boolean => (
  held === null || !held.playedToday || loginClientDay !== clientDay
);

const MS_PER_DAY = 86_400_000;
/** Whole UTC days since 1970-01-01 of a `YYYY-MM-DD` day (the strings this file holds are already checked). */
const utcDayIndex = (day: string): number => Math.floor(Date.parse(`${day}T00:00:00Z`) / MS_PER_DAY);

/**
 * Pure (missed-day reset, Zac 2026-12-29): the current streak a held server answer still means on the client's UTC day
 * `clientDay`, when that answer arrived on the client's day `answerClientDay`. The server's read already shows 0 once a
 * full day was missed (mazer_streak_state_build_v1: `last_play_day >= today - 1`), but a held answer from an earlier day
 * would keep yesterday's number on screen (an app left open on the menu over midnight). The same rule as the SQL, moved
 * forward by the days the client clock has run since the answer (client day against client day, so a skewed device
 * clock cannot shift it): the last recorded day is today or yesterday = kept, older = 0. The badge floors 0 to day 1
 * for a signed-in player and the owed login call records today (the next login = 1).
 */
export const streakCurrentOnClientDay = (held: StreakServerState, answerClientDay: string, clientDay: string): number => {
  const elapsed = utcDayIndex(clientDay) - utcDayIndex(answerClientDay);
  if (!(elapsed > 0)) return held.currentStreak;
  if (held.lastPlayDay === null) return 0;
  return utcDayIndex(held.lastPlayDay) >= utcDayIndex(held.today) + elapsed - 1 ? held.currentStreak : 0;
};

export const createLegacyStreakAccountSync = (options: LegacyStreakAccountSyncOptions): LegacyStreakAccountSync => {
  const { userId, transport } = options;
  const scheduler = options.scheduler ?? defaultScheduler;
  const random = options.random ?? Math.random;
  const listeners = new Set<() => void>();
  let state: StreakServerState | null = null;
  let stoppedBy: LegacyStreakAccountSync['stoppedBy'] = null;
  let lastGoodAt = Number.NEGATIVE_INFINITY;
  let backoffMs = 0;
  let timer: unknown = null;
  let disposed = false;
  /** A play is owed to the server (a finish happened and has not been answered yet). */
  let playOwed = false;
  let claiming = false;
  /** The one call chain: every call waits for the one before it. */
  let chain: Promise<unknown> = Promise.resolve();
  let queuedState = false;
  let queuedPlay = false;
  /** False once the login function answered "missing" (SQL not applied): the old state read + play path is used. */
  let loginAvailable = true;
  /** The client's UTC day of the last good login answer (null = none this session). */
  let loginClientDay: string | null = null;
  /** The client's UTC day when the held `state` last took a good answer (null = nothing held). */
  let stateClientDay: string | null = null;
  /** The client's UTC day index the last `noteClientDay` saw (null = not yet called). */
  let notedDayIndex: number | null = null;
  const loginOwed = (): boolean => loginAvailable && streakLoginOwed(state, loginClientDay, streakUtcDay(scheduler.now()));

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // A listener bug must not break the sync.
      }
    }
  };
  const clearTimer = (): void => {
    if (timer !== null) scheduler.clearTimeout(timer);
    timer = null;
  };
  const stop = (reason: NonNullable<LegacyStreakAccountSync['stoppedBy']>): void => {
    stoppedBy = reason;
    clearTimer();
    playOwed = false;
    // No badge after a stop: a held state could be stale (account changed, function rolled back).
    state = null;
    notify();
  };
  const retryLater = (): void => {
    backoffMs = backoffMs === 0 ? STREAK_SYNC_BACKOFF_MIN_MS : Math.min(STREAK_SYNC_BACKOFF_MAX_MS, backoffMs * 2);
    clearTimer();
    timer = scheduler.setTimeout(() => {
      timer = null;
      if (playOwed) void recordPlayInternal();
      else void refreshInternal(true);
    }, Math.round(backoffMs * (0.75 + (0.5 * random()))));
  };
  const active = (): boolean => !disposed && stoppedBy === null;

  /** One call; returns the raw answer (null = failed, already handled; LOGIN_MISSING = fall back to the state read). */
  const call = async (job: Job): Promise<unknown | null | typeof LOGIN_MISSING> => {
    const response = await transport.rpc(RPC_OF[job], { p_expected_user_id: userId });
    if (!active()) return null;
    if (response.error) {
      const failure = classifyLegacyAccountSyncError(response.error);
      if (job === 'login' && failure === 'unavailable') {
        // The login SQL is not applied (or was rolled back): not a stop, the state read answers instead.
        loginAvailable = false;
        setLegacyStreakLoginLive(false);
        return LOGIN_MISSING;
      }
      if (failure === 'retry') {
        if (job !== 'claim') retryLater();
      } else {
        stop(failure);
      }
      return null;
    }
    const parsed = parseStreakServerState(response.data);
    if (parsed === null) {
      // Not the shape the SQL answers: treat like a transient failure, keep what is held.
      if (job !== 'claim') retryLater();
      return null;
    }
    backoffMs = 0;
    lastGoodAt = scheduler.now();
    if (job === 'login') {
      loginClientDay = streakUtcDay(lastGoodAt);
      setLegacyStreakLoginLive(true);
    }
    const merged = mergeStreakServerState(state, parsed);
    const changed = JSON.stringify(merged) !== JSON.stringify(state);
    state = merged;
    stateClientDay = streakUtcDay(lastGoodAt);
    if (changed) notify();
    return response.data;
  };

  const enqueue = <T>(run: () => Promise<T>): Promise<T> => {
    const next = chain.then(run, run);
    chain = next.catch(() => undefined);
    return next;
  };

  const guarded = async <T>(run: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await run();
    } catch {
      // The transport never throws by contract; anything that does stops the sync quietly rather than loop.
      if (active()) stop('storage');
      return fallback;
    }
  };

  /** `forPlay`: sent for a finish; a missing login function then skips the state read (the play answer carries it). */
  const refreshInternal = (force: boolean, forPlay = false): Promise<void> => {
    if (!active()) return Promise.resolve();
    // A day still to record is never throttled: the first sight of the account each day sends the login call.
    if (!force && !loginOwed() && scheduler.now() - lastGoodAt < STREAK_SYNC_REFRESH_MIN_MS) return Promise.resolve();
    if (queuedState || queuedPlay) return chain.then(() => undefined);
    queuedState = true;
    return enqueue(() => guarded(async () => {
      queuedState = false;
      // A play answer carries the state too: a play queued behind this read makes it redundant.
      if (!active() || (playOwed && queuedPlay)) return;
      if (loginOwed()) {
        const answer = await call('login');
        if (answer !== LOGIN_MISSING || !active() || forPlay) return;
      }
      await call('state');
    }, undefined));
  };

  const recordPlayInternal = (): Promise<void> => {
    if (!active()) return Promise.resolve();
    // Login streak: a finish adds nothing once today's sign-in is recorded; an owed login goes out instead. The play
    // call is only the fallback while the login function is missing.
    if (loginAvailable) {
      if (!loginOwed()) return Promise.resolve();
      // If this very call finds the login function missing, the finish is recorded the old way (no lost play).
      return refreshInternal(true, true).then(() => (loginAvailable || !active() ? undefined : recordPlayInternal()));
    }
    playOwed = true;
    if (queuedPlay) return chain.then(() => undefined);
    queuedPlay = true;
    clearTimer();
    return enqueue(() => guarded(async () => {
      queuedPlay = false;
      if (!active() || !playOwed) return;
      // Cleared before the call: a finish during the call sets it again and queues one more.
      playOwed = false;
      const answer = await call('play');
      if (answer === null && active() && timer !== null) playOwed = true;
    }, undefined));
  };

  const claimInternal = (): Promise<StreakClaimOutcome> => {
    if (!active() || claiming || state === null || !state.claimable) return Promise.resolve('skipped');
    claiming = true;
    notify();
    return enqueue(() => guarded(async (): Promise<StreakClaimOutcome> => {
      try {
        if (!active() || state === null || !state.claimable) return 'skipped';
        const answer = await call('claim');
        if (answer === null) return 'failed';
        return parseStreakClaimStatus(answer) ?? 'failed';
      } finally {
        claiming = false;
        notify();
      }
    }, 'failed' as StreakClaimOutcome));
  };

  return {
    userId,
    get state() { return state; },
    get stoppedBy() { return stoppedBy; },
    get claiming() { return claiming; },
    get loginAvailable() { return loginAvailable; },
    refresh: () => refreshInternal(false),
    recordPlay: recordPlayInternal,
    claim: claimInternal,
    currentStreakNow() {
      if (state === null) return null;
      const clientDay = streakUtcDay(scheduler.now());
      return streakCurrentOnClientDay(state, stateClientDay ?? clientDay, clientDay);
    },
    noteClientDay() {
      const dayIndex = Math.floor(scheduler.now() / MS_PER_DAY);
      if (dayIndex === notedDayIndex) return;
      const first = notedDayIndex === null;
      notedDayIndex = dayIndex;
      // The first sight is already read by the presenter's own refresh; nothing held means that read is still out.
      if (first || state === null || !active()) return;
      // A new client day with the session open: the login is owed (never throttled); before the login SQL, re-read.
      void refreshInternal(true);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    dispose() {
      disposed = true;
      clearTimer();
      listeners.clear();
    }
  };
};

const syncs = new Map<string, LegacyStreakAccountSync>();

/** The account's streak sync for this page, created on first use (`transport` is only called then). */
export const getLegacyStreakAccountSync = (userId: string, transport: () => LegacyAccountSyncTransport): LegacyStreakAccountSync => {
  const existing = syncs.get(userId);
  if (existing) return existing;
  const sync = createLegacyStreakAccountSync({ transport: transport(), userId });
  syncs.set(userId, sync);
  return sync;
};

export const listLegacyStreakAccountSyncs = (): LegacyStreakAccountSync[] => [...syncs.values()];

/** Tests only. */
export const resetLegacyStreakAccountSyncsForTests = (): void => {
  for (const sync of syncs.values()) sync.dispose();
  syncs.clear();
  resetLegacyStreakLoginLiveForTests();
};
