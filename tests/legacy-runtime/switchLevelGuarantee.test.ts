import { describe, expect, it } from 'vitest';
import { createShippedPlayJobInput, shardSweepSeed } from '../../scripts/analysis/lib/shardPlacementSweep';
import { isBleedGateLevel, isSwitchGuaranteeLevel } from '../../src/legacy-runtime/legacyBleedGates';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { yieldToRunner } from '../fixtures/yieldToRunner';

// MAZER-GEN-035/036/037: a Switch level (isBleedGateLevel) carries its Switch on EVERY board at EVERY viewport. The base
// search is best-effort (GEN-035 added the Switch rescue bases), the guarantee (GEN-036, widened by GEN-037) is the ranked
// fallback behind it: the best landing that carries a Switch, in its window or not. Same code path as play: the shipped
// play job (HUD keep-out) then the gated-key cut. GEN-036 only checked the three phone widths on L22-36 and L70-100;
// the viewport census (scripts/analysis/switch-viewport-census.ts, 9 viewports) then showed 36 of 738 boards on L20-100
// and 107 of 1350 on L101-200 still gateless on landscape, tablet, desktop and square screens (and some phones), so the
// guarantee is the same for every Switch level and every aspect.
const VIEWPORTS = {
  '320': { name: '320', width: 320, height: 568 },
  '390': { name: '390', width: 390, height: 844 },
  '430': { name: '430', width: 430, height: 932 },
  land844: { name: 'land844', width: 844, height: 390 },
  land568: { name: 'land568', width: 568, height: 320 },
  tab768: { name: 'tab768', width: 768, height: 1024 },
  desk1280: { name: 'desk1280', width: 1280, height: 720 },
  desk1920: { name: 'desk1920', width: 1920, height: 1080 },
  square800: { name: 'square800', width: 800, height: 800 }
} as const;
type Viewport = keyof typeof VIEWPORTS;

const generate = (level: number, vp: Viewport, seed: number, skipSwitchGuarantee = false): LegacyMazeSnapshot => {
  const input = createShippedPlayJobInput(level, VIEWPORTS[vp], seed);
  return runLegacyMazeGenerationJob(skipSwitchGuarantee ? { ...input, selection: { ...input.selection, skipSwitchGuarantee: true } } : input) as LegacyMazeSnapshot;
};
const switchesOn = (level: number, vp: Viewport, seed: number): number => (
  applyLegacyGatedKeys(generate(level, vp, seed), { mode: 'play', level, hazardLayerOn: true }).bleedGates?.length ?? 0
);
const gridKey = (maze: LegacyMazeSnapshot): string => (
  `${maze.width}x${maze.height}:${maze.start.x},${maze.start.y}>${maze.goal.x},${maze.goal.y}:${maze.grid.map((row) => row.map((open) => (open ? '1' : '0')).join('')).join('/')}`
);

describe('MAZER-GEN-037 the guaranteed set is every Switch level', () => {
  it('isSwitchGuaranteeLevel equals isBleedGateLevel for every level, and no level below 20 is one', () => {
    const switchLevels: number[] = [];
    for (let level = 1; level <= 600; level += 1) {
      expect(isSwitchGuaranteeLevel(level), `L${level}`).toBe(isBleedGateLevel(level));
      if (isBleedGateLevel(level)) { switchLevels.push(level); }
    }
    expect(switchLevels.every((level) => level >= 20)).toBe(true);
    expect(switchLevels.filter((level) => level <= 100)).toHaveLength(41);
    expect(isSwitchGuaranteeLevel(23)).toBe(false); // not a Switch level
    expect(isSwitchGuaranteeLevel(Number.NaN)).toBe(false);
  });
});

// Boards that shipped without a Switch on main AND on #843 (measured 2026-12-18 by the viewport census, k = 0 and 1 seeds),
// one per failure family: a landscape phone, a desktop, a tablet, a square window, and a 320/390 phone.
const WERE_GATELESS: ReadonlyArray<readonly [number, Viewport, number]> = [
  [42, 'land844', 16818464], [46, 'desk1280', 16850140], [53, '320', 1419710], [59, '320', 16953087],
  [62, 'desk1920', 16976844], [62, 'tab768', 1490981], [66, 'square800', 17008520], [69, 'land568', 1546414],
  [103, '320', 17301523], [110, 'desk1920', 1871093], [113, 'land568', 1894850], [118, 'square800', 1934445], [123, '390', 17459903]
];

describe('MAZER-GEN-037 Switch guarantee at every viewport', () => {
  it('boards that shipped gateless on main or #843 (phones, landscape, tablet, desktop, square) carry a Switch', async () => {
    const missing: string[] = [];
    for (const [level, vp, seed] of WERE_GATELESS) {
      expect(isSwitchGuaranteeLevel(level), `L${level} is a Switch level`).toBe(true);
      await yieldToRunner();
      if (switchesOn(level, vp, seed) === 0) { missing.push(`L${level}@${vp}#${seed}`); }
    }
    expect(missing).toEqual([]);
  }, 240_000);

  it('a board that carries a Switch without the guarantee is byte-identical with and without it; a gateless one is replaced', () => {
    // L123 at 320 px (seed 17459903) got its Switch through the HUD keep-out pass; one phase alone replaced it with a worse board.
    for (const [level, vp, seed] of [[123, '320', 17459903], [24, '390', shardSweepSeed(24, 0, 0)], [59, '430', shardSweepSeed(59, 0, 0)]] as const) {
      const without = generate(level, vp, seed, true);
      if ((without.bleedGates?.length ?? 0) === 0) { continue; }
      expect(gridKey(generate(level, vp, seed)), `L${level}@${vp}#${seed}`).toBe(gridKey(without));
    }
    const pinned = generate(123, '320', 17459903, true);
    expect(pinned.bleedGates?.length ?? 0, 'L123@320#17459903 carries a Switch without the guarantee').toBeGreaterThan(0);
    const gateless = generate(53, '320', 1419710, true);
    expect(gateless.bleedGates?.length ?? 0, 'L53@320#1419710 is gateless without the guarantee').toBe(0);
    expect(gridKey(generate(53, '320', 1419710))).not.toBe(gridKey(gateless));
  }, 120_000);

  it('sampled census, Switch levels 20-100, six viewports (two phones, landscape, tablet, desktop, square): no board without a Switch', async () => {
    const missing: string[] = [];
    for (let level = 20; level <= 100; level += 1) {
      if (!isBleedGateLevel(level)) { continue; }
      await yieldToRunner(); // a long synchronous loop must let the runner answer its RPC (MAZER-GOV-009)
      const seed = shardSweepSeed(level, 0, 0);
      for (const vp of ['320', '430', 'land568', 'tab768', 'desk1920', 'square800'] as Viewport[]) {
        if (switchesOn(level, vp, seed) === 0) { missing.push(`L${level}@${vp}#${seed}`); }
      }
    }
    expect(missing).toEqual([]);
  }, 900_000);

  it('sampled census, Switch levels 101-200 (every third), landscape and desktop: no board without a Switch', async () => {
    const missing: string[] = [];
    let index = 0;
    for (let level = 101; level <= 200; level += 1) {
      if (!isBleedGateLevel(level)) { continue; }
      index += 1;
      if (index % 3 !== 0) { continue; }
      await yieldToRunner();
      const seed = shardSweepSeed(level, 0, 0);
      for (const vp of ['land844', 'desk1280'] as Viewport[]) {
        if (switchesOn(level, vp, seed) === 0) { missing.push(`L${level}@${vp}#${seed}`); }
      }
    }
    expect(missing).toEqual([]);
  }, 600_000);
});
