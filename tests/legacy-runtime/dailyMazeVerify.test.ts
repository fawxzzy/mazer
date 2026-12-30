import { describe, expect, it } from 'vitest';

import {
  DAILY_MAZE_VERSION,
  buildDailyMaze,
  dailyMaxMoves,
  dailyMazeFingerprint,
  replayDailyMoves,
  solveDailyMaze,
  type DailyMaze,
  type DailyPoint,
} from '../../supabase/functions/mazer-daily-submit/dailyMazeCore';
import {
  CLIENT_FAULTS,
  emptyMovesFault,
  verifyDailySubmission,
} from '../../supabase/functions/mazer-daily-submit/verify';

// MAZER-CHAL-001 server lane: the PURE replay verdict of the Edge Function `mazer-daily-submit` (rules v2: keys and
// Switch wraps every day), table-driven over a full week and three salts. The generator and the replay under test are
// the client's own module (the function imports it, no copy), so these cases also prove the server verdict equals what
// a client run would see. Routes come from the solver or from an independent floor walk in this file.
const WEEK = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'];
const SALTS = ['', '0123456789abcdef', 'ffffffffffffffffffffffffffffffff'];
const STEPS: ReadonlyArray<readonly [string, number, number]> = [['U', 0, -1], ['D', 0, 1], ['L', -1, 0], ['R', 1, 0]];

// Plain floor walk (no Switch, no wrap) from `from` to `to` that never steps on `avoid`; null when none exists.
const floorWalk = (maze: DailyMaze, from: DailyPoint, to: DailyPoint, avoid: readonly DailyPoint[] = []): string | null => {
  const id = (p: DailyPoint): number => (p.y * maze.size) + p.x;
  const banned = new Set(avoid.map(id));
  const prev = new Map<number, { from: number; code: string } | null>([[id(from), null]]);
  const queue: DailyPoint[] = [from];
  for (let head = 0; head < queue.length; head += 1) {
    const p = queue[head] as DailyPoint;
    for (const [code, dx, dy] of STEPS) {
      const n = { x: p.x + dx, y: p.y + dy };
      if (maze.grid[n.y]?.[n.x] !== true || banned.has(id(n)) || prev.has(id(n))) continue;
      prev.set(id(n), { from: id(p), code });
      queue.push(n);
    }
  }
  if (!prev.has(id(to))) return null;
  let moves = '';
  for (let at = id(to); prev.get(at) !== null;) {
    const step = prev.get(at) as { from: number; code: string };
    moves = step.code + moves;
    at = step.from;
  }
  return moves;
};

const verify = (day: string, salt: string, moves: string, fingerprint?: string) => verifyDailySubmission({
  day, salt, moves, clientFingerprint: fingerprint ?? dailyMazeFingerprint(buildDailyMaze(day, salt)),
});

describe('daily verify: a finish the solver finds is verified, every day, every salt', () => {
  const rows = WEEK.flatMap((day) => SALTS.map((salt) => ({ day, salt })));
  it.each(rows)('$day salt "$salt"', ({ day, salt }) => {
    const maze = buildDailyMaze(day, salt);
    const route = solveDailyMaze(maze) as string;
    expect(route.length).toBe(maze.parMoves);
    const verdict = verify(day, salt, route);
    expect(verdict).toEqual({ kind: 'verified', fingerprint: dailyMazeFingerprint(maze), moves: route.length, switchLit: true });
    // The server verdict is the client replay's result, not a second opinion.
    expect(replayDailyMoves(maze, route)).toMatchObject({ ok: true, moves: route.length, switchLit: true });
  });

  it('a longer legal finish (the par route with a step out and back at the start) is verified too', () => {
    const maze = buildDailyMaze('2026-12-16', '0123456789abcdef');
    const par = solveDailyMaze(maze) as string;
    const open = STEPS.find(([, dx, dy]) => maze.grid[maze.start.y + dy]?.[maze.start.x + dx] === true) as readonly [string, number, number];
    const back = { U: 'D', D: 'U', L: 'R', R: 'L' }[open[0]] as string;
    const detour = open[0] + back + par;
    const verdict = verify('2026-12-16', '0123456789abcdef', detour);
    expect(verdict.kind).toBe('verified');
    if (verdict.kind === 'verified') expect(verdict.moves).toBe(par.length + 2);
  });
});

describe('daily verify: rules v2 are enforced on the server', () => {
  it('the server builds version 2 (keys and Switches every day)', () => {
    expect(DAILY_MAZE_VERSION).toBe(2);
    for (const day of WEEK) {
      const maze = buildDailyMaze(day, SALTS[1] as string);
      expect(maze.version).toBe(2);
      expect(maze.switches.length).toBeGreaterThanOrEqual(1);
      expect(maze.keys.length).toBeGreaterThanOrEqual(1);
    }
  });

  it.each(WEEK)('%s: the plain floor never reaches the goal or a key (a v1-style walk cannot win)', (day) => {
    const maze = buildDailyMaze(day, SALTS[1] as string);
    expect(floorWalk(maze, maze.start, maze.goal)).toBeNull();
    for (const key of maze.keys) expect(floorWalk(maze, maze.start, key)).toBeNull();
  });

  it.each(WEEK)('%s: stepping off the board through a wrap that is still shut is rejected as blocked', (day) => {
    const salt = SALTS[1] as string;
    const maze = buildDailyMaze(day, salt);
    const first = maze.switches[0]!;
    const mouths: DailyPoint[] = first.wrap.axis === 'horizontal'
      ? [{ x: 1, y: first.wrap.line }, { x: maze.size - 2, y: first.wrap.line }]
      : [{ x: first.wrap.line, y: 1 }, { x: first.wrap.line, y: maze.size - 2 }];
    // The start region's mouth of wrap 1 (the other mouth lies behind the cut); never walk over the Switch itself.
    const walks = mouths.map((m) => ({ m, walk: floorWalk(maze, maze.start, m, [first.tile]) })).filter((w) => w.walk !== null);
    expect(walks.length).toBe(1);
    const { m, walk } = walks[0] as { m: DailyPoint; walk: string };
    const outward = m.x === 1 && first.wrap.axis === 'horizontal' ? 'L'
      : m.x === maze.size - 2 && first.wrap.axis === 'horizontal' ? 'R'
        : m.y === 1 ? 'U' : 'D';
    const verdict = verify(day, salt, walk + outward);
    expect(verdict).toMatchObject({ kind: 'rejected', reason: 'blocked' });
  });
});

