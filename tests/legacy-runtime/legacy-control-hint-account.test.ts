/**
 * The level-1 control hint follows the account (2026-12-18, Zac: "everything account based"): one seen marker per input class
 * (`level-1.controls.touch` / `.keys`) in the first-time record, over the existing seen-marker channel. Covers the pure
 * class rules, the record, the one-time adoption of the old per-device ack, the two-device scenario through the real sync,
 * Reset / Show tips again, the guest merge, and the presenter reading the record (and falling back to the device ack).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  LEGACY_CONTROL_HINT_CLASSES,
  LEGACY_CONTROL_HINT_DEVICE_ID,
  LEGACY_CONTROL_HINT_TOKEN,
  resolveLegacyControlHintClass,
  resolveLegacyControlHintMarkerId,
  type LegacyControlHintClass,
  type LegacyControlHintInput
} from '../../src/legacy-runtime/legacyControlHint.ts';
import {
  LEGACY_CONTROL_HINT_ADOPTED_KEY,
  adoptLegacyControlHintDeviceAck,
  createLegacyControlHintAccountRecord,
  resolveLegacyControlHintRecordForScene
} from '../../src/legacy-runtime/legacyControlHintAccountRecord.ts';
import {
  getLegacyControlHintRecord,
  setLegacyControlHintRecordProvider,
  type LegacyControlHintRecord
} from '../../src/legacy-runtime/legacyControlHintRecordBridge.ts';
import {
  createLegacyFirstTimeAccountSync,
  decodeSeenMarkerId,
  encodeSeenMarkerId,
  SEEN_SYNC_ENCODED_ID_PATTERN,
  SEEN_SYNC_ID_PATTERN,
  SEEN_SYNC_PREFERENCE_ID_PATTERN,
  writeFirstTimeReplay,
  type SeenSyncScheduler
} from '../../src/legacy-runtime/legacyFirstTimeSync.ts';
import {
  createLegacyFirstTimeStore,
  mergeLegacyFirstTimeGuestRecord,
  resolveFirstTimeSeenStorageKey
} from '../../src/legacy-runtime/legacyFirstTimeStore.ts';
import { resolveFirstTimeCard } from '../../src/legacy-runtime/legacyFirstTimeCards.ts';
import type { LegacyAccountSyncRpcResult, LegacyAccountSyncTransport } from '../../src/legacy-runtime/legacyAccountSyncTransport.ts';
import { LEGACY_CONTROL_HINT_ELEMENT_ID, installLegacyControlHint } from '../../src/render/legacyControlHintOverlay.ts';
import { createTutorialAckStore } from '../../src/tutorial/tutorialAckStore.ts';

const USER = '00000000-0000-4000-8000-0000000000c3';
const SCOPE = `user:${USER}`;
const DEVICE_KEY = 'mazer.tutorial.acks:device';

const memoryStorage = (seed: Record<string, string> = {}) => {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); }
  };
};
type Mem = ReturnType<typeof memoryStorage>;

/** A fake of mazer_seen_sync_v1: union, max revision (same shape as tests/reset/legacy-first-time-account-sync.test.ts). */
const fakeSeenServer = () => {
  const markers = new Map<string, { revision: number; first_seen_at: string }>();
  const transport: LegacyAccountSyncTransport = {
    rpc: async (_name, args): Promise<LegacyAccountSyncRpcResult> => {
      for (const { id, revision } of args.p_markers as { id: string; revision: number }[]) {
        const existing = markers.get(id);
        if (!existing) markers.set(id, { revision, first_seen_at: '2026-12-18T09:00:00.000Z' });
        else if (existing.revision < revision) existing.revision = revision;
      }
      return { data: { markers: [...markers].map(([id, m]) => ({ id, ...m })), results: [] }, error: null };
    }
  };
  return { transport, markers };
};
const scheduler = (): SeenSyncScheduler => ({ setTimeout: (_run, ms) => ms, clearTimeout: () => undefined, now: () => 0 });

/** One device of the account: its own storage, the real first-time store and sync, the hint's account record on top. */
const device = (server: ReturnType<typeof fakeSeenServer>, seed: Record<string, string> = {}) => {
  const storage = memoryStorage(seed);
  const store = createLegacyFirstTimeStore({ storage, scope: SCOPE });
  const sync = createLegacyFirstTimeAccountSync({ userId: USER, storage, transport: server.transport, scheduler: scheduler() });
  const saved = vi.fn();
  const record = createLegacyControlHintAccountRecord(store, storage, saved);
  /** Reset / Show tips again on this device: clear the record and ask for the epoch bump (what the flow and the guide do). */
  const reset = (): void => {
    store.clear();
    writeFirstTimeReplay(storage, SCOPE, '2026-12-18T10:00:00.000Z');
  };
  return { storage, store, sync, record, saved, reset };
};

