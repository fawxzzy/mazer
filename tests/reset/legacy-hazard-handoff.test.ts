import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { createLegacyRuntimeMazeForMode } from '../../src/legacy-runtime/legacyGenerationLifecycle';
import { GEOMETRY_BUDGET_SATURATION_LEVEL, resolveContinuousDifficulty } from '../../src/legacy-runtime/legacyGeometryBudget';
import { HAZARD_LAYER_BUILD_DEFAULT, resolveHazardLayerEnabled } from '../../src/legacy-runtime/legacyHazardLayerFlag';
import {
  createEmptyLegacyProgressionState,
  resolveLegacyMazeGenerationProfileForProgression
} from '../../src/legacy-runtime/legacyProgression';

const listSource = (directory: string): string[] => readdirSync(directory).flatMap((name) => {
  const path = join(directory, name);
  return statSync(path).isDirectory() ? listSource(path) : (path.endsWith('.ts') ? [path] : []);
});

describe('Phase 2 hazard hand-off stays dormant', () => {
  test('the build default is on (H9) but the bare call is false outside a browser', () => {
    expect(HAZARD_LAYER_BUILD_DEFAULT).toBe(true);
    expect(resolveHazardLayerEnabled()).toBe(false);
  });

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

  test('only the scene boot glue, the lab level route and the new H1 modules touch the flag; no geometry or generation module does', () => {
    const root = join(__dirname, '..', '..', 'src');
    const allowed = new Set([
      'legacyHazardLayerFlag.ts',
      'legacyHazardLabBoot.ts',
      'legacyWorldClock.ts',
      'legacyLevelPreview.ts',
      'MenuScene.ts'
    ]);
    const offenders: string[] = [];
    for (const file of listSource(root)) {
      const source = readFileSync(file, 'utf8');
      if (/legacyHazardLayerFlag|legacyHazardLabBoot|legacyWorldClock|resolveHazardLayerEnabled|HAZARD_LAYER_BUILD_DEFAULT|hazardLab\b/.test(source)) {
        if (!allowed.has(file.split(/[\\/]/).pop()!)) { offenders.push(file); }
      }
    }
    expect(offenders).toEqual([]);
  }, 60_000);

  test('the draft hazard graph adapter is imported only by the H2 overlay and the H8 shard run; the overlay only by the worker job and the gate controller', () => {
    const root = join(__dirname, '..', '..', 'src');
    const importers = listSource(root).filter((file) => (
      !file.endsWith('legacyHazardGraphAdapter.ts')
      && /legacyHazardGraphAdapter/.test(readFileSync(file, 'utf8'))
    )).map((file) => file.split(/[\\/]/).pop()).sort();
    // H8 shards UI v1: the play-side shard run builds the same hazard graph to place the shards.
    expect(importers).toEqual(['legacyHazardOverlay.ts', 'legacyShardRun.ts']);
    // Slice H3: the maze worker job runs the overlay off the main thread and the Pulse Gate controller
    // is the main-thread fallback. No scene imports it directly (the scene only sees the controller).
    const overlayImporters = listSource(root).filter((file) => (
      !file.endsWith('legacyHazardOverlay.ts')
      && /legacyHazardOverlay/.test(readFileSync(file, 'utf8'))
    )).map((file) => file.split(/[\\/]/).pop()).sort();
    expect(overlayImporters).toEqual(['legacyHazardGateController.ts', 'legacyMazeGenerationJob.ts']);
  }, 60_000);
});
