import { describe, expect, test, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  installMazerLazyChunkPrefetch,
  MAZER_IDLE_PREFETCH_BUSY_RECHECK_MS,
  MAZER_IDLE_PREFETCH_START_DELAY_MS,
  type MazerLazyChunk
} from '../../src/boot/lazyChunkPrefetch';
import { createLegacyInFlowNoticeHost } from '../../src/legacy-runtime/legacyInFlowNoticeHost';
import { createLegacyModeSelectLayer } from '../../src/legacy-runtime/legacyModeSelectLayer';
import {
  installMazerProductionServiceWorker,
  MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS,
  MAZER_SW_VISIBLE_UPDATE_INTERVAL_MS
} from '../../src/boot/serviceWorkerLifecycle';
import {
  installMazerStaleChunkRecovery,
  isMazerStaleChunkFetchError,
  isMazerStaleChunkReloadSafe,
  MAZER_STALE_CHUNK_RELOAD_GUARD_KEY,
  MAZER_STALE_CHUNK_RELOAD_GUARD_MS,
  resolveMazerStaleChunkOutcome,
  type MazerStaleChunkRecoveryOutcome
} from '../../src/boot/staleChunkRecovery';

// MAZER-PWA-010: an installed app gets new builds without a relaunch. Proven end to end on two real builds by
// scripts/analysis/verify-update-path.mjs; these pin the two hardening changes it led to.

const settle = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('more update-check triggers, one throttle (MAZER-PWA-010)', () => {
  const setupTriggers = async () => {
    const state = { visible: true, online: true, now: 5_000_000 };
    const visibility: Array<() => void> = [];
    const pageShow: Array<() => void> = [];
    const online: Array<() => void> = [];
    const timers: Array<{ listener: () => void; intervalMs: number }> = [];
    const update = vi.fn(async () => undefined);
    const onError = vi.fn();
    installMazerProductionServiceWorker({
      hostname: 'mazer.fawxzzy.com',
      readyState: 'complete',
      addLoadListener: vi.fn(),
      register: vi.fn(async () => ({ update })),
      resumeUpdate: {
        isVisible: () => state.visible,
        addVisibilityListener: (listener) => visibility.push(listener),
        now: () => state.now,
        addPageShowListener: (listener) => pageShow.push(listener),
        addOnlineListener: (listener) => online.push(listener),
        setRepeatingTimer: (listener, intervalMs) => timers.push({ listener, intervalMs }),
        isOnline: () => state.online
      }
    }, onError);
    // The boot check.
    await vi.waitFor(() => expect(update).toHaveBeenCalledOnce());
    const fire = async (listeners: Array<() => void>): Promise<void> => {
      listeners.forEach((listener) => listener());
      await settle();
    };
    return { fire, onError, online, pageShow, state, timers, update, visibility };
  };

  test('pageshow, online and the visible timer each check once the 60 s gap has passed', async () => {
    const { fire, online, pageShow, state, timers, update } = await setupTriggers();
    expect(pageShow).toHaveLength(1);
    expect(online).toHaveLength(1);
    expect(timers).toHaveLength(1);
    expect(timers[0]?.intervalMs).toBe(MAZER_SW_VISIBLE_UPDATE_INTERVAL_MS);

    state.now += MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS;
    await fire(pageShow);
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));

    state.now += MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS;
    await fire(online);
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(3));

    state.now += MAZER_SW_VISIBLE_UPDATE_INTERVAL_MS;
    await fire(timers.map((timer) => timer.listener));
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(4));
  });

  test('all triggers share the one 60 s throttle with the resume check', async () => {
    const { fire, online, pageShow, state, timers, update, visibility } = await setupTriggers();
    state.now += MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS;
    await fire(visibility);
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    state.now += MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS - 1;
    await fire(pageShow);
    await fire(online);
    await fire(timers.map((timer) => timer.listener));
    await fire(visibility);
    expect(update).toHaveBeenCalledTimes(2);
  });

  test('a hidden page never checks, whatever the trigger', async () => {
    const { fire, online, pageShow, state, timers, update } = await setupTriggers();
    state.visible = false;
    state.now += MAZER_SW_VISIBLE_UPDATE_INTERVAL_MS * 3;
    await fire(pageShow);
    await fire(online);
    await fire(timers.map((timer) => timer.listener));
    expect(update).toHaveBeenCalledOnce();
  });

  test('a failed check from a new trigger is silent (no cache warning)', async () => {
    const { fire, onError, online, state, update } = await setupTriggers();
    update.mockRejectedValueOnce(new Error('offline'));
    state.now += MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS;
    await fire(online);
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    await settle();
    expect(onError).not.toHaveBeenCalled();
  });

  test('an offline trigger does not use up the throttle: coming back online checks at once', async () => {
    const { fire, online, state, update, visibility } = await setupTriggers();
    state.now += MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS;
    state.online = false;
    await fire(visibility);
    expect(update).toHaveBeenCalledOnce();
    state.now += 5_000;
    state.online = true;
    await fire(online);
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
  });

  test('a check that fails gives the throttle back, so the next trigger retries at once', async () => {
    const { fire, online, state, update, visibility } = await setupTriggers();
    update.mockRejectedValueOnce(new Error('Failed to update a ServiceWorker: network'));
    state.now += MAZER_SW_RESUME_UPDATE_MIN_INTERVAL_MS;
    await fire(visibility);
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    await settle();
    state.now += 3_000;
    await fire(online);
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(3));
    // That one succeeded, so the throttle holds again.
    await settle();
    state.now += 3_000;
    await fire(visibility);
    expect(update).toHaveBeenCalledTimes(3);
  });

  test('the visible timer is slow (10 to 15 minutes)', () => {
    expect(MAZER_SW_VISIBLE_UPDATE_INTERVAL_MS).toBeGreaterThanOrEqual(10 * 60_000);
    expect(MAZER_SW_VISIBLE_UPDATE_INTERVAL_MS).toBeLessThanOrEqual(15 * 60_000);
  });

  test('the extra triggers are optional (an older runtime without them still works)', async () => {
    const update = vi.fn(async () => undefined);
    installMazerProductionServiceWorker({
      hostname: 'mazer.fawxzzy.com',
      readyState: 'complete',
      addLoadListener: vi.fn(),
      register: vi.fn(async () => ({ update })),
      resumeUpdate: { isVisible: () => true, addVisibilityListener: vi.fn(), now: () => 0 }
    }, vi.fn());
    await vi.waitFor(() => expect(update).toHaveBeenCalledOnce());
  });
});

