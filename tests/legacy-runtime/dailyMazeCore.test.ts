import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DAILY_MIN_MS_PER_MOVE,
  DAILY_SIZE_BY_WEEKDAY,
  DAILY_SWITCH_MIN_DOOR_DISTANCE,
  buildDailyMaze,
  compareDailyResults,
  dailyDateKeyForInstant,
  dailyHasSwitch,
  dailyMaxMoves,
  dailyMazeFingerprint,
  dailySeedForDate,
  dailyWeekday,
  isPlausibleDailyTime,
  isValidDailySalt,
  isValidDailyDateKey,
  replayDailyMoves,
  type DailyMaze,
  type DailyPoint
} from '../../src/legacy-runtime/dailyMazeCore';

const STEP: Record<string, [number, number]> = { U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0] };

// Independent shortest-path solver (not the module's own BFS): returns the move string from a to b.
const route = (maze: DailyMaze, a: DailyPoint, b: DailyPoint, doorOpen: boolean): string | null => {
  const key = (p: DailyPoint) => `${p.x},${p.y}`;
  const prev = new Map<string, [string, string]>();
  const seen = new Set([key(a)]);
  const queue: DailyPoint[] = [a];
  while (queue.length > 0) {
    const at = queue.shift() as DailyPoint;
    if (at.x === b.x && at.y === b.y) {
      let moves = '';
      let cursor = key(at);
      while (cursor !== key(a)) {
        const [from, move] = prev.get(cursor) as [string, string];
        moves = move + moves;
        cursor = from;
      }
      return moves;
    }
    for (const [move, [dx, dy]] of Object.entries(STEP)) {
      const next = { x: at.x + dx, y: at.y + dy };
      const isDoor = maze.doorTile !== null && next.x === maze.doorTile.x && next.y === maze.doorTile.y;
      if (seen.has(key(next)) || !(maze.grid[next.y]?.[next.x] === true || (doorOpen && isDoor))) {
        continue;
      }
      seen.add(key(next));
      prev.set(key(next), [key(at), move]);
      queue.push(next);
    }
  }
  return null;
};

