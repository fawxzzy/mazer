import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, describe, expect, test } from 'vitest';
import {
  LEGACY_PREFERENCE_VALUE_PREFS,
  PREFERENCE_SYNC_ID_PREFIX,
  accountHasPreferenceFlag,
  createLegacyPreferenceAccountSync,
  decidePreferenceValue,
  encodePreferenceValueId,
  isPreferenceMarkerId,
  nextPreferenceVersion,
  parsePreferenceSyncBases,
  resetLegacyPreferenceAccountSyncsForTests,
  resolveAccountDismissedLevel,
  resolveAccountPreferenceVersion,
  resolvePreferenceSyncStateKey,
  type LegacyPreferenceDevice,
  type LegacyPreferenceValueName
} from '../../src/legacy-runtime/legacyPreferenceSync';
import { createLegacyPreferenceDevice } from '../../src/legacy-runtime/legacyPreferenceSyncStores';
import {
  SEEN_SYNC_ID_PATTERN,
  SEEN_SYNC_PREFERENCE_ID_PATTERN,
  encodeSeenMarkerId,
  selectSeenEpochMarkers,
  type SeenServerMarker,
  type SeenSyncScheduler
} from '../../src/legacy-runtime/legacyFirstTimeSync';
import { LEGACY_GAME_MODES } from '../../src/legacy-runtime/legacyGameModes';
import { readDarkModePreference } from '../../src/legacy-runtime/legacyDarkModePreference';
import { readLegacyFloatingAnchorPreference } from '../../src/legacy-runtime/legacyFloatingAnchorPreference';
import { readLegacyRatingPromptRecord, writeLegacyRatingPromptRecord, createLegacyRatingPromptRecord } from '../../src/legacy-runtime/legacyRatingPrompt';
import { claimLegacyPreferenceReload, LEGACY_PREFERENCE_RELOAD_KEY, LEGACY_PREFERENCE_RELOAD_MIN_MS } from '../../src/legacy-runtime/legacyPreferenceApply';
import { setLegacyAccountSyncTransportFactoryForTests, resolveLegacyPreferenceAccountSync } from '../../src/legacy-runtime/legacyAccountSync';
import type { LegacyAccountSyncRpcResult, LegacyAccountSyncTransport } from '../../src/legacy-runtime/legacyAccountSyncTransport';

const USER = '00000000-0000-4000-8000-0000000000c3';
// Account based, never device based (2026-12-18): the browser copies are per-account caches.
const DARK = `mazer.dark-mode.v1:user:${USER}`;
const ANCHOR = `mazer.floating-anchor.v1:user:${USER}`;
const SHARD = `mazer.shard.unlock-notice.seen.v1:user:${USER}`;
const AT = '2026-12-17T10:00:00.000Z';
const marker = (id: string, revision: number): SeenServerMarker => ({ id, revision, firstSeenAt: AT });

const memoryStorage = (seed: Record<string, string> = {}) => {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); }
  };
};

/** A fake of mazer_seen_sync_v1: union, max revision, optional marker cap. */
const fakeServer = (seed: Record<string, number> = {}, failWith: { code?: string; message: string } | null = null, cap = Number.POSITIVE_INFINITY) => {
  const markers = new Map(Object.entries(seed));
  const calls: { id: string; revision: number }[][] = [];
  const transport: LegacyAccountSyncTransport = {
    rpc: async (_name, args): Promise<LegacyAccountSyncRpcResult> => {
      const batch = args.p_markers as { id: string; revision: number }[];
      calls.push(batch);
      if (failWith) return { data: null, error: failWith };
      for (const { id, revision } of batch) {
        const held = markers.get(id);
        if (held === undefined && markers.size >= cap) continue;
        if (held === undefined || held < revision) markers.set(id, revision);
      }
      return { data: { markers: [...markers].map(([id, revision]) => ({ id, revision, first_seen_at: AT })) }, error: null };
    }
  };
  return { transport, markers, calls };
};

const scheduler = (): SeenSyncScheduler & { timers: number[]; clock: { now: number } } => {
  const timers: number[] = [];
  const clock = { now: 0 };
  return { timers, clock, setTimeout: (_run, ms) => { timers.push(ms); return ms; }, clearTimeout: () => undefined, now: () => clock.now };
};

