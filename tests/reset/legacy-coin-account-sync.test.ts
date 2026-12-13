import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { SEEN_SYNC_BATCH_MAX, SEEN_SYNC_ID_PATTERN } from '../../src/legacy-runtime/legacyFirstTimeSync';
import {
  COIN_SYNC_BATCH_MAX,
  COIN_SYNC_ID_PATTERN,
  COIN_SYNC_BACKOFF_MIN_MS,
  adoptLegacyGuestCoins,
  applyCoinPushAnswer,
  createLegacyAccountCoinStore,
  createLegacyCoinAccountSync,
  migrateDeviceLedger,
  parseCoinSyncRecord,
  resetLegacyCoinAccountSyncsForTests,
  resolveAccountCoinBalance,
  resolveCoinSyncKey,
  EMPTY_COIN_SYNC_RECORD,
  type CoinSyncScheduler
} from '../../src/legacy-runtime/legacyCoinSync';
import { COIN_LEDGER_MAX, createLegacyCoinStore, resolveCoinStoreKey } from '../../src/legacy-runtime/legacyCoinStore';
import {
  createLegacyCoinStoreForScene,
  resolveLegacyAccountSyncUserId,
  setLegacyAccountSyncTransportFactoryForTests
} from '../../src/legacy-runtime/legacyAccountSync';
import {
  LEGACY_COIN_STATE_RPC,
  LEGACY_COIN_SYNC_RPC,
  LEGACY_SEEN_SYNC_RPC,
  classifyLegacyAccountSyncError,
  type LegacyAccountSyncRpcName,
  type LegacyAccountSyncRpcResult,
  type LegacyAccountSyncTransport
} from '../../src/legacy-runtime/legacyAccountSyncTransport';

const USER = '00000000-0000-4000-8000-0000000000a1';
const SCOPE = `user:${USER}`;
const SIGNED_IN = { status: 'authenticated' as const, userId: USER };

const memoryStorage = (seed: Record<string, string> = {}) => {
  const map = new Map(Object.entries(seed));
  const writes: string[] = [];
  return {
    map,
    writes,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { writes.push(key); map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); }
  };
};

/** A fake of mazer_coin_sync_v1 / mazer_coin_state_v1 with the applied statuses (apply.sql), in precedence order. */
const fakeServer = (options: { playerLevel?: number; events?: string[]; failWith?: { code?: string; message: string } | null } = {}) => {
  const events = new Map<string, number>((options.events ?? []).map((id) => [id, Number(id.slice(1, id.indexOf(':')))]));
  const calls: { name: LegacyAccountSyncRpcName; args: Record<string, unknown> }[] = [];
  let failWith = options.failWith ?? null;
  const playerLevel = options.playerLevel ?? 1000;
  const levels = (only?: Set<number>) => {
    const out: Record<string, number> = {};
    for (const level of events.values()) if (!only || only.has(level)) out[String(level)] = (out[String(level)] ?? 0) + 1;
    return out;
  };
  const transport: LegacyAccountSyncTransport = {
    rpc: async (name, args): Promise<LegacyAccountSyncRpcResult> => {
      calls.push({ name, args: { ...args } });
      if (failWith) return { data: null, error: failWith };
      if (args.p_expected_user_id !== USER) return { data: null, error: { code: '28000', message: 'account mismatch' } };
      if (name === 'mazer_coin_state_v1') return { data: { balance: events.size, levels: levels() }, error: null };
      const touched = new Set<number>();
      const results = (args.p_events as { id: string }[]).map(({ id }) => {
        if (!/^L[1-9][0-9]{0,11}:(0|[1-9][0-9]{0,9}):(0|[1-9][0-9]{0,6})$/.test(id)) return { status: 'invalid' };
        const level = Number(id.slice(1, id.indexOf(':')));
        if (level < 2) return { status: 'invalid' };
        touched.add(level);
        if (events.has(id)) return { id, status: 'duplicate' };
        if (level > playerLevel) return { id, status: 'level_ahead' };
        const cap = Math.min(30, Math.round(3 + (2.2 * Math.sqrt(level - 2))));
        if ([...events.values()].filter((l) => l === level).length >= cap) return { id, status: 'quota' };
        events.set(id, level);
        return { id, status: 'applied' };
      });
      return { data: { balance: events.size, player_level: playerLevel, levels: levels(touched), results }, error: null };
    }
  };
  return { transport, calls, events, setFail: (f: typeof failWith) => { failWith = f; } };
};

const manualScheduler = () => {
  const timers: { ms: number; run: () => void }[] = [];
  const scheduler: CoinSyncScheduler = {
    setTimeout: (run, ms) => { const t = { ms, run }; timers.push(t); return t; },
    clearTimeout: (handle) => { const i = timers.indexOf(handle as never); if (i >= 0) timers.splice(i, 1); }
  };
  return { scheduler, timers };
};

