import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

import * as client from '../../supabase/functions/mazer-daily-submit/dailyMazeCore';

// MAZER-CHAL-001 daily server lane (2026-12-20). The Edge Function `mazer-daily-submit` imports the FROZEN v1 maze core that
// sits in its own folder (the client no longer holds a maze generator: Zac 2026-12-29, one Mazer Generator; the client's
// calendar helpers are pinned against this core in dailyCalendarServerParity.test.ts). Pinned here against the SQL proposal r4:
// the shared limits and the version, the RPC contract, the account source, the import graph, and the Q1 account gate.
const PROPOSAL = 'docs/ops/sql-proposals/mazer-daily-maze-20261220-v3';
const FN_DIR = 'supabase/functions/mazer-daily-submit';
const read = (path: string): string => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const apply = read(`${PROPOSAL}/apply.sql`);
const entry = read(`${FN_DIR}/index.ts`);
const submit = read(`${FN_DIR}/submit.ts`);
const verify = read(`${FN_DIR}/verify.ts`);
// The deployed function = the entry (real clients) + the request flow + the pure verdict.
const fn = `${entry}\n${submit}\n${verify}`;
const importsOf = (source: string): string[] => [...source.matchAll(/from '([^']+)'/g)].map((m) => m[1] as string).sort();
const constant = (name: string): number => {
  const match = new RegExp(`${name} constant (?:integer|interval) := (?:interval )?'?(\\d+)`).exec(apply);
  if (!match) throw new Error(`apply.sql has no constant ${name}`);
  return Number(match[1]);
};
const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});

describe('daily maze: SQL proposal r4 and Edge Function contract', () => {
  it('the SQL limits and version match the client core', () => {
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
    const union = /export type DailyReplayFailure =([^;]+);/.exec(read('supabase/functions/mazer-daily-submit/dailyMazeCore.ts'))?.[1] ?? '';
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

  it('every argument the function sends matches a parameter of the SQL function it calls', () => {
    const sent = [...fn.matchAll(/\b(p_[a-z_]+):/g)].map((m) => m[1] as string);
    expect(sent.length).toBeGreaterThan(0);
    const record = /create function mazer\.mazer_daily_record_v1\(([^)]*)\)/.exec(apply)?.[1] ?? '';
    const context = /create function mazer\.mazer_daily_replay_context_v1\(([^)]*)\)/.exec(apply)?.[1] ?? '';
    const known = new Set([...record.matchAll(/\b(p_[a-z_]+)\b/g), ...context.matchAll(/\b(p_[a-z_]+)\b/g)].map((m) => m[1]));
    for (const name of new Set(sent)) expect(known, `unknown RPC argument ${name}`).toContain(name);
  });

  it('the function takes the account from the verified token, never from the body', () => {
    expect(entry).toContain('auth.getUser()');
    expect(submit).toMatch(/p_user_id: userId/);
    expect(fn).not.toMatch(/body\.(userId|user_id)/);
  });
});

// Paid retry contract (v3, 2026-12-20): ONE value each, shared by the server (apply.sql, submit.ts) and the client copy.
const retryContract = JSON.parse(read('tests/fixtures/daily-maze-retry-contract.v1.json')) as {
  retryCostCoins: number;
  maxPaidRetries: number;
  maxTriesPerDay: number;
  mazeVersion: number;
  refusals: string[];
  rpcs: Record<string, string>;
};
const constants = (name: string): number[] =>
  [...apply.matchAll(new RegExp(`${name} constant (?:integer|interval) := (\\d+)`, 'g'))].map((m) => Number(m[1]));

