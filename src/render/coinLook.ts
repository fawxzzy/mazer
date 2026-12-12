/**
 * The coin (MAZER-ECON-002): the pure geometry and art of one coin, drawn into any painter that has Phaser Graphics'
 * fill calls (tests hand in a recording fake).
 *
 * ONE look, the one Zac picked on 2026-12-11 ("i like the d concept but coins dont match the art style and need to be smaller
 * .. more gold"; the "tinystar" option): a round true-gold coin with a raised star, drawn in the game's pickup style
 * (shardLook.ts / keyGlyph.ts rules: flat facets of ONE tone, a hairline bg.canvas keyline, a bright text.primary sliver on the
 * upper-left edge), at 22% of a tile. The compare-only looks of the options pages were removed when the pick was baked in.
 *
 * On the board the coin turns slowly (coinSpin.ts bakes 24 turn frames of THIS art; coinSpinSprites.ts shows them on one shared
 * phase). This module's still face is frame 0 of that turn, the Reduced Motion frame, the `coinSpin=off` frame, the HUD pill coin,
 * the pickup flight and the Guide / first-time card icon.
 *
 * Told apart from a key GEM and the end STAR (tests/render/coinLook.test.ts measures it): round, never pointed (a key is a
 * pointed diamond, the end star a five-point star), and its star sits INSIDE a gold disc.
 * Whole-pixel rules (pixelAlignment.ts): centre and radius are rounded to whole css px before any call.
 *
 * Pure: no Phaser, DOM or wall clock.
 */
import { mixColor } from './boardTileStyle';
import { MOTION_LOOP_MS, motionLoopPhase } from './motionScale';
import { phaserMaterialAliases } from '../theme/tokens';

/** The subset of Phaser.GameObjects.Graphics a coin uses. */
export interface CoinPainter {
  fillStyle(color: number, alpha?: number): unknown;
  lineStyle(width: number, color: number, alpha?: number): unknown;
  fillEllipse(x: number, y: number, width: number, height: number): unknown;
  strokeEllipse(x: number, y: number, width: number, height: number): unknown;
  fillCircle(x: number, y: number, radius: number): unknown;
  strokeCircle(x: number, y: number, radius: number): unknown;
  fillRoundedRect(x: number, y: number, width: number, height: number, radius: number): unknown;
  strokeRoundedRect(x: number, y: number, width: number, height: number, radius: number): unknown;
  fillPoints(points: readonly { x: number; y: number }[], closeShape?: boolean): unknown;
}

const REWARD = phaserMaterialAliases['semantic.reward'];
const CANVAS = phaserMaterialAliases['bg.canvas'];
const LIGHT = phaserMaterialAliases['text.primary'];

/** The game's pickup facet mixes (shardLook.ts): lit toward text.primary 0.55, side 0.18, shade toward bg.canvas 0.42. */
const SHARD_LIT_MIX = 0.55;
const SHARD_SIDE_MIX = 0.18;
const SHARD_SHADE_MIX = 0.42;

export interface CoinPalette {
  /** The base tone: true gold (semantic.reward). */
  readonly tone: number;
  readonly lit: number;
  readonly side: number;
  readonly shade: number;
  /** The hairline keyline (bg.canvas, like the key gem's). */
  readonly keyline: number;
  /** The bright sliver, the sheen and the sparkle. */
  readonly highlight: number;
}

/** Every coin colour, all from theme tokens (no raw literals). */
export const COIN_PALETTE: CoinPalette = Object.freeze({
  tone: REWARD,
  lit: mixColor(REWARD, LIGHT, SHARD_LIT_MIX),
  side: mixColor(REWARD, LIGHT, SHARD_SIDE_MIX),
  shade: mixColor(REWARD, CANVAS, SHARD_SHADE_MIX),
  keyline: CANVAS,
  highlight: LIGHT
});

/** The accent the HUD pill ring and other coin chrome use. */
export const COIN_ACCENT = COIN_PALETTE.lit;

/** Board radius as a share of the tile (Zac's pick: 22%, the smallest option shown). */
export const COIN_RADIUS_OF_TILE = 0.22;
/** The icon coin (Guide row, first-time card) is the board coin times this: it is the whole subject there, so it is bigger. */
export const COIN_ICON_SCALE = 1.4;

export const COIN_LOOK = Object.freeze({
  minRadiusPx: 4,
  /** The still coin's rim twinkle loops on the beat (the HUD pill and a flight; the board coins use the spin's own sparkle). */
  beatMs: MOTION_LOOP_MS.beat,
  /** A coin's phase offset spreads over this loop, so two flights never twinkle in step. */
  phaseSpreadMs: MOTION_LOOP_MS.blink
});

