/**
 * Account sync transport (MAZER-ECON-002, coin + first-time card sync): the ONE place the coin and seen-card sync talks to
 * the server. Three SECURITY DEFINER RPCs applied to production 2026-12-12 (docs/ops/MAZER-COIN-SEEN-SYNC-APPLIED-2026-12-12.md,
 * supabase/migrations/20261212155959_mazer_coin_seen_sync_v1.sql):
 *   mazer_coin_sync_v1(p_expected_user_id uuid, p_events jsonb)   push coin grants `[{id, seq?}]`, per-event status, balance
 *   mazer_coin_state_v1(p_expected_user_id uuid)                   pull `{balance, levels}`
 *   mazer_seen_sync_v1(p_expected_user_id uuid, p_markers jsonb)  push `[{id, revision?}]` (`[]` = pull), returns the set
 * The user id comes from the session on the server; a mismatched `p_expected_user_id` raises 28000, so a queue built under
 * account A can never credit account B.
 *
 * Never throws: a missing client, a thrown fetch or an RPC error all come back as `{ data: null, error }`, and the caller
 * classifies the error (classifyLegacyAccountSyncError) to retry, back off or stop. Nothing is logged: error text can echo a
 * request, and the sync stays quiet by contract (no red inline errors, no console noise).
 */
import { getLegacyAuthClient } from './legacyAuth';

export const LEGACY_COIN_SYNC_RPC = 'mazer_coin_sync_v1';
export const LEGACY_COIN_STATE_RPC = 'mazer_coin_state_v1';
export const LEGACY_SEEN_SYNC_RPC = 'mazer_seen_sync_v1';

export type LegacyAccountSyncRpcName = typeof LEGACY_COIN_SYNC_RPC | typeof LEGACY_COIN_STATE_RPC | typeof LEGACY_SEEN_SYNC_RPC;

export interface LegacyAccountSyncRpcError {
  readonly code?: string;
  readonly message: string;
}

export interface LegacyAccountSyncRpcResult {
  readonly data: unknown;
  readonly error: LegacyAccountSyncRpcError | null;
}

export interface LegacyAccountSyncTransport {
  rpc(name: LegacyAccountSyncRpcName, args: Readonly<Record<string, unknown>>): Promise<LegacyAccountSyncRpcResult>;
}

/** Error code the transport reports when no Supabase client can be built (not configured, unknown project). */
export const LEGACY_ACCOUNT_SYNC_MISSING_CLIENT = 'missing-client';

/** Error message id when the call itself threw (network, aborted). Internal only: never shown to a player. */
export const LEGACY_ACCOUNT_SYNC_REQUEST_FAILED = 'request-failed';

/**
 * What the sync does with an error:
 *  - `account`:     28000 account mismatch / no session. Stop for this session; never retry under another account.
 *  - `unavailable`: the function does not exist (rolled back: PGRST202 / 42883) or no client. Stop until the next boot,
 *                   keep every local coin and the queue (docs/ops/MAZER-COIN-AND-SEEN-SYNC-DESIGN-2026-12-11.md section 9.3).
 *  - `payload`:     22023 (shape, size). Stop for this session: retrying the same batch would fail the same way.
 *  - `retry`:       network, 5xx, 40001, lock timeout, anything else. Back off and try again later.
 */
export type LegacyAccountSyncFailure = 'account' | 'unavailable' | 'payload' | 'retry';

export const classifyLegacyAccountSyncError = (error: LegacyAccountSyncRpcError): LegacyAccountSyncFailure => {
  const code = typeof error.code === 'string' ? error.code.trim().toUpperCase() : '';
  if (code === '28000' || /account mismatch/i.test(error.message)) return 'account';
  if (code === 'PGRST202' || code === '42883' || code === LEGACY_ACCOUNT_SYNC_MISSING_CLIENT.toUpperCase()) return 'unavailable';
  if (code === '22023') return 'payload';
  return 'retry';
};

/** The production transport: the shared Mazer auth client (schema binding and session live there). */
export const createLegacyAccountSyncSupabaseTransport = (): LegacyAccountSyncTransport => ({
  rpc: async (name, args) => {
    try {
      const client = await getLegacyAuthClient();
      if (!client) return { data: null, error: { code: LEGACY_ACCOUNT_SYNC_MISSING_CLIENT, message: LEGACY_ACCOUNT_SYNC_MISSING_CLIENT } };
      const response = await client.rpc(name, { ...args });
      return {
        data: response.data,
        error: response.error ? { code: response.error.code, message: response.error.message } : null
      };
    } catch {
      return { data: null, error: { message: LEGACY_ACCOUNT_SYNC_REQUEST_FAILED } };
    }
  }
});
