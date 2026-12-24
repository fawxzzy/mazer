/**
 * Coin account sync (MAZER-ECON-002, Zac 2026-12-12: the coin balance follows the ACCOUNT). A signed-in player's coins live on
 * the server (mazer_coin_events, one row per coin id, PRIMARY KEY (user_id, event_id)); this module keeps a device copy in
 * step with it through the SAME LegacyCoinStore seam the presenter already calls. Guests never reach this file: their store
 * is the plain device store (legacyCoinStore.ts) and makes no network call.
 *
 * Merge rule (first sign-in on a device, and every later sync): UNION BY COIN ID. A coin id (`L<level>:<seed>:<cell>`) is
 * the server's primary key, so the account balance is the count of distinct ids from every device; pushing an id the
 * account already holds answers `duplicate` and adds nothing (no double count), and every id this device took is queued
 * until the server has answered for it (never lost). The device ledger is copied into the outbox once (`migrated`), so a
 * player who earned coins before sync existed keeps them. Coins folded out of the device ledger tail (more than
 * COIN_LEDGER_MAX on one device, ids no longer known) cannot be pushed by id; they stay as `legacyBase`, shown on that device
 * only (documented limit; coins went live 2026-12-12 at most 30 per level, so the fold needs 400+ coins on one device first).
 *
 * The balance shown while signed in:
 *   - before the first server answer: the device balance (offline first run: same as a guest, nothing hidden);
 *   - after it: server balance + coins still queued (not yet answered) + legacyBase.
 * Every push answer carries the fresh server balance and settles the coins it answered in the same step, so a coin is never
 * counted both on the server and in the queue. `quota` / `invalid` answers drop the coin from the queue (the server refused
 * it for good; the balance settles to the server's); `level_ahead` / `rate_limited` keep it queued for a later retry.
 *
 * Failures are quiet (no red text, no console): offline or a failed call keeps everything local and retries with backoff
 * (2 s doubling to 5 min, plus the browser `online` event). 28000 (account mismatch) and 22023 (payload) stop the sync for
 * this session; a missing function (rolled back) stops it until the next boot. None of them ever clears a local coin.
 *
 * Storage: the sync record `mazer.coins.sync.v1:user:<id>` beside the device ledger `mazer.coins.v1:user:<id>`. A first read
 * that throws keeps the sync record memory-only (never written over), the same guard the device store has (#828).
 */
import { createLegacyCoinStore, parseCoinStoreRecord, resolveCoinStoreKey, type CoinStoreStorage, type LegacyCoinStore } from './legacyCoinStore';
import {
  LEGACY_COIN_STATE_RPC,
  LEGACY_COIN_SYNC_RPC,
  classifyLegacyAccountSyncError,
  countLegacyAccountSyncBatch,
  type LegacyAccountSyncTransport
} from './legacyAccountSyncTransport';

export const COIN_SYNC_KEY_BASE = 'mazer.coins.sync.v1';
export const COIN_SYNC_VERSION = 1;
/** Server limit per push (mazer_coin_sync_v1 rejects more than 100 events). */
export const COIN_SYNC_BATCH_MAX = 100;
/** The server's coin id shape (apply.sql, mazer_coin_sync_v1); an id that fails it is never sent. */
export const COIN_SYNC_ID_PATTERN = /^L[1-9][0-9]{0,11}:(0|[1-9][0-9]{0,9}):(0|[1-9][0-9]{0,6})$/;
export const COIN_SYNC_FIRST_LEVEL = 2;
export const COIN_SYNC_BACKOFF_MIN_MS = 2_000;
export const COIN_SYNC_BACKOFF_MAX_MS = 300_000;
/** A bank waits this long so a run of pickups goes up in one push. */
export const COIN_SYNC_DEBOUNCE_MS = 1_500;

export const resolveCoinSyncKey = (scope: string): string => `${COIN_SYNC_KEY_BASE}:${scope}`;

export interface CoinSyncPending {
  readonly id: string;
  readonly level: number;
}