/** A device whose stores are the real game stores over one fake localStorage. */
const device = (seed: Record<string, string> = {}) => {
  const storage = memoryStorage(seed);
  return { storage, device: createLegacyPreferenceDevice(storage, USER) };
};

const syncFor = (d: ReturnType<typeof device>, server: ReturnType<typeof fakeServer>) => createLegacyPreferenceAccountSync({
  userId: USER,
  storage: d.storage,
  device: d.device,
  transport: server.transport,
  scheduler: scheduler(),
  random: () => 0.5
});

afterEach(() => {
  resetLegacyPreferenceAccountSyncsForTests();
  setLegacyAccountSyncTransportFactoryForTests(null);
});

describe('wire ids', () => {
  test('every id a setting can produce fits the server regex (read from the migration) and the client one', () => {
    const sql = readFileSync('supabase/migrations/20261212155959_mazer_coin_seen_sync_v1.sql', 'utf8');
    const literal = /v_id !~ '(\^\(met\/\|guide-viewed\/\)\?[^']+)'/.exec(sql)?.[1];
    expect(literal).toBeDefined();
    const server = new RegExp(literal as string);
    const ids: string[] = ['pref.rated', 'pref.shard', 'pref.rdis'];
    for (const [name, spec] of Object.entries(LEGACY_PREFERENCE_VALUE_PREFS)) {
      for (const token of spec.tokens) {
        for (const generation of [0, 1, 999999]) ids.push(encodePreferenceValueId(name as LegacyPreferenceValueName, generation, token));
      }
    }
    for (const id of ids) {
      expect(server.test(id), id).toBe(true);
      expect(SEEN_SYNC_ID_PATTERN.test(id), id).toBe(true);
    }
  });

  test('every game mode is a syncable token (a new mode must be listed)', () => {
    for (const mode of LEGACY_GAME_MODES) expect(LEGACY_PREFERENCE_VALUE_PREFS.mode.tokens).toContain(mode.id);
  });

  test('the first-time sync prefix matches the settings sync prefix and never reads or writes pref ids', () => {
    expect(SEEN_SYNC_PREFERENCE_ID_PATTERN.test(PREFERENCE_SYNC_ID_PREFIX)).toBe(true);
    expect(isPreferenceMarkerId('pref.dark.g0.on')).toBe(true);
    expect(isPreferenceMarkerId('met/pref.x')).toBe(false);
    expect(selectSeenEpochMarkers([marker('pref.dark.g0.on', 3), marker('first-card', 1)], 0).map((m) => m.id)).toEqual(['first-card']);
    expect(encodeSeenMarkerId('pref.dark.g0.on', 0)).toBeNull();
    expect(encodeSeenMarkerId('pref.dark.g0.on', 2)).toBeNull();
    expect(encodeSeenMarkerId('first-card', 2)).toBe('e2.first-card');
  });
});

