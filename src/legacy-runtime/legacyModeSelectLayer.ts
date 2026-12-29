/**
 * MAZER-MODE-002, look D: the controller for the DOM game-mode selector over the menu canvas. No Phaser, no scene
 * state: the scene says when the selector should be up (show / syncVisibility) and hands in callbacks.
 *
 * The selector, its CSS and the kit buttons load on demand (a dynamic import of src/ui/modeSelect/modeSelectMount.ts),
 * so the boot bundle does not grow; prefetch() warms that chunk while the menu idles, so the first Play opens at once.
 * Exactly one layer exists at a time: show() while up (or while the chunk loads) only refreshes the callbacks and
 * repaints the theme / reduced motion when either changed.
 */
import type { ModeSelectMountHandle, ModeSelectMountOptions } from '../ui/modeSelect/modeSelectMount';
import {
  LEGACY_MODE_SELECT_BACK_LABEL,
  LEGACY_MODE_SELECT_COMING_SOON_LABEL,
  LEGACY_MODE_SELECT_TITLE,
  resolveLegacyModeSelectPlayAction,
  type LegacyModeSelectItem
} from './legacyModeSelectPlan';
import { resolveDailyLabStateFromWindow } from './legacyDailyLab';
import { applyDailyLabToModeSelectItems, bindDailyLabUnlock, DAILY_LAB_MODE_ID, openDailyLab, prepareDailyRedoServer } from './legacyDailyLabHost';
import { keepDailyRedoSnapshot, resolveDailyRedoFlagFromWindow, resolveDailyRedoPlayAction, resolveDailyUpcomingTry, type DailyUpcomingInfo } from './dailyRedo';
import type { DailyTrySnapshot } from './dailyTrySession';
import { frontDoorBoxesToCss, isFrontDoorBoxesUsable, type FrontDoorBoxes } from './frontDoorBoxes';

type MountModule = { mountModeSelect: (options: ModeSelectMountOptions) => ModeSelectMountHandle };

export interface LegacyModeSelectLayerShowOptions {
  readonly items: readonly LegacyModeSelectItem[];
  /** The entry the rail opens centred on (the current mode). */
  readonly initialIndex: number;
  readonly theme: 'default' | 'dark';
  readonly reducedMotion: boolean;
  /** `pressAgeMs`: how long before the call the press began (0 for keys); the scene measures its open guard from it. */
  readonly onPlay: (index: number, pressAgeMs: number) => void;
  /** Flag `dailyRedo`: Enter on Daily starts the try in the game itself (the Endless play path with the Daily config). */
  readonly onDailyPlay?: (pressAgeMs: number) => void;
  /** Flag `dailyRedo`: the try the server announced for the Daily (salt early), each time it changes; the scene builds its maze before Enter. */
  readonly onDailyUpcoming?: (upcoming: DailyUpcomingInfo | null) => void;
  readonly onBack: (pressAgeMs: number) => void;
  readonly onSelect: (index: number) => void;
  /** Flag `dailyRedo` (Zac 2026-12-29): the main menu boxes in game px (frontDoorBoxes.ts); null when the menu drew none. */
  readonly frontDoor?: { readonly boxes: FrontDoorBoxes; readonly gameW: number; readonly gameH: number } | null;
}

/** Game px -> CSS px through the game canvas's on-page box; null without a canvas or usable boxes (the shipped layout). */
const resolveFrontDoorCss = (frontDoor: LegacyModeSelectLayerShowOptions['frontDoor']): FrontDoorBoxes | null => {
  if (!frontDoor || typeof document === 'undefined') return null;
  const canvas = document.querySelector('canvas');
  if (!canvas) return null;
  const r = canvas.getBoundingClientRect();
  const css = frontDoorBoxesToCss(frontDoor.boxes, { height: frontDoor.gameH, width: frontDoor.gameW }, { height: r.height, left: r.left, top: r.top, width: r.width });
  return isFrontDoorBoxesUsable(css) ? css : null;
};

export interface LegacyModeSelectLayerDeps {
  /** The chunk could not load (offline after an update): the scene falls back to starting the default mode. */
  onUnavailable: () => void;
  /** Test seam: replaces the dynamic import of the DOM mount. */
  loadMount?: () => Promise<MountModule>;
}

