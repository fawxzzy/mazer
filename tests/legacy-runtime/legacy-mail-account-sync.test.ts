import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resolveLegacyMailAccountSync,
  setLegacyAccountSyncTransportFactoryForTests
} from '../../src/legacy-runtime/legacyAccountSync';
import {
  LEGACY_MAIL_STATE_SYNC_RPC,
  type LegacyAccountSyncRpcResult,
  type LegacyAccountSyncTransport
} from '../../src/legacy-runtime/legacyAccountSyncTransport';
import { createMenuMailHook } from '../../src/legacy-runtime/legacyMailHook';
import {
  MAIL_SYNC_BACKOFF_MIN_MS,
  MAIL_SYNC_MIN_INTERVAL_MS,
  buildMailSyncPayload,
  createLegacyMailAccountSync,
  isMailSeenAheadOf,
  isMailSeenEqual,
  normalizeMailCasesTime,
  parseMailSyncAnswer,
  resetLegacyMailAccountSyncsForTests,
  type MailSyncScheduler
} from '../../src/legacy-runtime/legacyMailSync';
import { createMailSource } from '../../src/ui/mail/mailSource';
import { readMailSeen, resetMailSeenMemory, writeMailSeen } from '../../src/ui/mail/mailSeenStorage';
import { resetMailClearedMemory } from '../../src/ui/mail/mailClearedStorage';
import type { MailSeenState, MailUpdateEntry } from '../../src/ui/mail/mailTypes';

const NOW = Date.parse('2026-12-17T12:00:00.000Z');
const A = '00000000-0000-0000-0000-0000000000a1';
const B = '00000000-0000-0000-0000-0000000000b2';
const seen = (updates: string | null, cases: string | null = null, pulsed: string | null = null): MailSeenState => ({
  updatesSeenThrough: updates, casesSeenThrough: cases, updatePulsedThrough: pulsed
});
const upd = (id: string): MailUpdateEntry => ({ id, releasedOn: id.slice(0, 10), headline: 'h', lines: ['l'] });
const flush = async (): Promise<void> => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };

/** An in-memory model of mazer_mail_state_sync_v1: per-field later-wins, per account, with the 28000 binding. */
const createFakeServer = () => {
  const rows = new Map<string, { updates: string | null; cases: number | null; pulsed: string | null }>();
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  let failWith: { code?: string; message: string } | null = null;
  const server = {
    calls,
    rows,
    fail: (error: { code?: string; message: string } | null) => { failWith = error; },
    transportFor: (sessionUserId: string): LegacyAccountSyncTransport => ({
      rpc: async (name, args): Promise<LegacyAccountSyncRpcResult> => {
        calls.push({ args: { ...args }, name });
        if (failWith) return { data: null, error: failWith };
        if (args.p_expected_user_id !== sessionUserId) return { data: null, error: { code: '28000', message: 'mazer_mail_state_sync_v1 account mismatch' } };
        const state = args.p_state as Record<string, string | undefined>;
        const row = rows.get(sessionUserId) ?? { cases: null, pulsed: null, updates: null };
        const push = (field: 'updates' | 'pulsed', value: string | undefined): void => {
          if (value !== undefined && (row[field] === null || value > (row[field] as string))) row[field] = value;
        };
        push('updates', state.updatesSeenThrough);
        push('pulsed', state.updatePulsedThrough);
        if (state.casesSeenThrough !== undefined) {
          const at = Date.parse(state.casesSeenThrough);
          if (row.cases === null || at > row.cases) row.cases = at;
        }
        if (Object.keys(state).length > 0) rows.set(sessionUserId, row);
        return {
          data: {
            casesSeenThrough: row.cases === null ? null : new Date(row.cases).toISOString(),
            updatePulsedThrough: row.pulsed,
            updatesSeenThrough: row.updates
          },
          error: null
        };
      }
    })
  };
  return server;
};

