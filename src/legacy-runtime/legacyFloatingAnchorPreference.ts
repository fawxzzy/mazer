/**
 * MAZER-L9: the Settings > Floating anchor switch. Deliberately NOT part of the synced game-toggle blob (so it does not
 * change the account sync fingerprint). MAZER-DATA-012 (Zac 2026-12-17: "Everything should be account based"): it follows
 * the ACCOUNT through the settings sync (legacyPreferenceSync.ts, value pref `anchor`).
 *
 * ACCOUNT based, never device based (Zac 2026-12-18, the #857 pattern): the browser keeps only a per-account cache
 * (`mazer.floating-anchor.v1:user:<id>`, legacyAccountPreferenceCache.ts) that the account sync overwrites. A guest has no
 * stored setting: it reads the default and a switch lasts for this session only. The old device-wide key is moved into the
 * stored session's account once at boot and removed (src/theme/accountPreferenceBoot.ts).
 *
 * MAZER-CTRL-003 option B (Zac, 2026-11-19): default ON. With nothing cached or unreadable the anchor follows; only a cached
 * 'off' (the player switched it off) gives the old fixed anchor.
 */
import {
  readLegacyAccountPreferenceRaw,
  writeLegacyAccountPreference,
  type LegacyPreferenceAccountId
} from './legacyAccountPreferenceCache';

export const LEGACY_FLOATING_ANCHOR_STORAGE_KEY = 'mazer.floating-anchor.v1';

export const LEGACY_FLOATING_ANCHOR_LABEL = 'Floating anchor';
export const LEGACY_FLOATING_ANCHOR_DESCRIPTION =
  'When you drag far, your touch point follows your finger, so turning back is short. Follows your account.';
/** Signed-out players have no account to follow: the switch lasts for this visit only (see the header note). */
export const LEGACY_FLOATING_ANCHOR_DESCRIPTION_GUEST =
  'When you drag far, your touch point follows your finger, so turning back is short. Lasts for this visit.';

export const readLegacyFloatingAnchorPreference = (
  storage: Pick<Storage, 'getItem'> | null | undefined,
  userId: LegacyPreferenceAccountId
): boolean => readLegacyAccountPreferenceRaw(storage, LEGACY_FLOATING_ANCHOR_STORAGE_KEY, userId) !== 'off';

/** Returns the value the switch now shows: a guest or a failed write still flips it for this session. */
export const writeLegacyFloatingAnchorPreference = (
  storage: Pick<Storage, 'setItem'> | null | undefined,
  userId: LegacyPreferenceAccountId,
  enabled: boolean
): boolean => {
  writeLegacyAccountPreference(storage, LEGACY_FLOATING_ANCHOR_STORAGE_KEY, userId, enabled ? 'on' : 'off');
  return enabled;
};
