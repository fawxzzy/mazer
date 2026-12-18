/**
 * Preference account sync (MAZER-DATA-012, Zac 2026-12-17: "Everything should be account based"). A signed-in player's
 * dark mode, floating anchor, last-played mode, rating-prompt state and the shard notice flag follow the ACCOUNT across
 * devices. Guests never reach this file.
 *
 * No new server storage: the settings ride the live `mazer_seen_sync_v1` marker set (docs/ops/MAZER-COIN-AND-SEEN-SYNC-
 * DESIGN-2026-12-11.md) in their own `pref.` id namespace. The server only knows "marker id + revision, max wins, never
 * removed", so every setting is encoded to fit that:
 *  - A VALUE setting (dark, anchor, mode) is a version. The marker id carries a generation and the value
 *    (`pref.dark.g0.on`); the REVISION is the version inside the generation (1..1000). The account's current value is the
 *    marker with the highest (generation, revision). A change writes version +1 (a Lamport clock: always above the version
 *    this device last saw), so the newest explicit change wins everywhere. Past revision 1000 the generation goes up and the
 *    revision restarts at 1. Two devices that changed from the same version race to the same (generation, revision) with
 *    different values: the DEFAULT value wins that tie on every device, so they converge.
 *  - A FLAG (rated, shard notice seen) is `pref.<name>` at revision 1: grow-only, once true it stays true.
 *  - The rating dismissed level is `pref.rdis` whose REVISION is the level (clamped to 1000): grow-only, max wins.
 *
 * Merge rule (offline-first: this device's storage is always the one read and written by the game; sync only reconciles):
 *  - First contact for an account on a device (no base kept): the ACCOUNT wins where it holds a value; where it holds none the
 *    device's non-default value is pushed. So a second device adopts what the first one saved, and nothing is lost.
 *  - Later: a value changed on this device since the last sync wins over the account (the newest explicit action); else the
 *    account's newer value is adopted. Flags and the level only ever grow, on both sides.
 *  - A pulled value is written only if the device value still equals what was read when it was decided (a change made while
 *    the call was out wins and is pushed next time).
 *
 * Quiet by contract, like the other syncs: errors back off (or stop for 28000 / 22023 / a missing function) and never touch a
 * local value. Limits: the server keeps at most 512 markers per account (about 12 here); a marker the server answers
 * `limit` is simply not confirmed and this device keeps its own value. Clients from before this change import the `pref.`
 * ids as unknown first-time markers (harmless, never shown).
 */
import type { LegacyGameModeId } from './legacyGameModes';
import {
  SEEN_SYNC_BACKOFF_MAX_MS,
  SEEN_SYNC_BACKOFF_MIN_MS,
  SEEN_SYNC_BATCH_MAX,
  SEEN_SYNC_ID_PATTERN,
  SEEN_SYNC_MIN_INTERVAL_MS,
  SEEN_SYNC_REVISION_MAX,
  parseSeenSyncAnswer,
  type SeenServerMarker,
  type SeenSyncScheduler
} from './legacyFirstTimeSync';
import {
  LEGACY_SEEN_SYNC_RPC,
  classifyLegacyAccountSyncError,
  countLegacyAccountSyncBatch,
  type LegacyAccountSyncTransport
} from './legacyAccountSyncTransport';

export const PREFERENCE_SYNC_STATE_KEY_BASE = 'mazer.prefsync.v1';
export const PREFERENCE_SYNC_ID_PREFIX = 'pref.';

/** The shape of a settings marker id. Pins the server regex through SEEN_SYNC_ID_PATTERN in the tests. */
export const resolvePreferenceSyncStateKey = (scope: string): string => `${PREFERENCE_SYNC_STATE_KEY_BASE}:${scope}`;

interface ValuePrefSpec {
  readonly default: string;
  readonly tokens: readonly string[];
}

/** Every game mode id must be a token here (the Record makes a new mode a compile error until it is listed). */
const MODE_TOKENS: Readonly<Record<LegacyGameModeId, true>> = { endless: true };

export const LEGACY_PREFERENCE_VALUE_PREFS = Object.freeze({
  anchor: { default: 'on', tokens: ['on', 'off'] },
  cb: { default: 'off', tokens: ['on', 'off'] },
  dark: { default: 'off', tokens: ['on', 'off'] },
  mode: { default: 'endless', tokens: Object.keys(MODE_TOKENS) }
} satisfies Record<string, ValuePrefSpec>);

export type LegacyPreferenceValueName = keyof typeof LEGACY_PREFERENCE_VALUE_PREFS;
export const LEGACY_PREFERENCE_FLAGS = ['rated', 'shard', 'cbask'] as const;
export type LegacyPreferenceFlagName = typeof LEGACY_PREFERENCE_FLAGS[number];
export type LegacyPreferenceName = LegacyPreferenceValueName | LegacyPreferenceFlagName | 'level';

