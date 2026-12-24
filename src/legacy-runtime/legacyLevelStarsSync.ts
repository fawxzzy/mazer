/**
 * Star ratings account sync (pick 4 B, Zac 2026-12-18): a signed-in player's best stars per level
 * (`mazer.stars.v1:user:<id>`, legacyLevelStarsStore.ts) are pushed to and pulled from mazer_level_stars_sync_v1
 * (docs/ops/sql-proposals/mazer-level-stars-20261218, a PROPOSAL until Zac's box). One call sends levels this device holds
 * a better record for and answers every level of the account. Guests never reach this file.
 *
 * Merge rule, both sides: the better record wins whole (more stars, then fewer moves, then lower par). So two devices, a
 * re-sent call and a stale answer all converge, and a rating never goes down.
 *
 * Offline-first and quiet: the local record is written first and always wins the screen. A failed call backs off; 28000,
 * 22023 and a function that does not exist yet (PGRST202 / 42883, i.e. before the SQL is applied) stop it for the session
 * and never touch the local record or show anything. So this ships safely before the table exists.
 */
import {
  LEGACY_LEVEL_STARS_SYNC_RPC,
  classifyLegacyAccountSyncError,
  countLegacyAccountSyncBatch,
  type LegacyAccountSyncTransport
} from './legacyAccountSyncTransport';
import { rateLevelRun } from './legacyLevelStars';
import {
  isLevelStarRecordBetter,
  isLevelStarsLevel,
  parseLevelStarRecord,
  type LevelStarRecord,
  type LevelStarsStore
} from './legacyLevelStarsStore';

export const LEVEL_STARS_SYNC_MIN_INTERVAL_MS = 20_000;
export const LEVEL_STARS_SYNC_BACKOFF_MIN_MS = 2_000;
export const LEVEL_STARS_SYNC_BACKOFF_MAX_MS = 300_000;
/** Matches c_max_items in the SQL. */
export const LEVEL_STARS_SYNC_MAX_ITEMS = 200;
/** Batches per sync() before the rest waits for the next window (a huge backlog never floods one session). */
export const LEVEL_STARS_SYNC_MAX_BATCHES = 10;

export interface LevelStarsWireItem {
  readonly level: number;
  readonly stars: number;
  readonly bestMoves: number;
  readonly par: number;
}

/**
 * Pure: the levels in `local` that are better than what the account is known to hold, as wire items (level order).
 * A stored record whose stars do not match the Balanced rule for (bestMoves, par) is never sent: the SQL refuses the WHOLE call
 * with 22023 for one such item, so a single tampered or stale-rule record would otherwise stop the sync for every level.
 */
export const levelStarsAheadOf = (
  local: ReadonlyMap<number, LevelStarRecord>,
  remote: ReadonlyMap<number, LevelStarRecord>
): LevelStarsWireItem[] => [...local.entries()]
  .filter(([level, record]) => rateLevelRun(record.bestMoves, record.par) === record.stars && isLevelStarRecordBetter(record, remote.get(level)))
  .sort(([a], [b]) => a - b)
  .map(([level, r]) => ({ level, stars: r.stars, bestMoves: r.bestMoves, par: r.par }));

/** Pure: the account's levels from an answer `{ levels: [...], total }`, or null when the answer is not that shape. */
export const parseLevelStarsSyncAnswer = (value: unknown): Map<number, LevelStarRecord> | null => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const levels = (value as { levels?: unknown }).levels;
  if (!Array.isArray(levels)) return null;
  const out = new Map<number, LevelStarRecord>();
  for (const item of levels) {
    const level = (item as { level?: unknown } | null)?.level;
    const record = parseLevelStarRecord(item);
    if (isLevelStarsLevel(level) && record) out.set(level, record);
  }
  return out;
};

export interface LevelStarsSyncScheduler {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

export interface LegacyLevelStarsAccountSyncOptions {
  readonly userId: string;
  readonly transport: LegacyAccountSyncTransport;
  /** The account's store (scope `user:<userId>`). */
  readonly store: LevelStarsStore;
  readonly scheduler?: LevelStarsSyncScheduler;
  readonly random?: () => number;
}

export interface LegacyLevelStarsAccountSync {
  readonly userId: string;
  readonly stoppedBy: string | null;
  /** Push the levels this device is ahead on and pull the account's. Never rejects. */
  sync(): Promise<void>;
  /** Ask for a sync (throttled to LEVEL_STARS_SYNC_MIN_INTERVAL_MS). */
  schedule(): void;
  /** Called after a sync raised local records (another device did better). Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

const defaultScheduler: LevelStarsSyncScheduler = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
  now: () => Date.now()
};

export const createLegacyLevelStarsAccountSync = (options: LegacyLevelStarsAccountSyncOptions): LegacyLevelStarsAccountSync => {
  const { userId, transport, store } = options;
  const scheduler = options.scheduler ?? defaultScheduler;
  const random = options.random ?? Math.random;
  const listeners = new Set<() => void>();
  /** What the account is known to hold (from the last answer); empty at first, so the first sync sends everything. */
  let remote = new Map<number, LevelStarRecord>();
  let stoppedBy: string | null = null;
  let timer: unknown = null;
  let lastRunAt = Number.NEGATIVE_INFINITY;
  let backoffMs = 0;
  let running: Promise<void> | null = null;
  let disposed = false;

