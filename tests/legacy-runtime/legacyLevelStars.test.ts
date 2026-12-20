// Star ratings (Zac's picks CCBB, 2026-12-18): the balanced rule, the preview switch (off by default), the copy, and par.
// Par must never count a move the player cannot make: every planned route is replayed with the game's own step function on
// the REAL board, lighting Switches as the game does (pass-over) and taking keys only in order, and must end on the goal.
import { describe, expect, test } from 'vitest';
import { SHARD_SWEEP_VIEWPORTS, createShippedPlayJobInput, installShardsLikePlay, shardSweepSeed } from '../../scripts/analysis/lib/shardPlacementSweep';
import { resolveLegacyBleedGateRoute } from '../../src/legacy-runtime/legacyBleedGates';
import { resetLegacyBleedGates, syncLegacyBleedGatePassOver, type LegacyBleedGate } from '../../src/legacy-runtime/legacyBleedGateState';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import {
  LEVEL_STARS_BUILD_DEFAULT,
  buildLevelStarsCardCopy,
  buildLevelStarsPauseLine,
  computeRoutePar,
  computeRoutePlan,
  levelStarsGlyphs,
  levelStarsLabel,
  rateLevelRun,
  resolveLevelStarsEnabled,
  threeStarLimit,
  twoStarLimit,
  type LevelStarsPoint,
  type LevelStarsStep
} from '../../src/legacy-runtime/legacyLevelStars';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { advanceLegacyPlayStep } from '../../src/legacy-runtime/legacyPlayStep';

const PHONE = SHARD_SWEEP_VIEWPORTS[0]!;
const playBoard = (level: number, k = 0): LegacyMazeSnapshot => applyLegacyGatedKeys(
  runLegacyMazeGenerationJob(createShippedPlayJobInput(level, PHONE, shardSweepSeed(level, 0, k))) as LegacyMazeSnapshot,
  { mode: 'play', level, hazardLayerOn: true }
);

/** A hand-drawn board: '#' wall, anything else floor. Edge wraps work as in the game (resolveWrappedGridPoint). */
const handMaze = (rows: readonly string[], start: LevelStarsPoint, goal: LevelStarsPoint, bleedGates?: LegacyBleedGate[]): LegacyMazeSnapshot => ({
  width: rows[0]!.length,
  height: rows.length,
  grid: rows.map((row) => [...row].map((ch) => ch !== '#')),
  start,
  goal,
  ...(bleedGates ? { bleedGates } : {})
}) as unknown as LegacyMazeSnapshot;

const gate = (x: number, y: number, line: number, axis: 'horizontal' | 'vertical' = 'horizontal'): LegacyBleedGate => ({
  axis, line, x, y, pathDistance: 0, ungatedSaving: 0, gatedSaving: 0
});

/**
 * Replays a plan on the real board the way play does: advanceLegacyPlayStep for each move (it must be accepted),
 * Switch pass-over after each move, keys only in order. Returns where it ended and how many keys were taken.
 */
const replay = (maze: LegacyMazeSnapshot, keys: readonly LevelStarsPoint[], steps: readonly LevelStarsStep[]) => {
  resetLegacyBleedGates(maze);
  let player = { x: maze.start.x, y: maze.start.y };
  let next = 0;
  const take = (): void => {
    while (next < keys.length && keys[next]!.x === player.x && keys[next]!.y === player.y) next += 1;
  };
  syncLegacyBleedGatePassOver(maze, player, [], 0);
  take();
  let refused = 0;
  steps.forEach((step, i) => {
    const result = advanceLegacyPlayStep({ maze, player, trail: [], deltaX: step.deltaX, deltaY: step.deltaY, toggleTrailFade: false });
    if (!result.moved) refused += 1;
    player = result.player;
    syncLegacyBleedGatePassOver(maze, player, [], i + 1);
    take();
  });
  resetLegacyBleedGates(maze);
  return { player, keysTaken: next, refused };
};

const expectReplayable = (maze: LegacyMazeSnapshot, keys: readonly LevelStarsPoint[], label: string): number => {
  const plan = computeRoutePlan(maze, maze.start, keys, maze.goal);
  expect(plan, label).not.toBeNull();
  const end = replay(maze, keys, plan!.steps);
  expect(end.refused, `${label}: refused moves`).toBe(0);
  expect(end.keysTaken, `${label}: keys taken`).toBe(keys.length);
  expect(end.player, `${label}: ends on the goal`).toEqual({ x: maze.goal.x, y: maze.goal.y });
  expect(plan!.steps.length, label).toBe(plan!.par);
  return plan!.par;
};

