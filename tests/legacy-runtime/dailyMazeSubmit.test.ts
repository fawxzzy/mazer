import { describe, expect, it } from 'vitest';

import * as client from '../../src/legacy-runtime/dailyMazeCore';
import { dailyBestMoves, dailyDetourMoves } from '../../src/ui/daily/dailyLabModel';
import * as server from '../../docs/ops/sql-proposals/mazer-daily-maze-20261218/edge-function/mazer-daily-submit/dailyMazeCore';
import {
  MAX_BODY_BYTES,
  handleDailySubmit,
  type DailyRpcName,
  type DailySubmitDeps,
} from '../../docs/ops/sql-proposals/mazer-daily-maze-20261218/edge-function/mazer-daily-submit/submit';

// MAZER-CHAL-001 PR 2 (review fixes 2026-12-19): the Edge Function's REAL request flow (submit.ts, the code index.ts
// hands every request to) driven with routes the client produces (the lab's par and detour routes on a salted maze,
// i.e. what the daily screen submits). The database is faked here; the same flow against PG 17 is
// scratch-test/run-evidence.mjs (run-pg17-e2e.txt).
//
// Rules v2 (2026-12-19): submit.ts runs the SERVER copy of the core. Until the SQL lane copies the v2 core into the
// function folder (dailyMazeServerParity.test.ts pins that pending state), the client's routes are for another maze,
// so the client-route block runs only once both copies carry the same version; meanwhile the server flow keeps an
// accept path on its own (v1) maze. Every other test builds with the server copy, the one submit.ts really uses.
const synced = server.DAILY_MAZE_VERSION === client.DAILY_MAZE_VERSION;
const { buildDailyMaze, dailyMazeFingerprint } = server;
const USER = '00000000-0000-0000-0000-0000000000a1';
const SALT = '0123456789abcdef';
const DAYS = ['2026-12-14', '2026-12-17', '2026-12-20']; // Monday, Thursday and Sunday

interface Call { name: DailyRpcName; args: Record<string, unknown> }

const fakeDeps = (context: Record<string, unknown>, calls: Call[] = []): DailySubmitDeps => ({
  getUserId: async (authorization) => (authorization === 'Bearer good' ? USER : null),
  rpc: async (name, args) => {
    calls.push({ name, args });
    if (name === 'mazer_daily_replay_context_v1') return { data: context, error: null };
    return { data: { ok: true, status: args.p_verdict === 'verified' ? 'finished' : 'rejected', rejectReason: args.p_reject_reason }, error: null };
  },
});

const started = { found: true, status: 'started', mazeVersion: server.DAILY_MAZE_VERSION, salt: SALT };

// Plain floor BFS from start to goal on the server copy's maze (a v1 maze always has a plain route).
const plainRoute = (maze: { size: number; grid: boolean[][]; start: { x: number; y: number }; goal: { x: number; y: number } }): string => {
  const key = (x: number, y: number): number => (y * maze.size) + x;
  const prev = new Map<number, [number, string]>([[key(maze.start.x, maze.start.y), [-1, '']]]);
  const queue = [maze.start];
  for (let head = 0; head < queue.length; head += 1) {
    const p = queue[head]!;
    for (const [code, dx, dy] of [['U', 0, -1], ['D', 0, 1], ['L', -1, 0], ['R', 1, 0]] as const) {
      if (maze.grid[p.y + dy]?.[p.x + dx] !== true || prev.has(key(p.x + dx, p.y + dy))) continue;
      prev.set(key(p.x + dx, p.y + dy), [key(p.x, p.y), code]);
      queue.push({ x: p.x + dx, y: p.y + dy });
    }
  }
  let moves = '';
  for (let at = key(maze.goal.x, maze.goal.y); at !== key(maze.start.x, maze.start.y);) {
    const [back, code] = prev.get(at)!;
    moves = code + moves;
    at = back;
  }
  return moves;
};

