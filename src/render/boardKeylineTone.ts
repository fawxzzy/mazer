/**
 * Tiles redesign 2026-12-12: the keyline tile set's per-level colours.
 *
 * Zac's picks: tile style C "Keyline" (2026-12-11), colour rotation D1 B "Difficulty band" with D2 B "Cool ladder" and
 * Switch D "Socket" (2026-12-12, "do what you recommend"). Each difficulty band has one tone (palette.ts
 * KEYLINE_COOL_LADDER); every surface role is that hue at a fixed relative luminance (KEYLINE_TILE_LUMINANCE), so the
 * hue says "a harder band" while floor/wall, rim/floor, gate/floor and plate/arrow contrast never move.
 *
 * Pure and cached: six palettes, built once. The lab preview this ports is tileLab.ts on the lab branch
 * claude/tiles-monotone-20261211 (not shipped).
 */
import { KEYLINE_COOL_LADDER, KEYLINE_TILE_LUMINANCE, KEYLINE_TILE_SATURATION_SHARE } from './palette';

export interface KeylineTilePalette {
  /** Floor face. */
  readonly floor: number;
  /** The lighter edge band around the floor ribbon (and the dock rims). */
  readonly rim: number;
  /** A lit Switch's face. */
  readonly gate: number;
  /** A sleeping Switch's hollow plate. */
  readonly hollow: number;
}

/**
 * First level of each difficulty band (legacyProgression.ts resolveLegacyProgressionDifficultyProfile: tutorial 1,
 * starter 2-8, explorer 9-18, navigator 19-29, architect 30-41, mythic 42+). Pinned against the profile by
 * tests/render/boardKeylineTone.test.ts, so a band retune fails the test instead of drifting the colours.
 */
export const KEYLINE_BAND_START_LEVELS: readonly number[] = Object.freeze([1, 2, 9, 19, 30, 42]);

/** The band index (0 tutorial .. 5 mythic) of a player level; anything unreadable is level 1. */
export const resolveKeylineBandIndex = (level: number | undefined): number => {
  const value = typeof level === 'number' && Number.isFinite(level) ? Math.floor(level) : 1;
  let band = 0;
  for (let i = 0; i < KEYLINE_BAND_START_LEVELS.length; i += 1) {
    if (value >= KEYLINE_BAND_START_LEVELS[i]!) band = i;
  }
  return band;
};

const hslToRgb = (h: number, s: number, l: number): [number, number, number] => {
  const c = (1 - Math.abs((2 * l) - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const [r1, g1, b1] = hp < 1 ? [c, x, 0] : hp < 2 ? [x, c, 0] : hp < 3 ? [0, c, x] : hp < 4 ? [0, x, c] : hp < 5 ? [x, 0, c] : [c, 0, x];
  const m = l - (c / 2);
  return [(r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255];
};

const linear = (v: number): number => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

const relativeLuminance = ([r, g, b]: [number, number, number]): number => (
  (0.2126 * linear(r)) + (0.7152 * linear(g)) + (0.0722 * linear(b))
);

const pack = ([r, g, b]: [number, number, number]): number => (
  (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)
);

/** The colour of this hue and saturation whose relative luminance is `target` (binary search on HSL lightness). */
export const colourAtLuminance = (hue: number, sat: number, target: number): number => {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    if (relativeLuminance(hslToRgb(hue, sat, mid)) < target) lo = mid; else hi = mid;
  }
  return pack(hslToRgb(hue, sat, (lo + hi) / 2));
};

export const buildKeylineTilePalette = (tone: { readonly hue: number; readonly sat: number }): KeylineTilePalette => {
  const at = (role: keyof typeof KEYLINE_TILE_LUMINANCE): number => (
    colourAtLuminance(tone.hue, tone.sat * KEYLINE_TILE_SATURATION_SHARE[role], KEYLINE_TILE_LUMINANCE[role])
  );
  return Object.freeze({ floor: at('floor'), rim: at('rim'), gate: at('gate'), hollow: at('hollow') });
};

/** One palette per band, tutorial first. */
export const KEYLINE_BAND_PALETTES: readonly KeylineTilePalette[] = Object.freeze(KEYLINE_COOL_LADDER.map(buildKeylineTilePalette));

/** The keyline palette for a player level (its difficulty band's tone). */
export const resolveKeylineTilePalette = (level: number | undefined): KeylineTilePalette => (
  KEYLINE_BAND_PALETTES[resolveKeylineBandIndex(level)]!
);

/** The band the Guide's tile swatches use when no level is known: explorer, the old teal. */
export const KEYLINE_REFERENCE_BAND = 2;
