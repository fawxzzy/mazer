import { describe, expect, it } from 'vitest';
import { createShippedPlayJobInput, shardSweepSeed } from '../../scripts/analysis/lib/shardPlacementSweep';
import { isBleedGateLevel, isSwitchGuaranteeLevel, SWITCH_GUARANTEE_RANGES } from '../../src/legacy-runtime/legacyBleedGates';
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

// Boards outside the guaranteed ranges that still ship without a Switch after the GEN-035 rescue (measured 2026-12-17,
// k = 0 seeds): the search there stays best-effort and a follow-up card owns them. A board leaving this list is good news
// (drop it here), a board joining it fails the census below (a ratchet). Inside L22-36 and L70-100 there is no list:
// MAZER-GEN-036 guarantees the Switch (isSwitchGuaranteeLevel), and the second block below asserts it for every level.
const KNOWN_GATELESS = new Set<string>([
  'L53@320#1419710', 'L53@390#1419710', 'L62@320#1490981', 'L69@320#1546414', 'L69@430#1546414'
]);

const guaranteedLevels = (): number[] => {
  const levels: number[] = [];
  for (const [from, to] of SWITCH_GUARANTEE_RANGES) {
    for (let level = from; level <= to; level += 1) { if (isSwitchGuaranteeLevel(level)) { levels.push(level); } }
  }
  return levels;
};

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

// MAZER-GEN-036 (Zac's yes 2026-12-17): "guarantee a Switch on levels 22-36 and 70-100". Before it, 39 of 72 and 55 of 189
// sampled boards of those Switch levels shipped without one: a base that carries a Switch almost never lands in the felt
// window there, so the search ended with the best in-window gateless maze. The guarantee keeps the best landing that
// carries a Switch, in its window or not, and ships it when nothing better exists.
describe('MAZER-GEN-036 Switch guarantee on L22-36 and L70-100', () => {
  it('the guaranteed set is exactly the Switch levels inside the two ranges', () => {
    expect(SWITCH_GUARANTEE_RANGES).toEqual([[22, 36], [70, 100]]);
    const expected: number[] = [];
    for (let level = 1; level <= 600; level += 1) {
      const inRange = (level >= 22 && level <= 36) || (level >= 70 && level <= 100);
      if (inRange && isBleedGateLevel(level)) { expected.push(level); }
    }
    expect(guaranteedLevels()).toEqual(expected);
    expect(expected).toEqual([22, 24, 28, 29, 31, 32, 34, 36, 70, 72, 73, 74, 76, 78, 80, 81, 82, 83, 84, 85, 86, 90, 91, 93, 94, 95, 97, 98, 100]);
    expect(isSwitchGuaranteeLevel(23)).toBe(false); // not a Switch level
    expect(isSwitchGuaranteeLevel(42)).toBe(false); // a Switch level outside the ranges
    expect(isSwitchGuaranteeLevel(Number.NaN)).toBe(false);
  });

  it('every guaranteed level carries a Switch on 320/390/430 phones for two seeds (k = 0 and 1)', async () => {
    const missing: string[] = [];
    for (const level of guaranteedLevels()) {
      await yieldToRunner();
      for (const k of [0, 1]) {
        const seed = shardSweepSeed(level, 0, k);
        for (const phone of Object.keys(PHONES) as Phone[]) {
          if (switchesOn(level, phone, seed) === 0) { missing.push(`L${level}@${phone}#${seed}`); }
        }
      }
    }
    expect(missing).toEqual([]);
  }, 480_000);

  it('the boards GEN-035 listed as gateless (L22, L28, L36, L80, L100) now carry a Switch', () => {
    for (const [level, phone, seed] of [[22, '320', 1174221], [28, '320', 1221735], [36, '390', 1285087], [80, '430', 1633523], [100, '430', 1791903]] as const) {
      expect(isSwitchGuaranteeLevel(level)).toBe(true);
      expect(switchesOn(level, phone, seed), `L${level}@${phone}#${seed}`).toBeGreaterThan(0);
    }
  });
});
