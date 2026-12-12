/**
 * Coin spin (MAZER-ECON-002, Zac 2026-12-12: "make the coins rotate slowly and have a reflective shine to them or a sparkle when the
 * shine hits the light ... in sync with each other to minimize the impact on frames").
 *
 * ONE shared phase for every coin: `resolveCoinSpinIndex(nowMs)` is a single number per frame (0..23, or STILL under Reduced Motion).
 * Every coin shows the SAME baked frame of that turn, and a sprite changes its texture frame only when the shared index changes
 * (coinSpinSprites.ts), so a field of 30 coins costs 30 frame swaps a few times a second and nothing per frame in between. The old
 * look redrew every coin from scratch (about 25 canvas ops each) every 33 ms with a per-coin phase.
 *
 * The turn is a slow rotation about the coin's vertical axis (TURN_MS per turn): the face squashes by |cos|, a thin edge band shows
 * the thickness near 90 degrees, and the back face (the same star) comes round again. A pale sheen band sweeps the face while it
 * turns through the light, and one 4-point sparkle flares on the upper right when the face points straight at the light.
 * Reduced Motion: one still frame (face on, the sheen band at rest, no sparkle).
 *
 * Pure: no Phaser or DOM. The bake takes any canvas-2D-like context, so tests hand in a recording fake.
 */
import { COIN_FRAME_PLAIN, COIN_PALETTE, drawCoin, type CoinGeometry, type CoinPainter } from './coinLook';
import { mixColor } from './boardTileStyle';

export const COIN_SPIN = Object.freeze({
  /** One full turn, slow on purpose (Zac: "rotate slowly"). */
  turnMs: 5000,
  /** Pre-baked turn frames (the brief: 16..24). 24 = a new picture every ~208 ms, 15 degrees apart. */
  frames: 24,
  /** The sheen band crosses the face while the face is within this angle of facing the light (radians). */
  sheenWindow: Math.PI / 3,
  /** The sparkle flares while within this angle of facing the light (radians): 3 frames of 24. */
  sparkleWindow: Math.PI / 6,
  /** The edge slab's full thickness as a share of the face radius. */
  edgeThickness: 0.34,
  /** The sheen at rest (the still frame), as a share of its sweep alpha. */
  restSheenAlpha: 0.2
});

/** The shared still frame (Reduced Motion): one more cell after the turn frames. */
export const COIN_SPIN_STILL_INDEX = COIN_SPIN.frames;
export const COIN_SPIN_CELLS = COIN_SPIN.frames + 1;

/** Pure: the ONE shared frame index for `nowMs` (every coin uses it). */
export const resolveCoinSpinIndex = (nowMs: number, reducedMotion: boolean): number => {
  if (reducedMotion) return COIN_SPIN_STILL_INDEX;
  const t = Number.isFinite(nowMs) ? nowMs : 0;
  const phase = (((t % COIN_SPIN.turnMs) + COIN_SPIN.turnMs) % COIN_SPIN.turnMs) / COIN_SPIN.turnMs;
  return Math.min(COIN_SPIN.frames - 1, Math.floor(phase * COIN_SPIN.frames));
};

export interface CoinSpinFrame {
  /** 0 = the face toward us and the light, PI = the back. */
  readonly angle: number;
  /** The face's width scale, |cos(angle)| (0 at the edge-on frame). */
  readonly scaleX: number;
  /** The edge slab's width as a share of the face radius (peaks edge-on). */
  readonly edge: number;
  /** -1..1 across the face, or null when the sheen is not on the face. */
  readonly sheenPos: number | null;
  /** 0..1 strength of the sheen band. */
  readonly sheenAlpha: number;
  /** 0..1 strength of the sparkle (0 = none). */
  readonly sparkle: number;
  readonly still: boolean;
}

const wrapSigned = (a: number): number => {
  const t = a % (Math.PI * 2);
  return t > Math.PI ? t - (Math.PI * 2) : t < -Math.PI ? t + (Math.PI * 2) : t;
};