describe('balanced rule (pick 1 C)', () => {
  test('3 stars within par + 10% rounded up, 2 within 1.5 x par rounded up, else 1', () => {
    expect(threeStarLimit(20)).toBe(22);
    expect(twoStarLimit(20)).toBe(30);
    expect(threeStarLimit(7)).toBe(8);
    expect(twoStarLimit(7)).toBe(11);
    expect([20, 22, 23, 30, 31, 500].map((m) => rateLevelRun(m, 20))).toEqual([3, 3, 2, 2, 1, 1]);
    expect(rateLevelRun(1, 1)).toBe(3);
    expect(rateLevelRun(2, 1)).toBe(3);
    expect(rateLevelRun(3, 1)).toBe(1);
  });

  test('no rating without a real run: no par, zero or fractional moves', () => {
    expect(rateLevelRun(10, null)).toBeNull();
    expect(rateLevelRun(0, 10)).toBeNull();
    expect(rateLevelRun(10, 0)).toBeNull();
    expect(rateLevelRun(1.5, 10)).toBeNull();
  });
});

describe('switch: on for everyone, ?stars=off turns it off (default flipped 2026-12-19)', () => {
  test('on by default: no query, an unrelated query or an unreadable value keeps stars on', () => {
    expect(LEVEL_STARS_BUILD_DEFAULT).toBe(true);
    expect(resolveLevelStarsEnabled('')).toBe(true);
    expect(resolveLevelStarsEnabled(null)).toBe(true);
    expect(resolveLevelStarsEnabled(undefined)).toBe(true);
    expect(resolveLevelStarsEnabled('?runtimeDiagnostics=1')).toBe(true);
    expect(resolveLevelStarsEnabled('?stars=maybe')).toBe(true);
    for (const on of ['?stars=on', '?stars=1', '?stars=TRUE', '?a=b&stars=on']) expect(resolveLevelStarsEnabled(on), on).toBe(true);
  });

  test('?stars=off (also 0 / false) turns it off for that load', () => {
    for (const off of ['?stars=off', '?stars=0', '?stars=false', '?stars=OFF', '?a=b&stars=off']) expect(resolveLevelStarsEnabled(off), off).toBe(false);
  });

  test('a build whose default is off still honours ?stars=on and keeps ?stars=off off', () => {
    expect(resolveLevelStarsEnabled('', false)).toBe(false);
    expect(resolveLevelStarsEnabled('?stars=on', false)).toBe(true);
    expect(resolveLevelStarsEnabled('?stars=off', true)).toBe(false);
  });
});

describe('copy (picks 2 C and 3 B)', () => {
  test('glyphs and labels', () => {
    expect(levelStarsGlyphs(2)).toBe('★★☆');
    expect(levelStarsGlyphs(9)).toBe('★★★');
    expect(levelStarsGlyphs(-1)).toBe('☆☆☆');
    expect(levelStarsLabel(1)).toBe('1 of 3 stars');
  });

  test('level-end card: "Level N", the word, moves and best route; the 3-star target only when short of 3', () => {
    expect(buildLevelStarsCardCopy(13, 25, 20, 2)).toEqual({ title: 'Level 13', heading: 'Nice route', body: '25 moves · best route 20 · ★★★ at 22', stars: 2 });
    expect(buildLevelStarsCardCopy(13, 21, 20, 3)).toEqual({ title: 'Level 13', heading: 'Perfect route', body: '21 moves · best route 20', stars: 3 });
    expect(buildLevelStarsCardCopy(4, 90, 20, 1).heading).toBe('Cleared');
  });

  test('pause line: long form, short form at 359 px and under, unrated level', () => {
    expect(buildLevelStarsPauseLine({ level: 13, best: 2, total: 41, viewportWidth: 390 }).text).toBe('Level 13 ★★☆ best | ★ 41');
    expect(buildLevelStarsPauseLine({ level: 13, best: 2, total: 41, viewportWidth: 359 }).text).toBe('L13 ★★☆ | ★ 41');
    const unrated = buildLevelStarsPauseLine({ level: 7, best: null, total: 0, viewportWidth: 390 });
    expect(unrated.text).toBe('Level 7 ☆☆☆ | ★ 0');
    expect(unrated.label).toBe('Level 7: not rated yet. 0 stars in total.');
  });
});