describe('versions', () => {
  test('the highest (generation, revision) is the account value; a tie goes to the default', () => {
    const m = [marker('pref.dark.g0.on', 2), marker('pref.dark.g0.off', 1)];
    expect(resolveAccountPreferenceVersion(m, 'dark')).toEqual({ generation: 0, revision: 2, value: 'on' });
    const tie = [marker('pref.dark.g0.on', 3), marker('pref.dark.g0.off', 3)];
    expect(resolveAccountPreferenceVersion(tie, 'dark')?.value).toBe('off');
    expect(resolveAccountPreferenceVersion([...tie].reverse(), 'dark')?.value).toBe('off');
    const anchorTie = [marker('pref.anchor.g0.on', 3), marker('pref.anchor.g0.off', 3)];
    expect(resolveAccountPreferenceVersion(anchorTie, 'anchor')?.value).toBe('on');
    expect(resolveAccountPreferenceVersion([marker('pref.dark.g1.off', 1), marker('pref.dark.g0.on', 900)], 'dark')).toEqual({ generation: 1, revision: 1, value: 'off' });
    expect(resolveAccountPreferenceVersion([marker('pref.dark.g0.maybe', 5), marker('pref.anchor.g0.on', 5)], 'dark')).toBeNull();
  });

  test('a change is written one above what the account holds, with a new generation past the revision cap', () => {
    expect(nextPreferenceVersion(null, 'on')).toEqual({ generation: 0, revision: 1, value: 'on' });
    expect(nextPreferenceVersion({ generation: 0, revision: 4, value: 'off' }, 'on')).toEqual({ generation: 0, revision: 5, value: 'on' });
    expect(nextPreferenceVersion({ generation: 2, revision: 1000, value: 'off' }, 'on')).toEqual({ generation: 3, revision: 1, value: 'on' });
  });

  test('flags and the dismissed level read from the answer', () => {
    expect(accountHasPreferenceFlag([marker('pref.rated', 1)], 'rated')).toBe(true);
    expect(accountHasPreferenceFlag([marker('pref.rated', 1)], 'shard')).toBe(false);
    expect(resolveAccountDismissedLevel([marker('pref.rdis', 100), marker('pref.rdis', 50)])).toBe(100);
    expect(resolveAccountDismissedLevel([marker('pref.rdis', 5000)])).toBe(1000);
    expect(resolveAccountDismissedLevel([])).toBe(0);
  });

  test('kept bases parse defensively', () => {
    expect(parsePreferenceSyncBases(null)).toEqual({});
    expect(parsePreferenceSyncBases('not json')).toEqual({});
    expect(parsePreferenceSyncBases(JSON.stringify({ v: 2, base: {} }))).toEqual({});
    expect(parsePreferenceSyncBases(JSON.stringify({ v: 1, base: { dark: { generation: 0, revision: 2, value: 'on' }, anchor: { generation: 0, revision: 0, value: 'on' }, mode: { generation: 0, revision: 1, value: 'x' } } })))
      .toEqual({ dark: { generation: 0, revision: 2, value: 'on' } });
  });
});

describe('merge rule (decidePreferenceValue)', () => {
  const base = { generation: 0, revision: 2, value: 'on' };
  test('account empty: a non-default device value is pushed, the default is not', () => {
    expect(decidePreferenceValue('dark', 'on', undefined, null)).toEqual({ push: { generation: 0, revision: 1, value: 'on' } });
    expect(decidePreferenceValue('dark', 'off', undefined, null)).toEqual({});
    expect(decidePreferenceValue('anchor', 'off', undefined, null).push?.value).toBe('off');
    expect(decidePreferenceValue('anchor', 'on', undefined, null)).toEqual({});
  });
  test('first contact: the account wins', () => {
    expect(decidePreferenceValue('dark', 'off', undefined, { generation: 0, revision: 2, value: 'on' }).adopt).toBe('on');
    expect(decidePreferenceValue('dark', 'on', undefined, { generation: 0, revision: 2, value: 'on' })).toEqual({ base });
  });
  test('a change here since the last agreement wins; otherwise the account is adopted', () => {
    expect(decidePreferenceValue('dark', 'off', base, { generation: 0, revision: 5, value: 'on' }).push).toEqual({ generation: 0, revision: 6, value: 'off' });
    expect(decidePreferenceValue('dark', 'on', base, { generation: 0, revision: 5, value: 'off' }).adopt).toBe('off');
    expect(decidePreferenceValue('dark', 'on', base, { generation: 0, revision: 2, value: 'on' })).toEqual({});
    expect(decidePreferenceValue('dark', 'off', base, { generation: 0, revision: 5, value: 'off' }).push).toBeUndefined();
  });
});

