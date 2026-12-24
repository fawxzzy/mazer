/**
 * Scene bridge for the preference account sync (MAZER-DATA-012): the menu scene calls `pollLegacyPreferenceSync` once per
 * frame (cheap: it only re-resolves when the sign-in state changes), `notifyLegacyPreferenceChanged` after a setting or the
 * rating prompt changes, and `forgetLegacyPreferenceSceneSync` at shutdown. Keeps MenuScene (a hot file) to a few lines.
 * No Phaser here.
 */
import type { LegacyAuthSessionSnapshot } from './legacyAuth';
import { resolveLegacyPreferenceAccountSync } from './legacyAccountSync';
import type { LegacyPreferenceAccountSync, LegacyPreferenceName } from './legacyPreferenceSync';
import { createLegacyPreferenceDevice } from './legacyPreferenceSyncStores';

/** The scene members the bridge reads (structural: MenuScene keeps them private). */
export interface LegacyPreferenceSceneView {
  readonly authSnapshot?: { userId?: string | null; status?: LegacyAuthSessionSnapshot['status'] } | null;
  /** Non-null on a Level Preview route: the sandbox never reaches the account. */
  readonly levelPreviewLevel?: number | null;
  resolveBrowserLocalStorage?(): Pick<Storage, 'getItem' | 'setItem'> | undefined;
}

interface BridgeEntry {
  readonly key: string;
  readonly sync: LegacyPreferenceAccountSync | null;
  readonly unsubscribe: () => void;
}

const entries = new WeakMap<object, BridgeEntry>();

const release = (scene: object): void => {
  entries.get(scene)?.unsubscribe();
  entries.delete(scene);
};

/**
 * Once per frame. Starts (and asks for) the account sync when the scene's player is a real signed-in account; `onApplied`
 * hears the settings a sync wrote to this device (names), so the scene can apply them.
 */
export const pollLegacyPreferenceSync = (
  scene: object,
  onApplied: (names: readonly LegacyPreferenceName[]) => void
): void => {
  const view = scene as LegacyPreferenceSceneView;
  const snapshot = view.authSnapshot ?? null;
  const key = `${snapshot?.status ?? 'none'}|${snapshot?.userId ?? ''}|${view.levelPreviewLevel ?? ''}`;
  const current = entries.get(scene);
  if (current !== undefined && current.key === key) return;
  release(scene);
  const storage = view.resolveBrowserLocalStorage?.();
  const userId = snapshot?.userId ?? null;
  const sync = resolveLegacyPreferenceAccountSync({
    snapshot: snapshot?.status !== undefined && snapshot.userId !== undefined ? { status: snapshot.status, userId: snapshot.userId } : null,
    preview: view.levelPreviewLevel !== null && view.levelPreviewLevel !== undefined,
    storage,
    device: storage && userId ? createLegacyPreferenceDevice(storage, userId) : null
  });
  if (sync === null) {
    entries.set(scene, { key, sync: null, unsubscribe: () => undefined });
    return;
  }
  const unsubscribe = sync.subscribe(onApplied);
  entries.set(scene, { key, sync, unsubscribe });
  sync.schedule();
};

/** A setting or the rating prompt changed here: sync soon (throttled). No-op for a guest. */
export const notifyLegacyPreferenceChanged = (scene: object): void => {
  entries.get(scene)?.sync?.schedule();
};

/**
 * True once the scene's signed-in account has been read this page (its flags are in the device cache). False for a guest,
 * a preview, a sync-off URL and a sync that stopped: a once-per-account question then waits rather than ask twice.
 */
export const hasLegacyPreferenceAccountRead = (scene: object): boolean => entries.get(scene)?.sync?.accountRead === true;

/** Scene shutdown:stop hearing applied settings (the page's one sync keeps running for the account). */
export const forgetLegacyPreferenceSceneSync = (scene: object): void => {
  release(scene);
};
