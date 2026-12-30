// Zac 2026-12-29: "Keep coins out of Daily levels always ... a setting in the Daily mode config on the one Mazer Generator, not separate code."
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { SHARD_SWEEP_VIEWPORTS, createShippedPlayJobInput } from '../../scripts/analysis/lib/shardPlacementSweep';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import {
  DAILY_MODE_CONFIG,
  ENDLESS_MODE_CONFIG,
  MAZER_MODE_CONFIGS,
  mazerMazeFingerprint,
  planMazerModeCoins,
  resolveMazerModeInputs
} from '../../src/legacy-runtime/mazerGeneratorModes';

const read = (path: string): string => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const SALT = 'a1b2c3d4e5f60718';
/** 14 days: every weekday twice, across a month end and a year end. */
const DAYS = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'];
const VIEWPORTS = SHARD_SWEEP_VIEWPORTS.slice(0, 2);

const dailyMaze = (day: string, tryNo: number, viewport: (typeof VIEWPORTS)[number]) => {
  const inputs = resolveMazerModeInputs(DAILY_MODE_CONFIG, { day, salt: SALT, tryNo })!;
  const source = runLegacyMazeGenerationJob(createShippedPlayJobInput(inputs.level, viewport, inputs.seed)) as LegacyMazeSnapshot;
  return { inputs, maze: applyLegacyGatedKeys(source, { mode: 'play', level: inputs.level }) };
};

describe('Daily mode config: coins none (one setting, no Daily-only code)', () => {
  test('the config says so; Endless keeps the level ladder', () => {
    expect(DAILY_MODE_CONFIG.coins).toBe('none');
    expect(ENDLESS_MODE_CONFIG.coins).toBe('by-level');
    for (const config of MAZER_MODE_CONFIGS) expect(['by-level', 'none']).toContain(config.coins);
  });

  test('every date x viewport: the Daily maze plans zero coins, the same maze under Endless would hold coins', () => {
    let endlessWithCoins = 0;
    for (const day of DAYS) {
      for (const viewport of VIEWPORTS) {
        const { inputs, maze } = dailyMaze(day, 1, viewport);
        expect(planMazerModeCoins(DAILY_MODE_CONFIG, maze, { level: inputs.level }).coins, `${day} ${viewport.name ?? ''}`).toHaveLength(0);
        if (planMazerModeCoins(ENDLESS_MODE_CONFIG, maze, { level: inputs.level }).coins.length > 0) endlessWithCoins += 1;
      }
    }
    expect(endlessWithCoins).toBeGreaterThan(0);
  });

  test('every Endless tier still gets coins (level 2 up), Daily gets none at the same levels', () => {
    for (const level of [2, 5, 13, 30, 60, 100, 200]) {
      const maze = applyLegacyGatedKeys(
        runLegacyMazeGenerationJob(createShippedPlayJobInput(level, VIEWPORTS[0]!, 7)) as LegacyMazeSnapshot,
        { mode: 'play', level }
      );
      expect(planMazerModeCoins(ENDLESS_MODE_CONFIG, maze, { level }).coins.length, `endless L${level}`).toBeGreaterThan(0);
      expect(planMazerModeCoins(DAILY_MODE_CONFIG, maze, { level }).coins, `daily L${level}`).toHaveLength(0);
    }
  });

  test('the coin setting never changes the maze: the Daily maze fingerprint is the golden below', () => {
    const got = ['2026-12-29', '2026-12-30', '2027-01-02'].map((day) => mazerMazeFingerprint(dailyMaze(day, 1, VIEWPORTS[0]!).maze));
    expect(got).toEqual(DAILY_GOLDEN);
  });

  test('the scene decides from the mode config, not from a Daily check; the generator never names coins', () => {
    const scene = read('src/scenes/MenuScene.ts');
    const install = scene.slice(scene.indexOf('private installLegacyCoinLayer'), scene.indexOf('private installLegacyLevelStars'));
    expect(install).toContain("modeConfig().coins === 'none'");
    expect(install).not.toMatch(/dailyGame\.isActive\(\)/);
    for (const file of ['src/legacy-runtime/legacyMaze.ts', 'src/legacy-runtime/legacyGenerationLifecycle.ts', 'src/legacy-runtime/legacyMazeGenerationJob.ts']) {
      expect(read(file).replace(/^\s*(\/\/|\*|\/\*).*$/gm, ''), file).not.toMatch(/coin/i);
    }
  });
});

// Re-pinned 2026-12-29 with the Daily size ladder 31..37 (DAILY_MODE_SIZE_BY_WEEKDAY, Zac's L100 pick); the old goldens were the 15..25 ladder.
const DAILY_GOLDEN: string[] = ['eebc6ed6e2142827e1142694e0142501', 'f264f5322654e6632554e4d02c54efd5', '3fb2398534ded72035ded8b33adee092'];
