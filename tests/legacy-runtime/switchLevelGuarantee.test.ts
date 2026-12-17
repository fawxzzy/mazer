import { describe, expect, it } from 'vitest';
import { createShippedPlayJobInput, shardSweepSeed } from '../../scripts/analysis/lib/shardPlacementSweep';
import { isBleedGateLevel } from '../../src/legacy-runtime/legacyBleedGates';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { yieldToRunner } from '../fixtures/yieldToRunner';

// MAZER-GEN-035: a Switch level (isBleedGateLevel) should carry its Switch on every phone board. The base search is
// best-effort: when no base of the budget lands in its window with a Switch, the best gateless landing ships. The Switch
// rescue now tries more bases on such a board (fewer on a big board, to cap the cost); before it, 294 of 2424 sampled
// Switch boards (L1-600, 2 seeds, 320/390/430) shipped without one, and the coin HUD (#823) moved L24 and L69 on a 320
// phone onto such a search. Same code path as play: the shipped play job (HUD keep-out) then the gated-key cut.
const PHONES = {
  '320': { name: '320', width: 320, height: 568 },
  '390': { name: '390', width: 390, height: 844 },
  '430': { name: '430', width: 430, height: 932 }
} as const;
type Phone = keyof typeof PHONES;

const switchesOn = (level: number, phone: Phone, seed: number): number => {
  const source = runLegacyMazeGenerationJob(createShippedPlayJobInput(level, PHONES[phone], seed)) as LegacyMazeSnapshot;
  return applyLegacyGatedKeys(source, { mode: 'play', level, hazardLayerOn: true }).bleedGates?.length ?? 0;
};

// Boards that still ship without a Switch after the rescue (measured 2026-12-17, k = 0 seeds; see the census in the PR):
// at levels 22-36 the wrap a landed base carries mostly saves no step, so no Switch can guard it (placeLegacyBleedGate
// needs a wrap that saves steps); at 70-100 a wrapped base runs out of room before its target. A follow-up card owns
// them; a board leaving this list is good news (drop it here), a board joining it fails the census below (a ratchet).
const KNOWN_GATELESS = new Set<string>([
  'L22@320#1174221', 'L22@390#1174221', 'L22@430#1174221', 'L28@320#1221735',
  'L28@390#1221735', 'L28@430#1221735', 'L29@390#1229654', 'L29@430#1229654',
  'L31@390#1245492', 'L32@390#1253411', 'L32@430#1253411', 'L36@320#1285087',
  'L36@390#1285087', 'L53@320#1419710', 'L53@390#1419710', 'L62@320#1490981',
  'L69@320#1546414', 'L69@430#1546414', 'L70@430#1554333', 'L72@320#1570171',
  'L73@390#1578090', 'L74@320#1586009', 'L76@390#1601847', 'L76@430#1601847',
  'L78@390#1617685', 'L78@430#1617685', 'L80@320#1633523', 'L80@390#1633523',
  'L80@430#1633523', 'L82@390#1649361', 'L82@430#1649361', 'L83@320#1657280',
  'L84@320#1665199', 'L85@390#1673118', 'L90@320#1712713', 'L91@320#1720632',
  'L94@390#1744389', 'L98@430#1776065', 'L100@430#1791903'
]);

describe('MAZER-GEN-035 Switch levels keep their Switch', () => {
  it('L24 and L69 (the boards the coin HUD left without a Switch) and L59 carry one on a 320 phone', () => {
    for (const [level, seed] of [[24, 1190059], [59, 1467224], [69, 17032277]] as const) {
      expect(isBleedGateLevel(level), `L${level} is a Switch level`).toBe(true);
      expect(switchesOn(level, '320', seed), `L${level}#${seed}`).toBeGreaterThan(0);
    }
  });

  it('sampled census, Switch levels 20-100 on 320/390/430 phones: no board outside the known list ships without a Switch', async () => {
    const missing: string[] = [];
    for (let level = 20; level <= 100; level += 1) {
      if (!isBleedGateLevel(level)) { continue; }
      await yieldToRunner(); // a long synchronous loop must let the runner answer its RPC (MAZER-GOV-009)
      for (const phone of Object.keys(PHONES) as Phone[]) {
        const seed = shardSweepSeed(level, 0, 0);
        const key = `L${level}@${phone}#${seed}`;
        if (!KNOWN_GATELESS.has(key) && switchesOn(level, phone, seed) === 0) { missing.push(key); }
      }
    }
    expect(missing).toEqual([]);
  }, 240_000);
});
