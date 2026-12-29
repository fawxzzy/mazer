/**
 * Daily redo v2 (flag `dailyRedo`). Zac 2026-12-28: "we are not using the same engine to generate the level and just
 * manually inputting the values to tweak the maze and its pieces ... why is it using DIFFERENT code". So a Daily try is
 * an Endless level: the game's own generator, key layer, Switches, board sizing (fills the screen to its edges) and
 * build-in, called with Daily VALUES only. This module holds those values and nothing that builds or draws a maze:
 *
 *   seed      today's seed (dailyMazeCore.dailySeedForDate(day, salt)): every player gets the same seed.
 *   level     the Endless level whose board size is today's ladder size (31 = level 100, Zac's pick 2026-12-28), so the
 *             generator, the key count and the Switch ladder are Endless's own at that level.
 *   label     "DAILY LEVEL" where Endless shows the level number during the build-in.
 *   moves     the game's accepted steps as U/D/L/R letters (a diagonal step is its x letter then its y letter).
 *
 * The Daily core's own maze (buildDailyMaze) is NOT played any more. The live server still replays finishes against it,
 * so the redo play path runs on the fake server only until the server proposal in the PR lands (legacyDailyLabHost.ts).
 *
 * Pure: no Phaser, no DOM, no network.
 */
import { dailySeedForDate, dailySizeForDate } from './dailyMazeCore';
import { LEGACY_BOARD_SIZE_RULE3_CAP_LEVEL, resolveLegacyBoardScaleForRule } from './legacyBoardScale';
import { createLegacyLevelPreviewProgressionState } from './legacyLevelPreview';
import { resolveHazardPreviewSeedRecord } from './legacyShardHint';
import { resolveHazardExposureStage } from '../mazer-core/hazards/exposure';
import type { LegacyPoint } from './legacyMaze';
import { resolveLegacyBoardSizeRuleForSurface, type LegacyProgressionTrack } from './legacyProgression';

/** Shown where Endless shows "Level N" while the board builds in (same glyph font, same reveal). */
export const DAILY_GAME_LEVEL_LABEL = 'DAILY LEVEL';
/** The label keeps the Endless number's cell size unless that is wider than this share of the screen; then the cells
 *  shrink to the largest whole size that fits (11 letters cannot fit a phone at the 1-digit size). */
export const DAILY_GAME_LEVEL_LABEL_MAX_WIDTH_SHARE = 0.86;
/** A ladder size N maps to the first Endless level whose play board scale reaches N minus this (31 -> level 100, scale
 *  30.9459, the level Zac picked as the Daily's start size). */
export const DAILY_GAME_LEVEL_SCALE_TOLERANCE = 0.1;

/** Longest a started Daily try waits for its worker-built maze before the generator builds it inline (the try's seed
 *  comes from the server, so its maze cannot be prefetched while the menu idles as Endless's is). */
export const DAILY_GAME_MAZE_HOLD_MAX_MS = 4000;

/** The Endless level a Daily of ladder size `size` plays (the first level whose play board scale reaches it). */
export const resolveDailyGameLevel = (size: number): number => {
  const rule = resolveLegacyBoardSizeRuleForSurface('play');
  let level = 1;
  while (level < LEGACY_BOARD_SIZE_RULE3_CAP_LEVEL && resolveLegacyBoardScaleForRule(level, rule) < size - DAILY_GAME_LEVEL_SCALE_TOLERANCE) {
    level += 1;
  }
  return level;
};

/** The progression track a player standing at `level` has (the same track the level-preview sandbox builds). */
export const createDailyGameTrack = (level: number): LegacyProgressionTrack => createLegacyLevelPreviewProgressionState(level).tracks.player;

/**
 * The key-onboarding stage the try's keys and Switches use: the stage a player who reached `level` by the schedule has
 * (the level-preview sandbox reads the same record). Endless reads the player's own record, which depends on what that
 * player has met so far; a Daily must be the same maze for everyone, so it uses the schedule's stage for its level.
 */
export const resolveDailyGameExposureStage = (level: number): number =>
  resolveHazardExposureStage(resolveHazardPreviewSeedRecord(level), level);

export interface DailyGameRun {
  readonly day: string;
  readonly size: number;
  readonly level: number;
  readonly seed: number;
  /** The track every generation input reads during the try (scale, profile, complexity, keys), in place of the player's. */
  readonly track: LegacyProgressionTrack;
  /** The key-onboarding stage for the try's keys and Switches (resolveDailyGameExposureStage). */
  readonly exposureStage: number;
  readonly tryNo: number;
  /** One accepted game step (from the player's tile before it to the tile after it). */
  noteStep(from: LegacyPoint, to: LegacyPoint, width: number, height: number): void;
  /** The move letters so far. */
  moves(): string;
  /** A new attempt at the same maze (Pause > Reset level): back to the start. */
  reset(): void;
}

const axisCode = (d: number, span: number, neg: string, pos: string): string => {
  const m = ((d % span) + span) % span;
  if (m === 0) return '';
  return m <= span / 2 ? pos.repeat(m) : neg.repeat(span - m);
};

export const createDailyGameRun = (day: string, salt: string, tryNo: number): DailyGameRun => {
  const size = dailySizeForDate(day);
  const level = resolveDailyGameLevel(size);
  let codes = '';
  return {
    day,
    exposureStage: resolveDailyGameExposureStage(level),
    level,
    moves: () => codes,
    noteStep: (from, to, width, height) => {
      codes += axisCode(to.x - from.x, width, 'L', 'R') + axisCode(to.y - from.y, height, 'U', 'D');
    },
    reset: () => {
      codes = '';
    },
    seed: dailySeedForDate(day, salt),
    size,
    track: createDailyGameTrack(level),
    tryNo
  };
};
