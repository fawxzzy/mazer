import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  PLACEMENT_CENSUS_VIEWPORTS,
  checkPlacementCensus,
  placementCensusSeed,
  runPlacementCensusBoard,
  type PlacementCensusInput
} from '../../scripts/analysis/lib/placementCensus';
import type { LegacyCoinPlan } from '../../src/legacy-runtime/legacyCoinPlan';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { yieldToRunner } from '../fixtures/yieldToRunner';

// Shard + coin placement census (2026-12-18): every board a player really gets, at every viewport of the Switch-guarantee
// census, has its full shard and coin count on reachable, unreserved, non-overlapping floor outside the HUD footprint.
// Part 1 proves the checker flags each fault (so a clean census means something); part 2 runs the shipped path.

// 9 x 5 board; a wall column at x = 4 except row 2 keeps one corridor. The edge columns are floor on different rows (0: y <= 1,
// 8: y >= 3), so no wrap joins the two sides.
const GRID: boolean[][] = Array.from({ length: 5 }, (_, y) => Array.from({ length: 9 }, (_, x) => (x === 0 ? y <= 1 : x === 8 ? y >= 3 : x !== 4 || y === 2)));
const MAZE = { width: 9, height: 5, grid: GRID, start: { x: 0, y: 0 }, goal: { x: 8, y: 4 }, seed: 7, bleedGates: [], hudKeepOut: [{ left: 6, top: 0, cols: 3, rows: 1 }] } as unknown as LegacyMazeSnapshot;

const plan = (coins: readonly (readonly [number, number])[], spacing = 3, eligible = 40): LegacyCoinPlan => ({
  level: 13,
  coins: coins.map(([x, y]) => ({ x, y, index: (y * 9) + x, id: `c${x}-${y}`, onRoute: false })),
  wanted: coins.length,
  eligible,
  spacing
});
const base = (over: Partial<PlacementCensusInput> = {}): PlacementCensusInput => ({
  maze: MAZE, level: 13, shardsAsked: 0, shards: [], shardStatus: 'placed', coinPlan: plan([[1, 3], [7, 3]]), gateCells: [], ...over
});
// cappedCoinCount(13, 40) = min(2, floor(40 * 0.12) = 4) = 2 coins.

describe('placement census checker', () => {
  it('a clean board has no flags', () => {
    expect(checkPlacementCensus(base({ shardsAsked: 1, shards: [{ x: 2, y: 4 }] }))).toEqual([]);
  });

  it.each([
    ['shard-off-board', { shardsAsked: 1, shards: [{ x: 9, y: 0 }] }],
    ['shard-wall', { shardsAsked: 1, shards: [{ x: 4, y: 0 }] }],
    ['shard-reserved', { shardsAsked: 1, shards: [{ x: 0, y: 0 }] }],
    ['shard-overlap', { shardsAsked: 2, shards: [{ x: 2, y: 4 }, { x: 2, y: 4 }] }],
    ['shard-hud', { shardsAsked: 1, shards: [{ x: 7, y: 0 }] }],
    ['shard-missing', { shardsAsked: 2, shards: [{ x: 2, y: 4 }] }],
    ['shard-missing', { shardsAsked: 1, shards: [], shardStatus: 'unsolvable' }],
    ['shard-extra', { shardsAsked: 0, shards: [{ x: 2, y: 4 }] }],
    ['coin-off-board', { coinPlan: plan([[1, 3], [-1, 3]]) }],
    ['coin-wall', { coinPlan: plan([[1, 3], [4, 0]]) }],
    ['coin-reserved', { coinPlan: plan([[1, 3], [8, 4]]) }],
    ['coin-on-shard', { shardsAsked: 1, shards: [{ x: 1, y: 3 }] }],
    ['coin-on-gate', { gateCells: [{ x: 7, y: 3 }] }],
    ['coin-overlap', { coinPlan: plan([[1, 3], [1, 3]]) }],
    ['coin-spacing', { coinPlan: plan([[1, 3], [2, 3]]) }],
    ['coin-hud', { coinPlan: plan([[1, 3], [6, 0]]) }],
    ['coin-missing', { coinPlan: plan([[1, 3]]) }],
    ['coin-over-cap', { coinPlan: plan([[1, 3], [7, 3], [1, 0]]) }],
    ['coin-early', { level: 1, coinPlan: plan([[1, 3]]) }]
  ] as const)('flags %s', (flag, over) => {
    expect(checkPlacementCensus(base(over as Partial<PlacementCensusInput>))).toContain(flag);
  });

  it('flags a shard or coin cut off from the start (shard: every wrap open; coin: nothing lit)', () => {
    const walled = GRID.map((row, y) => row.map((open, x) => (x === 4 && y === 2 ? false : open)));
    const maze = { ...MAZE, grid: walled } as unknown as LegacyMazeSnapshot;
    const flags = checkPlacementCensus(base({ maze, shardsAsked: 1, shards: [{ x: 6, y: 4 }], coinPlan: plan([[1, 3], [7, 3]]) }));
    expect(flags).toEqual(expect.arrayContaining(['shard-unreachable', 'coin-unreachable']));
  });
});

describe('placement census viewport list', () => {
  it('equals the nine viewports of the Switch-guarantee census script and test', () => {
    const script = readFileSync('scripts/analysis/switch-viewport-census.ts', 'utf8');
    const guarantee = readFileSync('tests/legacy-runtime/switchLevelGuarantee.test.ts', 'utf8');
    expect(PLACEMENT_CENSUS_VIEWPORTS).toHaveLength(9);
    for (const vp of PLACEMENT_CENSUS_VIEWPORTS) {
      const needle = `width: ${vp.width}, height: ${vp.height}`;
      expect(script, `script ${vp.name}`).toContain(needle);
      expect(guarantee, `guarantee test ${vp.name}`).toContain(needle);
    }
  });
});

describe('placement census on shipped boards', () => {
  // One level per zone: coins only (L2), the median player (L13), first key + hazards (L30), a Switch level (L22, L59),
  // and the far zone (L123). Seed index 0 of the census seeds, every viewport.
  const LEVELS = [2, 13, 22, 30, 59, 123];

  it('every board has its full shard and coin count on clean floor at every viewport', async () => {
    const bad: string[] = [];
    let boards = 0;
    for (const level of LEVELS) {
      for (const vp of PLACEMENT_CENSUS_VIEWPORTS) {
        await yieldToRunner();
        const row = runPlacementCensusBoard(level, vp, placementCensusSeed(level, 0));
        boards += 1;
        if (row.flags.length > 0) bad.push(`L${level}@${vp.name}#${row.seed}: ${row.flags.join(',')}`);
      }
    }
    expect(boards).toBe(LEVELS.length * 9);
    expect(bad).toEqual([]);
  }, 300_000);
});