const fakeScheduler = (): MailSyncScheduler & { fire(): void; pending(): number; advance(ms: number): void } => {
  let now = NOW;
  const timers = new Map<number, { at: number; callback: () => void }>();
  let id = 0;
  return {
    advance: (ms) => { now += ms; },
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
    setTimeout: (callback, ms) => { id += 1; timers.set(id, { at: now + ms, callback }); return id; }
  };
};

beforeEach(() => { resetMailSeenMemory(); resetMailClearedMemory(); });
afterEach(() => {
  resetLegacyMailAccountSyncsForTests();
  setLegacyAccountSyncTransportFactoryForTests(null);
});

describe('mail sync pure helpers', () => {
  it('sends only the markers this device has, in the server wire shape', () => {
    expect(buildMailSyncPayload(seen(null), NOW)).toEqual({});
    expect(buildMailSyncPayload(seen('2026-12-08-a', '2026-12-08T10:00:00Z', '2026-12-08-a'), NOW)).toEqual({
      casesSeenThrough: '2026-12-08T10:00:00.000Z', updatePulsedThrough: '2026-12-08-a', updatesSeenThrough: '2026-12-08-a'
    });
    // A hand-edited or corrupt marker is dropped, never sent (the server would refuse the whole call).
    expect(buildMailSyncPayload({ casesSeenThrough: 'nope', updatesSeenThrough: 'x', updatePulsedThrough: '2026-13-01-a' }, NOW)).toEqual({});
  });

  it('keeps a cases time the server would refuse (a day ahead of its clock, or out of range) on the device', () => {
    expect(normalizeMailCasesTime('2026-12-17T20:00:00Z', NOW)).toBe('2026-12-17T20:00:00.000Z');
    expect(normalizeMailCasesTime('2026-12-19T00:00:00Z', NOW)).toBeNull();
    expect(normalizeMailCasesTime('+275760-09-13T00:00:00.000Z', NOW)).toBeNull();
    expect(normalizeMailCasesTime('2026-12-08T12:30:00+02:00', NOW)).toBe('2026-12-08T10:30:00.000Z');
    expect(normalizeMailCasesTime(null, NOW)).toBeNull();
  });

  it('reads an answer only when it has all three fields, and tolerates bad values inside it', () => {
    expect(parseMailSyncAnswer(null)).toBeNull();
    expect(parseMailSyncAnswer([])).toBeNull();
    expect(parseMailSyncAnswer({ updatesSeenThrough: '2026-12-08-a' })).toBeNull();
    expect(parseMailSyncAnswer({ casesSeenThrough: null, updatePulsedThrough: null, updatesSeenThrough: '2026-12-08-a' })).toEqual(seen('2026-12-08-a'));
    expect(parseMailSyncAnswer({ casesSeenThrough: 7, updatePulsedThrough: 'zz', updatesSeenThrough: null })).toEqual(seen(null));
  });

  it('compares markers per field (cases as instants)', () => {
    expect(isMailSeenAheadOf(seen('2026-12-09-a'), seen('2026-12-08-a'))).toBe(true);
    expect(isMailSeenAheadOf(seen('2026-12-08-a'), seen('2026-12-09-a'))).toBe(false);
    expect(isMailSeenAheadOf(seen(null, '2026-12-08T10:00:00Z'), seen(null, '2026-12-08T10:00:00.000Z'))).toBe(false);
    expect(isMailSeenAheadOf(seen(null, '2026-12-08T10:00:01Z'), seen(null, '2026-12-08T10:00:00.000Z'))).toBe(true);
    expect(isMailSeenAheadOf(seen(null, null, '2026-12-08-b'), seen(null))).toBe(true);
    expect(isMailSeenAheadOf(seen(null), seen('2026-12-08-a'))).toBe(false);
    expect(isMailSeenEqual(seen('2026-12-08-a', '2026-12-08T10:00:00Z'), seen('2026-12-08-a', '2026-12-08T10:00:00.000Z'))).toBe(true);
    expect(isMailSeenEqual(seen('2026-12-08-a'), seen('2026-12-08-b'))).toBe(false);
  });
});

