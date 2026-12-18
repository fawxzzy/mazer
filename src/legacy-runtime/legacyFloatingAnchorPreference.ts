/**
 * MAZER-L9: the Settings > Floating anchor switch. Deliberately NOT part of the synced game-toggle blob (so it does not
 * change the account sync fingerprint). MAZER-DATA-012 (Zac 2026-12-17: "Everything should be account based"): it follows
 * the ACCOUNT through the settings sync (legacyPreferenceSync.ts); this key stays the device's working copy, read and written
 * exactly as before, so it works offline and for guests.
 * MAZER-CTRL-003 option B (Zac, 2026-11-19): default ON. With the key absent or unreadable the anchor follows; only a
 * stored 'off' (the player switched it off) gives the old fixed anchor.
 */
export const LEGACY_FLOATING_ANCHOR_STORAGE_KEY = 'mazer.floating-anchor.v1';

export const LEGACY_FLOATING_ANCHOR_LABEL = 'Floating anchor';
export const LEGACY_FLOATING_ANCHOR_DESCRIPTION =
  'When you drag far, your touch point follows your finger, so turning back is short. Follows your account.';

export const readLegacyFloatingAnchorPreference = (
  storage: Pick<Storage, 'getItem'> | undefined
): boolean => {
  if (!storage) {
    return true;
  }
  try {
    return storage.getItem(LEGACY_FLOATING_ANCHOR_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
};

export const writeLegacyFloatingAnchorPreference = (
  storage: Pick<Storage, 'setItem'> | undefined,
  enabled: boolean
): boolean => {
  if (!storage) {
    return enabled;
  }
  try {
    storage.setItem(LEGACY_FLOATING_ANCHOR_STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {
    // Best effort, like every other preference write: the switch still works for this session.
  }
  return enabled;
};
