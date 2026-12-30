/**
 * THE Mazer Generator and its mode configs (Zac 2026-12-29: "we should just have the Mazer Generator and the game modes use
 * the same one just tweak how it works ... replaces potential interchangeable random variables with fixed constants").
 *
 * There is ONE maze generator in this app: the Mazer Generator, `runLegacyMazeGenerationJob` (legacyMazeGenerationJob.ts) ->
 * `createLegacyRuntimeMazeForMode` (legacyGenerationLifecycle.ts) -> `createLegacyMaze` (legacyMaze.ts). The worker, the
 * prefetch slot, the scene's inline build and the golden test (tests/legacy-runtime/mazerGeneratorGolden.test.ts) all call it.
 * It knows nothing about game modes: no `if (mode === ...)` exists in it, and none may be added.
 *
 * A game mode is a CONFIG, not code: the list of generator inputs the mode FIXES instead of leaving them to the player's own
 * run. An input a mode does not fix stays the run's own value (Endless fixes nothing: its seed, level, track and key stage come
 * from the player's record). An input it fixes becomes a constant the mode derives from its own key (Daily: the day's seed,
 * the weekday's size, the schedule's key stage). The scene asks `resolveMazerModeInputs(config, key)` once and feeds the
 * answer into the generator's ordinary inputs; it never branches on the mode id.
 *
 * Add a mode (a future "Weekly", "Challenge", ...), in this order, touching no generator file:
 *   1. Add its id to MazerModeId.
 *   2. Export `<MODE>_MODE_CONFIG: MazerModeConfig`: `name`, `levelLabel` (null = show the level number), `fixed` (the seed and
 *      size the mode pins, as pure functions of its key; null = nothing pinned), `exposure` ('player-record' or 'schedule'),
 *      `submit` (the server contract its finish is verified under, or null when nothing is sent).
 *   3. Register it in MAZER_MODE_CONFIGS (the test in tests/legacy-runtime/mazerGeneratorModes.test.ts then checks it).
 *   4. Hand the scene the mode's key (the host that owns the mode's run, like legacyDailyGameHost.ts); the scene needs no change.
 *   5. If the mode's finish goes to a server, write the server step as a proposal under docs/ops/sql-proposals/ first.
 * What a config may NOT hold: a generator, a grid, a carve, a feature toggle written as code. A new look or rule is a new
 * generator INPUT (a profile, a feature flag in legacyMazeFeatureRegistry.ts), shared by every mode that sets it.
 *
 * Pure: no Phaser, no DOM, no network, no clock.
 */
import { dailySeedForDate, dailyWeekday } from './dailyCalendar';
import { LEGACY_BOARD_SIZE_RULE3_CAP_LEVEL, resolveLegacyBoardScaleForRule } from './legacyBoardScale';
import { createLegacyLevelPreviewProgressionState } from './legacyLevelPreview';
import { resolveHazardPreviewSeedRecord } from './legacyShardHint';
import { resolveHazardExposureStage } from '../mazer-core/hazards/exposure';
import { resolveLegacyBoardSizeRuleForSurface, type LegacyProgressionTrack } from './legacyProgression';
import type { LegacyMazeSnapshot } from './legacyMaze';
import { planLegacyCoins, type CoinPlanMaze, type CoinPlanOptions, type LegacyCoinPlan } from './legacyCoinPlan';

/** The one generator's name, as the code, the parity manifest and the docs say it. */
export const MAZER_GENERATOR_NAME = 'Mazer Generator';

export type MazerModeId = 'endless' | 'daily';

/** What a mode's run is keyed by (the Daily's day, salt and try number; Endless has no key). */
export interface MazerModeKey {
  readonly day: string;
  readonly salt: string;
  readonly tryNo: number;
}

/** The generator inputs a mode fixes. Every one is a pure function of the mode's key: a constant, never a random draw. */
export interface MazerFixedInputs {
  readonly seed: (key: MazerModeKey) => number;
  /** The board size the mode targets (odd); the generator's level ladder maps it to the level whose board reaches it. */
  readonly size: (key: MazerModeKey) => number;
}

