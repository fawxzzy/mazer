/**
 * Bigger MAZER wordmark (Zac 2026-12-19, design batch B, decided).
 *
 * Root cause of the small wordmark: the header fit (legacyMenuLayout.ts -> resolveLegacyMenuTitleFootprintWidth) reserves
 * room for the retired 41-column maze-path title at cell `pathCell`, but the scene draws MAZER from the 5x7 glyph grid
 * (29 columns) at that same cell (height / 7), so about 30% of the reserved width stayed empty. The fix keeps every layout
 * contract (the reserved footprint, the header controls, the username placement) and lets the drawn wordmark fill the
 * width it was already given: the largest whole cell whose glyph row fits inside the reserved core width.
 * Pure: no Phaser or DOM.
 */

/** Pure: the drawn wordmark's cell (px) from the reserved path-title core and the glyph word's column count. */
export const resolveLegacyMenuWordmarkCell = (input: {
  /** The path-title cell the layout reserved (resolveLegacyMenuPathTitleLayout().cellSize). */
  readonly pathCell: number;
  /** Columns of the reserved path title (LEGACY_MENU_PATH_TITLE_COLUMNS). */
  readonly pathColumns: number;
  /** Columns of the drawn glyph word (resolveLegacyGlyphWordColumns('MAZER')). */
  readonly glyphColumns: number;
}): number => {
  const pathCell = Math.max(1, Math.round(input.pathCell));
  if (!(input.glyphColumns > 0) || !(input.pathColumns > 0)) {
    return pathCell;
  }
  const filled = Math.floor((input.pathColumns * pathCell) / input.glyphColumns);
  return Math.max(pathCell, filled);
};