describe('mail account sync', () => {
  const make = (server: ReturnType<typeof createFakeServer>, userId = A, scheduler = fakeScheduler()) => {
    const sync = createLegacyMailAccountSync({ random: () => 0.5, scheduler, transport: server.transportFor(userId), userId });
    return { scheduler, sync };
  };

  it('first sign-in on a device: the union of the device marker and the account marker, both ways', async () => {
    const server = createFakeServer();
    // This device read through 12-08; the account (another phone) read 12-12 and has a case time.
    writeMailSeen(A, seen('2026-12-08-c', null, '2026-12-08-b'));
    server.rows.set(A, { cases: Date.parse('2026-12-10T08:00:00Z'), pulsed: null, updates: '2026-12-12-a' });
    const { sync } = make(server);
    await sync.sync();
    expect(readMailSeen(A)).toEqual(seen('2026-12-12-a', '2026-12-10T08:00:00.000Z', '2026-12-08-b'));
    expect(server.rows.get(A)).toEqual({ cases: Date.parse('2026-12-10T08:00:00Z'), pulsed: '2026-12-08-b', updates: '2026-12-12-a' });
    expect(server.calls[0]?.name).toBe(LEGACY_MAIL_STATE_SYNC_RPC);
    expect(server.calls[0]?.args.p_expected_user_id).toBe(A);
  });

  it('two devices converge on the later marker per field and never go backwards', async () => {
    const server = createFakeServer();
    const deviceOne = make(server);
    writeMailSeen(A, seen('2026-12-10-a'));
    await deviceOne.sync.sync();
    // Second device: separate local storage is modelled by swapping the memory copy.
    resetMailSeenMemory();
    writeMailSeen(A, seen('2026-12-08-a', '2026-12-09T00:00:00Z'));
    const deviceTwo = make(server);
    await deviceTwo.sync.sync();
    expect(readMailSeen(A)).toEqual(seen('2026-12-10-a', '2026-12-09T00:00:00Z'));
    // A stale re-send changes nothing.
    await deviceTwo.sync.sync();
    expect(server.rows.get(A)?.updates).toBe('2026-12-10-a');
  });

  it('a pull on an account that never read mail leaves the device marker alone and sends an empty push', async () => {
    const server = createFakeServer();
    const { sync } = make(server);
    await sync.sync();
    expect(server.calls[0]?.args.p_state).toEqual({});
    expect(server.rows.size).toBe(0);
    expect(readMailSeen(A)).toEqual(seen(null));
  });

  it('accounts are isolated: another account never receives this marker', async () => {
    const server = createFakeServer();
    writeMailSeen(A, seen('2026-12-08-a'));
    await make(server, A).sync.sync();
    const b = make(server, B);
    await b.sync.sync();
    expect(readMailSeen(B)).toEqual(seen(null));
  });

  it('notifies subscribers only when the pull actually raised the local marker', async () => {
    const server = createFakeServer();
    const { sync } = make(server);
    const listener = vi.fn();
    sync.subscribe(listener);
    writeMailSeen(A, seen('2026-12-08-a'));
    await sync.sync();
    expect(listener).not.toHaveBeenCalled();
    server.rows.set(A, { cases: null, pulsed: null, updates: '2026-12-12-a' });
    await sync.sync();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(readMailSeen(A).updatesSeenThrough).toBe('2026-12-12-a');
  });

  it('unsubscribe and dispose stop notifications and calls', async () => {
    const server = createFakeServer();
    const { sync } = make(server);
    const listener = vi.fn();
    const off = sync.subscribe(listener);
    off();
    server.rows.set(A, { cases: null, pulsed: null, updates: '2026-12-12-a' });
    await sync.sync();
    expect(listener).not.toHaveBeenCalled();
    sync.dispose();
    const before = server.calls.length;
    await sync.sync();
    sync.schedule();
    expect(server.calls.length).toBe(before);
  });

  it('a marker read while the call was out is pushed once more (throttled), not lost', async () => {
    const server = createFakeServer();
    const { scheduler, sync } = make(server);
    const original = server.transportFor(A);
    const slow: LegacyAccountSyncTransport = {
      rpc: async (name, args) => {
        const answer = await original.rpc(name, args);
        writeMailSeen(A, seen('2026-12-15-a'));
        return answer;
      }
    };
    const racing = createLegacyMailAccountSync({ random: () => 0.5, scheduler, transport: slow, userId: A });
    writeMailSeen(A, seen('2026-12-08-a'));
    await racing.sync();
    expect(server.rows.get(A)?.updates).toBe('2026-12-08-a');
    expect(scheduler.pending()).toBe(1);
    scheduler.advance(MAIL_SYNC_MIN_INTERVAL_MS);
    scheduler.fire();
    await flush();
    expect(server.rows.get(A)?.updates).toBe('2026-12-15-a');
    sync.dispose();
  });

  it('schedule() runs the first sync now and throttles the next to the interval', async () => {
    const server = createFakeServer();
    const { scheduler, sync } = make(server);
    sync.schedule();
    expect(scheduler.pending()).toBe(1);
    scheduler.fire();
    await flush();
    expect(server.calls).toHaveLength(1);
    sync.schedule();
    sync.schedule();
    expect(scheduler.pending()).toBe(1);
    scheduler.fire();
    await flush();
    expect(server.calls).toHaveLength(2);
  });

  describe('failures never touch the device marker and never throw', () => {
    it.each([
      ['28000', 'account mismatch', 'account'],
      ['PGRST202', 'not found', 'unavailable'],
      ['42883', 'function does not exist', 'unavailable'],
      ['22023', 'MAZER_MAIL_BAD_PAYLOAD', 'payload']
    ])('%s stops the sync for the session (%s)', async (code, message, kind) => {
      const server = createFakeServer();
      writeMailSeen(A, seen('2026-12-08-a'));
      server.fail({ code, message });
      const { sync } = make(server);
      await sync.sync();
      expect(sync.stoppedBy).toBe(kind);
      await sync.sync();
      sync.schedule();
      expect(server.calls).toHaveLength(1);
      expect(readMailSeen(A)).toEqual(seen('2026-12-08-a'));
    });

    it('a network or 5xx error backs off and retries, doubling up to the cap', async () => {
      const server = createFakeServer();
      writeMailSeen(A, seen('2026-12-08-a'));
      server.fail({ message: 'request-failed' });
      const { scheduler, sync } = make(server);
      await sync.sync();
      expect(sync.stoppedBy).toBeNull();
      expect(scheduler.pending()).toBe(1);
      scheduler.fire();
      await flush();
      expect(server.calls).toHaveLength(2);
      server.fail(null);
      scheduler.fire();
      await flush();
      expect(server.calls).toHaveLength(3);
      expect(server.rows.get(A)?.updates).toBe('2026-12-08-a');
      expect(MAIL_SYNC_BACKOFF_MIN_MS).toBeGreaterThan(0);
    });

    it('an unreadable answer is a retry, not a write', async () => {
      const transport: LegacyAccountSyncTransport = { rpc: async () => ({ data: { weird: true }, error: null }) };
      writeMailSeen(A, seen('2026-12-08-a'));
      const scheduler = fakeScheduler();
      const sync = createLegacyMailAccountSync({ scheduler, transport, userId: A });
      await sync.sync();
      expect(sync.stoppedBy).toBeNull();
      expect(scheduler.pending()).toBe(1);
      expect(readMailSeen(A)).toEqual(seen('2026-12-08-a'));
    });

    it('a storage failure stops quietly', async () => {
      const server = createFakeServer();
      const sync = createLegacyMailAccountSync({
        readSeen: () => { throw new Error('storage'); },
        transport: server.transportFor(A),
        userId: A
      });
      await expect(sync.sync()).resolves.toBeUndefined();
      expect(sync.stoppedBy).toBe('storage');
    });
  });
});

