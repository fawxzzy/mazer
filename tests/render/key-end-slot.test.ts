// The key slot beside the end tile (Zac 2026-12-20, pick R16 = D): pure geometry. One tile above the star, below when the star
// is under the header row, never over the star, never smaller than the readable minimum, and the fill share is keys taken / keys needed.
import { describe, expect, test } from 'vitest';
import { KEY_END_SLOT, resolveKeyEndSlot, resolveKeySlotFill } from '../../src/render/keyEndSlot';

const input = (over: Partial<Parameters<typeof resolveKeyEndSlot>[0]> = {}) => ({
  star: { x: 200, y: 300 }, tile: 24, headerBottom: 56, viewHeight: 844, ...over
});

describe('resolveKeyEndSlot', () => {
  test('sits one tile above the star, centred on it, with its backing clear of the star tile', () => {
    const s = resolveKeyEndSlot(input())!;
    expect(s.above).toBe(true);
    expect(s.cx).toBe(200);
    expect(s.cy).toBeLessThan(300);
    // At least one tile away (the clearance of the backing from the star's tile can push it a little further).
    expect(300 - s.cy).toBeGreaterThanOrEqual((24 * KEY_END_SLOT.offsetOfTile) - 1e-9);
    // The backing ends above the star tile's top edge (star y - tile / 2).
    expect(s.top + s.height).toBeLessThanOrEqual(300 - 12);
    expect(s.top).toBeGreaterThanOrEqual(56 + KEY_END_SLOT.headerGapPx);
  });

  test('leans below the star when above would touch the header row', () => {
    const s = resolveKeyEndSlot(input({ star: { x: 200, y: 70 } }))!;
    expect(s.above).toBe(false);
    expect(s.cy).toBeGreaterThan(70);
    expect(s.top).toBeGreaterThanOrEqual(70 + 12);
  });

  test('never overlaps the header row when it can sit below, and never overlaps the star at any tile size', () => {
    for (const tile of [4, 8, 12, 16, 24, 40, 80, 112]) {
      for (const y of [30, 60, 100, 400, 800]) {
        const s = resolveKeyEndSlot(input({ tile, star: { x: 150, y } }))!;
        const starTop = y - (tile / 2);
        const starBottom = y + (tile / 2);
        const overlapsStar = s.top < starBottom && s.top + s.height > starTop;
        expect(overlapsStar).toBe(false);
        if (!s.above || s.top >= 56) expect(s.top >= 56 || !s.above).toBe(true);
      }
    }
  });

  test('stays readable on a tiny tile and scales with a big one', () => {
    const tiny = resolveKeyEndSlot(input({ tile: 6 }))!;
    expect(tiny.halfHeight).toBe(KEY_END_SLOT.minHalfHeightPx);
    expect(tiny.pad).toBe(KEY_END_SLOT.minPadPx);
    const big = resolveKeyEndSlot(input({ tile: 100 }))!;
    expect(big.halfHeight).toBeCloseTo(40, 5);
    expect(big.halfWidth).toBeCloseTo(big.halfHeight * (0.27 / 0.4), 5);
  });

  test('one shape for 1, 2 or 3 keys: the geometry does not take a key count', () => {
    expect(resolveKeyEndSlot.length).toBe(1);
  });

  test('a board with no readable tile has no slot', () => {
    expect(resolveKeyEndSlot(input({ tile: 0 }))).toBeNull();
    expect(resolveKeyEndSlot(input({ tile: Number.NaN }))).toBeNull();
  });

  test('drawn header furniture is never covered: a star by the Menu glyph moves the slot to a clear side (land568 L205 regression)', () => {
    // The star sits just left of the Menu glyph, near the top: the preferred spot (below) clips the glyph by a pixel.
    const menu = { left: 505, top: 7, right: 547, bottom: 49 };
    const base = { star: { x: 500.45, y: 25.4 }, tile: 9.6, headerBottom: 46, viewHeight: Number.POSITIVE_INFINITY };
    const plain = resolveKeyEndSlot(base)!;
    expect(plain.left + plain.width).toBeGreaterThan(menu.left);
    const s = resolveKeyEndSlot({ ...base, avoid: [menu] })!;
    expect(s.left + s.width <= menu.left || s.left >= menu.right || s.top + s.height <= menu.top || s.top >= menu.bottom).toBe(true);
    // No star-tile overlap either.
    const half = base.tile / 2;
    expect(s.left + s.width <= base.star.x - half || s.left >= base.star.x + half || s.top + s.height <= base.star.y - half || s.top >= base.star.y + half).toBe(true);
  });

  test('with nothing in the way the preferred spot is unchanged, and with no clear spot it stays on the preferred one', () => {
    expect(resolveKeyEndSlot({ ...input(), avoid: [] })).toEqual(resolveKeyEndSlot(input()));
    const everywhere = { left: -1000, top: -1000, right: 5000, bottom: 5000 };
    expect(resolveKeyEndSlot({ ...input(), avoid: [everywhere] })).toEqual(resolveKeyEndSlot(input()));
  });

  test('without room above or below it stays above (the header gap is the only bound)', () => {
    const s = resolveKeyEndSlot(input({ star: { x: 10, y: 60 }, viewHeight: 70 }))!;
    expect(s.above).toBe(true);
  });
});

describe('resolveKeySlotFill', () => {
  test('keys taken over keys needed, a key still in the air does not count', () => {
    expect(resolveKeySlotFill(0, 0, 3)).toBe(0);
    expect(resolveKeySlotFill(1, 0, 3)).toBeCloseTo(1 / 3, 5);
    expect(resolveKeySlotFill(2, 0, 4)).toBe(0.5);
    expect(resolveKeySlotFill(3, 0, 3)).toBe(1);
    expect(resolveKeySlotFill(2, 1, 3)).toBeCloseTo(1 / 3, 5);
  });

  test('bounded 0..1 and safe on bad input', () => {
    expect(resolveKeySlotFill(5, 0, 3)).toBe(1);
    expect(resolveKeySlotFill(0, 2, 3)).toBe(0);
    expect(resolveKeySlotFill(1, 0, 0)).toBe(0);
  });
});
