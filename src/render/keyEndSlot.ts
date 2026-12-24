// The key slot beside the end tile (Zac 2026-12-20, pick R16 = D): ONE key outline sits next to the locked end star and fills
// as the keys are taken (a third, a half, all the way), so 1, 2 or 3 keys read the same size at every level. It replaces the
// header key counter (legacyHudStyle.ts). When the star opens the slot goes with the lock.
// This file is the pure geometry: where the slot sits, how big it is and which way it leans. shardSceneLayer.ts paints it.
//   - It sits one tile ABOVE the end tile, or BELOW it when the tile is under (or too near) the header row, so it never goes
//     under the Menu button or the coin count.
//   - It is at least MIN_HALF_HEIGHT_PX tall so it still reads on the smallest tiles, and never overlaps the star itself.
// Pure: no Phaser, DOM or clock.
import { SHARD_LOOK } from './shardLook';

export const KEY_END_SLOT = Object.freeze({
  /** Slot half height as a share of the tile. */
  halfHeightOfTile: 0.4,
  /** Never smaller than this on a small tile (CSS px), so the outline stays readable. */
  minHalfHeightPx: 6,
  /** Distance of the slot centre from the star centre, as a share of the tile. */
  offsetOfTile: 1.05,
  /** Soft backing round the slot, as a share of the tile (at least `minPadPx`). No line, no border. */
  padOfTile: 0.1,
  minPadPx: 2,
  /** Backing alpha (bg.canvas): enough that the slot reads over a corridor, light enough that the maze shows. */
  backingAlpha: 0.7,
  /** Gap kept between the slot's backing and the header row (CSS px). */
  headerGapPx: 2,
  /** Gap kept between the slot's backing and the star's tile (CSS px). */
  starGapPx: 2
});

export interface KeyEndSlotInput {
  /** The end star's centre on screen (CSS px). */
  readonly star: { readonly x: number; readonly y: number };
  /** One tile's size on screen (CSS px). */
  readonly tile: number;
  /** The bottom edge of the header row (coin count, Menu button): the slot's backing never crosses it. */
  readonly headerBottom: number;
  /** The screen's height (CSS px): when the slot cannot sit above, it sits below only if it fits. */
  readonly viewHeight: number;
  /** Header furniture that is really drawn (the Menu glyph, the coin count): the slot's backing never overlaps these. */
  readonly avoid?: readonly KeySlotRect[];
}

export interface KeySlotRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface KeyEndSlotLayout {
  readonly cx: number;
  readonly cy: number;
  readonly halfHeight: number;
  readonly halfWidth: number;
  readonly pad: number;
  /** True when the slot sits above the end tile, false when below. */
  readonly above: boolean;
  /** The backing rectangle (the footprint the slot covers on the board). */
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Pure: the slot's centre, size and backing. Null for a board with no readable tile. */
export const resolveKeyEndSlot = (input: KeyEndSlotInput): KeyEndSlotLayout | null => {
  const ts = input.tile;
  if (!(ts > 0) || !Number.isFinite(ts)) return null;
  const k = KEY_END_SLOT;
  const ratio = SHARD_LOOK.gem.halfWidthOfTile / SHARD_LOOK.gem.halfHeightOfTile;
  const halfHeight = Math.max(ts * k.halfHeightOfTile, k.minHalfHeightPx);
  const halfWidth = halfHeight * ratio;
  const pad = Math.max(ts * k.padOfTile, k.minPadPx);
  // From the star's centre: far enough that the backing clears the star's tile.
  const off = Math.max(ts * k.offsetOfTile, (ts / 2) + k.starGapPx + halfHeight + pad);
  const side = Math.max(ts * k.offsetOfTile, (ts / 2) + k.starGapPx + halfWidth + pad);
  const width = (halfWidth + pad) * 2;
  const height = (halfHeight + pad) * 2;
  const at = (cx: number, cy: number, above: boolean): KeyEndSlotLayout => ({
    cx, cy, halfHeight, halfWidth, pad, above, left: cx - (width / 2), top: cy - (height / 2), width, height
  });
  const aboveCy = input.star.y - off;
  const fitsAbove = aboveCy - halfHeight - pad >= input.headerBottom + k.headerGapPx;
  const belowCy = input.star.y + off;
  const fitsBelow = belowCy + halfHeight + pad <= input.viewHeight;
  // Above unless it would touch the header; below only when that fits (else above, clipped by nothing but the header gap).
  const above = fitsAbove || !fitsBelow;
  const first = at(input.star.x, above ? aboveCy : belowCy, above);
  const avoid = input.avoid ?? [];
  const clear = (c: KeyEndSlotLayout): boolean => !avoid.some((r) => c.left < r.right && c.left + c.width > r.left && c.top < r.bottom && c.top + c.height > r.top);
  if (clear(first)) return first;
  // The preferred spot sits on drawn header furniture (a star in the header corner, next to the Menu glyph): try the other
  // side, then beside the star, and keep the first that is clear. Nothing clear: the preferred spot.
  const others: KeyEndSlotLayout[] = [
    at(input.star.x, above ? belowCy : aboveCy, !above),
    at(input.star.x - side, input.star.y, above),
    at(input.star.x + side, input.star.y, above)
  ];
  return others.find((c) => c.left >= 0 && c.top >= 0 && clear(c)) ?? first;
};

/** Share of the slot that is filled: the keys taken so far (minus any still in the air) over the keys the level needs. */
export const resolveKeySlotFill = (collected: number, inAir: number, count: number): number => {
  if (!(count > 0)) return 0;
  return Math.max(0, Math.min(1, (collected - inAir) / count));
};
