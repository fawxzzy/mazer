/**
 * Tiles redesign 2026-12-12: the keyline tile set's per-level colours.
 *
 * Zac's picks: tile style C "Keyline" (2026-12-11), colour rotation D1 B "Difficulty band" with D2 B "Cool ladder" and
 * Switch D "Socket" (2026-12-12, "do what you recommend"). Each difficulty band has one tone (palette.ts
 * KEYLINE_COOL_LADDER); every surface role is that hue at a fixed relative luminance (KEYLINE_TILE_LUMINANCE), so the
 * hue says "a harder band" while floor/wall, rim/floor, gate/floor and plate/arrow contrast never move.
 *
 * 2026-12-17: the hard cuts at band starts became a gradual ramp that cycles forever (see "Colour ramp" below).
 *
 * Pure and cached: six stop palettes built once, ramp palettes cached per ramp position (bounded). The lab preview this ports is tileLab.ts on the lab branch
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

/*
 * Colour ramp (Zac 2026-12-17: "each level beat the color of the tiles inches closer to the next color, eventually fully
 * becoming the next color, then it can stay like that for a little bit ... no hard cuts ... continues on forever").
 *
 * The tone HOLDS on a ladder stop, then BLENDS one small step per level into the next stop (hue on the shorter arc and
 * saturation, spaced so each level moves the floor the same OKLab distance; see arcTable), arrives fully, holds, blends on. Every role is then solved at its fixed
 * luminance (buildKeylineTilePalette), so floor/wall, rim/floor, gate/floor and plate/arrow contrast never move.
 *
 * First pass (L1..L54) follows the difficulty bands: each band's tone is held inside its own band (tutorial L1, starter
 * L7-8, explorer L12-18 (median player L13), navigator L23-29, architect L34-41, mythic L46-54); the blends sit across
 * the band starts. Bands are short early, so the first-pass blends are 4-6 levels (the largest step is still under one
 * OKLab just-noticeable difference, pinned in tests/render/boardKeylineTone.test.ts).
 *
 * After L54 the ramp cycles forever with period KEYLINE_RAMP_PERIOD: blend 12 levels, then hold 8 more levels, per stop,
 * in ladder order, and it WRAPS from mythic violet back through the tutorial grey (a desaturating 13.8 OKLab-dE leg)
 * instead of ping-ponging (which would retrace every used hue, 37 dE, on the way back). Pure, and the cache is bounded by
 * the schedule (one entry per distinct ramp position, at most 54 + KEYLINE_RAMP_PERIOD), never one per level.
 */

/** First-pass keyframes [level, ladder stop]: equal neighbours hold, different neighbours blend. */
export const KEYLINE_RAMP_FIRST_PASS: readonly (readonly [number, number])[] = Object.freeze([
  [1, 0], [7, 1], [8, 1], [12, 2], [18, 2], [23, 3], [29, 3], [34, 4], [41, 4], [46, 5], [54, 5]
].map((k) => Object.freeze(k as [number, number])));

/** Levels per blend (steps into the next stop) and extra levels held on a stop, in the endless cycle. */
export const KEYLINE_RAMP_CYCLE_BLEND = 12;
export const KEYLINE_RAMP_CYCLE_HOLD = 8;
/** Last first-pass level; the cycle starts here (on the mythic stop) and repeats every KEYLINE_RAMP_PERIOD levels. */
export const KEYLINE_RAMP_CYCLE_START = 54;
export const KEYLINE_RAMP_PERIOD = KEYLINE_COOL_LADDER.length * (KEYLINE_RAMP_CYCLE_BLEND + KEYLINE_RAMP_CYCLE_HOLD);

/** Where a level sits on the ramp: blending from stop `from` to stop `to`, `step` of `steps` levels in (0 = on `from`). */
export interface KeylineRampPosition {
  readonly from: number;
  readonly to: number;
  readonly step: number;
  readonly steps: number;
}

const normaliseLevel = (level: number | undefined): number => (
  typeof level === 'number' && Number.isFinite(level) && level >= 1 ? Math.floor(level) : 1
);

/** The ramp position of a player level (anything unreadable or below 1 is level 1). */
export const resolveKeylineRampPosition = (level: number | undefined): KeylineRampPosition => {
  const value = normaliseLevel(level);
  if (value <= KEYLINE_RAMP_CYCLE_START) {
    const keys = KEYLINE_RAMP_FIRST_PASS;
    for (let i = 1; i < keys.length; i += 1) {
      const [a, from] = keys[i - 1]!;
      const [b, to] = keys[i]!;
      if (value <= b) return from === to ? { from, to, step: 0, steps: 1 } : { from, to, step: value - a, steps: b - a };
    }
  }
  const n = KEYLINE_COOL_LADDER.length;
  const segment = KEYLINE_RAMP_CYCLE_BLEND + KEYLINE_RAMP_CYCLE_HOLD;
  // Exact for every safe integer: the subtraction and the remainder stay below 2^53.
  const offset = (value - KEYLINE_RAMP_CYCLE_START) % KEYLINE_RAMP_PERIOD;
  const index = Math.floor(offset / segment);
  const into = offset - (index * segment);
  const from = (n - 1 + index) % n;
  const to = index % n;
  return into >= KEYLINE_RAMP_CYCLE_BLEND
    ? { from: to, to, step: 0, steps: 1 }
    : { from, to, step: into, steps: KEYLINE_RAMP_CYCLE_BLEND };
};