/** Pure: the geometry of baked frame `index` (0..frames-1 = the turn, COIN_SPIN_STILL_INDEX = the still coin). */
export const resolveCoinSpinFrame = (index: number): CoinSpinFrame => {
  if (index >= COIN_SPIN_STILL_INDEX) {
    return { angle: 0, scaleX: 1, edge: 0, sheenPos: -0.5, sheenAlpha: COIN_SPIN.restSheenAlpha, sparkle: 0, still: true };
  }
  const angle = (Math.max(0, Math.floor(index)) / COIN_SPIN.frames) * Math.PI * 2;
  const toLight = Math.abs(wrapSigned(angle));
  const sheenT = toLight < COIN_SPIN.sheenWindow ? (wrapSigned(angle) + COIN_SPIN.sheenWindow) / (COIN_SPIN.sheenWindow * 2) : null;
  return {
    angle,
    scaleX: Math.abs(Math.cos(angle)),
    edge: COIN_SPIN.edgeThickness * Math.abs(Math.sin(angle)),
    sheenPos: sheenT === null ? null : (sheenT * 2) - 1,
    // Fades in and out at both ends of the sweep, so the band never pops.
    sheenAlpha: sheenT === null ? 0 : Math.sin(sheenT * Math.PI),
    sparkle: toLight < COIN_SPIN.sparkleWindow ? 1 - (toLight / COIN_SPIN.sparkleWindow) : 0,
    still: false
  };
};

/** The subset of CanvasRenderingContext2D the bake uses. */
export interface CoinSpinContext {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  globalAlpha: number;
  save(): void;
  restore(): void;
  scale(x: number, y: number): void;
  translate(x: number, y: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, r: number, a0: number, a1: number): void;
  ellipse(x: number, y: number, rx: number, ry: number, rotation: number, a0: number, a1: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  fill(): void;
  stroke(): void;
  clip(): void;
}

const css = (color: number): string => `rgb(${(color >> 16) & 255},${(color >> 8) & 255},${color & 255})`;

/** Pure: a CoinPainter over a canvas 2D context (Phaser Graphics' calls, minus Phaser). */
export const coinPainterFromCanvas = (ctx: CoinSpinContext): CoinPainter => {
  let fillAlpha = 1;
  let strokeAlpha = 1;
  const fillWith = (): void => { ctx.globalAlpha = fillAlpha; ctx.fill(); };
  const strokeWith = (): void => { ctx.globalAlpha = strokeAlpha; ctx.stroke(); };
  const roundedRect = (x: number, y: number, w: number, h: number, r: number): void => {
    const k = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + k, y);
    ctx.lineTo(x + w - k, y);
    ctx.arc(x + w - k, y + k, k, -Math.PI / 2, 0);
    ctx.lineTo(x + w, y + h - k);
    ctx.arc(x + w - k, y + h - k, k, 0, Math.PI / 2);
    ctx.lineTo(x + k, y + h);
    ctx.arc(x + k, y + h - k, k, Math.PI / 2, Math.PI);
    ctx.lineTo(x, y + k);
    ctx.arc(x + k, y + k, k, Math.PI, Math.PI * 1.5);
    ctx.closePath();
  };
  return {
    fillStyle: (color, alpha = 1) => { ctx.fillStyle = css(color); fillAlpha = alpha; },
    lineStyle: (width, color, alpha = 1) => { ctx.lineWidth = width; ctx.strokeStyle = css(color); strokeAlpha = alpha; },
    fillEllipse: (x, y, w, h) => { ctx.beginPath(); ctx.ellipse(x, y, w / 2, h / 2, 0, 0, Math.PI * 2); fillWith(); },
    strokeEllipse: (x, y, w, h) => { ctx.beginPath(); ctx.ellipse(x, y, w / 2, h / 2, 0, 0, Math.PI * 2); strokeWith(); },
    fillCircle: (x, y, r) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); fillWith(); },
    strokeCircle: (x, y, r) => { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); strokeWith(); },
    fillRoundedRect: (x, y, w, h, r) => { roundedRect(x, y, w, h, r); fillWith(); },
    strokeRoundedRect: (x, y, w, h, r) => { roundedRect(x, y, w, h, r); strokeWith(); },
    fillPoints: (points, closeShape) => {
      ctx.beginPath();
      points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      if (closeShape) ctx.closePath();
      fillWith();
    }
  };
};

/** The cell (a square, css-unit side times supersample) a coin of `radius` needs: room for the sparkle arm past the rim. */
export const resolveCoinSpinCellSize = (radius: number, supersample: number): number => (Math.ceil(Math.max(1, radius) * 1.3 * supersample) * 2) + 2;

