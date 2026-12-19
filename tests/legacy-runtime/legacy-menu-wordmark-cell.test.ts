import { describe, expect, it } from 'vitest';
import { resolveLegacyMenuLayout } from '../../src/legacy-runtime/legacyMenuLayout';
import {
  LEGACY_MENU_PATH_TITLE_COLUMNS,
  resolveLegacyGlyphWordColumns,
  resolveLegacyMenuPathTitleLayout,
  resolveLegacyMenuTitleFootprintWidth,
  resolveLegacyMenuTitlePresentation
} from '../../src/legacy-runtime/legacyMenuTitle';
import { resolveLegacyMenuWordmarkCell } from '../../src/legacy-runtime/legacyMenuWordmarkCell';

const glyphColumns = resolveLegacyGlyphWordColumns('MAZER');

describe('bigger MAZER wordmark (design batch B)', () => {
  it('fills the reserved width with the largest whole cell, never smaller than before', () => {
    expect(resolveLegacyMenuWordmarkCell({ pathCell: 3, pathColumns: LEGACY_MENU_PATH_TITLE_COLUMNS, glyphColumns })).toBe(4);
    expect(resolveLegacyMenuWordmarkCell({ pathCell: 1, pathColumns: LEGACY_MENU_PATH_TITLE_COLUMNS, glyphColumns })).toBe(1);
    expect(resolveLegacyMenuWordmarkCell({ pathCell: 4, pathColumns: 0, glyphColumns })).toBe(4);
  });

  for (const [width, height] of [[390, 844], [320, 568], [430, 932], [1280, 720]] as const) {
    it(`at ${width}x${height} the drawn wordmark is bigger or equal and stays inside its reserved footprint`, () => {
      const layout = resolveLegacyMenuLayout(width, height, 50, 49, 49, 'menu');
      const fontSize = resolveLegacyMenuTitlePresentation(layout.titleReserveHeight, layout.tileSize, height > width, width, 'procedural').fontSize;
      const path = resolveLegacyMenuPathTitleLayout(layout.titleX, layout.titleY, fontSize);
      const oldCell = Math.max(1, Math.round(path.height / 7));
      const cell = resolveLegacyMenuWordmarkCell({ pathCell: oldCell, pathColumns: path.columns, glyphColumns });
      expect(cell).toBeGreaterThanOrEqual(oldCell);
      expect(glyphColumns * cell).toBeLessThanOrEqual(resolveLegacyMenuTitleFootprintWidth(fontSize));
      if (width === 390) {
        expect(cell).toBeGreaterThan(oldCell);
      }
    });
  }
});
