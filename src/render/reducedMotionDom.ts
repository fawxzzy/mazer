/**
 * The DOM side of the one reduced-motion value (src/render/reducedMotion.ts).
 *
 * The scene publishes the EFFECTIVE value (device preference folded with the player's Settings > Reduce Motion
 * choice, which can be System, On or Off) on the root element as `data-mazer-motion="reduced" | "full"`. DOM
 * layers never read `prefers-reduced-motion` themselves:
 *   - CSS gates motion with `:root[data-mazer-motion='reduced'] ...` (never `@media (prefers-reduced-motion)`, which
 *     ignores the player's On and Off choices);
 *   - scripts read readMazerReducedMotion(window).
 * Boot publishes the device value first (publishMazerDeviceMotionAtBoot), so a layer that paints before the scene
 * still follows the device; the scene then overwrites it with the effective value whenever it may change.
 * Pinned by tests/render/reduced-motion-sources.test.ts.
 */

export const MAZER_MOTION_ATTRIBUTE = 'data-mazer-motion';
export type MazerMotionAttributeValue = 'reduced' | 'full';

export const MAZER_REDUCED_MOTION_MEDIA_QUERY = '(prefers-reduced-motion: reduce)';

interface MotionRootLike {
  getAttribute: (name: string) => string | null;
  setAttribute: (name: string, value: string) => void;
}

interface MotionDocumentLike {
  documentElement?: MotionRootLike | null;
}

interface MotionWindowLike {
  document?: MotionDocumentLike | null;
  matchMedia?: (query: string) => { matches: boolean };
}

/** The device preference only. The one place outside the scene's listener that reads the media query. */
export const readSystemPrefersReducedMotion = (win: MotionWindowLike | undefined | null): boolean => {
  try {
    return typeof win?.matchMedia === 'function' && win.matchMedia(MAZER_REDUCED_MOTION_MEDIA_QUERY).matches === true;
  } catch {
    return false;
  }
};

export const publishMazerReducedMotion = (doc: MotionDocumentLike | undefined | null, reducedMotion: boolean): void => {
  const root = doc?.documentElement;
  if (!root) {
    return;
  }
  const value: MazerMotionAttributeValue = reducedMotion ? 'reduced' : 'full';
  try {
    if (root.getAttribute(MAZER_MOTION_ATTRIBUTE) !== value) {
      root.setAttribute(MAZER_MOTION_ATTRIBUTE, value);
    }
  } catch {
    // Presentation only; a blocked attribute write must never stop the game.
  }
};

/** The published effective value; the device preference until the scene has published. */
export const readMazerReducedMotion = (win: MotionWindowLike | undefined | null): boolean => {
  try {
    const value = win?.document?.documentElement?.getAttribute(MAZER_MOTION_ATTRIBUTE) ?? null;
    if (value === 'reduced') {
      return true;
    }
    if (value === 'full') {
      return false;
    }
  } catch {
    // fall through to the device preference
  }
  return readSystemPrefersReducedMotion(win);
};

/** Boot: publish the device value before any DOM layer paints (the scene replaces it with the effective value). */
export const publishMazerDeviceMotionAtBoot = (win: MotionWindowLike | undefined | null): void => {
  if (win?.document?.documentElement?.getAttribute(MAZER_MOTION_ATTRIBUTE)) {
    return;
  }
  publishMazerReducedMotion(win?.document, readSystemPrefersReducedMotion(win));
};
