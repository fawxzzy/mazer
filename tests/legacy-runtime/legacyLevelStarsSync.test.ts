// Star ratings store + account sync (pick 4 B, 2026-12-18). Store: one record per level per account scope, the better
// record wins whole, storage failures are quiet. Sync: pushes the levels this device is ahead on, pulls the account's,
// batches of 200, backs off on a retryable error and stops for the session on 28000 / 22023 / a missing function.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { threeStarLimit, twoStarLimit } from '../../src/legacy-runtime/legacyLevelStars';
import { resolveLegacyLevelStarsAccountSync, setLegacyAccountSyncTransportFactoryForTests } from '../../src/legacy-runtime/legacyAccountSync';
import {
  LEGACY_LEVEL_STARS_SYNC_RPC,
  type LegacyAccountSyncRpcResult,
  type LegacyAccountSyncTransport
} from '../../src/legacy-runtime/legacyAccountSyncTransport';
import {
  createLevelStarsStore,
  isLevelStarRecordBetter,
  levelStarsStorageKey,
  mergeLevelStarsMaps,
  moveGuestLevelStarsToAccount,
  parseLevelStarsMap,
  serializeLevelStarsMap,
  totalLevelStars,
  type LevelStarRecord
} from '../../src/legacy-runtime/legacyLevelStarsStore';
import {
  LEVEL_STARS_SYNC_BACKOFF_MIN_MS,
  LEVEL_STARS_SYNC_MAX_ITEMS,
  createLegacyLevelStarsAccountSync,
  levelStarsAheadOf,
  parseLevelStarsSyncAnswer,
  resetLegacyLevelStarsAccountSyncsForTests,
  type LevelStarsSyncScheduler
} from '../../src/legacy-runtime/legacyLevelStarsSync';

const memoryStorage = () => {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); }
  };
};

const rec = (stars: 1 | 2 | 3, bestMoves: number, par: number): LevelStarRecord => ({ stars, bestMoves, par });

const fakeScheduler = (): LevelStarsSyncScheduler & { fire(): void; pending(): number; lastDelay(): number } => {
  let now = 1_000_000;
  const timers = new Map<number, { at: number; ms: number; callback: () => void }>();
  let id = 0;
  let last = -1;
  return {
    clearTimeout: (handle) => { timers.delete(handle as number); },
    fire: () => {
      const due = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) return;
      timers.delete(due[0]);
      if (due[1].at > now) now = due[1].at;
      due[1].callback();
    },
    now: () => now,
    pending: () => timers.size,
    lastDelay: () => last,
    setTimeout: (callback, ms) => { id += 1; last = ms; timers.set(id, { at: now + ms, ms, callback }); return id; }
  };
};

/** A fake server holding the account's records under the same merge rule as the SQL. */
const fakeServer = (userId: string) => {
  const rows = new Map<number, LevelStarRecord>();
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  let failWith: { code?: string; message: string } | null = null;
  const transport: LegacyAccountSyncTransport = {
    rpc: async (name, args): Promise<LegacyAccountSyncRpcResult> => {
      calls.push({ name, args: args as Record<string, unknown> });
      if (failWith) return { data: null, error: failWith };
      if (args.p_expected_user_id !== userId) return { data: null, error: { code: '28000', message: 'account mismatch' } };
      const items = args.p_levels as { level: number; stars: 1 | 2 | 3; bestMoves: number; par: number }[];
      if (items.length > LEVEL_STARS_SYNC_MAX_ITEMS) return { data: null, error: { code: '22023', message: 'too many items' } };
      for (const item of items) {
        const r = rec(item.stars, item.bestMoves, item.par);
        if (isLevelStarRecordBetter(r, rows.get(item.level))) rows.set(item.level, r);
      }
      const levels = [...rows.entries()].sort(([a], [b]) => a - b).map(([level, r]) => ({ level, ...r }));
      return { data: { levels, total: totalLevelStars(rows) }, error: null };
    }
  };
  return { rows, calls, transport, fail: (error: { code?: string; message: string } | null) => { failWith = error; } };
};

afterEach(() => {
  resetLegacyLevelStarsAccountSyncsForTests();
  setLegacyAccountSyncTransportFactoryForTests(null);
});

