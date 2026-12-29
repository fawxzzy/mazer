/**
 * Mazer Generator golden hashes (Zac 2026-12-29: one generator, every mode a config). The hashes in
 * fixtures/mazer-generator-golden.json were captured on e047e16f, BEFORE the mode-config refactor; they pin that Endless (and
 * every other caller of the one generator) builds byte-identical mazes for the same inputs. A change to the generator itself
 * is a real change: regenerate with MAZER_GOLDEN_WRITE=1 and say so in the PR.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLegacyLevelPreviewProgressionState } from '../../src/legacy-runtime/legacyLevelPreview';
import { createLegacyMazeGenerationJobInput, runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import {
  resolveLegacyMazeGenerationProfileForProgression,
  resolveLegacyProgressionGenerationScale,
  resolveLegacyProgressionScaleDetail
} from '../../src/legacy-runtime/legacyProgression';

const FIXTURE = join(__dirname, 'fixtures', 'mazer-generator-golden.json');
const SCALE_OPTIONS = {
  surface: 'play' as const,
  viewport: { width: 390, height: 844, safeArea: { top: 47, right: 0, bottom: 34, left: 0 }, useFloatingTouchControls: true }
};
const CASES: ReadonlyArray<{ level: number; seed: number; aspectRatio: number }> = [
  { aspectRatio: 390 / 844, level: 1, seed: 1234 },
  { aspectRatio: 390 / 844, level: 2, seed: 99 },
  { aspectRatio: 390 / 844, level: 12, seed: 4242 },
  { aspectRatio: 390 / 844, level: 40, seed: 7 },
  { aspectRatio: 390 / 844, level: 100, seed: 20261229 },
  { aspectRatio: 1, level: 100, seed: 20261229 },
  { aspectRatio: 390 / 844, level: 250, seed: 31337 }
];

const hashMaze = (maze: unknown): string => createHash('sha256').update(JSON.stringify(maze)).digest('hex');

/** Endless's inputs for a level: the same resolvers the play scene calls (viewport growth and HUD keep-out excluded). */
const buildCase = (c: (typeof CASES)[number]): string => {
  const track = createLegacyLevelPreviewProgressionState(c.level).tracks.player;
  const scale = resolveLegacyProgressionGenerationScale(1, track, SCALE_OPTIONS);
  const { fraction, sizeRule } = resolveLegacyProgressionScaleDetail(1, track, SCALE_OPTIONS);
  const profile = resolveLegacyMazeGenerationProfileForProgression(track, { fraction, sizeRule });
  const maze = runLegacyMazeGenerationJob(createLegacyMazeGenerationJobInput({
    aspectRatio: c.aspectRatio,
    mode: 'play',
    profile,
    scale,
    seed: c.seed,
    selection: { targetComplexity: track.targetComplexity }
  }));
  return hashMaze({ ...maze, generation: undefined });
};

describe('Mazer Generator golden hashes (captured before the mode-config refactor)', () => {
  const keyOf = (c: (typeof CASES)[number]): string => `L${c.level}-seed${c.seed}-aspect${c.aspectRatio.toFixed(4)}`;
  it('same seed + inputs -> the same maze hash as e047e16f', () => {
    const got = Object.fromEntries(CASES.map((c) => [keyOf(c), buildCase(c)]));
    if (process.env.MAZER_GOLDEN_WRITE === '1' || !existsSync(FIXTURE)) {
      writeFileSync(FIXTURE, `${JSON.stringify({ capturedAt: 'e047e16f', hashes: got }, null, 2)}\n`);
    }
    const golden = JSON.parse(readFileSync(FIXTURE, 'utf8')) as { hashes: Record<string, string> };
    expect(got).toEqual(golden.hashes);
  });
});
