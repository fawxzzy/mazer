// Tiles redesign 2026-12-12: the keyline tile set's per-band colours (Zac: style C Keyline, colour rotation D1 B
// "Difficulty band" + D2 B "Cool ladder", Switch D "Socket"). Every surface role sits at a fixed luminance, so the hue
// names the band while every contrast stays put.
import { describe, expect, test } from 'vitest';
import {
  KEYLINE_BAND_PALETTES,
  KEYLINE_BAND_START_LEVELS,
  KEYLINE_REFERENCE_BAND,
  resolveKeylineBandIndex,
  resolveKeylineTilePalette
} from '../../src/render/boardKeylineTone';
import { BLEED_GATE_LIT } from '../../src/render/bleedGateRenderer';
import { KEYLINE_COOL_LADDER, KEYLINE_TILE_LUMINANCE, BLEED_GATE_TILE_PLATE } from '../../src/render/palette';
import {
  LEGACY_PROGRESSION_MAX_COMPLEXITY,
  LEGACY_PROGRESSION_MIN_COMPLEXITY,
  resolveLegacyProgressionDifficultyProfile
} from '../../src/legacy-runtime/legacyProgression';
import { sourceRoles } from '../../src/theme/themes';

const BOARD_VOID = 0x03070b; // tokens.css bg.canvas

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

describe('keyline band tones', () => {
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

  test('every role sits at its luminance target in every band (8-bit rounding only)', () => {
    for (const palette of KEYLINE_BAND_PALETTES) {
      for (const role of ['floor', 'rim', 'gate', 'hollow'] as const) {
        expect(Math.abs(luminance(palette[role]) - KEYLINE_TILE_LUMINANCE[role])).toBeLessThan(0.004);
      }
    }
  });

  test('neighbouring bands are distinct hues (at least 30 degrees apart)', () => {
    for (let i = 1; i < KEYLINE_COOL_LADDER.length; i += 1) {
      const d = Math.abs(KEYLINE_COOL_LADDER[i]!.hue - KEYLINE_COOL_LADDER[i - 1]!.hue);
      expect(Math.min(d, 360 - d)).toBeGreaterThanOrEqual(30);
    }
  });

  test('contrast holds in every band: floor on void, rim on floor, Socket arrows on the sleeping hollow', () => {
    for (const p of KEYLINE_BAND_PALETTES) {
      // Non-text graphic (WCAG 1.4.11 asks 3:1); the floor luminance target gives ~4.2:1 in every band.
      expect(contrast(p.floor, BOARD_VOID)).toBeGreaterThanOrEqual(4);
      expect(contrast(p.rim, p.floor)).toBeGreaterThanOrEqual(2.5);
      expect(contrast(BLEED_GATE_LIT, p.hollow)).toBeGreaterThanOrEqual(7);
      expect(contrast(p.floor, p.gate)).toBeGreaterThanOrEqual(2.5);
    }
  });

  test('the dark theme maps every keyline colour exactly, and the shared plate is the reference band hollow', () => {
    for (const p of KEYLINE_BAND_PALETTES) {
      expect(sourceRoles[hex(p.floor)]).toBe('corridor');
      expect(sourceRoles[hex(p.rim)]).toBe('corridorEdge');
      expect(sourceRoles[hex(p.gate)]).toBe('gateFloor');
      expect(sourceRoles[hex(p.hollow)]).toBe('shell');
    }
    expect(BLEED_GATE_TILE_PLATE).toBe(KEYLINE_BAND_PALETTES[KEYLINE_REFERENCE_BAND]!.hollow);
  });
});
