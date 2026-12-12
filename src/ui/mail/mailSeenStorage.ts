import { readLegacyStorageItem } from '../../legacy-runtime/legacyStorageRead';
import type { MailSeenState } from './mailTypes';
import { EMPTY_MAIL_SEEN, mergeMailSeen, parseMailSeen } from './mailUnread';

/**
 * Storage for the Mail unread marker (`mail.seen.v1`, MAZER-MSG-001). Every storage touch is inside try/catch (private
 * mode, blocked storage, quota, a missing `localStorage`) and falls back to an in-memory copy, so Mail never throws
 * and never loses a marker within a session. Nothing here is a secret: ids and times only.
 *
 * Scope: signed-in players pass their account id (one marker per account on a shared device); guests pass null (one
 * marker per device).
 */

export const MAIL_SEEN_KEY = 'mail.seen.v1';

export interface MailSeenStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const memory = new Map<string, MailSeenState>();

export const mailSeenKey = (scope: string | null): string => (
  scope === null || scope === '' ? MAIL_SEEN_KEY : `${MAIL_SEEN_KEY}:${scope}`
);

const defaultStorage = (): MailSeenStorageLike | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** Reads the stored markers; `readFailed` is true when storage threw (the stored value is unknown, not empty). */
const readMailSeenChecked = (
  key: string,
  storage: MailSeenStorageLike | null
): { readonly readFailed: boolean; readonly state: MailSeenState } => {
  const fromMemory = memory.get(key) ?? EMPTY_MAIL_SEEN;
  if (storage === null) {
    return { readFailed: false, state: fromMemory };
  }
  const read = readLegacyStorageItem(storage, key);
  if (!read.ok) {
    return { readFailed: true, state: fromMemory };
  }
  if (read.raw === null) {
    return { readFailed: false, state: fromMemory };
  }
  try {
    return { readFailed: false, state: mergeMailSeen(parseMailSeen(JSON.parse(read.raw) as unknown), fromMemory) };
  } catch {
    return { readFailed: false, state: fromMemory };
  }
};

export const readMailSeen = (scope: string | null, storage: MailSeenStorageLike | null = defaultStorage()): MailSeenState => (
  readMailSeenChecked(mailSeenKey(scope), storage).state
);

/** Writes the later marker per field (never moves backwards) and returns what is now current. */
export const writeMailSeen = (
  scope: string | null,
  next: MailSeenState,
  storage: MailSeenStorageLike | null = defaultStorage()
): MailSeenState => {
  const key = mailSeenKey(scope);
  const current = readMailSeenChecked(key, storage);
  const merged = mergeMailSeen(current.state, parseMailSeen(next));
  memory.set(key, merged);
  // A read that threw leaves the stored markers unknown: keep this session in memory and never write over them.
  if (storage !== null && !current.readFailed) {
    try {
      storage.setItem(key, JSON.stringify(merged));
    } catch {
      // Blocked or full storage: the in-memory copy above keeps this session consistent.
    }
  }
  return merged;
};

/** Test hook: forget the in-memory copies. */
export const resetMailSeenMemory = (): void => {
  memory.clear();
};
