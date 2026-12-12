// Coins are the LAST thing the level plan places (Zac 2026-12-12): planned after the keys and every other pickup, in one batch,
// never on top of anything, and they change nothing else. Scarce counts pinned (7 at L200, 13 at L800, 14 at L999).
import { describe, expect, test } from 'vitest';
import { SHARD_SWEEP_VIEWPORTS, createShippedPlayJobInput, installShardsLikePlay, shardSweepSeed } from '../../scripts/analysis/lib/shardPlacementSweep';
import { coinCountForLevel, planLegacyCoins } from '../../src/legacy-runtime/legacyCoinPlan';
import { createLegacyCoinRun } from '../../src/legacy-runtime/legacyCoinRun';
import { createLegacyCoinStore } from '../../src/legacy-runtime/legacyCoinStore';
import { resolveLegacyGatedKeyReservedCells } from '../../src/legacy-runtime/legacyGatedKeyPlan';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';

const PHONE = SHARD_SWEEP_VIEWPORTS[0]!;
const playBoard = (level: number, k = 0): LegacyMazeSnapshot => applyLegacyGatedKeys(
  runLegacyMazeGenerationJob(createShippedPlayJobInput(level, PHONE, shardSweepSeed(level, 0, k))) as LegacyMazeSnapshot,
  { mode: 'play', level, hazardLayerOn: true }
);

describe('coins spawn last, in one batch, on their own', () => {
  test('the Scarce counts are unchanged: 7 at L200, 13 at L800, 14 at L999', () => {
    expect([200, 800, 999].map((l) => coinCountForLevel(l))).toEqual([7, 13, 14]);
  });

  test.each([2, 13, 30, 100, 200])('level %i: the keys and Switches are placed BEFORE the coins and the coin plan changes none of them', (level) => {
    for (let k = 0; k < 4; k += 1) {
      const maze = playBoard(level, k);
      const keysBefore = installShardsLikePlay(maze, level).run.describe().cells.map((c) => `${c.x},${c.y}`);
      const gatesBefore = JSON.stringify(maze.bleedGates ?? []);
      const gridBefore = JSON.stringify(maze.grid);
      const plan = planLegacyCoins(maze, { level, avoid: keysBefore.map((s) => ({ x: Number(s.split(',')[0]), y: Number(s.split(',')[1]) })) });
      // The same keys (and gates, and walls) after the coin plan as before it.
      expect(installShardsLikePlay(maze, level).run.describe().cells.map((c) => `${c.x},${c.y}`)).toEqual(keysBefore);
      expect(JSON.stringify(maze.bleedGates ?? [])).toBe(gatesBefore);
      expect(JSON.stringify(maze.grid)).toBe(gridBefore);
      // One batch: every coin planned in the same call, row-major, unique, none on another pickup, the start or the star.
      const reserved = resolveLegacyGatedKeyReservedCells(maze, maze.grid as boolean[][], maze.bleedGates ?? []);
      const indexes = plan.coins.map((c) => c.index);
      expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
      expect(new Set(indexes).size).toBe(indexes.length);
      for (const coin of plan.coins) {
        expect(keysBefore).not.toContain(`${coin.x},${coin.y}`);
        expect(reserved.has(coin.index)).toBe(false);
        expect(coin.x === maze.start.x && coin.y === maze.start.y).toBe(false);
        expect(coin.x === maze.goal.x && coin.y === maze.goal.y).toBe(false);
      }
    }
  });

  test('with coins on or off the run is the same for everything else: the same maze, the same keys', () => {
    const maze = playBoard(60, 1);
    const run = createLegacyCoinRun();
    const store = createLegacyCoinStore({ storage: null, scope: 'guest' });
    const keys = installShardsLikePlay(maze, 60).run.describe().cells;
    const installed = run.install(maze, { level: 60, store, avoid: keys });
    expect(installed).toBe(run.coins.length);
    expect(installShardsLikePlay(maze, 60).run.describe().cells).toEqual(keys);
  });
});
