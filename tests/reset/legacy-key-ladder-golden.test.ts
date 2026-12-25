// Golden pin for the Endless Key ladder (Zac 2026-12-24: only Keys and Switches remain). It records, for fixed seeds, what a
// player really gets: the allocation (keys per level and exposure stage), the generated play maze (cut by the gated-key step) and
// the placed Keys. Any later cleanup of the signed hazard schedule / exposure code that changes one byte of this fails here, so a
// "collapse the hazard core" change can be proven byte-identical instead of argued.
//
//   default            : allocation for levels 1..1000 x stage {none,0,1}, plus the maze/key hashes of a sampled level set
//   GOLDEN_FULL=1      : every level 5..250 (about 90 s)
//   GOLDEN_UPDATE=1    : rewrite tests/fixtures/legacy-key-ladder-golden.json (only for a deliberate ladder change)
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import { GEOMETRY_BUDGET_SATURATION_LEVEL } from '../../src/legacy-runtime/legacyGeometryBudget';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { allocateHazardUnits } from '../../src/mazer-core/hazards';
import {
  SHARD_SWEEP_VIEWPORTS,
  createShippedPlayJobInput,
  installShardsLikePlay,
  shardSweepSeed
} from '../../scripts/analysis/lib/shardPlacementSweep';

const FIXTURE = join(process.cwd(), 'tests/fixtures/legacy-key-ladder-golden.json');
const FIRST_LEVEL = 5;
const LAST_LEVEL = 250;
const SAMPLED = new Set<number>([
  5, 9, 10, 11, 12, 13, 14, 20, 21, 25, 30, 33, 40, 50, 60, 75, 99, 100, 101, 102, 120, 150, 199, 200, 225, 250
]);
const UPDATE = process.env.GOLDEN_UPDATE === '1';
const FULL = process.env.GOLDEN_FULL === '1' || UPDATE;

interface GoldenFile {
  readonly note: string;
  readonly allocation: Record<string, string>;
  readonly boards: Record<string, string>;
}

const sha = (value: unknown): string => createHash('sha1').update(JSON.stringify(value)).digest('hex').slice(0, 16);

const allocationHashes = (): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const stage of [undefined, 0, 1] as const) {
    const rows: unknown[] = [];
    for (let level = 1; level <= 1000; level += 1) {
      const a = allocateHazardUnits(level, { saturationLevel: GEOMETRY_BUDGET_SATURATION_LEVEL, exposureStage: stage });
      // What the live game reads from an allocation: the key count, the first-encounter kind, the stages and the saturation flag.
      rows.push([level, a.shards, a.firstEncounter, a.scheduledStage, a.exposureStage, a.allocationLevel, a.saturated]);
    }
    out[`stage=${String(stage)}`] = sha(rows);
  }
  return out;
};

const boardHash = (level: number): string => {
  const phone = SHARD_SWEEP_VIEWPORTS[0]!;
  const maze = applyLegacyGatedKeys(
    runLegacyMazeGenerationJob(createShippedPlayJobInput(level, phone, shardSweepSeed(level, 0, 0))) as LegacyMazeSnapshot,
    { mode: 'play', level }
  );
  const { run } = installShardsLikePlay(maze, level);
  const info = run.describe();
  return sha({
    grid: maze.grid.map((row) => row.map((cell) => (cell ? 1 : 0)).join('')),
    start: maze.start,
    goal: maze.goal,
    bleedGates: maze.bleedGates ?? null,
    keys: { status: info.status, count: info.count, locked: info.locked, cells: info.cells, digest: info.digest, routeTicks: info.routeTicks, inBand: info.inBand, rejections: info.rejections }
  });
};

const readFixture = (): GoldenFile => JSON.parse(readFileSync(FIXTURE, 'utf8')) as GoldenFile;

describe('Endless Key ladder golden (allocation + generated boards + placed Keys)', () => {
  test('allocation for levels 1..1000 at every exposure stage matches the golden', () => {
    const actual = allocationHashes();
    if (UPDATE) {
      const boards: Record<string, string> = {};
      for (let level = FIRST_LEVEL; level <= LAST_LEVEL; level += 1) boards[String(level)] = boardHash(level);
      mkdirSync(dirname(FIXTURE), { recursive: true });
      writeFileSync(FIXTURE, `${JSON.stringify({
        note: 'Captured on origin/main b1cf1934 (after #921), before the 2026-12-25 hazard cleanup. Phone 390x844, seed shardSweepSeed(level,0,0), play mode, applyLegacyGatedKeys + installShardsLikePlay. Update only for a deliberate ladder change.',
        allocation: actual,
        boards
      }, null, 2)}\n`);
    }
    expect(existsSync(FIXTURE)).toBe(true);
    expect(actual).toEqual(readFixture().allocation);
  });

  test(`generated play boards and placed Keys match the golden (${FULL ? `every level ${FIRST_LEVEL}..${LAST_LEVEL}` : `${SAMPLED.size} sampled levels`})`, () => {
    const golden = readFixture().boards;
    const levels: number[] = [];
    for (let level = FIRST_LEVEL; level <= LAST_LEVEL; level += 1) {
      if (FULL || SAMPLED.has(level)) levels.push(level);
    }
    const mismatched = levels.filter((level) => boardHash(level) !== golden[String(level)]);
    expect(mismatched).toEqual([]);
    expect(Object.keys(golden)).toHaveLength(LAST_LEVEL - FIRST_LEVEL + 1);
  }, 300_000);
});
