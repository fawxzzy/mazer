import { describe, expect, test } from 'vitest';
import {
  DEFAULT_TILE_COLOUR_BAND,
  TILE_COLOUR_BAND_NAMES,
  TILE_COLOUR_BAND_STARTS,
  normalizeTileColourBand,
  resolveKeylineBandTile,
  resolveKeylineTileForLevel,
  resolveTileColourBand
} from '../../src/render/tileColourBand';
import { BLEED_GATE_TILE_BRACKET, KEYLINE_BAND_TILES, getContrastRatio } from '../../src/render/palette';
import { boardMaterial, resolveBoardDockColors, resolveBoardSwatchColors } from '../../src/render/boardTileStyle';
import { BLEED_GATE_LIT } from '../../src/render/bleedGateRenderer';
import { BLEED_GATE_PLATE } from '../../src/render/bleedGateTileLook';
import { SHARD_TONE_REST } from '../../src/render/shardLook';
import { sourceRoles } from '../../src/theme/themes';

/**
 * Tile colour by difficulty band (Zac's picks 2026-12-11/12: style C "Keyline", colour rotation by band, palette
 * "Cool ladder"). Colour is a pure function of the level; it stops changing at Mythic (L42+).
 */
describe('band boundaries', () => {
  test.each([
    [1, 0], [2, 1], [8, 1], [9, 2], [18, 2], [19, 3], [29, 3], [30, 4], [41, 4], [42, 5], [500, 5]
  ])('L%i is band %i', (level, band) => {
    expect(resolveTileColourBand(level)).toBe(band);
  });

  test('starts and names are the six difficulty bands, Explorer (today\'s teal) is the default', () => {
    expect(TILE_COLOUR_BAND_STARTS).toEqual([1, 2, 9, 19, 30, 42]);
    expect(TILE_COLOUR_BAND_NAMES).toEqual(['Tutorial', 'Starter', 'Explorer', 'Navigator', 'Architect', 'Mythic']);
    expect(DEFAULT_TILE_COLOUR_BAND).toBe(2);
  });

  test('the colour never changes past L42 and never goes back down', () => {
    let previous = resolveTileColourBand(1);
    for (let level = 2; level <= 1000; level += 1) {
      const band = resolveTileColourBand(level);
      expect(band).toBeGreaterThanOrEqual(previous);
      if (level >= 42) expect(resolveKeylineTileForLevel(level)).toBe(KEYLINE_BAND_TILES[5]);
      previous = band;
    }
  });

  test('bad input reads as L1 (level) or the default band (bake input); pure: same level, same answer', () => {
    for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, '30', null, undefined]) {
      expect(resolveTileColourBand(bad)).toBe(0);
    }
    expect(resolveTileColourBand(29.9)).toBe(3);
    for (const bad of [-1, 6, 2.5, Number.NaN, '3', null, undefined]) {
      expect(normalizeTileColourBand(bad)).toBe(DEFAULT_TILE_COLOUR_BAND);
    }
    expect(resolveKeylineBandTile(4)).toBe(KEYLINE_BAND_TILES[4]);
    expect(resolveKeylineTileForLevel(13)).toBe(resolveKeylineTileForLevel(13));
  });
});