export interface CoinSyncServerState {
  readonly balance: number;
  readonly levels: Readonly<Record<string, number>>;
}

export interface CoinSyncRecord {
  readonly v: typeof COIN_SYNC_VERSION;
  /** True once this device's ledger was copied into the outbox (done once per account per device). */
  readonly migrated: boolean;
  /** The last server answer, or null before the first one. */
  readonly server: CoinSyncServerState | null;
  /** Coins this device took that the server has not answered for yet, oldest first. */
  readonly outbox: readonly CoinSyncPending[];
  /** Device coins folded out of the ledger before migration (no id left to push); shown on this device only. */
  readonly legacyBase: number;
}

export const EMPTY_COIN_SYNC_RECORD: CoinSyncRecord = Object.freeze({
  v: COIN_SYNC_VERSION,
  migrated: false,
  server: null,
  outbox: Object.freeze([]),
  legacyBase: 0
});

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

const parseLevels = (value: unknown): Record<string, number> => {
  const levels: Record<string, number> = {};
  if (!isObject(value)) return levels;
  for (const [key, count] of Object.entries(value)) {
    if (/^[0-9]{1,12}$/.test(key) && isCount(count)) levels[String(Number(key))] = count;
  }
  return levels;
};

/** Pure: parses a server balance answer (`{balance, levels}`), or null when it is not one. */
export const parseCoinServerState = (value: unknown): CoinSyncServerState | null => {
  if (!isObject(value)) return null;
  const balance = typeof value.balance === 'string' && /^[0-9]{1,15}$/.test(value.balance) ? Number(value.balance) : value.balance;
  if (!isCount(balance)) return null;
  return { balance, levels: parseLevels(value.levels) };
};

/** Parses the stored sync record. Never throws; anything unreadable reads as empty (the device ledger is the backstop). */
export const parseCoinSyncRecord = (raw: string | null | undefined): CoinSyncRecord => {
  if (typeof raw !== 'string' || raw.length === 0) return EMPTY_COIN_SYNC_RECORD;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return EMPTY_COIN_SYNC_RECORD;
  }
  if (!isObject(value) || value.v !== COIN_SYNC_VERSION) return EMPTY_COIN_SYNC_RECORD;
  const outbox: CoinSyncPending[] = [];
  const seen = new Set<string>();
  for (const entry of Array.isArray(value.outbox) ? value.outbox as unknown[] : []) {
    if (!isObject(entry) || typeof entry.id !== 'string' || seen.has(entry.id) || !isCount(entry.level)) continue;
    seen.add(entry.id);
    outbox.push({ id: entry.id, level: entry.level });
  }
  return {
    v: COIN_SYNC_VERSION,
    migrated: value.migrated === true,
    server: parseCoinServerState(value.server),
    outbox,
    legacyBase: isCount(value.legacyBase) ? value.legacyBase : 0
  };
};

/** True when the server would accept this id (shape and first coin level). */
export const isSyncableCoinId = (id: string): boolean => {
  if (!COIN_SYNC_ID_PATTERN.test(id)) return false;
  return Number(id.slice(1, id.indexOf(':'))) >= COIN_SYNC_FIRST_LEVEL;
};

/**
 * Pure, the merge rule's first half: copy a device ledger into the outbox once. Every ledger id joins the queue (the server
 * dedupes by id, so an id the account already holds costs nothing); `base` (coins folded out of the ledger, ids lost) becomes
 * legacyBase. Ids the server would refuse as invalid are left out of the queue but stay in the device ledger.
 */
export const migrateDeviceLedger = (record: CoinSyncRecord, deviceRaw: string | null): CoinSyncRecord => {
  if (record.migrated) return record;
  const device = parseCoinStoreRecord(deviceRaw);
  const queued = new Set(record.outbox.map((p) => p.id));
  const outbox = [...record.outbox];
  for (const event of device.ledger) {
    if (queued.has(event.id) || !isSyncableCoinId(event.id)) continue;
    queued.add(event.id);
    outbox.push({ id: event.id, level: event.level });
  }
  return { ...record, migrated: true, outbox, legacyBase: record.legacyBase + device.base };
};

