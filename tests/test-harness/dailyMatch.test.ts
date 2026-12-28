import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
// @ts-expect-error plain .mjs harness module without type declarations
import { MATCH_CHANNEL_TOLERANCE, diffDomSignatures, diffRgba } from '../../scripts/test-harness/dailyMatch.mjs';
import { TEST_SCENARIOS } from '../../src/testHarness/scenarios';

/** A width x height RGBA buffer filled with one colour. */
const solid = (width: number, height: number, rgb: [number, number, number]): Uint8Array => {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) out.set([...rgb, 255], i * 4);
  return out;
};

describe('daily redo v2 match check (scripts/test-harness/dailyMatch.mjs)', () => {
  test('identical frames differ nowhere', () => {
    const a = solid(4, 3, [10, 20, 30]);
    expect(diffRgba(a, a.slice(), 4, 3, [])).toEqual({ box: null, compared: 12, differing: 0, share: 0 });
  });

  test('a changed pixel outside the masks counts, inside a mask it does not', () => {
    const a = solid(4, 4, [0, 0, 0]);
    const b = a.slice();
    b.set([200, 0, 0, 255], ((1 * 4) + 2) * 4); // pixel (2, 1)
    const open = diffRgba(a, b, 4, 4, []);
    expect(open.differing).toBe(1);
    expect(open.box).toEqual({ x0: 2, x1: 2, y0: 1, y1: 1 });
    const masked = diffRgba(a, b, 4, 4, [{ x0: 2, x1: 3, y0: 0, y1: 2 }]);
    expect(masked.differing).toBe(0);
    expect(masked.compared).toBe(14);
  });

  test('channel noise up to the tolerance is not a difference', () => {
    const a = solid(2, 2, [100, 100, 100]);
    const b = solid(2, 2, [100 + MATCH_CHANNEL_TOLERANCE, 100, 100]);
    expect(diffRgba(a, b, 2, 2, []).differing).toBe(0);
    expect(diffRgba(a, solid(2, 2, [101 + MATCH_CHANNEL_TOLERANCE, 100, 100]), 2, 2, []).share).toBe(1);
  });

  test('DOM signature diff lists the lines only one side has', () => {
    expect(diffDomSignatures(['a', 'b'], ['b', 'c'])).toEqual({ onlyDaily: ['c'], onlyEndless: ['a'] });
    expect(diffDomSignatures(['a'], ['a'])).toEqual({ onlyDaily: [], onlyEndless: [] });
  });

  test('every drive step a scenario names exists in the runner', () => {
    const runner = readFileSync('scripts/test-harness/run.mjs', 'utf8');
    const steps = new Set(TEST_SCENARIOS.flatMap((s) => s.drive ?? []));
    for (const step of steps) expect(runner.includes(`'${step}':`) || runner.includes(`  ${step}:`), step).toBe(true);
  });
});
