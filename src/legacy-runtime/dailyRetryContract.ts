/**
 * Daily maze paid retry: the ONE client copy of the numbers and names the server contract fixes (MAZER-CHAL-001, lane
 * DAILY-CLIENT 2026-12-20). The server half is the SQL proposal in docs/ops/sql-proposals/mazer-daily-maze-20261218 (its
 * README section "Client contract"; the applied package is mazer-daily-maze-20261220-v3, live since 2026-12-24). The canonical constants file is
 * `tests/fixtures/daily-maze-retry-contract.v1.json`, created by the server lane; this client keeps a copy at
 * `tests/fixtures/daily-maze-retry-contract.client-copy.v1.json`, and tests/legacy-runtime/dailyRetryContract.test.ts
 * pins these constants to the copy (and to the canonical file once it is on main).
 *
 * Every player-visible number that depends on the cost or the cap is built from these constants (src/ui/daily/dailyTryCopy.ts),
 * and tests/ui/dailyTryCopy.test.ts greps every surface for the same number, so a change here cannot leave stale copy.
 *
 * Pure: no imports but the core's version, no clock, no DOM.
 */
import { DAILY_MAZE_VERSION } from './dailyCalendar';

/** Coins one paid retry costs (`c_retry_cost_coins`). Flat: the same for every retry of the day. */
export const DAILY_RETRY_COST_COINS = 5;
/** Paid retries a day (`c_max_paid_retries`). */
export const DAILY_MAX_PAID_RETRIES = 3;
/** Tries a day: the free first try plus the paid retries. */
export const DAILY_MAX_TRIES_PER_DAY = 1 + DAILY_MAX_PAID_RETRIES;
/** The maze version the server checks (`p_maze_version`); the client core builds this version. */
export const DAILY_SERVER_MAZE_VERSION = DAILY_MAZE_VERSION;

/**
 * The release switch for the game's own Daily path on the LIVE server. True since the Edge Function of docs/ops/sql-proposals/mazer-generator-server-20261230/ was deployed and read back (Zac's go-ahead); it was false while the deployed Edge Function still replayed
 * finishes against its frozen v1 maze: a finish of the Mazer Generator's maze would be recorded as rejected and keep the paid
 * retry. Rollback: set it back to false (with the `dailyRedo` build default) and redeploy the previous function bundle.
 * The fake server (DEV) always takes the game path.
 */
export const DAILY_SERVER_ACCEPTS_MAZER_GENERATOR = true;

export const DAILY_START_RPC = 'mazer_daily_start_v1';
export const DAILY_RETRY_RPC = 'mazer_daily_retry_v1';
export const DAILY_STATE_RPC = 'mazer_daily_state_v1';
export const DAILY_LEADERBOARD_RPC = 'mazer_daily_leaderboard_v1';
/** Edge Function that replays and records a finish (body `{day, moves, clientMs, fingerprint, tryNo}`). */
export const DAILY_SUBMIT_FUNCTION = 'mazer-daily-submit';

export type DailyRpcName = typeof DAILY_START_RPC | typeof DAILY_RETRY_RPC | typeof DAILY_STATE_RPC | typeof DAILY_LEADERBOARD_RPC;

/** Why the server refused a retry (`{ok:false, reason}`); start can refuse with the first two only. */
export const DAILY_RETRY_REFUSALS = ['wrong-day', 'maze-version', 'no-first-try', 'retry-cap', 'not-enough-coins'] as const;
export type DailyRetryRefusal = typeof DAILY_RETRY_REFUSALS[number];

/** Button words (README "UI copy"): the first try's button, then the paid retry's (with "-5" and the coin icon). */
export const DAILY_ENTER_LABEL = 'Enter';
export const DAILY_TRY_AGAIN_LABEL = 'Try Again';
/** The cost tag on the Try Again button: a minus and the cost, the coin icon follows it. */
export const DAILY_RETRY_COST_TAG = `-${DAILY_RETRY_COST_COINS}`;