export interface CoinGeometry {
  /** Whole-pixel centre. */
  readonly cx: number;
  readonly cy: number;
  /** Whole-pixel radius. */
  readonly radius: number;
}

/** Pure: the coin's whole-pixel centre and radius for a tile of `tile` css px (min COIN_LOOK.minRadiusPx). */
export const resolveCoinGeometry = (cx: number, cy: number, tile: number, scale = 1): CoinGeometry => ({
  cx: Math.round(cx),
  cy: Math.round(cy),
  radius: Math.max(COIN_LOOK.minRadiusPx, Math.round(tile * COIN_RADIUS_OF_TILE * scale))
});

/** Pure: the icon coin's geometry inside an icon tile of `tile` px (the Guide's still coin and its spinning sprite share it). */
export const resolveCoinIconGeometry = (cx: number, cy: number, tile: number): CoinGeometry => ({
  cx: Math.round(cx),
  cy: Math.round(cy),
  radius: Math.max(COIN_LOOK.minRadiusPx, Math.round(tile * COIN_RADIUS_OF_TILE * COIN_ICON_SCALE))
});

/** A stable 0..1 offset per coin (golden-ratio spread of its row-major cell index), so two flights never twinkle in step. */
export const resolveCoinPhaseOffset = (index: number): number => ((Math.max(0, Math.floor(index)) * 0.6180339887) % 1);

export interface CoinFrame {
  /** 0..1 along the beat loop (the rim twinkle); 0 = no twinkle. */
  readonly beat: number;
}

/** The face-on still frame with no twinkle: frame 0 of the spin bake. */
export const COIN_FRAME_PLAIN: CoinFrame = Object.freeze({ beat: 0 });
/** The Reduced Motion still frame: a fixed, calm sparkle (same value every call). */
export const COIN_FRAME_STILL: CoinFrame = Object.freeze({ beat: 0.25 });

/** Pure: the still coin's twinkle at `nowMs`. Reduced Motion gives the still frame. */
export const resolveCoinFrame = (nowMs: number, phaseOffset: number, reducedMotion: boolean): CoinFrame => {
  if (reducedMotion) return COIN_FRAME_STILL;
  return { beat: motionLoopPhase(nowMs + (phaseOffset * COIN_LOOK.phaseSpreadMs), COIN_LOOK.beatMs) };
};

const starPoints = (cx: number, cy: number, outer: number, inner: number, rotation: number): { x: number; y: number }[] => {
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 === 0 ? outer : inner;
    const a = rotation + ((i * Math.PI) / 5);
    points.push({ x: cx + (Math.sin(a) * r), y: cy - (Math.cos(a) * r) });
  }
  return points;
};

/** Points along a circle from angle `from` to `to` (radians, screen coords: 0 = right, PI/2 = down). */
const arcPoints = (cx: number, cy: number, r: number, from: number, to: number, steps: number): { x: number; y: number }[] => {
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const a = from + (((to - from) * i) / steps);
    points.push({ x: cx + (Math.cos(a) * r), y: cy + (Math.sin(a) * r) });
  }
  return points;
};

/**
 * Draws one coin: a hairline keyline, a face split into a lighter upper-left facet and a shaded lower-right facet, a raised star
 * (lit, with a half-pixel shade edge on its lower right), the bright sliver on the upper-left edge and, when `frame.beat` is
 * set, a twinkle on the upper-right rim. `alpha` is the build/deconstruct fade times the coin's own icon reveal.
 */