const VALUE_NAMES = Object.keys(LEGACY_PREFERENCE_VALUE_PREFS) as LegacyPreferenceValueName[];
const LEVEL_ID = 'pref.rdis';
const flagId = (name: LegacyPreferenceFlagName): string => `${PREFERENCE_SYNC_ID_PREFIX}${name}`;
const VALUE_ID = /^pref\.([a-z]+)\.g([0-9]{1,6})\.([a-z0-9]{1,24})$/;

/** A version of a value setting: its generation, its revision inside it (1..1000) and the value. */
export interface PreferenceVersion {
  readonly generation: number;
  readonly revision: number;
  readonly value: string;
}

export const encodePreferenceValueId = (name: LegacyPreferenceValueName, generation: number, value: string): string => (
  `${PREFERENCE_SYNC_ID_PREFIX}${name}.g${generation}.${value}`
);

/** Pure: the wire id means a settings marker (the first-time sync must never read or write these). */
export const isPreferenceMarkerId = (id: string): boolean => id.startsWith(PREFERENCE_SYNC_ID_PREFIX);

/** Pure: the account's current version of a value setting, or null when the account holds none. */
export const resolveAccountPreferenceVersion = (
  markers: readonly SeenServerMarker[],
  name: LegacyPreferenceValueName
): PreferenceVersion | null => {
  const spec = LEGACY_PREFERENCE_VALUE_PREFS[name];
  const candidates: PreferenceVersion[] = [];
  for (const marker of markers) {
    const match = VALUE_ID.exec(marker.id);
    if (!match || match[1] !== name || !spec.tokens.includes(match[3])) continue;
    candidates.push({ generation: Number(match[2]), revision: Math.min(SEEN_SYNC_REVISION_MAX, marker.revision), value: match[3] });
  }
  const best = candidates.reduce<PreferenceVersion | null>((held, candidate) => {
    if (held === null) return candidate;
    if (candidate.generation !== held.generation) return candidate.generation > held.generation ? candidate : held;
    if (candidate.revision !== held.revision) return candidate.revision > held.revision ? candidate : held;
    // Two devices changed from the same version: the default value wins the tie everywhere.
    return candidate.value === held.value ? held : { generation: held.generation, revision: held.revision, value: spec.default };
  }, null);
  return best;
};

/** Pure: the version a local change is written as, one above `above` (a new generation past the revision cap). */
export const nextPreferenceVersion = (above: PreferenceVersion | null, value: string): PreferenceVersion => {
  if (above === null) return { generation: 0, revision: 1, value };
  if (above.revision >= SEEN_SYNC_REVISION_MAX) return { generation: above.generation + 1, revision: 1, value };
  return { generation: above.generation, revision: above.revision + 1, value };
};

/** Pure: the account has this flag. */
export const accountHasPreferenceFlag = (markers: readonly SeenServerMarker[], name: LegacyPreferenceFlagName): boolean => (
  markers.some((m) => m.id === flagId(name))
);

/** Pure: the account's rating dismissed level (0 = none). */
export const resolveAccountDismissedLevel = (markers: readonly SeenServerMarker[]): number => (
  markers.reduce((max, m) => (m.id === LEVEL_ID ? Math.max(max, Math.min(SEEN_SYNC_REVISION_MAX, m.revision)) : max), 0)
);

export interface PreferenceSyncBase {
  readonly generation: number;
  readonly revision: number;
  readonly value: string;
}

export type PreferenceSyncBases = Partial<Record<LegacyPreferenceValueName, PreferenceSyncBase>>;

/** Pure: parses the kept per-account bases (what each value was at the last agreement with the account). */
export const parsePreferenceSyncBases = (raw: string | null | undefined): PreferenceSyncBases => {
  if (typeof raw !== 'string') return {};
  try {
    const value = JSON.parse(raw) as unknown;
    if (value === null || typeof value !== 'object' || (value as { v?: unknown }).v !== 1) return {};
    const base = (value as { base?: unknown }).base;
    if (base === null || typeof base !== 'object') return {};
    const out: PreferenceSyncBases = {};
    for (const name of VALUE_NAMES) {
      const entry = (base as Record<string, unknown>)[name] as Partial<PreferenceSyncBase> | undefined;
      if (
        entry && typeof entry.value === 'string' && LEGACY_PREFERENCE_VALUE_PREFS[name].tokens.includes(entry.value)
        && Number.isInteger(entry.generation) && Number(entry.generation) >= 0
        && Number.isInteger(entry.revision) && Number(entry.revision) >= 1
      ) {
        out[name] = { generation: Number(entry.generation), revision: Number(entry.revision), value: entry.value };
      }
    }
    return out;
  } catch {
    return {};
  }
};

