// Tiles redesign 2026-12-12 (Zac: "no Switch on a dead-end last tile", a HARD generator rule): a Switch never sits on a
// tile the board draws as a dead-end cap (open in-board degree <= 1), judged on the drawn grid in the worst lit state
// (every wrap hidden). Before this rule the generator PREFERRED dead ends: 333 of 358 Switches on levels 1-300 sat on a
// cap (scripts/analysis/switch-cap-census.ts, both sweep viewports, one seed); after it, 0 of 362.
import { describe, expect, test } from 'vitest';
import { SHARD_SWEEP_VIEWPORTS, createShippedPlayJobInput, shardSweepSeed } from '../../scripts/analysis/lib/shardPlacementSweep';
import {
  areLegacyBleedGatesCapSafe,
  isLegacyBleedGateTileCapSafe,
  placeLegacyBleedGate,
  resolveLegacyBleedGateCapSafetyGrid,
  resolveLegacyBleedGateHiddenGrid
} from '../../src/legacy-runtime/legacyBleedGates';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import { checkLegacyGatedKeyPlan, pickStartSideSwitchTile } from '../../src/legacy-runtime/legacyGatedKeyPlan';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';

const board = (rows: string[]): boolean[][] => rows.map((row) => [...row].map((c) => c !== '#'));

// One horizontal wrap on row 1 (border cells x=0 and x=14). Start (1,1), goal (12,1): 4 steps through the wrap, 29
// around the board with it hidden. A side branch hangs down column 2 to its cap at (2,9): the farthest tile from the
// wrap's mouths and a dead end, so the old rule put the Switch on the cap.
const ROWS = [
  '###############',
  '.....#######...',
  '##.#.#######.##',
  '##.#.#######.##',
  '##.#.#######.##',
  '##.#.#######.##',
  '##.#.#######.##',
  '##.#.#######.##',
  '##.#.#######.##',
  '##.#.#######.##',
  '####.........##',
  '###############'
];
const grid = board(ROWS);
const maze = { width: 15, height: 12, grid, start: { x: 1, y: 1 }, goal: { x: 12, y: 1 } };
const openDegree = (g: readonly (readonly boolean[])[], x: number, y: number): number => (
  [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].filter(([cx, cy]) => g[cy!]?.[cx!] === true).length
);

describe('Switch cap rule (hand-built board)', () => {
  test('the board is what the comment says', () => {
    expect(grid[1]![0]).toBe(true);
    expect(grid[1]![14]).toBe(true);
    expect(openDegree(grid, 2, 9)).toBe(1);
    expect(openDegree(grid, 2, 8)).toBe(2);
  });

  test('the generator puts the Switch on the tile before the cap, never on the cap (the old rule picked (2,9))', () => {
    const placement = placeLegacyBleedGate(maze);
    expect(placement).not.toBeNull();
    expect({ x: placement!.gate.x, y: placement!.gate.y }).toEqual({ x: 2, y: 8 });
    expect(areLegacyBleedGatesCapSafe(grid, [placement!.gate])).toBe(true);
  });

  test('the keys plan picks the same tile as the generator on the uncut board', () => {
    const placement = placeLegacyBleedGate(maze)!;
    const hidden = resolveLegacyBleedGateHiddenGrid(grid, [placement.gate]);
    const allowed = grid.flatMap((row, y) => row.flatMap((open, x) => (open ? [(y * 15) + x] : [])));
    const pick = pickStartSideSwitchTile(grid, hidden, [{ x: 0, y: 1 }, { x: 14, y: 1 }], maze.start, maze.goal, allowed, 0);
    expect(pick).toEqual({ x: 2, y: 8 });
  });

  test('judged on the drawn grid with every wrap hidden: a tile whose second neighbour is a wrap border cell is a cap', () => {
    const safety = resolveLegacyBleedGateCapSafetyGrid(grid);
    // (13,1) has two open neighbours on the raw grid, but one is the wrap's border cell (drawn as wall while unlit).
    expect(openDegree(grid, 13, 1)).toBe(2);
    expect(isLegacyBleedGateTileCapSafe(safety, { x: 13, y: 1 })).toBe(false);
    expect(isLegacyBleedGateTileCapSafe(safety, { x: 2, y: 9 })).toBe(false);
    expect(isLegacyBleedGateTileCapSafe(safety, { x: 2, y: 8 })).toBe(true);
    const onBorderMouth = { axis: 'horizontal' as const, line: 1, x: 13, y: 1 };
    expect(areLegacyBleedGatesCapSafe(grid, [onBorderMouth])).toBe(false);
  });

  test('the keys plan check refuses a plan with a Switch on a cap', () => {
    const capped = { axis: 'horizontal' as const, line: 1, x: 2, y: 9 };
    expect(checkLegacyGatedKeyPlan(maze, grid, [capped], [], [], 0)).toBeNull();
  });
});

// One shipped board per level and sweep viewport (the board a player really gets, keys-behind-Switches cut included):
// the Switch count and every Switch that sits on a drawn dead-end cap in the worst lit state.
const sweepShippedCaps = (levels: readonly number[]): { switches: number; capped: string[] } => {
  let switches = 0;
  const capped: string[] = [];
  for (const level of levels) {
    for (const viewport of SHARD_SWEEP_VIEWPORTS) {
      const seed = shardSweepSeed(level, SHARD_SWEEP_VIEWPORTS.indexOf(viewport), 0);
      const source = runLegacyMazeGenerationJob(createShippedPlayJobInput(level, viewport, seed)) as LegacyMazeSnapshot;
      const played = applyLegacyGatedKeys(source, { mode: 'play', hazardLayerOn: true, level });
      const gates = played.bleedGates ?? [];
      const worst = resolveLegacyBleedGateHiddenGrid(played.grid, gates);
      switches += gates.length;
      for (const gate of gates) {
        if (openDegree(worst, gate.x, gate.y) <= 1) capped.push(`L${level} ${viewport.name} (${gate.x},${gate.y})`);
      }
    }
  }
  return { switches, capped };
};
const levelsFrom = (from: number, to: number, step: number): number[] => (
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + (i * step))
);

describe('Switch cap rule (shipped play boards)', () => {
  test('no Switch on a drawn dead-end cap on levels 20-140 (phone 390 and 320 sweep viewports)', () => {
    const { switches, capped } = sweepShippedCaps(levelsFrom(20, 140, 8));
    // The sweep must actually meet Switches (the old rule capped most of them).
    expect(switches).toBeGreaterThanOrEqual(10);
    expect(capped).toEqual([]);
  }, 120_000);

  // Review of #825 (P2-5): the late game too, where boards are biggest and carry the most Switches; a cheap stride with
  // the last level included (scripts/analysis/switch-cap-census.ts sweeps every level 1-300: 0 of 361 on a cap).
  test('no Switch on a drawn dead-end cap on levels 146-300 (every 14th level, plus 300)', () => {
    const { switches, capped } = sweepShippedCaps([...levelsFrom(146, 286, 14), 300]);
    expect(switches).toBeGreaterThanOrEqual(10);
    expect(capped).toEqual([]);
  }, 180_000);
});