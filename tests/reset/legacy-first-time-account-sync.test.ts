import { afterEach, describe, expect, test } from 'vitest';
import {
  createLegacyFirstTimeAccountSync,
  mergeSeenServerMarkers,
  parseSeenPushedMap,
  resetLegacyFirstTimeAccountSyncsForTests,
  resolveFirstTimeReplayKey,
  resolveFirstTimeSyncKey,
  selectSeenMarkersToPush,
  type SeenSyncScheduler
} from '../../src/legacy-runtime/legacyFirstTimeSync';
import { resolveFirstTimeSeenStorageKey } from '../../src/legacy-runtime/legacyFirstTimeStore';
import { parseStoredTutorialAcks, serializeTutorialAcks, type StoredTutorialAck } from '../../src/tutorial/tutorialAckStore';
import { withLegacyFirstTimeAccountSync } from '../../src/legacy-runtime/legacyFirstTimeSceneSession';
import { resolveLegacyFirstTimeAccountSync, setLegacyAccountSyncTransportFactoryForTests } from '../../src/legacy-runtime/legacyAccountSync';
import type { LegacyAccountSyncRpcResult, LegacyAccountSyncTransport } from '../../src/legacy-runtime/legacyAccountSyncTransport';
import type { LegacyFirstTimeSession } from '../../src/legacy-runtime/legacyFirstTimeSession';

const USER = '00000000-0000-4000-8000-0000000000b2';
const SCOPE = `user:${USER}`;
const ack = (revision: number, at: string): StoredTutorialAck => ({ revision, count: 1, firstAckedAt: at, lastAckedAt: at });

const memoryStorage = (seed: Record<string, string> = {}) => {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); }
  };
};

/** A fake of mazer_seen_sync_v1: union, max revision, keeps the earliest first_seen_at. */
const fakeSeenServer = (seed: Record<string, { revision: number; first_seen_at: string }> = {}, failWith: { code?: string; message: string } | null = null) => {
  const markers = new Map(Object.entries(seed));
  const calls: unknown[][] = [];
  const transport: LegacyAccountSyncTransport = {
    rpc: async (_name, args): Promise<LegacyAccountSyncRpcResult> => {
      const batch = args.p_markers as { id: string; revision: number }[];
      calls.push(batch);
      if (failWith) return { data: null, error: failWith };
      const results = batch.map(({ id, revision }) => {
        const existing = markers.get(id);
        if (!existing) { markers.set(id, { revision, first_seen_at: '2026-12-12T20:00:00.000Z' }); return { id, status: 'added' }; }
        if (existing.revision < revision) { existing.revision = revision; return { id, status: 'raised' }; }
        return { id, status: 'unchanged' };
      });
      return { data: { markers: [...markers].map(([id, m]) => ({ id, ...m })), results }, error: null };
    }
  };
  return { transport, markers, calls };
};

const scheduler = (): SeenSyncScheduler & { timers: number[] } => {
  const timers: number[] = [];
  return { timers, setTimeout: (_run, ms) => { timers.push(ms); return ms; }, clearTimeout: () => undefined, now: () => 0 };
};

afterEach(() => {
  resetLegacyFirstTimeAccountSyncsForTests();
  setLegacyAccountSyncTransportFactoryForTests(null);
});