describe('stars store', () => {
  it('the better record wins whole: more stars, then fewer moves, then the lower par', () => {
    expect(isLevelStarRecordBetter(rec(2, 40, 20), rec(1, 10, 10))).toBe(true);
    expect(isLevelStarRecordBetter(rec(3, 21, 20), rec(3, 22, 20))).toBe(true);
    expect(isLevelStarRecordBetter(rec(3, 21, 19), rec(3, 21, 20))).toBe(true);
    expect(isLevelStarRecordBetter(rec(3, 21, 20), rec(3, 21, 20))).toBe(false);
    expect(isLevelStarRecordBetter(rec(1, 5, 5), null)).toBe(true);
    const { map, changed } = mergeLevelStarsMaps(new Map([[4, rec(3, 21, 20)]]), [[4, rec(2, 10, 9)], [5, rec(1, 50, 20)]]);
    expect(map.get(4)).toEqual(rec(3, 21, 20));
    expect(changed).toEqual([5]);
  });

  it('per account scope, round-trips, drops bad entries, and a rating never goes down', () => {
    const storage = memoryStorage();
    const a = createLevelStarsStore(storage, 'user:a');
    const guest = createLevelStarsStore(storage, 'guest');
    expect(a.merge([[3, rec(2, 30, 20)]])).toEqual([3]);
    expect(a.merge([[3, rec(1, 10, 10)]])).toEqual([]);
    expect(guest.read().size).toBe(0);
    expect(storage.data.has(levelStarsStorageKey('user:a'))).toBe(true);
    expect(a.read().get(3)).toEqual(rec(2, 30, 20));
    const text = serializeLevelStarsMap(new Map([[2, rec(3, 7, 7)], [1, rec(1, 30, 7)]]));
    expect(text).toBe('{"v":1,"levels":{"1":{"stars":1,"bestMoves":30,"par":7},"2":{"stars":3,"bestMoves":7,"par":7}}}');
    expect(parseLevelStarsMap('{"v":1,"levels":{"0":{"stars":1,"bestMoves":1,"par":1},"9":{"stars":4,"bestMoves":1,"par":1},"8":{"stars":2,"bestMoves":3,"par":2}}}'))
      .toEqual(new Map([[8, rec(2, 3, 2)]]));
    expect(parseLevelStarsMap('not json').size).toBe(0);
  });

  it('a blocked or full storage is quiet: no throw, no stars', () => {
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
    const store = createLevelStarsStore(broken, 'guest');
    expect(store.read().size).toBe(0);
    expect(store.merge([[1, rec(3, 5, 5)]])).toEqual([]);
    expect(createLevelStarsStore(null, 'guest').merge([[1, rec(3, 5, 5)]])).toEqual([]);
  });
});

