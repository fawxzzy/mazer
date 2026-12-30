/**
 * The Mazer Generator's server side, as ONE pure module the client and the Edge Function both import (Zac 2026-12-29: one
 * Mazer Generator, a mode is a config). It holds exactly three things and no maze logic of its own:
 *
 *   1. `resolveMazerPinnedGeneration(inputs)`: the generator inputs a mode that submits to the server PINS, so the same
 *      (day, salt) builds the same maze on every device and on the server. The viewport (aspect ratio, tile-size cap,
 *      full-height growth, HUD keep-out) decides the shape of an Endless board; a Daily board is the SAME for everyone, so
 *      those inputs are constants here: a square board at the level's own scale (Option B of
 *      docs/ops/sql-proposals/mazer-generator-submit-20261229/README.md; Zac: "go with your picks on everything", 2026-12-29).
 *   2. `buildMazerPlayableMaze(config, key)`: the maze the player walks, built by the ordinary calls the scene makes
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
import type { LegacyMazeGenerationProfile, LegacyMazeSnapshot, LegacyPoint } from './legacyMaze';
import { advanceLegacyPlayStep } from './legacyPlayStep';
import { parseLegacyTrackLevel } from './legacyTrackLevel';
import { resolveLegacyMazeGenerationProfileForProgression, resolveLegacyProgressionScaleDetail, type LegacyProgressionTrack } from './legacyProgression';
import { LegacyShardRun } from './legacyShardRun';
import { GEOMETRY_BUDGET_SATURATION_LEVEL } from './legacyGeometryBudget';
import {
  mazerMazeFingerprint,
  resolveMazerModeInputs,
  type MazerModeConfig,
  type MazerModeInputs,
  type MazerModeKey
} from './mazerGeneratorModes';

/** The (retired) Board Zoom setting every device holds at 50; it only seeds viewport probes, which a pinned build has none of. */
export const MAZER_PINNED_BASE_SCALE = 50;
/** A pinned board is square: the same grid on a tall phone, a wide tablet and the server. */
export const MAZER_PINNED_ASPECT_RATIO = 1;
/** A replay may not be longer than this many moves per board tile (the v1 limit, dailyMazeCore.ts DAILY_MAX_MOVES_PER_TILE). */
export const MAZER_MAX_MOVES_PER_TILE = 8;
/**
 * The most moves one finish may carry: the database's own cap (`c_max_moves` in mazer_daily_record_v1, 5000; a longer verified
 * list would be refused there as MAZER_DAILY_BAD_VERIFIED_PAYLOAD). With 31..37 boards the per-tile limit alone (8 x 37 x 37 =
 * 10952) would let a list through that the record call then refuses, so the replay stops at the smaller of the two.
 */
export const MAZER_MAX_MOVES_ABSOLUTE = 5000;

/** The generator inputs a pinned mode builds with, from the mode's inputs alone (no viewport, no player setting). */
export interface MazerPinnedGeneration {
  readonly aspectRatio: number;
  readonly profile: LegacyMazeGenerationProfile;
  readonly scale: number;
  readonly seed: number;
  readonly targetComplexity: number;
  readonly level: number;
  readonly exposureStage: number;
}

/** The pinned scale of `track` (its level's own board scale, no device cap or floor). */
export const resolveMazerPinnedScale = (track: LegacyProgressionTrack): number => (
  resolveLegacyProgressionScaleDetail(MAZER_PINNED_BASE_SCALE, track, { surface: 'play' }).scale
);

/** The pinned generation profile of `track`: the level's own profile at the pinned scale, with no viewport growth or HUD keep-out. */
export const resolveMazerPinnedProfile = (track: LegacyProgressionTrack): LegacyMazeGenerationProfile => {
  const { fraction, sizeRule } = resolveLegacyProgressionScaleDetail(MAZER_PINNED_BASE_SCALE, track, { surface: 'play' });
  return resolveLegacyMazeGenerationProfileForProgression(track, { fraction, sizeRule });
};

export const resolveMazerPinnedGeneration = (inputs: MazerModeInputs): MazerPinnedGeneration => ({
  aspectRatio: MAZER_PINNED_ASPECT_RATIO,
  exposureStage: inputs.exposureStage,
  level: parseLegacyTrackLevel(inputs.track.level),
  profile: resolveMazerPinnedProfile(inputs.track),
  scale: resolveMazerPinnedScale(inputs.track),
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
 * Builds the maze of `config` for `key` the way the scene does: the generation request, the generator, the gated-key cut
 * and the key placement. Same input -> same maze, byte for byte (the golden test pins the generator itself).
 */
export const buildMazerPlayableMaze = (config: MazerModeConfig, key: MazerModeKey): MazerPlayable | null => {
  const inputs = resolveMazerModeInputs(config, key);
  if (inputs === null) return null;
  const pinned = resolveMazerPinnedGeneration(inputs);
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
  readonly moves: string;
  /** The fingerprint of the maze the client played (32 hex). */
  readonly clientFingerprint: string;
}

export type MazerVerdict =
  | { readonly kind: 'verified'; readonly fingerprint: string; readonly moves: number; readonly switchLit: boolean }
  | { readonly kind: 'rejected'; readonly fingerprint: string; readonly reason: Exclude<MazerReplayFailure, 'empty'> | 'bad-maze' }
  | { readonly kind: 'client-fault'; readonly fingerprint: string | null; readonly reason: 'empty' | 'fingerprint' };

/**
 * Re-derives the maze from (config, key), compares the client's fingerprint, replays the moves. Same verdicts and reasons as
 * the v1 `verifyDailySubmission`: an empty list or a different maze is a client fault (the try is kept), anything else wrong with
 * the route is a rejection.
 */
export const verifyMazerSubmission = (input: MazerVerifyInput): MazerVerdict => {
  if (input.moves.length === 0) return { fingerprint: null, kind: 'client-fault', reason: 'empty' };
  const play = buildMazerPlayableMaze(input.config, input.key);
  if (play === null) return { fingerprint: null, kind: 'client-fault', reason: 'fingerprint' };
  if (input.clientFingerprint !== play.fingerprint) return { fingerprint: play.fingerprint, kind: 'client-fault', reason: 'fingerprint' };
  const replay = replayMazerMoves(play, input.moves);
  if (replay.ok) return { fingerprint: play.fingerprint, kind: 'verified', moves: replay.moves, switchLit: replay.switchLit };
  if (replay.reason === 'empty') return { fingerprint: null, kind: 'client-fault', reason: 'empty' };
  return { fingerprint: play.fingerprint, kind: 'rejected', reason: replay.reason };
};