/** The finish contract a mode's run is verified under on the server. */
export const MAZER_SUBMIT_CONTRACT = 'mazer-generator-v1';

export interface MazerModeConfig {
  readonly id: MazerModeId;
  readonly name: string;
  /** The word drawn where Endless draws the level number during the build-in; null = the level number. */
  readonly levelLabel: string | null;
  /** The inputs this mode pins; null = every input is the player's own run (Endless). */
  readonly fixed: MazerFixedInputs | null;
  /** Where the key-onboarding stage comes from: the player's own record, or the level's schedule (the same for everyone). */
  readonly exposure: 'player-record' | 'schedule';
  /** The server contract the finish is sent under, or null when the mode sends nothing. */
  readonly submit: typeof MAZER_SUBMIT_CONTRACT | null;
  /**
   * Level coins on the board: 'by-level' = the coin plan's own ladder (Endless), 'none' = no coin is ever placed (Daily stays
   * about finishing fast; its coins are the server's finish, streak and rank payouts). One setting read by `planMazerModeCoins`;
   * no coin code path is mode-specific.
   */
  readonly coins: 'by-level' | 'none';
}

/** The inputs a mode fixed, ready to hand to the generator in place of the run's own. */
export interface MazerModeInputs {
  readonly seed: number;
  readonly size: number;
  readonly level: number;
  readonly track: LegacyProgressionTrack;
  readonly exposureStage: number;
}

/** Shown where Endless shows "Level N" while the board builds in (same glyph font, same reveal). */
export const DAILY_GAME_LEVEL_LABEL = 'DAILY LEVEL';
/** The label keeps the Endless number's cell size unless that is wider than this share of the screen; then the cells
 *  shrink to the largest whole size that fits (11 letters cannot fit a phone at the 1-digit size). */
export const DAILY_GAME_LEVEL_LABEL_MAX_WIDTH_SHARE = 0.86;
/** A target size N maps to the first Endless level whose play board scale reaches N minus this (31 -> level 100, scale
 *  30.9459, the level Zac picked as the Daily's start size). */
export const MAZER_LEVEL_SCALE_TOLERANCE = 0.1;

/**
 * The Daily's board size by weekday (Mon..Sun, UTC): it starts at the size Endless reaches at level 100 (31, Zac's pick
 * 2026-12-28) and grows through the week, two weekdays per step, to 37 (41 x 41 builds in up to 280 ms on a desktop, 37 in 131 ms:
 * too slow for a phone and the Edge Function's CPU budget). A Daily config value, not a calendar rule: the frozen v1 ladder
 * (dailyCalendar.ts DAILY_SIZE_BY_WEEKDAY, 15..25) stays only because the v1 server replay still pins it. The DEV preview
 * (`dailySize=N`, fake server) rewrites this array in place (dailyRedo.ts applyDailySizePreviewLadder); nothing else does.
 */
export const DAILY_MODE_SIZE_BY_WEEKDAY: readonly number[] = [31, 31, 33, 33, 35, 35, 37];
export const dailyModeSizeForDate = (day: string): number => DAILY_MODE_SIZE_BY_WEEKDAY[dailyWeekday(day)] as number;

/** Endless: fixes nothing. The seed, level, track and key stage are the player's own run's. */
export const ENDLESS_MODE_CONFIG: MazerModeConfig = {
  coins: 'by-level',
  exposure: 'player-record',
  fixed: null,
  id: 'endless',
  levelLabel: null,
  name: 'Endless',
  submit: null
};

/**
 * Daily: the day's seed (every player gets it), the weekday's size, the schedule's key stage and the label "DAILY LEVEL".
 * The size ladder is DAILY_MODE_SIZE_BY_WEEKDAY (above), the seed hashes the day and the server's try salt.
 */
export const DAILY_MODE_CONFIG: MazerModeConfig = {
  coins: 'none',
  exposure: 'schedule',
  fixed: {
    seed: (key) => dailySeedForDate(key.day, key.salt),
    size: (key) => dailyModeSizeForDate(key.day)
  },
  id: 'daily',
  levelLabel: DAILY_GAME_LEVEL_LABEL,
  name: 'Daily',
  submit: MAZER_SUBMIT_CONTRACT
};