describe('seen markers follow the account (union, max revision)', () => {
  test('pushes what changed, pulls what another device saw, keeps local entries', async () => {
    const storage = memoryStorage({
      [resolveFirstTimeSeenStorageKey(SCOPE)]: serializeTutorialAcks({ 'mechanic.coin': ack(1, '2026-12-12T10:00:00.000Z') })
    });
    const server = fakeSeenServer({ 'mechanic.wrap': { revision: 2, first_seen_at: '2026-12-11T09:00:00.000Z' } });
    const sync = createLegacyFirstTimeAccountSync({ userId: USER, storage, transport: server.transport, scheduler: scheduler() });
    await sync.sync();
    expect(server.calls).toEqual([[{ id: 'mechanic.coin', revision: 1 }]]);
    const acks = parseStoredTutorialAcks(storage.getItem(resolveFirstTimeSeenStorageKey(SCOPE))).acks;
    expect(Object.keys(acks).sort()).toEqual(['mechanic.coin', 'mechanic.wrap']);
    expect(acks['mechanic.wrap']).toEqual(ack(2, '2026-12-11T09:00:00.000Z'));
    expect(parseSeenPushedMap(storage.getItem(resolveFirstTimeSyncKey(SCOPE)))).toEqual({ 'mechanic.coin': 1, 'mechanic.wrap': 2 });
    // Nothing changed: the next sync only pulls.
    await sync.sync();
    expect(server.calls[1]).toEqual([]);
  });

  test('merge raises a lower local revision and never removes a local entry', () => {
    const merged = mergeSeenServerMarkers(
      { 'met/mechanic.switch': ack(1, '2026-12-01T00:00:00.000Z'), 'tip.trail': ack(1, '2026-12-01T00:00:00.000Z') },
      [{ id: 'met/mechanic.switch', revision: 3, firstSeenAt: '2026-11-01T00:00:00.000Z' }],
      null
    );
    expect(merged?.['met/mechanic.switch'].revision).toBe(3);
    expect(merged?.['met/mechanic.switch'].firstAckedAt).toBe('2026-12-01T00:00:00.000Z');
    expect(merged?.['tip.trail']).toBeDefined();
    expect(mergeSeenServerMarkers({ a: ack(2, 'x') }, [{ id: 'a', revision: 1, firstSeenAt: '2026-01-01T00:00:00Z' }], null)).toBeNull();
  });

  test('200 long ids are split so no call passes the server 16384-byte limit (jsonb text form)', async () => {
    const acks: Record<string, StoredTutorialAck> = {};
    for (let i = 0; i < 200; i += 1) acks[`guide-viewed/${String(i).padStart(3, '0')}${'x'.repeat(61)}`] = ack(1000, '2026-12-12T10:00:00.000Z');
    const storage = memoryStorage({ [resolveFirstTimeSeenStorageKey(SCOPE)]: serializeTutorialAcks(acks) });
    const server = fakeSeenServer();
    await createLegacyFirstTimeAccountSync({ userId: USER, storage, transport: server.transport, scheduler: scheduler() }).sync();
    expect(server.calls.length).toBeGreaterThan(1);
    expect(server.calls.flat()).toHaveLength(200);
    for (const call of server.calls) {
      // PostgreSQL jsonb::text: '[{"id": "...", "revision": 1000}, ...]'
      const jsonbText = `[${(call as { id: string; revision: number }[]).map((m) => `{"id": "${m.id}", "revision": ${m.revision}}`).join(', ')}]`;
      expect(jsonbText.length).toBeLessThanOrEqual(16384);
    }
  });

  test('ids the server would refuse are never sent', () => {
    expect(selectSeenMarkersToPush({ 'bad id!': ack(1, 'x'), 'guide-viewed/coin': ack(1, 'x') }, {})).toEqual([{ id: 'guide-viewed/coin', revision: 1 }]);
  });
});

