// Shared fixture for the Key / Switch placement tests: real ladder mazes from the production generation job.
// Not a test file (no .test suffix). (Renamed from legacy-hazard-gate-fixture on 2026-12-24 when the Pulse Gate
// fixtures were removed with the hazard layer.)
import { createLegacyGenerationRequest } from '../../src/legacy-runtime/legacyGenerationLifecycle';
import { createLegacyMazeGenerationJobInputFromRequest } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { resolveLegacyMazeGenerationProfileForProgression } from '../../src/legacy-runtime/legacyProgression';
import { trackForLevel } from '../../scripts/analysis/lib/progressionLadderSampling';

export const PHONE_ASPECT = 23 / 51;
export const DESKTOP_ASPECT = 45 / 27;

export const createLadderRequest = (level: number, aspectRatio: number, seed: number, mode: 'play' | 'menu' = 'play') => {
  const track = trackForLevel(level);
  return createLegacyGenerationRequest({
    aspectRatio,
    currentSeed: 1,
    dueAtMs: 0,
    generationProfile: resolveLegacyMazeGenerationProfileForProgression(track),
    mode,
    reason: mode === 'play' ? 'play-start' : 'boot-menu',
    scale: 35,
    seedOverride: seed,
    targetComplexity: track.targetComplexity
  });
};

export const createLadderJobInput = (
  level: number,
  aspectRatio: number,
  seed: number,
  mode: 'play' | 'menu' = 'play'
) => createLegacyMazeGenerationJobInputFromRequest(createLadderRequest(level, aspectRatio, seed, mode), 35);
