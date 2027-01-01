import { boardMaterial } from './boardTileStyle';
import { mixLegacyIridescentColor } from '../legacy-runtime/legacyIridescentMaterial';
import { resolveRainbowUiColor } from './rainbowUiPalette';
import {
  buildGlyphWord,
  packedToCss,
  paintGlyphWord,
  roundedRect,
  type GlyphWordPaint
} from '../ui/modeSelect/modeSelectGlyphCanvas';

/**
 * THE close X (Zac 2027-01-01: "the x button from the opened drop down menu should be made to look the same as the x button
 * in game mode selection screen"). One Canvas-2D painter, used by BOTH places that show it:
 *
 *  - the mode selector's front-door Back X (src/ui/modeSelect/modeSelectFx.ts paints it on a DOM canvas inside the button), and
 *  - the opened drop-down's toggle (src/render/menuCloseXImage.ts paints it on a Phaser canvas texture over the toggle).
 *
 * Every number of the look lives here and nowhere else: the square 5 x 5 chip-glyph X (legacyMenuTitle.ts), its rainbow (the
 * Play border's hue wave, one lap per 5.2 s), the dark glass behind it, the thin rainbow border and the rounded-square shape
 * of the menu button's frame. It takes no accent colour: the look is the rainbow, so no teal literal lives here. There is no
 * pressed variant (the selector's X never had one), so the drop-down X has none either.
 *
 * A caller hands in the FRAME of the button (the menu button's box, 40 x 40 css px on a phone) and gets a canvas of exactly that
 * size: dark glass over the whole rounded frame, the rainbow border inside it (MENU_CLOSE_X_FRAME_INSET_PX from the edge, the
 * 1 px DOM border the selector's button has), the X centred.
 */
export const MENU_CLOSE_X_WORD = '×';
/** The X spans this share of the button frame, the width of the menu button's three lines (0.56 of its frame). */
export const MENU_CLOSE_X_SPAN_SHARE = 0.56;
export const MENU_CLOSE_X_BORDER_WIDTH = 1.5;
export const MENU_CLOSE_X_BORDER_STOPS = 16;
/** The rounded square's corner: the menu toggle plate's radius, capped at this share of the canvas height. */
export const MENU_CLOSE_X_RADIUS_PX = 12;
export const MENU_CLOSE_X_RADIUS_SHARE = 0.3;
/** One lap of the rainbow hue wave (the Play border's period). */
export const MENU_CLOSE_X_SPIN_PERIOD_MS = 5200;
/** The rainbow border sits this far inside the frame edge (the selector's button has a 1 px transparent DOM border). */
export const MENU_CLOSE_X_FRAME_INSET_PX = 1;
/** Dark glass behind the X: the canvas token colour (#03070B, --mazer-token-color-bg-canvas) at 86%. */
export const MENU_CLOSE_X_FILL_COLOR = 0x03070b;
export const MENU_CLOSE_X_FILL_ALPHA = 0.86;

export interface MenuCloseXMetrics {
  /** Painted canvas size in css px: the whole frame. */
  readonly cssWidth: number;
  readonly cssHeight: number;
  /** Chip-glyph cell in css px: the 5-cell X spans MENU_CLOSE_X_SPAN_SHARE of the frame's short side. */
  readonly cell: number;
  /** Corner of the dark glass (the frame) and of the rainbow border (inside it). */
  readonly fillRadius: number;
  readonly borderRadius: number;
}

/** Pure: the geometry for a button frame of frameWidth x frameHeight css px. */
export const resolveMenuCloseXMetrics = (frameWidth: number, frameHeight: number): MenuCloseXMetrics => {
  const cssWidth = Math.max(24, Math.round(frameWidth));
  const cssHeight = Math.max(20, Math.round(frameHeight));
  const inner = cssHeight - (2 * MENU_CLOSE_X_FRAME_INSET_PX);
  return {
    borderRadius: Math.min(MENU_CLOSE_X_RADIUS_PX, inner * MENU_CLOSE_X_RADIUS_SHARE),
    cell: Math.max(2, Math.round((Math.min(frameWidth, frameHeight) * MENU_CLOSE_X_SPAN_SHARE) / 5)),
    cssHeight,
    cssWidth,
    fillRadius: Math.min(MENU_CLOSE_X_RADIUS_PX, cssHeight * MENU_CLOSE_X_RADIUS_SHARE)
  };
};

export interface MenuCloseXPainter {
  /**
   * Paints the X for a frame of frameWidth x frameHeight css px at clock `nowMs`. The context is cleared and given the
   * css-to-device transform by this call (dpr); the canvas must be metrics.cssWidth x cssHeight css px (x dpr device px).
   */
  paint(ctx: CanvasRenderingContext2D, frameWidth: number, frameHeight: number, nowMs: number, dpr: number): void;
}

/** A painter that caches the glyph layout per size (the only per-frame cost is the rainbow). One per canvas. */
export const createMenuCloseXPainter = (): MenuCloseXPainter => {
  let key = '';
  let glyph: GlyphWordPaint | null = null;
  return {
    paint: (ctx, frameWidth, frameHeight, nowMs, dpr) => {
      const m = resolveMenuCloseXMetrics(frameWidth, frameHeight);
      const nextKey = `${m.cssWidth}|${m.cssHeight}|${m.cell}|${dpr}`;
      if (glyph === null || key !== nextKey) {
        glyph = buildGlyphWord(MENU_CLOSE_X_WORD, m.cssWidth / 2, m.cssHeight / 2, m.cell, dpr);
        key = nextKey;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, m.cssWidth, m.cssHeight);
      // Dark glass over the whole frame, so the stars behind never cross the X.
      ctx.fillStyle = packedToCss(MENU_CLOSE_X_FILL_COLOR, MENU_CLOSE_X_FILL_ALPHA);
      roundedRect(ctx, 0, 0, m.cssWidth, m.cssHeight, { bl: m.fillRadius, br: m.fillRadius, tl: m.fillRadius, tr: m.fillRadius });
      ctx.fill();
      const half = MENU_CLOSE_X_FRAME_INSET_PX + (MENU_CLOSE_X_BORDER_WIDTH / 2);
      const w = m.cssWidth - (2 * MENU_CLOSE_X_FRAME_INSET_PX) - MENU_CLOSE_X_BORDER_WIDTH;
      const h = m.cssHeight - (2 * MENU_CLOSE_X_FRAME_INSET_PX) - MENU_CLOSE_X_BORDER_WIDTH;
      const corner = { bl: m.borderRadius, br: m.borderRadius, tl: m.borderRadius, tr: m.borderRadius };
      // Thin rainbow border: the Play border's hue wave (one lap per 5.2 s), no sweep.
      const gradient = ctx.createLinearGradient(MENU_CLOSE_X_FRAME_INSET_PX, 0, m.cssWidth - MENU_CLOSE_X_FRAME_INSET_PX, 0);
      for (let i = 0; i <= MENU_CLOSE_X_BORDER_STOPS; i += 1) {
        const t = i / MENU_CLOSE_X_BORDER_STOPS;
        gradient.addColorStop(t, packedToCss(mixLegacyIridescentColor(resolveRainbowUiColor((nowMs / MENU_CLOSE_X_SPIN_PERIOD_MS) + t), boardMaterial.white, 0.25), 1));
      }
      ctx.lineWidth = MENU_CLOSE_X_BORDER_WIDTH;
      ctx.strokeStyle = gradient;
      roundedRect(ctx, half, half, w, h, corner);
      ctx.stroke();
      paintGlyphWord(ctx, glyph, nowMs, 1, null);
    }
  };
};