describe('controller (offline-first, quiet)', () => {
  test('a second device adopts what the first one saved, and a later change travels back', async () => {
    const server = fakeServer();
    const first = device({ [DARK]: 'on', [ANCHOR]: 'off', [SHARD]: '1' });
    await syncFor(first, server).sync();
    expect([...server.markers.keys()].sort()).toEqual(['pref.anchor.g0.off', 'pref.dark.g0.on', 'pref.shard']);

    const second = device();
    const changed: string[] = [];
    const secondSync = syncFor(second, server);
    secondSync.subscribe((names) => changed.push(...names));
    await secondSync.sync();
    expect(readDarkModePreference(second.storage, USER)).toBe(true);
    expect(readLegacyFloatingAnchorPreference(second.storage, USER)).toBe(false);
    expect(second.storage.getItem(SHARD)).toBe('1');
    expect(changed.sort()).toEqual(['anchor', 'dark', 'shard']);

    // The second device switches dark mode off; the first adopts it at its next sync.
    second.storage.setItem(DARK, 'off');
    await secondSync.sync();
    expect(server.markers.get('pref.dark.g0.off')).toBe(2);
    await syncFor(first, server).sync();
    expect(readDarkModePreference(first.storage, USER)).toBe(false);
  });

  test('colour-blind mode and its one-time question follow the account (cb value pref, cbask flag)', async () => {
    const CB = `mazer.colour-blind.v1:user:${USER}`;
    const ASKED = `mazer.colour-blind-asked.v1:user:${USER}`;
    const server = fakeServer();
    const first = device({ [CB]: 'on', [ASKED]: '1' });
    await syncFor(first, server).sync();
    expect([...server.markers.keys()].sort()).toEqual(['pref.cb.g0.on', 'pref.cbask']);

    const second = device();
    const changed: string[] = [];
    const secondSync = syncFor(second, server);
    expect(secondSync.accountRead).toBe(false);
    secondSync.subscribe((names) => changed.push(...names));
    await secondSync.sync();
    expect(secondSync.accountRead).toBe(true);
    expect(second.storage.getItem(CB)).toBe('on');
    expect(second.storage.getItem(ASKED)).toBe('1');
    expect(changed.sort()).toEqual(['cb', 'cbask']);
    // Account based, never device based: nothing lands in a device-wide key.
    expect(second.storage.getItem('mazer.colour-blind.v1')).toBeNull();
    expect(second.storage.getItem('mazer.colour-blind-asked.v1')).toBeNull();

    // Off again on the second device; the first adopts it.
    second.storage.setItem(CB, 'off');
    await secondSync.sync();
    await syncFor(first, server).sync();
    expect(first.storage.getItem(CB)).toBe('off');
  });

  test('a device-wide colour-blind value is never a source: it is neither read nor pushed', async () => {
    const server = fakeServer();
    const d = device({ 'mazer.colour-blind.v1': 'on', 'mazer.colour-blind-asked.v1': '1' });
    const sync = syncFor(d, server);
    await sync.sync();
    expect([...server.markers.keys()].filter((id) => id.startsWith('pref.cb'))).toEqual([]);
    expect(sync.accountRead).toBe(true);
  });

  test('an empty per-account cache never pushes the default over the account value, even with a kept base', async () => {
    // The base says this device agreed on "on" earlier, but the cache is empty (new per-account key, or a retired
    // device-wide key): that is first contact, so the account value lands and nothing is pushed.
    for (const name of ['dark', 'anchor', 'cb'] as const) {
      const value = name === 'anchor' ? 'off' : 'on';
      const server = fakeServer({ [`pref.${name}.g0.${value}`]: 3 });
      const d = device({
        [resolvePreferenceSyncStateKey(`user:${USER}`)]: JSON.stringify({ v: 1, base: { [name]: { generation: 0, revision: 3, value } } })
      });
      await syncFor(d, server).sync();
      expect([...server.markers.keys()], name).toEqual([`pref.${name}.g0.${value}`]);
      expect(d.device.readValue(name), name).toBe(value);
    }
  });

  test('accountRead stays false while the account cannot be read', async () => {
    const sync = syncFor(device(), fakeServer({}, { message: 'network down' }));
    await sync.sync();
    expect(sync.accountRead).toBe(false);
  });

  test('first sign-in: nothing is lost either way (account value kept, device-only value pushed)', async () => {
    const server = fakeServer({ 'pref.dark.g0.on': 1 });
    const d = device({ [ANCHOR]: 'off' });
    await syncFor(d, server).sync();
    expect(readDarkModePreference(d.storage, USER)).toBe(true);
    expect(server.markers.get('pref.anchor.g0.off')).toBe(1);
  });

  test('two devices that changed from the same version converge on the default', async () => {
    const server = fakeServer();
    const a = device({ [DARK]: 'on' });
    const b = device();
    const syncA = syncFor(a, server);
    const syncB = syncFor(b, server);
    await syncA.sync();
    await syncB.sync();
    expect(readDarkModePreference(b.storage, USER)).toBe(true);
    a.storage.setItem(DARK, 'off');
    b.storage.setItem(DARK, 'on');
    // b "changed" to what it already was recorded as, so only a's change is real: a pushes off at r2, b adopts it.
    await syncA.sync();
    await syncB.sync();
    expect(readDarkModePreference(b.storage, USER)).toBe(false);
    expect(readDarkModePreference(a.storage, USER)).toBe(false);
  });

  test('rating prompt state: a saved rating and the dismissed level follow the account and only grow', async () => {
    const server = fakeServer({ 'pref.rated': 1, 'pref.rdis': 100 });
    const d = device();
    writeLegacyRatingPromptRecord(d.storage, USER, { submitted: false, dismissedAtLevel: 50, peakLevel: 60 });
    await syncFor(d, server).sync();
    expect(readLegacyRatingPromptRecord(d.storage, USER)).toEqual({ submitted: true, dismissedAtLevel: 100, peakLevel: 60 });

    const other = device();
    writeLegacyRatingPromptRecord(other.storage, USER, { submitted: false, dismissedAtLevel: 250, peakLevel: 260 });
    await syncFor(other, server).sync();
    expect(server.markers.get('pref.rdis')).toBe(250);
    expect(readLegacyRatingPromptRecord(other.storage, USER).submitted).toBe(true);
  });

  test('a rating record the browser cannot read is never written over', () => {
    const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => undefined };
    const dev = createLegacyPreferenceDevice(throwing, USER);
    expect(dev.readFlag('rated')).toBeNull();
    expect(dev.readDismissedLevel()).toBeNull();
    expect(dev.raiseFlag('rated')).toBe(false);
    expect(dev.raiseDismissedLevel(100)).toBe(false);
  });

  test('a change made while the call is out is kept and pushed next time', async () => {
    const server = fakeServer({ 'pref.dark.g0.on': 1 });
    const d = device();
    let flipped = false;
    const racing: LegacyPreferenceDevice = {
      ...d.device,
      readValue: (name) => {
        const value = d.device.readValue(name);
        if (name === 'dark' && !flipped) {
          flipped = true;
          d.storage.setItem(DARK, 'on');
        }
        return value;
      }
    };
    const sync = createLegacyPreferenceAccountSync({ userId: USER, storage: d.storage, device: racing, transport: server.transport, scheduler: scheduler() });
    await sync.sync();
    // The device value moved between the read and the write: the pulled value is not written over it.
    expect(readDarkModePreference(d.storage, USER)).toBe(true);
  });

  test('errors back off or stop and never touch a local value', async () => {
    const d = device({ [DARK]: 'on' });
    const sched = scheduler();
    const retry = createLegacyPreferenceAccountSync({ userId: USER, storage: d.storage, device: d.device, transport: fakeServer({}, { code: '57014', message: 'timeout' }).transport, scheduler: sched, random: () => 0.5 });
    await retry.sync();
    expect(retry.stoppedBy).toBeNull();
    expect(sched.timers).toEqual([2000]);
    for (const [code, stop] of [['28000', 'account'], ['PGRST202', 'unavailable'], ['22023', 'payload']] as const) {
      const s = createLegacyPreferenceAccountSync({ userId: USER, storage: d.storage, device: d.device, transport: fakeServer({}, { code, message: 'x' }).transport, scheduler: scheduler() });
      await s.sync();
      expect(s.stoppedBy).toBe(stop);
    }
    expect(readDarkModePreference(d.storage, USER)).toBe(true);
    expect(d.storage.map.has(resolvePreferenceSyncStateKey(`user:${USER}`))).toBe(false);
  });

  test('a push the server refuses (cap) is not confirmed and this device keeps its value', async () => {
    const server = fakeServer({ other: 1 }, null, 1);
    const d = device({ [DARK]: 'on' });
    await syncFor(d, server).sync();
    expect(readDarkModePreference(d.storage, USER)).toBe(true);
    expect(parsePreferenceSyncBases(d.storage.getItem(resolvePreferenceSyncStateKey(`user:${USER}`))).dark).toBeUndefined();
  });

  test('an unchanged setting costs one call and a repeat sync pushes nothing', async () => {
    const server = fakeServer();
    const d = device({ [DARK]: 'on' });
    const sync = syncFor(d, server);
    await sync.sync();
    const calls = server.calls.length;
    await sync.sync();
    expect(server.calls.length).toBe(calls + 1);
    expect(server.calls[server.calls.length - 1]).toEqual([]);
  });

  test('schedule is throttled to one sync per window', () => {
    const sched = scheduler();
    const sync = createLegacyPreferenceAccountSync({ userId: USER, storage: memoryStorage(), device: device().device, transport: fakeServer().transport, scheduler: sched });
    sync.schedule();
    sync.schedule();
    expect(sched.timers).toEqual([0]);
  });
});

