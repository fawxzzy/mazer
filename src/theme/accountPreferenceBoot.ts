/**
 * Boot step for the per-account setting caches (Zac 2026-12-18: "Everything should be account based, never device based").
 *
 * 1. Retires the device-wide keys of dark mode, floating anchor and the shard unlock notice: each value moves once into the
 *    stored session account's cache (only if that account has none cached) and the device-wide key is removed
 *    (legacyAccountPreferenceCache.ts `retireLegacyDeviceWidePreferenceKeys`). A Level Preview route never writes.
 * 2. Reads dark mode for the account whose session is stored (a guest reads the default, off) and remembers what it
 *    applied, so the menu reloads on an account switch only when the theme really has to change.
 *
 * No Phaser here (themeBoot.ts installs the theme).
 */
import {
  readLegacyStoredSessionAccountId,
  retireLegacyDeviceWidePreferenceKeys
} from '../legacy-runtime/legacyAccountPreferenceCache';
import { DARK_MODE_STORAGE_KEY, readDarkModePreference } from '../legacy-runtime/legacyDarkModePreference';
import { LEGACY_FLOATING_ANCHOR_STORAGE_KEY } from '../legacy-runtime/legacyFloatingAnchorPreference';
import { SHARD_UNLOCK_NOTICE_SEEN_KEY } from '../legacy-runtime/legacyShardNoticeStore';

/** Device-wide keys that must never hold a setting again (retired at boot; pinned by tests). */
export const LEGACY_RETIRED_DEVICE_PREFERENCE_KEYS = Object.freeze([
  DARK_MODE_STORAGE_KEY,
  LEGACY_FLOATING_ANCHOR_STORAGE_KEY,
  SHARD_UNLOCK_NOTICE_SEEN_KEY
]);

export interface DarkModeBootState {
  /** The account whose stored session the boot read (null = guest). */
  readonly accountId: string | null;
  /** That account's dark mode as the boot applied it (false for a guest). */
  readonly accountOn: boolean;
}

let bootState: DarkModeBootState = { accountId: null, accountOn: false };

/** What the boot applied, so the menu reloads only when an account change really needs the other theme. */
export const readDarkModeBootState = (): DarkModeBootState => bootState;

/** Runs the boot step and answers whether the dark theme applies. Never throws. */
export const bootAccountPreferences = (
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined,
  options: { readonly previewRoute: boolean }
): boolean => {
  const accountId = readLegacyStoredSessionAccountId(storage);
  if (!options.previewRoute) retireLegacyDeviceWidePreferenceKeys(storage, LEGACY_RETIRED_DEVICE_PREFERENCE_KEYS, accountId);
  const accountOn = readDarkModePreference(storage, accountId);
  bootState = { accountId, accountOn };
  return accountOn;
};
