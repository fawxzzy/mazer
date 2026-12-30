/**
 * Daily redo v2 (flag `dailyRedo`). Zac 2026-12-28: "we are not using the same engine to generate the level and just
 * manually inputting the values to tweak the maze and its pieces ... why is it using DIFFERENT code". So a Daily try is
 * an Endless level: the Mazer Generator, key layer, Switches, board sizing (fills the screen to its edges) and build-in,
 * called with Daily VALUES only. The values live in the Daily mode config (mazerGeneratorModes.ts DAILY_MODE_CONFIG); this
 * module only adds the run's move recorder on top of them and nothing that builds or draws a maze:
 *
 *   seed      today's seed (dailyCalendar.dailySeedForDate(day, salt)): every player gets the same seed.
 *   level     the Endless level whose board size is today's ladder size (31 = level 100, Zac's pick 2026-12-28), so the
 *             generator, the key count and the Switch ladder are Endless's own at that level.
 *   label     "DAILY LEVEL" where Endless shows the level number during the build-in.
 *   moves     the game's accepted steps as U/D/L/R letters (a diagonal step is its x letter then its y letter).
 *
 * Pure: no Phaser, no DOM, no network.
 */
import { DAILY_MODE_CONFIG, resolveMazerModeInputs, type MazerModeInputs } from './mazerGeneratorModes';
import type { LegacyPoint } from './legacyMaze';
import type { LegacyProgressionTrack } from './legacyProgression';

export {
  DAILY_GAME_LEVEL_LABEL,
  DAILY_GAME_LEVEL_LABEL_MAX_WIDTH_SHARE,
  MAZER_LEVEL_SCALE_TOLERANCE as DAILY_GAME_LEVEL_SCALE_TOLERANCE,
  createMazerLevelTrack as createDailyGameTrack,
  resolveMazerLevelForSize as resolveDailyGameLevel,
  resolveMazerScheduleExposureStage as resolveDailyGameExposureStage
} from './mazerGeneratorModes';

/** Longest a started Daily try waits for its worker-built maze before the generator builds it inline (the try's seed
 *  comes from the server, so its maze cannot be prefetched while the menu idles as Endless's is). */
export const DAILY_GAME_MAZE_HOLD_MAX_MS = 4000;

export interface DailyGameRun {
  readonly day: string;
  readonly size: number;
  readonly level: number;
  readonly seed: number;
  /** The track every generation input reads during the try (scale, profile, complexity, keys), in place of the player's. */
  readonly track: LegacyProgressionTrack;
  /** The key-onboarding stage for the try's keys and Switches (the Daily mode config). */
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
  // Every generator input comes from the Daily mode config; this module adds only the move recorder.
  const inputs = resolveMazerModeInputs(DAILY_MODE_CONFIG, { day, salt, tryNo }) as MazerModeInputs;
  let codes = '';
  return {
    day,
    exposureStage: inputs.exposureStage,
    level: inputs.level,
    moves: () => codes,
    noteStep: (from, to, width, height) => {
      codes += axisCode(to.x - from.x, width, 'L', 'R') + axisCode(to.y - from.y, height, 'U', 'D');
    },
    reset: () => {
      codes = '';
    },
    seed: inputs.seed,
    size: inputs.size,
    track: inputs.track,
    tryNo
  };
};