describe('gate and storage scope', () => {
  test('a guest, a preview and a sync-off URL never reach the transport', () => {
    let built = 0;
    setLegacyAccountSyncTransportFactoryForTests(() => { built += 1; return fakeServer().transport; });
    const d = device();
    const base = { storage: d.storage, device: d.device, remoteProgressionEnabled: true, search: '' };
    expect(resolveLegacyPreferenceAccountSync({ ...base, snapshot: { status: 'guest', userId: null }, preview: false })).toBeNull();
    expect(resolveLegacyPreferenceAccountSync({ ...base, snapshot: { status: 'authenticated', userId: USER }, preview: true })).toBeNull();
    expect(resolveLegacyPreferenceAccountSync({ ...base, snapshot: { status: 'authenticated', userId: USER }, preview: false, search: '?accountSync=off' })).toBeNull();
    expect(built).toBe(0);
    expect(resolveLegacyPreferenceAccountSync({ ...base, snapshot: { status: 'authenticated', userId: USER }, preview: false })).not.toBeNull();
  });

  test('device-only stores are not in the synced key list', () => {
    const source = readFileSync('src/legacy-runtime/legacyPreferenceSyncStores.ts', 'utf8');
    for (const deviceOnly of ['mazer.settings', 'mazer.sound', 'mazer.coins', 'mazer.firsttime']) expect(source).not.toContain(`'${deviceOnly}`);
  });
});