const dateKeys = (from: string, days: number): string[] => {
  const startMs = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => dailyDateKeyForInstant(startMs + (i * 86_400_000)));
};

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

  it('ramps the size from Monday to Sunday and carries a Switch Thursday to Sunday', () => {
    // 2026-12-14 is a Monday.
    const week = dateKeys('2026-12-14', 7);
    expect(week.map(dailyWeekday)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(week.map((key) => buildDailyMaze(key).size)).toEqual([...DAILY_SIZE_BY_WEEKDAY]);
    expect(DAILY_SIZE_BY_WEEKDAY[0]).toBe(15);
    expect(DAILY_SIZE_BY_WEEKDAY[6]).toBe(25);
    expect(week.map(dailyHasSwitch)).toEqual([false, false, false, true, true, true, true]);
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
    const golden = Object.fromEntries(['2026-12-14', '2026-12-17', '2026-12-20', '2027-02-28'].map((key) => [key, dailyMazeFingerprint(buildDailyMaze(key))]));
    expect(golden).toMatchInlineSnapshot(`
      {
        "2026-12-14": "c3f3ffb25a0134e3",
        "2026-12-17": "0df2f07ba1ded2ce",
        "2026-12-20": "e5143d4e516d39bf",
        "2027-02-28": "9ee1b7daf032d06b",
      }
    `);
  });

  it('is deterministic and a closed, bordered maze with start and goal on floor', () => {
    for (const key of dateKeys('2026-12-14', 14)) {
      const a = buildDailyMaze(key);
      const b = buildDailyMaze(key);
      expect(dailyMazeFingerprint(a)).toBe(dailyMazeFingerprint(b));
      expect(a.grid).toHaveLength(a.size);
      for (let i = 0; i < a.size; i += 1) {
        expect(a.grid[0]?.[i]).toBe(false);
        expect(a.grid[a.size - 1]?.[i]).toBe(false);
        expect(a.grid[i]?.[0]).toBe(false);
        expect(a.grid[i]?.[a.size - 1]).toBe(false);
      }
      expect(a.grid[a.start.y]?.[a.start.x]).toBe(true);
      expect(a.grid[a.goal.y]?.[a.goal.x]).toBe(true);
      expect(route(a, a.start, a.goal, false)?.length).toBe(a.plainRouteMoves);
    }
  });

  it('guarantees a paying Switch on every Switch day for two years (and none on other days)', () => {
    let switchDays = 0;
    for (const key of dateKeys('2026-12-14', 730)) {
      const maze = buildDailyMaze(key);
      if (!dailyHasSwitch(key)) {
        expect(maze.switchTile, key).toBeNull();
        expect(maze.doorTile, key).toBeNull();
        expect(maze.parMoves).toBe(maze.plainRouteMoves);
        continue;
      }
      switchDays += 1;
      const { switchTile, doorTile } = maze;
      expect(switchTile, key).not.toBeNull();
      expect(doorTile, key).not.toBeNull();
      const s = switchTile as DailyPoint;
      const d = doorTile as DailyPoint;
      expect(maze.grid[d.y]?.[d.x], key).toBe(false);
      expect(Math.abs(s.x - d.x) + Math.abs(s.y - d.y), key).toBeGreaterThan(1);
      const toSwitch = route(maze, maze.start, s, false) as string;
      const onward = route(maze, s, maze.goal, true) as string;
      expect(toSwitch.length + onward.length, key).toBe(maze.parMoves);
      expect(maze.parMoves, key).toBeLessThan(maze.plainRouteMoves);
      // Off the plain route: the Switch is a choice, not on the way.
      expect((route(maze, maze.start, s, false) as string).length + (route(maze, s, maze.goal, false) as string).length, key).toBeGreaterThan(maze.plainRouteMoves);
      // Far from both sides of its door (door shut).
      const mouths = maze.grid[d.y]?.[d.x - 1] ? [{ x: d.x - 1, y: d.y }, { x: d.x + 1, y: d.y }] : [{ x: d.x, y: d.y - 1 }, { x: d.x, y: d.y + 1 }];
      for (const mouth of mouths) {
        expect((route(maze, s, mouth, false) as string).length, key).toBeGreaterThanOrEqual(DAILY_SWITCH_MIN_DOOR_DISTANCE);
      }
    }
    expect(switchDays).toBeGreaterThan(400);
  }, 120_000);
});

describe('daily maze: difficulty ramp', () => {
  // A Switch must not flatten the week: picked by largest saving, a 21x21 Thursday once had a 12-move par.
  it('keeps the median par rising from Monday to Sunday over two years', () => {
    const byWeekday: number[][] = [[], [], [], [], [], [], []];
    for (const key of dateKeys('2026-12-14', 728)) {
      byWeekday[dailyWeekday(key)]?.push(buildDailyMaze(key).parMoves);
    }
    const medians = byWeekday.map((pars) => [...pars].sort((a, b) => a - b)[pars.length >> 1] as number);
    expect(medians[6]).toBeGreaterThan((medians[0] as number) * 1.5);
    // Thursday and Friday share a size; the Switch may trim Thursday a little below Wednesday, never far.
    for (let day = 1; day < 7; day += 1) {
      expect(medians[day], `weekday ${day}: ${medians.join(',')}`).toBeGreaterThanOrEqual((medians[day - 1] as number) * 0.85);
    }
  }, 120_000);
});

