/**
 * The level-1 control hint follows the ACCOUNT (2026-12-18, Zac: "everything account based"; first-time cards spec P2/D7).
 * Its seen flag is one marker per input class, `level-1.controls.touch` / `level-1.controls.keys`, in the account's
 * first-time record (`mazer.firsttime.seen.v1:<scope>`). That record already rides the seen-marker channel
 * (legacyFirstTimeSync.ts, the seen-marker sync RPC), so this adds NO channel and NO SQL, and inherits everything that channel does:
 *  - union merge across devices, offline-safe (the local record is the source of truth until a sync lands);
 *  - guest keeps a local record and merges into the account on sign-in (mergeLegacyFirstTimeGuestRecord);
 *  - Reset and "Show tips again" clear the record and bump the account epoch, so the hint replays on every device.
 * The class keeps the words honest: a touch hint seen on one phone is not shown on another phone, but a computer still shows
 * the keys hint once (legacyControlHint.ts, resolveLegacyControlHintClass).
 *
 * Migration: a player who already acked the hint on this device has the per-device ack (`mazer.tutorial.acks:device`). The
 * first time the record is read on this device, that ack is adopted ONCE as the marker for this device's input class, so
 * nobody sees the hint again. The device key is left untouched (an older cached client and `?lab=off` still read it); a
 * separate device flag records that the adoption happened, so a later Reset / Show tips again is not undone by re-adopting it.
 *
 * Off (null record): first-time cards off (`?lab=off`), a Level Preview route (no-write sandbox), no storage. The presenter then
 * keeps the old per-device ack, unchanged.
 */
import { createTutorialAckStore, type TutorialStorage } from '../tutorial/tutorialAckStore';
import {
  LEGACY_CONTROL_HINT_DEVICE_ID,
  LEGACY_CONTROL_HINT_TOKEN,
  resolveLegacyControlHintMarkerId,
  type LegacyControlHintClass
} from './legacyControlHint';
import { setLegacyControlHintRecordProvider, type LegacyControlHintRecord } from './legacyControlHintRecordBridge';
import { resolveLegacyFirstTimeSceneSession, type LegacyFirstTimeSessionSceneView } from './legacyFirstTimeSceneSession';
import type { LegacyFirstTimeSession } from './legacyFirstTimeSession';
import type { LegacyFirstTimeStore } from './legacyFirstTimeStore';

/** Device flag: the old per-device ack was adopted into an account record (value = the class it became). */
export const LEGACY_CONTROL_HINT_ADOPTED_KEY = 'mazer.firsttime.hint-adopted.v1';

const markerRef = (cls: LegacyControlHintClass) => ({ id: resolveLegacyControlHintMarkerId(cls), repeat: 'once' as const, revision: 1 });

/**
 * Adopts the old per-device ack once, as the marker for `cls`. True when it did. Never throws; a device with no old ack, or
 * one already adopted, does nothing.
 */
export const adoptLegacyControlHintDeviceAck = (
  storage: TutorialStorage,
  store: Pick<LegacyFirstTimeStore, 'markSeen'>,
  cls: LegacyControlHintClass
): boolean => {
  try {
    if (storage.getItem(LEGACY_CONTROL_HINT_ADOPTED_KEY) !== null) return false;
    const device = createTutorialAckStore({ storage, accountId: LEGACY_CONTROL_HINT_DEVICE_ID });
    if (!device.isAcknowledged(LEGACY_CONTROL_HINT_TOKEN)) return false;
    store.markSeen(markerRef(cls));
    storage.setItem(LEGACY_CONTROL_HINT_ADOPTED_KEY, cls);
    return true;
  } catch {
    return false;
  }
};

export const createLegacyControlHintAccountRecord = (
  store: LegacyFirstTimeStore,
  deviceStorage: TutorialStorage | null | undefined,
  onSaved: () => void
): LegacyControlHintRecord => {
  // The presenter asks every poll: look at the old device ack once per page (it never gains one while this build runs).
  // Adoption runs BEFORE the store answers, even when the marker is already there (synced from another device): markSeen
  // is idempotent, and the adopted flag must be set on every device holding the old ack, or a later Reset / Show tips
  // again here would re-adopt it and cancel the replay (and push the marker back to the other devices). Review 2026-12-18.
  let adoptTried = false;
  return {
    isSeen: (cls) => {
      try {
        if (!adoptTried && deviceStorage) {
          adoptTried = true;
          adoptLegacyControlHintDeviceAck(deviceStorage, store, cls);
        }
        return store.isSeen(markerRef(cls));
      } catch {
        return false;
      }
    },
    markSeen: (cls) => {
      try {
        store.markSeen(markerRef(cls));
        onSaved();
      } catch {
        // The record falls back to memory on its own; a throw here must never reach the hint.
      }
    }
  };
};

const records = new WeakMap<LegacyFirstTimeSession, LegacyControlHintRecord>();

/** The provider the first-time host registers: the scene's account record, or null while the first-time system is off / in preview. */
export const resolveLegacyControlHintRecordForScene = (scene: object): LegacyControlHintRecord | null => {
  const session = resolveLegacyFirstTimeSceneSession(scene);
  if (!session.enabled || session.preview) return null;
  const store = session.store();
  if (store === null) return null;
  const cached = records.get(session);
  if (cached !== undefined) return cached;
  const record = createLegacyControlHintAccountRecord(
    store,
    (scene as LegacyFirstTimeSessionSceneView).resolveBrowserLocalStorage?.(),
    () => session.requestSync()
  );
  records.set(session, record);
  return record;
};

setLegacyControlHintRecordProvider(resolveLegacyControlHintRecordForScene);
