/**
 * Account sync gate (MAZER-ECON-002, coin + first-time card sync, 2026-12-12): decides whether a scene's coin store and
 * first-time record follow the account, and hands out the page's one sync per account. No Phaser here.
 *
 * Sync runs only when ALL hold; otherwise the device-local stores are used exactly as before and NO network call is made:
 *   - the session is a real signed-in account (isLegacyRemoteAccountProviderEligible: authenticated, a user id, not the
 *     diagnostics fixture user), so a guest never reaches the transport;
 *   - remote progression is enabled in this build (the same switch the progression sync uses);
 *   - the run is not a Level Preview (the preview sandbox must never reach the account);
 *   - `?accountSync=off` is not in the URL (a diagnostics / rollback kill switch; LEGACY_ACCOUNT_SYNC_BUILD_DEFAULT turns
 *     it off for a whole build).
 */
import { createLegacyAccountSyncSupabaseTransport, type LegacyAccountSyncTransport } from './legacyAccountSyncTransport';
import { createLegacyAccountCoinStore, getLegacyCoinAccountSync, listLegacyCoinAccountSyncs } from './legacyCoinSync';
import { createLegacyCoinStore, type CoinStoreStorage, type LegacyCoinStore } from './legacyCoinStore';
import { getLegacyFirstTimeAccountSync, listLegacyFirstTimeAccountSyncs, type LegacyFirstTimeAccountSync } from './legacyFirstTimeSync';
import {
  getLegacyLevelStarsAccountSync,
  listLegacyLevelStarsAccountSyncs,
  type LegacyLevelStarsAccountSync
} from './legacyLevelStarsSync';
import type { LevelStarsStore } from './legacyLevelStarsStore';
import { getLegacyMailAccountSync, listLegacyMailAccountSyncs, type LegacyMailAccountSync } from './legacyMailSync';
import {
  getLegacyPreferenceAccountSync,
  listLegacyPreferenceAccountSyncs,
  type LegacyPreferenceAccountSync,
  type LegacyPreferenceDevice,
  type LegacyPreferenceStateStorage
} from './legacyPreferenceSync';
import { isLegacyRemoteAccountProviderEligible, isLegacyRemoteProgressionEnabled } from './legacyRemoteProgression';
import { getLegacyStreakAccountSync, listLegacyStreakAccountSyncs, type LegacyStreakAccountSync } from './legacyStreakSync';
import type { LegacyAuthSessionSnapshot } from './legacyAuth';
import type { TutorialStorage } from '../tutorial/tutorialAckStore';

/** Build switch: false ships every player on the device-local stores (no sync call at all). */
export const LEGACY_ACCOUNT_SYNC_BUILD_DEFAULT = true;
export const LEGACY_ACCOUNT_SYNC_QUERY_KEY = 'accountSync';
/** A maze install pulls the account balance at most this often (a bank pushes on its own, debounced). */
export const LEGACY_COIN_SYNC_REFRESH_MS = 60_000;

export interface LegacyAccountSyncGateInput {
  readonly snapshot: Pick<LegacyAuthSessionSnapshot, 'status' | 'userId'> | null | undefined;
  readonly preview: boolean;
  readonly search?: string | null;
  readonly remoteProgressionEnabled?: boolean;
  readonly buildDefault?: boolean;
}

const readSearch = (): string => {
  try {
    return typeof window === 'undefined' ? '' : window.location.search;
  } catch {
    return '';
  }
};

/** Pure: the account id to sync for, or null for the device-local path. */
export const resolveLegacyAccountSyncUserId = (input: LegacyAccountSyncGateInput): string | null => {
  if (!(input.buildDefault ?? LEGACY_ACCOUNT_SYNC_BUILD_DEFAULT) || input.preview) return null;
  const search = input.search ?? readSearch();
  const flag = new URLSearchParams(search).get(LEGACY_ACCOUNT_SYNC_QUERY_KEY)?.trim().toLowerCase();
  if (flag === 'off' || flag === '0' || flag === 'false') return null;
  if (!(input.remoteProgressionEnabled ?? isLegacyRemoteProgressionEnabled())) return null;
  const snapshot = input.snapshot;
  if (!snapshot || !isLegacyRemoteAccountProviderEligible(snapshot)) return null;
  return snapshot.userId;
};

let transportFactory: () => LegacyAccountSyncTransport = createLegacyAccountSyncSupabaseTransport;
let onlineListening = false;

/** Tests only: swap the transport every new sync gets. */
export const setLegacyAccountSyncTransportFactoryForTests = (factory: (() => LegacyAccountSyncTransport) | null): void => {
  transportFactory = factory ?? createLegacyAccountSyncSupabaseTransport;
};