/** Every mode config; the generator's contract test walks this list. */
export const MAZER_MODE_CONFIGS: readonly MazerModeConfig[] = [ENDLESS_MODE_CONFIG, DAILY_MODE_CONFIG];

const NO_COINS_PLAN = (level: number): LegacyCoinPlan => Object.freeze({ level: Math.floor(level), coins: Object.freeze([]), wanted: 0, eligible: 0, spacing: 0 });

/** The level coins of `maze` for `config`: the coin plan's ladder, or an empty plan when the mode's `coins` is 'none'. */
export const planMazerModeCoins = (config: MazerModeConfig, maze: CoinPlanMaze, options: CoinPlanOptions): LegacyCoinPlan => (
  config.coins === 'none' ? NO_COINS_PLAN(options.level) : planLegacyCoins(maze, options)
);

/** The Endless level whose play board scale reaches `size` (the first such level). */
export const resolveMazerLevelForSize = (size: number): number => {
  const rule = resolveLegacyBoardSizeRuleForSurface('play');
  let level = 1;
  while (level < LEGACY_BOARD_SIZE_RULE3_CAP_LEVEL && resolveLegacyBoardScaleForRule(level, rule) < size - MAZER_LEVEL_SCALE_TOLERANCE) {
    level += 1;
  }
  return level;
};

/** The progression track a player standing at `level` has (the same track the level-preview sandbox builds). */
export const createMazerLevelTrack = (level: number): LegacyProgressionTrack => createLegacyLevelPreviewProgressionState(level).tracks.player;

/**
 * The key-onboarding stage the try's keys and Switches use: the stage a player who reached `level` by the schedule has
 * (the level-preview sandbox reads the same record). Endless reads the player's own record, which depends on what that
 * player has met so far; a mode that must be the same maze for everyone uses the schedule's stage for its level.
 */
export const resolveMazerScheduleExposureStage = (level: number): number =>
  resolveHazardExposureStage(resolveHazardPreviewSeedRecord(level), level);

/**
 * The inputs `config` fixes for `key`, or null when it fixes none (the scene then keeps the run's own seed, level, track
 * and key stage). This is the ONLY place a mode turns into numbers; the generator never sees the mode.
 */
export const resolveMazerModeInputs = (config: MazerModeConfig, key: MazerModeKey): MazerModeInputs | null => {
  if (config.fixed === null) return null;
  const size = config.fixed.size(key);
  const level = resolveMazerLevelForSize(size);
  return {
    exposureStage: config.exposure === 'schedule' ? resolveMazerScheduleExposureStage(level) : 0,
    level,
    seed: config.fixed.seed(key),
    size,
    track: createMazerLevelTrack(level)
  };
};

/**
 * A short stable id of the maze the player actually played (grid, size, start, goal, seed), sent with a finish under the
 * `mazer-generator-v1` contract. The server re-derives the maze with the Mazer Generator and the mode config and compares
 * (proposal: docs/ops/sql-proposals/mazer-generator-submit-20261229/). 32 hex chars, two FNV-1a passes.
 */
export type MazerPlayedMaze = Pick<LegacyMazeSnapshot, 'width' | 'height' | 'grid' | 'start' | 'goal' | 'seed'>;

export const mazerMazeFingerprint = (maze: MazerPlayedMaze): string => {
  const rows = maze.grid.map((row) => row.map((open) => (open ? '1' : '0')).join('')).join('/');
  const body = `${MAZER_SUBMIT_CONTRACT}|${maze.width}x${maze.height}|${rows}|s${maze.start.x},${maze.start.y}|g${maze.goal.x},${maze.goal.y}|r${maze.seed >>> 0}`;
  const fnv = (text: string): string => {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
  };
  return `${fnv(body)}${fnv(`${body}#2`)}${fnv(`${body}#3`)}${fnv(`${body}#4`)}`;
};