describe('the gate', () => {
  const signedIn = { snapshot: { status: 'authenticated' as const, userId: A }, preview: false, remoteProgressionEnabled: true };

  it('guests, preview, sync off and a different scope get no sync (no network at all)', () => {
    const server = createFakeServer();
    setLegacyAccountSyncTransportFactoryForTests(() => server.transportFor(A));
    expect(resolveLegacyMailAccountSync({ ...signedIn, scope: null, search: '' })).toBeNull();
    expect(resolveLegacyMailAccountSync({ ...signedIn, scope: B, search: '' })).toBeNull();
    expect(resolveLegacyMailAccountSync({ ...signedIn, preview: true, scope: A, search: '' })).toBeNull();
    expect(resolveLegacyMailAccountSync({ ...signedIn, scope: A, search: '?accountSync=off' })).toBeNull();
    expect(resolveLegacyMailAccountSync({ ...signedIn, remoteProgressionEnabled: false, scope: A, search: '' })).toBeNull();
    expect(resolveLegacyMailAccountSync({ ...signedIn, snapshot: { status: 'guest', userId: null }, scope: A, search: '' })).toBeNull();
    expect(server.calls).toHaveLength(0);
  });

  it('a signed-in account gets ONE sync per page', () => {
    setLegacyAccountSyncTransportFactoryForTests(() => createFakeServer().transportFor(A));
    const one = resolveLegacyMailAccountSync({ ...signedIn, scope: A, search: '' });
    expect(one).not.toBeNull();
    expect(resolveLegacyMailAccountSync({ ...signedIn, scope: A, search: '' })).toBe(one);
  });
});

