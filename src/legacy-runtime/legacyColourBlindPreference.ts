/**
 * MAZER-A11Y-001: the Settings > Colour-blind mode switch and its one-time "ask after sign-in" flag.
 *
 * ACCOUNT based, never device based (Zac 2026-12-18: "Everything should be account based, never device based"). Both
 * values live on the signed-in account through the settings sync (legacyPreferenceSync.ts: value pref `cb`, flag `cbask`).
 * The browser keeps only a per-account cache (`<key>:user:<id>`) that the account sync overwrites; there is no device-wide
 * copy, so a guest has no stored setting (reads say off / not asked, writes are refused) and a second account on the same
 * browser starts from its own account value, never from whoever used the device before.
 *
 * Default OFF: with no cache for this account the game looks exactly as it always has. The palette is applied at boot
 * (src/theme/colourBlind/colourBlindBoot.ts) for the account whose session is stored, so a switch reloads the game, the
 * same bounded reload a pulled dark-mode change uses.
 *
 * The retired device-wide keys (`mazer.colour-blind.v1`, `mazer.colour-blind-asked.v1`, shipped 2026-12-18 in #855 behind
 * the lab flag) are removed at boot and never read: the account already holds what they pushed.
 */
import { MAZER_OAUTH_AUTH_SESSION_KEY } from './legacyAccountPortal';

export const COLOUR_BLIND_STORAGE_KEY = 'mazer.colour-blind.v1';
/** Set once the player has answered (or skipped) the post-sign-in question, on any device, so it is never asked twice. */
export const COLOUR_BLIND_ASKED_STORAGE_KEY = 'mazer.colour-blind-asked.v1';

/** Device-wide keys that must never hold a colour-blind value again (removed at boot; pinned by tests). */
export const COLOUR_BLIND_RETIRED_DEVICE_KEYS = Object.freeze([COLOUR_BLIND_STORAGE_KEY, COLOUR_BLIND_ASKED_STORAGE_KEY]);

export const COLOUR_BLIND_SETTING_LABEL = 'Colour-blind mode';
export const COLOUR_BLIND_SETTING_DESCRIPTION =
  'Colours that stay apart for colour-blind players. Every meaning also has its own shape. Reloads the game.';

/** The account a colour-blind value belongs to; null for a guest (no stored setting). */
export type ColourBlindAccountId = string | null | undefined;

/** Same scope shape as legacyAuth `resolveLegacyAuthScopedStorageKey` (`<base>:user:<sanitised id>`). */
export const resolveColourBlindAccountKey = (baseKey: string, userId: string): string =>
  `${baseKey}:user:${userId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

const usable = (userId: ColourBlindAccountId): userId is string => typeof userId === 'string' && userId.length > 0;

export const readColourBlindPreference = (storage: Pick<Storage, 'getItem'> | undefined | null, userId: ColourBlindAccountId): boolean => {
  if (!storage || !usable(userId)) return false;
  try {
    return storage.getItem(resolveColourBlindAccountKey(COLOUR_BLIND_STORAGE_KEY, userId)) === 'on';
  } catch {
    return false;
  }
};

export const writeColourBlindPreference = (
  storage: Pick<Storage, 'setItem'> | undefined | null,
  userId: ColourBlindAccountId,
  enabled: boolean
): boolean => {
  if (!storage || !usable(userId)) return false;
  try {
    storage.setItem(resolveColourBlindAccountKey(COLOUR_BLIND_STORAGE_KEY, userId), enabled ? 'on' : 'off');
    return true;
  } catch {
    return false;
  }
};

export const readColourBlindAsked = (storage: Pick<Storage, 'getItem'> | undefined | null, userId: ColourBlindAccountId): boolean => {
  if (!storage || !usable(userId)) return false;
  try {
    return storage.getItem(resolveColourBlindAccountKey(COLOUR_BLIND_ASKED_STORAGE_KEY, userId)) === '1';
  } catch {
    return false;
  }
};

export const raiseColourBlindAsked = (storage: Pick<Storage, 'setItem'> | undefined | null, userId: ColourBlindAccountId): boolean => {
  if (!storage || !usable(userId)) return false;
  try {
    storage.setItem(resolveColourBlindAccountKey(COLOUR_BLIND_ASKED_STORAGE_KEY, userId), '1');
    return true;
  } catch {
    return false;
  }
};

/** The signed-in account from a scene auth snapshot; null for a guest or an unresolved sign-in. */
export const resolveColourBlindAccountId = (
  snapshot: { status?: string | null; userId?: string | null } | null | undefined
): string | null => (snapshot?.status === 'authenticated' && usable(snapshot.userId) ? snapshot.userId : null);

/**
 * The account whose session this browser has stored right now (the same record the sign-in client restores), read
 * synchronously so the boot can pick the palette before anything draws. Null when signed out or unreadable.
 */
export const readColourBlindSessionAccountId = (
  storage: Pick<Storage, 'getItem'> | undefined | null,
  storageKey: string = MAZER_OAUTH_AUTH_SESSION_KEY
): string | null => {
  if (!storage) return null;
  try {
    const raw = storage.getItem(storageKey);
    const parsed: unknown = raw === null ? null : JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const id = (parsed as { user?: { id?: unknown } | null }).user?.id;
    return typeof id === 'string' && id.length > 0 ? id : null;
  } catch {
    return null;
  }
};

/** Removes every retired device-wide colour-blind key (and any extra keys given). Never throws. */
export const purgeRetiredColourBlindDeviceKeys = (
  storage: Pick<Storage, 'removeItem'> | undefined | null,
  extraKeys: readonly string[] = []
): void => {
  if (!storage) return;
  for (const key of [...COLOUR_BLIND_RETIRED_DEVICE_KEYS, ...extraKeys]) {
    try {
      storage.removeItem(key);
    } catch {
      // A broken store keeps nothing we read anyway.
    }
  }
};
