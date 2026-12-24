// End-to-end run of the REAL Edge Function flow (edge-function/mazer-daily-submit/submit.ts, unchanged) against the PG 17
// scratch database: the RPCs go through psql as service_role, the start through psql as authenticated with the
// request.jwt.claim.sub the auth stub reads. Started by run-evidence.mjs (section e2e) with
//   node --experimental-strip-types e2e-submit.ts --port <n> --db <scratch db> --psql <path to psql.exe>
// Scratch only: 127.0.0.1, trust auth, a cloned throwaway database. The only stand-in is getUserId (JWT verification is
// Supabase's own verify_jwt + auth.getUser, not part of this flow): 'Bearer <uuid>' means that account.
import { spawnSync } from 'node:child_process';
import { buildDailyMaze, dailyMazeFingerprint, type DailyMaze } from '../edge-function/mazer-daily-submit/dailyMazeCore.ts';
import { MAX_BODY_BYTES, handleDailySubmit, type DailySubmitDeps } from '../edge-function/mazer-daily-submit/submit.ts';

const arg = (name: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1 || !process.argv[i + 1]) throw new Error(`missing --${name}`);
  return process.argv[i + 1] as string;
};
const PORT = arg('port');
const DB = arg('db');
const PSQL = arg('psql');

const lit = (v: unknown): string => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
const sql = (role: string, text: string): string => {
  const r = spawnSync(PSQL, ['-X', '-h', '127.0.0.1', '-p', PORT, '-U', 'postgres', '-d', DB, '-v', 'ON_ERROR_STOP=1', '-q', '-A', '-t', '-f', '-'], {
    input: `set role ${role};\n${text}\n`, encoding: 'utf8', env: { ...process.env, PGCLIENTENCODING: 'UTF8' },
  });
  if (r.status !== 0) throw new Error((r.stderr || '').trim());
  return (r.stdout || '').trim().split('\n').pop() ?? '';
};

const rpcCalls: string[] = [];
const deps: DailySubmitDeps = {
  getUserId: async (authorization) => {
    const m = /^Bearer ([0-9a-f-]{36})$/.exec(authorization);
    return m ? m[1] as string : null;
  },
  rpc: async (name, args) => {
    rpcCalls.push(name);
    const named = Object.entries(args).map(([k, v]) => {
      const cast = k === 'p_user_id' ? '::uuid' : k === 'p_day' ? '::date' : k === 'p_client_ms' ? '::integer' : k === 'p_switch_lit' ? '::boolean' : '::text';
      return `${k} => ${lit(v)}${cast}`;
    }).join(', ');
    try {
      return { data: JSON.parse(sql('service_role', `select mazer.${name}(${named})::text;`)), error: null };
    } catch (error) {
      return { data: null, error };
    }
  },
  log: (line) => console.log(`  fn log: ${line}`),
};

const U = (t: string): string => `00000000-0000-0000-0000-0000000000${t}`;
const today = sql('postgres', 'select mazer.mazer_daily_today_v1();');
const start = (t: string): Record<string, unknown> => JSON.parse(sql('authenticated',
  `select set_config('request.jwt.claim.sub', ${lit(U(t))}, false) is not null; select mazer.mazer_daily_start_v1(${lit(U(t))}::uuid, ${lit(today)}::date, 1)::text;`));
const backdate = (t: string, by: string): void => { sql('postgres', `update mazer.mazer_daily_attempts set started_at = now() - interval ${lit(by)} where user_id = ${lit(U(t))} and day = ${lit(today)};`); };
const row = (t: string): string => sql('postgres', `select coalesce(status,'-')||'|'||coalesce(reject_reason,'-')||'|'||coalesce(server_ms::text,'-')||'|'||coalesce(moves::text,'-')||'|'||rank_eligible from mazer.mazer_daily_attempts where user_id = ${lit(U(t))} and day = ${lit(today)};`);

const STEPS: [string, number, number][] = [['U', 0, -1], ['D', 0, 1], ['L', -1, 0], ['R', 1, 0]];
const route = (maze: DailyMaze): string => {
  const key = (x: number, y: number): number => (y * maze.size) + x;
  const prev = new Map<number, [number, string]>([[key(maze.start.x, maze.start.y), [-1, '']]]);
  const queue: [number, number][] = [[maze.start.x, maze.start.y]];
  for (let h = 0; h < queue.length; h += 1) {
    const [x, y] = queue[h] as [number, number];
    for (const [c, dx, dy] of STEPS) {
      const nx = x + dx; const ny = y + dy;
      if (maze.grid[ny]?.[nx] !== true || prev.has(key(nx, ny))) continue;
      prev.set(key(nx, ny), [key(x, y), c]); queue.push([nx, ny]);
    }
  }
  const out: string[] = [];
  for (let at = key(maze.goal.x, maze.goal.y); at !== key(maze.start.x, maze.start.y);) { const [b, c] = prev.get(at) as [number, string]; out.push(c); at = b; }
  return out.reverse().join('');
};
const wallStep = (maze: DailyMaze): string => (STEPS.find(([, dx, dy]) => maze.grid[maze.start.y + dy]?.[maze.start.x + dx] !== true) as [string, number, number])[0];

