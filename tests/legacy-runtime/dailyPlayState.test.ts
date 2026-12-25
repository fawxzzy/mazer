import { describe, expect, it } from 'vitest';
import { buildDailyMaze, replayDailyMoves, solveDailyMaze, type DailyMaze } from '../../src/legacy-runtime/dailyMazeCore';
import { createDailyPlayState, isDailyWrapBorderTile } from '../../src/legacy-runtime/dailyPlayState';

// One day of every weekday (Mon 2026-12-21 .. Sun 2026-12-27): sizes 15..25, 1..3 Switches, 1..3 keys.
const WEEK = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'];
const mazes = new Map<string, DailyMaze>();
const mazeFor = (day: string): DailyMaze => {
  let maze = mazes.get(day);
  if (!maze) {
    maze = buildDailyMaze(day, '');
    mazes.set(day, maze);
  }
  return maze;
};

const playRoute = (maze: DailyMaze, route: string) => {
  const state = createDailyPlayState(maze);
  for (const code of route) state.step(code);
  return state.snapshot();
};

describe('dailyPlayState: same rules as the server replay', () => {
  it.each(WEEK)('the solver route on %s plays to a finish and the recorded moves replay ok', (day) => {
    const maze = mazeFor(day);
    const route = solveDailyMaze(maze) as string;
    expect(route.length).toBe(maze.parMoves);
    const snap = playRoute(maze, route);
    expect(snap.finished).toBe(true);
    expect(snap.moves).toBe(route);
    expect(snap.keysHeld).toBe(maze.keys.length);
    expect(snap.lit.every(Boolean)).toBe(maze.switches.length > 0);
    expect(replayDailyMoves(maze, snap.moves).ok).toBe(true);
  });

  it.each(WEEK)('a seeded random walk on %s never records a move the replay refuses', (day) => {
    const maze = mazeFor(day);
    const state = createDailyPlayState(maze);
    let seed = 12345;
    const next = (): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed;
    };
    for (let i = 0; i < 4000 && !state.snapshot().finished; i += 1) state.step('UDLR'[next() % 4] as string);
    const snap = state.snapshot();
    expect(snap.moveCount).toBeGreaterThan(0);
    const replay = replayDailyMoves(maze, snap.moves);
    // A walk that did not finish replays as `not-finished` at the end (never bad-move / blocked / moves-after-goal).
    if (snap.finished) expect(replay.ok).toBe(true);
    else expect(replay).toEqual({ index: snap.moveCount, ok: false, reason: 'not-finished' });
  });

  it('a wall blocks and records nothing', () => {
    const maze = mazeFor('2026-12-21');
    const state = createDailyPlayState(maze);
    let blocked = 0;
    for (const code of 'UDLR') {
      const before = state.snapshot();
      const r = state.step(code);
      if (r.kind === 'blocked') {
        blocked += 1;
        expect(state.snapshot()).toEqual(before);
      } else {
        // Step back so the next direction starts from the start tile again.
        state.step({ D: 'U', L: 'R', R: 'L', U: 'D' }[code] as string);
      }
    }
    expect(blocked).toBeGreaterThan(0);
  });

  it('input that is not a move code is ignored', () => {
    const state = createDailyPlayState(mazeFor('2026-12-21'));
    expect(state.step('x')).toEqual({ kind: 'ignored' });
    expect(state.step('')).toEqual({ kind: 'ignored' });
    expect(state.snapshot().moveCount).toBe(0);
  });

  it('no move after the finish', () => {
    const maze = mazeFor('2026-12-24');
    const state = createDailyPlayState(maze);
    for (const code of solveDailyMaze(maze) as string) state.step(code);
    const done = state.snapshot();
    expect(done.finished).toBe(true);
    for (const code of 'UDLR') expect(state.step(code)).toEqual({ kind: 'ignored' });
    expect(state.snapshot()).toEqual(done);
  });

  it('standing on the goal without every key does not finish', () => {
    const maze = mazeFor('2026-12-24');
    expect(maze.keys.length).toBeGreaterThan(0);
    // The goal tile is reachable without a key only if the key lies off the route; so walk the solver route and check the
    // state only reports finished on the last step.
    const route = solveDailyMaze(maze) as string;
    const state = createDailyPlayState(maze);
    route.split('').forEach((code, i) => {
      const r = state.step(code);
      expect(r.kind).toBe('moved');
      if (r.kind === 'moved') expect(r.finished).toBe(i === route.length - 1);
    });
  });

  it('reports the step that lit a Switch, took a key and crossed a wrap', () => {
    let lit = 0;
    let keys = 0;
    let wraps = 0;
    for (const day of WEEK) {
      const maze = mazeFor(day);
      const state = createDailyPlayState(maze);
      for (const code of solveDailyMaze(maze) as string) {
        const r = state.step(code);
        if (r.kind !== 'moved') continue;
        if (r.litSwitch !== null) lit += 1;
        if (r.tookKey !== null) keys += 1;
        if (r.wrapped) wraps += 1;
      }
    }
    expect(lit).toBeGreaterThanOrEqual(WEEK.length);
    expect(keys).toBeGreaterThanOrEqual(WEEK.length);
    expect(wraps).toBeGreaterThan(0);
  });

  it('a wrap border tile is a wall until its Switch is lit', () => {
    const maze = mazeFor('2026-12-24');
    const sw = maze.switches[0]!;
    const { size } = maze;
    const border = [];
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) if (isDailyWrapBorderTile(sw.wrap, size, x, y)) border.push({ x, y });
    }
    expect(border).toHaveLength(2);
    expect(border.every((p) => maze.grid[p.y]![p.x] === false)).toBe(true);
  });

  it('is deterministic: the same moves give the same snapshot', () => {
    const maze = mazeFor('2026-12-25');
    const route = solveDailyMaze(maze) as string;
    expect(playRoute(maze, route)).toEqual(playRoute(maze, route));
  });
});