/** Pure: the balance a signed-in player sees. */
export const resolveAccountCoinBalance = (record: CoinSyncRecord, deviceBalance: number): number => {
  if (record.server === null) return deviceBalance;
  return record.server.balance + record.outbox.length + record.legacyBase;
};

/** Pure: coins taken on a level, the larger of this device's count and the account's (server + still queued here). */
export const resolveAccountLevelCount = (record: CoinSyncRecord, deviceCount: number, level: number): number => {
  const key = String(Math.floor(level));
  const queued = record.outbox.reduce((n, p) => n + (String(p.level) === key ? 1 : 0), 0);
  const account = (record.server?.levels[key] ?? 0) + queued;
  return Math.max(deviceCount, account);
};

export type CoinPushStatus = 'applied' | 'duplicate' | 'quota' | 'level_ahead' | 'rate_limited' | 'invalid';

/** Statuses that settle a coin (drop it from the queue). The rest stay queued for a retry. */
const SETTLED: ReadonlySet<string> = new Set(['applied', 'duplicate', 'quota', 'invalid']);

/**
 * Pure, the merge rule's second half: apply one push answer to the record. Results are positional (same order as the batch;
 * an invalid entry carries no id). The fresh server balance replaces the cached one in the same step that settles the
 * answered coins, so nothing is counted twice. Levels merge by max (an answer only carries the levels it touched).
 * Returns null when the answer is not usable (the caller keeps the record and retries).
 */
export const applyCoinPushAnswer = (record: CoinSyncRecord, batch: readonly CoinSyncPending[], answer: unknown): CoinSyncRecord | null => {
  const state = parseCoinServerState(answer);
  if (state === null || !isObject(answer) || !Array.isArray(answer.results) || answer.results.length !== batch.length) return null;
  const settled = new Set<string>();
  batch.forEach((pending, index) => {
    const result = (answer.results as unknown[])[index];
    const status = isObject(result) && typeof result.status === 'string' ? result.status : '';
    if (SETTLED.has(status)) settled.add(pending.id);
  });
  const levels: Record<string, number> = { ...(record.server?.levels ?? {}) };
  for (const [key, count] of Object.entries(state.levels)) levels[key] = Math.max(levels[key] ?? 0, count);
  return {
    ...record,
    server: { balance: state.balance, levels },
    outbox: record.outbox.filter((p) => !settled.has(p.id))
  };
};

/** Pure: apply a full state pull (`mazer_coin_state_v1`): the server's levels are complete, so they replace the cache. */
export const applyCoinStateAnswer = (record: CoinSyncRecord, answer: unknown): CoinSyncRecord | null => {
  const state = parseCoinServerState(answer);
  return state === null ? null : { ...record, server: state };
};

// ---------------------------------------------------------------------------------------------------------------------
// The driver: one per signed-in account per page, so the per-maze store the presenter builds shares the queue and the
// server answer instead of starting over.

export interface CoinSyncScheduler {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface LegacyCoinAccountSyncOptions {
  readonly userId: string;
  readonly storage: CoinStoreStorage | null;
  readonly transport: LegacyAccountSyncTransport;
  readonly scheduler?: CoinSyncScheduler;
  /** 0..1 jitter source for the backoff; injected for tests. */
  readonly random?: () => number;
  /** Wall clock in ms; injected for tests. */
  readonly now?: () => number;
}

export type CoinSyncPhase = 'idle' | 'syncing' | 'backoff' | 'stopped';

export interface LegacyCoinAccountSync {
  readonly userId: string;
  readonly scope: string;
  record(): CoinSyncRecord;
  /** False when the sync record could not be read (memory only, never written). */
  readonly persisted: boolean;
  readonly phase: CoinSyncPhase;
  /** Why the sync stopped, when it did (`account`, `payload`, `unavailable`). */
  readonly stoppedBy: string | null;
  /** A coin was banked on the device: queue it and push soon. */
  noteBanked(id: string, level: number): void;
  /** Push the queue, then pull the state. Resolves when the attempt ends; never rejects. */
  sync(): Promise<void>;
  /** Push soon (debounced). */
  schedule(delayMs?: number): void;
  /** Sync now when coins are queued or the last attempt is older than `minIntervalMs` (a maze install asks this). */
  refresh(minIntervalMs: number): void;
  dispose(): void;
}

const defaultScheduler: CoinSyncScheduler = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>)
};

