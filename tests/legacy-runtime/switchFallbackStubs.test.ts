import { describe, expect, it } from 'vitest';
import { LADDER_BOARDS, generateLadderMaze, seedForIndex } from '../../scripts/analysis/lib/progressionLadderSampling';
import { createShippedPlayJobInput } from '../../scripts/analysis/lib/shardPlacementSweep';
import { cleanFallbackOneTileStubs } from '../../src/legacy-runtime/legacyGuaranteeStubPass';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { measureFelt } from '../../src/legacy-runtime/legacyMazeFeltDifficulty';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { collectOneTileStubs } from '../../src/legacy-runtime/legacyMazeStubs';
import { yieldToRunner } from '../fixtures/yieldToRunner';

// MAZER-GEN-037 follow-up: the Switch-guarantee fallback keeps no one-tile stub (it used to keep the endpoint nub the
// tuner could not clear: phone L152 seed 9, about 20 of the 208 fallbacks of the L20-200 x 9 viewport x 2 seed census),
// and no board other than a stub-carrying fallback changed by a single cell.
const VIEWPORTS = {
  '320': { name: '320', width: 320, height: 568 },
  '390': { name: '390', width: 390, height: 844 },
  '430': { name: '430', width: 430, height: 932 },
  land844: { name: 'land844', width: 844, height: 390 },
  land568: { name: 'land568', width: 568, height: 320 },
  tab768: { name: 'tab768', width: 768, height: 1024 },
  desk1280: { name: 'desk1280', width: 1280, height: 720 },
  desk1920: { name: 'desk1920', width: 1920, height: 1080 },
  square800: { name: 'square800', width: 800, height: 800 }
} as const;
type Viewport = keyof typeof VIEWPORTS;

const generate = (level: number, vp: Viewport, seed: number): LegacyMazeSnapshot => (
  runLegacyMazeGenerationJob(createShippedPlayJobInput(level, VIEWPORTS[vp], seed)) as LegacyMazeSnapshot
);
// The census grid hash (scripts/analysis/switch-viewport-census.ts), measured at origin/main 73d13188 before this change.
const gridHash = async (maze: LegacyMazeSnapshot): Promise<string> => {
  const { createHash } = await import('node:crypto');
  const cells = maze.grid.map((row) => row.map((open) => (open ? '1' : '0')).join('')).join('/');
  return createHash('sha1').update(`${maze.width}x${maze.height}:${maze.start.x},${maze.start.y}>${maze.goal.x},${maze.goal.y}:${cells}`).digest('hex').slice(0, 16);
};

// [level, viewport, seed, grid hash at 73d13188]: boards on their window (selectedDistance 0), spread over viewports and zones.
const ON_WINDOW_BASELINE: ReadonlyArray<readonly [number, Viewport, number, string]> = [
  [22, 'land844', 1174221, 'f65fb7e8d3e6965e'],
  [57, '320', 1451386, '412b1742cb606b1c'],
  [80, '320', 17119386, '3043d99439b57fa1'],
  [95, 'square800', 17238171, 'a164051a51726ad3'],
  [113, '430', 17380713, '206ddb6d051634a9'],
  [133, 'tab768', 2053230, '7765d229ae54882d'],
  [148, 'land844', 2172015, '777197da4cd6d27f'],
  [160, '390', 17752906, 'e1734f8c4a6b9654'],
  [175, '390', 17871691, '2b5dce5c69b81f94'],
  [185, 'desk1920', 2465018, '0720b846ec73fe50']
];
// Fallbacks (off their window, Switch kept) that had no one-tile stub: untouched too.
const CLEAN_FALLBACK_BASELINE: ReadonlyArray<readonly [number, Viewport, number, string]> = [
  [22, '320', 1174221, '8ee3b316cb5046c0'],
  [34, 'square800', 16755112, 'b3830e6d4c722c39'],
  [74, '320', 17071872, '9565b748de0b6b58'],
  [91, '320', 1720632, 'eea7bd6a20caf38d']
];
// Fallbacks that carried a one-tile stub at 73d13188 (their grid hash changed on purpose).
const STUB_FALLBACKS: ReadonlyArray<readonly [number, Viewport, number]> = [
  [22, '430', 1174221], [22, 'tab768', 16660084], [31, '390', 1245492], [34, 'land844', 1269249], [53, '320', 1419710],
  [56, 'desk1280', 1443467], [74, 'land844', 17071872], [80, 'square800', 17119386], [81, 'square800', 1641442],
  [83, '320', 17143143], [84, 'land844', 17151062], [104, '390', 17309442], [167, 'land568', 2322476]
];