describe('par: the real moves only (hand boards)', () => {
  test('an edge wrap is a real move: the route through the wrap', () => {
    const maze = handMaze(['...#...'], { x: 1, y: 0 }, { x: 5, y: 0 });
    expect(expectReplayable(maze, [], 'wrap only')).toBe(3);
  });

  test('a wall with no way round: no par, no rating', () => {
    const maze = handMaze(['.#.#'], { x: 0, y: 0 }, { x: 2, y: 0 });
    expect(computeRoutePlan(maze, maze.start, [], maze.goal)).toBeNull();
    expect(computeRoutePar(maze, maze.start, [], maze.goal)).toBeNull();
  });

  test('an unlit Switch closes its wrap: the plan walks to the Switch first when that is shorter', () => {
    // Left room 0..2, right room 4..6, joined only by row 0's wrap (gated) or the long corridor on row 1.
    const rows = ['...#...', '#.....#'];
    const near = handMaze(rows, { x: 1, y: 0 }, { x: 5, y: 0 }, [gate(2, 0, 0)]);
    // Light (1,0)->(2,0), back, wrap: 5. The corridor: down, 4 right, up: 6.
    expect(expectReplayable(near, [], 'light the Switch')).toBe(5);
    const far = handMaze(rows, { x: 1, y: 0 }, { x: 5, y: 0 }, [gate(2, 1, 0)]);
    // Going back to the wrap after (2,1) costs 7; the corridor (6) wins (it lights the Switch in passing, which is harmless).
    expect(expectReplayable(far, [], 'detour beats the Switch')).toBe(6);
  });

  test('a key behind a Switch: reachable only by lighting it first', () => {
    const maze = handMaze(['...#...'], { x: 1, y: 0 }, { x: 4, y: 0 }, [gate(2, 0, 0)]);
    // (1,0)->(2,0) lights, ->(1,0)->(0,0)->wrap (6,0)->(5,0) key->(4,0) goal.
    expect(expectReplayable(maze, [{ x: 5, y: 0 }], 'key behind a Switch')).toBe(6);
    // The same board with the Switch walled off has no route at all.
    const sealed = handMaze(['..#.#...'], { x: 1, y: 0 }, { x: 5, y: 0 }, [gate(3, 0, 0)]);
    expect(computeRoutePlan(sealed, sealed.start, [{ x: 6, y: 0 }], sealed.goal)).toBeNull();
  });

  test('keys are taken only in order, and the end is a plain tile until every key is taken', () => {
    const rows = ['.........'];
    const start = { x: 4, y: 0 };
    const goal = { x: 5, y: 0 };
    const inOrder = handMaze(rows, start, goal);
    // 4->2 (2), 2->6 (4), 6->5 (1) = 7, passing the end on the way.
    expect(expectReplayable(inOrder, [{ x: 2, y: 0 }, { x: 6, y: 0 }], 'near key first')).toBe(7);
    // 4->6 (2), 6->2 the short way (4, through the end), 2->5 (3) = 9.
    expect(expectReplayable(inOrder, [{ x: 6, y: 0 }, { x: 2, y: 0 }], 'far key first')).toBe(9);
  });

  test('no keys: the same par as the gate-aware route the menu demo uses', () => {
    const maze = handMaze(['...#...', '#.....#'], { x: 1, y: 0 }, { x: 5, y: 0 }, [gate(2, 0, 0)]);
    expect(computeRoutePar(maze, maze.start, [], maze.goal)).toBe(resolveLegacyBleedGateRoute(maze)!.steps);
  });
});

describe('par: real shipped boards (keys in collection order, Switches from L20)', () => {
  test.each([2, 13, 30, 100, 200])('level %i: every planned move is accepted, keys in order, ends on the goal', (level) => {
    for (let k = 0; k < 3; k += 1) {
      const maze = playBoard(level, k);
      const keys = installShardsLikePlay(maze, level).run.describe().cells.map((c) => ({ x: c.x, y: c.y }));
      const t0 = performance.now();
      const par = expectReplayable(maze, keys, `L${level} k${k}`);
      // Planned once per install, on the main thread: keep it well under a frame budget on a desktop runner.
      expect(performance.now() - t0, `L${level} k${k} plan time`).toBeLessThan(1500);
      expect(par).toBeGreaterThanOrEqual(1);
      if (keys.length === 0) {
        expect(par, `L${level} k${k} vs gate route`).toBeLessThanOrEqual(resolveLegacyBleedGateRoute(maze)!.steps);
      }
    }
  });

  test('gated boards with no keys: par never beats the gate-aware route by a move the player cannot make', () => {
    let gated = 0;
    for (let level = 20; level <= 90 && gated < 6; level += 1) {
      const maze = playBoard(level, 0);
      if ((maze.bleedGates?.length ?? 0) === 0) continue;
      gated += 1;
      const par = expectReplayable(maze, [], `L${level} no keys`);
      expect(par, `L${level}`).toBeLessThanOrEqual(resolveLegacyBleedGateRoute(maze)!.steps);
    }
    expect(gated).toBeGreaterThan(0);
  });
});
