import { describe, expect, test } from 'vitest';
import { expectSwitchGuaranteeFallback } from '../fixtures/switchGuaranteeFallback';
import { setMazeQualityPassEnabled } from '../../src/legacy-runtime/legacyMazeQualityPass';
import { createLegacyRuntimeMazeForMode } from '../../src/legacy-runtime/legacyGenerationLifecycle';
import {
  GEOMETRY_BUDGET_FELT_SATURATION_LEVEL,
  GEOMETRY_BUDGET_FRINGE_CAP,
  GEOMETRY_BUDGET_FRINGE_END_LEVEL,
  GEOMETRY_BUDGET_TOP_TARGET,
  resolveGeometryBudgetCandidateSeed,
  resolveGeometryBudgetForks,
  resolveGeometryBudgetMaxBranch,
  resolveGeometryBudgetProfileForRungs,
  resolveGeometryBudgetRouteBranch,
  resolveGeometryBudgetRouteTarget
} from '../../src/legacy-runtime/legacyGeometryBudget';
import { FELT_VISION_CELLS, createFeltExplorer } from '../../src/legacy-runtime/legacyMazeFeltDifficulty';
import { tuneMazeFeltToTarget } from '../../src/legacy-runtime/legacyMazeFeltTuning';
import { LADDER_BOARDS, generateLadderMaze, seedForIndex } from '../../scripts/analysis/lib/progressionLadderSampling';

const countKinds = (grid: ReadonlyArray<ReadonlyArray<boolean>>): { floor: number; junctions: number; deadEnds: number } => {
  const height = grid.length;
  const width = grid[0]!.length;
  let floor = 0;
  let junctions = 0;
  let deadEnds = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!grid[y]![x]) { continue; }
      floor += 1;
      let open = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        if (grid[(y + dy + height) % height]![(x + dx + width) % width]) { open += 1; }
      }
      if (open >= 3) { junctions += 1; }
      if (open === 1) { deadEnds += 1; }
    }
  }
  return { floor, junctions, deadEnds };
};

// A request most bases of the top maze can hold (the calibrated capacity, the 5th percentile of the weaker board,
// is GEOMETRY_BUDGET_FRINGE_CAP = 5 rounded down; the median is about 35). The top maze is the felt ceiling's, which only
// about 3 in 4 plain bases reach (calibration share), so the tests judge the bases that land.
const FRINGE_TEST_CELLS = 8;

const tuneTop = (aspectRatio: number, index: number, fringeCells: number) => {
  const level = GEOMETRY_BUDGET_FELT_SATURATION_LEVEL;
  const seed = resolveGeometryBudgetCandidateSeed(4100 + index, 9000, 0);
  const base = createLegacyRuntimeMazeForMode('play', 35, seed, resolveGeometryBudgetProfileForRungs(0), {}, aspectRatio);
  const tuned = tuneMazeFeltToTarget(base, GEOMETRY_BUDGET_TOP_TARGET, seed ^ 0x51ed, {
    overshoot: 1,
    routeTarget: resolveGeometryBudgetRouteTarget(level),
    maxBranch: resolveGeometryBudgetMaxBranch(level),
    routeBranch: resolveGeometryBudgetRouteBranch(level),
    forks: resolveGeometryBudgetForks(level),
    // The ladder's own tuner setting (legacyGenerationLifecycle.ts).
    straightBranches: true,
    fringeCells
  });
  return { base, tuned };
};