describe('daily verify: bad routes are rejected with a stored reason (the try is used)', () => {
  const day = '2026-12-17';
  const salt = '0123456789abcdef';
  const maze = buildDailyMaze(day, salt);
  const par = solveDailyMaze(maze) as string;
  const cases: Array<{ name: string; moves: string; reason: string }> = [
    { name: 'the par route cut one move short', moves: par.slice(0, -1), reason: 'not-finished' },
    { name: 'a move after the finish', moves: `${par}U`, reason: 'moves-after-goal' },
    { name: 'an unknown code mid-route', moves: `${par.slice(0, 3)}X${par.slice(4)}`, reason: 'bad-move' },
    { name: 'lower-case codes', moves: par.toLowerCase(), reason: 'bad-move' },
    { name: 'a space in the list', moves: ` ${par}`, reason: 'bad-move' },
    { name: 'a list over the size cap', moves: 'U'.repeat(dailyMaxMoves(maze.size) + 1), reason: 'too-long' },
    { name: 'the first step into a wall', moves: STEPS.map(([c]) => c).find((c) => replayDailyMoves(maze, c).ok === false && (replayDailyMoves(maze, c) as { reason: string }).reason === 'blocked') as string, reason: 'blocked' },
    { name: 'a list that wanders and never finishes', moves: par.slice(0, 5), reason: 'not-finished' },
  ];
  it.each(cases)('$name -> $reason', ({ moves, reason }) => {
    expect(moves.length).toBeGreaterThan(0);
    const verdict = verify(day, salt, moves);
    expect(verdict).toEqual({ kind: 'rejected', fingerprint: dailyMazeFingerprint(maze), reason });
  });

  it('a list at exactly the size cap is judged by its steps, not rejected as too long', () => {
    const verdict = verify(day, salt, 'U'.repeat(dailyMaxMoves(maze.size)));
    expect(verdict.kind).toBe('rejected');
    if (verdict.kind === 'rejected') expect(verdict.reason).not.toBe('too-long');
  });
});

describe('daily verify: client faults are never recorded', () => {
  it('only an empty list and a fingerprint mismatch are client faults; every route failure is a recorded rejection', () => {
    expect(CLIENT_FAULTS).toEqual(['empty', 'fingerprint']);
  });

  it('an empty move list is a client fault and needs no maze (no fingerprint)', () => {
    expect(emptyMovesFault('')).toEqual({ kind: 'client-fault', fingerprint: null, reason: 'empty' });
    expect(emptyMovesFault('R')).toBeNull();
    expect(verify('2026-12-14', '', '')).toEqual({ kind: 'client-fault', fingerprint: null, reason: 'empty' });
  });

  it('a fingerprint from another salt, another day or another rules version is a client fault, even with a perfect route', () => {
    const day = '2026-12-18';
    const salt = '0123456789abcdef';
    const route = solveDailyMaze(buildDailyMaze(day, salt)) as string;
    const wrong = [
      dailyMazeFingerprint(buildDailyMaze(day, '')), // the unsalted maze (someone solved the day before their try)
      dailyMazeFingerprint(buildDailyMaze(day, 'fedcba9876543210')),
      dailyMazeFingerprint(buildDailyMaze('2026-12-19', salt)),
      'ffffffffffffffff',
    ];
    for (const fingerprint of wrong) {
      expect(verify(day, salt, route, fingerprint)).toMatchObject({ kind: 'client-fault', reason: 'fingerprint' });
    }
  });

  it('the unsalted par route does not finish the salted day (a pre-solved maze is useless)', () => {
    for (const day of WEEK) {
      const salted = buildDailyMaze(day, SALTS[1] as string);
      const pre = solveDailyMaze(buildDailyMaze(day, '')) as string;
      if (pre === solveDailyMaze(salted)) continue; // a collision of two different mazes is possible in principle, never expected
      const verdict = verify(day, SALTS[1] as string, pre);
      expect(verdict.kind === 'verified').toBe(false);
    }
  });
});

describe('daily verify: determinism', () => {
  it('the same input always gives the same verdict, and the fingerprint is the shared core fingerprint', () => {
    for (const day of WEEK) {
      const route = solveDailyMaze(buildDailyMaze(day, SALTS[2] as string)) as string;
      const a = verify(day, SALTS[2] as string, route);
      const b = verify(day, SALTS[2] as string, route);
      expect(a).toEqual(b);
      expect(a).toMatchObject({ kind: 'verified', fingerprint: dailyMazeFingerprint(buildDailyMaze(day, SALTS[2] as string)) });
    }
  });

  it('a week of salted days builds well inside an Edge Function CPU budget', () => {
    const started = performance.now();
    for (const day of WEEK) verify(day, SALTS[1] as string, solveDailyMaze(buildDailyMaze(day, SALTS[1] as string)) as string);
    // Build + solve + verify seven days (the solver is test-side only); the server does ONE build + replay per request.
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
