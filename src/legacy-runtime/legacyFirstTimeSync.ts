/**
 * First-time card account sync (MAZER-ECON-002 follow-on, Zac 2026-12-12: first-time cards follow the ACCOUNT, not the
 * device). A signed-in player's seen / met / guide-viewed markers (`mazer.firsttime.seen.v1:user:<id>`, legacyFirstTimeStore.ts)
 * are pushed to and pulled from mazer_seen_sync_v1 (one call does both: it takes the changed markers and answers the whole
 * set). Guests never reach this file.
 *
 * Merge rule: UNION by marker id, revision = max (the server keeps the earliest first_seen_at). A marker another device saw
 * is added here with count 1 and its server first-seen time; within one epoch nothing local is removed by a pull.
 *
 * Reset and "Show tips again" replay the cards on EVERY device of the account (Zac 2026-12-17: "Everything should be
 * account based"; this reverses the 2026-12-12 "this device only" pick). No new server storage: an ACCOUNT EPOCH rides the
 * same marker set.
 *  - The server set carries `epoch.<N>` markers; the account epoch is the highest N (0 when there is none).
 *  - Markers seen in epoch N >= 1 travel as `e<N>.<id>` (`met/e<N>.<id>`, `guide-viewed/e<N>.<row>`). Epoch 0 is the bare id,
 *    so every marker written before this change stays valid. The local record keeps bare ids; only this file encodes.
 *  - Reset / Show tips again clear the local record and write the replay key (`mazer.firsttime.replay.v2:user:<id>`), a
 *    "bump the epoch" request: the next sync pulls, takes E = max(local, account) + 1, pushes `epoch.E`, and from then on
 *    only epoch-E markers count, here and on every other device. The 2026-12-12 key `replay.v1` (a device-only replay time)
 *    never bumps: it keeps hiding older epoch-0 markers on its device and is removed once the device is in epoch >= 1.
 *  - Adopting a newer epoch starts from an empty record: a card acked here between the other device's reset and this sync
 *    (or a guest card merged at sign-in in that window) shows once more (accepted limit).
 *  - A pull that finds a higher account epoch than this device's clears the local record and adopts it: the cards replay.
 *  - Limit: the server keeps at most 512 markers per account (apply.sql). One epoch costs about 25-40, so after roughly a
 *    dozen resets new markers answer `limit`; the reset then replays on this device only (the old behaviour), never breaks.
 *  - Clients from before this change see the new ids as unknown markers (harmless) and adopt the epoch when they update.
 *
 * Quiet by contract: errors back off (or stop for 28000 / 22023 / a missing function) and never touch the local record.
 */
import {
  parseStoredTutorialAcks,
  serializeTutorialAcks,
  type StoredTutorialAck,
  type TutorialStorage
} from '../tutorial/tutorialAckStore';
import { resolveFirstTimeSeenStorageKey } from './legacyFirstTimeStore';
import {
  LEGACY_SEEN_SYNC_RPC,
  classifyLegacyAccountSyncError,
  countLegacyAccountSyncBatch,
  type LegacyAccountSyncTransport
} from './legacyAccountSyncTransport';

export const FIRST_TIME_SYNC_KEY_BASE = 'mazer.firsttime.sync.v1';
/**
 * Literal value of the reset local effect in legacyProgressionResetFlow.ts (a test pins equality). v2 = "bump the account
 * epoch" request. It is NOT v1: builds since 2026-12-12 wrote v1 (a device-only replay time) on every Reset / Show tips again
 * and never deleted it, so reading v1 as a bump would open a new account epoch on every such device after the deploy.
 */
export const FIRST_TIME_REPLAY_KEY_BASE = 'mazer.firsttime.replay.v2';
/**
 * The 2026-12-12 device-only replay time. Never a bump request: while this device is in epoch 0 it still hides server markers
 * first seen at or before it (the old promise to this device); it is removed once the device is in epoch >= 1.
 */