export const createLegacyCoinAccountSync = (options: LegacyCoinAccountSyncOptions): LegacyCoinAccountSync => {
  const { userId, storage, transport } = options;
  const scheduler = options.scheduler ?? defaultScheduler;
  const random = options.random ?? Math.random;
  const now = options.now ?? (() => Date.now());
  const scope = `user:${userId}`;
  const key = resolveCoinSyncKey(scope);
  let lastAttemptAt = Number.NEGATIVE_INFINITY;
  let readOk = storage !== null;
  let record: CoinSyncRecord = EMPTY_COIN_SYNC_RECORD;
  if (storage !== null) {
    try {
      record = parseCoinSyncRecord(storage.getItem(key));
      // First read on this device: fold the device ledger into the queue. A device read that throws leaves `migrated`
      // false so a later boot (storage readable again) still copies it; nothing is ever marked done without the read.
      if (!record.migrated) record = migrateDeviceLedger(record, storage.getItem(resolveCoinStoreKey(scope)));
    } catch {
      readOk = false;
    }
  }
  let phase: CoinSyncPhase = 'idle';
  let stoppedBy: string | null = null;
  let timer: unknown = null;
  let backoffMs = 0;
  let running: Promise<void> | null = null;
  let again = false;
  let disposed = false;

  const save = (): void => {
    if (storage === null || !readOk) return;
    try {
      storage.setItem(key, JSON.stringify(record));
    } catch {
      // Full or failing storage: the record stays in memory for this session; the device ledger still holds every coin.
    }
  };
  if (readOk && record !== EMPTY_COIN_SYNC_RECORD) save();

  const clearTimer = (): void => {
    if (timer !== null) scheduler.clearTimeout(timer);
    timer = null;
  };

  const schedule = (delayMs = COIN_SYNC_DEBOUNCE_MS): void => {
    if (disposed || phase === 'stopped') return;
    clearTimer();
    timer = scheduler.setTimeout(() => {
      timer = null;
      void sync();
    }, Math.max(0, delayMs));
  };

  const fail = (code: string | undefined, message: string): void => {
    const failure = classifyLegacyAccountSyncError({ ...(code !== undefined ? { code } : {}), message });
    if (failure !== 'retry') {
      phase = 'stopped';
      stoppedBy = failure;
      clearTimer();
      return;
    }
    backoffMs = backoffMs === 0 ? COIN_SYNC_BACKOFF_MIN_MS : Math.min(COIN_SYNC_BACKOFF_MAX_MS, backoffMs * 2);
    phase = 'backoff';
    schedule(Math.round(backoffMs * (0.75 + (0.5 * random()))));
  };

  const attempt = async (): Promise<void> => {
    phase = 'syncing';
    // Push the queue in server-sized batches. A batch whose coins all stay queued (level_ahead / rate_limited) ends the
    // pushes for this attempt so a stuck coin cannot loop.
    let stuck = new Set<string>();
    for (;;) {
      const open = record.outbox.filter((p) => !stuck.has(p.id));
      const batch = open.slice(0, countLegacyAccountSyncBatch(open.map((p) => ({ id: p.id })), COIN_SYNC_BATCH_MAX));
      if (batch.length === 0) break;
      const response = await transport.rpc(LEGACY_COIN_SYNC_RPC, {
        p_expected_user_id: userId,
        p_events: batch.map((p) => ({ id: p.id }))
      });
      if (disposed) return;
      if (response.error) return fail(response.error.code, response.error.message);
      const next = applyCoinPushAnswer(record, batch, response.data);
      if (next === null) return fail(undefined, 'unreadable answer');
      record = next;
      save();
      const left = new Set(record.outbox.map((p) => p.id));
      const kept = batch.filter((p) => left.has(p.id));
      if (kept.length === batch.length) break;
      stuck = new Set([...stuck, ...kept.map((p) => p.id)]);
    }
    // Pull the full state (other devices' coins, every level). Coins still queued here are not on the server, so the
    // shown balance (server + queued) stays a union.
    const response = await transport.rpc(LEGACY_COIN_STATE_RPC, { p_expected_user_id: userId });
    if (disposed) return;
    if (response.error) return fail(response.error.code, response.error.message);
    const next = applyCoinStateAnswer(record, response.data);
    if (next === null) return fail(undefined, 'unreadable answer');
    record = next;
    save();
    backoffMs = 0;
    phase = 'idle';
    // Coins answered level_ahead / rate_limited wait for the progression outbox or the next day: retry slowly.
    if (record.outbox.length > 0) schedule(COIN_SYNC_BACKOFF_MAX_MS);
  };

  const sync = (): Promise<void> => {
    if (disposed || phase === 'stopped') return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    clearTimer();
    lastAttemptAt = now();
    running = (async () => {
      try {
        do {
          again = false;
          await attempt();
        } while (again && !disposed && phase === 'idle');
      } catch {
        // The transport never throws; a bug here must still never reach play.
        phase = 'backoff';
      } finally {
        running = null;
      }
    })();
    return running;
  };

  return {
    userId,
    scope,
    record: () => record,
    get persisted() { return readOk; },
    get phase() { return phase; },
    get stoppedBy() { return stoppedBy; },
    noteBanked(id, level) {
      if (!isSyncableCoinId(id) || record.outbox.some((p) => p.id === id)) return;
      record = { ...record, outbox: [...record.outbox, { id, level: Math.max(0, Math.floor(level)) }] };
      save();
      schedule();
    },
    sync,
    schedule,
    refresh(minIntervalMs) {
      // A sync already running covers this ask; a timed retry must not be cut short by a maze install.
      if (running !== null || phase === 'backoff') return;
      if (record.outbox.length > 0 || record.server === null || now() - lastAttemptAt >= minIntervalMs) void sync();
    },
    dispose() {
      disposed = true;
      clearTimer();
    }
  };
};

