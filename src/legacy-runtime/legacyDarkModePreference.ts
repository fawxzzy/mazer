/**
 * MAZER-UI-102: the Settings > Dark mode switch. Not part of the synced game-toggle blob; since MAZER-DATA-012 it follows
 * the ACCOUNT through the settings sync (legacyPreferenceSync.ts, value pref `dark`).
 *
 * ACCOUNT based, never device based (Zac 2026-12-18, the #857 pattern): the browser keeps only a per-account cache
 * (`mazer.dark-mode.v1:user:<id>`, legacyAccountPreferenceCache.ts) that the account sync overwrites. A guest has no stored
 * setting (reads off, writes refused), and a second account on the same browser starts from its own account value. The old
 * device-wide `mazer.dark-mode.v1` is moved into the stored session's account once at boot and removed
 * (src/theme/accountPreferenceBoot.ts).
 *
 * Default OFF: with nothing cached for this account the game looks exactly as it always has; only a cached 'on' gives the
 * dark theme. The theme is read at boot, so a switch reloads the game.
 */
import {
  readLegacyAccountPreferenceRaw,
  writeLegacyAccountPreference,
  type LegacyPreferenceAccountId
} from './legacyAccountPreferenceCache';

export const DARK_MODE_STORAGE_KEY = 'mazer.dark-mode.v1';

export const DARK_MODE_SETTING_LABEL = 'Purple theme';
export const DARK_MODE_SETTING_DESCRIPTION =
  'Darker look with purple accents. Your skins keep their colours. Reloads the game.';

export const readDarkModePreference = (
  storage: Pick<Storage, 'getItem'> | null | undefined,
  userId: LegacyPreferenceAccountId
): boolean => readLegacyAccountPreferenceRaw(storage, DARK_MODE_STORAGE_KEY, userId) === 'on';

/** False (nothing stored) for a guest, no storage or a failed write; the caller keeps the old look then. */
export const writeDarkModePreference = (
  storage: Pick<Storage, 'setItem'> | null | undefined,
  userId: LegacyPreferenceAccountId,
  enabled: boolean
): boolean => writeLegacyAccountPreference(storage, DARK_MODE_STORAGE_KEY, userId, enabled ? 'on' : 'off');
