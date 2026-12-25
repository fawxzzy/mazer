import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { createLegacyRuntimeMazeForMode } from '../../src/legacy-runtime/legacyGenerationLifecycle';
import { GEOMETRY_BUDGET_SATURATION_LEVEL, resolveContinuousDifficulty } from '../../src/legacy-runtime/legacyGeometryBudget';
import {
  createEmptyLegacyProgressionState,
  resolveLegacyMazeGenerationProfileForProgression
} from '../../src/legacy-runtime/legacyProgression';

const listSource = (directory: string): string[] => readdirSync(directory).flatMap((name) => {
  const path = join(directory, name);
  return statSync(path).isDirectory() ? listSource(path) : (path.endsWith('.ts') ? [path] : []);
});

describe('Phase 2 hazard hand-off stays dormant (hazard layer removed 2026-12-24)', () => {
  test('the owed hazard budget is level - saturation', () => {
    // The fringe (199 to the saturation level 288; the mastery tier that briefly extended it to 388 is gone) owes nothing to hazards either.
    for (const level of [1, 2, 50, 198, 283, 287, GEOMETRY_BUDGET_SATURATION_LEVEL - 1]) {
      expect(resolveContinuousDifficulty(level)).toMatchObject({ geometrySaturated: false, hazardBudgetLevels: 0 });
    }
    expect(GEOMETRY_BUDGET_SATURATION_LEVEL).toBe(288);
    for (const level of [GEOMETRY_BUDGET_SATURATION_LEVEL, GEOMETRY_BUDGET_SATURATION_LEVEL + 1, 300, 388, 500, 1000, 1_000_000]) {
      const handoff = resolveContinuousDifficulty(level);
      expect(handoff.geometrySaturated).toBe(true);
      expect(handoff.hazardBudgetLevels).toBe(level - GEOMETRY_BUDGET_SATURATION_LEVEL);
    }
  });

  test('no generated maze or generation profile at any ladder level carries hazard data', () => {
    const baseline = createEmptyLegacyProgressionState().tracks.player;
    for (const level of [1, 2, 40, 99, 100, GEOMETRY_BUDGET_SATURATION_LEVEL, GEOMETRY_BUDGET_SATURATION_LEVEL + 1, 300, 5000]) {
      const track = { ...baseline, level: String(level), targetComplexity: Math.min(400, 8 + ((level - 1) * 4)) };
      const profile = resolveLegacyMazeGenerationProfileForProgression(track);
      const maze = createLegacyRuntimeMazeForMode('play', 35, 99 + level, profile, {}, 23 / 51);
      const serialized = JSON.stringify({ profile, maze });
      expect(serialized).not.toMatch(/hazard|enem(y|ies)|obstacle/i);
    }
  });

  test('the hazard layer flag, lab boot and world clock are gone (removed 2026-12-24): nothing in src names them', () => {
    const root = join(__dirname, '..', '..', 'src');
    const offenders: string[] = [];
    for (const file of listSource(root)) {
      const source = readFileSync(file, 'utf8');
      if (/legacyHazardLayerFlag|legacyHazardLabBoot|legacyWorldClock|resolveHazardLayerEnabled|HAZARD_LAYER_BUILD_DEFAULT|hazardLab|lab=hazards/.test(source)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  }, 60_000);

  test('the hazard graph adapter is imported only by the shard run and the gated-key run helpers', () => {
    const root = join(__dirname, '..', '..', 'src');
    const importers = listSource(root).filter((file) => (
      !file.endsWith('legacyHazardGraphAdapter.ts')
      && /legacyHazardGraphAdapter/.test(readFileSync(file, 'utf8'))
    )).map((file) => file.split(/[\\/]/).pop()).sort();
    expect(importers).toEqual(['legacyShardRun.ts']);
  }, 60_000);
});
