// Browser-tab tutorial (default on; legacyBrowserTutorialLab.ts): the one seam inside MenuScene.
//
// While the tutorial runs, the scene asks two questions:
//  - holdBrowserTutorialAtGoal(): on the goal-arrival step, true means "stop here". The scene then skips the cycle
//    record and the next-maze build, so the level number never advances in a browser tab; the tutorial overlay takes
//    over (card, then the Install screen).
//  - isBrowserTutorialActive(): hides the sandbox's dev-only "PREVIEW L5" footer tag and the pause menu's level-jump rows.
// Off (not started) both answer false and the scene behaves exactly as before. No Phaser, no DOM.

let active = false;
let held = false;
let onGoal: (() => void) | null = null;

export const startBrowserTutorialHold = (listener: () => void): void => {
  active = true;
  held = false;
  onGoal = listener;
};

export const isBrowserTutorialActive = (): boolean => active;

/** Called by the scene on the goal-arrival step. Fires the listener once; every call while active answers true. */
export const holdBrowserTutorialAtGoal = (): boolean => {
  if (!active) return false;
  if (!held) {
    held = true;
    try {
      onGoal?.();
    } catch {
      // The hold itself must not depend on the overlay: the level still does not advance.
    }
  }
  return true;
};

export const resetBrowserTutorialHoldForTests = (): void => {
  active = false;
  held = false;
  onGoal = null;
};