export interface PreferenceValueDecision {
  /** Write this value to the device (the account's). */
  readonly adopt?: string;
  /** Push this version to the account. */
  readonly push?: PreferenceVersion;
  /** The agreement to keep after this decision (when the push is confirmed, for a push). */
  readonly base?: PreferenceSyncBase;
}

/**
 * Pure, the value merge rule. `local` is the device's value now, `base` what it was at the last agreement (undefined on first
 * contact), `account` the account's current version (null = none).
 */
export const decidePreferenceValue = (
  name: LegacyPreferenceValueName,
  local: string,
  base: PreferenceSyncBase | undefined,
  account: PreferenceVersion | null
): PreferenceValueDecision => {
  const spec = LEGACY_PREFERENCE_VALUE_PREFS[name];
  if (account === null) {
    // The account holds nothing: a non-default value on this device is the only thing to keep, so it is pushed.
    return local === spec.default ? {} : { push: nextPreferenceVersion(null, local) };
  }
  const accountBase: PreferenceSyncBase = { generation: account.generation, revision: account.revision, value: account.value };
  if (base === undefined) {
    // First contact: the account wins.
    return account.value === local ? { base: accountBase } : { adopt: account.value, base: accountBase };
  }
  if (local !== base.value) {
    // Changed on this device since the last agreement: it wins (the newest explicit action).
    return local === account.value ? { base: accountBase } : { push: nextPreferenceVersion(account, local) };
  }
  if (account.value !== local) return { adopt: account.value, base: accountBase };
  const moved = account.generation !== base.generation || account.revision !== base.revision;
  return moved ? { base: accountBase } : {};
};

/** What the sync reads and writes on this device (the real stores in legacyPreferenceSyncStores.ts). null = unreadable. */
export interface LegacyPreferenceDevice {
  readValue(name: LegacyPreferenceValueName): string | null;
  /**
   * False when this account's cache holds no value for the setting (readValue then gives the default). The sync treats that
   * as first contact (the account wins), so an empty per-account cache can never push the default over the account's value.
   * Omitted = always holds one.
   */
  hasValue?(name: LegacyPreferenceValueName): boolean;
  writeValue(name: LegacyPreferenceValueName, value: string): boolean;
  readFlag(name: LegacyPreferenceFlagName): boolean | null;
  /** Sets the flag (never clears it). */
  raiseFlag(name: LegacyPreferenceFlagName): boolean;
  /** The rating dismissed level (0 = none). */
  readDismissedLevel(): number | null;
  /** Raises the dismissed level to at least `level`. */
  raiseDismissedLevel(level: number): boolean;
}

export interface LegacyPreferenceStateStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface LegacyPreferenceAccountSyncOptions {
  readonly userId: string;
  readonly storage: LegacyPreferenceStateStorage;
  readonly device: LegacyPreferenceDevice;
  readonly transport: LegacyAccountSyncTransport;
  readonly scheduler?: SeenSyncScheduler;
  readonly random?: () => number;
}

export interface LegacyPreferenceAccountSync {
  readonly userId: string;
  readonly stoppedBy: string | null;
  /**
   * True once this page has read the account's settings and applied its flags to the device cache (first successful
   * answer). Until then a device cache can be empty on a new device, so nothing that must ask once per ACCOUNT may decide.
   */
  readonly accountRead: boolean;
  /** Reconcile now (push what changed here, pull the account's). Never rejects. */
  sync(): Promise<void>;
  /** Ask for a sync (throttled to SEEN_SYNC_MIN_INTERVAL_MS). */
  schedule(): void;
  /** Called after a sync wrote pulled values to the device, with the names written. */
  subscribe(listener: (names: readonly LegacyPreferenceName[]) => void): () => void;
  dispose(): void;
}

const defaultScheduler: SeenSyncScheduler = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
  now: () => Date.now()
};

