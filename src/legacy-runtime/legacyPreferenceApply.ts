/**
 * What a pulled setting changes on screen (MAZER-DATA-012). Pure helpers for the menu scene; no Phaser here.
 *  - Floating anchor: read live, applies at once.
 *  - Dark mode: the theme is read once at boot (themeBoot.ts), so a pulled change reloads the page. The reload is bounded:
 *    at most one per LEGACY_PREFERENCE_RELOAD_MIN_MS per tab session, so a store that will not keep the value can never loop.
 *  - Last mode and the rating prompt state are read when the menu asks, so they need nothing here.
 */
import type { LegacyPreferenceName } from './legacyPreferenceSync';

export const LEGACY_PREFERENCE_RELOAD_KEY = 'mazer.prefsync.reload.v1';
export const LEGACY_PREFERENCE_RELOAD_MIN_MS = 30_000;

export interface LegacyPulledPreferenceEffects {
  readonly anchor: boolean;
  readonly dark: boolean;
  /** Colour-blind mode is applied at boot like the theme, so a pulled change reloads too. */
  readonly colourBlind: boolean;
}

export const resolveLegacyPulledPreferenceEffects = (names: readonly LegacyPreferenceName[]): LegacyPulledPreferenceEffects => ({
  anchor: names.includes('anchor'),
  dark: names.includes('dark'),
  colourBlind: names.includes('cb')
});

/**
 * True when a reload may happen now; records the attempt first. Without a usable tab-session store it says false (an
 * unguarded reload could loop): the pulled value still applies at the next launch.
 */
export const claimLegacyPreferenceReload = (
  nowMs: number,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined = readSessionStorage()
): boolean => {
  if (!storage) return false;
  try {
    const last = Number(storage.getItem(LEGACY_PREFERENCE_RELOAD_KEY));
    if (Number.isFinite(last) && last > 0 && nowMs - last < LEGACY_PREFERENCE_RELOAD_MIN_MS) return false;
    storage.setItem(LEGACY_PREFERENCE_RELOAD_KEY, String(nowMs));
    return true;
  } catch {
    return false;
  }
};

function readSessionStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}