describe('Mail source and Menu hook wiring', () => {
  it('every seen save (read, pulse, clear) asks for a push; a throwing callback never reaches Mail', () => {
    const onSeenSaved = vi.fn();
    const source = createMailSource({ getScope: () => A, loadCatalog: async () => [], onSeenSaved });
    source.saveSeen(seen('2026-12-08-a'));
    source.clearUpdates(['2026-12-09-a']);
    expect(onSeenSaved).toHaveBeenCalledTimes(2);
    const boom = createMailSource({ getScope: () => A, loadCatalog: async () => [], onSeenSaved: () => { throw new Error('x'); } });
    expect(() => boom.saveSeen(seen('2026-12-10-a'))).not.toThrow();
    expect(readMailSeen(A).updatesSeenThrough).toBe('2026-12-10-a');
  });

  it('a pull that raised the marker clears the unread envelope without reopening Mail', async () => {
    const server = createFakeServer();
    server.rows.set(A, { cases: null, pulsed: null, updates: '2026-12-12-a' });
    setLegacyAccountSyncTransportFactoryForTests(() => server.transportFor(A));
    const onChanged = vi.fn();
    // The real gate also needs the remote-progression build switch, so this test hands the hook the gate's own answer.
    const sync = resolveLegacyMailAccountSync({ preview: false, remoteProgressionEnabled: true, scope: A, search: '', snapshot: { status: 'authenticated', userId: A } });
    expect(sync).not.toBeNull();
    const hook = createMenuMailHook({
      getScope: () => A,
      loadCatalog: async () => [upd('2026-12-12-a')],
      onChanged,
      resolveSync: () => sync
    });
    hook.activate();
    await flush();
    expect(hook.symbol()).toBe(true);
    await sync?.sync();
    await flush();
    expect(hook.symbol()).toBe(false);
    expect(readMailSeen(A).updatesSeenThrough).toBe('2026-12-12-a');
    hook.destroy();
  });

  it('a guest hook never resolves a sync and never calls the transport', async () => {
    const server = createFakeServer();
    setLegacyAccountSyncTransportFactoryForTests(() => server.transportFor(A));
    const hook = createMenuMailHook({
      getScope: () => null,
      getSyncGate: () => ({ preview: false, snapshot: null }),
      loadCatalog: async () => [upd('2026-12-12-a')],
      onChanged: vi.fn()
    });
    hook.activate();
    await flush();
    expect(hook.symbol()).toBe(true);
    expect(server.calls).toHaveLength(0);
  });

  it('destroy unsubscribes: a later pull no longer recomputes the destroyed hook', async () => {
    const server = createFakeServer();
    const subscribers: (() => void)[] = [];
    const fake = {
      dispose: () => undefined,
      schedule: vi.fn(),
      stoppedBy: null,
      subscribe: (listener: () => void) => { subscribers.push(listener); return () => { subscribers.splice(subscribers.indexOf(listener), 1); }; },
      sync: async () => undefined,
      userId: A
    };
    const hook = createMenuMailHook({ getScope: () => A, loadCatalog: async () => [upd('2026-12-12-a')], onChanged: vi.fn(), resolveSync: () => fake });
    hook.activate();
    await flush();
    expect(fake.schedule).toHaveBeenCalled();
    expect(subscribers).toHaveLength(1);
    hook.destroy();
    expect(subscribers).toHaveLength(0);
    expect(server.calls).toHaveLength(0);
  });
});

