/**
 * The Mazer Generator's server side, as ONE pure module the client and the Edge Function both import (Zac 2026-12-29: one
 * Mazer Generator, a mode is a config). It holds exactly three things and no maze logic of its own:
 *
 *   1. `parseMazerDeviceShape` / `resolveMazerGeneration(inputs, shape)`: the generator inputs of a mode that submits to the
 *      server. The day fixes the seed, level, key stage and size ladder; the SCREEN fixes only the board's shape (aspect ratio,
 *      tile-size cap, full-height growth, HUD keep-out), which the client sends and the server bounds and rebuilds with
 *      (Option A of docs/ops/sql-proposals/mazer-generator-server-20261230/README.md; Zac 2026-12-29: "Option A, not B. Don't
 *      force one shape; each device uses its own shape, consistent per device").
 *   2. `buildMazerPlayableMaze(config, key, shape)`: the maze the player walks, built by the ordinary calls the scene makes
 *      (createLegacyGenerationRequest -> consumeLegacyGenerationRequestState -> applyLegacyGatedKeys -> key layer).
 *   3. `replayMazerMoves(play, moves)` / `verifyMazerSubmission(...)`: the move list walked with the game's own step
 *      (`advanceLegacyPlayStep`, the Switch pass-over, the key order and the locked end star), with the same verdict
 *      reasons the v1 replay (supabase/functions/mazer-daily-submit/dailyMazeCore.ts) answers.
 *
 * Pure: no Phaser, no DOM, no `window`, no network, no clock, no randomness. Runs in the browser, in vitest (node) and in the
 * Deno Edge Function bundle (scripts/daily/bundle-daily-submit.mjs).
 */
import { createLegacyGenerationRequest, consumeLegacyGenerationRequestState } from './legacyGenerationLifecycle';
import { applyLegacyGatedKeys } from './legacyGatedKeyRun';
import { syncLegacyBleedGatePassOver } from './legacyBleedGateState';
import { resolveLegacyBoardDimensions } from './legacyBoardScale';
import { LEGACY_GRID_GROWTH_MAX, normalizeGridDimension, type LegacyMazeGenerationProfile, type LegacyMazeSnapshot, type LegacyPoint } from './legacyMaze';
import { LEGACY_HUD_KEEP_OUT_MAX_RECTS, type LegacyHudCellRect } from './legacyHudKeepOut';
import { advanceLegacyPlayStep } from './legacyPlayStep';
import { parseLegacyTrackLevel } from './legacyTrackLevel';
import {
  resolveLegacyBoardSizeRuleForSurface,
  resolveLegacyMazeGenerationProfileForProgression,
  resolveLegacyProgressionScaleDetail,
  type LegacyProgressionTrack
} from './legacyProgression';
import { LegacyShardRun } from './legacyShardRun';
import { GEOMETRY_BUDGET_SATURATION_LEVEL } from './legacyGeometryBudget';
import {
  mazerMazeFingerprint,
  resolveMazerModeInputs,
  type MazerModeConfig,
  type MazerModeInputs,
  type MazerModeKey
} from './mazerGeneratorModes';

/** The (retired) Board Zoom setting every device holds at 50; it only seeds the level's own board scale, which has no viewport. */
export const MAZER_BASE_SCALE = 50;
/** A replay may not be longer than this many moves per board tile (the v1 limit, dailyMazeCore.ts DAILY_MAX_MOVES_PER_TILE). */
export const MAZER_MAX_MOVES_PER_TILE = 8;
/**
 * The most moves one finish may carry: the database's own cap (`c_max_moves` in mazer_daily_record_v1, 5000; a longer verified
 * list would be refused there as MAZER_DAILY_BAD_VERIFIED_PAYLOAD). With 31..37 boards the per-tile limit alone (8 x 37 x 37 =
 * 10952) would let a list through that the record call then refuses, so the replay stops at the smaller of the two.
 */
export const MAZER_MAX_MOVES_ABSOLUTE = 5000;