const deviceLedger = (ids: string[], base = 0) => JSON.stringify({
  v: 1,
  base,
  ledger: ids.map((id, i) => ({ id, kind: 'grant', amount: 1, level: Number(id.slice(1, id.indexOf(':'))), seq: i + 1 })),
  levels: {},
  seq: ids.length
});

afterEach(() => {
  resetLegacyCoinAccountSyncsForTests();
  setLegacyAccountSyncTransportFactoryForTests(null);
});

describe('merge rule: union by coin id', () => {
  test('first sign-in: device coins join the account; a coin both hold counts once', async () => {
    const storage = memoryStorage({ [resolveCoinStoreKey(SCOPE)]: deviceLedger(['L3:11:0', 'L3:11:1']) });
    const server = fakeServer({ events: ['L3:11:0', 'L4:22:0'] });
    const { scheduler } = manualScheduler();
    const sync = createLegacyCoinAccountSync({ userId: USER, storage, transport: server.transport, scheduler });
    const store = createLegacyAccountCoinStore(sync, storage);
    // Before the first answer the device balance shows (offline first run looks like today).
    expect(store.balance()).toBe(2);
    await sync.sync();
    expect([...server.events.keys()].sort()).toEqual(['L3:11:0', 'L3:11:1', 'L4:22:0']);
    expect(sync.record().outbox).toEqual([]);
    expect(store.balance()).toBe(3);
    // A second sync changes nothing: no double count on replay.
    await sync.sync();
    expect(store.balance()).toBe(3);
    expect(server.events.size).toBe(3);
  });

  test('a pickup on another device shows here after a pull, and the level quota sees the account count', async () => {
    const storage = memoryStorage();
    const server = fakeServer({ events: ['L5:9:0', 'L5:9:1'] });
    const sync = createLegacyCoinAccountSync({ userId: USER, storage, transport: server.transport, scheduler: manualScheduler().scheduler });
    const store = createLegacyAccountCoinStore(sync, storage);
    await sync.sync();
    expect(store.balance()).toBe(2);
    expect(store.levelCount(5)).toBe(2);
  });

  test('a new pickup counts at once (queued), then settles without changing the number', async () => {
    const storage = memoryStorage();
    const server = fakeServer({ events: ['L4:1:0'] });
    const { scheduler, timers } = manualScheduler();
    const sync = createLegacyCoinAccountSync({ userId: USER, storage, transport: server.transport, scheduler });
    const store = createLegacyAccountCoinStore(sync, storage);
    await sync.sync();
    expect(store.bank('L6:5:0', 6)).toBe(true);
    expect(store.balance()).toBe(2);
    expect(timers).toHaveLength(1); // debounced push
    await sync.sync();
    expect(store.balance()).toBe(2);
    expect(sync.record().outbox).toEqual([]);
    expect(store.bank('L6:5:0', 6)).toBe(false); // replaying the same id is a no-op
  });

  test('migration: ledger ids queue, folded base becomes legacyBase, ids the server would refuse stay local only', () => {
    const record = migrateDeviceLedger(EMPTY_COIN_SYNC_RECORD, deviceLedger(['L2:1:0', 'L1:1:0', 'bad'], 7));
    expect(record.migrated).toBe(true);
    expect(record.outbox.map((p) => p.id)).toEqual(['L2:1:0']);
    expect(record.legacyBase).toBe(7);
    expect(migrateDeviceLedger(record, deviceLedger(['L9:9:9']))).toBe(record); // once only
    expect(resolveAccountCoinBalance({ ...record, server: { balance: 4, levels: {} } }, 999)).toBe(4 + 1 + 7);
  });

  test('quota and invalid answers settle the coin; level_ahead keeps it queued for later', async () => {
    const storage = memoryStorage();
    const server = fakeServer({ playerLevel: 5, events: ['L2:1:0', 'L2:1:1', 'L2:1:2'] }); // L2 cap is 3
    const { scheduler, timers } = manualScheduler();
    const sync = createLegacyCoinAccountSync({ userId: USER, storage, transport: server.transport, scheduler });
    const store = createLegacyAccountCoinStore(sync, storage);
    store.bank('L2:9:0', 2);
    store.bank('L8:9:0', 8);
    await sync.sync();
    expect(sync.record().outbox.map((p) => p.id)).toEqual(['L8:9:0']);
    expect(store.balance()).toBe(3 + 1);
    expect(timers.some((t) => t.ms === 300_000)).toBe(true); // slow retry for the level_ahead coin
  });

  test('a push answer with the wrong result count is not applied', () => {
    expect(applyCoinPushAnswer(EMPTY_COIN_SYNC_RECORD, [{ id: 'L2:1:0', level: 2 }], { balance: 1, levels: {}, results: [] })).toBeNull();
  });
});

