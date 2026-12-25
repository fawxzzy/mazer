// Endless keeps ONLY Keys and Switches (Zac 2026-12-24). Pulse Gate, Sentry, Hunter, the hazard layer flag, the hazard lab,
// the world clock, the overlay and gate renderers are gone. This file pins that: if one of them comes back, or a Key stops being
// placed without a flag, it fails here. Internal names that survive on purpose (hazard-shard ids, the signed schedule and
// exposure core) are listed in docs/playbook-notes/2026-12-24-remove-hazards.md.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { LEGACY_FIRST_TIME_CARDS, LEGACY_FIRST_TIME_LIVE_CARD_IDS } from '../../src/legacy-runtime/legacyFirstTimeCards';
import { LEGACY_GUIDE_HAZARD_ROWS, LEGACY_GUIDE_ROWS } from '../../src/legacy-runtime/legacyGuideContent';
import { HELP_FAQ_ROWS } from '../../src/ui/help/helpState';
import { HAZARD_AUDIO_EVENTS } from '../../src/legacy-runtime/legacyHazardAudioEvents';
import { LEGACY_SOUND_EFFECT_TONES } from '../../src/legacy-runtime/legacySoundEffects';
import { MECHANIC_ICON_IDS } from '../../src/render/mechanicIcons';
import { SHARD_SWEEP_VIEWPORTS, createShippedPlayJobInput, installShardsLikePlay, shardSweepSeed } from '../../scripts/analysis/lib/shardPlacementSweep';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';

const ROOT = process.cwd();

const walk = (dir: string, out: string[] = []): string[] => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
};