/**
 * Draws baked frame `index` into the square cell whose top-left is (`cellX`, `cellY`). The coin is drawn in board units
 * (`radius` of them) and the context is scaled by `supersample`, so the same whole-pixel art rules apply, only sharper.
 */
export const bakeCoinSpinFrame = (
  ctx: CoinSpinContext,
  cellX: number,
  cellY: number,
  cell: number,
  radius: number,
  supersample: number,
  index: number
): void => {
  const f = resolveCoinSpinFrame(index);
  const p = COIN_PALETTE;
  const painter = coinPainterFromCanvas(ctx);
  ctx.save();
  ctx.translate(cellX + (cell / 2), cellY + (cell / 2));
  ctx.scale(supersample, supersample);
  const face = Math.max(2, radius - 1);
  // 1. The edge slab (the coin's thickness), behind the face and only while it turns.
  if (!f.still && f.edge > 0.02) {
    const w = Math.max(1, face * f.edge);
    const half = ((face * 2 * f.scaleX) + w) / 2;
    painter.fillStyle(p.keyline, 1);
    painter.fillRoundedRect(-half - 1, -radius, (half * 2) + 2, radius * 2, Math.min(radius, half + 1));
    painter.fillStyle(p.shade, 1);
    painter.fillRoundedRect(-half, -face, half * 2, face * 2, Math.min(face, half));
  }
  // 2. The face, squashed about the vertical axis. Below ~1 css px wide the slab alone is the coin.
  if (f.scaleX > 0.06) {
    ctx.save();
    ctx.scale(f.scaleX, 1);
    // The star coin's own art, with its beat twinkle off (beat 0): the spin owns the one sparkle.
    const geo: CoinGeometry = { cx: 0, cy: 0, radius };
    drawCoin(painter, geo, COIN_FRAME_PLAIN, 1);
    // 3. The sheen: a slanted pale band across the face, clipped to the face disc, so it reads as light sliding over metal.
    if (f.sheenPos !== null && f.sheenAlpha > 0.01) {
      ctx.beginPath();
      ctx.arc(0, 0, face, 0, Math.PI * 2);
      ctx.clip();
      const cx = f.sheenPos * face * 0.9;
      const half = Math.max(0.6, face * 0.2);
      painter.fillStyle(mixColor(p.highlight, p.lit, 0.15), 0.62 * f.sheenAlpha);
      painter.fillPoints([
        { x: cx - half + (face * 0.5), y: -face * 1.1 },
        { x: cx + half + (face * 0.5), y: -face * 1.1 },
        { x: cx + half - (face * 0.5), y: face * 1.1 },
        { x: cx - half - (face * 0.5), y: face * 1.1 }
      ], true);
    }
    ctx.restore();
  }
  // 4. The sparkle: a 4-point flare on the upper right when the face points at the light (never squashed, never clipped).
  if (f.sparkle > 0.05) {
    const sx = Math.round(radius * 0.66);
    const sy = -Math.round(radius * 0.66);
    const arm = Math.max(1.5, radius * 0.62 * f.sparkle);
    const pinch = Math.max(0.35, arm * 0.16);
    painter.fillStyle(p.highlight, 0.4 + (0.6 * f.sparkle));
    painter.fillPoints([
      { x: sx, y: sy - arm }, { x: sx + pinch, y: sy - pinch }, { x: sx + arm, y: sy }, { x: sx + pinch, y: sy + pinch },
      { x: sx, y: sy + arm }, { x: sx - pinch, y: sy + pinch }, { x: sx - arm, y: sy }, { x: sx - pinch, y: sy - pinch }
    ], true);
  }
  ctx.restore();
};

/** Bakes all COIN_SPIN_CELLS frames side by side into a canvas `cell * cells` wide. Frame i starts at x = i * cell. */
export const bakeCoinSpinAtlas = (ctx: CoinSpinContext, radius: number, supersample: number): { cell: number; cells: number } => {
  const cell = resolveCoinSpinCellSize(radius, supersample);
  ctx.clearRect(0, 0, cell * COIN_SPIN_CELLS, cell);
  for (let i = 0; i < COIN_SPIN_CELLS; i += 1) bakeCoinSpinFrame(ctx, i * cell, 0, cell, radius, supersample, i);
  return { cell, cells: COIN_SPIN_CELLS };
};
