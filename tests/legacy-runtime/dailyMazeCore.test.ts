import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DAILY_KEYS_BY_WEEKDAY,
  DAILY_MAX_ATTEMPTS,
  DAILY_MAZE_VERSION,
  DAILY_MIN_MS_PER_MOVE,
  DAILY_SIZE_BY_WEEKDAY,
  DAILY_SWITCHES_BY_WEEKDAY,
  DAILY_SWITCH_MIN_MOUTH_DISTANCE,
  buildDailyMaze,
  compareDailyResults,
  dailyDateKeyForInstant,
  dailyKeyCountForDate,
  dailyMaxMoves,
  dailyMazeFingerprint,
  dailySeedForDate,
  dailyStep,
  dailySwitchCountForDate,
  dailyWeekday,
  isPlausibleDailyTime,
  isValidDailySalt,
  isValidDailyDateKey,
  replayDailyMoves,
  solveDailyMaze,
  type DailyMaze,
  type DailyPoint,
  type DailySwitch
} from '../../supabase/functions/mazer-daily-submit/dailyMazeCore';

// ------------------------------------------------------------ independent checkers (not the module's own code)

const MOVES: ReadonlyArray<[string, number, number]> = [['U', 0, -1], ['D', 0, 1], ['L', -1, 0], ['R', 1, 0]];
const BACK: Record<string, string> = { U: 'D', D: 'U', L: 'R', R: 'L' };

const onWrapBorder = (s: DailySwitch, size: number, x: number, y: number): boolean => (
  s.wrap.axis === 'horizontal'
    ? y === s.wrap.line && (x === 0 || x === size - 1)
    : x === s.wrap.line && (y === 0 || y === size - 1)
);

// The in-board tiles next to a wrap's two border tiles.
const mouthsOf = (s: DailySwitch, size: number): [DailyPoint, DailyPoint] => (
  s.wrap.axis === 'horizontal'
    ? [{ x: 1, y: s.wrap.line }, { x: size - 2, y: s.wrap.line }]
    : [{ x: s.wrap.line, y: 1 }, { x: s.wrap.line, y: size - 2 }]
);

// Plain BFS (no lighting, no keys) with a FIXED set of open wraps; returns distance per tile (-1 = unreachable).
const reach = (maze: DailyMaze, from: DailyPoint, openWraps: readonly number[]): number[] => {
  const { size, grid, switches } = maze;
  const dist = new Array<number>(size * size).fill(-1);
  dist[(from.y * size) + from.x] = 0;
  const queue: DailyPoint[] = [from];
  for (let head = 0; head < queue.length; head += 1) {
    const at = queue[head] as DailyPoint;
    for (const [, dx, dy] of MOVES) {
      const nx = (at.x + dx + size) % size;
      const ny = (at.y + dy + size) % size;
      const open = grid[ny]?.[nx] === true || openWraps.some((i) => onWrapBorder(switches[i] as DailySwitch, size, nx, ny));
      if (!open || dist[(ny * size) + nx] !== -1) continue;
      dist[(ny * size) + nx] = (dist[(at.y * size) + at.x] as number) + 1;
      queue.push({ x: nx, y: ny });
    }
  }
  return dist;
};

const at = (dist: number[], maze: DailyMaze, p: DailyPoint): number => dist[(p.y * maze.size) + p.x] as number;

// Plain floor route (no wraps) from a to b as a move string; null when there is none.
const floorRoute = (maze: DailyMaze, a: DailyPoint, b: DailyPoint): string | null => {
  const toB = reach(maze, b, []);
  if (at(toB, maze, a) < 0) return null;
  let moves = '';
  let p = a;
  while (p.x !== b.x || p.y !== b.y) {
    const step = MOVES.find(([, dx, dy]) => maze.grid[p.y + dy]?.[p.x + dx] === true && at(toB, maze, { x: p.x + dx, y: p.y + dy }) === at(toB, maze, p) - 1);
    const [code, dx, dy] = step as [string, number, number];
    moves += code;
    p = { x: p.x + dx, y: p.y + dy };
  }
  return moves;
};