describe('daily maze: paid retry contract (fixture daily-maze-retry-contract.v1.json)', () => {
  it('every copy of the retry cost and the retry cap in apply.sql equals the fixture', () => {
    expect(retryContract.maxTriesPerDay).toBe(1 + retryContract.maxPaidRetries);
    expect(retryContract.mazeVersion).toBe(client.DAILY_MAZE_VERSION);
    // start, retry and state each carry the two lines (retry uses them, start and state report them).
    expect(constants('c_retry_cost_coins')).toEqual(Array(3).fill(retryContract.retryCostCoins));
    expect(constants('c_max_paid_retries')).toEqual(Array(3).fill(retryContract.maxPaidRetries));
  });

  it('the try bounds in the tables, record and the Edge Function match the cap', () => {
    const max = retryContract.maxTriesPerDay;
    expect(apply).toContain(`current_try between 1 and ${max}`);
    expect(apply).toContain(`try_no between 1 and ${max} and ((try_no = 1) = (spend_request_id is null))`);
    expect(apply).toContain(`try_no between 2 and ${max}`);
    expect(apply).toContain(`p_try_no < 1 or p_try_no > ${max}`);
    expect(submit).toContain(`export const MAX_TRY_NO = ${max};`);
  });

  it('record_v1 takes the try number and the function sends it from the replay context', () => {
    const record = /create function mazer\.mazer_daily_record_v1\(([^)]*)\)/.exec(apply)?.[1] ?? '';
    expect([...record.matchAll(/\b(p_[a-z_]+)\b/g)].map((m) => m[1]).slice(0, 3)).toEqual(['p_user_id', 'p_day', 'p_try_no']);
    expect(submit).toContain('p_try_no: ctx.tryNo');
    expect(submit).toContain("reason: 'stale-try'");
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

  it('the rank gate (owner pick Q1) is ONE constant, on by default, with a 7 day age', () => {
    expect(apply).toContain('c_rank_gate_on constant boolean := true;');
    expect(apply).toContain("c_min_account_age constant interval := interval '7 days';");
  });
});

describe('daily maze: the server holds ONE frozen core, the client holds no maze generator', () => {
  it('imports: the entry wires supabase-js, the flow and the verdict import only the frozen core in their own folder', () => {
    expect(importsOf(entry)).toEqual(['./submit.ts', 'jsr:@supabase/supabase-js@2']);
    expect(importsOf(submit)).toEqual(['./dailyMazeCore.ts', './verify.ts']);
    expect(importsOf(verify)).toEqual(['../../../src/legacy-runtime/mazerGeneratorModes.ts', '../../../src/legacy-runtime/mazerGeneratorReplay.ts', './dailyMazeCore.ts']);
    // submit.ts and verify.ts stay runnable under vitest and node --experimental-strip-types: no Deno global.
    expect(submit).not.toMatch(/Deno\./);
    expect(verify).not.toMatch(/Deno\./);
  });

  it('no second maze generator anywhere: only the frozen server core defines one; src/ and the new proposal folder define none', () => {
    const generatorMarkers = /export const (buildDailyMaze|replayDailyMoves|solveDailyMaze)\b/;
    const owners = [...walk('supabase'), ...walk('src'), ...walk(PROPOSAL)]
      .filter((f) => /\.(ts|mjs|js)$/.test(f) && generatorMarkers.test(read(f)))
      .map((f) => f.split(sep).join('/'));
    expect(owners).toEqual(['supabase/functions/mazer-daily-submit/dailyMazeCore.ts']);
    expect(walk('src').filter((f) => /dailyMazeCore/i.test(f))).toEqual([]);
  });

  it('the function folder holds exactly the entry, the flow, the verdict, the frozen core and the README', () => {
    expect(readdirSync(FN_DIR).sort()).toEqual(['README.md', 'dailyMazeCore.ts', 'index.ts', 'submit.ts', 'verify.ts']);
  });
});

describe('daily maze: owner pick Q1, the rank account gate (SQL r4)', () => {
  it('rank eligibility needs a username, not hidden, a confirmed address and an account of at least 7 days', () => {
    expect(apply).toContain(`c_min_account_age constant interval := interval '7 days'`);
    expect(apply).toContain('u.email_confirmed_at is not null');
    expect(apply).toContain('u.created_at <= v_now - c_min_account_age');
    expect(apply).toMatch(/p\.username is not null and not p\.leaderboard_hidden/);
    expect(apply).toContain('MAZER_DAILY_PREIMAGE_MISSING_AUTH_USERS_COLUMNS');
  });

  it('the gate is applied only when the finish is stored, so a late confirmation does not reshuffle a board', () => {
    const record = apply.slice(apply.indexOf('create function mazer.mazer_daily_record_v1'));
    expect(record).toContain('c_min_account_age');
    const start = apply.slice(apply.indexOf('create function mazer.mazer_daily_start_v1'), apply.indexOf('create function mazer.mazer_daily_record_v1'));
    expect(start).not.toContain('c_min_account_age');
  });
});
