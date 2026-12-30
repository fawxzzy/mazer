import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dailySeedForDate } from '../../src/legacy-runtime/dailyCalendar';
import { dailyModeSizeForDate } from '../../src/legacy-runtime/mazerGeneratorModes';
import {
  createDailyGameRun,
  createDailyGameTrack,
  DAILY_GAME_LEVEL_LABEL,
  resolveDailyGameExposureStage,
  resolveDailyGameLevel
} from '../../src/legacy-runtime/dailyGameRun';
import { createLegacyLevelPreviewProgressionState } from '../../src/legacy-runtime/legacyLevelPreview';
import { resolveHazardPreviewSeedRecord } from '../../src/legacy-runtime/legacyShardHint';
import { resolveHazardExposureStage } from '../../src/mazer-core/hazards/exposure';

const DAYS = ['2026-12-28', '2026-12-29', '2026-12-31', '2027-01-02', '2027-01-03'];

const sourceFiles = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? sourceFiles(path) : /\.(ts|mjs)$/.test(name) ? [path] : [];
});

describe('Daily try = an Endless level with Daily values (dailyGameRun.ts)', () => {
  it('labels the build-in "DAILY LEVEL"', () => {
    expect(DAILY_GAME_LEVEL_LABEL).toBe('DAILY LEVEL');
  });

  it('maps the ladder size to the Endless level of that board size (31 = level 100, Zac\'s pick)', () => {
    expect(resolveDailyGameLevel(31)).toBe(100);
    expect(resolveDailyGameLevel(33)).toBe(125);
    expect(resolveDailyGameLevel(35)).toBe(146);
    expect(resolveDailyGameLevel(37)).toBe(166);
    for (let size = 23; size < 41; size += 2) {
      expect(resolveDailyGameLevel(size + 2)).toBeGreaterThan(resolveDailyGameLevel(size));
    }
  });

  it('the Daily track is the track a player standing at that level has (the level-preview track)', () => {
    expect(createDailyGameTrack(100)).toEqual(createLegacyLevelPreviewProgressionState(100).tracks.player);
    expect(createDailyGameTrack(100).level).toBe('100');
  });

  it('a try carries only values: the day\'s seed, the ladder size and its level', () => {
    for (const day of DAYS) {
      const run = createDailyGameRun(day, 'a1', 1);
      expect(run.seed).toBe(dailySeedForDate(day, 'a1'));
      expect(run.size).toBe(dailyModeSizeForDate(day));
      expect(run.level).toBe(resolveDailyGameLevel(run.size));
      expect(run.track.level).toBe(String(run.level));
      expect(run).not.toHaveProperty('maze');
    }
    expect(createDailyGameRun(DAYS[0]!, 'a1', 1).seed).not.toBe(createDailyGameRun(DAYS[0]!, 'b2', 1).seed);
  });

  it('the key and Switch stage is the schedule stage for the Daily level, the same for every player', () => {
    // Endless reads the player's own exposure record; a Daily must not (a newer player would get fewer keys on the same
    // day's maze). The stage is the one a player who reached that level by the schedule has (the level-preview record).
    for (const level of [1, 50, 100, 140]) {
      expect(resolveDailyGameExposureStage(level)).toBe(resolveHazardExposureStage(resolveHazardPreviewSeedRecord(level), level));
    }
    const run = createDailyGameRun(DAYS[0]!, 'a1', 1);
    expect(run.exposureStage).toBe(resolveDailyGameExposureStage(run.level));
    expect(createDailyGameRun(DAYS[0]!, 'b2', 1).exposureStage).toBe(run.exposureStage);
    expect(resolveDailyGameExposureStage(100)).toBeGreaterThan(0);
  });

  it('writes the game\'s steps as U/D/L/R letters, wraps as the short way round, diagonals x then y', () => {
    const run = createDailyGameRun(DAYS[0]!, '', 1);
    run.noteStep({ x: 3, y: 3 }, { x: 4, y: 3 }, 21, 45);
    run.noteStep({ x: 4, y: 3 }, { x: 4, y: 2 }, 21, 45);
    run.noteStep({ x: 0, y: 2 }, { x: 20, y: 2 }, 21, 45);
    run.noteStep({ x: 5, y: 44 }, { x: 5, y: 0 }, 21, 45);
    run.noteStep({ x: 5, y: 5 }, { x: 6, y: 6 }, 21, 45);
    expect(run.moves()).toBe('RULDRD');
    run.reset();
    expect(run.moves()).toBe('');
  });

  // Zac 2026-12-28: "why is it using DIFFERENT code". The Daily used to be built by the Daily core and injected as a
  // precomputed maze with pinned keys; it must be built by the Mazer Generator. No second maze source may come back.
  it('no Daily maze source outside the Mazer Generator: no core maze handed to the game, no pinned keys', () => {
    const banned = /dailyMazeToGameMaze|pinLegacyGatedKeys|isLegacyGatedKeysPinned|withLegacyRequestGeneration/;
    const hits = sourceFiles(join(__dirname, '../../src')).filter((path) => banned.test(readFileSync(path, 'utf8')));
    expect(hits).toEqual([]);
    const scene = readFileSync(join(__dirname, '../../src/scenes/MenuScene.ts'), 'utf8');
    expect(scene).not.toMatch(/dailyGame\.maze\(\)/);
    expect(scene).toMatch(/const daily = mode === 'play' \? this\.dailyGame\.generation\(\) : null;/);
    const host = readFileSync(join(__dirname, '../../src/legacy-runtime/legacyDailyGameHost.ts'), 'utf8');
    expect(host).not.toMatch(/buildDailyMaze/);
  });
});