/**
 * The device shape of a board (Zac 2026-12-29, Option A: "Don't force one shape; each device uses its own shape, consistent per
 * device"). The viewport decides the SHAPE of a Daily board (tall phone, wide tablet, short screen), never its maze content: the
 * seed, the level, the key stage and the size ladder still come from the day. The client reads its screen, reduces it to these
 * five numbers (the scene's own generator inputs for that screen), builds with them and sends them with the finish; the server
 * rebuilds with the SAME numbers, so one device builds the same maze on every try and the server can re-derive it.
 *
 *   - `aspectRatio`: the board's width over height (the generator's aspect input).
 *   - `scale`: the board scale the generator builds at (the level's own scale, lowered only on a screen too narrow to hold the
 *     tile floor).
 *   - `fraction`: how close that scale sits to the device's own ceiling (0..1; the generator's feeder count reads it).
 *   - `gridGrowth`: extra rows/columns that fill the screen height (null = none).
 *   - `hudKeepOut`: the cells the Menu icon and key counter cover, kept free of the start, end star and keys (null = none).
 */
export interface MazerDeviceShape {
  readonly aspectRatio: number;
  readonly scale: number;
  readonly fraction: number;
  readonly gridGrowth: { readonly rows: number; readonly cols: number } | null;
  readonly hudKeepOut: readonly LegacyHudCellRect[] | null;
}

/**
 * What the server will accept as a device shape (the server cannot see the screen, so it bounds the numbers instead). A shape
 * outside these bounds is a client fault, never a rejection. The aspect clamp is the scene's own (0.45..2.2); the scale may only
 * sit at or below the level's own scale and not below this share of it; growth is the generator's own cap; the keep-out is at
 * most the generator's six rectangles, each up to 18 cells a side, 256 cells in all (see keepOutAreaMax).
 */
export const MAZER_SHAPE_BOUNDS = Object.freeze({
  aspectMax: 2.2,
  aspectMin: 0.45,
  growthMax: LEGACY_GRID_GROWTH_MAX,
  keepOutCellsMax: 18,
  /**
   * The most cells all keep-out rectangles together may cover. The generator retries its search until the start, star and keys sit
   * outside them, so a very big keep-out (24 x 24 allowed first) made the slowest builds measured. The HUD keep-out grows as the
   * screen shrinks (the Menu icon and key counter are a fixed size in pixels, the tiles get smaller). Measured with the scene's own
   * resolvers over 200..1600 x 320..2400 screens (tests/legacy-runtime/mazerScreenBounds.test.ts, scratch-test/keepout-sweep.mjs):
   * every real phone, tablet and desktop (320 x 480 up) covers at most 80 cells (9 columns x 4 rows a rectangle), and the smallest
   * odd screens (a 200 px wide window, a 47 px notch) at most 231 cells (15 x 8 a rectangle). An earlier cap of 60 refused a
   * 320 x 568 phone on Fri, Sat and Sun (68, 68 and 72 cells). 256 leaves 11% over the largest measured and the regression test
   * keeps it above the sweep. The server cost of a big keep-out is measured in scratch-test/cpu-scan.mjs (README, Timing).
   */
  keepOutAreaMax: 256,
  keepOutOriginMax: 200,
  keepOutRectsMax: LEGACY_HUD_KEEP_OUT_MAX_RECTS,
  scaleMinShare: 0.9,
  /**
   * The most cells a verified board may have (width x height after growth). A real screen builds 1000 to 1500 cells (a 21 x 51 tall
   * phone, a 47 x 29 desktop); the numbers alone allow 105 x 81 = 8500, which costs the server about 1.8 s of build time (measured
   * under Node, scratch-test/timing.mjs). The cap keeps the worst case a forger can ask for near twice the biggest real board.
   */
  cellsMax: 3000,
  /**
   * The fewest cells a verified board may have. The build is NOT cheapest on the smallest board: boards under about 900 cells make
   * the generator retry its quality search (median about 1 s under Node on a loaded machine, against about 0.12 s at 1000 cells and
   * up; scratch-test/scan.mjs). The Daily's own size ladder builds at least 897 cells at the level's scale on any screen shape, and
   * the smallest real viewport still reaches 0.99x of it, so a floor of 800 refuses no real screen and removes the slowest builds.
   */
  cellsMin: 800
});

/** The level's own board scale: what the Daily builds at on a screen with room to spare (no viewport, no tile-size cap). */
export const resolveMazerLevelScale = (track: LegacyProgressionTrack): number => (
  resolveLegacyProgressionScaleDetail(MAZER_BASE_SCALE, track, { surface: 'play' }).scale
);

