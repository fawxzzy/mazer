import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import * as client from '../../src/legacy-runtime/dailyMazeCore';
import * as server from '../../docs/ops/sql-proposals/mazer-daily-maze-20261218/edge-function/mazer-daily-submit/dailyMazeCore';

// MAZER-CHAL-001 PR 2: the Edge Function replays moves with a COPY of the client core. Any drift means a player's
// honest finish could be rejected (or a wrong one accepted), so the copy, the RPC contract and the shared limits are
// pinned here against the SQL proposal.
const PROPOSAL = 'docs/ops/sql-proposals/mazer-daily-maze-20261218';
const read = (path: string): string => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const apply = read(`${PROPOSAL}/apply.sql`);
const FN_DIR = `${PROPOSAL}/edge-function/mazer-daily-submit`;
const entry = read(`${FN_DIR}/index.ts`);
const submit = read(`${FN_DIR}/submit.ts`);
// The deployed function = the entry (real clients) + the request flow it hands every request to.
const fn = `${entry}\n${submit}`;
const importsOf = (source: string): string[] => [...source.matchAll(/from '([^']+)'/g)].map((m) => m[1]).sort();
const constant = (name: string): number => {
  const match = new RegExp(`${name} constant (?:integer|interval) := (\\d+)`).exec(apply);
  if (!match) throw new Error(`apply.sql has no constant ${name}`);
  return Number(match[1]);
};

// Every occurrence of a named constant (the retry constants and c_version appear in several functions).
const constants = (name: string): number[] =>
  [...apply.matchAll(new RegExp(`${name} constant (?:integer|interval) := (\\d+)`, 'g'))].map((m) => Number(m[1]));
// Paid retry contract (2026-12-20): ONE value each, shared by the server (apply.sql, submit.ts) and the client copy.
const retryContract = JSON.parse(read('tests/fixtures/daily-maze-retry-contract.v1.json')) as {
  retryCostCoins: number;
  maxPaidRetries: number;
  maxTriesPerDay: number;
  mazeVersion: number;
  refusals: string[];
  rpcs: Record<string, string>;
};
// The v1 server copy (sha256, LF) that was pending sync until 2026-12-20; it must never come back.
const SERVER_CORE_V1_SHA256 = '692443e0ce6203129399985e01dc7a04fa551550273b402b7cf1e205f042d9c0';
const serverCoreSha = createHash('sha256').update(read(`${FN_DIR}/dailyMazeCore.ts`)).digest('hex');

describe('daily maze: server copy parity', () => {
  it('the server copy is synced to the client core version (no pending-sync v1 copy left)', () => {
    expect(serverCoreSha).not.toBe(SERVER_CORE_V1_SHA256);
    expect(server.DAILY_MAZE_VERSION).toBe(client.DAILY_MAZE_VERSION);
    expect(constants('c_version').length).toBeGreaterThanOrEqual(2);
    for (const value of constants('c_version')) expect(value).toBe(client.DAILY_MAZE_VERSION);
  });

  it('the Edge Function core is a byte copy of the client core (line endings aside)', () => {
    expect(read(`${PROPOSAL}/edge-function/mazer-daily-submit/dailyMazeCore.ts`)).toBe(read('src/legacy-runtime/dailyMazeCore.ts'));
  });

  it('both copies build and replay the same mazes', () => {
    const salts = ['', '0123456789abcdef'];
    for (const day of ['2026-12-14', '2026-12-17', '2026-12-20']) {
      for (const salt of salts) {
        const a = client.buildDailyMaze(day, salt);
        const b = server.buildDailyMaze(day, salt);
        expect(server.dailyMazeFingerprint(b)).toBe(client.dailyMazeFingerprint(a));
        expect(server.replayDailyMoves(b, 'UUUU')).toEqual(client.replayDailyMoves(a, 'UUUU'));
      }
    }
  });
});

