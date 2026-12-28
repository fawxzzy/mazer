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

  test('a small star lit on both sides in another colour is a speck; a star that appears or a long ring is real', () => {
    const w = 40;
    const h = 20;
    const put = (buf: Uint8Array, x: number, y: number, rgb: [number, number, number]): void => { buf.set([...rgb, 255], ((y * w) + x) * 4); };
    const a = solid(w, h, [2, 4, 12]);
    const b = a.slice();
    // Recoloured star: 3x3 at (2,2), red on one side, blue on the other.
    for (let y = 2; y < 5; y += 1) for (let x = 2; x < 5; x += 1) { put(a, x, y, [220, 40, 40]); put(b, x, y, [40, 40, 220]); }
    const speckOnly = diffRgba(a, b, w, h, [], MATCH_CHANNEL_TOLERANCE, 8);
    expect(speckOnly.differing).toBe(9);
    expect(speckOnly.speckPatches).toBe(1);
    expect(speckOnly.realPixels).toBe(0);
    expect(speckOnly.realShare).toBe(0);
    // A star only Daily has (dark on the Endless side) is real even though it is small.
    const appear = b.slice();
    put(appear, 10, 10, [200, 200, 200]);
    expect(diffRgba(a, appear, w, h, [], MATCH_CHANNEL_TOLERANCE, 8).realPixels).toBe(1);
    // A ring segment wider than the speck size is real even when both sides are lit.
    const ringA = solid(w, h, [2, 4, 12]);
    const ringB = ringA.slice();
    for (let x = 5; x < 35; x += 1) { put(ringA, x, 15, [90, 90, 90]); put(ringB, x, 15, [200, 90, 90]); }
    const ring = diffRgba(ringA, ringB, w, h, [], MATCH_CHANNEL_TOLERANCE, 8);
    expect(ring.speckPatches).toBe(0);
    expect(ring.realPixels).toBe(30);
    expect(ring.realBox).toEqual({ x0: 5, x1: 34, y0: 15, y1: 15 });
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
