/**
 * The device side of the preference account sync (MAZER-DATA-012): maps each synced setting onto the store the game
 * already reads, through that store's own read / write functions, so the sync can never write a shape the game cannot read.
 * The stores keep their keys and shapes (offline-first: the game reads and writes them exactly as before; the sync only
 * reconciles them with the account). No Phaser here.
 */
import { readLegacyAccountPreferenceRaw } from './legacyAccountPreferenceCache';
import { createLegacyAuthScopedStorage } from './legacyAuth';
import {
  COLOUR_BLIND_ASKED_STORAGE_KEY,
  COLOUR_BLIND_STORAGE_KEY,
  raiseColourBlindAsked,
  readColourBlindAsked,
  readColourBlindPreference,
  writeColourBlindPreference
} from './legacyColourBlindPreference';
import {
  DARK_MODE_STORAGE_KEY,
  readDarkModePreference,
  writeDarkModePreference
} from './legacyDarkModePreference';
import {
  LEGACY_FLOATING_ANCHOR_STORAGE_KEY,
  readLegacyFloatingAnchorPreference,
  writeLegacyFloatingAnchorPreference
} from './legacyFloatingAnchorPreference';
import { LEGACY_GAME_MODES, resolveLegacyGameMode } from './legacyGameModes';
import {
  LEGACY_LAST_PLAYED_GAME_MODE_STORAGE_KEY,
  readLegacyLastPlayedGameMode,
  writeLegacyLastPlayedGameMode
} from './legacyMenuModeFollow';
import {
  mergeLegacyRatingPromptRecords,
  readLegacyRatingPromptRecordChecked,
  writeLegacyRatingPromptRecord
} from './legacyRatingPrompt';
import { raiseShardUnlockNoticeSeen, readShardUnlockNoticeSeen, SHARD_UNLOCK_NOTICE_SEEN_KEY } from './legacyShardNoticeStore';
import type {
  LegacyPreferenceDevice,
  LegacyPreferenceFlagName,
  LegacyPreferenceValueName
} from './legacyPreferenceSync';

/** Every localStorage key a settings marker reads or writes (the inventory in docs/ops/MAZER-DEVICE-VS-ACCOUNT-STORES-2026-12-17.md). */
export const LEGACY_PREFERENCE_SYNCED_STORAGE_KEYS = Object.freeze([
  `${COLOUR_BLIND_STORAGE_KEY}:user:<userId>`,
  `${COLOUR_BLIND_ASKED_STORAGE_KEY}:user:<userId>`,
  `${DARK_MODE_STORAGE_KEY}:user:<userId>`,
  `${LEGACY_FLOATING_ANCHOR_STORAGE_KEY}:user:<userId>`,
  LEGACY_LAST_PLAYED_GAME_MODE_STORAGE_KEY,
  `${SHARD_UNLOCK_NOTICE_SEEN_KEY}:user:<userId>`,
  'mazer.ratingPrompt.v1:<userId>'
]);

export type LegacyPreferenceBrowserStorage = Pick<Storage, 'getItem' | 'setItem'>;

const onOff = (enabled: boolean): string => (enabled ? 'on' : 'off');

/**
 * `storage` is the browser's localStorage (null = none: nothing is read or written, every read says unreadable).
 * `userId` is the signed-in account the per-account keys (last mode, rating prompt, colour-blind mode and its question,
 * dark mode, floating anchor, shard notice seen) are scoped to. Nothing here reads or writes a device-wide setting key.
 */
export const createLegacyPreferenceDevice = (
  storage: LegacyPreferenceBrowserStorage | null | undefined,
  userId: string
): LegacyPreferenceDevice => {
  const modeStorage = storage ? createLegacyAuthScopedStorage(storage, LEGACY_LAST_PLAYED_GAME_MODE_STORAGE_KEY, { userId }) : undefined;
  const readRating = () => readLegacyRatingPromptRecordChecked(storage, userId);
  return {
    readValue: (name: LegacyPreferenceValueName) => {
      if (!storage) return null;
      if (name === 'dark') return onOff(readDarkModePreference(storage, userId));
      if (name === 'cb') return onOff(readColourBlindPreference(storage, userId));
      if (name === 'anchor') return onOff(readLegacyFloatingAnchorPreference(storage, userId));
      return readLegacyLastPlayedGameMode(modeStorage);
    },
    // A per-account cache that holds nothing has no opinion (a new device, or the boot just retired a device-wide key):
    // the sync then treats it as first contact, so the account value lands instead of the default being pushed over it.
    hasValue: (name: LegacyPreferenceValueName) => {
      const baseKey = name === 'dark' ? DARK_MODE_STORAGE_KEY
        : name === 'cb' ? COLOUR_BLIND_STORAGE_KEY
          : name === 'anchor' ? LEGACY_FLOATING_ANCHOR_STORAGE_KEY
            : null;
      if (baseKey === null) return true;
      return readLegacyAccountPreferenceRaw(storage, baseKey, userId) !== null;
    },
    writeValue: (name, value) => {
      if (!storage) return false;
      if (name === 'dark') return writeDarkModePreference(storage, userId, value === 'on');
      if (name === 'cb') return writeColourBlindPreference(storage, userId, value === 'on');
      if (name === 'anchor') {
        writeLegacyFloatingAnchorPreference(storage, userId, value === 'on');
        return readLegacyAccountPreferenceRaw(storage, LEGACY_FLOATING_ANCHOR_STORAGE_KEY, userId) === value;
      }
      if (!LEGACY_GAME_MODES.some((mode) => mode.id === value)) return false;
      writeLegacyLastPlayedGameMode(modeStorage, resolveLegacyGameMode(value).id);
      return true;
    },
    readFlag: (name: LegacyPreferenceFlagName) => {
      if (!storage) return null;
      if (name === 'cbask') return readColourBlindAsked(storage, userId);
      if (name === 'shard') return readShardUnlockNoticeSeen(storage, userId);
      const read = readRating();
      return read.readFailed ? null : read.record.submitted;
    },
    raiseFlag: (name) => {
      if (!storage) return false;
      if (name === 'cbask') return raiseColourBlindAsked(storage, userId);
      if (name === 'shard') return raiseShardUnlockNoticeSeen(storage, userId);
      const read = readRating();
      if (read.readFailed) return false;
      return writeLegacyRatingPromptRecord(storage, userId, mergeLegacyRatingPromptRecords(read.record, { ...read.record, submitted: true }));
    },
    readDismissedLevel: () => {
      if (!storage) return null;
      const read = readRating();
      return read.readFailed ? null : (read.record.dismissedAtLevel ?? 0);
    },
    raiseDismissedLevel: (level) => {
      if (!storage) return false;
      const read = readRating();
      if (read.readFailed) return false;
      return writeLegacyRatingPromptRecord(storage, userId, mergeLegacyRatingPromptRecords(read.record, { ...read.record, dismissedAtLevel: level }));
    }
  };
};