describe('reset / Show tips again (D7 on this device, account keeps its markers)', () => {
  test('a replay time hides markers first seen before it from the pull', async () => {
    const storage = memoryStorage({ [resolveFirstTimeReplayKey(SCOPE)]: '2026-12-12T12:00:00.000Z' });
    const server = fakeSeenServer({
      'mechanic.wrap': { revision: 1, first_seen_at: '2026-12-10T00:00:00.000Z' },
      'mechanic.switch': { revision: 1, first_seen_at: '2026-12-12T13:00:00.000Z' }
    });
    const sync = createLegacyFirstTimeAccountSync({ userId: USER, storage, transport: server.transport, scheduler: scheduler() });
    await sync.sync();
    const acks = parseStoredTutorialAcks(storage.getItem(resolveFirstTimeSeenStorageKey(SCOPE))).acks;
    expect(Object.keys(acks)).toEqual(['mechanic.switch']);
    expect(server.markers.has('mechanic.wrap')).toBe(true); // the account still holds it
  });

  test('the session wrapper writes the replay time on Show tips again and asks for a sync on a level start', () => {
    const storage = memoryStorage();
    let cleared = 0;
    let started = 0;
    const session = { enabled: true, preview: false, showTipsAgain: () => { cleared += 1; }, startLevel: () => { started += 1; return null; } } as unknown as LegacyFirstTimeSession;
    let asks = 0;
    const fakeSync = { userId: USER, scope: SCOPE, stoppedBy: null, sync: async () => undefined, schedule: () => { asks += 1; }, dispose: () => undefined };
    const wrapped = withLegacyFirstTimeAccountSync(session, fakeSync, storage);
    wrapped.startLevel(0);
    wrapped.showTipsAgain();
    expect([cleared, started, asks]).toEqual([1, 1, 2]);
    expect(Number.isFinite(Date.parse(storage.getItem(resolveFirstTimeReplayKey(SCOPE)) ?? ''))).toBe(true);
    expect(withLegacyFirstTimeAccountSync(session, null, storage)).toBe(session);
  });
});

describe('quiet failures and the guest path', () => {
  test('a network failure backs off and leaves the local record untouched', async () => {
    const seen = serializeTutorialAcks({ 'mechanic.coin': ack(1, '2026-12-12T10:00:00.000Z') });
    const storage = memoryStorage({ [resolveFirstTimeSeenStorageKey(SCOPE)]: seen });
    const timing = scheduler();
    const sync = createLegacyFirstTimeAccountSync({ userId: USER, storage, transport: fakeSeenServer({}, { message: 'Failed to fetch' }).transport, scheduler: timing, random: () => 0.5 });
    await sync.sync();
    expect(storage.getItem(resolveFirstTimeSeenStorageKey(SCOPE))).toBe(seen);
    expect(storage.getItem(resolveFirstTimeSyncKey(SCOPE))).toBeNull();
    expect(timing.timers).toEqual([2_000]);
    expect(sync.stoppedBy).toBeNull();
  });

  test('a corrupt or newer local record is never pushed from or written over', async () => {
    const storage = memoryStorage({ [resolveFirstTimeSeenStorageKey(SCOPE)]: '{"version":9,"acks":{}}' });
    const server = fakeSeenServer({ 'mechanic.wrap': { revision: 1, first_seen_at: '2026-12-10T00:00:00.000Z' } });
    await createLegacyFirstTimeAccountSync({ userId: USER, storage, transport: server.transport, scheduler: scheduler() }).sync();
    expect(server.calls).toEqual([]);
    expect(storage.getItem(resolveFirstTimeSeenStorageKey(SCOPE))).toBe('{"version":9,"acks":{}}');
  });

  test('guest, preview or sync off: no seen sync, no transport built', () => {
    let created = 0;
    setLegacyAccountSyncTransportFactoryForTests(() => { created += 1; return fakeSeenServer().transport; });
    const storage = memoryStorage();
    const signedIn = { status: 'authenticated' as const, userId: USER };
    expect(resolveLegacyFirstTimeAccountSync({ snapshot: { status: 'anonymous' as never, userId: null }, preview: false, storage, scope: 'guest', remoteProgressionEnabled: true, search: '' })).toBeNull();
    expect(resolveLegacyFirstTimeAccountSync({ snapshot: signedIn, preview: true, storage, scope: SCOPE, remoteProgressionEnabled: true, search: '' })).toBeNull();
    expect(resolveLegacyFirstTimeAccountSync({ snapshot: signedIn, preview: false, storage, scope: SCOPE, remoteProgressionEnabled: true, search: '?accountSync=off' })).toBeNull();
    expect(created).toBe(0);
    expect(resolveLegacyFirstTimeAccountSync({ snapshot: signedIn, preview: false, storage, scope: SCOPE, remoteProgressionEnabled: true, search: '' })).not.toBeNull();
    expect(created).toBe(1);
  });
});