describe('daily maze: replay verifier', () => {
  const plainDay = buildDailyMaze('2026-12-14');
  const switchDay = buildDailyMaze('2026-12-20');
  const s = switchDay.switchTile as DailyPoint;
  const viaSwitch = (route(switchDay, switchDay.start, s, false) as string) + (route(switchDay, s, switchDay.goal, true) as string);

  it('accepts the shortest route and the Switch route', () => {
    expect(replayDailyMoves(plainDay, route(plainDay, plainDay.start, plainDay.goal, false) as string)).toEqual({ ok: true, moves: plainDay.parMoves, switchLit: false, switchLitAtMove: null });
    const result = replayDailyMoves(switchDay, viaSwitch);
    expect(result).toMatchObject({ ok: true, moves: switchDay.parMoves, switchLit: true });
  });

  it('accepts a longer legal route (wandering is allowed, it just scores worse)', () => {
    const first = route(plainDay, plainDay.start, plainDay.goal, false) as string;
    const back = { U: 'D', D: 'U', L: 'R', R: 'L' }[first[0] as 'U'];
    expect(replayDailyMoves(plainDay, `${first[0]}${back}${first}`)).toMatchObject({ ok: true, moves: first.length + 2 });
  });

  it('rejects the door before the Switch is lit and opens it after', () => {
    const d = switchDay.doorTile as DailyPoint;
    const horizontal = switchDay.grid[d.y]?.[d.x - 1] === true;
    const mouth = horizontal ? { x: d.x - 1, y: d.y } : { x: d.x, y: d.y - 1 };
    const intoDoor = horizontal ? 'R' : 'D';
    // Stand at the door's mouth without the Switch: the door is a wall.
    expect(replayDailyMoves({ ...switchDay, start: mouth }, intoDoor)).toEqual({ ok: false, reason: 'blocked', index: 0 });
    // Light the Switch first, walk to the mouth, then the door is open.
    const toSwitch = route(switchDay, switchDay.start, s, false) as string;
    const toMouth = route(switchDay, s, mouth, false) as string;
    const result = replayDailyMoves({ ...switchDay, goal: d }, toSwitch + toMouth + intoDoor);
    expect(result).toMatchObject({ ok: true, switchLit: true, switchLitAtMove: toSwitch.length });
  });

  it('rejects walls, bad codes, unfinished runs, moves after the goal, empty and oversized lists', () => {
    const best = route(plainDay, plainDay.start, plainDay.goal, false) as string;
    const wallMove = Object.keys(STEP).find((m) => {
      const [dx, dy] = STEP[m] as [number, number];
      return plainDay.grid[plainDay.start.y + dy]?.[plainDay.start.x + dx] !== true;
    }) as string;
    expect(replayDailyMoves(plainDay, wallMove + best)).toEqual({ ok: false, reason: 'blocked', index: 0 });
    expect(replayDailyMoves(plainDay, `${best.slice(0, 3)}X${best.slice(3)}`)).toEqual({ ok: false, reason: 'bad-move', index: 3 });
    expect(replayDailyMoves(plainDay, best.slice(0, -1))).toMatchObject({ ok: false, reason: 'not-finished' });
    const last = best[best.length - 1] as 'U';
    expect(replayDailyMoves(plainDay, `${best}${{ U: 'D', D: 'U', L: 'R', R: 'L' }[last]}`)).toMatchObject({ ok: false, reason: 'moves-after-goal' });
    expect(replayDailyMoves(plainDay, '')).toMatchObject({ ok: false, reason: 'empty' });
    expect(replayDailyMoves(plainDay, 'U'.repeat(dailyMaxMoves(plainDay.size) + 1))).toMatchObject({ ok: false, reason: 'too-long' });
  });

  it('rejects a tampered maze shape', () => {
    expect(replayDailyMoves({ ...plainDay, grid: plainDay.grid.slice(1) }, 'R')).toMatchObject({ ok: false, reason: 'bad-maze' });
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
    const source = readFileSync('src/legacy-runtime/dailyMazeCore.ts', 'utf8').replace(/^\s*\/\/.*$/gm, '');
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\brequire\(/);
    expect(source).not.toMatch(/Math\.random|Date\.now|performance\.now|new Date\(\)|window\.|document\./);
  });
});
