import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dailySeedForDate } from '../../src/legacy-runtime/dailyCalendar';
import { createLegacyMaze } from '../../src/legacy-runtime/legacyMaze';
import {
  DAILY_MODE_CONFIG,
  ENDLESS_MODE_CONFIG,
  MAZER_GENERATOR_NAME,
  MAZER_MODE_CONFIGS,
  MAZER_SUBMIT_CONTRACT,
  dailyModeSizeForDate,
  mazerMazeFingerprint,
  resolveMazerLevelForSize,
  resolveMazerModeInputs,
  type MazerModeKey
} from '../../src/legacy-runtime/mazerGeneratorModes';

// Zac 2026-12-29: ONE Mazer Generator; every mode is a config that swaps the run's own random values for fixed ones.
const read = (path: string): string => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const KEY: MazerModeKey = { day: '2026-12-29', salt: 'a1b2c3d4e5f60718', tryNo: 1 };

describe('Mazer Generator: the mode configs', () => {
  it('the generator has one name', () => {
    expect(MAZER_GENERATOR_NAME).toBe('Mazer Generator');
  });

  it('Endless fixes nothing: every input stays the player run\'s own', () => {
    expect(ENDLESS_MODE_CONFIG.fixed).toBeNull();
    expect(resolveMazerModeInputs(ENDLESS_MODE_CONFIG, KEY)).toBeNull();
    expect(ENDLESS_MODE_CONFIG.levelLabel).toBeNull();
    expect(ENDLESS_MODE_CONFIG.submit).toBeNull();
  });

  it('Daily fixes the day\'s seed and size, which map to Endless level 100 at the first weekday size scale', () => {
    const inputs = resolveMazerModeInputs(DAILY_MODE_CONFIG, KEY)!;
    expect(inputs.seed).toBe(dailySeedForDate(KEY.day, KEY.salt));
    expect(inputs.size).toBe(dailyModeSizeForDate(KEY.day));
    expect(resolveMazerLevelForSize(31)).toBe(100);
    expect(inputs.level).toBe(resolveMazerLevelForSize(inputs.size));
    expect(DAILY_MODE_CONFIG.submit).toBe(MAZER_SUBMIT_CONTRACT);
    expect(DAILY_MODE_CONFIG.exposure).toBe('schedule');
  });

  it('resolving is deterministic: the same key gives the same inputs, another day or salt another seed', () => {
    expect(resolveMazerModeInputs(DAILY_MODE_CONFIG, KEY)).toEqual(resolveMazerModeInputs(DAILY_MODE_CONFIG, { ...KEY }));
    const other = resolveMazerModeInputs(DAILY_MODE_CONFIG, { ...KEY, day: '2026-12-30' })!;
    const salted = resolveMazerModeInputs(DAILY_MODE_CONFIG, { ...KEY, salt: '0000000000000001' })!;
    expect(other.seed).not.toBe(resolveMazerModeInputs(DAILY_MODE_CONFIG, KEY)!.seed);
    expect(salted.seed).not.toBe(resolveMazerModeInputs(DAILY_MODE_CONFIG, KEY)!.seed);
  });

  it('every registered mode has a unique id and a name, and a mode that sends a finish names the one contract', () => {
    expect(new Set(MAZER_MODE_CONFIGS.map((c) => c.id)).size).toBe(MAZER_MODE_CONFIGS.length);
    for (const config of MAZER_MODE_CONFIGS) {
      expect(config.name.length).toBeGreaterThan(0);
      expect([null, MAZER_SUBMIT_CONTRACT]).toContain(config.submit);
      // A mode fixes a seed AND a size together or neither: a half-fixed mode would not be one maze for everyone.
      if (config.fixed) expect(typeof config.fixed.seed).toBe('function');
      if (config.fixed) expect(typeof config.fixed.size).toBe('function');
    }
  });
});

describe('Mazer Generator: no mode logic inside the generator', () => {
  const GENERATOR_FILES = [
    'src/legacy-runtime/legacyMaze.ts',
    'src/legacy-runtime/legacyGenerationLifecycle.ts',
    'src/legacy-runtime/legacyMazeGenerationJob.ts'
  ];
  it('the generator source never names a game mode or branches on one', () => {
    for (const file of GENERATOR_FILES) {
      const source = read(file).replace(/^\s*(\/\/|\*|\/\*).*$/gm, '');
      expect(source, `${file} branches on a mode`).not.toMatch(/\bmode\s*(===|!==)\s*'(endless|daily)'/);
      expect(source, `${file} names a mode config`).not.toMatch(/MODE_CONFIG|mazerGeneratorModes|dailyCalendar|DAILY_|ENDLESS_/);
    }
  });

  it('the repo holds exactly one maze generator on the client: createLegacyMaze', () => {
    expect(typeof createLegacyMaze).toBe('function');
    const scene = read('src/scenes/MenuScene.ts');
    expect(scene).not.toMatch(/buildDailyMaze|dailyMazeCore/);
  });
});

describe('Mazer Generator: the played-maze fingerprint', () => {
  const grid = (rows: string[]): boolean[][] => rows.map((r) => [...r].map((c) => c === '1'));
  const base = { goal: { x: 3, y: 3 }, grid: grid(['1111', '1001', '1011', '1111']), height: 4, seed: 12345, start: { x: 1, y: 1 }, width: 4 };

  it('is 32 hex chars and stable', () => {
    const fp = mazerMazeFingerprint(base as never);
    expect(fp).toMatch(/^[0-9a-f]{32}$/);
    expect(mazerMazeFingerprint({ ...base } as never)).toBe(fp);
  });

  it('changes when the grid, the seed, the size or an end changes', () => {
    const fp = mazerMazeFingerprint(base as never);
    const variants = [
      { ...base, grid: grid(['1111', '1001', '1001', '1111']) },
      { ...base, seed: 12346 },
      { ...base, width: 5 },
      { ...base, start: { x: 2, y: 1 } },
      { ...base, goal: { x: 2, y: 3 } }
    ];
    for (const v of variants) expect(mazerMazeFingerprint(v as never)).not.toBe(fp);
  });
});