describe('offline and failures: quiet fallback, never lose a coin', () => {
  test('a failed call keeps the device balance and the queue, backs off, and catches up later', async () => {
    const storage = memoryStorage({ [resolveCoinStoreKey(SCOPE)]: deviceLedger(['L3:4:0']) });
    const server = fakeServer({ failWith: { message: 'Failed to fetch' } });
    const { scheduler, timers } = manualScheduler();
    const sync = createLegacyCoinAccountSync({ userId: USER, storage, transport: server.transport, scheduler, random: () => 0.5 });
    const store = createLegacyAccountCoinStore(sync, storage);
    await sync.sync();
    expect(sync.phase).toBe('backoff');
    expect(store.balance()).toBe(1);
    expect(timers.map((t) => t.ms)).toEqual([COIN_SYNC_BACKOFF_MIN_MS]);
    expect(parseCoinSyncRecord(storage.map.get(resolveCoinSyncKey(SCOPE))).outbox.map((p) => p.id)).toEqual(['L3:4:0']);
    // The queue survives a reload (a new sync reads the stored record).
    server.setFail(null);
    timers.splice(0).forEach((t) => t.run());
    await sync.sync();
    expect(sync.phase).toBe('idle');
    expect(store.balance()).toBe(1);
    expect(server.events.has('L3:4:0')).toBe(true);
  });

  test('account mismatch (28000) and a rolled-back function stop the sync and keep every local coin', async () => {
    for (const [error, reason] of [[{ code: '28000', message: 'mazer_coin_sync_v1 account mismatch' }, 'account'], [{ code: 'PGRST202', message: 'not found' }, 'unavailable']] as const) {
      resetLegacyCoinAccountSyncsForTests();
      const storage = memoryStorage({ [resolveCoinStoreKey(SCOPE)]: deviceLedger(['L3:4:0', 'L3:4:1']) });
      const server = fakeServer({ failWith: error });
      const { scheduler, timers } = manualScheduler();
      const sync = createLegacyCoinAccountSync({ userId: USER, storage, transport: server.transport, scheduler });
      const store = createLegacyAccountCoinStore(sync, storage);
      await sync.sync();
      expect(sync.phase).toBe('stopped');
      expect(sync.stoppedBy).toBe(reason);
      expect(timers).toHaveLength(0);
      expect(store.balance()).toBe(2);
      expect(sync.record().outbox).toHaveLength(2);
      const before = server.calls.length;
      store.bank('L3:4:2', 3);
      await sync.sync();
      expect(server.calls.length).toBe(before); // no retry storm after a stop
      expect(store.balance()).toBe(3);
    }
    expect(classifyLegacyAccountSyncError({ code: '42883', message: 'x' })).toBe('unavailable');
    expect(classifyLegacyAccountSyncError({ code: '22023', message: 'x' })).toBe('payload');
    expect(classifyLegacyAccountSyncError({ message: 'TypeError: Failed to fetch' })).toBe('retry');
  });

  test('a throwing first read stays memory-only: nothing is ever written, play keeps counting', async () => {
    const writes: string[] = [];
    const storage = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: (key: string) => { writes.push(key); }
    };
    const server = fakeServer();
    const sync = createLegacyCoinAccountSync({ userId: USER, storage, transport: server.transport, scheduler: manualScheduler().scheduler });
    const store = createLegacyAccountCoinStore(sync, storage);
    expect(sync.persisted).toBe(false);
    expect(sync.record().migrated).toBe(false);
    expect(store.bank('L2:3:0', 2)).toBe(true);
    await sync.sync();
    expect(writes).toEqual([]);
    expect(store.persisted).toBe(false);
    expect(store.balance()).toBe(1);
    expect(server.events.has('L2:3:0')).toBe(true); // the account still receives the coin
  });

  test('a device read that throws only on the ledger key never marks the device as migrated', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (key: string) => { if (key === resolveCoinStoreKey(SCOPE)) throw new Error('flaky'); return map.get(key) ?? null; },
      setItem: (key: string, value: string) => { map.set(key, value); }
    };
    const sync = createLegacyCoinAccountSync({ userId: USER, storage, transport: fakeServer().transport, scheduler: manualScheduler().scheduler });
    expect(sync.record().migrated).toBe(false);
    expect(map.has(resolveCoinSyncKey(SCOPE))).toBe(false);
  });
});

