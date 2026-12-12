// HARD rule (Zac 2026-12-11, shipped with the Keyline tiles and the Socket Switch): a Switch never sits on the last tile
// of a dead end (the board draws that tile as a curved cap). legacySwitchTileRule.ts is the one predicate; the
// generator (legacyBleedGates.ts) and the keys-behind-Switches plan (legacyGatedKeyPlan.ts, also checked on every plan
// in legacyGatedKeyPlan.test.ts expectPlanHolds) both obey it.
//
// Mutation proof (run 2026-12-12): with legacyBleedGates.ts reverted to its "dead end first" ranking, the three sweeps
// below fail (first: phone L22); with only legacyGatedKeyPlan.ts reverted, the keys sweep below and 6 tests in
// legacyGatedKeyPlan.test.ts fail ("Switch on a dead end").
import { describe, expect, test } from 'vitest';
import { generateLadderMaze, LADDER_BOARDS } from '../../scripts/analysis/lib/progressionLadderSampling';
import { SHARD_SWEEP_VIEWPORTS, createShippedPlayJobInput, shardSweepSeed } from '../../scripts/analysis/lib/shardPlacementSweep';
import {
  isBleedGateLevel,
  placeLegacyBleedGateWithHint,
  resolveLegacyBleedGateHiddenGrid
} from '../../src/legacy-runtime/legacyBleedGates';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { applyLegacyGatedKeys, resolveLegacyGatedKeyCount } from '../../src/legacy-runtime/legacyGatedKeyRun';
import {
  SWITCH_TILE_MIN_OPEN_SIDES,
  countLegacySwitchTileOpenSides,
  findLegacySwitchesOnDeadEnds,
  isLegacySwitchTileAllowed
} from '../../src/legacy-runtime/legacySwitchTileRule';

const board = (rows: string[]): boolean[][] => rows.map((row) => [...row].map((c) => c !== '#'));
const SEED = 20261106;

/** Every Switch of `maze` on the board a player sees before lighting anything. */
const switchesOnDeadEnds = (maze: Pick<LegacyMazeSnapshot, 'grid' | 'bleedGates'>) => {
  const gates = maze.bleedGates ?? [];
  return findLegacySwitchesOnDeadEnds(resolveLegacyBleedGateHiddenGrid(maze.grid, gates), gates);
};

describe('the predicate', () => {
  const grid = board([
    '#######',
    '#....##',
    '#.##.##',
    '#.##...',
    '#######'
  ]);

  test('a dead end\'s last tile (one open side) is refused; corridors, corners and junctions are allowed', () => {
    expect(SWITCH_TILE_MIN_OPEN_SIDES).toBe(2);
    // (1,3): the foot of the left spur, one open side.
    expect(countLegacySwitchTileOpenSides(grid, 1, 3)).toBe(1);
    expect(isLegacySwitchTileAllowed(grid, 1, 3)).toBe(false);
    // (2,1) straight, (1,1) corner, (4,3) junction of three.
    expect(isLegacySwitchTileAllowed(grid, 2, 1)).toBe(true);
    expect(isLegacySwitchTileAllowed(grid, 1, 1)).toBe(true);
    expect(countLegacySwitchTileOpenSides(grid, 4, 3)).toBe(2);
    expect(isLegacySwitchTileAllowed(grid, 4, 3)).toBe(true);
  });

  test('a wall is never a Switch tile; a border tile counts in-board sides only (a wrap dock is not a side)', () => {
    expect(isLegacySwitchTileAllowed(grid, 0, 0)).toBe(false);
    expect(isLegacySwitchTileAllowed(grid, 99, 99)).toBe(false);
    // (6,3) sits on the right border: one in-board side (its wrap dock does not count), so it is refused.
    expect(countLegacySwitchTileOpenSides(grid, 6, 3)).toBe(1);
    expect(isLegacySwitchTileAllowed(grid, 6, 3)).toBe(false);
  });

  test('the finder returns exactly the Switches on a dead end (the check fires: a Switch moved onto a cap is caught)', () => {
    const gates = [{ x: 2, y: 1 }, { x: 1, y: 3 }];
    expect(findLegacySwitchesOnDeadEnds(grid, gates)).toEqual([{ x: 1, y: 3 }]);
    expect(findLegacySwitchesOnDeadEnds(grid, [gates[0]!])).toEqual([]);
  });
});

describe('generated Switches never sit on a dead end\'s last tile', () => {
  test('ladder levels 20-140 on both frozen boards (the golden seeds)', () => {
    let checked = 0;
    for (const ladderBoard of LADDER_BOARDS) {
      for (let level = 20; level <= 140; level += 1) {
        if (!isBleedGateLevel(level)) continue;
        const maze = generateLadderMaze(level, ladderBoard, SEED + level) as LegacyMazeSnapshot;
        if ((maze.bleedGates?.length ?? 0) === 0) continue;
        checked += maze.bleedGates!.length;
        expect(switchesOnDeadEnds(maze), `${ladderBoard.name} L${level}`).toEqual([]);
      }
    }
    expect(checked).toBeGreaterThan(20);
  }, 120000);

  test('wrap ladder (several Switches) and keys behind Switches (walls added, Switches moved) on shipped play boards', () => {
    let multi = 0;
    let cut = 0;
    for (const level of [100, 300]) {
      for (const viewport of SHARD_SWEEP_VIEWPORTS.slice(0, 2)) {
        // L300 (Switch cap 4) looks for boards with two or more Switches, L100 for any Switch board.
        const want = level >= 300 ? 2 : 1;
        for (let k = 0, found = 0; k < 16 && found < 2; k += 1) {
          const maze = runLegacyMazeGenerationJob(createShippedPlayJobInput(level, viewport, shardSweepSeed(level, 0, k))) as LegacyMazeSnapshot;
          if ((maze.bleedGates?.length ?? 0) < want) continue;
          found += 1;
          if (maze.bleedGates!.length >= 2) multi += 1;
          expect(switchesOnDeadEnds(maze), `L${level} seed ${maze.seed}`).toEqual([]);
          const played = applyLegacyGatedKeys(maze, { mode: 'play', hazardLayerOn: true, level });
          if (played !== maze && resolveLegacyGatedKeyCount(level) > 0) cut += 1;
          expect(switchesOnDeadEnds(played), `L${level} seed ${maze.seed} (keys behind Switches)`).toEqual([]);
        }
      }
    }
    expect(multi).toBeGreaterThanOrEqual(2);
    expect(cut).toBeGreaterThanOrEqual(2);
  }, 180000);

  test('a hint on a dead end\'s last tile is refused (the tuner\'s priced gate cannot bring one back)', () => {
    const ladderBoard = LADDER_BOARDS[0]!;
    for (let level = 20; level <= 80; level += 1) {
      const maze = generateLadderMaze(level, ladderBoard, SEED + level) as LegacyMazeSnapshot;
      const gate = maze.bleedGates?.[0];
      if (!gate) continue;
      const hidden = resolveLegacyBleedGateHiddenGrid(maze.grid, [gate]);
      let refused = 0;
      hidden.forEach((row, y) => row.forEach((open, x) => {
        if (!open || countLegacySwitchTileOpenSides(hidden, x, y) !== 1) return;
        expect(placeLegacyBleedGateWithHint(maze, { ...gate, x, y }), `L${level} ${x},${y}`).toBeNull();
        refused += 1;
      }));
      expect(refused).toBeGreaterThan(0);
      return;
    }
    throw new Error('no gated level found');
  });
});
