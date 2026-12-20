import { resolveRainbowUiColor } from '../../render/rainbowUiPalette';
import { designTokens } from '../../theme/tokens';
import { SHARE_SITE, type ShareCardDots, type ShareCardModel } from './shareCardModel';

/**
 * The share picture, look C "Ring card" (Zac's pick 2026-12-19): one square 1080 px canvas in the game's own dark neon
 * look. The rainbow MAZER wordmark (the menu title's rainbow material, one hue per letter), a full ring around the
 * level number (gold when the run matched the board's best route, the energy green otherwise), the time and moves
 * under it, the stars when star ratings are on, the "Shortest route" pill, and the site address.
 *
 * Every colour is a design token or the rainbow UI material; the font is the UI token. Deterministic: the same result
 * always draws the same picture (the star dust is a fixed pattern, never random).
 */
export const SHARE_IMAGE_PX = 1080;
/** Where the parts sit on the 1080 px card (exported for the layout test). */
export const SHARE_IMAGE_LAYOUT = Object.freeze({
  wordmarkY: 150,
  ringCy: 470,
  ringR: 200,
  ringStroke: 34,
  statY: 790,
  starsY: 866,
  dotsY: 842,
  dotsLabelY: 892,
  pillYWithDots: 936,
  pillY: 870,
  pillYWithStars: 944,
  footerY: SHARE_IMAGE_PX - 70
});

const color = designTokens.color;
const FONT = designTokens.fonts.ui;
const hex = (packed: number): string => `#${packed.toString(16).padStart(6, '0')}`;

const font = (ctx: CanvasRenderingContext2D, px: number, weight = 700): void => {
  ctx.font = `${weight} ${px}px ${FONT}`;
};

const roundRect = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
};

const WORD = 'MAZER';

const wordmark = (ctx: CanvasRenderingContext2D, cx: number, y: number, px: number): void => {
  font(ctx, px, 700);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const letters = WORD.split('');
  const spacing = px * 0.18;
  const widths = letters.map((l) => ctx.measureText(l).width);
  const total = widths.reduce((a, b) => a + b, 0) + (spacing * (letters.length - 1));
  let x = cx - (total / 2);
  letters.forEach((l, i) => {
    const fill = hex(resolveRainbowUiColor(i / letters.length));
    ctx.fillStyle = fill;
    ctx.shadowColor = fill;
    ctx.shadowBlur = px * 0.35;
    ctx.fillText(l, x, y);
    x += widths[i]! + spacing;
  });
  ctx.shadowBlur = 0;
};

