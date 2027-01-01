// Zac 2026-12-29: the Back X looked a little tall for its width. The front-door Back draws a square 5 x 5 X.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveLegacyGlyphWordLayout } from '../../src/legacy-runtime/legacyMenuTitle';

const BACK_X = '×';
const bounds = (word: string) => {
  const cells = resolveLegacyGlyphWordLayout(word, 0, 0, 1).cells;
  const cols = cells.map((c) => c.column);
  const rows = cells.map((c) => c.row);
  return { width: Math.max(...cols) - Math.min(...cols) + 1, height: Math.max(...rows) - Math.min(...rows) + 1, top: Math.min(...rows), bottom: Math.max(...rows) };
};

describe('Back X glyph', () => {
  it('the old letter X is 5 wide x 7 tall (the bug); the Back X is square and vertically centred in the 7 rows', () => {
    expect(bounds('X')).toMatchObject({ width: 5, height: 7 });
    const x = bounds(BACK_X);
    expect(x.width).toBe(x.height);
    expect(x.top).toBe(6 - x.bottom);
  });

  it('the front-door Back draws the shared close X, sized by the menu button frame (same centre, 0.56 of the frame like the menu lines)', () => {
    const source = readFileSync('src/ui/modeSelect/modeSelectFx.ts', 'utf8');
    expect(source).toContain("frontDoor ? MENU_CLOSE_X_WORD : 'BACK'");
    const shared = readFileSync('src/render/menuCloseX.ts', 'utf8');
    expect(shared).toContain("MENU_CLOSE_X_WORD = '×'");
    expect(shared).toContain('MENU_CLOSE_X_SPAN_SHARE = 0.56');
  });
});
