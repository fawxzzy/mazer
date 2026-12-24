/**
 * Mail read-state account sync (MAZER-DATA-013, Zac 2026-12-17: "Everything should be account based"). A signed-in player's
 * Mail markers (`mail.seen.v1:<userId>`, ui/mail/mailSeenStorage.ts: updatesSeenThrough, casesSeenThrough, updatePulsedThrough)
 * are pushed to and pulled from mazer_mail_state_sync_v1 (docs/ops/sql-proposals/mazer-mail-state-20261217): ONE call sends
 * this device's markers and answers the account's. Guests never reach this file.
 *
 * Merge rule: per-field MAXIMUM, on both sides (the server keeps the later value per column; the answer is written through
 * the same forward-only writer every local save uses). So the first sign-in on a device, two devices that read different
 * mail, and a re-sent or stale request all converge on "seen through the later of the two" and nothing ever becomes unread
 * again. The local record is only ever raised, never replaced.
 *
 * What stays on the device: `mail.cleared.v1` (the "Clear" hide list). The published copy promises "this device", so it is
 * NOT synced here; clearing an update still counts it as seen, and that marker does sync.
 *
 * Offline-first and quiet by contract: the local marker is written first and always wins the screen; a failed or missing
 * call backs off (or stops for 28000 / 22023 / a function that is not deployed yet: PGRST202 / 42883) and never touches the
 * local record, never shows an error, never blocks Mail. Shipping this before the SQL is applied is therefore safe: the
 * client stays on the device copy until the function exists.
 */
import {
  LEGACY_MAIL_STATE_SYNC_RPC,
  classifyLegacyAccountSyncError,
  type LegacyAccountSyncTransport
} from './legacyAccountSyncTransport';
import { readMailSeen, writeMailSeen } from '../ui/mail/mailSeenStorage';
import type { MailSeenState } from '../ui/mail/mailTypes';
import { parseMailSeen } from '../ui/mail/mailUnread';

/** At most one sync per this long (a Mail save asks for one); later asks wait for the window. */
export const MAIL_SYNC_MIN_INTERVAL_MS = 20_000;
export const MAIL_SYNC_BACKOFF_MIN_MS = 2_000;
export const MAIL_SYNC_BACKOFF_MAX_MS = 300_000;
/** The server refuses a cases time more than a day ahead of its clock; stay well inside that for a skewed device clock. */
export const MAIL_SYNC_CASES_FUTURE_LIMIT_MS = 12 * 60 * 60 * 1000;

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Pure: a cases time as the server wants it (UTC, milliseconds, `Z`), or null when it cannot travel. */
export const normalizeMailCasesTime = (value: string | null | undefined, nowMs: number): string | null => {
  if (typeof value !== 'string') return null;
  const at = Date.parse(value);
  if (!Number.isFinite(at) || at > nowMs + MAIL_SYNC_CASES_FUTURE_LIMIT_MS) return null;
  const iso = new Date(at).toISOString();
  // Years outside 0000-9999 print as +/-YYYYYY, which the server shape refuses.
  return /^[0-9]{4}-/.test(iso) ? iso : null;
};

/**
 * Pure: the push body for a local state. Only the fields this device has a valid value for; an absent field is "nothing to
 * push" (the server keeps its own). `{}` is a pure pull.
 */
export const buildMailSyncPayload = (state: MailSeenState, nowMs: number): Record<string, string> => {
  const local = parseMailSeen(state);
  const body: Record<string, string> = {};
  if (local.updatesSeenThrough !== null) body.updatesSeenThrough = local.updatesSeenThrough;
  const cases = normalizeMailCasesTime(local.casesSeenThrough, nowMs);
  if (cases !== null) body.casesSeenThrough = cases;
  if (local.updatePulsedThrough != null) body.updatePulsedThrough = local.updatePulsedThrough;
  return body;
};

/** Pure: the account's markers from an answer, or null when the answer is not the three-field object. */
export const parseMailSyncAnswer = (value: unknown): MailSeenState | null => {
  if (!isObject(value)) return null;
  if (!('updatesSeenThrough' in value) || !('casesSeenThrough' in value) || !('updatePulsedThrough' in value)) return null;
  return parseMailSeen(value);
};

const timeOf = (value: string | null | undefined): number => (typeof value === 'string' ? Date.parse(value) : Number.NaN);

/** Pure: does `local` hold a marker the account answer does not (so the account still needs a push)? */
export const isMailSeenAheadOf = (local: MailSeenState, remote: MailSeenState): boolean => {
  const a = parseMailSeen(local);
  const b = parseMailSeen(remote);
  if (a.updatesSeenThrough !== null && (b.updatesSeenThrough === null || a.updatesSeenThrough > b.updatesSeenThrough)) return true;
  if (a.updatePulsedThrough != null && (b.updatePulsedThrough == null || a.updatePulsedThrough > b.updatePulsedThrough)) return true;
  const la = timeOf(a.casesSeenThrough);
  const lb = timeOf(b.casesSeenThrough);
  return Number.isFinite(la) && (!Number.isFinite(lb) || la > lb);
};