describe('sign-in: guest stars move to the account (Zac 2026-12-18)', () => {
  const USER = 'user:abc';
  const seed = (storage: ReturnType<typeof memoryStorage>, scope: string, entries: [number, LevelStarRecord][]) => {
    storage.data.set(levelStarsStorageKey(scope), serializeLevelStarsMap(new Map(entries)));
  };

  it('keeps the best per level and never lowers an account star; the guest slot ends empty', () => {
    const storage = memoryStorage();
    seed(storage, 'guest', [[1, rec(3, 10, 10)], [2, rec(1, 50, 20)], [3, rec(2, 30, 20)], [4, rec(3, 21, 20)]]);
    seed(storage, USER, [[2, rec(3, 20, 20)], [3, rec(2, 30, 20)], [4, rec(3, 22, 20)], [9, rec(1, 9, 3)]]);
    expect(moveGuestLevelStarsToAccount(storage, USER)).toEqual([1, 4]);
    const account = createLevelStarsStore(storage, USER).read();
    expect(account.get(1)).toEqual(rec(3, 10, 10));
    expect(account.get(2)).toEqual(rec(3, 20, 20));
    expect(account.get(3)).toEqual(rec(2, 30, 20));
    expect(account.get(4)).toEqual(rec(3, 21, 20));
    expect(account.get(9)).toEqual(rec(1, 9, 3));
    expect(totalLevelStars(account)).toBe(3 + 3 + 2 + 3 + 1);
    expect(createLevelStarsStore(storage, 'guest').read().size).toBe(0);
  });

  it('is idempotent: a second run moves nothing and changes nothing', () => {
    const storage = memoryStorage();
    seed(storage, 'guest', [[5, rec(2, 12, 10)]]);
    expect(moveGuestLevelStarsToAccount(storage, USER)).toEqual([5]);
    const after = storage.data.get(levelStarsStorageKey(USER));
    expect(moveGuestLevelStarsToAccount(storage, USER)).toEqual([]);
    expect(storage.data.get(levelStarsStorageKey(USER))).toBe(after);
  });

  it('a guest worse than the account changes the account not at all, and the guest slot is still emptied', () => {
    const storage = memoryStorage();
    seed(storage, 'guest', [[7, rec(1, 90, 20)]]);
    seed(storage, USER, [[7, rec(3, 21, 20)]]);
    const before = storage.data.get(levelStarsStorageKey(USER));
    expect(moveGuestLevelStarsToAccount(storage, USER)).toEqual([]);
    expect(storage.data.get(levelStarsStorageKey(USER))).toBe(before);
    expect(createLevelStarsStore(storage, 'guest').read().size).toBe(0);
  });

  it('a failed account write keeps the stars on the guest side, never nowhere', () => {
    const storage = memoryStorage();
    seed(storage, 'guest', [[1, rec(3, 10, 10)]]);
    const guestText = storage.data.get(levelStarsStorageKey('guest'));
    const full = { getItem: storage.getItem, setItem: (key: string) => { throw new Error(`full ${key}`); } };
    expect(moveGuestLevelStarsToAccount(full, USER)).toEqual([]);
    expect(storage.data.get(levelStarsStorageKey('guest'))).toBe(guestText);
    // A write that silently does not stick is treated the same way.
    const swallow = { getItem: storage.getItem, setItem: () => undefined };
    expect(moveGuestLevelStarsToAccount(swallow, USER)).toEqual([]);
    expect(storage.data.get(levelStarsStorageKey('guest'))).toBe(guestText);
  });

  it('a dropped write that would only improve an existing account level keeps the guest stars (same size, different value)', () => {
    const storage = memoryStorage();
    seed(storage, USER, [[1, rec(1, 20, 10)]]);
    seed(storage, 'guest', [[1, rec(3, 10, 10)]]);
    const guestText = storage.data.get(levelStarsStorageKey('guest'));
    const swallow = { getItem: storage.getItem, setItem: () => undefined };
    expect(moveGuestLevelStarsToAccount(swallow, USER)).toEqual([]);
    expect(storage.data.get(levelStarsStorageKey('guest'))).toBe(guestText);
    // A write that sticks still moves it.
    expect(moveGuestLevelStarsToAccount(storage, USER)).toEqual([1]);
    expect(createLevelStarsStore(storage, USER).read().get(1)).toEqual(rec(3, 10, 10));
  });

  it('moves nothing for a guest scope, a bare user prefix, no storage, or an empty guest record', () => {
    const storage = memoryStorage();
    seed(storage, 'guest', [[1, rec(3, 10, 10)]]);
    expect(moveGuestLevelStarsToAccount(storage, 'guest')).toEqual([]);
    expect(moveGuestLevelStarsToAccount(storage, 'user:')).toEqual([]);
    expect(moveGuestLevelStarsToAccount(null, USER)).toEqual([]);
    expect(createLevelStarsStore(storage, 'guest').read().size).toBe(1);
    expect(moveGuestLevelStarsToAccount(memoryStorage(), USER)).toEqual([]);
  });

  it('after the move the sync pushes the moved levels to the account', async () => {
    const storage = memoryStorage();
    seed(storage, 'guest', [[2, rec(3, 10, 10)], [6, rec(2, 15, 10)]]);
    moveGuestLevelStarsToAccount(storage, USER);
    const server = fakeServer('abc');
    const sync = createLegacyLevelStarsAccountSync({ userId: 'abc', transport: server.transport, store: createLevelStarsStore(storage, USER), scheduler: fakeScheduler() });
    await sync.sync();
    expect([...server.rows.keys()]).toEqual([2, 6]);
  });
});

