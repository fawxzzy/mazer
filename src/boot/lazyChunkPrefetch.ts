// PWA-010 follow-up: hold every on-demand chunk in memory before a new build can take the page.
//
// A deploy renames every lazy chunk (Help sheet, rating popup, in-flow notice, mode select, Mail). With skipWaiting +
// clientsClaim the new worker claims the open page and deletes the old build's precache, and the host has no old files,
// so the OLD page's first import of one of those chunks gets a 404 (proof: scripts/analysis/verify-update-path.mjs).
// On the main menu the stale-chunk recovery reloads onto the new build; mid-run it cannot (a reload loses the run), so
// Help from the in-game pause stayed a dead tap until the player was back at the menu.
//
// Fix: once the game is up, load each lazy chunk once while the page is idle. A module that has been imported resolves
// from the page's module map on every later import of the same URL with no network, so after a claim those taps still
// open. Cost (measured on the 2026-12-12 build, beyond the mode select chunk the menu already prefetches): about 34 KB of
// JS and 23 KB of CSS before compression (the boot entry is 1.15 MB), fetched from the worker's precache on an installed
// app, parsed at idle well after the first menu frame. The CSS of these chunks is
// scoped to their own roots (.mazer-help, .mazer-mail, ...), so loading it early changes nothing on screen.
//
// Rules:
// - nothing starts before MAZER_IDLE_PREFETCH_START_DELAY_MS;
// - one chunk per slot (requestIdleCallback, or one zero-delay timer per chunk where the engine has none, e.g. WebKit);
// - a chunk loads ONLY when `isIdle()` says no run is active (MenuScene mode 'menu', the same check the deferred update
//   reload uses), read at the moment of the load: during a run (a run started before the delay, an idle callback forced
//   by its timeout, the WebKit timer, the `online` event mid-run) nothing loads and one timer re-checks every
//   MAZER_IDLE_PREFETCH_BUSY_RECHECK_MS, so a run pays no fetch, parse or style cost from this file;
// - offline waits for the `online` event (a failed module fetch may be remembered by the engine, so it is not spent
//   on a known-offline page);
// - a failure is never retried here (the launcher's own import still runs on a tap, and the recovery reads the
//   failure; on the bare menu after a claim that is the recovery's capped reload, at most one per 60 s);
// - nothing here ever throws.
//
// Pure: no DOM globals; boot/main.ts injects the runtime and the chunk list (boot/lazyChunks.ts).

export interface MazerLazyChunk {
  readonly id: string;
  readonly load: () => Promise<unknown>;
}

/** After the game exists; the mode select's own prefetch runs about 1.2 s after the menu shows, this comes after. */
export const MAZER_IDLE_PREFETCH_START_DELAY_MS = 2_500;

/** While a run is active, how often the prefetch looks again for the menu (one timer, no work during the run). */
export const MAZER_IDLE_PREFETCH_BUSY_RECHECK_MS = 2_000;

export interface MazerLazyChunkPrefetchRuntime {
  readonly chunks: readonly MazerLazyChunk[];
  /** Delay before the first load; absent = MAZER_IDLE_PREFETCH_START_DELAY_MS (the UI polish flag shortens it). */
  readonly startDelayMs?: number;
  setTimer: (listener: () => void, ms: number) => void;
  /** requestIdleCallback; null where the engine has none (a zero-delay timer stands in). */
  requestIdle: ((listener: () => void) => void) | null;
  isOnline: () => boolean;
  /** True only when no run is active (main menu); a throw counts as busy. */
  isIdle: () => boolean;
  addOnlineListener: (listener: () => void) => void;
  /** Optional: told what loaded and what failed (diagnostics). */
  onDone?: (result: { loaded: string[]; failed: string[] }) => void;
}

export const installMazerLazyChunkPrefetch = (runtime: MazerLazyChunkPrefetchRuntime): void => {
  let started = false;
  let onlineListenerAdded = false;
  let resumeWhenOnline: (() => void) | null = null;
  const loaded: string[] = [];
  const failed: string[] = [];

  const safely = (read: () => boolean): boolean => {
    try {
      return read() === true;
    } catch {
      return false;
    }
  };

  const setTimer = (listener: () => void, ms: number): void => {
    try {
      runtime.setTimer(listener, ms);
    } catch {
      // No timer: the launchers still import on a tap.
    }
  };

  const nextSlot = (listener: () => void): void => {
    try {
      if (runtime.requestIdle) {
        runtime.requestIdle(listener);
      } else {
        runtime.setTimer(listener, 0);
      }
    } catch {
      // No scheduler: the launchers still import on a tap.
    }
  };

  const finish = (): void => {
    try {
      runtime.onDone?.({ failed: failed.slice(), loaded: loaded.slice() });
    } catch {
      // Diagnostics only.
    }
  };

  const waitForOnline = (resume: () => void): void => {
    resumeWhenOnline = resume;
    if (onlineListenerAdded) return;
    onlineListenerAdded = true;
    try {
      runtime.addOnlineListener(() => {
        const pending = resumeWhenOnline;
        resumeWhenOnline = null;
        pending?.();
      });
    } catch {
      // No online signal: the launchers still import on a tap.
    }
  };

  const load = (index: number): void => {
    const chunk = runtime.chunks[index];
    let pending: Promise<unknown>;
    try {
      pending = Promise.resolve(chunk.load());
    } catch (error) {
      pending = Promise.reject(error);
    }
    void pending.then(() => {
      loaded.push(chunk.id);
    }, () => {
      failed.push(chunk.id);
    }).then(() => schedule(index + 1));
  };

  // One slot = at most one chunk, and only when online and no run is active at that moment.
  const schedule = (index: number): void => {
    if (index >= runtime.chunks.length) {
      finish();
      return;
    }
    nextSlot(() => {
      if (!safely(runtime.isOnline)) {
        waitForOnline(() => schedule(index));
        return;
      }
      if (!safely(runtime.isIdle)) {
        setTimer(() => schedule(index), MAZER_IDLE_PREFETCH_BUSY_RECHECK_MS);
        return;
      }
      load(index);
    });
  };

  setTimer(() => {
    if (started) return;
    started = true;
    schedule(0);
  }, runtime.startDelayMs ?? MAZER_IDLE_PREFETCH_START_DELAY_MS);
};