afterEach(() => {
  setLegacyControlHintRecordProvider(null);
  vi.unstubAllGlobals();
});

describe('the host provider (the scene first-time session)', () => {
  const sceneOn = (storage: Mem) => ({
    authSnapshot: { userId: null, status: 'signed-out' as const },
    resolveBrowserLocalStorage: () => storage
  });

  it('hands out the guest account record while the first-time system is on, and persists it', () => {
    const storage = memoryStorage();
    vi.stubGlobal('window', { location: { search: '' }, localStorage: storage });
    const scene = sceneOn(storage);
    const record = resolveLegacyControlHintRecordForScene(scene);
    expect(record).not.toBeNull();
    expect(resolveLegacyControlHintRecordForScene(scene)).toBe(record);
    record!.markSeen('touch');
    expect(storage.map.get(resolveFirstTimeSeenStorageKey('guest'))).toContain('level-1.controls.touch');
    expect(storage.map.has(DEVICE_KEY)).toBe(false);
    expect(resolveLegacyControlHintRecordForScene(sceneOn(storage))!.isSeen('touch')).toBe(true);
  });

  it('is null with first-time cards off (?lab=off) and on a Level Preview route, so the device ack stays in charge', () => {
    for (const search of ['?lab=off', '?previewLevel=1']) {
      const storage = memoryStorage();
      vi.stubGlobal('window', { location: { search }, localStorage: storage });
      expect(resolveLegacyControlHintRecordForScene(sceneOn(storage)), search).toBeNull();
    }
  });
});

describe('input classes and marker ids', () => {
  it('touch is its own class; mouse, keys and neutral are the desktop class', () => {
    const expected: Record<LegacyControlHintInput, LegacyControlHintClass> = { touch: 'touch', mouse: 'keys', keys: 'keys', neutral: 'keys' };
    for (const [input, cls] of Object.entries(expected)) expect(resolveLegacyControlHintClass(input as LegacyControlHintInput)).toBe(cls);
    expect(LEGACY_CONTROL_HINT_CLASSES).toEqual(['touch', 'keys']);
  });

  it('marker ids are valid seen-sync ids, never look encoded or like a setting, and survive an epoch round trip', () => {
    for (const cls of LEGACY_CONTROL_HINT_CLASSES) {
      const id = resolveLegacyControlHintMarkerId(cls);
      expect(id).toBe(`level-1.controls.${cls}`);
      expect(SEEN_SYNC_ID_PATTERN.test(id)).toBe(true);
      expect(SEEN_SYNC_ENCODED_ID_PATTERN.test(id)).toBe(false);
      expect(SEEN_SYNC_PREFERENCE_ID_PATTERN.test(id)).toBe(false);
      for (const epoch of [0, 1, 7]) expect(decodeSeenMarkerId(encodeSeenMarkerId(id, epoch)!)).toEqual({ epoch, localId: id });
    }
  });

  it('the registry card is account-wide by input, not per device', () => {
    expect(resolveFirstTimeCard('level-1.controls').store).toBe('account-by-input');
  });
});

describe('the account record', () => {
  it('a class acked here is seen here only for that class, and asks the sync for a push', () => {
    const a = device(fakeSeenServer());
    expect(a.record.isSeen('touch')).toBe(false);
    expect(a.record.isSeen('keys')).toBe(false);
    a.record.markSeen('touch');
    expect(a.record.isSeen('touch')).toBe(true);
    expect(a.record.isSeen('keys')).toBe(false);
    expect(a.saved).toHaveBeenCalledTimes(1);
    expect(a.storage.map.get(resolveFirstTimeSeenStorageKey(SCOPE))).toContain('level-1.controls.touch');
    expect(a.storage.map.has(DEVICE_KEY)).toBe(false);
  });

  it('never throws when the record cannot be read or written', () => {
    const throwing = { isSeen: () => { throw new Error('boom'); }, markSeen: () => { throw new Error('boom'); } };
    const record = createLegacyControlHintAccountRecord(throwing as never, memoryStorage(), () => { throw new Error('boom'); });
    expect(record.isSeen('touch')).toBe(false);
    expect(() => record.markSeen('touch')).not.toThrow();
  });
});