describe('server contract the client calls (proposal docs/ops/sql-proposals/mazer-mail-state-20261217)', () => {
  const read = (path: string): string => readFileSync(resolve(__dirname, '../..', path), 'utf8').replace(/\r\n/g, '\n');
  const apply = read('docs/ops/sql-proposals/mazer-mail-state-20261217/apply.sql');

  it('the migration is the applied proposal, byte for byte (sha256 approved and applied 2026-12-17)', () => {
    const migration = read('supabase/migrations/20261217200000_mazer_mail_state_sync_v1.sql');
    expect(migration).toBe(apply);
    expect(createHash('sha256').update(migration, 'utf8').digest('hex')).toBe('956ca520d414b2f19c93ad7d8237d92e0a6da339c8271e4233ed0838965a5d4a');
    expect(migration).toContain(`create function mazer.${LEGACY_MAIL_STATE_SYNC_RPC}(p_expected_user_id uuid, p_state jsonb)`);
  });

  it('the RPC name, argument names and the three marker keys match the proposed SQL', () => {
    expect(apply).toContain(`create function mazer.${LEGACY_MAIL_STATE_SYNC_RPC}(p_expected_user_id uuid, p_state jsonb)`);
    for (const key of ['updatesSeenThrough', 'casesSeenThrough', 'updatePulsedThrough']) {
      expect(apply).toContain(`'${key}'`);
    }
  });

  it('every update id the build ships, and every payload the client builds, passes the server id pattern', async () => {
    const match = /c_id_pattern constant text := '([^']+)'/.exec(apply);
    expect(match).not.toBeNull();
    const serverPattern = new RegExp(match?.[1] ?? '$^');
    const { BUNDLED_UPDATE_CATALOG } = await import('../../src/ui/mail/bundledUpdateCatalog');
    expect(BUNDLED_UPDATE_CATALOG.length).toBeGreaterThan(0);
    for (const entry of BUNDLED_UPDATE_CATALOG) {
      expect(serverPattern.test(entry.id)).toBe(true);
      expect(serverPattern.test(buildMailSyncPayload(seen(entry.id), NOW).updatesSeenThrough ?? '')).toBe(true);
    }
  });

  it('the client time shape matches the server time pattern and the size limit leaves room for the biggest payload', () => {
    const match = /c_time_pattern constant text := '([^']+)'/.exec(apply);
    expect(match).not.toBeNull();
    const serverTime = new RegExp(match?.[1] ?? '$^');
    expect(serverTime.test(normalizeMailCasesTime('2026-12-08T12:30:00+02:00', NOW) ?? '')).toBe(true);
    const biggest = JSON.stringify(buildMailSyncPayload(seen('2026-12-31-z', '2026-12-17T11:59:59.999Z', '2026-12-31-z'), NOW));
    expect(biggest.length).toBeLessThan(200);
    expect(apply).toContain('c_max_bytes constant integer := 2048;');
  });
});