const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const inRange = (value: unknown, min: number, max: number): value is number => isNum(value) && value >= min && value <= max;

/**
 * Reads an untrusted shape (a request body) and returns the clean copy, or null when anything is missing or out of bounds.
 * `levelScale` is `resolveMazerLevelScale` of the day's track. Never throws.
 */
export const parseMazerDeviceShape = (raw: unknown, levelScale: number): MazerDeviceShape | null => {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const shape = raw as Record<string, unknown>;
  const bounds = MAZER_SHAPE_BOUNDS;
  if (!inRange(shape.aspectRatio, bounds.aspectMin, bounds.aspectMax)) return null;
  if (!inRange(shape.scale, levelScale * bounds.scaleMinShare, levelScale + 1e-6)) return null;
  if (!inRange(shape.fraction, 0, 1)) return null;
  let gridGrowth: MazerDeviceShape['gridGrowth'] = null;
  if (shape.gridGrowth !== null && shape.gridGrowth !== undefined) {
    const growth = shape.gridGrowth as Record<string, unknown>;
    if (typeof growth !== 'object' || Array.isArray(growth)) return null;
    if (!inRange(growth.rows, 0, bounds.growthMax) || !inRange(growth.cols, 0, bounds.growthMax)) return null;
    gridGrowth = { cols: growth.cols, rows: growth.rows };
  }
  let hudKeepOut: LegacyHudCellRect[] | null = null;
  if (shape.hudKeepOut !== null && shape.hudKeepOut !== undefined) {
    if (!Array.isArray(shape.hudKeepOut) || shape.hudKeepOut.length > bounds.keepOutRectsMax) return null;
    hudKeepOut = [];
    for (const rect of shape.hudKeepOut as unknown[]) {
      if (rect === null || typeof rect !== 'object') return null;
      const r = rect as Record<string, unknown>;
      if (!inRange(r.left, 0, bounds.keepOutOriginMax) || !inRange(r.top, 0, bounds.keepOutOriginMax)) return null;
      if (!inRange(r.cols, 1, bounds.keepOutCellsMax) || !inRange(r.rows, 1, bounds.keepOutCellsMax)) return null;
      hudKeepOut.push({ cols: r.cols, left: r.left, rows: r.rows, top: r.top });
    }
    if (hudKeepOut.reduce((sum, r) => sum + r.cols * r.rows, 0) > bounds.keepOutAreaMax) return null;
  }
  return { aspectRatio: shape.aspectRatio, fraction: shape.fraction, gridGrowth, hudKeepOut, scale: shape.scale };
};

/** The generator inputs a mode builds with: the day's own inputs plus this device's shape. */
export interface MazerGenerationInputs {
  readonly aspectRatio: number;
  readonly profile: LegacyMazeGenerationProfile;
  readonly scale: number;
  readonly seed: number;
  readonly targetComplexity: number;
  readonly level: number;
  readonly exposureStage: number;
}

/**
 * The generation profile of `track` on a screen of this shape: the level's own profile (feeder count from the `fraction`), then
 * the full-height growth and the HUD keep-out. The scene builds its Daily profile the same way (MenuScene
 * resolveLegacyMazeGenerationProfileForMode), and the server calls THIS function, so both build from the same inputs.
 */
export const resolveMazerShapedProfile = (track: LegacyProgressionTrack, shape: MazerDeviceShape): LegacyMazeGenerationProfile => {
  const sizeRule = resolveLegacyBoardSizeRuleForSurface('play');
  const base = resolveLegacyMazeGenerationProfileForProgression(track, { fraction: shape.fraction, sizeRule });
  const grown = shape.gridGrowth !== null && (shape.gridGrowth.rows > 0 || shape.gridGrowth.cols > 0)
    ? { ...base, gridGrowth: { cols: shape.gridGrowth.cols, rows: shape.gridGrowth.rows } }
    : base;
  return shape.hudKeepOut === null ? grown : { ...grown, hudKeepOut: shape.hudKeepOut };
};

/** The cells of the board these generator inputs build: the base grid of the scale and aspect plus the growth, as the generator does. */
export const mazerBoardCells = (generation: MazerGenerationInputs): number => {
  const base = resolveLegacyBoardDimensions(generation.scale, generation.aspectRatio);
  const axis = generation.profile.minGridAxis;
  const growth = generation.profile.gridGrowth;
  return normalizeGridDimension(base.width + (growth?.cols ?? 0), axis) * normalizeGridDimension(base.height + (growth?.rows ?? 0), axis);
};