export const LEGACY_FIRST_TIME_REPLAY_KEY_BASE = 'mazer.firsttime.replay.v1';
export const SEEN_SYNC_BATCH_MAX = 200;
export const SEEN_SYNC_REVISION_MAX = 1000;
/** The server's marker id shape (apply.sql, mazer_seen_sync_v1). */
export const SEEN_SYNC_ID_PATTERN = /^(met\/|guide-viewed\/)?[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** At most one sync per this long (a level start asks for one); later asks wait for the window. */
export const SEEN_SYNC_MIN_INTERVAL_MS = 20_000;
export const SEEN_SYNC_BACKOFF_MIN_MS = 2_000;
export const SEEN_SYNC_BACKOFF_MAX_MS = 300_000;

/** This device's view of the account epoch (an integer, absent = 0). */
export const FIRST_TIME_EPOCH_KEY_BASE = 'mazer.firsttime.epoch.v1';
/** The server's per-account marker cap (apply.sql): past it a new marker answers `limit`. */
export const SEEN_SYNC_ACCOUNT_MARKER_CAP = 512;

export const resolveFirstTimeSyncKey = (scope: string): string => `${FIRST_TIME_SYNC_KEY_BASE}:${scope}`;
export const resolveFirstTimeReplayKey = (scope: string): string => `${FIRST_TIME_REPLAY_KEY_BASE}:${scope}`;
export const resolveFirstTimeEpochKey = (scope: string): string => `${FIRST_TIME_EPOCH_KEY_BASE}:${scope}`;
export const resolveLegacyFirstTimeReplayKey = (scope: string): string => `${LEGACY_FIRST_TIME_REPLAY_KEY_BASE}:${scope}`;

/** Pure: drops markers first seen at or before the legacy replay time (no or unreadable time = keep all). */
export const dropSeenMarkersAtOrBefore = (markers: readonly SeenServerMarker[], cutIso: string | null): SeenServerMarker[] => {
  const cut = cutIso !== null && Number.isFinite(Date.parse(cutIso)) ? Date.parse(cutIso) : null;
  return cut === null ? [...markers] : markers.filter((m) => Date.parse(m.firstSeenAt) > cut);
};

const EPOCH_MARKER = /^epoch\.([1-9][0-9]{0,8})$/;
const ENCODED_REST = /^e([1-9][0-9]{0,8})\.(.+)$/;
const MARKER_PREFIX = /^(met\/|guide-viewed\/)?(.*)$/;
/** A local id that already looks like a wire id (never pushed as-is, so it cannot alias another epoch). */
export const SEEN_SYNC_ENCODED_ID_PATTERN = /^(?:(?:met\/|guide-viewed\/)?e[0-9]+\.|epoch\.)/;

/**
 * Settings markers (`pref.*`, legacyPreferenceSync.ts, MAZER-DATA-012) share this server set but are NOT first-time cards:
 * never read as a card, never written from one (a test pins this prefix to the settings sync's).
 */
export const SEEN_SYNC_PREFERENCE_ID_PATTERN = /^pref\./;

/** Pure: the epoch marker id for N >= 1. */
export const encodeSeenEpochMarker = (epoch: number): string => `epoch.${epoch}`;

/** Pure: a local (bare) id as sent in epoch E. Null when the id cannot travel (encoded-looking or over the server shape). */
export const encodeSeenMarkerId = (localId: string, epoch: number): string | null => {
  if (SEEN_SYNC_ENCODED_ID_PATTERN.test(localId) || SEEN_SYNC_PREFERENCE_ID_PATTERN.test(localId)) return null;
  const [, prefix = '', rest = ''] = MARKER_PREFIX.exec(localId) ?? [];
  const id = epoch >= 1 ? `${prefix}e${epoch}.${rest}` : localId;
  return SEEN_SYNC_ID_PATTERN.test(id) ? id : null;
};

/** Pure: what a server id means: an epoch marker, or a local id seen in an epoch. */
export const decodeSeenMarkerId = (id: string): { readonly epochMarker: number } | { readonly epoch: number; readonly localId: string } => {
  const marker = EPOCH_MARKER.exec(id);
  if (marker) return { epochMarker: Number(marker[1]) };
  const [, prefix = '', rest = ''] = MARKER_PREFIX.exec(id) ?? [];
  const encoded = ENCODED_REST.exec(rest);
  if (encoded) return { epoch: Number(encoded[1]), localId: `${prefix}${encoded[2]}` };
  return { epoch: 0, localId: id };
};

/** Pure: the account epoch an answer shows (the highest `epoch.<N>`, 0 when none). */
export const resolveSeenAccountEpoch = (markers: readonly SeenServerMarker[]): number => markers.reduce((max, m) => {
  const decoded = decodeSeenMarkerId(m.id);
  return 'epochMarker' in decoded && decoded.epochMarker > max ? decoded.epochMarker : max;
}, 0);

/** Pure: the server markers of epoch E, as local ids. */
export const selectSeenEpochMarkers = (markers: readonly SeenServerMarker[], epoch: number): SeenServerMarker[] => {
  const out: SeenServerMarker[] = [];
  for (const m of markers) {
    if (SEEN_SYNC_PREFERENCE_ID_PATTERN.test(m.id)) continue;
    const decoded = decodeSeenMarkerId(m.id);
    if ('epoch' in decoded && decoded.epoch === epoch) out.push({ ...m, id: decoded.localId });
  }
  return out;
};

/** Pure: the local record as sent in epoch E (plus the epoch marker itself for E >= 1). */
export const encodeSeenAcksForEpoch = (
  acks: Readonly<Record<string, StoredTutorialAck>>,
  epoch: number
): Record<string, StoredTutorialAck> => {
  const out: Record<string, StoredTutorialAck> = {};
  for (const [localId, ack] of Object.entries(acks)) {
    const id = encodeSeenMarkerId(localId, epoch);
    if (id !== null) out[id] = ack;
  }
  if (epoch >= 1) {
    const at = '1970-01-01T00:00:00.000Z';
    out[encodeSeenEpochMarker(epoch)] = { revision: 1, count: 1, firstAckedAt: at, lastAckedAt: at };
  }
  return out;
};

/** Pure: the stored epoch (absent or unreadable = 0). */
export const parseSeenEpoch = (raw: string | null | undefined): number => {
  const n = typeof raw === 'string' && /^[0-9]{1,9}$/.test(raw) ? Number(raw) : 0;
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
};

export interface SeenServerMarker {
  readonly id: string;
  readonly revision: number;
  readonly firstSeenAt: string;
}

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Pure: the markers of a mazer_seen_sync_v1 answer, or null when the answer is not one. */
export const parseSeenSyncAnswer = (value: unknown): SeenServerMarker[] | null => {
  if (!isObject(value) || !Array.isArray(value.markers)) return null;
  const markers: SeenServerMarker[] = [];
  for (const entry of value.markers as unknown[]) {
    if (!isObject(entry) || typeof entry.id !== 'string' || !SEEN_SYNC_ID_PATTERN.test(entry.id)) continue;
    const revision = entry.revision;
    if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) continue;
    const firstSeenAt = typeof entry.first_seen_at === 'string' && Number.isFinite(Date.parse(entry.first_seen_at)) ? entry.first_seen_at : null;
    if (firstSeenAt === null) continue;
    markers.push({ id: entry.id, revision, firstSeenAt });
  }
  return markers;
};

