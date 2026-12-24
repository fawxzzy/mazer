/**
 * "Is this name allowed?" for any form that takes a leaderboard name (README decision 8 = option A: the precheck is open to
 * signed-out forms). Two steps, cheapest first:
 *  1. This client's mirror of the rule (legacyNameRules.ts), no network. A refusal here is final and is never sent anywhere.
 *  2. The server's own answer, `mazer_username_precheck_v1(p_username)` (the list can be newer than this build), through a
 *     capability probe: the function missing (PGRST202 / 42883: the SQL is not applied yet, or was rolled back), no client or
 *     a payload refusal stops the probe for the session and the answer stays the local one. Any other error (network, 5xx) is
 *     treated as "no server answer this time": the local answer stands and the next ask tries again. Never an error screen.
 *
 * The copy for a refusal is LEGACY_NAME_REJECTION_COPY (friendly, says what to do, never repeats the name or the word). It is
 * for the in-flow notice (src/ui/notice), never red text. The app has no name field today (names are chosen on the account
 * site), so the only in-app caller is the Leaderboard You-row hint, which uses the local half (legacyLeaderboardView.ts).
 */
import {
  LEGACY_NAME_PRECHECK_RPC,
  classifyLegacyAccountSyncError,
  type LegacyAccountSyncTransport
} from './legacyAccountSyncTransport';
import {
  LEGACY_NAME_REJECTION_COPY,
  MAZER_NAME_RULES_CLIENT_ENABLED,
  checkLegacyUsername,
  type LegacyNameRejectReason
} from './legacyNameRules';

export type LegacyNamePrecheckResult =
  | { readonly ok: true; readonly source: 'off' | 'local' | 'server' }
  | { readonly ok: false; readonly reason: LegacyNameRejectReason; readonly copy: string; readonly source: 'local' | 'server' };

const REASONS: readonly LegacyNameRejectReason[] = ['length', 'charset', 'letter', 'blocked', 'reserved'];

/** Pure: the server's `{ok, reason, listVersion}` answer as a refusal reason, null for ok, undefined for anything else. */
export const parseLegacyNamePrecheckAnswer = (value: unknown): LegacyNameRejectReason | null | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (v.ok === true && (v.reason === null || v.reason === undefined)) return null;
  if (v.ok === false && typeof v.reason === 'string' && (REASONS as readonly string[]).includes(v.reason)) return v.reason as LegacyNameRejectReason;
  return undefined;
};

const refusal = (reason: LegacyNameRejectReason, source: 'local' | 'server'): LegacyNamePrecheckResult => (
  { ok: false, copy: LEGACY_NAME_REJECTION_COPY[reason], reason, source }
);

export interface LegacyNamePrecheck {
  readonly stopped: boolean;
  check(name: string): Promise<LegacyNamePrecheckResult>;
}

export const createLegacyNamePrecheck = (options: {
  readonly transport: LegacyAccountSyncTransport;
  /** Test seam; defaults to MAZER_NAME_RULES_CLIENT_ENABLED. */
  readonly enabled?: boolean;
}): LegacyNamePrecheck => {
  const enabled = options.enabled ?? MAZER_NAME_RULES_CLIENT_ENABLED;
  let stopped = false;
  return {
    get stopped() { return stopped; },
    async check(name) {
      if (!enabled) return { ok: true, source: 'off' };
      const local = checkLegacyUsername(name);
      if (local !== null) return refusal(local, 'local');
      if (stopped) return { ok: true, source: 'local' };
      try {
        const response = await options.transport.rpc(LEGACY_NAME_PRECHECK_RPC, { p_username: name });
        if (response.error) {
          if (classifyLegacyAccountSyncError(response.error) !== 'retry') stopped = true;
          return { ok: true, source: 'local' };
        }
        const answer = parseLegacyNamePrecheckAnswer(response.data);
        if (answer === undefined) return { ok: true, source: 'local' };
        return answer === null ? { ok: true, source: 'server' } : refusal(answer, 'server');
      } catch {
        return { ok: true, source: 'local' };
      }
    }
  };
};
