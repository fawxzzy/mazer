/**
 * MAZER-A11Y-001 (colour-blind mode): the alternate palettes.
 *
 * Mazer's five meaning colours (src/theme/tokens.css: energy green, info cyan, reward gold, danger red, anomaly violet)
 * are chosen for a neon look, not for people with colour-vision deficiency: green/gold/red collapse for red-green
 * viewers (CIE76 colour difference 21 to 31 under deuteranopia, 23 under protanopia, where 2.3 is one just-noticeable
 * step), and green/cyan collapse for blue-yellow viewers (9 under tritanopia). Each variant below re-spaces those five
 * hues, and moves their lightness apart, so that EVERY pair stays at or above ~31 under protanopia, deuteranopia and
 * tritanopia (tests/theme/colourBlindPalettes.test.ts measures it with the Machado matrices; the picker below is the
 * random search that found them: maximise the smallest pairwise difference, hue windows kept near each role's family).
 *
 * The mapper is a hue-family remap applied at the canvas boundary (darkThemeCanvasBridge.installCanvasColourMapper), the
 * same seam the dark theme uses: any chromatic colour is moved the way the nearest two role anchors move, keeping its own
 * saturation and lightness offsets, so a gradient, a glow and a tile ramp all stay one coherent family. Neutral greys,
 * near-black and near-white are left alone. Cosmetics (player, trail, start/end marks) are exempt through
 * `withCosmeticColours`: they are the player's own colours. Colour is never the only cue (shapes, patterns and the
 * padlock carry every meaning; see docs/ops/MAZER-COLOURBLIND-AUDIT-2026-12-18.md), this only stops two meanings from
 * looking like one colour.
 */
import { createCssColorMapper, type Rgb, type ThemeColorMapper } from '../darkThemeCanvasBridge';

export type ColourBlindVariantId = 'a' | 'b' | 'c';
export type ColourBlindRole = 'energy' | 'info' | 'reward' | 'danger' | 'anomaly';

export const COLOUR_BLIND_ROLES: readonly ColourBlindRole[] = Object.freeze(['energy', 'info', 'reward', 'danger', 'anomaly']);

/** The shipping value of each role (src/theme/tokens.css). */
export const COLOUR_BLIND_SOURCE_ROLES: Readonly<Record<ColourBlindRole, string>> = Object.freeze({
  energy: '#39f58a',
  info: '#6be8e1',
  reward: '#f4c84a',
  danger: '#ff405d',
  anomaly: '#af79ff'
});

export interface ColourBlindVariant {
  id: ColourBlindVariantId;
  label: string;
  description: string;
  roles: Readonly<Record<ColourBlindRole, string>>;
}

export const COLOUR_BLIND_VARIANTS: Readonly<Record<ColourBlindVariantId, ColourBlindVariant>> = Object.freeze({
  a: Object.freeze({
    id: 'a' as const,
    label: 'Sky and sun',
    description: 'Blue, cyan, yellow, salmon and pink.',
    roles: Object.freeze({ energy: '#4f76ed', info: '#48d5fe', reward: '#f3f15d', danger: '#f5a782', anomaly: '#ee4597' })
  }),
  b: Object.freeze({
    id: 'b' as const,
    label: 'Indigo and gold',
    description: 'Indigo, pale blue, gold, orange and lilac.',
    roles: Object.freeze({ energy: '#5344fe', info: '#9cdbf1', reward: '#fbe93b', danger: '#ed8252', anomaly: '#c379f1' })
  }),
  c: Object.freeze({
    id: 'c' as const,
    label: 'Pale and bright',
    description: 'Soft blue, aqua, cream, red and rose.',
    roles: Object.freeze({ energy: '#7891ef', info: '#74eef8', reward: '#f7ee97', danger: '#fd4c3c', anomaly: '#e77495' })
  })
});

/** The variant the mode ships with until the owner picks (docs/ops options page). */
export const COLOUR_BLIND_ACTIVE_VARIANT: ColourBlindVariantId = 'a';