const post = (t: string | null, body: unknown, headers: Record<string, string> = {}): Request => new Request('https://fn.example.invalid/', {
  method: 'POST',
  headers: { ...(t ? { Authorization: `Bearer ${U(t)}` } : {}), 'Content-Type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

let bad = 0;
const want = (ok: boolean, label: string, detail = ''): void => { if (!ok) bad += 1; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` - ${detail}` : ''}`); };
const call = async (label: string, req: Request): Promise<{ status: number; body: Record<string, unknown> }> => {
  rpcCalls.length = 0;
  const res = await handleDailySubmit(req, deps);
  const body = JSON.parse(await res.text()) as Record<string, unknown>;
  console.log(`## ${label}: HTTP ${res.status} ${JSON.stringify(body)} rpc=[${rpcCalls.join(',')}]`);
  return { status: res.status, body };
};

console.log(`today ${today}`);
const salt = String(start('a1').salt);
const maze = buildDailyMaze(today, salt);
const fp = dailyMazeFingerprint(maze);
const moves = route(maze);
console.log(`maze ${maze.size}x${maze.size} switch=${maze.switchTile !== null} plain route ${moves.length} moves (plainRouteMoves ${maze.plainRouteMoves})`);
want(moves.length === maze.plainRouteMoves, 'driver route is the plain shortest route');

// 1. A verified finish, timed by the database clock (started 60 s ago), then a retry answered from the stored outcome.
backdate('a1', '60 seconds');
const a = await call('A submits the plain route', post('a1', { day: today, moves, clientMs: 12_000, fingerprint: fp }));
want(a.status === 200 && a.body.status === 'finished' && Number(a.body.serverMs) >= 60_000 && Number(a.body.serverMs) < 70_000 && a.body.rankEligible === true,
  'A finished; serverMs from the DB clock (~60 s, client said 12 s); rank eligible', row('a1'));
const a2 = await call('A retries the same body', post('a1', { day: today, moves, clientMs: 12_000, fingerprint: fp }));
want(a2.status === 200 && a2.body.serverMs === a.body.serverMs && rpcCalls.join(',') === 'mazer_daily_replay_context_v1',
  'retry returns the stored outcome with ONE rpc (no rebuild, no second record)');

// 2. Client faults keep the try; a route into a wall burns it.
start('b2'); backdate('b2', '60 seconds');
const b1 = await call('B wrong fingerprint', post('b2', { day: today, moves, clientMs: 1, fingerprint: '0000000000000000' }));
want(b1.status === 422 && b1.body.tryKept === true && row('b2').startsWith('started|'), 'fingerprint mismatch: 422 tryKept, row still started', row('b2'));
const b2 = await call('B empty moves', post('b2', { day: today, moves: '', clientMs: 1, fingerprint: fp }));
want(b2.status === 422 && row('b2').startsWith('started|'), 'empty moves: 422, row still started');
const b3 = await call('B walks into a wall', post('b2', { day: today, moves: wallStep(maze), clientMs: 1, fingerprint: fp }));
want(b3.status === 200 && b3.body.status === 'rejected' && row('b2').startsWith('rejected|blocked|'), 'wall bump: recorded rejected/blocked', row('b2'));

// 3. No username: finishes, never ranked. 4. Too fast for the 40 ms floor: rejected time-implausible.
start('c3'); backdate('c3', '90 seconds');
const c = await call('C (no username) submits', post('c3', { day: today, moves, clientMs: 1, fingerprint: fp }));
want(c.status === 200 && c.body.status === 'finished' && c.body.rankEligible === false, 'no username: finished, rank_eligible false', row('c3'));
start('f6'); backdate('f6', '100 milliseconds');
const f = await call('F submits 0.1 s after the start', post('f6', { day: today, moves, clientMs: 1, fingerprint: fp }));
want(f.status === 200 && f.body.status === 'rejected' && row('f6').startsWith('rejected|time-implausible|'), `under ${moves.length} x 40 ms: rejected time-implausible`, row('f6'));

// 5. Refusals that never reach the database.
const big = await call('oversized body', post('e5', 'x'.repeat(MAX_BODY_BYTES + 1)));
want(big.status === 413 && rpcCalls.length === 0, 'body over 16 KB: 413, no rpc');
const anon = await call('no token', post(null, { day: today, moves, clientMs: 1, fingerprint: fp }));
want(anon.status === 401 && rpcCalls.length === 0, 'no token: 401, no rpc');
const none = await call('E never started', post('e5', { day: today, moves, clientMs: 1, fingerprint: fp }));
want(none.status === 409 && none.body.reason === 'no-attempt', 'no attempt: 409, nothing recorded', row('e5') || 'no row');

// 6. The public board sees A only (C has no username, B and F were rejected).
const lb = JSON.parse(sql('anon', `select mazer.mazer_daily_leaderboard_v1(${lit(today)}::date)::text;`)) as { top: { name: string }[]; finishers: number };
want(lb.finishers === 1 && lb.top.length === 1 && lb.top[0]?.name === 'Alpha', 'anon leaderboard: Alpha only', JSON.stringify(lb.top));

console.log(bad === 0 ? 'e2e PASSED' : `e2e FAILED (${bad})`);
process.exit(bad === 0 ? 0 : 1);
