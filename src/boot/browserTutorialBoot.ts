/**
 * Boot wiring for the browser-tab tutorial (look B, build default ON since 2026-12-20; rules in
 * src/legacy-runtime/legacyBrowserTutorialLab.ts and docs/ops/MAZER-INSTALL-GATE-ALWAYS-ON-2026-11-14.md "Tutorial lab").
 *
 * Lab off (`?lab=off`, an installed app, a returning player): `prepareBrowserTutorialBoot` answers `start: false` and changes nothing, so main.ts
 * runs the install gate first exactly as before. On (the default), in a browser tab, with nothing account-shaped on the URL:
 * the address bar gets the Level Preview sandbox (`previewLevel` + `seed`) BEFORE anything reads it, so the account
 * bootstrap, auth client and every remote write stay off (legacyLevelPreview.ts); the gate is shown at the tutorial's
 * clear instead of at boot. The visitor's own URL goes back on the clear, before any Add to Home Screen can read it.
 */
import { shouldShowMazerInstallGate, MAZER_INSTALL_GATE_OVERLAY_ID } from './installGate';
import { getInstallSurfaceState } from './installSurface';
import { createDailyLabTapCounter } from '../legacy-runtime/legacyDailyLab';
import {
  TUTORIAL_LAB_UNLOCK_TAPS,
  TUTORIAL_LAB_UNLOCK_WINDOW_MS,
  buildTutorialSandboxSearch,
  enableTutorialLab,
  markTutorialTabDone,
  resolveTutorialLabState,
  shouldStartBrowserTutorial,
  type TutorialLabState
} from '../legacy-runtime/legacyBrowserTutorialLab';

type GameForTutorial = Parameters<typeof import('../render/browserTutorialOverlay').installBrowserTutorialOverlay>[1];

const storageOf = (win: Window, kind: 'localStorage' | 'sessionStorage'): Storage | null => {
  try {
    return win[kind];
  } catch {
    return null;
  }
};

export interface BrowserTutorialBoot {
  readonly start: boolean;
  readonly lab: TutorialLabState;
  /** Mark this tab done and put the visitor's own URL back (the clear). */
  readonly finish: () => void;
}

export const prepareBrowserTutorialBoot = (win: Window, facts: { gateRuns: boolean; accountReturnPending: boolean }): BrowserTutorialBoot => {
  const session = storageOf(win, 'sessionStorage');
  const lab = resolveTutorialLabState({ search: win.location.search, storage: storageOf(win, 'localStorage'), session });
  const start = shouldStartBrowserTutorial({
    lab,
    gateRuns: facts.gateRuns,
    gateWouldBlock: facts.gateRuns && lab.enabled && shouldShowMazerInstallGate(getInstallSurfaceState()),
    accountReturnPending: facts.accountReturnPending
  });
  const visitorUrl = win.location.href;
  if (start) {
    const url = new URL(visitorUrl);
    win.history.replaceState(win.history.state, '', `${url.pathname}${buildTutorialSandboxSearch(url.search)}${url.hash}`);
  }
  return {
    start,
    lab,
    finish: () => {
      markTutorialTabDone(session);
      if (start) {
        try {
          win.history.replaceState(win.history.state, '', visitorUrl);
        } catch {
          // The address bar keeps the sandbox query; the gate is up either way.
        }
      }
    }
  };
};

/** Loads the overlay chunk (only when the tutorial runs) and starts it. A failed load shows the gate: no dead end. */
export const startBrowserTutorialOverlay = async (
  win: Window,
  game: GameForTutorial,
  boot: BrowserTutorialBoot,
  showGateInstead: () => void
): Promise<void> => {
  try {
    const overlay = await import('../render/browserTutorialOverlay');
    overlay.installBrowserTutorialOverlay(win, game, { lab: boot.lab, onCleared: boot.finish });
  } catch (error) {
    console.warn('[mazer] browser tutorial failed to load; showing the install screen', error);
    boot.finish();
    showGateInstead();
  }
};

/**
 * The phone way in: TUTORIAL_LAB_UNLOCK_TAPS taps on the Install screen's app icon turn the lab on and reload into the
 * tutorial. Delegated on the document because the gate re-renders its card when the install state changes.
 */
export const bindTutorialLabUnlockOnGate = (win: Window, reload: () => void = () => win.location.reload()): void => {
  const tap = createDailyLabTapCounter(TUTORIAL_LAB_UNLOCK_TAPS, TUTORIAL_LAB_UNLOCK_WINDOW_MS);
  win.document.addEventListener('click', (event) => {
    const target = event.target as Element | null;
    if (!target?.closest?.(`#${MAZER_INSTALL_GATE_OVERLAY_ID} .mazer-surface-appicon`)) return;
    if (tap(Date.now())) {
      enableTutorialLab(storageOf(win, 'localStorage'), storageOf(win, 'sessionStorage'));
      reload();
    }
  });
};
