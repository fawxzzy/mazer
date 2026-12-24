import { afterEach, describe, expect, test } from 'vitest';
import {
  createLegacyFirstTimeAccountSync,
  decodeSeenMarkerId,
  encodeSeenMarkerId,
  mergeSeenServerMarkers,
  parseSeenPushedMap,
  resetLegacyFirstTimeAccountSyncsForTests,
  resolveFirstTimeEpochKey,
  resolveFirstTimeReplayKey,
  resolveFirstTimeSyncKey,
  resolveLegacyFirstTimeReplayKey,
  selectSeenMarkersToPush,
  SEEN_SYNC_ACCOUNT_MARKER_CAP,
  SEEN_SYNC_ENCODED_ID_PATTERN,
  writeFirstTimeReplay,
  type SeenSyncScheduler
} from '../../src/legacy-runtime/legacyFirstTimeSync';
import { LEGACY_FIRST_TIME_CARDS } from '../../src/legacy-runtime/legacyFirstTimeCards';
import { LEGACY_GUIDE_ROWS } from '../../src/legacy-runtime/legacyGuideContent';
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
const fakeSeenServer = (
  seed: Record<string, { revision: number; first_seen_at: string }> = {},
  failWith: { code?: string; message: string } | null = null,
  cap = Number.POSITIVE_INFINITY
) => {
  const markers = new Map(Object.entries(seed).map(([id, m]) => [id, { ...m }]));
  const calls: unknown[][] = [];
  const transport: LegacyAccountSyncTransport = {
    rpc: async (_name, args): Promise<LegacyAccountSyncRpcResult> => {
      const batch = args.p_markers as { id: string; revision: number }[];
      calls.push(batch);
      if (failWith) return { data: null, error: failWith };
      const results = batch.map(({ id, revision }) => {
        const existing = markers.get(id);
        if (!existing && markers.size >= cap) return { id, status: 'limit' };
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
      [{ id: 'met/mechanic.switch', revision: 3, firstSeenAt: '2026-11-01T00:00:00.000Z' }]
    );
    expect(merged?.['met/mechanic.switch'].revision).toBe(3);
    expect(merged?.['met/mechanic.switch'].firstAckedAt).toBe('2026-12-01T00:00:00.000Z');
    expect(merged?.['tip.trail']).toBeDefined();
    expect(mergeSeenServerMarkers({ a: ack(2, 'x') }, [{ id: 'a', revision: 1, firstSeenAt: '2026-01-01T00:00:00Z' }])).toBeNull();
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

describe('reset / Show tips again replay on every device of the account (D7, Zac 2026-12-17)', () => {
  const seenKey = resolveFirstTimeSeenStorageKey(SCOPE);
  const seenIds = (storage: ReturnType<typeof memoryStorage>): string[] => Object.keys(parseStoredTutorialAcks(storage.getItem(seenKey)).acks).sort();
  const device = (server: ReturnType<typeof fakeSeenServer>, seed: Record<string, string> = {}) => {
    const storage = memoryStorage(seed);
    const sync = createLegacyFirstTimeAccountSync({ userId: USER, storage, transport: server.transport, scheduler: scheduler() });
    return { storage, sync };
  };
  const see = (storage: ReturnType<typeof memoryStorage>, id: string): void => {
    const acks = { ...parseStoredTutorialAcks(storage.getItem(seenKey)).acks, [id]: ack(1, '2026-12-17T10:00:00.000Z') };
    storage.setItem(seenKey, serializeTutorialAcks(acks));
  };
  const reset = (storage: ReturnType<typeof memoryStorage>, at = '2026-12-17T11:00:00.000Z'): void => {
    storage.removeItem(seenKey); // legacyProgressionResetFlow 'remove' + session.showTipsAgain()
    writeFirstTimeReplay(storage, SCOPE, at);
  };

  test('two devices: a reset on A replays the cards on B; a card seen after the reset on A stays seen on B', async () => {
    const server = fakeSeenServer();
    const a = device(server);
    const b = device(server);
    see(a.storage, 'mechanic.wrap');
    see(a.storage, 'met/mechanic.wrap');
    await a.sync.sync();
    await b.sync.sync();
    expect(seenIds(b.storage)).toEqual(['mechanic.wrap', 'met/mechanic.wrap']);

    reset(a.storage);
    await a.sync.sync();
    expect(a.storage.getItem(resolveFirstTimeEpochKey(SCOPE))).toBe('1');
    expect(a.storage.getItem(resolveFirstTimeReplayKey(SCOPE))).toBeNull();
    expect(seenIds(a.storage)).toEqual([]);
    expect(server.markers.has('epoch.1')).toBe(true);
    expect(server.markers.has('mechanic.wrap')).toBe(true); // the account keeps the old markers; no server delete

    await b.sync.sync();
    expect(b.storage.getItem(resolveFirstTimeEpochKey(SCOPE))).toBe('1');
    expect(seenIds(b.storage)).toEqual([]); // replays on B too

    see(a.storage, 'mechanic.switch');
    await a.sync.sync();
    expect(server.markers.has('e1.mechanic.switch')).toBe(true);
    await b.sync.sync();
    expect(seenIds(b.storage)).toEqual(['mechanic.switch']);

    // B acks a card in the new epoch: A gets it, and nothing from before the reset comes back.
    see(b.storage, 'guide-viewed/coin');
    await b.sync.sync();
    await a.sync.sync();
    expect(seenIds(a.storage)).toEqual(['guide-viewed/coin', 'mechanic.switch']);
    expect(server.markers.has('guide-viewed/e1.coin')).toBe(true);
  });

  test('a card seen on the resetting device before its sync ran travels in the new epoch', async () => {
    const server = fakeSeenServer({ 'mechanic.wrap': { revision: 1, first_seen_at: '2026-12-10T00:00:00.000Z' } });
    const a = device(server);
    reset(a.storage);
    see(a.storage, 'mechanic.coin');
    await a.sync.sync();
    expect(server.calls[0]).toEqual([]); // learn the account epoch first
    expect(server.calls[1]).toEqual(expect.arrayContaining([{ id: 'epoch.1', revision: 1 }, { id: 'e1.mechanic.coin', revision: 1 }]));
    expect(seenIds(a.storage)).toEqual(['mechanic.coin']);
  });

  test('a second reset opens the next epoch above the account one, from any device', async () => {
    const server = fakeSeenServer({ 'epoch.3': { revision: 1, first_seen_at: '2026-12-10T00:00:00.000Z' } });
    const a = device(server, { [resolveFirstTimeEpochKey(SCOPE)]: '1' });
    reset(a.storage);
    await a.sync.sync();
    expect(a.storage.getItem(resolveFirstTimeEpochKey(SCOPE))).toBe('4');
    expect(server.markers.has('epoch.4')).toBe(true);
  });

  test('the 2026-12-12 replay time (replay.v1) never opens an epoch; it keeps its device-only cut until the account moves on', async () => {
    expect(resolveLegacyFirstTimeReplayKey(SCOPE)).not.toBe(resolveFirstTimeReplayKey(SCOPE));
    const server = fakeSeenServer({
      'mechanic.wrap': { revision: 1, first_seen_at: '2026-12-10T00:00:00.000Z' }, // before the old reset: stays hidden here
      'mechanic.gate': { revision: 1, first_seen_at: '2026-12-14T00:00:00.000Z' } // after it: merges
    });
    const legacyKey = resolveLegacyFirstTimeReplayKey(SCOPE);
    const a = device(server, {
      [legacyKey]: '2026-12-12T12:00:00.000Z',
      [seenKey]: serializeTutorialAcks({ 'mechanic.coin': ack(1, '2026-12-13T10:00:00.000Z') }) // cards already re-seen locally
    });
    const b = device(server, { [seenKey]: serializeTutorialAcks({ 'tip.trail': ack(1, '2026-12-11T10:00:00.000Z') }) });
    await a.sync.sync();
    expect(a.storage.getItem(resolveFirstTimeEpochKey(SCOPE))).toBeNull(); // no epoch opened
    expect([...server.markers.keys()].some((id) => id.startsWith('epoch.'))).toBe(false);
    expect(server.calls[0]).toEqual([{ id: 'mechanic.coin', revision: 1 }]); // bare epoch-0 id, no bump pull first
    expect(seenIds(a.storage)).toEqual(['mechanic.coin', 'mechanic.gate']);
    expect(a.storage.getItem(legacyKey)).toBe('2026-12-12T12:00:00.000Z');
    await b.sync.sync();
    expect(seenIds(b.storage)).toEqual(['mechanic.coin', 'mechanic.gate', 'mechanic.wrap', 'tip.trail']); // B does not replay

    // A real reset on B moves the account to epoch 1: A adopts it and drops the old time.
    reset(b.storage);
    await b.sync.sync();
    await a.sync.sync();
    expect(a.storage.getItem(resolveFirstTimeEpochKey(SCOPE))).toBe('1');
    expect(a.storage.getItem(legacyKey)).toBeNull();
    expect(seenIds(a.storage)).toEqual([]);
  });

  test('a second reset that lands during the epoch pull is not undone: nothing stale is pushed, the next sync opens the next epoch', async () => {
    const server = fakeSeenServer({ 'mechanic.wrap': { revision: 1, first_seen_at: '2026-12-10T00:00:00.000Z' } });
    const storage = memoryStorage();
    reset(storage, '2026-12-17T11:00:00.000Z');
    let first = true;
    const transport: LegacyAccountSyncTransport = {
      rpc: async (name, args) => {
        const answer = await server.transport.rpc(name, args);
        if (first) {
          first = false;
          see(storage, 'mechanic.coin'); // seen after the first reset ...
          reset(storage, '2026-12-17T11:00:05.000Z'); // ... then cleared by a second one while the pull is out
        }
        return answer;
      }
    };
    const sync = createLegacyFirstTimeAccountSync({ userId: USER, storage, transport, scheduler: scheduler() });
    await sync.sync();
    expect(server.calls).toEqual([[]]); // only the pull; nothing pushed from the pre-call record
    expect(storage.getItem(resolveFirstTimeReplayKey(SCOPE))).toBe('2026-12-17T11:00:05.000Z');
    expect(seenIds(storage)).toEqual([]);
    await sync.sync();
    expect(storage.getItem(resolveFirstTimeEpochKey(SCOPE))).toBe('2');
    expect(storage.getItem(resolveFirstTimeReplayKey(SCOPE))).toBeNull();
    expect(seenIds(storage)).toEqual([]);
    expect([...server.markers.keys()].filter((id) => id.includes('mechanic.coin'))).toEqual([]);
  });

  test('a card acked while the epoch pull is out travels in the new epoch (record re-read after the bump)', async () => {
    const server = fakeSeenServer();
    const storage = memoryStorage();
    reset(storage);
    let first = true;
    const transport: LegacyAccountSyncTransport = {
      rpc: async (name, args) => {
        const answer = await server.transport.rpc(name, args);
        if (first) { first = false; see(storage, 'mechanic.coin'); }
        return answer;
      }
    };
    await createLegacyFirstTimeAccountSync({ userId: USER, storage, transport, scheduler: scheduler() }).sync();
    expect(server.markers.has('e1.mechanic.coin')).toBe(true);
    expect(seenIds(storage)).toEqual(['mechanic.coin']);
  });

  test('a reset while the call is out is not undone by that call', async () => {
    const server = fakeSeenServer({ 'mechanic.wrap': { revision: 1, first_seen_at: '2026-12-10T00:00:00.000Z' } });
    const storage = memoryStorage();
    const transport: LegacyAccountSyncTransport = {
      rpc: async (name, args) => {
        const answer = await server.transport.rpc(name, args);
        reset(storage);
        return answer;
      }
    };
    await createLegacyFirstTimeAccountSync({ userId: USER, storage, transport, scheduler: scheduler() }).sync();
    expect(seenIds(storage)).toEqual([]);
    expect(storage.getItem(resolveFirstTimeReplayKey(SCOPE))).not.toBeNull(); // the next sync opens the epoch
  });

  test('server marker cap reached: the epoch marker is refused, the reset still holds on this device', async () => {
    const seed: Record<string, { revision: number; first_seen_at: string }> = {};
    for (let i = 0; i < SEEN_SYNC_ACCOUNT_MARKER_CAP; i += 1) seed[`old.card${i}`] = { revision: 1, first_seen_at: '2026-12-10T00:00:00.000Z' };
    const server = fakeSeenServer(seed, null, SEEN_SYNC_ACCOUNT_MARKER_CAP);
    const a = device(server);
    reset(a.storage);
    await a.sync.sync();
    expect(server.markers.has('epoch.1')).toBe(false);
    expect(a.storage.getItem(resolveFirstTimeEpochKey(SCOPE))).toBe('1');
    expect(seenIds(a.storage)).toEqual([]); // none of the 512 epoch-0 markers come back
    await a.sync.sync();
    expect(seenIds(a.storage)).toEqual([]);
  });

  test('wire ids: encode/decode round-trip, and no registry or Guide id looks encoded', () => {
    expect(encodeSeenMarkerId('met/mechanic.coin', 2)).toBe('met/e2.mechanic.coin');
    expect(encodeSeenMarkerId('mechanic.coin', 0)).toBe('mechanic.coin');
    expect(encodeSeenMarkerId('e1.mechanic.coin', 0)).toBeNull();
    expect(decodeSeenMarkerId('guide-viewed/e7.coin')).toEqual({ epoch: 7, localId: 'guide-viewed/coin' });
    expect(decodeSeenMarkerId('epoch.12')).toEqual({ epochMarker: 12 });
    expect(decodeSeenMarkerId('mechanic.coin')).toEqual({ epoch: 0, localId: 'mechanic.coin' });
    const ids = [
      ...LEGACY_FIRST_TIME_CARDS.flatMap((card) => [String(card.id), card.token.id, `met/${card.token.id}`]),
      ...LEGACY_GUIDE_ROWS.map((row) => `guide-viewed/${row.id}`)
    ];
    expect(ids.length).toBeGreaterThan(10);
    for (const id of ids) {
      expect(SEEN_SYNC_ENCODED_ID_PATTERN.test(id), id).toBe(false);
      expect(encodeSeenMarkerId(id, 999), id).not.toBeNull();
    }
  });

  test('the session wrapper writes the replay request on Show tips again and asks for a sync (and on a level start)', () => {
    const storage = memoryStorage();
    let cleared = 0;
    let started = 0;
    const session = { enabled: true, preview: false, showTipsAgain: () => { cleared += 1; }, startLevel: () => { started += 1; return null; } } as unknown as LegacyFirstTimeSession;
    let asks = 0;
    const fakeSync = { userId: USER, scope: SCOPE, stoppedBy: null, sync: async () => undefined, schedule: () => { asks += 1; }, dispose: () => undefined };
    const wrapped = withLegacyFirstTimeAccountSync(session, fakeSync, storage);
    wrapped.startLevel(0);
    wrapped.showTipsAgain();
    expect([cleared, started, asks]).toEqual([1, 1, 3]);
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