describe('stale lazy chunk recovery (MAZER-PWA-010)', () => {
  const CHROMIUM_FETCH_ERROR = new TypeError('Failed to fetch dynamically imported module: https://mazer.fawxzzy.com/assets/helpMount-D5Fyu-Zj.js');

  // Survives a "reload": the same instance is handed to the next boot, as session storage would be.
  const memoryStorage = () => {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      values
    };
  };
  // Safari private mode style: reads work, writes throw.
  const blockedStorage = () => ({
    getItem: () => null,
    setItem: () => { throw new DOMException('QuotaExceededError'); }
  });

  type SetupOptions = {
    storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
    now?: number;
  };

  const setupRecovery = (options: SetupOptions = {}) => {
    const state = { online: true, safe: true, workerInPicture: true, now: options.now ?? 10_000_000 };
    let failListener: (error: unknown) => void = () => undefined;
    const reload = vi.fn();
    const markUpdateReady = vi.fn();
    const outcomes: MazerStaleChunkRecoveryOutcome[] = [];
    const storage = options.storage === undefined ? memoryStorage() : options.storage;
    installMazerStaleChunkRecovery({
      addImportFailureListener: (listener) => { failListener = listener; },
      isWorkerInPicture: () => state.workerInPicture,
      isOnline: () => state.online,
      isSafeToReload: () => state.safe,
      reload,
      markUpdateReady,
      now: () => state.now,
      storage,
      onOutcome: (outcome) => outcomes.push(outcome)
    });
    return { fail: (error: unknown = CHROMIUM_FETCH_ERROR) => failListener(error), markUpdateReady, outcomes, reload, state, storage };
  };

  test('a failed module fetch on a controlled page on the main menu reloads onto the new build', () => {
    const storage = memoryStorage();
    const { fail, outcomes, reload } = setupRecovery({ storage });
    fail();
    expect(reload).toHaveBeenCalledOnce();
    expect(outcomes).toEqual(['reload']);
    expect(storage.values.get(MAZER_STALE_CHUNK_RELOAD_GUARD_KEY)).toBe('10000000');
  });

  test('not on the safe menu (run, pause, Options, Account...): never reloads, the update is marked ready', () => {
    const { fail, markUpdateReady, outcomes, reload, state } = setupRecovery();
    state.safe = false;
    fail();
    expect(reload).not.toHaveBeenCalled();
    expect(markUpdateReady).toHaveBeenCalledOnce();
    expect(outcomes).toEqual(['marked-ready']);
  });

  test('offline failures are ignored (a reload would not help)', () => {
    const { fail, markUpdateReady, outcomes, reload, state } = setupRecovery();
    state.online = false;
    fail();
    expect(reload).not.toHaveBeenCalled();
    expect(markUpdateReady).not.toHaveBeenCalled();
    expect(outcomes).toEqual(['ignored-offline']);
  });

  test('no worker claim seen and the page not controlled: nothing happens (not an old build)', () => {
    const { fail, markUpdateReady, outcomes, reload, state } = setupRecovery();
    state.workerInPicture = false;
    fail();
    state.safe = false;
    fail();
    expect(reload).not.toHaveBeenCalled();
    expect(markUpdateReady).not.toHaveBeenCalled();
    expect(outcomes).toEqual(['ignored-not-stale', 'ignored-not-stale']);
  });

  test('a chunk that loaded and then threw (not a fetch failure) does nothing', () => {
    const { fail, markUpdateReady, outcomes, reload, state } = setupRecovery();
    fail(new ReferenceError('foo is not defined'));
    state.safe = false;
    fail(new Error('Cannot read properties of undefined'));
    fail(null);
    fail({ message: 'Failed to fetch dynamically imported module' });
    expect(reload).not.toHaveBeenCalled();
    expect(markUpdateReady).not.toHaveBeenCalled();
    expect(outcomes).toEqual(['ignored-not-stale', 'ignored-not-stale', 'ignored-not-stale', 'ignored-not-stale']);
  });

  test('each engine wording of a failed module fetch counts', () => {
    expect(isMazerStaleChunkFetchError(CHROMIUM_FETCH_ERROR)).toBe(true);
    expect(isMazerStaleChunkFetchError(new TypeError('error loading dynamically imported module: https://x/assets/a-12345678.js'))).toBe(true);
    expect(isMazerStaleChunkFetchError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isMazerStaleChunkFetchError(new Error('Unable to preload CSS for /assets/a-12345678.css'))).toBe(true);
    expect(isMazerStaleChunkFetchError(new SyntaxError('Unexpected token <'))).toBe(false);
    expect(isMazerStaleChunkFetchError('Failed to fetch')).toBe(false);
  });

  test('no reload loop: two boots sharing storage, failing within the guard window, reload once', () => {
    const storage = memoryStorage();
    const first = setupRecovery({ storage, now: 10_000_000 });
    first.fail();
    // "Reload": a fresh install of the module on the next boot, with the same session storage.
    const second = setupRecovery({ storage, now: 10_000_000 + 2_000 });
    second.fail();
    expect(first.reload).toHaveBeenCalledOnce();
    expect(second.reload).not.toHaveBeenCalled();
    // PWA-010 follow-up: the second failure is not silent. No second reload, but the Update ready row is offered, so a
    // Help tap on a broken new build is never a dead tap with nothing to press.
    expect(second.markUpdateReady).toHaveBeenCalledOnce();
    expect(second.outcomes).toEqual(['marked-ready-recent-reload']);
    // After the window a later deploy can recover again.
    const third = setupRecovery({ storage, now: 10_000_000 + MAZER_STALE_CHUNK_RELOAD_GUARD_MS + 1 });
    third.fail();
    expect(third.reload).toHaveBeenCalledOnce();
  });

  test('blocked storage: no automatic reload on any boot, only the Update ready row', () => {
    const storage = blockedStorage();
    for (let boot = 0; boot < 3; boot += 1) {
      const { fail, markUpdateReady, outcomes, reload } = setupRecovery({ storage, now: 10_000_000 + boot * 1_500 });
      fail();
      expect(reload).not.toHaveBeenCalled();
      expect(markUpdateReady).toHaveBeenCalledOnce();
      expect(outcomes).toEqual(['marked-ready']);
    }
  });

  test('no storage at all: no automatic reload, only the row', () => {
    const { fail, markUpdateReady, reload } = setupRecovery({ storage: null });
    fail();
    fail();
    expect(reload).not.toHaveBeenCalled();
    expect(markUpdateReady).toHaveBeenCalledTimes(2);
  });

  test('storage that accepts a write but cannot read it back counts as blocked', () => {
    const { fail, reload, markUpdateReady } = setupRecovery({ storage: { getItem: () => null, setItem: () => undefined } });
    fail();
    expect(reload).not.toHaveBeenCalled();
    expect(markUpdateReady).toHaveBeenCalledOnce();
  });

  test('a page reloads at most once even with working storage', () => {
    const { fail, markUpdateReady, outcomes, reload, state } = setupRecovery();
    fail();
    state.now += MAZER_STALE_CHUNK_RELOAD_GUARD_MS * 10;
    fail();
    expect(reload).toHaveBeenCalledOnce();
    expect(markUpdateReady).toHaveBeenCalledOnce();
    expect(outcomes).toEqual(['reload', 'marked-ready-recent-reload']);
  });

  test('second failure inside the guard window on the safe menu: no reload, the row is offered (no dead tap)', () => {
    const storage = memoryStorage();
    storage.setItem(MAZER_STALE_CHUNK_RELOAD_GUARD_KEY, String(10_000_000 - 1_000));
    const { fail, markUpdateReady, outcomes, reload } = setupRecovery({ storage });
    fail();
    fail();
    expect(reload).not.toHaveBeenCalled();
    expect(markUpdateReady).toHaveBeenCalledTimes(2);
    expect(outcomes).toEqual(['marked-ready-recent-reload', 'marked-ready-recent-reload']);
  });

  test('a throwing storage or runtime never escapes into the import error path', () => {
    let fail: (error: unknown) => void = () => undefined;
    installMazerStaleChunkRecovery({
      addImportFailureListener: (listener) => { fail = listener; },
      isWorkerInPicture: () => true,
      isOnline: () => true,
      isSafeToReload: () => { throw new Error('scene gone'); },
      reload: vi.fn(),
      markUpdateReady: vi.fn(),
      now: () => 1,
      storage: { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } }
    });
    expect(() => fail(CHROMIUM_FETCH_ERROR)).not.toThrow();
  });

  test('reload is only safe on the main menu with no overlay or the mode select open', () => {
    expect(isMazerStaleChunkReloadSafe({ mode: 'menu', overlay: 'none' })).toBe(true);
    expect(isMazerStaleChunkReloadSafe({ mode: 'menu', overlay: 'mode-select' })).toBe(true);
    for (const overlay of ['options', 'auth', 'leaderboard', 'confirm-progression-reset', 'pause', undefined]) {
      expect(isMazerStaleChunkReloadSafe({ mode: 'menu', overlay })).toBe(false);
    }
    expect(isMazerStaleChunkReloadSafe({ mode: 'play', overlay: 'none' })).toBe(false);
    expect(isMazerStaleChunkReloadSafe({ mode: undefined, overlay: 'none' })).toBe(false);
  });

  test('pure outcome table', () => {
    const base = { staleFetch: true, workerInPicture: true, online: true, safeToReload: true, now: 1_000_000, guard: { lastReloadAt: null }, reloadedThisPage: false };
    expect(resolveMazerStaleChunkOutcome(base)).toBe('reload');
    expect(resolveMazerStaleChunkOutcome({ ...base, staleFetch: false })).toBe('ignored-not-stale');
    expect(resolveMazerStaleChunkOutcome({ ...base, workerInPicture: false })).toBe('ignored-not-stale');
    expect(resolveMazerStaleChunkOutcome({ ...base, online: false })).toBe('ignored-offline');
    expect(resolveMazerStaleChunkOutcome({ ...base, safeToReload: false })).toBe('marked-ready');
    expect(resolveMazerStaleChunkOutcome({ ...base, guard: null })).toBe('marked-ready');
    expect(resolveMazerStaleChunkOutcome({ ...base, reloadedThisPage: true })).toBe('marked-ready-recent-reload');
    expect(resolveMazerStaleChunkOutcome({ ...base, guard: { lastReloadAt: base.now - MAZER_STALE_CHUNK_RELOAD_GUARD_MS + 1 } })).toBe('marked-ready-recent-reload');
    expect(resolveMazerStaleChunkOutcome({ ...base, guard: { lastReloadAt: base.now - MAZER_STALE_CHUNK_RELOAD_GUARD_MS } })).toBe('reload');
    // A clock that moved backwards does not block recovery forever.
    expect(resolveMazerStaleChunkOutcome({ ...base, guard: { lastReloadAt: base.now + 5_000 } })).toBe('reload');
  });
});