describe('two devices of one account (the replay-on-every-device rule)', () => {
  it('touch acked on phone A is seen on phone B, but a computer still shows the keys hint once', async () => {
    const server = fakeSeenServer();
    const phoneA = device(server);
    const phoneB = device(server);
    const computer = device(server);
    phoneA.record.markSeen('touch');
    await phoneA.sync.sync();
    await phoneB.sync.sync();
    await computer.sync.sync();
    expect(phoneB.record.isSeen('touch')).toBe(true);
    expect(computer.record.isSeen('touch')).toBe(true);
    expect(phoneB.record.isSeen('keys')).toBe(false);
    expect(computer.record.isSeen('keys')).toBe(false);
    computer.record.markSeen('keys');
    await computer.sync.sync();
    await phoneA.sync.sync();
    expect(phoneA.record.isSeen('keys')).toBe(true);
    expect(server.markers.has('level-1.controls.touch')).toBe(true);
    expect(server.markers.has('level-1.controls.keys')).toBe(true);
  });

  it('Reset / Show tips again on one device replays the hint on every device (both classes)', async () => {
    const server = fakeSeenServer();
    const a = device(server);
    const b = device(server);
    a.record.markSeen('touch');
    a.record.markSeen('keys');
    await a.sync.sync();
    await b.sync.sync();
    expect(b.record.isSeen('touch')).toBe(true);

    a.reset();
    expect(a.record.isSeen('touch')).toBe(false);
    await a.sync.sync();
    await b.sync.sync();
    expect(b.record.isSeen('touch')).toBe(false);
    expect(b.record.isSeen('keys')).toBe(false);

    // Acked again after the replay: it sticks, here and on the other device.
    b.record.markSeen('touch');
    await b.sync.sync();
    await a.sync.sync();
    expect(a.record.isSeen('touch')).toBe(true);
    expect(a.record.isSeen('keys')).toBe(false);
  });

  it('offline: the local ack stands, and merges with what the account holds once a sync lands', async () => {
    const server = fakeSeenServer();
    const a = device(server);
    const b = device(server);
    b.record.markSeen('touch'); // B never syncs while offline
    a.record.markSeen('keys');
    await a.sync.sync();
    expect(b.record.isSeen('touch')).toBe(true);
    expect(b.record.isSeen('keys')).toBe(false);
    await b.sync.sync();
    expect(b.record.isSeen('keys')).toBe(true); // union
    await a.sync.sync();
    expect(a.record.isSeen('touch')).toBe(true);
  });
});

describe('signed out keeps a local record and merges on sign-in', () => {
  it('a guest ack follows the player into the account', () => {
    const storage = memoryStorage();
    const guest = createLegacyControlHintAccountRecord(createLegacyFirstTimeStore({ storage, scope: 'guest' }), storage, () => undefined);
    guest.markSeen('touch');
    const user = createLegacyControlHintAccountRecord(createLegacyFirstTimeStore({ storage, scope: SCOPE }), storage, () => undefined);
    expect(user.isSeen('touch')).toBe(false);
    expect(mergeLegacyFirstTimeGuestRecord(storage, SCOPE).changed).toBe(true);
    expect(user.isSeen('touch')).toBe(true);
    expect(user.isSeen('keys')).toBe(false);
  });
});

