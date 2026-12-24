/**
 * The level-1 control hint's account record, as the DOM hint presenter (src/render/legacyControlHintOverlay.ts, in the boot
 * path) sees it. Same pattern as legacyFirstTimeHintSignal.ts: no imports beyond a type, so the presenter stays loadable in
 * node tests and never pulls Phaser, auth or the sync in. The first-time host registers the provider when its module loads
 * (MenuScene imports it); before that, or with the first-time system off / on a Level Preview route, the provider answers
 * null and the presenter keeps its per-device ack exactly as before.
 */
import type { LegacyControlHintClass } from './legacyControlHint';

/** The signed-in (or guest) account's seen markers for the hint, one per input class. Never throws. */
export interface LegacyControlHintRecord {
  /** Seen for this input class on the account (any device), or adopted from this device's old ack. */
  isSeen(cls: LegacyControlHintClass): boolean;
  /** "Got it": records the class and asks the account sync for a push. */
  markSeen(cls: LegacyControlHintClass): void;
}

export type LegacyControlHintRecordProvider = (scene: object) => LegacyControlHintRecord | null;

let provider: LegacyControlHintRecordProvider | null = null;

/** The host's provider (one at a time; a later call replaces it). Returns an unregister function. */
export const setLegacyControlHintRecordProvider = (next: LegacyControlHintRecordProvider | null): (() => void) => {
  provider = next;
  return () => {
    if (provider === next) provider = null;
  };
};

/** The record for this scene, or null (no provider yet, first-time system off, preview, or a failure). */
export const getLegacyControlHintRecord = (scene: object | null): LegacyControlHintRecord | null => {
  if (scene === null || provider === null) return null;
  try {
    return provider(scene);
  } catch {
    return null;
  }
};