/**
 * The account store: the device store (`mazer.coins.v1:user:<id>`, still the local ledger and the pickup guard) with the
 * balance and the per-level count read through the account sync. Same interface, so legacyCoinRun.ts does not change.
 */
export const createLegacyAccountCoinStore = (sync: LegacyCoinAccountSync, storage: CoinStoreStorage | null): LegacyCoinStore => {
  const device = createLegacyCoinStore({ storage, scope: sync.scope });
  return {
    storageKey: device.storageKey,
    get persisted() { return device.persisted; },
    balance: () => resolveAccountCoinBalance(sync.record(), device.balance()),
    isBanked: (id) => device.isBanked(id),
    levelCount: (level) => resolveAccountLevelCount(sync.record(), device.levelCount(level), level),
    bank: (id, level, amount = 1) => {
      const banked = device.bank(id, level, amount);
      if (banked) sync.noteBanked(id, level);
      return banked;
    }
  };
};

/**
 * Pure-ish, guest coins on progression adoption (Zac's recommended pick 2026-12-12: guest coins move to the account when
 * the guest's progress becomes the account's). Copies every guest ledger event the account device ledger lacks into it
 * (union by id), then empties the guest record ONLY after that write succeeded, so a failure leaves the coins on the guest
 * side instead of nowhere. The account sync picks the moved ids up through its one-time migration or noteBanked.
 * Returns the coins moved (empty when there was nothing to move or a write failed); the caller queues them for the server.
 */
