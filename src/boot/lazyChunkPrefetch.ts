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
// Rules: nothing starts before MAZER_IDLE_PREFETCH_START_DELAY_MS; one chunk per idle slot (requestIdleCallback, or a
// zero-delay timer where the engine has none, e.g. WebKit); offline waits for the `online` event (a failed module fetch
// may be remembered by the engine, so it is not spent on a known-offline page); a failure is never retried here (the
// launcher's own import still runs on a tap, and the recovery reads the failure); nothing here ever throws.
//
// Pure: no DOM globals; boot/main.ts injects the runtime and the chunk list (boot/lazyChunks.ts).

export interface MazerLazyChunk {
  readonly id: string;
  readonly load: () => Promise<unknown>;
}

/** After the game exists; the mode select's own prefetch runs about 1.2 s after the menu shows, this comes after. */
export const MAZER_IDLE_PREFETCH_START_DELAY_MS = 2_500;

export interface MazerLazyChunkPrefetchRuntime {
  readonly chunks: readonly MazerLazyChunk[];
  setTimer: (listener: () => void, ms: number) => void;
  /** requestIdleCallback; null where the engine has none (a zero-delay timer stands in). */
  requestIdle: ((listener: () => void) => void) | null;
  isOnline: () => boolean;
  addOnlineListener: (listener: () => void) => void;
  /** Optional: told what loaded and what failed (diagnostics). */
  onDone?: (result: { loaded: string[]; failed: string[] }) => void;
}

export const installMazerLazyChunkPrefetch = (runtime: MazerLazyChunkPrefetchRuntime): void => {
  let started = false;
  let waitingForOnline = false;
  const loaded: string[] = [];
  const failed: string[] = [];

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

  const step = (index: number): void => {
    if (index >= runtime.chunks.length) {
      finish();
      return;
    }
    nextSlot(() => {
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
      }).then(() => step(index + 1));
    });
  };

  const online = (): boolean => {
    try {
      return runtime.isOnline();
    } catch {
      return false;
    }
  };

  const start = (): void => {
    if (started) return;
    if (!online()) {
      if (!waitingForOnline) {
        waitingForOnline = true;
        try {
          runtime.addOnlineListener(() => start());
        } catch {
          // No online signal: the launchers still import on a tap.
        }
      }
      return;
    }
    started = true;
    step(0);
  };

  try {
    runtime.setTimer(start, MAZER_IDLE_PREFETCH_START_DELAY_MS);
  } catch {
    // No timer: nothing is prefetched; the launchers still import on a tap.
  }
};