export const drawCoin = (g: CoinPainter, geo: CoinGeometry, frame: CoinFrame, alpha = 1): void => {
  if (!(alpha > 0)) return;
  const p = COIN_PALETTE;
  const { cx, cy, radius } = geo;
  // 1. Hairline keyline: a filled circle one css px larger than the face (fill-only, like the key gem's).
  g.fillStyle(p.keyline, alpha);
  g.fillCircle(cx, cy, radius);
  const face = Math.max(2, radius - 1);
  // 2. Facets: shaded lower-right, then the lighter upper-left half (split on the down-left to up-right diagonal).
  g.fillStyle(p.shade, alpha);
  g.fillCircle(cx, cy, face);
  g.fillStyle(p.side, alpha);
  g.fillPoints(arcPoints(cx, cy, face, Math.PI * 0.75, Math.PI * 1.75, 12), true);
  // 3. The raised star: a shade copy offset down-right, then the lit star.
  const outer = Math.max(2, Math.round(face * 0.7));
  const inner = Math.max(1, outer * 0.46);
  g.fillStyle(p.shade, alpha);
  g.fillPoints(starPoints(cx + 0.5, cy + 0.5, outer, inner, 0), true);
  g.fillStyle(p.lit, alpha);
  g.fillPoints(starPoints(cx, cy, outer, inner, 0), true);
  // 4. The bright sliver just inside the lit upper-left edge.
  const sliver = Math.max(1, Math.round(radius * 0.2));
  g.fillStyle(p.highlight, alpha * 0.85);
  g.fillPoints([
    ...arcPoints(cx, cy, face, Math.PI * 1.05, Math.PI * 1.45, 5),
    ...arcPoints(cx, cy, Math.max(1, face - sliver), Math.PI * 1.45, Math.PI * 1.05, 5)
  ], true);
  // 5. Twinkle on the upper-right rim, on the beat (a fixed mid sparkle under Reduced Motion; none on the plain frame).
  const tw = Math.sin(frame.beat * Math.PI);
  if (tw > 0.05) {
    const sx = cx + Math.round(radius * 0.66);
    const sy = cy - Math.round(radius * 0.66);
    const arm = Math.max(1, Math.round(radius * 0.5 * tw));
    g.fillStyle(p.highlight, alpha * (0.35 + (0.6 * tw)));
    g.fillPoints([{ x: sx, y: sy - arm }, { x: sx + 0.5, y: sy - 0.5 }, { x: sx + arm, y: sy }, { x: sx + 0.5, y: sy + 0.5 }, { x: sx, y: sy + arm }, { x: sx - 0.5, y: sy + 0.5 }, { x: sx - arm, y: sy }, { x: sx - 0.5, y: sy - 0.5 }], true);
  }
};

/* ---- the Guide / notice icon -------------------------------------------------------------------------------- */

/** The subset of the icon painter (render/iconGraphics.ts) a still coin needs; an ellipse is a circle or a polygon here. */
export interface CoinIconTarget {
  fillStyle(color: number, alpha?: number): unknown;
  lineStyle(width: number, color: number, alpha?: number): unknown;
  fillCircle(x: number, y: number, radius: number): unknown;
  strokeCircle(x: number, y: number, radius: number): unknown;
  fillRoundedRect(x: number, y: number, width: number, height: number, radius?: number): unknown;
  strokeRoundedRect(x: number, y: number, width: number, height: number, radius?: number): unknown;
  fillPoints(points: ReadonlyArray<{ x: number; y: number }>, closeShape?: boolean): unknown;
}

const ellipsePoints = (x: number, y: number, w: number, h: number): { x: number; y: number }[] => {
  const points: { x: number; y: number }[] = [];
  for (let i = 0; i < 20; i += 1) {
    const a = (i / 20) * Math.PI * 2;
    points.push({ x: x + (Math.cos(a) * w) / 2, y: y + (Math.sin(a) * h) / 2 });
  }
  return points;
};

/** Pure: a CoinPainter over an icon painter (no native ellipse there). */
export const coinPainterFromIcon = (g: CoinIconTarget): CoinPainter => ({
  fillStyle: (c, a) => g.fillStyle(c, a),
  lineStyle: (w, c, a) => g.lineStyle(w, c, a),
  fillEllipse: (x, y, w, h) => (Math.abs(w - h) < 0.5 ? g.fillCircle(x, y, w / 2) : g.fillPoints(ellipsePoints(x, y, w, h), true)),
  strokeEllipse: (x, y, w, h) => (Math.abs(w - h) < 0.5 ? g.strokeCircle(x, y, w / 2) : undefined),
  fillCircle: (x, y, r) => g.fillCircle(x, y, r),
  strokeCircle: (x, y, r) => g.strokeCircle(x, y, r),
  fillRoundedRect: (x, y, w, h, r) => g.fillRoundedRect(x, y, w, h, r),
  strokeRoundedRect: (x, y, w, h, r) => g.strokeRoundedRect(x, y, w, h, r),
  fillPoints: (points, closeShape) => g.fillPoints(points, closeShape)
});

/** Draws the still coin icon (face on, the Reduced Motion frame) centred on (cx, cy) inside an icon tile of `tile` px. */
export const drawCoinIcon = (g: CoinIconTarget, cx: number, cy: number, tile: number): void => {
  drawCoin(coinPainterFromIcon(g), resolveCoinIconGeometry(cx, cy, tile), COIN_FRAME_STILL, 1);
};