/** Pure: parses the pushed-revision map. */
export const parseSeenPushedMap = (raw: string | null | undefined): Record<string, number> => {
  if (typeof raw !== 'string') return {};
  try {
    const value = JSON.parse(raw) as unknown;
    if (!isObject(value) || value.v !== 1 || !isObject(value.pushed)) return {};
    const pushed: Record<string, number> = {};
    for (const [id, rev] of Object.entries(value.pushed)) {
      if (typeof rev === 'number' && Number.isInteger(rev) && rev >= 1) pushed[id] = rev;
    }
    return pushed;
  } catch {
    return {};
  }
};

/** Pure: the local markers the server has not taken at their current revision, in id order. */
export const selectSeenMarkersToPush = (
  acks: Readonly<Record<string, StoredTutorialAck>>,
  pushed: Readonly<Record<string, number>>
): { id: string; revision: number }[] => Object.keys(acks).sort()
  .filter((id) => SEEN_SYNC_ID_PATTERN.test(id))
  .map((id) => ({ id, revision: Math.min(SEEN_SYNC_REVISION_MAX, acks[id].revision) }))
  .filter((m) => (pushed[m.id] ?? 0) < m.revision);

/**
 * Pure, the merge rule: server markers (already decoded to local ids of the current epoch, selectSeenEpochMarkers) union into
 * the local record (revision max). Returns null when nothing changes.
 */
export const mergeSeenServerMarkers = (
  acks: Readonly<Record<string, StoredTutorialAck>>,
  markers: readonly SeenServerMarker[]
): Record<string, StoredTutorialAck> | null => {
  const next: Record<string, StoredTutorialAck> = { ...acks };
  let changed = false;
  for (const marker of markers) {
    const local = next[marker.id];
    if (local === undefined) {
      next[marker.id] = { revision: marker.revision, count: 1, firstAckedAt: marker.firstSeenAt, lastAckedAt: marker.firstSeenAt };
      changed = true;
    } else if (local.revision < marker.revision) {
      next[marker.id] = { ...local, revision: marker.revision };
      changed = true;
    }
  }
  return changed ? next : null;
};

/**
 * Writes the replay request for a scope (Show tips again; the reset flow writes the same key): the next sync bumps the
 * account epoch, so every device replays. The value is the request time (only its presence matters). Never throws.
 */