describe('fringe: zero-felt-cost side stubs past the felt saturation (tuner lever 3)', () => {
  test('the fringe adds exactly the requested cells and leaves the landed felt number and the route untouched', () => {
    for (const board of LADDER_BOARDS) {
      let judged = 0;
      for (let index = 0; index < 12 && judged < 4; index += 1) {
        const plain = tuneTop(board.aspectRatio, index, 0);
        const fringed = tuneTop(board.aspectRatio, index, FRINGE_TEST_CELLS);
        if (!plain.tuned.onTarget || !fringed.tuned.onTarget) { continue; }
        // Same maze apart from the fringe: a base whose fringed tuning needed another attempt is a different maze.
        const removedStubs = new Set([...plain.tuned.stubRemoved, ...fringed.tuned.stubRemoved].map((tile) => `${tile.x},${tile.y}`));
        let related = true;
        plain.tuned.grid.forEach((row, y) => row.forEach((cell, x) => { if (cell && !fringed.tuned.grid[y]![x] && !removedStubs.has(`${x},${y}`)) { related = false; } }));
        if (!related) { continue; }
        judged += 1;
        expect(fringed.tuned.fringeShortfall).toBe(0);
        expect(fringed.tuned.fringeTiles.length).toBe(FRINGE_TEST_CELLS);
        expect(plain.tuned.fringeTiles.length).toBe(0);
        // Same landed number: the explorer does not enter a stub of at most FELT_VISION_CELLS cells.
        expect(fringed.tuned.felt).toBe(plain.tuned.felt);
        // Exactly the stub cells differ, and every one of them is a new floor cell.
        const before = countKinds(plain.tuned.grid);
        const after = countKinds(fringed.tuned.grid);
        // (the one-tile stub rule lengthens or walls up nubs on both mazes: count those separately)
        const stubDelta = (result: ReturnType<typeof tuneTop>['tuned']): number => result.stubLengthened.length - result.stubRemoved.length;
        expect((after.floor - stubDelta(fringed.tuned)) - (before.floor - stubDelta(plain.tuned))).toBe(FRINGE_TEST_CELLS);
        // Real structure: every stub is a junction on its host and a dead end of its own.
        expect(after.junctions).toBeGreaterThan(before.junctions + 2);
        expect(after.deadEnds).toBeGreaterThan(before.deadEnds + 2);
        // An independent explorer run on the finished grid agrees with the tuner's number.
        const { width, height } = fringed.base;
        const open = new Uint8Array(width * height);
        fringed.tuned.grid.forEach((row, y) => row.forEach((cell, x) => { if (cell) { open[(y * width) + x] = 1; } }));
        const run = createFeltExplorer(width, height).run(
          open,
          (fringed.base.start.y * width) + fringed.base.start.x,
          (fringed.base.goal.y * width) + fringed.base.goal.x
        );
        expect(run.steps).toBe(plain.tuned.felt);
      }
      expect(judged).toBe(4);
    }
  });

  test('every stub is a dead end of at most FELT_VISION_CELLS cells on interior ground: no 2x2 block, no border cell', () => {
    for (const board of LADDER_BOARDS) {
      // The first sampled base whose plain and fringed tunings are the same maze apart from the fringe
      // (a stub the one-tile rule could not fix on a first landing sends one of them to another attempt).
      let pair: { base: ReturnType<typeof tuneTop>['base']; tuned: ReturnType<typeof tuneTop>['tuned']; plain: ReturnType<typeof tuneTop>['tuned'] } | null = null;
      for (let index = 1; index < 16 && pair === null; index += 1) {
        const fringedRun = tuneTop(board.aspectRatio, index, FRINGE_TEST_CELLS);
        const plainRun = tuneTop(board.aspectRatio, index, 0).tuned;
        if (!plainRun.onTarget || !fringedRun.tuned.onTarget) { continue; }
        const removed = new Set([...plainRun.stubRemoved, ...fringedRun.tuned.stubRemoved].map((tile) => `${tile.x},${tile.y}`));
        let related = true;
        plainRun.grid.forEach((row, y) => row.forEach((cell, x) => { if (cell && !fringedRun.tuned.grid[y]![x] && !removed.has(`${x},${y}`)) { related = false; } }));
        if (related) { pair = { base: fringedRun.base, tuned: fringedRun.tuned, plain: plainRun }; }
      }
      expect(pair).not.toBeNull();
      const { base, tuned, plain } = pair!;
      const stubs = new Set(tuned.fringeTiles.map((tile) => `${tile.x},${tile.y}`));
      expect(stubs.size).toBe(FRINGE_TEST_CELLS);
      for (const tile of tuned.fringeTiles) {
        expect(tile.x).toBeGreaterThanOrEqual(1);
        expect(tile.y).toBeGreaterThanOrEqual(1);
        expect(tile.x).toBeLessThanOrEqual(base.width - 2);
        expect(tile.y).toBeLessThanOrEqual(base.height - 2);
        // (a cell the one-tile stub rule opened on the plain maze is not part of the plain maze proper)
        const openedByStubRule = plain.stubLengthened.some((cell) => cell.x === tile.x && cell.y === tile.y);
        expect(plain.grid[tile.y]![tile.x] && !openedByStubRule).toBe(false);
        expect(tuned.grid[tile.y]![tile.x]).toBe(true);
      }
      // No 2x2 floor block anywhere that the plain maze did not already have.
      const block = (grid: boolean[][]): number => {
        let count = 0;
        for (let y = 0; y + 1 < grid.length; y += 1) {
          for (let x = 0; x + 1 < grid[0]!.length; x += 1) {
            if (grid[y]![x] && grid[y]![x + 1] && grid[y + 1]![x] && grid[y + 1]![x + 1]) { count += 1; }
          }
        }
        return count;
      };
      expect(block(tuned.grid)).toBe(block(plain.grid));
      expect(FELT_VISION_CELLS).toBe(3);
    }
  });

  test('a request the maze cannot hold is reported as a shortfall and as window distance, so the selection tries the next base', () => {
    const { tuned } = tuneTop(LADDER_BOARDS[0].aspectRatio, 2, 5_000);
    expect(tuned.fringeShortfall).toBeGreaterThan(0);
    expect(tuned.fringeTiles.length + tuned.fringeShortfall).toBe(5_000);
    expect(tuned.onTarget).toBe(false);
    expect(tuned.windowDistance).toBeGreaterThanOrEqual(tuned.fringeShortfall);
  });

  test('without the option the tuner is byte-identical (no fringe tiles, no shortfall)', () => {
    const { tuned } = tuneTop(LADDER_BOARDS[1].aspectRatio, 0, 0);
    expect(tuned.fringeTiles).toEqual([]);
    expect(tuned.fringeShortfall).toBe(0);
  });

  // MAZER-GEN-030: the quality pass edits each maze on its own (it walls up or bridges short dead ends, differently on
  // the top maze and on the felt-saturation maze), so the exact floor identity top = felt + fringe is a property of
  // the tuner and is pinned with the pass switched off. With the pass on, the same bases, start, goal and route hold.
  for (const qualityPass of [false, true]) {
  test(`a ladder maze past the felt saturation is its felt-saturation maze plus the fringe: same base, route and felt class (quality pass ${qualityPass ? 'on' : 'off'})`, () => {
    setMazeQualityPassEnabled(qualityPass);
    try {
    for (const board of LADDER_BOARDS) {
      let same = 0;
      for (let index = 0; index < 10; index += 1) {
        const seed = seedForIndex(index);
        const top = generateLadderMaze(GEOMETRY_BUDGET_FRINGE_END_LEVEL, board, seed);
        const felt = generateLadderMaze(GEOMETRY_BUDGET_FELT_SATURATION_LEVEL, board, seed);
        // GEN-037: a bounded Switch-guarantee fallback skips the tuning pass, so it carries no fringe; it is left out.
        if (expectSwitchGuaranteeFallback(top, GEOMETRY_BUDGET_FRINGE_END_LEVEL, board.name)) { continue; }
        expect((top as { fringeStats?: { cells: number } }).fringeStats?.cells).toBe(GEOMETRY_BUDGET_FRINGE_CAP);
        expect((felt as { fringeStats?: { cells: number } }).fringeStats).toBeUndefined();
        // The same felt maze whenever the full fringe fitted the first landing (a base that
        // cannot hold it is replaced by the next base, a different maze).
        let subset = true;
        felt.grid.forEach((row, y) => row.forEach((cell, x) => { if (cell && !top.grid[y]![x]) { subset = false; } }));
        if (subset) {
          same += 1;
          expect(top.start).toEqual(felt.start);
          expect(top.goal).toEqual(felt.goal);
          expect(top.solutionPath.length).toBe(felt.solutionPath.length);
          // (plus whatever the one-tile stub rule lengthened or walled up on either maze)
          const stubDelta = (maze: unknown): number => {
            const stats = (maze as { stubStats?: { lengthened: number; removed: number; forced: number } }).stubStats;
            return stats === undefined ? 0 : stats.lengthened - stats.removed - stats.forced;
          };
          if (!qualityPass) {
            expect((countKinds(top.grid).floor - stubDelta(top)) - (countKinds(felt.grid).floor - stubDelta(felt))).toBe(GEOMETRY_BUDGET_FRINGE_CAP);
          }
        }
      }
      // Most seeds (the calibration share is 75 percent) hold the whole fringe on the first landing.
      expect(same).toBeGreaterThanOrEqual(qualityPass ? 3 : 5);
    }
    } finally {
      setMazeQualityPassEnabled(true);
    }
  });
  }
});
