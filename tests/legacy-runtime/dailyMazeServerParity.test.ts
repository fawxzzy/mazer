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
const fn = read(`${PROPOSAL}/edge-function/mazer-daily-submit/index.ts`);
const constant = (name: string): number => {
  const match = new RegExp(`${name} constant (?:integer|interval) := (\\d+)`).exec(apply);
  if (!match) throw new Error(`apply.sql has no constant ${name}`);
  return Number(match[1]);
};

describe('daily maze: server copy parity', () => {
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
    expect(fn).toContain('auth.getUser()');
    expect(fn).toMatch(/p_user_id: userId/);
    expect(fn).not.toMatch(/body\.(userId|user_id)/);
    const imports = [...fn.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
    expect(imports.sort()).toEqual(['./dailyMazeCore.ts', 'jsr:@supabase/supabase-js@2']);
  });
});