describe('dark-mode reload guard', () => {
  test('at most one reload per window, and none without a tab-session store', () => {
    const store = memoryStorage();
    expect(claimLegacyPreferenceReload(100_000, store)).toBe(true);
    expect(store.getItem(LEGACY_PREFERENCE_RELOAD_KEY)).toBe('100000');
    expect(claimLegacyPreferenceReload(100_000 + LEGACY_PREFERENCE_RELOAD_MIN_MS - 1, store)).toBe(false);
    expect(claimLegacyPreferenceReload(100_000 + LEGACY_PREFERENCE_RELOAD_MIN_MS, store)).toBe(true);
    expect(claimLegacyPreferenceReload(1, null)).toBe(false);
    expect(claimLegacyPreferenceReload(1, { getItem: () => { throw new Error('x'); }, setItem: () => undefined })).toBe(false);
  });
});

describe('source pins', () => {
  const menu = readFileSync('src/scenes/MenuScene.ts', 'utf8');
  test('the menu polls once per frame, notifies on each setting change and forgets at shutdown', () => {
    expect(menu).toContain('this.syncLegacyPreferences();');
    expect(menu).toContain('forgetLegacyPreferenceSceneSync(this)');
    expect((menu.match(/notifyLegacyPreferenceChanged\(this\)/g) ?? []).length).toBeGreaterThanOrEqual(5);
  });
});

describe('marker set consumers (guard)', () => {
  // The seen-marker RPC returns ONE set that now also holds `pref.*` ids. Every module that reads the
  // set must ignore that namespace. A new consumer fails here until it is added AND made pref-aware.
  const KNOWN_CONSUMERS: Record<string, RegExp> = {
    'legacyAccountSyncTransport.ts': /LEGACY_SEEN_SYNC_RPC = /,
    'legacyFirstTimeSync.ts': /SEEN_SYNC_PREFERENCE_ID_PATTERN/,
    'legacyPreferenceSync.ts': /PREFERENCE_SYNC_ID_PREFIX/,
  };
  test('only the known modules touch the seen-marker RPC or ids, and each handles pref.* ids', () => {
    const dir = 'src/legacy-runtime';
    const touching = readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.ts'))
      .filter((f) => /mazer_seen_sync_v1|LEGACY_SEEN_SYNC_RPC|SEEN_SYNC_ID_PATTERN/.test(readFileSync(`${dir}/${f}`, 'utf8')))
      .map((f) => f.split(/[\/]/).pop() as string)
      .sort();
    expect(touching).toEqual(Object.keys(KNOWN_CONSUMERS).sort());
    for (const [file, handles] of Object.entries(KNOWN_CONSUMERS)) {
      expect(readFileSync(`${dir}/${file}`, 'utf8')).toMatch(handles);
    }
  });
});