export const resolveMazerGeneration = (inputs: MazerModeInputs, shape: MazerDeviceShape): MazerGenerationInputs => ({
  aspectRatio: shape.aspectRatio,
  exposureStage: inputs.exposureStage,
  level: parseLegacyTrackLevel(inputs.track.level),
  profile: resolveMazerShapedProfile(inputs.track, shape),
  scale: shape.scale,
  seed: inputs.seed,
  targetComplexity: inputs.track.targetComplexity
});

/** The maze a try is played on, with its key layer installed, and the identity the finish is checked against. */
export interface MazerPlayable {
  readonly maze: LegacyMazeSnapshot;
  readonly shards: LegacyShardRun;
  readonly fingerprint: string;
  readonly inputs: MazerModeInputs;
}

/**
 * Builds the maze of `config` for `key` on a screen of `shape` the way the scene does: the generation request, the generator,
 * the gated-key cut and the key placement. Same input -> same maze, byte for byte (the golden test pins the generator itself).
 */
export const buildMazerPlayableMaze = (config: MazerModeConfig, key: MazerModeKey, shape: MazerDeviceShape): MazerPlayable | null => {
  const inputs = resolveMazerModeInputs(config, key);
  if (inputs === null) return null;
  const pinned = resolveMazerGeneration(inputs, shape);
  const request = createLegacyGenerationRequest({
    aspectRatio: pinned.aspectRatio,
    currentSeed: pinned.seed,
    dueAtMs: 0,
    generationProfile: pinned.profile,
    mode: 'play',
    queuedAtMs: 0,
    reason: 'play-start',
    scale: pinned.scale,
    seedOverride: pinned.seed,
    targetComplexity: pinned.targetComplexity
  });
  const generated = consumeLegacyGenerationRequestState(request, request.budget.scale).maze;
  const maze = applyLegacyGatedKeys(generated, { exposureStage: pinned.exposureStage, level: pinned.level, mode: 'play' });
  const shards = new LegacyShardRun();
  shards.install(maze, {
    exposureStage: pinned.exposureStage,
    level: pinned.level,
    mode: 'play',
    placementProfile: 'play',
    saturationLevel: GEOMETRY_BUDGET_SATURATION_LEVEL
  });
  return { fingerprint: mazerMazeFingerprint(maze), inputs, maze, shards };
};

// ---------------------------------------------------------------- replay

const STEP_DELTAS: Readonly<Record<string, readonly [number, number]>> = Object.freeze({
  D: [0, 1],
  L: [-1, 0],
  R: [1, 0],
  U: [0, -1]
});

/** Why a replay failed (the v1 reasons, one for one). */
export type MazerReplayFailure = 'empty' | 'too-long' | 'bad-move' | 'blocked' | 'moves-after-goal' | 'not-finished';

export type MazerReplayResult =
  | { readonly ok: true; readonly moves: number; readonly switchLit: boolean; readonly keys: number }
  | { readonly ok: false; readonly reason: MazerReplayFailure; readonly index: number };

export const mazerMaxMoves = (maze: Pick<LegacyMazeSnapshot, 'width' | 'height'>): number => (
  Math.min(maze.width * maze.height * MAZER_MAX_MOVES_PER_TILE, MAZER_MAX_MOVES_ABSOLUTE)
);

/**
 * Walks `moves` (U/D/L/R letters, one accepted step each) on `play`: each letter is one `advanceLegacyPlayStep`, which keeps
 * the game's wrap, wall and unlit-Switch-wrap rules; each step lights the Switch it stands on or just passed
 * (`syncLegacyBleedGatePassOver`) and takes the next key in order (`noteArrival`). The finish is the step that reaches the end
 * star while it is unlocked, and it must be the LAST move. Mutates `play` (keys taken, Switches lit): replay a fresh build.
 */