describe('MAZER-GEN-037 fallback boards carry no one-tile stub', () => {
  it('phone L152 seed 9 (the reviewer repro) has no one-tile stub and still carries its Switch', () => {
    const maze = generateLadderMaze(152, LADDER_BOARDS[0]!, seedForIndex(9));
    expect(collectOneTileStubs(maze)).toEqual([]);
    expect(maze.bleedGates?.length ?? 0).toBeGreaterThan(0);
  }, 60_000);

  it('boards that were stub-carrying fallbacks keep their Switch, lose the stub and stay a fallback', async () => {
    const bad: string[] = [];
    for (const [level, vp, seed] of STUB_FALLBACKS) {
      await yieldToRunner();
      const maze = generate(level, vp, seed);
      const label = `L${level}@${vp}#${seed}`;
      if (collectOneTileStubs(maze).length > 0) { bad.push(`${label} stub`); }
      if ((maze.bleedGates?.length ?? 0) === 0) { bad.push(`${label} no Switch`); }
      if ((maze.generation?.selection?.selectedDistance ?? 0) <= 0) { bad.push(`${label} not a fallback`); }
    }
    expect(bad).toEqual([]);
  }, 240_000);

  it('byte identity: every board that is not a stub-carrying fallback has the grid it had at origin/main 73d13188', async () => {
    const changed: string[] = [];
    for (const [level, vp, seed, hash] of [...ON_WINDOW_BASELINE, ...CLEAN_FALLBACK_BASELINE]) {
      await yieldToRunner();
      if (await gridHash(generate(level, vp, seed)) !== hash) { changed.push(`L${level}@${vp}#${seed}`); }
    }
    expect(changed).toEqual([]);
  }, 240_000);
});

describe('cleanFallbackOneTileStubs', () => {
  it('returns the SAME object for a board with no one-tile stub, and for a board with no Switch', () => {
    const clean = generateLadderMaze(152, LADDER_BOARDS[0]!, seedForIndex(9));
    expect(cleanFallbackOneTileStubs(clean).maze).toBe(clean);
    const gateless = { ...clean, bleedGates: [] };
    expect(cleanFallbackOneTileStubs(gateless).maze).toBe(gateless);
  }, 60_000);

  it('clears injected nubs without moving the felt steps, the endpoints or any Switch saving; never leaves more stubs', () => {
    const source = generate(104, '390', 17309442);
    expect((source.bleedGates?.length ?? 0)).toBeGreaterThan(0);
    const { width, height } = source;
    const savings = (maze: LegacyMazeSnapshot): unknown => maze.bleedGates?.map((gate) => [gate.gatedSaving, gate.ungatedSaving]);
    let tried = 0;
    let cleared = 0;
    // Inject a one-tile nub (open a non-border wall cell that touches exactly one floor cell), a spread of spots.
    for (let y = 2; y < height - 2 && tried < 40; y += 1) {
      for (let x = 2; x < width - 2 && tried < 40; x += 1) {
        if (source.grid[y]![x] || (x + (y * 3)) % 7 !== 0) { continue; }
        const grid = source.grid.map((row) => row.slice());
        grid[y]![x] = true;
        const injected = { ...source, grid };
        const before = collectOneTileStubs(injected);
        if (!before.some((stub) => stub.tip.x === x && stub.tip.y === y)) { continue; }
        tried += 1;
        const result = cleanFallbackOneTileStubs(injected);
        const after = collectOneTileStubs(result.maze).length;
        expect(after).toBeLessThanOrEqual(before.length);
        if (after < before.length) { cleared += 1; }
        expect(measureFelt(result.maze).steps).toBe(measureFelt(injected).steps);
        expect(result.maze.start).toEqual(injected.start);
        expect(result.maze.goal).toEqual(injected.goal);
        expect(savings(result.maze)).toEqual(savings(injected));
      }
    }
    expect(tried).toBeGreaterThan(10);
    expect(cleared).toBeGreaterThan(0);
  }, 120_000);
});
