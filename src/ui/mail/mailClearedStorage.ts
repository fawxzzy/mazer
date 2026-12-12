import { readLegacyStorageItem } from '../../legacy-runtime/legacyStorageRead';
import { isValidUpdateId } from './mailUpdateValidator';

/**
 * Storage for CLEARED updates (MAZER-MSG-003). "Clear" hides an update on THIS device only: the catalog is never touched
 * and a cleared update never comes back. Key `mail.cleared.v1`, one record per account (guests: per device), every
 * storage touch inside try/catch with an in-memory fallback, exactly like the seen marker (mailSeenStorage.ts).
 * Nothing here is a secret: update ids only. Not called "Delete" anywhere the player can see it.
 */
export const MAIL_CLEARED_KEY = 'mail.cleared.v1';
/** Only the newest ids are kept; older ones fell out of the inbox's own cap long ago. */
export const MAIL_CLEARED_MAX = 100;

export interface MailClearedStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const memory = new Map<string, readonly string[]>();

export const mailClearedKey = (scope: string | null): string => (
  scope === null || scope === '' ? MAIL_CLEARED_KEY : `${MAIL_CLEARED_KEY}:${scope}`
);

const defaultStorage = (): MailClearedStorageLike | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** Tolerant reader: anything not a list of valid update ids becomes "nothing cleared". */
export const parseMailCleared = (raw: unknown): readonly string[] => {
  const list = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>).ids : null;
  if (!Array.isArray(list)) {
    return [];
  }
  return list.filter((id): id is string => typeof id === 'string' && isValidUpdateId(id));
};

const union = (a: readonly string[], b: readonly string[]): readonly string[] => (
  [...new Set([...a, ...b])].sort().slice(-MAIL_CLEARED_MAX)
);

/** Reads the cleared ids; `readFailed` is true when storage threw (the stored list is unknown, not empty). */
const readMailClearedChecked = (
  key: string,
  storage: MailClearedStorageLike | null
): { readonly ids: ReadonlySet<string>; readonly readFailed: boolean } => {
  const fromMemory = memory.get(key) ?? [];
  if (storage === null) {
    return { ids: new Set(fromMemory), readFailed: false };
  }
  const read = readLegacyStorageItem(storage, key);
  if (!read.ok) {
    return { ids: new Set(fromMemory), readFailed: true };
  }
  try {
    return { ids: new Set(read.raw === null ? fromMemory : union(parseMailCleared(JSON.parse(read.raw) as unknown), fromMemory)), readFailed: false };
  } catch {
    return { ids: new Set(fromMemory), readFailed: false };
  }
};

export const readMailCleared = (scope: string | null, storage: MailClearedStorageLike | null = defaultStorage()): ReadonlySet<string> => (
  readMailClearedChecked(mailClearedKey(scope), storage).ids
);

/** Adds ids to the cleared set (never removes one) and returns what is now cleared. */
export const addMailCleared = (
  scope: string | null,
  ids: readonly string[],
  storage: MailClearedStorageLike | null = defaultStorage()
): ReadonlySet<string> => {
  const key = mailClearedKey(scope);
  const current = readMailClearedChecked(key, storage);
  const merged = union([...current.ids], ids.filter(isValidUpdateId));
  memory.set(key, merged);
  // A read that threw leaves the stored list unknown: keep this session in memory and never write over it.
  if (storage !== null && !current.readFailed) {
    try {
      storage.setItem(key, JSON.stringify({ ids: merged }));
    } catch {
      // Blocked or full storage: the in-memory copy keeps this session consistent.
    }
  }
  return new Set(merged);
};

/** Test hook: forget the in-memory copies. */
export const resetMailClearedMemory = (): void => {
  memory.clear();
};