describe.runIf(!synced)('daily submit: pending v2 sync, the server flow still accepts a finish on its own maze', () => {
  for (const day of DAYS) {
    it(`${day} plain route on the server copy's v${server.DAILY_MAZE_VERSION} maze is recorded as verified`, async () => {
      const maze = buildDailyMaze(day, SALT);
      const moves = plainRoute(maze);
      expect(server.replayDailyMoves(maze, moves).ok).toBe(true);
      const calls: Call[] = [];
      const res = await handleDailySubmit(post(submitBody(day, moves)), fakeDeps(started, calls));
      expect(res.status).toBe(200);
      expect(calls[1]!.args).toMatchObject({ p_user_id: USER, p_day: day, p_verdict: 'verified', p_move_list: moves, p_reject_reason: null });
    });
  }

  it('a v2 client route is answered 422 fingerprint (try kept) until the server copy is synced', async () => {
    const day = DAYS[2]!;
    const v2 = client.buildDailyMaze(day, SALT);
    const calls: Call[] = [];
    const res = await handleDailySubmit(post(submitBody(day, dailyBestMoves(v2), client.dailyMazeFingerprint(v2))), fakeDeps(started, calls));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ reason: 'fingerprint', tryKept: true });
  });
});

const post = (body: unknown, headers: Record<string, string> = {}): Request => new Request('https://fn.example.invalid/', {
  method: 'POST',
  headers: { Authorization: 'Bearer good', 'Content-Type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const submitBody = (day: string, moves: string, fingerprint?: string) => ({
  day,
  moves,
  clientMs: 23_456,
  fingerprint: fingerprint ?? dailyMazeFingerprint(buildDailyMaze(day, SALT)),
});

describe.runIf(synced)('daily submit: the server replay accepts the routes the client produces', () => {
  for (const day of DAYS) {
    const maze = client.buildDailyMaze(day, SALT);
    const fingerprint = client.dailyMazeFingerprint(maze);
    const routes = { par: dailyBestMoves(maze), detour: dailyDetourMoves(maze, 40) };
    for (const [label, moves] of Object.entries(routes)) {
      it(`${day} ${label} route (${moves.length} moves) is recorded as verified`, async () => {
        const calls: Call[] = [];
        const res = await handleDailySubmit(post(submitBody(day, moves, fingerprint)), fakeDeps(started, calls));
        expect(res.status).toBe(200);
        expect(calls.map((c) => c.name)).toEqual(['mazer_daily_replay_context_v1', 'mazer_daily_record_v1']);
        const record = calls[1]!.args;
        expect(record).toMatchObject({ p_user_id: USER, p_day: day, p_verdict: 'verified', p_move_list: moves, p_reject_reason: null });
        expect(record.p_maze_fingerprint).toBe(fingerprint);
        // Rules v2: every par and detour route lights a Switch.
        expect(record.p_switch_lit).toBe(true);
      });
    }
  }
});

describe('daily submit: a bad route burns the try', () => {
  it('a route through a wall is recorded as rejected (the try is used)', async () => {
    const calls: Call[] = [];
    const day = DAYS[0]!;
    const maze = buildDailyMaze(day, SALT);
    const wall = ['U', 'D', 'L', 'R'].find((m) => !plainRoute(maze).startsWith(m)) ?? 'U';
    const res = await handleDailySubmit(post(submitBody(day, wall.repeat(maze.size))), fakeDeps(started, calls));
    expect(res.status).toBe(200);
    expect(calls[1]!.args).toMatchObject({ p_verdict: 'rejected', p_move_list: null });
    expect(['blocked', 'not-finished']).toContain(calls[1]!.args.p_reject_reason);
  });
});

describe('daily submit: client faults do not burn the try', () => {
  it('a fingerprint mismatch (the client built another maze) answers 422 and records nothing', async () => {
    const calls: Call[] = [];
    const day = DAYS[1]!;
    const res = await handleDailySubmit(post(submitBody(day, 'RRRR', 'ffffffffffffffff')), fakeDeps(started, calls));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ ok: false, reason: 'fingerprint', tryKept: true });
    expect(calls.map((c) => c.name)).toEqual(['mazer_daily_replay_context_v1']);
  });

  it('an empty move list answers 422 and records nothing', async () => {
    const calls: Call[] = [];
    const res = await handleDailySubmit(post(submitBody(DAYS[0]!, '')), fakeDeps(started, calls));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ reason: 'empty', tryKept: true });
    expect(calls.map((c) => c.name)).toEqual(['mazer_daily_replay_context_v1']);
  });
});