// Full-rule shortest finish length (Switch lights on entry, keys on entry, goal needs every key); `banned` Switches can
// never be lit. Returns -1 when the maze cannot be finished.
const solveLength = (maze: DailyMaze, banned: number | null = null): number => {
  const { size, grid, switches, keys, start, goal } = maze;
  const tiles = size * size;
  const sBits = switches.length;
  const allKeys = (1 << keys.length) - 1;
  const seen = new Uint8Array(tiles << (sBits + keys.length));
  const encode = (tile: number, lit: number, held: number): number => (((held << sBits) | lit) * tiles) + tile;
  let frontier: Array<[number, number, number]> = [[(start.y * size) + start.x, 0, 0]];
  seen[encode((start.y * size) + start.x, 0, 0)] = 1;
  for (let depth = 1; frontier.length > 0; depth += 1) {
    const next: Array<[number, number, number]> = [];
    for (const [tile, lit, held] of frontier) {
      const x = tile % size;
      const y = Math.floor(tile / size);
      for (const [, dx, dy] of MOVES) {
        const nx = (x + dx + size) % size;
        const ny = (y + dy + size) % size;
        const open = grid[ny]?.[nx] === true || switches.some((s, i) => ((lit >> i) & 1) === 1 && onWrapBorder(s, size, nx, ny));
        if (!open) continue;
        let nLit = lit;
        switches.forEach((s, i) => { if (i !== banned && s.tile.x === nx && s.tile.y === ny) nLit |= 1 << i; });
        let nHeld = held;
        keys.forEach((k, i) => { if (k.x === nx && k.y === ny) nHeld |= 1 << i; });
        if (nx === goal.x && ny === goal.y && nHeld === allKeys) return depth;
        const code = encode((ny * size) + nx, nLit, nHeld);
        if (seen[code] === 1) continue;
        seen[code] = 1;
        next.push([(ny * size) + nx, nLit, nHeld]);
      }
    }
    frontier = next;
  }
  return -1;
};

const dateKeys = (from: string, days: number): string[] => {
  const startMs = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => dailyDateKeyForInstant(startMs + (i * 86_400_000)));
};

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] as number;

// ------------------------------------------------------------ tests