  const clearTimer = (): void => {
    if (timer !== null) scheduler.clearTimeout(timer);
    timer = null;
  };
  const later = (ms: number): void => {
    clearTimer();
    timer = scheduler.setTimeout(() => {
      timer = null;
      void sync();
    }, Math.max(0, ms));
  };

  const fail = (code: string | undefined, message: string): void => {
    const failure = classifyLegacyAccountSyncError({ ...(code !== undefined ? { code } : {}), message });
    if (failure !== 'retry') {
      stoppedBy = failure;
      clearTimer();
      return;
    }
    backoffMs = backoffMs === 0 ? LEVEL_STARS_SYNC_BACKOFF_MIN_MS : Math.min(LEVEL_STARS_SYNC_BACKOFF_MAX_MS, backoffMs * 2);
    later(Math.round(backoffMs * (0.75 + (0.5 * random()))));
  };

  const attempt = async (): Promise<void> => {
    let raised = false;
    for (let batch = 0; batch < LEVEL_STARS_SYNC_MAX_BATCHES; batch += 1) {
      const ahead = levelStarsAheadOf(store.read(), remote);
      // A pure pull ([]) on the first round when nothing is ahead; afterwards stop once the account has everything.
      if (ahead.length === 0 && batch > 0) break;
      const items = ahead.slice(0, countLegacyAccountSyncBatch(ahead, LEVEL_STARS_SYNC_MAX_ITEMS));
      const response = await transport.rpc(LEGACY_LEVEL_STARS_SYNC_RPC, { p_expected_user_id: userId, p_levels: items });
      if (disposed) return;
      if (response.error) {
        fail(response.error.code, response.error.message);
        return;
      }
      const answer = parseLevelStarsSyncAnswer(response.data);
      if (answer === null) {
        fail(undefined, 'unreadable answer');
        return;
      }
      backoffMs = 0;
      remote = answer;
      if (store.merge(answer.entries()).length > 0) raised = true;
      if (items.length === ahead.length && levelStarsAheadOf(store.read(), remote).length === 0) break;
    }
    // A backlog left over (or a level finished while the call was out): once more, after the window.
    if (levelStarsAheadOf(store.read(), remote).length > 0) later(Math.max(0, lastRunAt + LEVEL_STARS_SYNC_MIN_INTERVAL_MS - scheduler.now()));
    if (raised) {
      for (const listener of [...listeners]) {
        try {
          listener();
        } catch {
          // A listener bug must not break the sync.
        }
      }
    }
  };

  const sync = (): Promise<void> => {
    if (disposed || stoppedBy !== null) return Promise.resolve();
    if (running) return running;
    clearTimer();
    lastRunAt = scheduler.now();
    running = (async () => {
      try {
        await attempt();
      } catch {
        // Storage or transport threw: stop quietly for this session rather than loop.
        stoppedBy = 'storage';
      } finally {
        running = null;
      }
    })();
    return running;
  };

  return {
    userId,
    get stoppedBy() { return stoppedBy; },
    sync,
    schedule() {
      if (disposed || stoppedBy !== null || running || timer !== null) return;
      const wait = lastRunAt + LEVEL_STARS_SYNC_MIN_INTERVAL_MS - scheduler.now();
      later(wait > 0 ? wait : 0);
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

const syncs = new Map<string, LegacyLevelStarsAccountSync>();

/** The account's stars sync for this page, created on first use (`transport` is only called then). */
export const getLegacyLevelStarsAccountSync = (
  userId: string,
  store: LevelStarsStore,
  transport: () => LegacyAccountSyncTransport
): LegacyLevelStarsAccountSync => {
  const existing = syncs.get(userId);
  if (existing) return existing;
  const sync = createLegacyLevelStarsAccountSync({ userId, transport: transport(), store });
  syncs.set(userId, sync);
  return sync;
};

export const listLegacyLevelStarsAccountSyncs = (): LegacyLevelStarsAccountSync[] => [...syncs.values()];

/** Tests only. */
export const resetLegacyLevelStarsAccountSyncsForTests = (): void => {
  for (const sync of syncs.values()) sync.dispose();
  syncs.clear();
};
