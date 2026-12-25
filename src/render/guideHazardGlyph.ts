/**
 * Guide (and intro card) icon for the Key (the only hazard-layer kind left, 2026-12-24), drawn with plain Graphics
 * calls like guideSoundGlyph.ts; the colour is the accent passed in by the scene (`resolveGuideHazardAccent`).
 */
import { cyberArcadeMaterial } from './cyberArcadeMaterial';
import { drawShardGem, SHARD_LOOK } from './shardLook';

export type GuideHazardGlyph = 'hazard-shard';

export interface GuideHazardGlyphGraphics {
  fillStyle(color: number, alpha?: number): unknown;
  fillRect(x: number, y: number, width: number, height: number): unknown;
  fillCircle(x: number, y: number, radius: number): unknown;
  fillPoints(points: Array<{ x: number; y: number }>, closeShape?: boolean): unknown;
  lineStyle(width: number, color: number, alpha?: number): unknown;
  strokeCircle(x: number, y: number, radius: number): unknown;
}

export const resolveGuideHazardAccent = (glyph: GuideHazardGlyph): number => {
  switch (glyph) {
    case 'hazard-shard': return cyberArcadeMaterial.signal.warning;
  }
};

export const drawGuideHazardGlyph = (
  graphics: GuideHazardGlyphGraphics,
  glyph: GuideHazardGlyph,
  centerX: number,
  centerY: number,
  radius: number,
  _color: number
): void => {
  const unit = radius / 10;
  switch (glyph) {
    case 'hazard-shard': {
      // The board's key (shardLook.ts drawShardGem, A Skeleton by default), so the Guide row matches what play shows.
      drawShardGem(graphics, centerX, centerY, 8 * unit, 8 * unit * (SHARD_LOOK.gem.halfWidthOfTile / SHARD_LOOK.gem.halfHeightOfTile), 1, Math.max(1, unit));
      return;
    }
  }
};