describe('main.ts wiring (MAZER-PWA-010)', () => {
  const main = readFileSync(resolve(__dirname, '../../src/boot/main.ts'), 'utf8');

  test('the extra update triggers are wired to the window', () => {
    expect(main).toContain("window.addEventListener('pageshow', listener)");
    expect(main).toContain("window.addEventListener('online', listener)");
    expect(main).toContain('isOnline: () => navigator.onLine !== false');
    expect(main).toContain('window.setInterval(listener, intervalMs)');
  });

  test('stale chunk recovery reads the error, the claim, the live menu overlay, and reloads through the update-ready reload', () => {
    expect(main).toContain('installMazerStaleChunkRecovery({');
    expect(main).toContain("window.addEventListener('vite:preloadError', (event) => {");
    expect(main).toContain('.payload);');
    expect(main).toContain('isWorkerInPicture: () => workerClaimSeen || navigator.serviceWorker.controller !== null');
    expect(main).toContain('isSafeToReload: isMenuSafeForStaleChunkReload');
    expect(main).toContain('isMazerStaleChunkReloadSafe({ mode: scene?.mode, overlay: scene?.overlay })');
    expect(main).toContain('reload: () => (lifecycleReloadNow ?? (() => window.location.reload()))()');
    expect(main).toContain("mazerUpdateReady.markReady('stale-chunk')");
    // It must not swallow the import's own rejection (the launchers still close what they opened).
    expect(main).not.toMatch(/vite:preloadError[\s\S]{0,200}preventDefault/);
  });

  test('skipWaiting and clientsClaim stay on (the update design is unchanged)', () => {
    const viteConfig = readFileSync(resolve(__dirname, '../../vite.config.ts'), 'utf8');
    expect(viteConfig).toMatch(/skipWaiting:\s*true/);
    expect(viteConfig).toMatch(/clientsClaim:\s*true/);
  });
});

