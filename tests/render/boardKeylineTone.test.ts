// Tiles redesign 2026-12-12: the keyline tile set's per-band colours (Zac: style C Keyline, colour rotation D1 B
// "Difficulty band" + D2 B "Cool ladder", Switch D "Socket"). Every surface role sits at a fixed luminance, so the hue
// names the band while every contrast stays put.
// 2026-12-17 (Zac: "each level beat the color of the tiles inches closer to the next color ... no hard cuts ... continues
// on forever"): the band tones are the stops of a ramp that holds, blends one small step per level, and cycles forever.
import { describe, expect, test, vi } from 'vitest';
import {
  KEYLINE_BAND_PALETTES,
  KEYLINE_BAND_START_LEVELS,
  KEYLINE_RAMP_CYCLE_BLEND,
  KEYLINE_RAMP_CYCLE_HOLD,
  KEYLINE_RAMP_CYCLE_START,
  KEYLINE_RAMP_FIRST_PASS,
  KEYLINE_RAMP_PERIOD,
  KEYLINE_REFERENCE_BAND,
  KEYLINE_REFERENCE_LEVEL,
  listKeylineRampPalettes,
  resolveKeylineBandIndex,
  resolveKeylineRampPosition,
  resolveKeylineTilePalette,
  toOklab,
  type KeylineTilePalette
} from '../../src/render/boardKeylineTone';
import { BLEED_GATE_LIT } from '../../src/render/bleedGateRenderer';
import { KEYLINE_COOL_LADDER, KEYLINE_TILE_LUMINANCE, BLEED_GATE_TILE_PLATE } from '../../src/render/palette';
import {
  LEGACY_PROGRESSION_MAX_COMPLEXITY,
  LEGACY_PROGRESSION_MIN_COMPLEXITY,
  resolveLegacyProgressionDifficultyProfile
} from '../../src/legacy-runtime/legacyProgression';
import { createThemeColorMapper } from '../../src/theme/darkThemeCanvasBridge';
import { DARK_THEME_TOKENS, sourceRoles } from '../../src/theme/themes';

const BOARD_VOID = 0x03070b; // tokens.css bg.canvas
const ROLES = ['floor', 'rim', 'gate', 'hollow'] as const;
/** Largest level-to-level change of any role, OKLab distance x100 (about one just-noticeable difference is 2). */
const MAX_STEP = 2.2;
/** The endless cycle has room for longer blends, so its steps are pinned smaller. */
const MAX_CYCLE_STEP = 1.5;

const channel = (v: number): number => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = (rgb: number): number => (
  (0.2126 * channel((rgb >> 16) & 255)) + (0.7152 * channel((rgb >> 8) & 255)) + (0.0722 * channel(rgb & 255))
);
const contrast = (a: number, b: number): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
const hex = (rgb: number): string => `#${rgb.toString(16).padStart(6, '0')}`;
const deltaE = (a: number, b: number): number => {
  const [x, y] = [toOklab(a), toOklab(b)];
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
};
const stepOf = (a: KeylineTilePalette, b: KeylineTilePalette): number => Math.max(...ROLES.map((r) => deltaE(a[r], b[r])));
const maxStep = (first: number, last: number): number => {
  let worst = 0;
  for (let level = first + 1; level <= last; level += 1) {
    worst = Math.max(worst, stepOf(resolveKeylineTilePalette(level - 1), resolveKeylineTilePalette(level)));
  }
  return worst;
};
const RAMP = listKeylineRampPalettes();