const background = (ctx: CanvasRenderingContext2D, size: number): void => {
  ctx.fillStyle = color['bg.shell'];
  ctx.fillRect(0, 0, size, size);
  // Fixed star dust in the rainbow material (no randomness: the same result always gives the same picture).
  for (let i = 0; i < 90; i += 1) {
    const x = (((i * 397) % 1000) / 1000) * size;
    const y = ((((i * 613) + 211) % 1000) / 1000) * size;
    const dot = i % 5 === 0 ? 4 : 2;
    ctx.fillStyle = hex(resolveRainbowUiColor((i % 7) / 7));
    ctx.globalAlpha = 0.18 + (((i * 37) % 30) / 100);
    ctx.fillRect(x, y, dot, dot);
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = color['line.subtle'];
  ctx.lineWidth = 6;
  roundRect(ctx, 24, 24, size - 48, size - 48, 56);
  ctx.stroke();
};

const ring = (ctx: CanvasRenderingContext2D, m: ShareCardModel, cx: number): void => {
  const { ringCy: cy, ringR: r, ringStroke } = SHARE_IMAGE_LAYOUT;
  ctx.lineCap = 'round';
  ctx.lineWidth = ringStroke;
  ctx.strokeStyle = color['line.subtle'];
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  const arc = m.gold ? color['semantic.reward'] : color['semantic.energy'];
  const fill = m.ringFill === undefined ? 1 : Math.max(0, Math.min(1, m.ringFill));
  if (fill > 0) {
    ctx.strokeStyle = arc;
    ctx.shadowColor = arc;
    ctx.shadowBlur = 40;
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2, (-Math.PI / 2) + (Math.PI * 2 * fill));
    ctx.stroke();
    ctx.shadowBlur = 0;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  font(ctx, m.ringBig.length > 3 ? 112 : 150, 700);
  ctx.fillStyle = color['text.primary'];
  ctx.fillText(m.ringBig, cx, cy + 40);
  font(ctx, 40, 500);
  ctx.fillStyle = color['text.muted'];
  ctx.fillText(m.ringSmall, cx, cy + 100);
};

const statLine = (ctx: CanvasRenderingContext2D, m: ShareCardModel, cx: number): void => {
  const px = 76;
  const y = SHARE_IMAGE_LAYOUT.statY;
  const moves = `  ·  ${m.movesText}`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  font(ctx, px, 700);
  const tw = ctx.measureText(m.timeText).width;
  font(ctx, px * 0.62, 500);
  const mw = ctx.measureText(moves).width;
  const left = cx - ((tw + mw) / 2);
  font(ctx, px, 700);
  ctx.fillStyle = color['text.primary'];
  ctx.fillText(m.timeText, left, y);
  font(ctx, px * 0.62, 500);
  ctx.fillStyle = color['text.muted'];
  ctx.fillText(moves, left + tw, y);
};

const starsRow = (ctx: CanvasRenderingContext2D, stars: number, cx: number): void => {
  const px = 60;
  const gap = 14;
  font(ctx, px, 700);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const step = ctx.measureText('★').width + gap;
  for (let i = 0; i < 3; i += 1) {
    const lit = i < stars;
    const x = cx + ((i - 1) * step);
    ctx.fillStyle = lit ? color['semantic.reward'] : color['line.subtle'];
    ctx.shadowColor = color['semantic.reward'];
    ctx.shadowBlur = lit ? 24 : 0;
    ctx.fillText('★', x, SHARE_IMAGE_LAYOUT.starsY);
  }
  ctx.shadowBlur = 0;
};

/** The daily streak row: `total` dots, the last `lit` lit, today's (the right-most) ringed, and a label under it. */
const dotsRow = (ctx: CanvasRenderingContext2D, dots: ShareCardDots, cx: number): void => {
  const size = 34;
  const gap = 16;
  const left = cx - (((dots.total * size) + ((dots.total - 1) * gap)) / 2);
  const y = SHARE_IMAGE_LAYOUT.dotsY;
  for (let i = 0; i < dots.total; i += 1) {
    const lit = i >= dots.total - dots.lit;
    const x = left + (i * (size + gap));
    roundRect(ctx, x, y - (size / 2), size, size, 8);
    ctx.fillStyle = lit ? color['semantic.reward'] : color['bg.shell'];
    ctx.shadowColor = color['semantic.reward'];
    ctx.shadowBlur = lit ? 22 : 0;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = lit ? color['semantic.reward'] : color['line.subtle'];
    ctx.lineWidth = 3;
    ctx.stroke();
    if (lit && i === dots.total - 1) {
      ctx.strokeStyle = color['text.primary'];
      ctx.lineWidth = 4;
      roundRect(ctx, x - 6, y - (size / 2) - 6, size + 12, size + 12, 12);
      ctx.stroke();
    }
  }
  font(ctx, 30, 500);
  ctx.fillStyle = color['text.muted'];
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(dots.label, cx, SHARE_IMAGE_LAYOUT.dotsLabelY);
};

const pill = (ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, gold: boolean): void => {
  const px = 34;
  font(ctx, px, 700);
  const w = ctx.measureText(text).width + (px * 1.6);
  const h = px * 1.9;
  const tone = gold ? color['semantic.reward'] : color['semantic.energy'];
  roundRect(ctx, cx - (w / 2), cy - (h / 2), w, h, h / 2);
  ctx.fillStyle = tone;
  ctx.globalAlpha = 0.14;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = tone;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = tone;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, cy + (px * 0.04));
};

const footer = (ctx: CanvasRenderingContext2D, cx: number): void => {
  font(ctx, 30, 500);
  ctx.fillStyle = color['text.muted'];
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(SHARE_SITE, cx, SHARE_IMAGE_LAYOUT.footerY);
};

/** Draws the ring card into `canvas` (resized to 1080 x 1080). A canvas without a 2D context is returned blank. */
export const drawShareCard = (canvas: HTMLCanvasElement, m: ShareCardModel): HTMLCanvasElement => {
  const size = SHARE_IMAGE_PX;
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const cx = size / 2;
  background(ctx, size);
  wordmark(ctx, cx, SHARE_IMAGE_LAYOUT.wordmarkY, 64);
  ring(ctx, m, cx);
  statLine(ctx, m, cx);
  const dots = m.dots ?? null;
  if (m.stars !== null) starsRow(ctx, m.stars, cx);
  if (dots !== null) dotsRow(ctx, dots, cx);
  if (m.badge) {
    const pillY = dots !== null ? SHARE_IMAGE_LAYOUT.pillYWithDots : m.stars !== null ? SHARE_IMAGE_LAYOUT.pillYWithStars : SHARE_IMAGE_LAYOUT.pillY;
    pill(ctx, m.badge, cx, pillY, m.gold);
  }
  footer(ctx, cx);
  return canvas;
};