describe('Endless keeps only Keys and Switches', () => {
  test('the Guide lists the Key as its only hazard row, and no Pulse Gate, Sentry or Hunter row anywhere', () => {
    expect(LEGACY_GUIDE_HAZARD_ROWS.map((row) => row.id)).toEqual(['hazard-shard']);
    const text = JSON.stringify([...LEGACY_GUIDE_ROWS, ...LEGACY_GUIDE_HAZARD_ROWS]).toLowerCase();
    expect(text).not.toMatch(/pulse gate|sentry|sentries|hunter/);
  });

  test('Help answers and the update entries name no removed kind, and the removal has its own player-facing entry', () => {
    expect(JSON.stringify(HELP_FAQ_ROWS).toLowerCase()).not.toMatch(/pulse gate|sentry|sentries|hunter/);
    const dir = join(ROOT, 'content/updates/entries');
    const removal = readFileSync(join(dir, '2026-12-24-d.json'), 'utf8');
    expect(removal).toMatch(/Pulse Gates, Sentries and Hunters are gone from Endless/);
    // Entries written before the removal may name the kinds; none written after may describe them as present.
    for (const name of readdirSync(dir).filter((file) => file > '2026-12-24-d.json')) {
      expect(readFileSync(join(dir, name), 'utf8').toLowerCase(), name).not.toMatch(/pulse gate|sentry|sentries|hunter/);
    }
  });

  test('first-time cards: no Pulse Gate card, no touch kind for it; Key and Switch cards stay live', () => {
    expect(LEGACY_FIRST_TIME_CARDS.map((card) => card.id)).not.toContain('mechanic.pulse-gate');
    expect(LEGACY_FIRST_TIME_LIVE_CARD_IDS).toEqual(expect.arrayContaining(['mechanic.locked-gate', 'mechanic.switch']));
    expect(JSON.stringify(LEGACY_FIRST_TIME_CARDS)).not.toContain('pulse-gate');
  });

  test('mechanic icons: no pulse-gate icon; the Key and the Switch keep theirs', () => {
    expect(MECHANIC_ICON_IDS).not.toContain('pulse-gate');
    expect(MECHANIC_ICON_IDS).toEqual(expect.arrayContaining(['shard', 'switch']));
  });

  test('audio: the only hazard event is the Key pickup, and the removed hazard sounds are gone', () => {
    expect(Object.keys(HAZARD_AUDIO_EVENTS)).toEqual(['hazard.shard.collected']);
    for (const kind of ['hazardIntro', 'hazardTier', 'hazardGateClosing', 'hazardContact', 'hazardBurnout']) {
      expect(Object.keys(LEGACY_SOUND_EFFECT_TONES)).not.toContain(kind);
    }
    expect(Object.keys(LEGACY_SOUND_EFFECT_TONES)).toContain('shardCollected');
  });

  test('the flag, lab, world clock, overlay and gate renderer modules are gone', () => {
    for (const file of [
      'src/legacy-runtime/legacyHazardLayerFlag.ts',
      'src/legacy-runtime/legacyHazardLabBoot.ts',
      'src/legacy-runtime/legacyWorldClock.ts',
      'src/legacy-runtime/legacyHazardOverlay.ts',
      'src/legacy-runtime/legacyHazardGateController.ts',
      'src/render/hazardGateLayer.ts',
      'src/render/hazardMomentRenderer.ts',
      'src/mazer-core/hazards/sentry.ts',
      'src/mazer-core/hazards/contact.ts'
    ]) {
      expect(existsSync(join(ROOT, file)), file).toBe(false);
    }
  });

  test('src names no removed identifier (flag, ?lab=hazards, hazard lab, gate layout, pulse gate runtime)', () => {
    const banned = /HAZARD_LAYER_BUILD_DEFAULT|resolveHazardLayerEnabled|resolveHazardLayerState|HAZARD_LAB_STORAGE_KEY|lab=hazards|hazardLab\b|hazardGateLayout|createLegacyWorldClock|drawHazardGates|HazardMomentView/;
    const hits = walk(join(ROOT, 'src')).filter((file) => banned.test(readFileSync(file, 'utf8')));
    expect(hits.map((file) => file.slice(ROOT.length + 1))).toEqual([]);
  });

  test('src names no removed demo telegraph kind or reset scope (timed-gate, patrol-lane); a stored enemy-contact marker is read as player only', () => {
    const banned = /'timed-gate'|'patrol-lane'|DemoTimedGatePlacement|DemoPatrolPlacement/;
    const hits = walk(join(ROOT, 'src')).filter((file) => banned.test(readFileSync(file, 'utf8')));
    expect(hits.map((file) => file.slice(ROOT.length + 1))).toEqual([]);
    // The one place the old scope name may still appear is the read-side alias in the checkpoint store.
    const scopeHits = walk(join(ROOT, 'src')).filter((file) => /enemy-contact/.test(readFileSync(file, 'utf8')));
    expect(scopeHits.map((file) => file.slice(ROOT.length + 1).split('\\').join('/'))).toEqual(['src/legacy-runtime/legacyEndlessCheckpointStore.ts']);
  });

  test('Keys are still placed with no flag and no lab: real play boards at L10, L30, L100 and L200 get keys', () => {
    const phone = SHARD_SWEEP_VIEWPORTS[0]!;
    for (const level of [10, 30, 100, 200]) {
      const maze = applyLegacyGatedKeys(
        runLegacyMazeGenerationJob(createShippedPlayJobInput(level, phone, shardSweepSeed(level, 0, 0))) as LegacyMazeSnapshot,
        { mode: 'play', level }
      );
      const { run } = installShardsLikePlay(maze, level);
      const info = run.describe();
      expect(info.cells.length, `L${level} keys`).toBeGreaterThan(0);
    }
  });

  test('the Switch (bleed gate) is untouched: gated levels still carry bleedGates', () => {
    const phone = SHARD_SWEEP_VIEWPORTS[0]!;
    let withSwitch = 0;
    for (const level of [13, 30, 60, 100, 200]) {
      for (let k = 0; k < 4; k += 1) {
        const maze = applyLegacyGatedKeys(
          runLegacyMazeGenerationJob(createShippedPlayJobInput(level, phone, shardSweepSeed(level, 0, k))) as LegacyMazeSnapshot,
          { mode: 'play', level }
        );
        if ((maze.bleedGates ?? []).length > 0) withSwitch += 1;
      }
    }
    expect(withSwitch).toBeGreaterThan(0);
  });
});