describe('daily maze: SQL proposal and Edge Function contract', () => {
  it('the SQL limits match the core', () => {
    expect(constant('c_version')).toBe(client.DAILY_MAZE_VERSION);
    expect(constant('c_min_ms_per_move')).toBe(client.DAILY_MIN_MS_PER_MOVE);
    const largest = Math.max(...client.DAILY_SIZE_BY_WEEKDAY);
    expect(constant('c_max_moves')).toBe(client.dailyMaxMoves(largest));
    expect(apply).toContain(`moves between 1 and ${client.dailyMaxMoves(largest)}`);
  });

  it('the settle work per call stays capped well under the caller statement_timeout (review round 2, P2-2)', () => {
    // One mazer_daily_state_v1 call is one statement under PostgREST's statement_timeout (authenticator 8s read live
    // 2026-11-26) and a function-level timeout cannot extend it, so the settle freezes a bounded batch per call.
    // run-pg17-concurrency.txt measured 2000 rows in at most 369 ms; raising the cap needs a new scratch measurement.
    expect(constant('c_settle_max_rows')).toBeGreaterThan(0);
    expect(constant('c_settle_max_rows')).toBeLessThanOrEqual(2000);
    expect(constant('c_settle_max_ms')).toBeLessThanOrEqual(2000);
    expect(apply).toMatch(/limit v_budget\s/);
    expect(apply).toMatch(/exception when lock_not_available then\s+null;/);
  });

  it('every replay failure code fits the stored reject_reason format', () => {
    const reasons = ['bad-maze', 'empty', 'too-long', 'bad-move', 'blocked', 'moves-after-goal', 'not-finished',
      'fingerprint', 'late', 'time-implausible'];
    const pattern = /^[a-z-]{1,40}$/;
    expect(apply).toContain(`reject_reason ~ '^[a-z-]{1,40}$'`);
    for (const reason of reasons) expect(reason).toMatch(pattern);
    // The failure union in the core: a new code must be added to the list above (and fit the pattern).
    const union = /export type DailyReplayFailure =([^;]+);/.exec(read('src/legacy-runtime/dailyMazeCore.ts'))?.[1] ?? '';
    const codes = [...union.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) expect(reasons).toContain(code);
  });

  it('the function only calls service_role RPCs that the proposal creates and grants', () => {
    const called = [...fn.matchAll(/\.rpc\('([a-z0-9_]+)'/g)].map((m) => m[1]);
    expect(called.sort()).toEqual(['mazer_daily_record_v1', 'mazer_daily_replay_context_v1']);
    for (const name of called) {
      expect(apply).toMatch(new RegExp(`create function mazer\\.${name}\\(`));
      expect(apply).toMatch(new RegExp(`grant execute on function mazer\\.${name}\\([^)]*\\) to service_role;`));
    }
  });

  it('the function takes the account from the verified token and imports nothing but the core and supabase-js', () => {
    expect(entry).toContain('auth.getUser()');
    expect(submit).toMatch(/p_user_id: userId/);
    expect(fn).not.toMatch(/body\.(userId|user_id)/);
    expect(importsOf(entry)).toEqual(['./submit.ts', 'jsr:@supabase/supabase-js@2']);
    // submit.ts stays runnable under vitest and node --experimental-strip-types: no Deno global, no supabase-js.
    expect(importsOf(submit)).toEqual(['./dailyMazeCore.ts']);
    expect(submit).not.toMatch(/\bDeno\./);
  });

  it('the core is the same git blob in the client and in the function folder', () => {
    const blob = (path: string): string => execFileSync('git', ['hash-object', path], { encoding: 'utf8' }).trim();
    expect(blob(`${FN_DIR}/dailyMazeCore.ts`)).toBe(blob('src/legacy-runtime/dailyMazeCore.ts'));
  });
});

describe('daily maze: paid retry contract (fixture daily-maze-retry-contract.v1.json)', () => {
  it('every copy of the retry cost and the retry cap in apply.sql equals the fixture', () => {
    expect(retryContract.maxTriesPerDay).toBe(1 + retryContract.maxPaidRetries);
    expect(retryContract.mazeVersion).toBe(client.DAILY_MAZE_VERSION);
    // start, retry and state each carry the two lines (retry uses them, start and state report them).
    expect(constants('c_retry_cost_coins')).toEqual([retryContract.retryCostCoins, retryContract.retryCostCoins,
      retryContract.retryCostCoins]);
    expect(constants('c_max_paid_retries')).toEqual([retryContract.maxPaidRetries, retryContract.maxPaidRetries,
      retryContract.maxPaidRetries]);
  });

  it('the try bounds in the tables, the spend ledger, record and the Edge Function match the cap', () => {
    const max = retryContract.maxTriesPerDay;
    expect(apply).toContain(`current_try between 1 and ${max}`);
    expect(apply).toContain(`try_no between 1 and ${max} and ((try_no = 1) = (spend_request_id is null))`);
    expect(apply).toContain(`try_no between 2 and ${max}`);
    expect(apply).toContain(`p_try_no < 1 or p_try_no > ${max}`);
    expect(submit).toContain(`export const MAX_TRY_NO = ${max};`);
  });

  it('every client RPC of the contract is created and granted to authenticated (leaderboard also anon)', () => {
    for (const name of Object.values(retryContract.rpcs)) {
      expect(apply).toMatch(new RegExp(`create function mazer\\.${name}\\(`));
      expect(apply).toMatch(new RegExp(`grant execute on function mazer\\.${name}\\([^)]*\\) to (anon, )?authenticated;`));
    }
    for (const reason of retryContract.refusals) expect(apply).toContain(`'${reason}'`);
  });

  it('the spend is its own ledger, under one per-account lock, and never a negative grant', () => {
    expect(apply).toContain(`pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mazer_coin_spend_v1:' || v_user_id::text, 0))`);
    expect(apply).toContain('create table mazer.mazer_coin_spends (');
    expect(apply).not.toMatch(/insert into mazer\.mazer_coin_events/);
    // The finish and streak coins are paid on the day's first finish only.
    expect(apply.match(/coins_finish = c_coins_finish/g)?.length).toBe(1);
  });
});
