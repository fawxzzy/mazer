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
/** Mail read-state sync (MAZER-DATA-013): docs/ops/sql-proposals/mazer-mail-state-20261217, applied 2026-12-17 (docs/ops/MAZER-MAIL-STATE-SYNC-APPLIED-2026-12-17.md). */
export const LEGACY_MAIL_STATE_SYNC_RPC = 'mazer_mail_state_sync_v1';
/** Star ratings sync (pick 4 B, 2026-12-18): docs/ops/sql-proposals/mazer-level-stars-20261218, applied 2026-12-19. */
export const LEGACY_LEVEL_STARS_SYNC_RPC = 'mazer_level_stars_sync_v1';
/**
 * Streak read + daily claim (2026-12-19): docs/ops/sql-proposals/mazer-streak-claim-20261219, applied (live since the streak
 * badge went default on). Both take only `p_expected_user_id` and answer the same state object (legacyStreakSync.ts). The claim
 * records coins on the streak row; Pay out on tap (Zac 2026-12-19, replaces that README's decision 3) makes the coin
 * functions' `balance` include them once the payout SQL is applied (legacyStreakCoinPayout.ts pulls it after a claim).
 * The same proposal's mazer_streak_play_v1 ("a level was finished today") is deliberately NOT in the name union below:
 * the streak counts logins only, nothing to do with finishing a maze (Zac 2026-12-29), so the client can never send it.
 */
export const LEGACY_STREAK_STATE_RPC = 'mazer_streak_state_v1';
export const LEGACY_STREAK_CLAIM_RPC = 'mazer_streak_claim_v1';
/**
 * Login streak (Zac 2026-12-27: the streak counts days signed in, nothing else): records "signed in today" on the same
 * streak row and answers the same state object. docs/ops/sql-proposals/mazer-streak-login-20261227, applied 2026-12-27;
 * a "function missing" answer (a rollback) stops the streak sync, no badge (legacyStreakSync.ts).
 */
export const LEGACY_STREAK_LOGIN_RPC = 'mazer_streak_login_v1';
/**
 * Minimum age 13 + leaderboard name rules (Zac 2026-12-18, docs/ops/sql-proposals/mazer-minage-names-20261219, applied
 * 2026-12-24). Age: `p_expected_user_id` (+ `p_policy_version` for the confirm), authenticated only
 * (legacyAgeConfirmSync.ts). Precheck: `p_username` only, anon + authenticated, reads just the word list
 * (legacyNamePrecheck.ts).
 */
export const LEGACY_AGE_STATE_RPC = 'mazer_age_confirmation_state_v1';
export const LEGACY_AGE_CONFIRM_RPC = 'mazer_age_confirm_v1';
export const LEGACY_NAME_PRECHECK_RPC = 'mazer_username_precheck_v1';

export type LegacyAccountSyncRpcName =
  | typeof LEGACY_COIN_SYNC_RPC
  | typeof LEGACY_COIN_STATE_RPC
  | typeof LEGACY_SEEN_SYNC_RPC
  | typeof LEGACY_MAIL_STATE_SYNC_RPC
  | typeof LEGACY_LEVEL_STARS_SYNC_RPC
  | typeof LEGACY_STREAK_STATE_RPC
  | typeof LEGACY_STREAK_CLAIM_RPC
  | typeof LEGACY_STREAK_LOGIN_RPC
  | typeof LEGACY_AGE_STATE_RPC
  | typeof LEGACY_AGE_CONFIRM_RPC
  | typeof LEGACY_NAME_PRECHECK_RPC;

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

/** The server refuses a call whose JSON array is over this many bytes (`c_max_bytes`, 22023, nothing written). */
export const LEGACY_ACCOUNT_SYNC_MAX_BYTES = 16384;

/**
 * Pure: how many of `wire` (in order) fit one call: at most `maxCount` items and, measured as the server measures it
 * (`jsonb::text`, which adds a space after each `:` and `,`), under the byte limit with a margin. Always at least one
 * item when there is one, so a single oversized item is sent alone and refused as payload instead of blocking forever.
 * The ids are ASCII by the patterns both syncs check first, so string length equals bytes.
 */
export const countLegacyAccountSyncBatch = (
  wire: readonly unknown[],
  maxCount: number,
  maxBytes = LEGACY_ACCOUNT_SYNC_MAX_BYTES - 512
): number => {
  let bytes = 2;
  let count = 0;
  for (const item of wire) {
    if (count >= maxCount) break;
    const text = JSON.stringify(item);
    const size = text.length + ((text.match(/[:,]/g)?.length ?? 0)) + 2;
    if (count > 0 && bytes + size > maxBytes) break;
    bytes += size;
    count += 1;
  }
  return count;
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
