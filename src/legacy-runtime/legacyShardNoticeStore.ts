/**
 * "Star unlocked" notice seen flag (2026-12-01, Zac: "the goal is open notice pops up in every level").
 *
 * The unlock notice is a one-time lesson: once a player has seen it, the burst and the open star say the rest.
 *
 * ACCOUNT based, never device based (Zac 2026-12-18, the #857 pattern): "seen" lives on the account (MAZER-DATA-012 flag
 * `shard`, legacyPreferenceSync.ts); the browser keeps only a per-account cache `mazer.shard.unlock-notice.seen.v1:user:<id>`
 * = "1" (legacyAccountPreferenceCache.ts). The old device-wide key is moved into the stored session's account once at boot
 * and removed (src/theme/accountPreferenceBoot.ts).
 *
 * - A guest has no stored flag: the notice shows once per session (memory only).
 * - A signed-in account whose settings this page has not read yet does not see it now (nothing is marked): a new device
 *   with an empty cache must not show a lesson the account already saw. It shows at a later unlock once the account is
 *   read and still says unseen.
 * - Storage is injected and must be the scene's storage, so Level Preview (its in-memory sandbox) never writes the real
 *   record, and a menu or demo context that passes no storage writes nothing at all.
 * - Missing, corrupt or throwing storage falls back to an in-memory flag and never throws.
 * - Reset level and new levels do not clear it; nothing in play does.
 */
import {
  isLegacyPreferenceAccount,
  readLegacyAccountPreferenceRaw,
  writeLegacyAccountPreference
} from './legacyAccountPreferenceCache';

export const SHARD_UNLOCK_NOTICE_SEEN_KEY = 'mazer.shard.unlock-notice.seen.v1';

export type ShardNoticeStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** Whose flag it is and whether this page has read that account's settings yet (legacyPreferenceSceneBridge). */
export interface LegacyShardNoticeAccount {
  readonly userId: string | null;
  readonly accountRead: boolean;
}

export interface LegacyShardUnlockNoticeStore {
  isSeen(): boolean;
  markSeen(): void;
}

export const readShardUnlockNoticeSeen = (
  storage: Pick<Storage, 'getItem'> | null | undefined,
  userId: string | null | undefined
): boolean | null => {
  const raw = readLegacyAccountPreferenceRaw(storage, SHARD_UNLOCK_NOTICE_SEEN_KEY, userId);
  return raw === undefined ? null : raw === '1';
};

export const raiseShardUnlockNoticeSeen = (
  storage: Pick<Storage, 'setItem'> | null | undefined,
  userId: string | null | undefined
): boolean => writeLegacyAccountPreference(storage, SHARD_UNLOCK_NOTICE_SEEN_KEY, userId, '1');

export const createLegacyShardUnlockNoticeStore = (
  storage: () => ShardNoticeStorage | null | undefined,
  account: () => LegacyShardNoticeAccount | null | undefined = () => null
): LegacyShardUnlockNoticeStore => {
  let memorySeen = false;
  const readAccount = (): LegacyShardNoticeAccount | null => {
    try {
      const value = account();
      return value && isLegacyPreferenceAccount(value.userId) ? value : null;
    } catch {
      return null;
    }
  };
  const readStorage = (): ShardNoticeStorage | null | undefined => {
    try {
      return storage();
    } catch {
      return null;
    }
  };
  return {
    isSeen(): boolean {
      if (memorySeen) return true;
      const owner = readAccount();
      if (owner === null) return false;
      if (readShardUnlockNoticeSeen(readStorage(), owner.userId) === true) return true;
      // Not read yet: the account may already have seen it on another device; wait rather than show it twice.
      return !owner.accountRead;
    },
    markSeen(): void {
      memorySeen = true;
      const owner = readAccount();
      if (owner !== null) raiseShardUnlockNoticeSeen(readStorage(), owner.userId);
    }
  };
};
