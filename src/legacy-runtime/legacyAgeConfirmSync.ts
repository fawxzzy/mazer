/**
 * Minimum age 13, account side (Zac 2026-12-18; README decision 6 = option A, 2026-12-20). The server keeps ONE row per
 * account that said it is at least 13 (docs/ops/sql-proposals/mazer-minage-names-20261219, a PROPOSAL until Zac's box):
 *   mazer_age_confirmation_state_v1(p_expected_user_id)                {minimumAge, confirmed, confirmedMinimumAge, policyVersion, confirmedAt}
 *   mazer_age_confirm_v1(p_expected_user_id, p_policy_version)         idempotent; answers the same state object
 * No birth date and no age are stored, and an under-age answer stores nothing (that case never reaches this file).
 *
 * Rules this client keeps (the same fail-closed, quiet contract as legacyStreakSync.ts):
 *  - Capability probe: the first state read IS the probe. A function that does not exist (PGRST202 / 42883, i.e. before the
 *    SQL is applied or after a rollback), an account mismatch (28000) or a payload refusal (22023) means "unavailable" for
 *    the rest of the session: the age sheet never opens and no error screen exists. Any other error (network, 5xx) is
 *    "unknown": the sheet does not open either (a sheet is never shown on a guess) and the next ask tries again.
 *  - Only a clean `{confirmed: false}` answer for THIS account opens the sheet. `confirmed: true` never does.
 *  - The confirm is a tap: one call, never retried on its own.
 *  - The user id comes from the session; the server checks it against `auth.uid()` (28000 on a mismatch), so a stale tap under
 *    account A can never confirm account B.
 */
import {
  LEGACY_AGE_CONFIRM_RPC,
  LEGACY_AGE_STATE_RPC,
  classifyLegacyAccountSyncError,
  type LegacyAccountSyncFailure,
  type LegacyAccountSyncTransport
} from './legacyAccountSyncTransport';
import { LEGACY_MIN_AGE } from './legacyMinAgeCopy';

/** The wording version a confirmation is recorded against (`policy_version`, 1..1000). Raise it only with a new rule. */
export const LEGACY_AGE_POLICY_VERSION = 1;

export interface LegacyAgeConfirmationState {
  readonly confirmed: boolean;
  readonly policyVersion: number | null;
}

/** Pure: a server answer as a state, or null when it is not exactly that shape (never half-read). */
export const parseLegacyAgeConfirmationState = (value: unknown): LegacyAgeConfirmationState | null => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v.minimumAge !== LEGACY_MIN_AGE || typeof v.confirmed !== 'boolean') return null;
  const version = v.policyVersion;
  if (!(version === null || version === undefined || (typeof version === 'number' && Number.isInteger(version) && version >= 1 && version <= 1000))) return null;
  return { confirmed: v.confirmed, policyVersion: typeof version === 'number' ? version : null };
};

/** What a state read found: ask (not confirmed yet), nothing to do, no server support, or no answer right now. */
export type LegacyAgeProbeResult = 'needs-confirm' | 'confirmed' | 'unavailable' | 'unknown';
export type LegacyAgeConfirmResult = 'confirmed' | 'unavailable' | 'failed';

export interface LegacyAgeConfirmSync {
  readonly userId: string;
  readonly stoppedBy: Exclude<LegacyAccountSyncFailure, 'retry'> | null;
  /** Reads the state (the capability probe). Never rejects. */
  probe(): Promise<LegacyAgeProbeResult>;
  /** The Continue tap: records "at least 13" once. Never rejects, never retried on its own. */
  confirm(): Promise<LegacyAgeConfirmResult>;
}

export const createLegacyAgeConfirmSync = (options: {
  readonly userId: string;
  readonly transport: LegacyAccountSyncTransport;
  readonly policyVersion?: number;
}): LegacyAgeConfirmSync => {
  const { userId, transport } = options;
  const policyVersion = options.policyVersion ?? LEGACY_AGE_POLICY_VERSION;
  let stoppedBy: LegacyAgeConfirmSync['stoppedBy'] = null;
  let inFlight = false;

  const classify = (error: Parameters<typeof classifyLegacyAccountSyncError>[0]): LegacyAccountSyncFailure => {
    const failure = classifyLegacyAccountSyncError(error);
    if (failure !== 'retry') stoppedBy = failure;
    return failure;
  };

  return {
    userId,
    get stoppedBy() { return stoppedBy; },
    async probe() {
      if (stoppedBy !== null) return 'unavailable';
      try {
        const response = await transport.rpc(LEGACY_AGE_STATE_RPC, { p_expected_user_id: userId });
        if (response.error) return classify(response.error) === 'retry' ? 'unknown' : 'unavailable';
        const state = parseLegacyAgeConfirmationState(response.data);
        if (state === null) return 'unknown';
        return state.confirmed ? 'confirmed' : 'needs-confirm';
      } catch {
        return 'unknown';
      }
    },
    async confirm() {
      if (stoppedBy !== null) return 'unavailable';
      if (inFlight) return 'failed';
      inFlight = true;
      try {
        const response = await transport.rpc(LEGACY_AGE_CONFIRM_RPC, { p_expected_user_id: userId, p_policy_version: policyVersion });
        if (response.error) return classify(response.error) === 'retry' ? 'failed' : 'unavailable';
        const state = parseLegacyAgeConfirmationState(response.data);
        return state !== null && state.confirmed ? 'confirmed' : 'failed';
      } catch {
        return 'failed';
      } finally {
        inFlight = false;
      }
    }
  };
};