export const replayMazerMoves = (play: MazerPlayable, moves: string): MazerReplayResult => {
  const { maze, shards } = play;
  if (typeof moves !== 'string' || moves.length === 0) return { ok: false, reason: 'empty', index: 0 };
  const limit = mazerMaxMoves(maze);
  if (moves.length > limit) return { ok: false, reason: 'too-long', index: limit };
  let player: LegacyPoint = { x: maze.start.x, y: maze.start.y };
  let trail: LegacyPoint[] = [{ x: maze.start.x, y: maze.start.y }];
  let switchLit = false;
  for (let i = 0; i < moves.length; i += 1) {
    const delta = STEP_DELTAS[moves[i] as string];
    if (delta === undefined) return { ok: false, reason: 'bad-move', index: i };
    const step = advanceLegacyPlayStep({
      deltaX: delta[0],
      deltaY: delta[1],
      maze,
      player,
      toggleTrailFade: true,
      trail
    });
    if (!step.moved) return { ok: false, reason: 'blocked', index: i };
    player = step.player;
    trail = step.trail;
    if (syncLegacyBleedGatePassOver(maze, player, trail, i + 1).length > 0) switchLit = true;
    shards.noteArrival(player);
    if (step.reachedGoal && !shards.goalLocked) {
      if (i !== moves.length - 1) return { ok: false, reason: 'moves-after-goal', index: i + 1 };
      return { ok: true, keys: shards.collected, moves: moves.length, switchLit };
    }
  }
  return { ok: false, reason: 'not-finished', index: moves.length };
};

// ---------------------------------------------------------------- verdict (the shape verify.ts answers)

export interface MazerVerifyInput {
  readonly config: MazerModeConfig;
  readonly key: MazerModeKey;
  /** The device shape the client sent (untrusted: parsed and bounded here). */
  readonly shape: unknown;
  readonly moves: string;
  /** The fingerprint of the maze the client played (32 hex). */
  readonly clientFingerprint: string;
}

export type MazerVerdict =
  | { readonly kind: 'verified'; readonly fingerprint: string; readonly moves: number; readonly switchLit: boolean }
  | { readonly kind: 'rejected'; readonly fingerprint: string; readonly reason: Exclude<MazerReplayFailure, 'empty'> | 'bad-maze' }
  | { readonly kind: 'client-fault'; readonly fingerprint: string | null; readonly reason: 'empty' | 'fingerprint' };

/**
 * Re-derives the maze from (config, key, device shape), compares the client's fingerprint, replays the moves. Same verdicts and reasons as
 * the v1 `verifyDailySubmission`: an empty list or a different maze is a client fault (the try is kept), anything else wrong with
 * the route is a rejection.
 */
export const verifyMazerSubmission = (input: MazerVerifyInput): MazerVerdict => {
  if (input.moves.length === 0) return { fingerprint: null, kind: 'client-fault', reason: 'empty' };
  const modeInputs = resolveMazerModeInputs(input.config, input.key);
  if (modeInputs === null) return { fingerprint: null, kind: 'client-fault', reason: 'fingerprint' };
  // A shape that is missing or outside the bounds is answered like a different maze: the client built something the server
  // would not accept, the try is kept.
  const shape = parseMazerDeviceShape(input.shape, resolveMazerLevelScale(modeInputs.track));
  if (shape === null) return { fingerprint: null, kind: 'client-fault', reason: 'fingerprint' };
  // A board bigger (or smaller) than any real screen builds is refused before the build (the CPU a forged shape could ask for).
  const cells = mazerBoardCells(resolveMazerGeneration(modeInputs, shape));
  if (cells > MAZER_SHAPE_BOUNDS.cellsMax || cells < MAZER_SHAPE_BOUNDS.cellsMin) return { fingerprint: null, kind: 'client-fault', reason: 'fingerprint' };
  const play = buildMazerPlayableMaze(input.config, input.key, shape);
  if (play === null) return { fingerprint: null, kind: 'client-fault', reason: 'fingerprint' };
  if (input.clientFingerprint !== play.fingerprint) return { fingerprint: play.fingerprint, kind: 'client-fault', reason: 'fingerprint' };
  const replay = replayMazerMoves(play, input.moves);
  if (replay.ok) return { fingerprint: play.fingerprint, kind: 'verified', moves: replay.moves, switchLit: replay.switchLit };
  if (replay.reason === 'empty') return { fingerprint: null, kind: 'client-fault', reason: 'empty' };
  return { fingerprint: play.fingerprint, kind: 'rejected', reason: replay.reason };
};