export const createLegacyPreferenceAccountSync = (options: LegacyPreferenceAccountSyncOptions): LegacyPreferenceAccountSync => {
  const { userId, storage, device, transport } = options;
  const scheduler = options.scheduler ?? defaultScheduler;
  const random = options.random ?? Math.random;
  const stateKey = resolvePreferenceSyncStateKey(`user:${userId}`);
  const listeners = new Set<(names: readonly LegacyPreferenceName[]) => void>();
  let stoppedBy: string | null = null;
  let timer: unknown = null;
  let lastRunAt = Number.NEGATIVE_INFINITY;
  let backoffMs = 0;
  let running: Promise<void> | null = null;
  let disposed = false;
  let accountRead = false;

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

  const attempt = async (): Promise<void> => {
    const bases = parsePreferenceSyncBases(storage.getItem(stateKey));
    const view = await call([]);
    if (view === null) return;
    const pushes: { id: string; revision: number; confirm: () => void }[] = [];
    const written: LegacyPreferenceName[] = [];
    const nextBases: PreferenceSyncBases = { ...bases };

    for (const name of VALUE_NAMES) {
      const local = device.readValue(name);
      if (local === null || !LEGACY_PREFERENCE_VALUE_PREFS[name].tokens.includes(local)) continue;
      const base = device.hasValue?.(name) === false ? undefined : bases[name];
      const decision = decidePreferenceValue(name, local, base, resolveAccountPreferenceVersion(view, name));
      if (decision.adopt !== undefined) {
        // A change made while the call was out wins: skip the write and let the next sync push it.
        if (device.readValue(name) === local && device.writeValue(name, decision.adopt)) {
          written.push(name);
          if (decision.base) nextBases[name] = decision.base;
        }
      } else if (decision.push) {
        const version = decision.push;
        pushes.push({
          id: encodePreferenceValueId(name, version.generation, version.value),
          revision: version.revision,
          confirm: () => { nextBases[name] = { generation: version.generation, revision: version.revision, value: version.value }; }
        });
      } else if (decision.base) {
        nextBases[name] = decision.base;
      }
    }

    for (const name of LEGACY_PREFERENCE_FLAGS) {
      const local = device.readFlag(name);
      const account = accountHasPreferenceFlag(view, name);
      if (local === true && !account) pushes.push({ id: flagId(name), revision: 1, confirm: () => undefined });
      else if (local === false && account && device.raiseFlag(name)) written.push(name);
    }
    accountRead = true;

    const localLevel = device.readDismissedLevel();
    const accountLevel = resolveAccountDismissedLevel(view);
    if (localLevel !== null) {
      const clamped = Math.min(SEEN_SYNC_REVISION_MAX, localLevel);
      if (clamped > accountLevel) pushes.push({ id: LEVEL_ID, revision: clamped, confirm: () => undefined });
      else if (accountLevel > clamped && device.raiseDismissedLevel(accountLevel)) written.push('level');
    }

    let answer: SeenServerMarker[] = view;
    const pushable = pushes.filter((p) => SEEN_SYNC_ID_PATTERN.test(p.id));
    let offset = 0;
    while (offset < pushable.length) {
      const rest = pushable.slice(offset);
      const take = Math.max(1, countLegacyAccountSyncBatch(rest.map((p) => ({ id: p.id, revision: p.revision })), SEEN_SYNC_BATCH_MAX));
      const next = await call(rest.slice(0, take).map((p) => ({ id: p.id, revision: p.revision })));
      if (next === null) {
        // Keep the adoptions already written; unconfirmed pushes stay unconfirmed and are retried by the backoff.
        if (written.length > 0) storage.setItem(stateKey, JSON.stringify({ v: 1, base: nextBases }));
        if (written.length > 0) for (const listener of listeners) listener(written);
        return;
      }
      answer = next;
      offset += take;
    }
    // A push counts only when the server's answer holds the marker at that revision (a refused one is retried next sync).
    for (const p of pushable) {
      if (answer.some((m) => m.id === p.id && m.revision >= p.revision)) p.confirm();
    }
    storage.setItem(stateKey, JSON.stringify({ v: 1, base: nextBases }));
    backoffMs = 0;
    if (written.length > 0) for (const listener of listeners) listener(written);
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
    get stoppedBy() { return stoppedBy; },
    get accountRead() { return accountRead; },
    sync,
    schedule() {
      if (disposed || stoppedBy !== null || running || timer !== null) return;
      const wait = lastRunAt + SEEN_SYNC_MIN_INTERVAL_MS - scheduler.now();
      later(wait > 0 ? wait : 0);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    dispose() {
      disposed = true;
      clearTimer();
      listeners.clear();
    }
  };
};

const preferenceSyncs = new Map<string, LegacyPreferenceAccountSync>();

/** The account's preference sync for this page, created on first use (`transport` is only called then). */
export const getLegacyPreferenceAccountSync = (
  userId: string,
  storage: LegacyPreferenceStateStorage,
  device: LegacyPreferenceDevice,
  transport: () => LegacyAccountSyncTransport
): LegacyPreferenceAccountSync => {
  const existing = preferenceSyncs.get(userId);
  if (existing) return existing;
  const sync = createLegacyPreferenceAccountSync({ userId, storage, device, transport: transport() });
  preferenceSyncs.set(userId, sync);
  return sync;
};

export const listLegacyPreferenceAccountSyncs = (): LegacyPreferenceAccountSync[] => [...preferenceSyncs.values()];

/** Tests only. */
export const resetLegacyPreferenceAccountSyncsForTests = (): void => {
  for (const sync of preferenceSyncs.values()) sync.dispose();
  preferenceSyncs.clear();
};
