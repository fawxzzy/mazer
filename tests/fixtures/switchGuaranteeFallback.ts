import { expect } from 'vitest';
import { isSwitchGuaranteeLevel } from '../../src/legacy-runtime/legacyBleedGates';

// MAZER-GEN-036/037: on every Switch level the generator ships, when no on-window landing carries a Switch, the nearest
// landing that does (Zac's trade-off). That board skips the tuning pass, so it can sit off its felt window, carry no
// fringe and sit under the reverse floor. Tests that pin those per-board properties exempt such a board, and only when
// it is a guaranteed level, carries its Switch and sits within the census bound of its target.
export const GUARANTEE_FALLBACK_DISTANCE_BOUND = 250;

interface FallbackMaze {
  generation?: { selection?: { selectedDistance?: number } };
  bleedGates?: readonly unknown[];
}

// Returns true (after asserting the bound) when the maze is a Switch-guarantee fallback; the caller then skips its
// window, fringe and reverse-floor checks for that board only.
export const expectSwitchGuaranteeFallback = (maze: unknown, level: number, label = ''): boolean => {
  const source = maze as FallbackMaze;
  const distance = source.generation?.selection?.selectedDistance ?? 0;
  return expectSwitchGuaranteeFallbackSample({ guaranteeDistance: distance, switches: source.bleedGates?.length ?? 0 }, level, label);
};

export const expectSwitchGuaranteeFallbackSample = (
  sample: { guaranteeDistance: number; switches: number },
  level: number,
  label = ''
): boolean => {
  if (sample.guaranteeDistance <= 0) { return false; }
  expect(isSwitchGuaranteeLevel(level), `${label} L${level} is off its window only through the Switch guarantee`).toBe(true);
  expect(sample.switches, `${label} L${level} fallback carries its Switch`).toBeGreaterThan(0);
  expect(sample.guaranteeDistance, `${label} L${level} fallback distance bound`).toBeLessThanOrEqual(GUARANTEE_FALLBACK_DISTANCE_BOUND);
  return true;
};