export interface LegacyModeSelectLayer {
  /** Puts the selector up (loading it first if needed). Idempotent while it is up or loading. */
  show: (options: LegacyModeSelectLayerShowOptions) => void;
  /** Takes the selector down, also cancelling a load in flight. */
  hide: () => void;
  /** visible false = hide (the scene calls this on every UI rebuild, like the menu dropdown). */
  syncVisibility: (visible: boolean) => void;
  /** True from show() until hide(). */
  isOpen: () => boolean;
  /** True while the DOM layer is actually on the page. */
  isMounted: () => boolean;
  /** Starts loading the chunk without showing anything (failures are silent; show() retries). */
  prefetch: () => void;
  /** Scene shutdown: hides, and ignores show() until activate(). */
  destroy: () => void;
  /** Re-arms after destroy (a restarted scene keeps its fields). */
  activate: () => void;
}

export const createLegacyModeSelectLayer = (deps: LegacyModeSelectLayerDeps): LegacyModeSelectLayer => {
  const load = deps.loadMount ?? (() => import('../ui/modeSelect/modeSelectMount'));
  let pending: Promise<MountModule> | null = null;
  let open = false;
  let destroyed = false;
  let handle: ModeSelectMountHandle | null = null;
  let current: LegacyModeSelectLayerShowOptions | null = null;
  // The look the mounted layer shows now (null while nothing is mounted).
  let painted: { theme: 'default' | 'dark'; reducedMotion: boolean } | null = null;
  let generation = 0;
  /** Flag `dailyRedo`: the shared Daily session's latest state (drives the Daily button label) and its unsubscribe. */
  let redoSnapshot: DailyTrySnapshot | null = null;
  let redoUnsubscribe: (() => void) | null = null;

  // The announced try, passed on only when it changes (a re-load blanks the snapshot for a moment: that is not news).
  let announcedKey: string | null = null;
  const announceUpcomingTry = (snapshot: DailyTrySnapshot): void => {
    if (snapshot.mode === 'loading' || snapshot.busy) return;
    const upcoming = resolveDailyUpcomingTry(snapshot);
    const key = upcoming === null ? null : `${upcoming.day}|${upcoming.tryNo}|${upcoming.salt}`;
    if (key === announcedKey) return;
    announcedKey = key;
    current?.onDailyUpcoming?.(upcoming);
  };

  const loadOnce = (): Promise<MountModule> => {
    if (pending === null) {
      pending = load().catch((error: unknown) => {
        pending = null;
        throw error;
      });
    }
    return pending;
  };

  const hide = (): void => {
    open = false;
    generation += 1;
    current = null;
    painted = null;
    redoUnsubscribe?.();
    redoUnsubscribe = null;
    announcedKey = null;
    const mounted = handle;
    handle = null;
    mounted?.close();
  };

  const api: LegacyModeSelectLayer = {
    activate: () => {
      destroyed = false;
    },
    destroy: () => {
      destroyed = true;
      hide();
    },
    hide,
    isMounted: () => handle !== null,
    isOpen: () => open,
    prefetch: () => {
      void loadOnce().catch(() => undefined);
    },
    show: (options) => {
      if (destroyed) return;
      current = options;
      if (open) {
        // A theme or reduced-motion change made while the selector is up shows at once.
        if (handle !== null && painted !== null
          && (painted.theme !== options.theme || painted.reducedMotion !== options.reducedMotion)) {
          handle.applyLook(options.theme, options.reducedMotion);
          painted = { reducedMotion: options.reducedMotion, theme: options.theme };
        }
        return;
      }
      open = true;
      generation += 1;
      const ticket = generation;
      loadOnce().then(({ mountModeSelect }) => {
        if (!open || destroyed || ticket !== generation || current === null) return;
        const opts = current;
        // Daily maze (MAZER-CHAL-001, build default on since 2026-12-25): while the switch is on, Daily is playable and opens the
        // daily screen over the selector; with `?lab=off` the items are passed through untouched (Daily stays locked).
        const dailyLab = resolveDailyLabStateFromWindow();
        // Flag `dailyRedo` (dailyRedo.ts, build default off): countdown-only card, "Pay N to try again" once the free run is used,
        // and one tap straight into the try. Off: the shipped card and Daily screen, unchanged.
        const redo = dailyLab.enabled && resolveDailyRedoFlagFromWindow();
        const items = applyDailyLabToModeSelectItems(opts.items, dailyLab, undefined, redo);
        handle = mountModeSelect({
          backLabel: LEGACY_MODE_SELECT_BACK_LABEL,
          comingSoonLabel: LEGACY_MODE_SELECT_COMING_SOON_LABEL,
          initialIndex: opts.initialIndex,
          items,
          // The latest show() wins: callbacks are read at call time.
          onBack: (pressAgeMs) => current?.onBack(pressAgeMs),
          onPlay: (index, pressAgeMs) => {
            if (dailyLab.enabled && items[index]?.id === DAILY_LAB_MODE_ID) {
              // Redo: the game plays the try (the same path Endless Enter runs); without a scene hook, the shipped screen.
              if (redo && current?.onDailyPlay) current.onDailyPlay(pressAgeMs);
              else void openDailyLab(redo ? { onClose: () => current?.onBack(0), redo: true } : {});
              return;
            }
            current?.onPlay(index, pressAgeMs);
          },
          onSelect: (index) => current?.onSelect(index),
          reducedMotion: opts.reducedMotion,
          resolvePlay: (item) => (redo && (item as LegacyModeSelectItem | undefined)?.id === DAILY_LAB_MODE_ID
            ? resolveDailyRedoPlayAction(redoSnapshot)
            : resolveLegacyModeSelectPlayAction(item as LegacyModeSelectItem | undefined)),
          // Redo only: the selector lines up with the main menu (mode name on MAZER, Enter on TAP TO PLAY, Back X on the menu button).
          frontDoor: redo ? resolveFrontDoorCss(opts.frontDoor) : null,
          theme: opts.theme,
          title: LEGACY_MODE_SELECT_TITLE
        });
        painted = { reducedMotion: opts.reducedMotion, theme: opts.theme };
        if (redo) {
          // Steady layout (item 6): one fixed chip row, so no slide can change the stack height and move the title.
          handle.rail?.root.classList.add('mms-steady');
          const mine = handle;
          void prepareDailyRedoServer().then((server) => {
            if (server === null || handle !== mine || mine === null) return;
            // Salt early is the fake server's only (the live server hands the salt out at Enter): nothing to build before Enter there.
            const announceUpcoming = (snapshot: DailyTrySnapshot): void => (server.stub ? announceUpcomingTry(snapshot) : undefined);
            redoUnsubscribe?.();
            redoUnsubscribe = server.session.subscribe((snapshot) => {
              redoSnapshot = keepDailyRedoSnapshot(redoSnapshot, snapshot);
              mine.rail?.refreshPlay();
              announceUpcoming(snapshot);
            });
            redoSnapshot = keepDailyRedoSnapshot(redoSnapshot, server.session.snapshot());
            mine.rail?.refreshPlay();
            announceUpcoming(server.session.snapshot());
            // Today's state again on every open (read-only), so a try finished since shows "Pay N to try again".
            if (server.session.snapshot().mode !== 'loading' && !server.session.snapshot().busy) void server.session.load();
          }).catch(() => undefined);
        }
        if (!dailyLab.enabled && handle.rail?.rail) {
          // The installed app cannot take a URL: N taps on the locked Daily card turn the lab on, open the screen, and
          // rebuild the selector under it so Daily is playable from then on.
          bindDailyLabUnlock(handle.rail.rail, () => !resolveDailyLabStateFromWindow().enabled, () => {
            const reopen = current;
            hide();
            if (reopen !== null) api.show(reopen);
            void openDailyLab();
          });
        }
      }).catch(() => {
        if (!open || destroyed || ticket !== generation) return;
        hide();
        deps.onUnavailable();
      });
    },
    syncVisibility: (visible) => {
      if (!visible && open) hide();
    }
  };
  return api;
};