describe('migration of the old per-device ack', () => {
  const ackedDevice = (): Mem => {
    const storage = memoryStorage();
    createTutorialAckStore({ storage, accountId: LEGACY_CONTROL_HINT_DEVICE_ID }).acknowledge(LEGACY_CONTROL_HINT_TOKEN);
    expect(storage.map.has(DEVICE_KEY)).toBe(true);
    return storage;
  };

  it('a device that acked the hint is not re-shown it: the ack becomes the marker for that device\'s class', () => {
    const storage = ackedDevice();
    const deviceKeyBefore = storage.map.get(DEVICE_KEY);
    const a = device(fakeSeenServer(), Object.fromEntries(storage.map));
    expect(a.record.isSeen('touch')).toBe(true);
    // Only that class: the other input class is still new to the account.
    expect(a.record.isSeen('keys')).toBe(false);
    expect(a.storage.map.get(DEVICE_KEY)).toBe(deviceKeyBefore); // left untouched (old client, ?lab=off)
    expect(a.storage.map.get(LEGACY_CONTROL_HINT_ADOPTED_KEY)).toBe('touch');
    expect(a.storage.map.get(resolveFirstTimeSeenStorageKey(SCOPE))).toContain('level-1.controls.touch');
  });

  it('a desktop device adopts it as the keys class', () => {
    const storage = ackedDevice();
    const a = device(fakeSeenServer(), Object.fromEntries(storage.map));
    expect(a.record.isSeen('keys')).toBe(true);
    expect(a.record.isSeen('touch')).toBe(false);
  });

  it('is adopted once: Reset / Show tips again afterwards really replays the hint on this device', async () => {
    const storage = ackedDevice();
    const server = fakeSeenServer();
    const a = device(server, Object.fromEntries(storage.map));
    expect(a.record.isSeen('touch')).toBe(true);
    await a.sync.sync();
    a.reset();
    await a.sync.sync();
    // A fresh page (new record object) on the same device: the device ack must not bring the hint back as seen.
    const afterReload = createLegacyControlHintAccountRecord(a.store, a.storage, () => undefined);
    expect(afterReload.isSeen('touch')).toBe(false);
    expect(afterReload.isSeen('keys')).toBe(false);
  });

  it('adopts even when another device already synced the marker, so a later Reset / Show tips again still replays here', async () => {
    // Review finding 2026-12-18: the store answered true first, adoption never ran, the flag was never set, and the
    // replay was cancelled on this device (and pushed back to the others) by a late re-adoption of the old ack.
    const storage = ackedDevice();
    const server = fakeSeenServer();
    const b = device(server);
    b.record.markSeen('touch');
    await b.sync.sync();
    const a = device(server, Object.fromEntries(storage.map));
    await a.sync.sync();
    expect(a.record.isSeen('touch')).toBe(true); // seen via B's marker
    expect(a.storage.map.get(LEGACY_CONTROL_HINT_ADOPTED_KEY)).toBe('touch'); // and the old ack is spent anyway

    a.reset();
    await a.sync.sync();
    await b.sync.sync();
    // A fresh page on A: the old device ack must not come back as seen, so the replay happens here...
    const afterReload = createLegacyControlHintAccountRecord(a.store, a.storage, () => undefined);
    expect(afterReload.isSeen('touch')).toBe(false);
    await a.sync.sync();
    await b.sync.sync();
    // ...and on B (nothing re-adopted on A got pushed back).
    expect(b.record.isSeen('touch')).toBe(false);
  });

  it('a device with no old ack adopts nothing and sets no flag; adoption never throws', () => {
    const storage = memoryStorage();
    const store = createLegacyFirstTimeStore({ storage, scope: SCOPE });
    expect(adoptLegacyControlHintDeviceAck(storage, store, 'touch')).toBe(false);
    expect(storage.map.has(LEGACY_CONTROL_HINT_ADOPTED_KEY)).toBe(false);
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => undefined, removeItem: () => undefined };
    expect(adoptLegacyControlHintDeviceAck(broken, store, 'touch')).toBe(false);
  });

  it('the adopted marker travels: another device of the account is not shown the hint either', async () => {
    const storage = ackedDevice();
    const server = fakeSeenServer();
    const phone = device(server, Object.fromEntries(storage.map));
    const other = device(server);
    phone.record.isSeen('touch');
    await phone.sync.sync();
    await other.sync.sync();
    expect(other.record.isSeen('touch')).toBe(true);
  });
});