describe('keyline band tones (the ramp stops)', () => {
  test('band starts are the difficulty profile band starts (a band retune fails here, not in the colours)', () => {
    const starts = new Set<number>();
    for (let c = LEGACY_PROGRESSION_MIN_COMPLEXITY; c <= LEGACY_PROGRESSION_MAX_COMPLEXITY; c += 1) {
      starts.add(resolveLegacyProgressionDifficultyProfile(c).levelRange.min);
    }
    expect([...starts].sort((a, b) => a - b)).toEqual([...KEYLINE_BAND_START_LEVELS]);
    expect(KEYLINE_BAND_PALETTES).toHaveLength(KEYLINE_BAND_START_LEVELS.length);
    expect(KEYLINE_COOL_LADDER).toHaveLength(KEYLINE_BAND_START_LEVELS.length);
  });

  test('levels map to bands at the band edges; unreadable levels are level 1', () => {
    expect([1, 2, 8, 9, 18, 19, 29, 30, 41, 42, 500].map(resolveKeylineBandIndex)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect(resolveKeylineBandIndex(undefined)).toBe(0);
    expect(resolveKeylineBandIndex(Number.NaN)).toBe(0);
    expect(resolveKeylineTilePalette(13)).toBe(KEYLINE_BAND_PALETTES[2]);
    expect(resolveKeylineTilePalette(KEYLINE_REFERENCE_LEVEL)).toBe(KEYLINE_BAND_PALETTES[KEYLINE_REFERENCE_BAND]);
  });

  test('pinned palettes (floor / rim / gate / hollow per band)', () => {
    expect(KEYLINE_BAND_PALETTES.map((p) => [p.floor, p.rim, p.gate, p.hollow].map(hex))).toEqual([
      ['#6f7276', '#babcbd', '#333536', '#1c1d1d'],
      ['#4a7e4a', '#a5c4a5', '#223a22', '#161f16'],
      ['#487b74', '#a2c2be', '#213936', '#161e1d'],
      ['#5a7399', '#b2bccc', '#2a3547', '#191d22'],
      ['#7667b1', '#beb8d5', '#372e5a', '#1d1b28'],
      ['#9759ad', '#cbb4d4', '#472852', '#231926']
    ]);
  });

  test('neighbouring bands are distinct hues (at least 30 degrees apart)', () => {
    for (let i = 1; i < KEYLINE_COOL_LADDER.length; i += 1) {
      const d = Math.abs(KEYLINE_COOL_LADDER[i]!.hue - KEYLINE_COOL_LADDER[i - 1]!.hue);
      expect(Math.min(d, 360 - d)).toBeGreaterThanOrEqual(30);
    }
  });
});

describe('keyline colour ramp: hold, blend one small step per level, cycle forever', () => {
  test('pinned schedule: each band tone is held inside its own band (exact levels)', () => {
    const held = (band: number, first: number, last: number): number[] => {
      const out: number[] = [];
      for (let level = first; level <= last; level += 1) if (resolveKeylineTilePalette(level) === KEYLINE_BAND_PALETTES[band]) out.push(level);
      return out;
    };
    const range = (a: number, b: number): number[] => Array.from({ length: (b - a) + 1 }, (_, i) => a + i);
    expect(held(0, 1, 54)).toEqual([1]);
    expect(held(1, 1, 54)).toEqual(range(7, 8));
    expect(held(2, 1, 54)).toEqual(range(12, 18));
    expect(held(3, 1, 54)).toEqual(range(23, 29));
    expect(held(4, 1, 54)).toEqual(range(34, 41));
    expect(held(5, 1, 54)).toEqual(range(46, 54));
    // Every band's tone appears inside that band.
    const ends = [...KEYLINE_BAND_START_LEVELS.slice(1).map((s) => s - 1), 54];
    KEYLINE_BAND_START_LEVELS.forEach((start, band) => {
      expect(held(band, start, ends[band]!).length).toBeGreaterThanOrEqual(1);
    });
    expect(KEYLINE_RAMP_FIRST_PASS.at(-1)![0]).toBe(KEYLINE_RAMP_CYCLE_START);
    expect([KEYLINE_RAMP_CYCLE_BLEND, KEYLINE_RAMP_CYCLE_HOLD, KEYLINE_RAMP_PERIOD]).toEqual([12, 8, 120]);
  });

  test('the endless cycle wraps violet -> grey -> green ... (never ping-pongs back through used hues)', () => {
    const stops: number[] = [];
    for (let level = KEYLINE_RAMP_CYCLE_START; level <= KEYLINE_RAMP_CYCLE_START + KEYLINE_RAMP_PERIOD; level += 1) {
      const band = KEYLINE_BAND_PALETTES.indexOf(resolveKeylineTilePalette(level));
      if (band >= 0 && stops.at(-1) !== band) stops.push(band);
    }
    expect(stops).toEqual([5, 0, 1, 2, 3, 4, 5]);
    // In the cycle each stop shows for HOLD + 1 levels in a row; every blend has BLEND - 1 in-between levels.
    let run = 0;
    for (let level = 175; level <= 175 + KEYLINE_RAMP_PERIOD; level += 1) {
      const isStop = KEYLINE_BAND_PALETTES.includes(resolveKeylineTilePalette(level));
      run = isStop ? run + 1 : 0;
      if (isStop && !KEYLINE_BAND_PALETTES.includes(resolveKeylineTilePalette(level + 1))) expect(run).toBe(KEYLINE_RAMP_CYCLE_HOLD + 1);
    }
  });

  test(`no level-to-level step is above ${MAX_STEP} OKLab dE x100 (any role), L1..L5000 and at very large levels`, () => {
    expect(maxStep(1, 5000)).toBeLessThanOrEqual(MAX_STEP);
    expect(maxStep(KEYLINE_RAMP_CYCLE_START, 5000)).toBeLessThanOrEqual(MAX_CYCLE_STEP);
    for (const base of [999 - 130, 1e9, 1e12, 2 ** 52, Number.MAX_SAFE_INTEGER - (2 * KEYLINE_RAMP_PERIOD)]) {
      expect(maxStep(base, base + (2 * KEYLINE_RAMP_PERIOD))).toBeLessThanOrEqual(MAX_CYCLE_STEP);
    }
    // Some step is visible at all: the ramp really moves (no frozen colour after a cutoff).
    expect(maxStep(4000, 4000 + KEYLINE_RAMP_PERIOD)).toBeGreaterThan(0.5);
  });

  test('every blend segment is monotone: each level is further from its start stop and closer to its end stop', () => {
    const segments: Array<[number, number]> = [];
    for (let i = 1; i < KEYLINE_RAMP_FIRST_PASS.length; i += 1) {
      const [a, from] = KEYLINE_RAMP_FIRST_PASS[i - 1]!;
      const [b, to] = KEYLINE_RAMP_FIRST_PASS[i]!;
      if (from !== to) segments.push([a, b]);
    }
    for (let k = 0; k < KEYLINE_COOL_LADDER.length; k += 1) {
      const a = KEYLINE_RAMP_CYCLE_START + (k * (KEYLINE_RAMP_CYCLE_BLEND + KEYLINE_RAMP_CYCLE_HOLD));
      segments.push([a, a + KEYLINE_RAMP_CYCLE_BLEND]);
    }
    expect(segments).toHaveLength(11);
    for (const [a, b] of segments) {
      const start = resolveKeylineTilePalette(a);
      const end = resolveKeylineTilePalette(b);
      expect(KEYLINE_BAND_PALETTES).toContain(start);
      expect(KEYLINE_BAND_PALETTES).toContain(end);
      for (let level = a + 1; level <= b; level += 1) {
        const prev = resolveKeylineTilePalette(level - 1);
        const cur = resolveKeylineTilePalette(level);
        expect(deltaE(cur.floor, start.floor)).toBeGreaterThan(deltaE(prev.floor, start.floor));
        expect(deltaE(cur.floor, end.floor)).toBeLessThan(deltaE(prev.floor, end.floor));
      }
    }
  });

  test('periodic after the first pass, exact for every safe integer level', () => {
    for (let level = KEYLINE_RAMP_CYCLE_START; level < KEYLINE_RAMP_CYCLE_START + (2 * KEYLINE_RAMP_PERIOD); level += 1) {
      expect(resolveKeylineTilePalette(level + KEYLINE_RAMP_PERIOD)).toBe(resolveKeylineTilePalette(level));
    }
    for (const big of [999, 1e9 + 7, 2 ** 52 + 3, Number.MAX_SAFE_INTEGER]) {
      const folded = KEYLINE_RAMP_CYCLE_START + ((big - KEYLINE_RAMP_CYCLE_START) % KEYLINE_RAMP_PERIOD);
      expect(resolveKeylineTilePalette(big)).toBe(resolveKeylineTilePalette(folded));
      expect(resolveKeylineRampPosition(big)).toEqual(resolveKeylineRampPosition(folded));
    }
    // Unreadable or below 1 is level 1; fractions floor.
    for (const odd of [undefined, Number.NaN, Number.POSITIVE_INFINITY, -5, 0, 0.5]) {
      expect(resolveKeylineTilePalette(odd)).toBe(KEYLINE_BAND_PALETTES[0]);
    }
    expect(resolveKeylineTilePalette(10.9)).toBe(resolveKeylineTilePalette(10));
  });

  test('pinned mid-blend colours (a change to the ramp shows here)', () => {
    expect([4, 10, 20, 31, 44, 60, 80, 999].map((level) => {
      const p = resolveKeylineTilePalette(level);
      return [p.floor, p.rim, p.gate, p.hollow].map(hex).join(' ');
    })).toMatchInlineSnapshot(`
      [
        "#56796b #acc0b8 #283831 #181e1c",
        "#497c5f #a3c3b1 #223a2c #161e1a",
        "#4d7884 #a8c0c6 #24383d #171e20",
        "#626fa7 #b6bbd1 #2d3350 #1a1c25",
        "#8b5faf #c7b5d4 #422a55 #211a27",
        "#766b9e #bdb9cd #37314b #1d1c24",
        "#56796b #acc0b8 #283831 #181e1c",
        "#8661b0 #c4b6d4 #3f2b56 #201a27",
      ]
    `);
  });

  test('deterministic and bounded: one palette object per ramp position, never one per level', () => {
    expect(resolveKeylineTilePalette(4321)).toBe(resolveKeylineTilePalette(4321));
    expect(RAMP.length).toBeLessThanOrEqual(KEYLINE_RAMP_CYCLE_START + KEYLINE_RAMP_PERIOD);
    const seen = new Set<KeylineTilePalette>();
    for (let level = 1; level <= 5000; level += 1) seen.add(resolveKeylineTilePalette(level));
    for (const base of [1e12, Number.MAX_SAFE_INTEGER - 500]) for (let i = 0; i <= 500; i += 1) seen.add(resolveKeylineTilePalette(base + i));
    expect(seen.size).toBe(RAMP.length);
    for (const p of seen) expect(RAMP).toContain(p);
  });

  test('a fresh module builds the same colours (no hidden state)', async () => {
    const before = RAMP.map((p) => ROLES.map((r) => p[r]));
    vi.resetModules();
    const fresh = await import('../../src/render/boardKeylineTone');
    expect(fresh.listKeylineRampPalettes().map((p) => ROLES.map((r) => p[r]))).toEqual(before);
  });
});

describe('contrast never moves along the ramp', () => {
  test('every role sits at its luminance target at every ramp colour (8-bit rounding only)', () => {
    for (const palette of RAMP) {
      for (const role of ROLES) {
        expect(Math.abs(luminance(palette[role]) - KEYLINE_TILE_LUMINANCE[role])).toBeLessThan(0.004);
      }
    }
  });

  test('floor on void, rim on floor, gate on floor and Socket arrows on the hollow hold at every ramp colour', () => {
    const ref = KEYLINE_BAND_PALETTES[KEYLINE_REFERENCE_BAND]!;
    for (const p of RAMP) {
      // Non-text graphic (WCAG 1.4.11 asks 3:1); the floor luminance target gives ~4.2:1 at every colour.
      expect(contrast(p.floor, BOARD_VOID)).toBeGreaterThanOrEqual(4);
      expect(contrast(p.rim, p.floor)).toBeGreaterThanOrEqual(2.5);
      expect(contrast(BLEED_GATE_LIT, p.hollow)).toBeGreaterThanOrEqual(7);
      expect(contrast(p.floor, p.gate)).toBeGreaterThanOrEqual(2.5);
      // Same ratios as the reference band, to 8-bit rounding: the ramp changes hue only.
      expect(Math.abs(contrast(p.rim, p.floor) - contrast(ref.rim, ref.floor))).toBeLessThan(0.08);
      expect(Math.abs(contrast(p.floor, p.gate) - contrast(ref.floor, ref.gate))).toBeLessThan(0.08);
      expect(Math.abs(contrast(p.gate, p.hollow) - contrast(ref.gate, ref.hollow))).toBeLessThan(0.05);
    }
  });

  test('the dark theme maps every ramp colour to its tile role exactly; the shared plate is the reference band hollow', () => {
    for (const p of KEYLINE_BAND_PALETTES) {
      expect(sourceRoles[hex(p.floor)]).toBe('corridor');
      expect(sourceRoles[hex(p.rim)]).toBe('corridorEdge');
      expect(sourceRoles[hex(p.gate)]).toBe('gateFloor');
      expect(sourceRoles[hex(p.hollow)]).toBe('shell');
    }
    const mapper = createThemeColorMapper(DARK_THEME_TOKENS);
    const token = (role: keyof typeof DARK_THEME_TOKENS): string => DARK_THEME_TOKENS[role].toLowerCase();
    const mapped = (rgb: number): string => hex(mapper.mapRgb([(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255]).reduce((acc, v) => (acc << 8) | v, 0));
    for (const p of RAMP) {
      expect(mapped(p.floor)).toBe(token('corridor'));
      expect(mapped(p.rim)).toBe(token('corridorEdge'));
      expect(mapped(p.gate)).toBe(token('gateFloor'));
      expect(mapped(p.hollow)).toBe(token('shell'));
    }
    expect(BLEED_GATE_TILE_PLATE).toBe(KEYLINE_BAND_PALETTES[KEYLINE_REFERENCE_BAND]!.hollow);
  });
});