export const writeFirstTimeReplay = (storage: Pick<TutorialStorage, 'setItem'> | null | undefined, scope: string, nowIso: string): void => {
  try {
    storage?.setItem(resolveFirstTimeReplayKey(scope), nowIso);
  } catch {
    // Best effort: a failed write only means the replay stays on this device (a later pull may restore its cards).
  }
};

export interface SeenSyncScheduler {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

export interface LegacyFirstTimeAccountSyncOptions {
  readonly userId: string;
  readonly storage: TutorialStorage;
  readonly transport: LegacyAccountSyncTransport;
  readonly scheduler?: SeenSyncScheduler;
  readonly random?: () => number;
}

export interface LegacyFirstTimeAccountSync {
  readonly userId: string;
  readonly scope: string;
  readonly stoppedBy: string | null;
  /** Push changed markers and pull the account's. Never rejects. */
  sync(): Promise<void>;
  /** Ask for a sync (throttled to SEEN_SYNC_MIN_INTERVAL_MS). */
  schedule(): void;
  dispose(): void;
}

const defaultScheduler: SeenSyncScheduler = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
  now: () => Date.now()
};

export const createLegacyFirstTimeAccountSync = (options: LegacyFirstTimeAccountSyncOptions): LegacyFirstTimeAccountSync => {
  const { userId, storage, transport } = options;
  const scheduler = options.scheduler ?? defaultScheduler;
  const random = options.random ?? Math.random;
  const scope = `user:${userId}`;
  const seenKey = resolveFirstTimeSeenStorageKey(scope);
  const metaKey = resolveFirstTimeSyncKey(scope);
  const replayKey = resolveFirstTimeReplayKey(scope);
  const epochKey = resolveFirstTimeEpochKey(scope);
  const legacyReplayKey = resolveLegacyFirstTimeReplayKey(scope);
  let stoppedBy: string | null = null;
  let timer: unknown = null;
  let lastRunAt = Number.NEGATIVE_INFINITY;
  let backoffMs = 0;
  let running: Promise<void> | null = null;
  let disposed = false;

  const clearTimer = (): void => {
    if (timer !== null) scheduler.clearTimeout(timer);
    timer = null;
  };
  const later = (ms: number): void => {
    clearTimer();
    timer = scheduler.setTimeout(() => {
      timer = null;
      void sync();
    }, Math.max(0, ms));
  };

  const fail = (code: string | undefined, message: string): void => {
    const failure = classifyLegacyAccountSyncError({ ...(code !== undefined ? { code } : {}), message });
    if (failure !== 'retry') {
      stoppedBy = failure;
      clearTimer();
      return;
    }
    backoffMs = backoffMs === 0 ? SEEN_SYNC_BACKOFF_MIN_MS : Math.min(SEEN_SYNC_BACKOFF_MAX_MS, backoffMs * 2);
    later(Math.round(backoffMs * (0.75 + (0.5 * random()))));
  };

  const attempt = async (): Promise<void> => {
    // A record this client cannot read cleanly (newer version, corrupt) is left alone: no push from it, no write over it.
    const parsed = parseStoredTutorialAcks(storage.getItem(seenKey));
    if (parsed.status === 'future-version' || parsed.status === 'recovered') return;
    const pushed = parseSeenPushedMap(storage.getItem(metaKey));
    const call = async (batch: { id: string; revision: number }[]): Promise<SeenServerMarker[] | null> => {
      const response = await transport.rpc(LEGACY_SEEN_SYNC_RPC, { p_expected_user_id: userId, p_markers: batch });
      if (disposed) return null;
      if (response.error) {
        fail(response.error.code, response.error.message);
        return null;
      }
      const answer = parseSeenSyncAnswer(response.data);
      if (answer === null) fail(undefined, 'unreadable answer');
      return answer;
    };
    let epoch = parseSeenEpoch(storage.getItem(epochKey));
    let acks = parsed.acks;
    const request = storage.getItem(replayKey);
    if (request !== null) {
      // Reset / Show tips again on this device: learn the account epoch first, then open the next one for every device.
      // The local record was already cleared by the reset; cards seen since then stay and travel in the new epoch.
      const before = await call([]);
      if (before === null) return;
      epoch = Math.max(epoch, resolveSeenAccountEpoch(before)) + 1;
      storage.setItem(epochKey, String(epoch));
      // Another reset while that call was out: leave its request (the next sync opens the epoch above this one) and push
      // nothing now; the record read before the call may hold cards that reset cleared.
      if (storage.getItem(replayKey) !== request) return;
      storage.removeItem(replayKey);
      // Re-read: cards acked (or cleared) while the call was out are what this epoch starts from.
      const fresh = parseStoredTutorialAcks(storage.getItem(seenKey));
      if (fresh.status === 'future-version' || fresh.status === 'recovered') return;
      acks = fresh.acks;
    }
    if (epoch >= 1) storage.removeItem(legacyReplayKey);
    const pending = selectSeenMarkersToPush(encodeSeenAcksForEpoch(acks, epoch), pushed);
    let markers: SeenServerMarker[] | null = null;
    let offset = 0;
    do {
      const batch = pending.slice(offset, offset + Math.max(1, countLegacyAccountSyncBatch(pending.slice(offset), SEEN_SYNC_BATCH_MAX)));
      markers = await call(batch);
      if (markers === null) return;
      // Every answered status (added, raised, unchanged, limit, invalid) is final for that revision: never resend it.
      for (const m of batch) pushed[m.id] = m.revision;
      offset += batch.length;
    } while (offset < pending.length);
    // The server already holds every marker it answered at that revision: a pulled marker is never pushed back.
    for (const m of markers ?? []) pushed[m.id] = Math.max(pushed[m.id] ?? 0, m.revision);
    storage.setItem(metaKey, JSON.stringify({ v: 1, pushed }));
    // A reset while the call was out: its own sync bumps the epoch next; merging now would bring the old cards back.
    if (storage.getItem(replayKey) !== null) return;
    // Merge against the record as it is NOW (a card may have been dismissed while the call was out).
    const current = parseStoredTutorialAcks(storage.getItem(seenKey));
    if (current.status === 'future-version' || current.status === 'recovered') return;
    const accountEpoch = resolveSeenAccountEpoch(markers ?? []);
    let base = current.acks;
    let adopted = false;
    if (accountEpoch > epoch) {
      // Another device reset (or pressed Show tips again): replay here too.
      epoch = accountEpoch;
      storage.setItem(epochKey, String(epoch));
      base = {};
      adopted = true;
    }
    // accountEpoch < epoch only when the epoch marker hit the server cap: this device keeps its own epoch (local replay).
    // Known limit: adopting sets base = {}, so a card acked here between the other device's reset and this sync (and guest
    // cards merged at sign-in in that window) shows once more; its pushed epoch-old marker does not count in the new epoch.
    let fromServer = selectSeenEpochMarkers(markers ?? [], epoch);
    if (epoch >= 1) storage.removeItem(legacyReplayKey);
    else fromServer = dropSeenMarkersAtOrBefore(fromServer, storage.getItem(legacyReplayKey));
    const merged = mergeSeenServerMarkers(base, fromServer);
    if (merged !== null || adopted) storage.setItem(seenKey, serializeTutorialAcks(merged ?? base));
    backoffMs = 0;
  };

  const sync = (): Promise<void> => {
    if (disposed || stoppedBy !== null) return Promise.resolve();
    if (running) return running;
    clearTimer();
    lastRunAt = scheduler.now();
    running = (async () => {
      try {
        await attempt();
      } catch {
        // Storage threw mid-sync: stop quietly for this session rather than loop on a broken store.
        stoppedBy = 'storage';
      } finally {
        running = null;
      }
    })();
    return running;
  };

  return {
    userId,
    scope,
    get stoppedBy() { return stoppedBy; },
    sync,
    schedule() {
      if (disposed || stoppedBy !== null || running || timer !== null) return;
      const wait = lastRunAt + SEEN_SYNC_MIN_INTERVAL_MS - scheduler.now();
      later(wait > 0 ? wait : 0);
    },
    dispose() {
      disposed = true;
      clearTimer();
    }
  };
};

const seenSyncs = new Map<string, LegacyFirstTimeAccountSync>();

/** The account's seen sync for this page, created on first use (`transport` is only called then). */
export const getLegacyFirstTimeAccountSync = (
  userId: string,
  storage: TutorialStorage,
  transport: () => LegacyAccountSyncTransport
): LegacyFirstTimeAccountSync => {
  const existing = seenSyncs.get(userId);
  if (existing) return existing;
  const sync = createLegacyFirstTimeAccountSync({ userId, storage, transport: transport() });
  seenSyncs.set(userId, sync);
  return sync;
};

export const listLegacyFirstTimeAccountSyncs = (): LegacyFirstTimeAccountSync[] => [...seenSyncs.values()];

/** Tests only. */
export const resetLegacyFirstTimeAccountSyncsForTests = (): void => {
  for (const sync of seenSyncs.values()) sync.dispose();
  seenSyncs.clear();
};