describe('the presenter reads the account record', () => {
  /** Minimal window (pill path: first-time cards off in node) with a spy device storage and a manual poll tick. */
  const fakeWindow = (seeded: Record<string, string> = {}, desktop = false) => {
    const stored = new Map(Object.entries(seeded));
    const body: { id: string; remove: () => void }[] = [];
    const listeners = new Map<string, (event: unknown) => void>();
    let tick: () => void = () => undefined;
    const win = {
      location: { search: '?level1=today' }, // text hint under test; Level 1 redo C (default) swaps it for the wordless guide
      localStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => { stored.set(key, value); },
        removeItem: (key: string) => { stored.delete(key); }
      },
      document: {
        body: { append: (node: { id: string; remove: () => void }) => { body.push(node); } },
        createElement: () => {
          const node = {
            id: '', textContent: '', style: {} as Record<string, string>,
            setAttribute: () => undefined, append: () => undefined,
            remove: () => { const at = body.indexOf(node); if (at >= 0) body.splice(at, 1); }
          };
          return node;
        }
      },
      navigator: desktop
        ? { maxTouchPoints: 0, userAgent: 'Mozilla/5.0 (Windows NT 10.0)' }
        : { maxTouchPoints: 5, userAgent: 'Mozilla/5.0 (iPhone; Mobile)' },
      // A computer reports a fine pointer with hover (the neutral line); a phone a coarse one.
      matchMedia: (query: string) => ({ matches: desktop ? /pointer: fine|hover: hover/.test(query) : /pointer: coarse/.test(query) }),
      performance: { now: () => 0 },
      requestAnimationFrame: (fn: () => void) => { fn(); return 1; },
      setInterval: (fn: () => void) => { tick = fn; return 1; },
      clearInterval: () => undefined,
      setTimeout: (fn: () => void) => { fn(); return 1; },
      addEventListener: (type: string, fn: (event: unknown) => void) => { listeners.set(type, fn); },
      removeEventListener: (type: string) => { listeners.delete(type); }
    };
    const scene = { mode: 'play', overlay: 'none', progressionState: { tracks: { player: { level: '1' } } } };
    const dispose = installLegacyControlHint(win as never, { scene: { getScene: () => scene } });
    return {
      stored, dispose,
      tick: () => tick(),
      hint: () => body.find((node) => node.id === LEGACY_CONTROL_HINT_ELEMENT_ID),
      move: () => listeners.get('keydown')?.({ key: 'ArrowUp', isTrusted: true, target: null }),
      drag: () => {
        listeners.get('pointerdown')?.({ pointerType: 'touch', clientX: 0, clientY: 0 });
        listeners.get('pointermove')?.({ clientX: 0, clientY: 80 });
      }
    };
  };

  /** A record backed by a plain set, as the host's provider would hand out. */
  const setRecord = (): { seen: Set<string>; markSeen: ReturnType<typeof vi.fn> } => {
    const seen = new Set<string>();
    const markSeen = vi.fn((cls: LegacyControlHintClass) => { seen.add(cls); });
    const record: LegacyControlHintRecord = { isSeen: (cls) => seen.has(cls), markSeen };
    setLegacyControlHintRecordProvider(() => record);
    return { seen, markSeen };
  };

  it('with no provider (first-time system off, host not loaded, preview) the per-device ack decides, unchanged', () => {
    expect(getLegacyControlHintRecord({})).toBeNull();
    const page = fakeWindow();
    page.tick();
    expect(page.hint()).toBeDefined();
    page.move();
    expect(page.stored.get(DEVICE_KEY)).toContain(LEGACY_CONTROL_HINT_TOKEN.id);
    page.dispose();
  });

  it('a provider that answers null also keeps the per-device ack', () => {
    setLegacyControlHintRecordProvider(() => null);
    const page = fakeWindow();
    page.tick();
    page.move();
    expect(page.stored.get(DEVICE_KEY)).toContain(LEGACY_CONTROL_HINT_TOKEN.id);
    page.dispose();
  });

  it('a touch hint seen on the account is not shown; acking writes the account class, not the device key', () => {
    const { seen, markSeen } = setRecord();
    const page = fakeWindow();
    page.tick();
    expect(page.hint()).toBeDefined();
    page.drag();
    expect(markSeen).toHaveBeenCalledWith('touch');
    expect(page.stored.has(DEVICE_KEY)).toBe(false);
    page.tick();
    expect(page.hint()).toBeUndefined();
    // Another phone, same account: the marker is there already, so nothing shows.
    const other = fakeWindow();
    other.tick();
    expect(other.hint()).toBeUndefined();
    expect(seen.has('touch')).toBe(true);
    page.dispose();
    other.dispose();
  });

  it('a computer is still shown the keys hint once after the touch hint was seen', () => {
    const { seen } = setRecord();
    seen.add('touch');
    const desktop = fakeWindow({}, true);
    // A computer reads as the keys class (neutral line): the touch marker does not hide its hint.
    desktop.tick();
    expect(desktop.hint()).toBeDefined();
    desktop.move();
    expect(seen.has('keys')).toBe(true);
    desktop.dispose();
  });

  it('a marker that arrives while the hint is showing (a sync from another device) takes it off; a replay brings it back', () => {
    const { seen } = setRecord();
    const page = fakeWindow();
    page.tick();
    expect(page.hint()).toBeDefined();
    seen.add('touch');
    page.tick();
    expect(page.hint()).toBeUndefined();
    seen.clear(); // Reset / Show tips again (here or on another device)
    page.tick();
    expect(page.hint()).toBeDefined();
    page.dispose();
  });
});