export const isColourBlindVariantId = (value: unknown): value is ColourBlindVariantId => (
  value === 'a' || value === 'b' || value === 'c'
);

interface Hsl { h: number; s: number; l: number }

const hexToRgb = (hex: string): Rgb => {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};

export const rgbToHsl = ([r0, g0, b0]: Rgb): Hsl => {
  const r = r0 / 255;
  const g = g0 / 255;
  const b = b0 / 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return { h: 0, s: 0, l };
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = mx === r ? ((g - b) / d) + (g < b ? 6 : 0) : mx === g ? ((b - r) / d) + 2 : ((r - g) / d) + 4;
  h *= 60;
  return { h, s, l };
};

export const hslToRgb = ({ h, s, l }: Hsl): Rgb => {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => {
    const k = (n + (h / 30)) % 12;
    return Math.round(255 * (l - (a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))));
  };
  return [f(0), f(8), f(4)];
};

const wrapHue = (h: number): number => ((h % 360) + 360) % 360;
/** Signed shortest turn from a to b in degrees. */
const hueDelta = (a: number, b: number): number => ((((b - a) % 360) + 540) % 360) - 180;
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - (2 * t));
};

interface Anchor { source: Hsl; target: Hsl }

const buildAnchors = (variant: ColourBlindVariant): Anchor[] => (
  COLOUR_BLIND_ROLES
    .map((role) => ({
      source: rgbToHsl(hexToRgb(COLOUR_BLIND_SOURCE_ROLES[role])),
      target: rgbToHsl(hexToRgb(variant.roles[role]))
    }))
    .sort((x, y) => x.source.h - y.source.h)
);

/** Pure rgb mapper for one variant (exported so tests and the options page can run it without a canvas). */
export const createColourBlindRgbMapper = (variantId: ColourBlindVariantId): ((rgb: Rgb) => Rgb) => {
  const anchors = buildAnchors(COLOUR_BLIND_VARIANTS[variantId]);
  const cache = new Map<number, Rgb>();
  const map = (rgb: Rgb): Rgb => {
    const key = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
    const hit = cache.get(key);
    if (hit) return hit;
    const { h, s, l } = rgbToHsl(rgb);
    // Greys, near-black and near-white carry no hue meaning: left exactly as they are. Tile ramps are low-saturation,
    // so the chroma weight fades in rather than switching on.
    const weight = smoothstep(0.1, 0.3, s) * smoothstep(0.04, 0.1, l) * (1 - smoothstep(0.93, 0.98, l));
    let out: Rgb = rgb;
    if (weight > 0) {
      // The two anchors whose source hues bracket this colour (cyclic).
      let loIndex = anchors.length - 1;
      for (let i = 0; i < anchors.length; i += 1) {
        if (anchors[i].source.h <= h) loIndex = i;
      }
      const lo = anchors[loIndex];
      const hi = anchors[(loIndex + 1) % anchors.length];
      const span = wrapHue(hi.source.h - lo.source.h) || 360;
      const t = clamp01(wrapHue(h - lo.source.h) / span);
      const targetHue = wrapHue(lo.target.h + (hueDelta(lo.target.h, hi.target.h) * t));
      const dl = ((lo.target.l - lo.source.l) * (1 - t)) + ((hi.target.l - hi.source.l) * t);
      const ratio = ((lo.target.s / lo.source.s) * (1 - t)) + ((hi.target.s / hi.source.s) * t);
      const mapped = hslToRgb({ h: targetHue, s: clamp01(s * ratio), l: clamp01(l + dl) });
      out = [0, 1, 2].map((i) => Math.round(rgb[i] + ((mapped[i] - rgb[i]) * weight))) as Rgb;
    }
    if (cache.size > 50000) cache.clear();
    cache.set(key, out);
    return out;
  };
  return map;
};

export const createColourBlindColorMapper = (variantId: ColourBlindVariantId): ThemeColorMapper => (
  createCssColorMapper(createColourBlindRgbMapper(variantId))
);
