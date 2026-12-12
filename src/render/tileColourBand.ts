// Tile colour by difficulty band (Zac's picks 2026-12-11/12: tile style C "Keyline", colour rotation by band, palette
// "Cool ladder"). The board's tile colour steps once per difficulty band and stops changing at Mythic (L42+):
//
//   band 0 Tutorial  L1      grey
//   band 1 Starter   L2-8    green
//   band 2 Explorer  L9-18   teal (today's board colour)
//   band 3 Navigator L19-29  blue
//   band 4 Architect L30-41  indigo
//   band 5 Mythic    L42+    violet
//
// Colour only. This is a pure function of the level number (the level the board was generated for): nothing is
// persisted, nothing is random, and it never feeds difficulty or progression (those stay in legacyProgression.ts and
// the generator). The band starts copy the generation profile bands of 2026-12-12 (legacyProgression.ts: tutorial,
// starter, explorer, navigator, architect, mythic), but the two are kept apart on purpose:
// changing a difficulty curve must not recolour the board, and recolouring must not touch generation.

import { KEYLINE_BAND_TILES, type KeylineBandTile } from './palette';

/** First level of each colour band, in band order (Tutorial, Starter, Explorer, Navigator, Architect, Mythic). */
export const TILE_COLOUR_BAND_STARTS: readonly number[] = Object.freeze([1, 2, 9, 19, 30, 42]);

/** Band names, for docs, tests and the Guide (same order as the starts). */
export const TILE_COLOUR_BAND_NAMES: readonly string[] = Object.freeze([
  'Tutorial', 'Starter', 'Explorer', 'Navigator', 'Architect', 'Mythic'
]);

export type TileColourBand = 0 | 1 | 2 | 3 | 4 | 5;

/** The band callers without a level use (Guide icons, tests): Explorer, today's teal. */
export const DEFAULT_TILE_COLOUR_BAND: TileColourBand = 2;

/** Colour band of `level` (1-based). Below 1, NaN or not a number reads as L1; L42 and above are Mythic for good. */
export const resolveTileColourBand = (level: unknown): TileColourBand => {
  const value = typeof level === 'number' && Number.isFinite(level) ? Math.floor(level) : 1;
  let band = 0;
  for (let i = 1; i < TILE_COLOUR_BAND_STARTS.length; i += 1) {
    if (value >= TILE_COLOUR_BAND_STARTS[i]!) band = i;
  }
  return band as TileColourBand;
};

/** Parses an untrusted band value (bake input) into a band, falling back to the default. */
export const normalizeTileColourBand = (band: unknown): TileColourBand => (
  typeof band === 'number' && Number.isInteger(band) && band >= 0 && band <= 5 ? band as TileColourBand : DEFAULT_TILE_COLOUR_BAND
);

/** The Keyline tile colours (floor, rim, lit gate face, Switch socket) of a band. */
export const resolveKeylineBandTile = (band: unknown): KeylineBandTile => KEYLINE_BAND_TILES[normalizeTileColourBand(band)]!;

/** The Keyline tile colours for the board of `level`. */
export const resolveKeylineTileForLevel = (level: unknown): KeylineBandTile => KEYLINE_BAND_TILES[resolveTileColourBand(level)]!;