describe('daily submit: cheap checks first', () => {
  it('a try that already has a verdict is answered from the stored outcome without rebuilding the maze', async () => {
    const calls: Call[] = [];
    const outcome = { ok: true, status: 'finished', serverMs: 30_000, moves: 15, streak: 2 };
    // No salt and a wrong version: any maze rebuild would answer 500 'server-version', so a 200 proves it was skipped.
    const res = await handleDailySubmit(post(submitBody(DAYS[0]!, 'RRRR')),
      fakeDeps({ found: true, status: 'finished', mazeVersion: 99, salt: null, outcome }, calls));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(outcome);
    expect(calls.map((c) => c.name)).toEqual(['mazer_daily_replay_context_v1']);
  });

  it('caps the body at 16 KB counted in BYTES, not UTF-16 units', async () => {
    // 9000 x 'é' = 9000 UTF-16 units (under the old text.length check) but 18000 bytes.
    const wide = JSON.stringify({ ...submitBody(DAYS[0]!, 'RRRR'), pad: 'é'.repeat(9_000) });
    expect(wide.length).toBeLessThan(MAX_BODY_BYTES);
    const calls: Call[] = [];
    const res = await handleDailySubmit(post(wide), fakeDeps(started, calls));
    expect(res.status).toBe(413);
    expect(calls).toEqual([]);
  });

  it('refuses a declared Content-Length over the cap before reading, and a streamed body that passes it', async () => {
    const declared = new Request('https://fn.example.invalid/', {
      method: 'POST', headers: { Authorization: 'Bearer good', 'Content-Length': String(MAX_BODY_BYTES + 1) }, body: '{}',
    });
    expect((await handleDailySubmit(declared, fakeDeps(started))).status).toBe(413);
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 100) { controller.close(); return; }
        controller.enqueue(new Uint8Array(1_024).fill(0x20));
      },
    });
    const streamed = new Request('https://fn.example.invalid/', {
      method: 'POST', headers: { Authorization: 'Bearer good' }, body: stream, duplex: 'half',
    } as RequestInit);
    expect((await handleDailySubmit(streamed, fakeDeps(started))).status).toBe(413);
    expect(pulled).toBeLessThan(30); // cut off after ~17 KB, never drained to 100 KB
  });

  it('auth, method and body shape', async () => {
    const noAuth = new Request('https://fn.example.invalid/', { method: 'POST', body: JSON.stringify(submitBody(DAYS[0]!, 'R')) });
    expect((await handleDailySubmit(noAuth, fakeDeps(started))).status).toBe(401);
    expect((await handleDailySubmit(new Request('https://fn.example.invalid/', { method: 'GET' }), fakeDeps(started))).status).toBe(405);
    expect((await handleDailySubmit(post('{"day":"2026-02-30"}'), fakeDeps(started))).status).toBe(400);
    const notUtf8 = new Request('https://fn.example.invalid/', {
      method: 'POST', headers: { Authorization: 'Bearer good' }, body: new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]),
    });
    expect((await handleDailySubmit(notUtf8, fakeDeps(started))).status).toBe(400);
    expect((await handleDailySubmit(post(submitBody(DAYS[0]!, 'R')), fakeDeps({ found: false }))).status).toBe(409);
  });
});