describe('daily maze: dates and seeds', () => {
  it('maps instants to the UTC date and resets at 00:00 UTC', () => {
    expect(dailyDateKeyForInstant(Date.parse('2026-12-18T23:59:59.999Z'))).toBe('2026-12-18');
    expect(dailyDateKeyForInstant(Date.parse('2026-12-19T00:00:00.000Z'))).toBe('2026-12-19');
    // A US evening is already the next UTC day: one maze for everyone at the same instant.
    expect(dailyDateKeyForInstant(Date.parse('2026-12-18T20:30:00-05:00'))).toBe('2026-12-19');
  });

  it('accepts only real calendar dates', () => {
    expect(isValidDailyDateKey('2026-12-18')).toBe(true);
    expect(isValidDailyDateKey('2028-02-29')).toBe(true);
    for (const bad of ['2026-02-30', '2026-13-01', '2026-1-01', '26-12-18', '2026-12-18T00:00', '', '1999-12-31']) {
      expect(isValidDailyDateKey(bad), bad).toBe(false);
    }
    expect(() => buildDailyMaze('2026-02-30')).toThrow();
  });

  it('ramps size, Switches and keys from Monday to Sunday; every day has at least one Switch and one key per gated region', () => {
    // 2026-12-14 is a Monday.
    const week = dateKeys('2026-12-14', 7);
    expect(week.map(dailyWeekday)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(week.map((key) => buildDailyMaze(key).size)).toEqual([...DAILY_SIZE_BY_WEEKDAY]);
    expect(DAILY_SIZE_BY_WEEKDAY[0]).toBe(15);
    expect(DAILY_SIZE_BY_WEEKDAY[6]).toBe(25);
    expect(week.map(dailySwitchCountForDate)).toEqual([...DAILY_SWITCHES_BY_WEEKDAY]);
    expect(week.map(dailyKeyCountForDate)).toEqual([...DAILY_KEYS_BY_WEEKDAY]);
    for (let day = 0; day < 7; day += 1) {
      expect(DAILY_SWITCHES_BY_WEEKDAY[day]).toBeGreaterThanOrEqual(1);
      expect(DAILY_KEYS_BY_WEEKDAY[day]).toBeGreaterThanOrEqual(DAILY_SWITCHES_BY_WEEKDAY[day] as number);
      if (day > 0) {
        expect(DAILY_SIZE_BY_WEEKDAY[day]).toBeGreaterThanOrEqual(DAILY_SIZE_BY_WEEKDAY[day - 1] as number);
        expect(DAILY_SWITCHES_BY_WEEKDAY[day]).toBeGreaterThanOrEqual(DAILY_SWITCHES_BY_WEEKDAY[day - 1] as number);
        expect(DAILY_KEYS_BY_WEEKDAY[day]).toBeGreaterThanOrEqual(DAILY_KEYS_BY_WEEKDAY[day - 1] as number);
      }
    }
    expect(DAILY_SWITCHES_BY_WEEKDAY[6]).toBeGreaterThan(DAILY_SWITCHES_BY_WEEKDAY[0] as number);
    expect(DAILY_KEYS_BY_WEEKDAY[6]).toBeGreaterThan(DAILY_KEYS_BY_WEEKDAY[0] as number);
  });

  it('gives each day its own seed and the same seed every time', () => {
    const keys = dateKeys('2026-01-01', 366);
    const seeds = keys.map((key) => dailySeedForDate(key));
    expect(new Set(seeds).size).toBe(keys.length);
    expect(keys.map((key) => dailySeedForDate(key))).toEqual(seeds);
  });

  it('salts the day: a server salt gives a different maze, the same salt the same maze', () => {
    const plain = dailyMazeFingerprint(buildDailyMaze('2026-12-20'));
    const salted = dailyMazeFingerprint(buildDailyMaze('2026-12-20', '9f2c41ab'));
    expect(salted).not.toBe(plain);
    expect(dailyMazeFingerprint(buildDailyMaze('2026-12-20', '9f2c41ab'))).toBe(salted);
    expect(buildDailyMaze('2026-12-20', '9f2c41ab').salt).toBe('9f2c41ab');
    expect(dailySeedForDate('2026-12-20', '')).toBe(dailySeedForDate('2026-12-20'));
    for (const bad of ['XYZ', '9F2C', 'a'.repeat(65), ' ']) {
      expect(isValidDailySalt(bad), bad).toBe(false);
      expect(() => buildDailyMaze('2026-12-20', bad)).toThrow();
    }
  });
});

describe('daily maze: generation', () => {
  // Golden fingerprints: a change here re-rolls every player's daily maze and splits client from server.
  // Only change them together with DAILY_MAZE_VERSION (which re-keys the seed) and the server copy.
  it('builds the pinned maze for pinned dates', () => {
    expect(DAILY_MAZE_VERSION).toBe(2);
    const golden = Object.fromEntries(['2026-12-14', '2026-12-17', '2026-12-20', '2027-02-28'].map((key) => [key, dailyMazeFingerprint(buildDailyMaze(key))]));
    expect(golden).toMatchInlineSnapshot(`
      {
        "2026-12-14": "3844f27e90819dcf",
        "2026-12-17": "4fc7bc972c424a2a",
        "2026-12-20": "af335ea05821e951",
        "2027-02-28": "028a9b5883e84d69",
      }
    `);
  });

  it('is a closed, bordered maze with start, goal, Switches and keys on distinct floor tiles', () => {
    for (const key of dateKeys('2026-12-14', 14)) {
      const a = buildDailyMaze(key);
      expect(a.grid).toHaveLength(a.size);
      for (let i = 0; i < a.size; i += 1) {
        expect(a.grid[0]?.[i]).toBe(false);
        expect(a.grid[a.size - 1]?.[i]).toBe(false);
        expect(a.grid[i]?.[0]).toBe(false);
        expect(a.grid[i]?.[a.size - 1]).toBe(false);
      }
      const points = [a.start, a.goal, ...a.switches.map((s) => s.tile), ...a.keys];
      for (const p of points) expect(a.grid[p.y]?.[p.x], key).toBe(true);
      expect(new Set(points.map((p) => `${p.x},${p.y}`)).size, key).toBe(points.length);
      for (const s of a.switches) {
        expect(s.wrap.line % 2, key).toBe(1);
        expect(s.wrap.line, key).toBeGreaterThanOrEqual(3);
        expect(s.wrap.line, key).toBeLessThanOrEqual(a.size - 4);
        for (const m of mouthsOf(s, a.size)) expect(a.grid[m.y]?.[m.x], key).toBe(true);
      }
      expect(new Set(a.switches.map((s) => `${s.wrap.axis}${s.wrap.line}`)).size, key).toBe(a.switches.length);
    }
  });

  // The rules v2 proof, over 2000 consecutive days (every weekday about 285 times), each maze checked by the
  // independent checkers above, never by the module's own solver alone:
  // (a) solvable, par = the shortest full-rule finish;
  // (b) with every Switch ignored (no wraps), neither the goal nor any key can be reached from the start;
  // (c) each Switch's wrap is needed: ban one Switch and the maze cannot be finished; the chain holds region by region;
  // (d) at least one key and one Switch, counts as the weekday table says;
  // (e) the same date builds the same maze (fingerprint), and the module's solver replays.
  it('keeps rules v2 (a-e) on 2000 consecutive days', () => {
    const days = dateKeys('2026-12-14', 2000);
    const parByWeekday: number[][] = [[], [], [], [], [], [], []];
    let maxAttempt = 0;
    for (const key of days) {
      const maze = buildDailyMaze(key);
      const { size, start, goal, switches, keys } = maze;
      // (d)
      expect(switches.length, key).toBe(dailySwitchCountForDate(key));
      expect(keys.length, key).toBe(dailyKeyCountForDate(key));
      expect(switches.length, key).toBeGreaterThanOrEqual(1);
      expect(keys.length, key).toBeGreaterThanOrEqual(1);
      // (b) every wrap shut
      const shut = reach(maze, start, []);
      expect(at(shut, maze, goal), `${key} goal reachable without a wrap`).toBe(-1);
      for (const k of keys) expect(at(shut, maze, k), `${key} key reachable without a wrap`).toBe(-1);
      // (c) chain: Switch i is reachable with wraps 0..i-1 open, never needs wrap i or later; wrap i's far mouth only
      // through wrap i; the goal needs every wrap.
      for (let i = 0; i < switches.length; i += 1) {
        const before = reach(maze, start, Array.from({ length: i }, (_, j) => j));
        const s = switches[i] as DailySwitch;
        expect(at(before, maze, s.tile), `${key} switch ${i} not reachable through earlier wraps`).toBeGreaterThanOrEqual(0);
        const [m1, m2] = mouthsOf(s, size);
        expect((at(before, maze, m1) >= 0) !== (at(before, maze, m2) >= 0), `${key} wrap ${i} does not bridge a cut`).toBe(true);
        const near = at(before, maze, m1) >= 0 ? m1 : m2;
        const fromSwitch = reach(maze, s.tile, []);
        expect(at(fromSwitch, maze, near), `${key} switch ${i} too close to its mouth`).toBeGreaterThanOrEqual(DAILY_SWITCH_MIN_MOUTH_DISTANCE);
        expect(solveLength(maze, i), `${key} finishes with switch ${i} never lit`).toBe(-1);
      }
      const allButLast = reach(maze, start, Array.from({ length: switches.length - 1 }, (_, j) => j));
      expect(at(allButLast, maze, goal), `${key} goal before the last wrap`).toBe(-1);
      // (a)
      const par = solveLength(maze);
      expect(par, `${key} unsolvable`).toBeGreaterThan(0);
      expect(maze.parMoves, key).toBe(par);
      const route = solveDailyMaze(maze) as string;
      expect(route.length, key).toBe(par);
      expect(replayDailyMoves(maze, route), key).toMatchObject({ ok: true, moves: par, switchLit: true });
      // (e)
      expect(dailyMazeFingerprint(buildDailyMaze(key)), key).toBe(dailyMazeFingerprint(maze));
      maxAttempt = Math.max(maxAttempt, maze.attempt);
      parByWeekday[maze.weekday]?.push(par);
    }
    expect(maxAttempt).toBeLessThan(DAILY_MAX_ATTEMPTS);
    // Difficulty ramp: the median par rises across the week (Thursday and Friday share a size).
    const medians = parByWeekday.map(median);
    expect(medians[6], medians.join(',')).toBeGreaterThan((medians[0] as number) * 1.5);
    for (let day = 1; day < 7; day += 1) {
      expect(medians[day], `weekday ${day}: ${medians.join(',')}`).toBeGreaterThanOrEqual((medians[day - 1] as number) * 0.85);
    }
  }, 600_000);
});

describe('daily maze: replay verifier', () => {
  const maze = buildDailyMaze('2026-12-20'); // a Sunday: 3 Switches, 3 keys
  const par = solveDailyMaze(maze) as string;

  it('accepts the par route and records when the first Switch was lit', () => {
    const route: DailyPoint[] = [maze.start];
    for (const code of par) {
      const last = route[route.length - 1] as DailyPoint;
      route.push(dailyStep(maze.size, last.x, last.y, code) as DailyPoint);
    }
    const firstLit = route.findIndex((p, i) => i > 0 && maze.switches.some((s) => s.tile.x === p.x && s.tile.y === p.y));
    expect(maze.switches).toHaveLength(3);
    expect(maze.keys).toHaveLength(3);
    expect(replayDailyMoves(maze, par)).toEqual({ ok: true, moves: maze.parMoves, switchLit: true, switchLitAtMove: firstLit });
  });

  it('accepts a longer legal route (wandering is allowed, it just scores worse)', () => {
    const first = par[0] as string;
    expect(replayDailyMoves(maze, `${first}${BACK[first]}${par}`)).toMatchObject({ ok: true, moves: par.length + 2 });
  });

  it('keeps a wrap shut until its Switch is lit, then carries the step across the board', () => {
    const s = maze.switches[0] as DailySwitch;
    const [m1, m2] = mouthsOf(s, maze.size);
    const near = at(reach(maze, maze.start, []), maze, m1) >= 0 ? m1 : m2;
    const far = near === m1 ? m2 : m1;
    const out = s.wrap.axis === 'horizontal' ? (near.x === 1 ? 'L' : 'R') : (near.y === 1 ? 'U' : 'D');
    // At the mouth without the Switch: the border tile is a wall.
    expect(replayDailyMoves({ ...maze, start: near }, out)).toEqual({ ok: false, reason: 'blocked', index: 0 });
    // Light the Switch, walk to the mouth, step out, across and in at the far mouth (3 steps the same way).
    const toSwitch = floorRoute(maze, maze.start, s.tile) as string;
    const toMouth = floorRoute(maze, s.tile, near) as string;
    const result = replayDailyMoves({ ...maze, goal: far, keys: [] }, `${toSwitch}${toMouth}${out}${out}${out}`);
    expect(result).toEqual({ ok: true, moves: toSwitch.length + toMouth.length + 3, switchLit: true, switchLitAtMove: toSwitch.length });
  });

  it('does not finish on the goal without every key', () => {
    // One more key on an unreachable wall tile: the par route ends on the goal still missing it.
    expect(replayDailyMoves({ ...maze, keys: [...maze.keys, { x: 0, y: 0 }] }, par)).toEqual({ ok: false, reason: 'not-finished', index: par.length });
    // Light every Switch and collect all but the last key, then walk straight to the goal: standing on it does not finish.
    const short = solveDailyMaze({ ...maze, keys: maze.keys.slice(0, -1) }) as string;
    expect(short.length).toBeLessThan(par.length);
    expect(replayDailyMoves(maze, short)).toEqual({ ok: false, reason: 'not-finished', index: short.length });
  });

  it('rejects walls, bad codes, unfinished runs, moves after the goal, empty and oversized lists', () => {
    const wallMove = MOVES.find(([, dx, dy]) => maze.grid[maze.start.y + dy]?.[maze.start.x + dx] !== true)?.[0] as string;
    expect(replayDailyMoves(maze, wallMove + par)).toEqual({ ok: false, reason: 'blocked', index: 0 });
    expect(replayDailyMoves(maze, `${par.slice(0, 3)}X${par.slice(3)}`)).toEqual({ ok: false, reason: 'bad-move', index: 3 });
    expect(replayDailyMoves(maze, par.slice(0, -1))).toMatchObject({ ok: false, reason: 'not-finished' });
    const last = par[par.length - 1] as string;
    expect(replayDailyMoves(maze, `${par}${BACK[last]}`)).toMatchObject({ ok: false, reason: 'moves-after-goal' });
    expect(replayDailyMoves(maze, '')).toMatchObject({ ok: false, reason: 'empty' });
    expect(replayDailyMoves(maze, 'U'.repeat(dailyMaxMoves(maze.size) + 1))).toMatchObject({ ok: false, reason: 'too-long' });
  });

  it('rejects a tampered maze shape', () => {
    expect(replayDailyMoves({ ...maze, grid: maze.grid.slice(1) }, 'R')).toMatchObject({ ok: false, reason: 'bad-maze' });
    expect(replayDailyMoves({ ...maze, switches: null } as unknown as DailyMaze, 'R')).toMatchObject({ ok: false, reason: 'bad-maze' });
    expect(replayDailyMoves({ ...maze, keys: undefined } as unknown as DailyMaze, 'R')).toMatchObject({ ok: false, reason: 'bad-maze' });
  });

  it('steps modulo the board size', () => {
    expect(dailyStep(15, 0, 5, 'L')).toEqual({ x: 14, y: 5 });
    expect(dailyStep(15, 14, 5, 'R')).toEqual({ x: 0, y: 5 });
    expect(dailyStep(15, 5, 0, 'U')).toEqual({ x: 5, y: 14 });
    expect(dailyStep(15, 5, 14, 'D')).toEqual({ x: 5, y: 0 });
    expect(dailyStep(15, 5, 5, 'X')).toBeNull();
  });
});

describe('daily maze: scoring helpers', () => {
  it('rejects finish times faster than the fastest stepping', () => {
    expect(isPlausibleDailyTime(100 * DAILY_MIN_MS_PER_MOVE, 100)).toBe(true);
    expect(isPlausibleDailyTime((100 * DAILY_MIN_MS_PER_MOVE) - 1, 100)).toBe(false);
    expect(isPlausibleDailyTime(5000.5, 10)).toBe(false);
    expect(isPlausibleDailyTime(5000, 0)).toBe(false);
  });

  it('orders by time, then moves, then the earlier finish', () => {
    const rows = [
      { id: 'c', timeMs: 9000, moves: 40, finishedAtMs: 1 },
      { id: 'b', timeMs: 8000, moves: 41, finishedAtMs: 5 },
      { id: 'a', timeMs: 8000, moves: 40, finishedAtMs: 9 },
      { id: 'a2', timeMs: 8000, moves: 40, finishedAtMs: 10 }
    ];
    expect([...rows].sort(compareDailyResults).map((r) => r.id)).toEqual(['a', 'a2', 'b', 'c']);
  });
});

describe('daily maze: server-safe module', () => {
  it('has no imports and no clock or random source, so the server copy runs the same code', () => {
    const source = readFileSync('supabase/functions/mazer-daily-submit/dailyMazeCore.ts', 'utf8').replace(/^\s*\/\/.*$/gm, '');
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\brequire\(/);
    expect(source).not.toMatch(/Math\.random|Date\.now|performance\.now|new Date\(\)|window\.|document\./);
  });
});