describe('Cool ladder palette (the retuned lab values)', () => {
  test('exact values, frozen', () => {
    expect(KEYLINE_BAND_TILES.map((t) => [t.floor, t.rim, t.gate, t.hollow])).toEqual([
      [0x6f7276, 0xbabcbd, 0x333536, 0x1c1d1d],
      [0x4a7e4a, 0xa5c4a5, 0x223a22, 0x161f16],
      [0x487b74, 0xa2c2be, 0x213936, 0x161e1d],
      [0x5a7399, 0xb2bccc, 0x2a3547, 0x191d22],
      [0x7667b1, 0xbeb8d5, 0x372e5a, 0x1d1b28],
      [0x9759ad, 0xcbb4d4, 0x472852, 0x231926]
    ]);
    expect(Object.isFrozen(KEYLINE_BAND_TILES)).toBe(true);
    expect(KEYLINE_BAND_TILES.every((t) => Object.isFrozen(t))).toBe(true);
  });

  test('the Explorer band keeps the Socket plate the Switch draws everywhere else', () => {
    expect(KEYLINE_BAND_TILES[2]!.hollow).toBe(BLEED_GATE_PLATE);
  });

  test('swatches and docks follow the band; other styles keep their own colours', () => {
    for (let band = 0; band < 6; band += 1) {
      const t = KEYLINE_BAND_TILES[band]!;
      expect(resolveBoardSwatchColors('keyline', band)).toEqual({ rim: t.rim, fill: t.floor });
      expect(resolveBoardDockColors('keyline', band)).toEqual({ rim: t.rim, chip: t.floor });
    }
    expect(resolveBoardSwatchColors('keyline')).toEqual({ rim: KEYLINE_BAND_TILES[2]!.rim, fill: KEYLINE_BAND_TILES[2]!.floor });
    expect(resolveBoardDockColors('starlit', 5)).toEqual({ rim: boardMaterial.rim, chip: boardMaterial.chip });
  });

  test('the dark theme folds every band onto the same roles (no rotation under dark mode)', () => {
    const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;
    for (const t of KEYLINE_BAND_TILES) {
      expect(sourceRoles[hex(t.floor)]).toBe('corridor');
      expect(sourceRoles[hex(t.rim)]).toBe('corridorEdge');
      expect(sourceRoles[hex(t.gate)]).toBe('gateFloor');
      expect(sourceRoles[hex(t.hollow)]).toBe('shell');
    }
  });
});

describe('contrast on every band (WCAG, real numbers)', () => {
  // Measured 2026-12-12; the floors are luminance-matched, so every band reads like the Starlit floor it replaces.
  const marks = {
    player: boardMaterial.player,
    start: boardMaterial.start,
    key: SHARD_TONE_REST,
    switchArrow: BLEED_GATE_LIT,
    switchHalo: BLEED_GATE_TILE_BRACKET,
    trail: boardMaterial.trailReference
  };

  test.each(KEYLINE_BAND_TILES.map((t, band) => [band, t] as const))('band %i: markers >= 3:1 on the floor, Socket reads', (_band, t) => {
    for (const color of Object.values(marks)) expect(getContrastRatio(color, t.floor)).toBeGreaterThanOrEqual(3);
    // The goal is a red star on its own dark badge: the badge (board void) carries it, as on every earlier tile set.
    expect(getContrastRatio(boardMaterial.void, t.floor)).toBeGreaterThanOrEqual(4);
    // Socket: the hole reads against the floor, the cyan arrows read in the hole.
    expect(getContrastRatio(t.hollow, t.floor)).toBeGreaterThanOrEqual(3.4);
    expect(getContrastRatio(BLEED_GATE_LIT, t.hollow)).toBeGreaterThanOrEqual(11);
    // The keyline rim reads against the face; a lit gate face is darker than the floor.
    expect(getContrastRatio(t.rim, t.floor)).toBeGreaterThanOrEqual(2.5);
    expect(getContrastRatio(t.gate, t.floor)).toBeGreaterThanOrEqual(2);
  });

  test('neighbouring bands are clearly different colours (CIE76 dE >= 15 between floors)', () => {
    const lab = (c: number): [number, number, number] => {
      const lin = (v: number): number => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
      const [r, g, b] = [lin((c >> 16) & 255), lin((c >> 8) & 255), lin(c & 255)];
      const f = (t: number): number => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
      const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
      const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
      const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
      return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
    };
    for (let band = 1; band < 6; band += 1) {
      const a = lab(KEYLINE_BAND_TILES[band - 1]!.floor);
      const b = lab(KEYLINE_BAND_TILES[band]!.floor);
      expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeGreaterThanOrEqual(15);
    }
  });
});