/** Pure: same three markers? (cases compared as instants, so `...:00Z` equals `...:00.000Z`). */
export const isMailSeenEqual = (a: MailSeenState, b: MailSeenState): boolean => {
  const x = parseMailSeen(a);
  const y = parseMailSeen(b);
  const tx = timeOf(x.casesSeenThrough);
  const ty = timeOf(y.casesSeenThrough);
  return x.updatesSeenThrough === y.updatesSeenThrough
    && (x.updatePulsedThrough ?? null) === (y.updatePulsedThrough ?? null)
    && (Number.isFinite(tx) ? tx : null) === (Number.isFinite(ty) ? ty : null);
};

export interface MailSyncScheduler {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

export interface LegacyMailAccountSyncOptions {
  readonly userId: string;
  readonly transport: LegacyAccountSyncTransport;
  /** The device's marker for this account (default: mail.seen.v1:<userId> through the try/catch storage layer). */
  readonly readSeen?: () => MailSeenState;
  /** Forward-only write (default: writeMailSeen). Returns what is now current. */
  readonly writeSeen?: (next: MailSeenState) => MailSeenState;
  readonly scheduler?: MailSyncScheduler;
  readonly random?: () => number;
}

export interface LegacyMailAccountSync {
  readonly userId: string;
  readonly stoppedBy: string | null;
  /** Push this device's markers and pull the account's. Never rejects. */
  sync(): Promise<void>;
  /** Ask for a sync (throttled to MAIL_SYNC_MIN_INTERVAL_MS). */
  schedule(): void;
  /** Called after a sync raised the local markers (another device read mail). Returns the unsubscribe. */
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

const defaultScheduler: MailSyncScheduler = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
  now: () => Date.now()
};

export const createLegacyMailAccountSync = (options: LegacyMailAccountSyncOptions): LegacyMailAccountSync => {
  const { userId, transport } = options;
  const scheduler = options.scheduler ?? defaultScheduler;
  const random = options.random ?? Math.random;
  const readSeen = options.readSeen ?? ((): MailSeenState => readMailSeen(userId));
  const writeSeen = options.writeSeen ?? ((next: MailSeenState): MailSeenState => writeMailSeen(userId, next));
  const listeners = new Set<() => void>();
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
    backoffMs = backoffMs === 0 ? MAIL_SYNC_BACKOFF_MIN_MS : Math.min(MAIL_SYNC_BACKOFF_MAX_MS, backoffMs * 2);
    later(Math.round(backoffMs * (0.75 + (0.5 * random()))));
  };

  const attempt = async (): Promise<void> => {
    const sent = readSeen();
    const response = await transport.rpc(LEGACY_MAIL_STATE_SYNC_RPC, {
      p_expected_user_id: userId,
      p_state: buildMailSyncPayload(sent, scheduler.now())
    });
    if (disposed) return;
    if (response.error) {
      fail(response.error.code, response.error.message);
      return;
    }
    const answer = parseMailSyncAnswer(response.data);
    if (answer === null) {
      fail(undefined, 'unreadable answer');
      return;
    }
    backoffMs = 0;
    // The union: the account's markers raise the local ones through the forward-only writer (never lower, never replace).
    const before = readSeen();
    const after = writeSeen(answer);
    // Something was read here while the call was out (or the server could not take a field): push once more, throttled.
    if (isMailSeenAheadOf(after, answer)) later(Math.max(0, lastRunAt + MAIL_SYNC_MIN_INTERVAL_MS - scheduler.now()));
    if (!isMailSeenEqual(before, after)) {
      for (const listener of [...listeners]) {
        try {
          listener();
        } catch {
          // A listener bug must not break the sync.
        }
      }
    }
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
    sync,
    schedule() {
      if (disposed || stoppedBy !== null || running || timer !== null) return;
      const wait = lastRunAt + MAIL_SYNC_MIN_INTERVAL_MS - scheduler.now();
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

const mailSyncs = new Map<string, LegacyMailAccountSync>();

/** The account's Mail sync for this page, created on first use (`transport` is only called then). */
export const getLegacyMailAccountSync = (userId: string, transport: () => LegacyAccountSyncTransport): LegacyMailAccountSync => {
  const existing = mailSyncs.get(userId);
  if (existing) return existing;
  const sync = createLegacyMailAccountSync({ userId, transport: transport() });
  mailSyncs.set(userId, sync);
  return sync;
};

export const listLegacyMailAccountSyncs = (): LegacyMailAccountSync[] => [...mailSyncs.values()];

/** Tests only. */
export const resetLegacyMailAccountSyncsForTests = (): void => {
  for (const sync of mailSyncs.values()) sync.dispose();
  mailSyncs.clear();
};