describe('stars sync', () => {
  it('pure helpers: only levels ahead of the account, in level order; answers read leniently', () => {
    const local = new Map([[9, rec(3, 10, 10)], [2, rec(2, 30, 20)], [5, rec(1, 40, 10)]]);
    const remote = new Map([[2, rec(3, 21, 20)], [5, rec(1, 40, 10)]]);
    expect(levelStarsAheadOf(local, remote)).toEqual([{ level: 9, stars: 3, bestMoves: 10, par: 10 }]);
    expect(parseLevelStarsSyncAnswer(null)).toBeNull();
    expect(parseLevelStarsSyncAnswer({ levels: 'x' })).toBeNull();
    expect(parseLevelStarsSyncAnswer({ levels: [{ level: 1, stars: 2, bestMoves: 5, par: 4 }, { level: 0, stars: 2, bestMoves: 5, par: 4 }] }))
      .toEqual(new Map([[1, rec(2, 5, 4)]]));
  });

  it('never sends a record whose stars break the Balanced rule (the SQL would refuse the whole batch with 22023)', async () => {
    // 3 stars claimed for 30 moves on par 10 (Balanced says 1): one tampered record must not poison the valid ones.
    const local = new Map([[2, rec(2, 14, 10)], [4, rec(3, 30, 10)], [6, rec(1, 40, 10)]]);
    expect(levelStarsAheadOf(local, new Map())).toEqual([
      { level: 2, stars: 2, bestMoves: 14, par: 10 },
      { level: 6, stars: 1, bestMoves: 40, par: 10 }
    ]);
    const server = fakeServer('u1');
    const storage = memoryStorage();
    storage.setItem(levelStarsStorageKey('user:u1'), serializeLevelStarsMap(local));
    const store = createLevelStarsStore(storage, 'user:u1');
    const scheduler = fakeScheduler();
    const sync = createLegacyLevelStarsAccountSync({ userId: 'u1', transport: server.transport, store, scheduler });
    await sync.sync();
    expect(server.calls).toHaveLength(1);
    expect((server.calls[0]!.args.p_levels as { level: number }[]).map((i) => i.level)).toEqual([2, 6]);
    expect([...server.rows.keys()].sort()).toEqual([2, 6]);
    expect(scheduler.pending()).toBe(0);
  });

  it('pushes what is ahead, pulls what another device did better, and both sides converge', async () => {
    const server = fakeServer('u1');
    server.rows.set(7, rec(3, 12, 12));
    const store = createLevelStarsStore(memoryStorage(), 'user:u1');
    store.merge([[3, rec(2, 30, 20)], [7, rec(1, 40, 12)]]);
    const sync = createLegacyLevelStarsAccountSync({ userId: 'u1', transport: server.transport, store, scheduler: fakeScheduler() });
    let raised = 0;
    sync.subscribe(() => { raised += 1; });
    await sync.sync();
    expect(server.calls[0]!.name).toBe(LEGACY_LEVEL_STARS_SYNC_RPC);
    expect(server.calls[0]!.args.p_levels).toEqual([
      { level: 3, stars: 2, bestMoves: 30, par: 20 },
      { level: 7, stars: 1, bestMoves: 40, par: 12 }
    ]);
    expect(server.rows.get(3)).toEqual(rec(2, 30, 20));
    expect(server.rows.get(7)).toEqual(rec(3, 12, 12));
    expect(store.read().get(7)).toEqual(rec(3, 12, 12));
    expect(raised).toBe(1);
    // Nothing ahead now: the next round is a pure pull.
    await sync.sync();
    expect(server.calls[1]!.args.p_levels).toEqual([]);
  });

  it('a big backlog goes in batches of at most 200', async () => {
    const server = fakeServer('u1');
    const store = createLevelStarsStore(memoryStorage(), 'user:u1');
    store.merge(Array.from({ length: 450 }, (_, i) => [i + 1, rec(2, 30, 20)] as const));
    const sync = createLegacyLevelStarsAccountSync({ userId: 'u1', transport: server.transport, store, scheduler: fakeScheduler() });
    await sync.sync();
    expect(server.calls.map((c) => (c.args.p_levels as unknown[]).length)).toEqual([200, 200, 50]);
    expect(server.rows.size).toBe(450);
  });

  it.each([
    ['28000', 'account'],
    ['22023', 'payload'],
    ['PGRST202', 'unavailable'],
    ['42883', 'unavailable']
  ])('error %s stops the sync for the session (%s) and keeps the local record', async (code, reason) => {
    const server = fakeServer('u1');
    server.fail({ code, message: 'no' });
    const store = createLevelStarsStore(memoryStorage(), 'user:u1');
    store.merge([[1, rec(3, 5, 5)]]);
    const scheduler = fakeScheduler();
    const sync = createLegacyLevelStarsAccountSync({ userId: 'u1', transport: server.transport, store, scheduler });
    await sync.sync();
    expect(sync.stoppedBy).toBe(reason);
    expect(scheduler.pending()).toBe(0);
    await sync.sync();
    sync.schedule();
    expect(server.calls).toHaveLength(1);
    expect(store.read().get(1)).toEqual(rec(3, 5, 5));
  });

  it('a network error backs off and retries, then recovers', async () => {
    const server = fakeServer('u1');
    server.fail({ message: 'request-failed' });
    const store = createLevelStarsStore(memoryStorage(), 'user:u1');
    store.merge([[1, rec(3, 5, 5)]]);
    const scheduler = fakeScheduler();
    const sync = createLegacyLevelStarsAccountSync({ userId: 'u1', transport: server.transport, store, scheduler, random: () => 0.5 });
    await sync.sync();
    expect(sync.stoppedBy).toBeNull();
    expect(scheduler.pending()).toBe(1);
    expect(scheduler.lastDelay()).toBe(LEVEL_STARS_SYNC_BACKOFF_MIN_MS);
    server.fail(null);
    scheduler.fire();
    await new Promise((r) => setTimeout(r, 0));
    expect(server.rows.get(1)).toEqual(rec(3, 5, 5));
  });

  it('the gate: only a signed-in account scope gets a sync; guests and previews never do', () => {
    const server = fakeServer('u1');
    setLegacyAccountSyncTransportFactoryForTests(() => server.transport);
    const store = createLevelStarsStore(memoryStorage(), 'user:u1');
    const signedIn = { snapshot: { status: 'authenticated' as const, userId: 'u1' }, preview: false, remoteProgressionEnabled: true };
    expect(resolveLegacyLevelStarsAccountSync({ ...signedIn, store, scope: 'user:u1' })).not.toBeNull();
    expect(resolveLegacyLevelStarsAccountSync({ ...signedIn, store, scope: 'guest' })).toBeNull();
    expect(resolveLegacyLevelStarsAccountSync({ ...signedIn, preview: true, store, scope: 'user:u1' })).toBeNull();
    expect(resolveLegacyLevelStarsAccountSync({ snapshot: null, preview: false, store, scope: 'user:u1' })).toBeNull();
  });
});