const listenForOnline = (): void => {
  if (onlineListening || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  onlineListening = true;
  window.addEventListener('online', () => {
    for (const sync of listLegacyCoinAccountSyncs()) void sync.sync();
    for (const sync of listLegacyFirstTimeAccountSyncs()) sync.schedule();
    for (const sync of listLegacyMailAccountSyncs()) sync.schedule();
    for (const sync of listLegacyPreferenceAccountSyncs()) sync.schedule();
    for (const sync of listLegacyLevelStarsAccountSyncs()) sync.schedule();
    for (const sync of listLegacyStreakAccountSyncs()) void sync.refresh();
  });
};

export interface LegacyCoinStoreForSceneInput extends LegacyAccountSyncGateInput {
  readonly storage: CoinStoreStorage | null;
  /** `user:<id>` or `guest` (the device store's scope when sync is off). */
  readonly scope: string;
}

/**
 * The coin store a maze installs: the account store (device ledger + account sync, and a sync attempt now) for an
 * eligible signed-in player, else the plain device store (guests, preview, sync off: unchanged, no network).
 */
export const createLegacyCoinStoreForScene = (input: LegacyCoinStoreForSceneInput): LegacyCoinStore => {
  const userId = resolveLegacyAccountSyncUserId(input);
  if (userId === null || input.scope !== `user:${userId}`) return createLegacyCoinStore({ storage: input.storage, scope: input.scope });
  listenForOnline();
  const sync = getLegacyCoinAccountSync(userId, input.storage, transportFactory);
  sync.refresh(LEGACY_COIN_SYNC_REFRESH_MS);
  return createLegacyAccountCoinStore(sync, input.storage);
};

/** The seen-marker sync for an eligible signed-in player, else null (guests, preview, sync off: no network). */
export const resolveLegacyFirstTimeAccountSync = (
  input: LegacyAccountSyncGateInput & { readonly storage: TutorialStorage | null | undefined; readonly scope: string }
): LegacyFirstTimeAccountSync | null => {
  const userId = resolveLegacyAccountSyncUserId(input);
  if (userId === null || !input.storage || input.scope !== `user:${userId}`) return null;
  listenForOnline();
  return getLegacyFirstTimeAccountSync(userId, input.storage, transportFactory);
};

/**
 * The Mail read-state sync for an eligible signed-in player, else null (guests, preview, sync off: no network, the
 * device marker is used exactly as before). `scope` is the Mail marker scope, which is the bare account id.
 */
export const resolveLegacyMailAccountSync = (
  input: LegacyAccountSyncGateInput & { readonly scope: string | null }
): LegacyMailAccountSync | null => {
  const userId = resolveLegacyAccountSyncUserId(input);
  if (userId === null || input.scope !== userId) return null;
  listenForOnline();
  return getLegacyMailAccountSync(userId, transportFactory);
};

/**
 * The star ratings sync for an eligible signed-in player, else null (guests, preview, sync off: no network, the stars stay
 * on the account-scoped device record only). `store` must be the account's store (`scope` = `user:<id>`).
 */
export const resolveLegacyLevelStarsAccountSync = (
  input: LegacyAccountSyncGateInput & { readonly store: LevelStarsStore | null | undefined; readonly scope: string }
): LegacyLevelStarsAccountSync | null => {
  const userId = resolveLegacyAccountSyncUserId(input);
  if (userId === null || !input.store || input.scope !== `user:${userId}`) return null;
  listenForOnline();
  return getLegacyLevelStarsAccountSync(userId, input.store, transportFactory);
};

/**
 * The play streak sync (2026-12-19) for an eligible signed-in player, else null (guests, preview, sync off: no network and
 * no badge; a guest has no server streak and the device never keeps one).
 */
export const resolveLegacyStreakAccountSync = (input: LegacyAccountSyncGateInput): LegacyStreakAccountSync | null => {
  const userId = resolveLegacyAccountSyncUserId(input);
  if (userId === null) return null;
  listenForOnline();
  return getLegacyStreakAccountSync(userId, transportFactory);
};

/** The settings sync (dark mode, anchor, last mode, rating prompt, notice flag) for an eligible signed-in player, else null. */
export const resolveLegacyPreferenceAccountSync = (
  input: LegacyAccountSyncGateInput & {
    readonly storage: LegacyPreferenceStateStorage | null | undefined;
    readonly device: LegacyPreferenceDevice | null | undefined;
  }
): LegacyPreferenceAccountSync | null => {
  const userId = resolveLegacyAccountSyncUserId(input);
  if (userId === null || !input.storage || !input.device) return null;
  listenForOnline();
  return getLegacyPreferenceAccountSync(userId, input.storage, input.device, transportFactory);
};
