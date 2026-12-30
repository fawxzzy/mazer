import { describe, expect, it, vi } from 'vitest';
import { DAILY_MODE_CONFIG, resolveMazerModeInputs } from '../../src/legacy-runtime/mazerGeneratorModes';
import {
  MAZER_SHAPE_BOUNDS,
  mazerBoardCells,
  parseMazerDeviceShape,
  resolveMazerGeneration,
  resolveMazerLevelScale,
  verifyMazerSubmission,
  type MazerDeviceShape
} from '../../src/legacy-runtime/mazerGeneratorReplay';
import { clientFinishFor, weekDays } from './mazerFinishHelper';
import { dailyShapeForScreen, type RealScreen } from './mazerScreenShapeHelper';

vi.mock('phaser', () => ({ default: { Renderer: { Canvas: { SetTransform: () => true } } } }));

/*
 * Reviewer HOLD on PR 966 (2026-12-30): the server's shape bounds (a 60-cell HUD keep-out) refused real small phones (a 320x568
 * phone builds 68 / 68 / 72 keep-out cells on Fri / Sat / Sun), so a player there could never verify the Daily. The root-cause
 * pattern: a bound chosen from a few hand-made shapes instead of from what the real resolvers produce. This file sweeps screen
 * sizes through the SAME resolvers the scene uses (mazerScreenShapeHelper.ts) and asserts the bounds refuse none of them.
 * Zac 2026-12-29/30: "each device uses its own shape"; a small screen must still be able to play and verify the Daily.
 */
const SALT = 'a1b2c3d4e5f60718';
const WEEK = weekDays('2027-01-04');
const key = (day: string) => ({ day, salt: SALT, tryNo: 1 });

/** Why the server would refuse `shape` before building it, or null. The same two tests verifyMazerSubmission makes. */
const refusalOf = (day: string, shape: MazerDeviceShape): string | null => {
  const inputs = resolveMazerModeInputs(DAILY_MODE_CONFIG, key(day))!;
  const parsed = parseMazerDeviceShape(shape, resolveMazerLevelScale(inputs.track));
  if (parsed === null) return 'shape outside the bounds';
  const cells = mazerBoardCells(resolveMazerGeneration(inputs, parsed));
  if (cells > MAZER_SHAPE_BOUNDS.cellsMax) return `${cells} cells (max ${MAZER_SHAPE_BOUNDS.cellsMax})`;
  if (cells < MAZER_SHAPE_BOUNDS.cellsMin) return `${cells} cells (min ${MAZER_SHAPE_BOUNDS.cellsMin})`;
  return null;
};

const keepOutCells = (shape: MazerDeviceShape): number => (shape.hudKeepOut ?? []).reduce((sum, r) => sum + r.cols * r.rows, 0);

// The phones the reviewer measured as refused or close (320x568 on Fri/Sat/Sun, 320x480, 320x533, 240x320, 200x800, the 360x640
// and 375x812 close calls, the 280x653 fold cover) and the common real sizes.
const NAMED: readonly RealScreen[] = [
  [320, 568], [320, 480], [320, 533], [240, 320], [200, 800], [360, 640], [375, 812], [280, 653], [390, 844], [393, 852], [412, 915],
  [430, 932], [768, 1024], [820, 1180], [1024, 1366], [1280, 720], [1366, 768], [1920, 1080], [2560, 1440]
].map(([width, height]) => ({ height: height as number, width: width as number }));
const SAFE_AREAS = [undefined, { bottom: 34, left: 0, right: 0, top: 47 }, { bottom: 0, left: 0, right: 0, top: 24 }] as const;

describe('Daily shape bounds refuse no real screen (Option A: a small screen can still verify)', () => {
  it('every named phone, tablet and desktop, on every day of the size ladder, with and without a notch, is inside the bounds', () => {
    for (const screen of NAMED) for (const safeArea of SAFE_AREAS) for (const day of WEEK) {
      const shape = dailyShapeForScreen(key(day), { ...screen, safeArea })!;
      expect(refusalOf(day, shape), `${screen.width}x${screen.height} safe ${safeArea?.top ?? 0} ${day}`).toBeNull();
    }
  });

  it('a sweep of screen sizes (widths 200..1600, heights 320..2400, 7 days, 3 safe areas) is never refused by the bounds', () => {
    const refused: string[] = [];
    let worstKeepOut = 0;
    let runs = 0;
    for (let width = 200; width <= 1600; width += 40) {
      for (let height = 320; height <= 2400; height += 80) {
        for (const safeArea of width > 700 ? [undefined] : SAFE_AREAS) {
          for (const day of WEEK) {
            const shape = dailyShapeForScreen(key(day), { height, safeArea, width })!;
            worstKeepOut = Math.max(worstKeepOut, keepOutCells(shape));
            runs += 1;
            const why = refusalOf(day, shape);
            if (why !== null) refused.push(`${width}x${height} safe ${safeArea?.top ?? 0} ${day}: ${why}`);
          }
        }
      }
    }
    expect(runs).toBeGreaterThan(10_000);
    expect(refused.slice(0, 8)).toEqual([]);
    // The bound sits well above the real maximum, so a layout nudge does not turn a small phone into a refused one: at least
    // 10% headroom over the largest keep-out the sweep produced (the sweep's extremes are 200 px wide screens with a notch).
    expect(MAZER_SHAPE_BOUNDS.keepOutAreaMax).toBeGreaterThanOrEqual(Math.ceil(worstKeepOut * 1.1));
  });

  it('a 320x568 phone (the smallest common one) plays the Daily and the server verifies its finish on Fri, Sat and Sun', () => {
    for (const day of weekDays('2027-01-04').slice(4)) {
      const shape = dailyShapeForScreen(key(day), { height: 568, width: 320 })!;
      // The reviewer measured 68 / 68 / 72 keep-out cells here on these days: over the old 60-cell cap, now inside the bounds.
      const finish = clientFinishFor(key(day), shape);
      expect(verifyMazerSubmission({ clientFingerprint: finish.body.fingerprint, config: DAILY_MODE_CONFIG, key: key(day), moves: finish.moves, shape })).toMatchObject({ kind: 'verified' });
    }
  }, 120_000);

  it('a forged keep-out above the bound is still refused (the cap is not removed)', () => {
    const day = '2027-01-04';
    const inputs = resolveMazerModeInputs(DAILY_MODE_CONFIG, key(day))!;
    const level = resolveMazerLevelScale(inputs.track);
    const huge = { aspectRatio: 1, fraction: 0.6, gridGrowth: null, hudKeepOut: [{ cols: MAZER_SHAPE_BOUNDS.keepOutCellsMax, left: 0, rows: Math.floor(MAZER_SHAPE_BOUNDS.keepOutAreaMax / MAZER_SHAPE_BOUNDS.keepOutCellsMax) + 1, top: 0 }], scale: level };
    expect(parseMazerDeviceShape(huge, level)).toBeNull();
    expect(verifyMazerSubmission({ clientFingerprint: 'a'.repeat(32), config: DAILY_MODE_CONFIG, key: key(day), moves: 'R', shape: huge })).toEqual({ fingerprint: null, kind: 'client-fault', reason: 'fingerprint' });
  });
});