// The SQL proposal (docs/ops/sql-proposals/mazer-level-stars-20261218, applied 2026-12-19) must match what this client sends.
describe('level stars client <-> SQL proposal parity', () => {
  const sql = readFileSync(resolve(__dirname, '../../docs/ops/sql-proposals/mazer-level-stars-20261218/apply.sql'), 'utf8');
  it('same function, argument names, item keys and batch cap', () => {
    expect(sql).toContain(`create function mazer.${LEGACY_LEVEL_STARS_SYNC_RPC}(p_expected_user_id uuid, p_levels jsonb)`);
    for (const key of ['level', 'stars', 'bestMoves', 'par']) expect(sql).toContain(`v_item -> '${key}'`);
    expect(sql).toContain(`c_max_items constant integer := ${LEVEL_STARS_SYNC_MAX_ITEMS};`);
    expect(sql).toContain("'levels', v_levels, 'total', v_total");
  });
  it('the SQL integer form of the Balanced rule equals the client rule for every par up to 5000', () => {
    for (let par = 1; par <= 5000; par += 1) {
      expect(par + Math.floor((par + 9) / 10)).toBe(threeStarLimit(par));
      expect(Math.floor((3 * par + 1) / 2)).toBe(twoStarLimit(par));
    }
    expect(sql).toContain('when v_moves <= v_par + (v_par + 9) / 10 then 3');
    expect(sql).toContain('when v_moves <= (3 * v_par + 1) / 2 then 2');
  });
});