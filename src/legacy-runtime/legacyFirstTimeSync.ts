/**
 * First-time card account sync (MAZER-ECON-002 follow-on, Zac 2026-12-12: first-time cards follow the ACCOUNT, not the
 * device). A signed-in player's seen / met / guide-viewed markers (`mazer.firsttime.seen.v1:user:<id>`, legacyFirstTimeStore.ts)
 * are pushed to and pulled from mazer_seen_sync_v1 (one call does both: it takes the changed markers and answers the whole
 * set). Guests never reach this file.
 *
 * Merge rule: UNION by marker id, revision = max (the server keeps the earliest first_seen_at). A marker another device saw
 * is added here with count 1 and its server first-seen time; nothing local is ever removed by a pull.
 *
 * Reset and "Show tips again" (today: they clear this device's record so the cards show again, spec D7; the server keeps its
 * markers, Zac's recommended pick 2026-12-12): both write a REPLAY time (`mazer.firsttime.replay.v1:user:<id>`). A pull then
 * ignores every server marker first seen at or before it, so the cards show again on this device exactly as today, while the
 * account keeps its markers. Device clock against server clock decides the cut (documented limit). Whether a reset on one
 * device should replay the cards on the player's OTHER devices is an owner question (today it does not).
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
/** Literal value of the reset local effect in legacyProgressionResetFlow.ts (a test pins equality). */
export const FIRST_TIME_REPLAY_KEY_BASE = 'mazer.firsttime.replay.v1';
export const SEEN_SYNC_BATCH_MAX = 200;
export const SEEN_SYNC_REVISION_MAX = 1000;
/** The server's marker id shape (apply.sql, mazer_seen_sync_v1). */
export const SEEN_SYNC_ID_PATTERN = /^(met\/|guide-viewed\/)?[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** At most one sync per this long (a level start asks for one); later asks wait for the window. */
export const SEEN_SYNC_MIN_INTERVAL_MS = 20_000;
export const SEEN_SYNC_BACKOFF_MIN_MS = 2_000;
export const SEEN_SYNC_BACKOFF_MAX_MS = 300_000;

export const resolveFirstTimeSyncKey = (scope: string): string => `${FIRST_TIME_SYNC_KEY_BASE}:${scope}`;
export const resolveFirstTimeReplayKey = (scope: string): string => `${FIRST_TIME_REPLAY_KEY_BASE}:${scope}`;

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
 * Pure, the merge rule: server markers union into the local record (revision max), skipping markers first seen at or before
 * the replay time. Returns null when nothing changes.
 */
export const mergeSeenServerMarkers = (
  acks: Readonly<Record<string, StoredTutorialAck>>,
  markers: readonly SeenServerMarker[],
  replayAfter: string | null
): Record<string, StoredTutorialAck> | null => {
  const cut = replayAfter !== null && Number.isFinite(Date.parse(replayAfter)) ? Date.parse(replayAfter) : null;
  const next: Record<string, StoredTutorialAck> = { ...acks };
  let changed = false;
  for (const marker of markers) {
    if (cut !== null && Date.parse(marker.firstSeenAt) <= cut) continue;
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

/** Writes the replay time for a scope (Show tips again). Never throws. */
export const writeFirstTimeReplay = (storage: Pick<TutorialStorage, 'setItem'> | null | undefined, scope: string, nowIso: string): void => {
  try {
    storage?.setItem(resolveFirstTimeReplayKey(scope), nowIso);
  } catch {
    // Best effort: a failed write only means a later pull may restore cards this device had cleared.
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
    const pending = selectSeenMarkersToPush(parsed.acks, pushed);
    let markers: SeenServerMarker[] | null = null;
    let offset = 0;
    do {
      const batch = pending.slice(offset, offset + Math.max(1, countLegacyAccountSyncBatch(pending.slice(offset), SEEN_SYNC_BATCH_MAX)));
      const response = await transport.rpc(LEGACY_SEEN_SYNC_RPC, { p_expected_user_id: userId, p_markers: batch });
      if (disposed) return;
      if (response.error) return fail(response.error.code, response.error.message);
      markers = parseSeenSyncAnswer(response.data);
      if (markers === null) return fail(undefined, 'unreadable answer');
      // Every answered status (added, raised, unchanged, limit, invalid) is final for that revision: never resend it.
      for (const m of batch) pushed[m.id] = m.revision;
      offset += batch.length;
    } while (offset < pending.length);
    // The server already holds every marker it answered at that revision: a pulled marker is never pushed back.
    for (const m of markers ?? []) pushed[m.id] = Math.max(pushed[m.id] ?? 0, m.revision);
    storage.setItem(metaKey, JSON.stringify({ v: 1, pushed }));
    // Merge against the record as it is NOW (a card may have been dismissed while the call was out).
    const current = parseStoredTutorialAcks(storage.getItem(seenKey));
    if (current.status === 'future-version' || current.status === 'recovered') return;
    const merged = mergeSeenServerMarkers(current.acks, markers ?? [], storage.getItem(replayKey));
    if (merged !== null) storage.setItem(seenKey, serializeTutorialAcks(merged));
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