/** The tone a fraction `t` of the way from stop `from` to stop `to` (hue on the shorter arc, saturation linear). */
const toneBetween = (from: number, to: number, t: number): { readonly hue: number; readonly sat: number } => {
  const a = KEYLINE_COOL_LADDER[from]!;
  const b = KEYLINE_COOL_LADDER[to]!;
  const turn = ((((b.hue - a.hue) % 360) + 540) % 360) - 180;
  return { hue: (((a.hue + (turn * t)) % 360) + 360) % 360, sat: a.sat + ((b.sat - a.sat) * t) };
};

/** OKLab of a packed rgb colour (the perceptual yardstick for an even step). */
export const toOklab = (rgb: number): [number, number, number] => {
  const lin = (v: number): number => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const r = lin((rgb >> 16) & 255);
  const g = lin((rgb >> 8) & 255);
  const b = lin(rgb & 255);
  const l = Math.cbrt((0.4122214708 * r) + (0.5363325363 * g) + (0.0514459929 * b));
  const m = Math.cbrt((0.2119034982 * r) + (0.6806995451 * g) + (0.1073969566 * b));
  const s = Math.cbrt((0.0883024619 * r) + (0.2817188376 * g) + (0.6299787005 * b));
  return [
    (0.2104542553 * l) + (0.793617785 * m) - (0.0040720468 * s),
    (1.9779984951 * l) - (2.428592205 * m) + (0.4505937099 * s),
    (0.0259040371 * l) + (0.7827717662 * m) - (0.808675766 * s)
  ];
};

const ARC_SAMPLES = 96;
const arcTables = new Map<string, number[]>();

/**
 * Cumulative OKLab distance of the floor colour along one blend, sampled at ARC_SAMPLES + 1 even t. A linear t moves the
 * floor unevenly (grey to green crawls, then jumps), so each level's t is read back from this table to give every
 * step the same perceived size. One table per stop pair (at most one per ladder neighbour), so the cache stays bounded.
 */
const arcTable = (from: number, to: number): number[] => {
  const key = `${from}>${to}`;
  let table = arcTables.get(key);
  if (!table) {
    table = [0];
    let previous = toOklab(buildKeylineTilePalette(toneBetween(from, to, 0)).floor);
    for (let i = 1; i <= ARC_SAMPLES; i += 1) {
      const next = toOklab(buildKeylineTilePalette(toneBetween(from, to, i / ARC_SAMPLES)).floor);
      table.push(table[i - 1]! + Math.hypot(next[0] - previous[0], next[1] - previous[1], next[2] - previous[2]));
      previous = next;
    }
    arcTables.set(key, table);
  }
  return table;
};

/** The tone at a ramp position: the step's share of the blend's perceived length, read back to hue and saturation. */
export const resolveKeylineRampTone = (position: KeylineRampPosition): { readonly hue: number; readonly sat: number } => {
  const { from, to, step, steps } = position;
  if (step <= 0 || from === to) return KEYLINE_COOL_LADDER[from]!;
  if (step >= steps) return KEYLINE_COOL_LADDER[to]!;
  const table = arcTable(from, to);
  const goal = table[ARC_SAMPLES]! * (step / steps);
  let i = 1;
  while (i < ARC_SAMPLES && table[i]! < goal) i += 1;
  const span = table[i]! - table[i - 1]!;
  const t = (i - 1 + (span > 0 ? (goal - table[i - 1]!) / span : 0)) / ARC_SAMPLES;
  return toneBetween(from, to, t);
};

const rampCache = new Map<string, KeylineTilePalette>();

const paletteAt = (position: KeylineRampPosition): KeylineTilePalette => {
  if (position.step === 0) return KEYLINE_BAND_PALETTES[position.from]!;
  if (position.step === position.steps) return KEYLINE_BAND_PALETTES[position.to]!;
  const key = `${position.from}>${position.to}:${position.step}/${position.steps}`;
  let palette = rampCache.get(key);
  if (!palette) {
    palette = buildKeylineTilePalette(resolveKeylineRampTone(position));
    rampCache.set(key, palette);
  }
  return palette;
};

/** The keyline palette for a player level: its place on the colour ramp. */
export const resolveKeylineTilePalette = (level: number | undefined): KeylineTilePalette => (
  paletteAt(resolveKeylineRampPosition(level))
);

/**
 * Every distinct palette the ramp can return (the first pass plus one full cycle), each once. The dark theme maps these
 * colours to its tile roles exactly; the tests sweep contrast over them.
 */
export const listKeylineRampPalettes = (): readonly KeylineTilePalette[] => {
  const seen = new Set<KeylineTilePalette>();
  for (let level = 1; level < KEYLINE_RAMP_CYCLE_START + KEYLINE_RAMP_PERIOD; level += 1) seen.add(resolveKeylineTilePalette(level));
  return [...seen];
};

/** The band the Guide's tile swatches use when no level is known: explorer, the old teal. */
export const KEYLINE_REFERENCE_BAND = 2;
/** A level that shows exactly the reference band's tone (inside the explorer hold; the median player level). */
export const KEYLINE_REFERENCE_LEVEL = 13;