export const moveLegacyGuestCoinsToAccount = (storage: CoinStoreStorage | null, userScope: string): CoinSyncPending[] => {
  if (storage === null || !userScope.startsWith('user:')) return [];
  try {
    const guestKey = resolveCoinStoreKey('guest');
    const guestRaw = storage.getItem(guestKey);
    const guest = parseCoinStoreRecord(guestRaw);
    if (guest.ledger.length === 0 && guest.base === 0) return [];
    const account = createLegacyCoinStore({ storage, scope: userScope });
    if (!account.persisted) return [];
    const moved: CoinSyncPending[] = [];
    for (const event of guest.ledger) {
      if (account.bank(event.id, event.level, event.amount)) moved.push({ id: event.id, level: event.level });
    }
    if (!account.persisted) return [];
    // Folded guest coins (ids lost) cannot move by id; the guest record keeps them so they are never destroyed.
    if (guest.base === 0) storage.setItem(guestKey, JSON.stringify({ v: 1, base: 0, ledger: [], levels: {}, seq: guest.seq }));
    return moved;
  } catch {
    return [];
  }
};

// ---------------------------------------------------------------------------------------------------------------------
// Page registry: one coin sync per signed-in account (the presenter builds a new store per maze; they all share it).

const coinSyncs = new Map<string, LegacyCoinAccountSync>();

/** The account's coin sync for this page, created on first use. `transport` is only called when a sync is created. */
export const getLegacyCoinAccountSync = (
  userId: string,
  storage: CoinStoreStorage | null,
  transport: () => LegacyAccountSyncTransport
): LegacyCoinAccountSync => {
  const existing = coinSyncs.get(userId);
  if (existing) return existing;
  const sync = createLegacyCoinAccountSync({ userId, storage, transport: transport() });
  coinSyncs.set(userId, sync);
  return sync;
};

/** The account's coin sync when one already runs on this page, else null. Never creates one (no storage, no transport). */
export const findLegacyCoinAccountSync = (userId: string): LegacyCoinAccountSync | null => coinSyncs.get(userId) ?? null;

/** Every live coin sync (the `online` listener nudges them all). */
export const listLegacyCoinAccountSyncs = (): LegacyCoinAccountSync[] => [...coinSyncs.values()];

/** Tests only: forget every coin sync. */
export const resetLegacyCoinAccountSyncsForTests = (): void => {
  for (const sync of coinSyncs.values()) sync.dispose();
  coinSyncs.clear();
};

/**
 * Guest progress adopted by the account (legacyRemoteProgression.ts bootstrap): move the guest coins into the account's device
 * ledger and queue them. A live sync queues them in memory; otherwise a sync record that already migrated gets them appended
 * (one that has not migrated yet copies the whole ledger on its first read anyway).
 */
export const adoptLegacyGuestCoins = (storage: CoinStoreStorage | null, userId: string): number => {
  const scope = `user:${userId}`;
  const moved = moveLegacyGuestCoinsToAccount(storage, scope);
  if (moved.length === 0 || storage === null) return moved.length;
  const live = coinSyncs.get(userId);
  if (live) {
    for (const coin of moved) live.noteBanked(coin.id, coin.level);
    return moved.length;
  }
  try {
    const key = resolveCoinSyncKey(scope);
    const raw = storage.getItem(key);
    const record = parseCoinSyncRecord(raw);
    if (record.migrated) {
      const queued = new Set(record.outbox.map((p) => p.id));
      const outbox = [...record.outbox, ...moved.filter((p) => !queued.has(p.id) && isSyncableCoinId(p.id))];
      storage.setItem(key, JSON.stringify({ ...record, outbox }));
    }
  } catch {
    // The coins are in the account's device ledger either way; only this failed write after a migration leaves them out of
    // the queue (storage that just accepted the ledger write rarely fails the next one).
  }
  return moved.length;
};