describe('gate: guests, previews and sync-off make zero network calls', () => {
  const countingFactory = () => {
    let created = 0;
    const server = fakeServer();
    setLegacyAccountSyncTransportFactoryForTests(() => { created += 1; return server.transport; });
    return { server, created: () => created };
  };

  test('guest: the plain device store, no transport built, no call', async () => {
    const { server, created } = countingFactory();
    const storage = memoryStorage();
    const store = createLegacyCoinStoreForScene({ storage, scope: 'guest', snapshot: { status: 'anonymous' as never, userId: null }, preview: false, remoteProgressionEnabled: true, search: '' });
    store.bank('L2:1:0', 2);
    expect(store.balance()).toBe(1);
    await Promise.resolve();
    expect(created()).toBe(0);
    expect(server.calls).toEqual([]);
    expect([...storage.map.keys()]).toEqual([resolveCoinStoreKey('guest')]);
  });

  test('signed in but Level Preview, `?accountSync=off`, or remote progression off: device store, zero calls', () => {
    const { server, created } = countingFactory();
    const base = { storage: memoryStorage(), scope: SCOPE, snapshot: SIGNED_IN, preview: false, remoteProgressionEnabled: true, search: '' };
    for (const input of [{ ...base, preview: true }, { ...base, search: '?accountSync=off' }, { ...base, remoteProgressionEnabled: false }]) {
      expect(resolveLegacyAccountSyncUserId(input)).toBeNull();
      createLegacyCoinStoreForScene(input).bank('L2:1:0', 2);
    }
    expect(created()).toBe(0);
    expect(server.calls).toEqual([]);
  });

  test('signed in: the account store; one sync per account across maze installs', async () => {
    const { server, created } = countingFactory();
    const storage = memoryStorage();
    const input = { storage, scope: SCOPE, snapshot: SIGNED_IN, preview: false, remoteProgressionEnabled: true, search: '' };
    createLegacyCoinStoreForScene(input);
    createLegacyCoinStoreForScene(input);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(created()).toBe(1);
    expect(server.calls.map((c) => c.name)).toEqual(['mazer_coin_state_v1']); // second install inside the refresh window
  });
});

describe('guest coins on progression adoption', () => {
  test('union into the account ledger, guest emptied only after the write, queued when the account already migrated', () => {
    const storage = memoryStorage({
      [resolveCoinStoreKey('guest')]: deviceLedger(['L2:7:0', 'L3:7:0']),
      [resolveCoinStoreKey(SCOPE)]: deviceLedger(['L3:7:0']),
      [resolveCoinSyncKey(SCOPE)]: JSON.stringify({ v: 1, migrated: true, server: null, outbox: [], legacyBase: 0 })
    });
    expect(adoptLegacyGuestCoins(storage, USER)).toBe(1);
    expect(createLegacyCoinStore({ storage, scope: SCOPE }).balance()).toBe(2);
    expect(createLegacyCoinStore({ storage, scope: 'guest' }).balance()).toBe(0);
    expect(parseCoinSyncRecord(storage.map.get(resolveCoinSyncKey(SCOPE))).outbox.map((p) => p.id)).toEqual(['L2:7:0']);
  });

  test('a failing account write leaves the guest coins where they are', () => {
    const storage = memoryStorage({ [resolveCoinStoreKey('guest')]: deviceLedger(['L2:7:0']) });
    const failing = { ...storage, setItem: () => { throw new Error('quota'); } };
    expect(adoptLegacyGuestCoins(failing, USER)).toBe(0);
    expect(createLegacyCoinStore({ storage, scope: 'guest' }).balance()).toBe(1);
  });

  test('device ledger fold limit is the documented legacyBase source', () => {
    expect(COIN_LEDGER_MAX).toBe(400);
  });
});

describe('server contract the client calls', () => {
  const read = (path: string) => readFileSync(resolve(__dirname, '../..', path), 'utf8').replace(/\r\n/g, '\n');
  const migration = read('supabase/migrations/20261212155959_mazer_coin_seen_sync_v1.sql');

  test('the migration is the applied proposal, unchanged', () => {
    expect(migration).toBe(read('docs/ops/sql-proposals/mazer-coin-seen-sync-20261211/apply.sql'));
  });

  test('the RPC names, argument names, id shape and batch size the client uses exist in the applied SQL', () => {
    for (const name of [LEGACY_COIN_SYNC_RPC, LEGACY_COIN_STATE_RPC, LEGACY_SEEN_SYNC_RPC]) {
      expect(migration).toContain(`create function mazer.${name}(p_expected_user_id uuid`);
    }
    expect(migration).toContain('p_events jsonb');
    expect(migration).toContain('p_markers jsonb');
    expect(migration).toContain(`'${COIN_SYNC_ID_PATTERN.source}'`);
    expect(migration).toContain(`'${SEEN_SYNC_ID_PATTERN.source.replace('met\\/', 'met/').replace('guide-viewed\\/', 'guide-viewed/')}'`);
    expect(migration).toContain(`c_max_events constant integer := ${COIN_SYNC_BATCH_MAX};`);
    expect(migration).toContain(`c_max_markers constant integer := ${SEEN_SYNC_BATCH_MAX};`);
  });
});