// PWA-010 follow-up: every on-demand chunk the old page could need after a claim is held in memory before the claim.
// A module that was already imported once resolves from the page's module map with no network, so after the new
// worker removes the old chunks, Help from the in-game pause (and the rating popup, a notice, Mail) still opens.
describe('idle prefetch of the lazy chunks (PWA-010 follow-up)', () => {
  const setupPrefetch = (options: { online?: boolean; idle?: boolean; menu?: boolean; failIds?: readonly string[] } = {}) => {
    const state = { online: options.online ?? true, menu: options.menu ?? true };
    const timers: Array<{ listener: () => void; ms: number }> = [];
    const idles: Array<() => void> = [];
    const onlineListeners: Array<() => void> = [];
    const calls: string[] = [];
    const done = vi.fn();
    const chunk = (id: string): MazerLazyChunk => ({
      id,
      load: () => {
        calls.push(id);
        return (options.failIds ?? []).includes(id)
          ? Promise.reject(new TypeError(`Failed to fetch dynamically imported module: /assets/${id}-x.js`))
          : Promise.resolve({});
      }
    });
    installMazerLazyChunkPrefetch({
      chunks: [chunk('help'), chunk('feedback'), chunk('notice')],
      setTimer: (listener, ms) => { timers.push({ listener, ms }); },
      requestIdle: options.idle === false ? null : (listener) => { idles.push(listener); },
      isOnline: () => state.online,
      isIdle: () => state.menu,
      addOnlineListener: (listener) => { onlineListeners.push(listener); },
      onDone: done
    });
    const drainIdle = async (): Promise<void> => {
      for (let guard = 0; guard < 20; guard += 1) {
        await settle();
        const next = idles.shift() ?? timers.filter((timer) => timer.ms === 0).map((timer) => { timers.splice(timers.indexOf(timer), 1); return timer.listener; })[0];
        if (!next) return;
        next();
      }
    };
    // Fires the pending busy re-check timers (the only non-zero timers after the start delay).
    const fireBusyRechecks = (): number => {
      const due = timers.filter((timer) => timer.ms === MAZER_IDLE_PREFETCH_BUSY_RECHECK_MS);
      for (const timer of due) {
        timers.splice(timers.indexOf(timer), 1);
        timer.listener();
      }
      return due.length;
    };
    return { calls, done, drainIdle, fireBusyRechecks, idles, onlineListeners, state, timers };
  };

  // Reviewer HOLD on #827: the prefetch must never load a chunk during a run (Mazer: no frame cost mid-run).
  test('(d) a run started before the start delay: nothing loads until the player is back on the menu', async () => {
    const { calls, done, drainIdle, fireBusyRechecks, state, timers } = setupPrefetch({ menu: false });
    timers.shift()?.listener();
    await drainIdle();
    expect(calls).toEqual([]);
    expect(timers.map((timer) => timer.ms)).toEqual([MAZER_IDLE_PREFETCH_BUSY_RECHECK_MS]);
    // Still mid-run at the re-check: one new re-check, still nothing loaded.
    expect(fireBusyRechecks()).toBe(1);
    await drainIdle();
    expect(calls).toEqual([]);
    state.menu = true;
    fireBusyRechecks();
    await drainIdle();
    expect(calls).toEqual(['help', 'feedback', 'notice']);
    expect(done).toHaveBeenCalledOnce();
  });

  test('(c) an idle callback forced by its timeout while a run is active loads nothing', async () => {
    const { calls, idles, state, timers } = setupPrefetch();
    timers.shift()?.listener();
    state.menu = false;
    idles.shift()?.();
    await settle();
    expect(calls).toEqual([]);
    expect(timers.map((timer) => timer.ms)).toEqual([MAZER_IDLE_PREFETCH_BUSY_RECHECK_MS]);
  });

  test('(b) without requestIdleCallback (WebKit): one chunk per zero-delay tick, and a run stops it until the menu', async () => {
    const { calls, fireBusyRechecks, state, timers } = setupPrefetch({ idle: false });
    timers.shift()?.listener();
    const tick = async (): Promise<void> => {
      const zero = timers.filter((timer) => timer.ms === 0);
      expect(zero.length).toBeLessThanOrEqual(1);
      if (zero[0]) {
        timers.splice(timers.indexOf(zero[0]), 1);
        zero[0].listener();
      }
      await settle();
    };
    await tick();
    expect(calls).toEqual(['help']);
    state.menu = false;
    await tick();
    await tick();
    expect(calls).toEqual(['help']);
    expect(timers.map((timer) => timer.ms)).toEqual([MAZER_IDLE_PREFETCH_BUSY_RECHECK_MS]);
    state.menu = true;
    fireBusyRechecks();
    await tick();
    expect(calls).toEqual(['help', 'feedback']);
    await tick();
    expect(calls).toEqual(['help', 'feedback', 'notice']);
  });

  test('(a) offline boot: the online event arriving mid-run loads nothing until the menu', async () => {
    const { calls, done, drainIdle, fireBusyRechecks, onlineListeners, state, timers } = setupPrefetch({ online: false });
    timers.shift()?.listener();
    await drainIdle();
    state.menu = false;
    state.online = true;
    onlineListeners[0]();
    await drainIdle();
    expect(calls).toEqual([]);
    state.menu = true;
    fireBusyRechecks();
    await drainIdle();
    expect(calls).toEqual(['help', 'feedback', 'notice']);
    expect(done).toHaveBeenCalledOnce();
  });

  test('an idle check that throws counts as busy', async () => {
    const timers: Array<{ listener: () => void; ms: number }> = [];
    const load = vi.fn(() => Promise.resolve({}));
    installMazerLazyChunkPrefetch({
      chunks: [{ id: 'help', load }],
      setTimer: (listener, ms) => { timers.push({ listener, ms }); },
      requestIdle: (listener) => listener(),
      isOnline: () => true,
      isIdle: () => { throw new Error('scene gone'); },
      addOnlineListener: () => undefined
    });
    timers.shift()?.listener();
    await settle();
    expect(load).not.toHaveBeenCalled();
    expect(timers.map((timer) => timer.ms)).toEqual([MAZER_IDLE_PREFETCH_BUSY_RECHECK_MS]);
  });

  test('waits for the start delay, then loads one chunk per idle slot, in order, once', async () => {
    const { calls, done, drainIdle, idles, timers } = setupPrefetch();
    expect(calls).toEqual([]);
    expect(timers).toHaveLength(1);
    expect(timers[0].ms).toBe(MAZER_IDLE_PREFETCH_START_DELAY_MS);
    timers.shift()?.listener();
    expect(calls).toEqual([]);
    expect(idles).toHaveLength(1);
    idles.shift()?.();
    expect(calls).toEqual(['help']);
    await drainIdle();
    expect(calls).toEqual(['help', 'feedback', 'notice']);
    expect(done).toHaveBeenCalledOnce();
    expect(done).toHaveBeenCalledWith({ failed: [], loaded: ['help', 'feedback', 'notice'] });
  });

  test('without requestIdleCallback (WebKit) it still runs, one zero-delay timer per chunk', async () => {
    const { calls, drainIdle, timers } = setupPrefetch({ idle: false });
    timers.shift()?.listener();
    await drainIdle();
    expect(calls).toEqual(['help', 'feedback', 'notice']);
  });

  test('offline at start: nothing is fetched until the online event, and then only once', async () => {
    const { calls, done, drainIdle, onlineListeners, state, timers } = setupPrefetch({ online: false });
    timers.shift()?.listener();
    await drainIdle();
    expect(calls).toEqual([]);
    expect(onlineListeners).toHaveLength(1);
    state.online = true;
    onlineListeners[0]();
    onlineListeners[0]();
    await drainIdle();
    expect(calls).toEqual(['help', 'feedback', 'notice']);
    expect(done).toHaveBeenCalledOnce();
  });

  test('a chunk that fails never throws and never stops the rest (failures are reported, not retried)', async () => {
    const { calls, done, drainIdle, timers } = setupPrefetch({ failIds: ['feedback'] });
    timers.shift()?.listener();
    await drainIdle();
    expect(calls).toEqual(['help', 'feedback', 'notice']);
    expect(done).toHaveBeenCalledWith({ failed: ['feedback'], loaded: ['help', 'notice'] });
  });

  test('a throwing loader or runtime hook never escapes', async () => {
    const timers: Array<() => void> = [];
    installMazerLazyChunkPrefetch({
      chunks: [{ id: 'boom', load: () => { throw new Error('sync throw'); } }],
      setTimer: (listener) => { timers.push(listener); },
      requestIdle: (listener) => listener(),
      isOnline: () => { throw new Error('navigator gone'); },
      isIdle: () => true,
      addOnlineListener: () => undefined,
      onDone: () => { throw new Error('diagnostics broke'); }
    });
    expect(() => timers[0]()).not.toThrow();
    await settle();
  });

  // Same-class guard: a NEW on-demand import anywhere in the app must join the prefetch list (or be named here with
  // the reason it cannot go stale), or a deploy turns it into a dead tap on every open page.
  test('every on-demand import in src is in the idle prefetch list or named as safe', () => {
    const srcRoot = resolve(__dirname, '../../src');
    const prefetchFile = resolve(srcRoot, 'boot/lazyChunks.ts');
    const IMPORT = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
    // Comments are prose (staleChunkRecovery.ts quotes a built chunk URL), not imports.
    const code = (file: string): string => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const targetsIn = (file: string): string[] => [...code(file).matchAll(IMPORT)].map((match) => (
      match[1].startsWith('.') ? resolve(dirname(file), match[1]).replace(/\\/g, '/') : match[1]
    ));
    const prefetched = new Set(targetsIn(prefetchFile));
    // Not a deploy-renamed app chunk the old page fetches on a tap:
    const SAFE: Record<string, string> = {
      '@supabase/supabase-js': 'in the vendor chunk, modulepreloaded by index.html at boot',
      [`${srcRoot.replace(/\\/g, '/')}/boot/main`]: 'lab/options pages boot the app; not part of the app page',
      [`${srcRoot.replace(/\\/g, '/')}/render/boardPerf/boardCostOptionsPage`]: 'board cost options page (lab page, own entry)',
      // Browser-tab tutorial (default on): loaded at boot, before any deploy can rename it; a failed load shows the
      // install gate instead (browserTutorialBoot.ts).
      [`${srcRoot.replace(/\\/g, '/')}/render/browserTutorialOverlay`]: 'browser tutorial (boot-time load, failure shows the gate)',
      // The Daily screen and its session/server chunks are prefetched (lazyChunks.ts) since the 2026-12-25 go-live; only the
      // DEV fake server stays out: its import sits behind import.meta.env.DEV, so a production build has no such chunk.
      [`${srcRoot.replace(/\\/g, '/')}/legacy-runtime/dailyStubServer`]: 'daily stub server (DEV builds only, not in a production bundle)',
      // Statically imported by the boot entry too (boot/main.ts, legacyAccountSync.ts), so they live in the main chunk and
      // the on-demand import resolves from the module map with no network.
      [`${srcRoot.replace(/\\/g, '/')}/legacy-runtime/legacyCoinSync`]: 'coin sync (in the main chunk, imported statically at boot)',
      [`${srcRoot.replace(/\\/g, '/')}/legacy-runtime/legacyAuth`]: 'auth client (in the main chunk, imported statically at boot)',
      // Not a tap: mounted on the menu once the signed-in account's streak answers (on by default since 2026-12-19). A failed
      // load leaves no badge and no error, and on the bare menu the stale-chunk recovery reloads onto the new build.
      [`${srcRoot.replace(/\\/g, '/')}/ui/streak/streakBadge`]: 'streak badge (no tap; a failed load shows no badge, menu recovery reloads)',
      // Coin shop (flag shop, default off): not prefetched so a build with the flag off costs every player nothing. A failed
      // load closes the sheet quietly (legacyShopHook.ts) and the next menu open after the reload resolves the new chunk.
      [`${srcRoot.replace(/\\/g, '/')}/ui/shop/shopMount`]: 'coin shop sheet (flag off by default; a failed load closes quietly, a reload recovers)'
    };
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (
      entry.isDirectory() ? walk(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []
    ));
    // An import( the literal regex cannot read (template literal, variable, concatenation) cannot be checked against the
    // list, so it fails unless its file is named here with the reason (none today).
    const SAFE_UNREADABLE: Record<string, string> = {};
    const ANY_IMPORT_CALL = /(?<![\w$.])import\s*\(/g;
    const missing: string[] = [];
    const unreadable: string[] = [];
    for (const file of walk(srcRoot)) {
      if (resolve(file) === prefetchFile) continue;
      const rel = file.replace(/\\/g, '/').split('/src/')[1];
      for (const target of targetsIn(file)) {
        if (!prefetched.has(target) && !(target in SAFE)) missing.push(`${rel} -> ${target}`);
      }
      const literalCount = [...code(file).matchAll(IMPORT)].length;
      const callCount = [...code(file).matchAll(ANY_IMPORT_CALL)].length;
      if (callCount > literalCount && !(rel in SAFE_UNREADABLE)) unreadable.push(`${rel}: ${callCount - literalCount} import( not a plain string literal`);
    }
    expect(missing).toEqual([]);
    expect(unreadable).toEqual([]);
    // And the list really holds the four launcher chunks named in the proof plus Mail.
    for (const name of ['ui/help/helpMount', 'ui/feedback/feedbackMount', 'ui/notice/inFlowNotice', 'ui/modeSelect/modeSelectMount', 'ui/mail/mailMount', 'ui/mail/bundledUpdateCatalog', 'ui/shareCard/shareCardSheet', 'ui/stars/levelStarsLine']) {
      expect([...prefetched].some((target) => target.endsWith(`/src/${name}`))).toBe(true);
    }
  });

  test('main.ts starts the prefetch after the game exists, on window timers, idle and online', () => {
    const main = readFileSync(resolve(__dirname, '../../src/boot/main.ts'), 'utf8');
    expect(main).toContain('installMazerLazyChunkPrefetch({');
    // ?polish off returns MAZER_IDLE_PREFETCH_CHUNKS unchanged and the 2500 ms delay (tests/legacy-runtime/ui-polish-plan.test.ts).
    expect(main).toContain('chunks: resolvePolishPrefetchOrder(MAZER_IDLE_PREFETCH_CHUNKS, uiPolish)');
    // Only on the main menu with no run (the same check the deferred update reload uses).
    expect(main).toContain('isIdle: isGameIdleForUpdate');
    expect(main.indexOf('installMazerLazyChunkPrefetch({')).toBeGreaterThan(main.indexOf('gameForUpdateIdleCheck = game;'));
  });
});

// PWA-010 follow-up: a failed mode select or in-flow notice chunk after a claim, through the REAL launchers and the
// REAL recovery (the browser half, vite:preloadError firing before the import rejects, is simulated by the loader).
// The two-build harness proves the prefetch end to end; this pins what happens when a chunk still fails.
describe('mode select and notice chunk failures reach the recovery (PWA-010 follow-up)', () => {
  const STALE = new TypeError('Failed to fetch dynamically imported module: https://mazer.fawxzzy.com/assets/x-old.js');

  const setup = (state: { safe: boolean }) => {
    let preloadError: (error: unknown) => void = () => undefined;
    const reload = vi.fn();
    const markUpdateReady = vi.fn();
    const outcomes: MazerStaleChunkRecoveryOutcome[] = [];
    const values = new Map<string, string>();
    installMazerStaleChunkRecovery({
      addImportFailureListener: (listener) => { preloadError = listener; },
      isWorkerInPicture: () => true,
      isOnline: () => true,
      isSafeToReload: () => state.safe,
      reload,
      markUpdateReady,
      now: () => 20_000_000,
      storage: { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } },
      onOutcome: (outcome) => outcomes.push(outcome)
    });
    // What Vite's preload wrapper does on a missing chunk: fire vite:preloadError, then reject.
    const staleLoader = <T>() => (): Promise<T> => {
      preloadError(STALE);
      return Promise.reject(STALE);
    };
    return { markUpdateReady, outcomes, reload, staleLoader };
  };

  test('mode select open on the main menu: its chunk fails, the page reloads onto the new build, the scene falls back', async () => {
    const { markUpdateReady, outcomes, reload, staleLoader } = setup({ safe: true });
    const onUnavailable = vi.fn();
    const layer = createLegacyModeSelectLayer({ loadMount: staleLoader(), onUnavailable });
    layer.show({ initialIndex: 0, items: [], onBack: vi.fn(), onPlay: vi.fn(), onSelect: vi.fn(), reducedMotion: false, theme: 'default' });
    await settle();
    await settle();
    expect(outcomes).toEqual(['reload']);
    expect(reload).toHaveBeenCalledOnce();
    expect(markUpdateReady).not.toHaveBeenCalled();
    expect(layer.isMounted()).toBe(false);
    expect(onUnavailable).toHaveBeenCalled();
  });

  test('the untapped mode select prefetch failing on the bare menu reloads once; a retry on the same page only offers the row', async () => {
    const { markUpdateReady, outcomes, reload, staleLoader } = setup({ safe: true });
    const layer = createLegacyModeSelectLayer({ loadMount: staleLoader(), onUnavailable: vi.fn() });
    layer.prefetch();
    await settle();
    layer.prefetch();
    await settle();
    expect(markUpdateReady).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
    expect(outcomes).toEqual(['reload', 'marked-ready-recent-reload']);
  });

  test('a notice mid-run: its chunk fails, no reload (the run is kept), the Update ready row waits, the host is not stuck', async () => {
    const { markUpdateReady, outcomes, reload, staleLoader } = setup({ safe: false });
    const host = createLegacyInFlowNoticeHost({ loadMount: staleLoader() });
    host.show('shard-unlock', { body: 'x', title: 'y' } as never);
    expect(host.isOpen('shard-unlock')).toBe(true);
    await settle();
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(markUpdateReady).toHaveBeenCalledOnce();
    expect(outcomes).toEqual(['marked-ready']);
    expect(host.isOpen()).toBe(false);
    host.destroy();
  });
});
