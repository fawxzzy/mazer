/**
 * Per-account browser caches for player settings (Zac 2026-12-18: "Everything should be account based, never device based").
 *
 * A setting lives on the signed-in ACCOUNT (the settings sync, legacyPreferenceSync.ts). The browser keeps only a cache per
 * account at `<key>:user:<id>` (the same shape as legacyAuth `resolveLegacyAuthScopedStorageKey`) that the account sync
 * overwrites. There is no device-wide copy: a guest has no stored setting (reads give nothing, writes are refused), and a
 * second account on the same browser starts from its own account value, never from whoever used the device before.
 *
 * Used by dark mode, floating anchor and the shard unlock notice. Colour-blind mode (#857) has the same shape in
 * legacyColourBlindPreference.ts. No Phaser, no DOM.
 */
import { MAZER_OAUTH_AUTH_SESSION_KEY } from './legacyAccountPortal';

/** The account a cached setting belongs to; null / undefined / '' = a guest (no stored setting). */
export type LegacyPreferenceAccountId = string | null | undefined;

export const isLegacyPreferenceAccount = (userId: LegacyPreferenceAccountId): userId is string =>
  typeof userId === 'string' && userId.length > 0;

/** `<base>:user:<sanitised id>`, the same shape as every other per-account key. */
export const resolveLegacyAccountPreferenceKey = (baseKey: string, userId: string): string =>
  `${baseKey}:user:${userId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

/**
 * This account's cached value: a string, null when the account has none cached, undefined when there is nothing to read
 * (a guest, no storage, or storage that throws). Never throws.
 */
export const readLegacyAccountPreferenceRaw = (
  storage: Pick<Storage, 'getItem'> | null | undefined,
  baseKey: string,
  userId: LegacyPreferenceAccountId
): string | null | undefined => {
  if (!storage || !isLegacyPreferenceAccount(userId)) return undefined;
  try {
    return storage.getItem(resolveLegacyAccountPreferenceKey(baseKey, userId));
  } catch {
    return undefined;
  }
};

/** Writes this account's cache. A guest, no storage or a throwing store writes nothing and answers false. */
export const writeLegacyAccountPreference = (
  storage: Pick<Storage, 'setItem'> | null | undefined,
  baseKey: string,
  userId: LegacyPreferenceAccountId,
  value: string
): boolean => {
  if (!storage || !isLegacyPreferenceAccount(userId)) return false;
  try {
    storage.setItem(resolveLegacyAccountPreferenceKey(baseKey, userId), value);
    return true;
  } catch {
    return false;
  }
};

/** The signed-in account from a scene auth snapshot; null for a guest or an unresolved sign-in. */
export const resolveLegacyPreferenceAccountId = (
  snapshot: { status?: string | null; userId?: string | null } | null | undefined
): string | null => (snapshot?.status === 'authenticated' && isLegacyPreferenceAccount(snapshot.userId) ? snapshot.userId : null);

/**
 * The account whose session this browser has stored right now (the record the sign-in client restores), read synchronously
 * so the boot can pick the theme before anything draws. Null when signed out or unreadable.
 */
export const readLegacyStoredSessionAccountId = (
  storage: Pick<Storage, 'getItem'> | null | undefined,
  storageKey: string = MAZER_OAUTH_AUTH_SESSION_KEY
): string | null => {
  if (!storage) return null;
  try {
    const raw = storage.getItem(storageKey);
    const parsed: unknown = raw === null ? null : JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const id = (parsed as { user?: { id?: unknown } | null }).user?.id;
    return isLegacyPreferenceAccount(id as LegacyPreferenceAccountId) ? (id as string) : null;
  } catch {
    return null;
  }
};

/**
 * Retires device-wide setting keys: each value moves ONCE into the stored session account's cache (only when that account
 * has nothing cached for it, so the account's own value is never overwritten), then the device-wide key is removed. With
 * no stored session the value is simply dropped: a guest has no stored setting. Never throws.
 *
 * Why adopt instead of only removing: the value on this browser belongs, as far as we can know, to the account signed in
 * here, and that account may not have pushed it yet. After this runs the key is gone, so no later account inherits it.
 */
export const retireLegacyDeviceWidePreferenceKeys = (
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined,
  baseKeys: readonly string[],
  accountId: LegacyPreferenceAccountId
): void => {
  if (!storage) return;
  for (const baseKey of baseKeys) {
    try {
      const deviceValue = storage.getItem(baseKey);
      if (deviceValue === null) continue;
      if (readLegacyAccountPreferenceRaw(storage, baseKey, accountId) === null) {
        writeLegacyAccountPreference(storage, baseKey, accountId, deviceValue);
      }
      storage.removeItem(baseKey);
    } catch {
      // A broken store keeps nothing we read anyway.
    }
  }
};
