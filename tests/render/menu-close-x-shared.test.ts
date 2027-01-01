// Zac 2027-01-01: "the x button from the opened drop down menu should be made to look the same as the x button in game mode
// selection screen". One shared painter (src/render/menuCloseX.ts) must serve both places; no second copy of the look.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  MENU_CLOSE_X_BORDER_WIDTH,
  MENU_CLOSE_X_FRAME_INSET_PX,
  MENU_CLOSE_X_SPAN_SHARE,
  createMenuCloseXPainter,
  resolveMenuCloseXMetrics
} from '../../src/render/menuCloseX';
import { resolveMenuCloseXBackingScale, resolveMenuCloseXFade } from '../../src/render/menuCloseXImage';

const read = (path: string): string => readFileSync(path, 'utf8');

describe('menu close X is one shared component', () => {
  it('the drop-down toggle hosts it through menuCloseXImage, which paints with the shared painter', () => {
    const toggle = read('src/render/menuDropdownButtons.ts');
    expect(toggle).toContain("from './menuCloseXImage'");
    expect(toggle).toContain('MenuCloseXImage');
    const host = read('src/render/menuCloseXImage.ts');
    expect(host).toContain("from './menuCloseX'");
    expect(host).toContain('createMenuCloseXPainter()');
  });

  it('the mode selector Back X paints with the same shared painter and metrics', () => {
    const fx = read('src/ui/modeSelect/modeSelectFx.ts');
    expect(fx).toContain("from '../../render/menuCloseX'");
    expect(fx).toContain('createMenuCloseXPainter');
    expect(fx).toContain('resolveMenuCloseXMetrics');
  });

  it('neither call site re-declares the look (span share, word, border) and the shared module has no accent literal', () => {
    for (const file of ['src/ui/modeSelect/modeSelectFx.ts', 'src/render/menuCloseXImage.ts', 'src/render/menuDropdownButtons.ts']) {
      const source = read(file);
      expect(source, file).not.toMatch(/BACK_X_SPAN_SHARE|BACK_X_WORD/);
      expect(source, file).not.toMatch(/SPAN_SHARE\s*=\s*0\.56/);
    }
    const shared = read('src/render/menuCloseX.ts');
    expect(shared).not.toMatch(/0x5ab|0x4fb|resolveAccent|accentColor/i);
  });
});

describe('menu close X geometry (pure)', () => {
  it('a 40 px menu button frame gives a 40 x 40 canvas, 4 px cells (0.56 of the frame) and the 12 px plate corner', () => {
    const m = resolveMenuCloseXMetrics(40, 40);
    expect(m.cssWidth).toBe(40);
    expect(m.cssHeight).toBe(40);
    expect(m.cell).toBe(Math.round((40 * MENU_CLOSE_X_SPAN_SHARE) / 5));
    expect(m.cell).toBe(4);
    expect(m.fillRadius).toBe(12);
    expect(m.borderRadius).toBeCloseTo(((40 - 2 * MENU_CLOSE_X_FRAME_INSET_PX) * 0.3), 5) ;
  });

  it('the same frame always gives the same metrics (both surfaces agree)', () => {
    expect(resolveMenuCloseXMetrics(44, 44)).toEqual(resolveMenuCloseXMetrics(44, 44));
    expect(resolveMenuCloseXMetrics(28, 28).cell).toBeGreaterThanOrEqual(2);
  });

  it('fades in only after the menu is half open, whole at full, and never goes backwards', () => {
    expect(resolveMenuCloseXFade(0)).toBe(0);
    expect(resolveMenuCloseXFade(0.5)).toBe(0);
    expect(resolveMenuCloseXFade(1)).toBe(1);
    let last = 0;
    for (let p = 0; p <= 1.0001; p += 0.05) {
      const v = resolveMenuCloseXFade(p);
      expect(v).toBeGreaterThanOrEqual(last);
      last = v;
    }
  });

  it('backing scale is the whole device pixel ratio between 1 and 3', () => {
    expect(resolveMenuCloseXBackingScale(1)).toBe(1);
    expect(resolveMenuCloseXBackingScale(2.2)).toBe(3);
    expect(resolveMenuCloseXBackingScale(5)).toBe(3);
    expect(resolveMenuCloseXBackingScale(Number.NaN)).toBe(1);
  });
});

describe('menu close X painter', () => {
  it('paints the dark glass, a rainbow border of the shared width and the glyph on a fake 2d context', () => {
    const calls: string[] = [];
    const gradientStops: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (target, prop: string) => {
        if (prop in target) return target[prop];
        if (prop === 'createLinearGradient') return () => ({ addColorStop: (_t: number, c: string) => gradientStops.push(c) });
        return (...args: unknown[]) => { calls.push(`${prop}(${args.length})`); };
      },
      set: (target, prop: string, value) => { target[prop] = value; return true; }
    }) as unknown as CanvasRenderingContext2D;
    createMenuCloseXPainter().paint(ctx, 40, 40, 1234, 2);
    expect(calls.some((c) => c.startsWith('clearRect'))).toBe(true);
    expect(calls.some((c) => c.startsWith('stroke'))).toBe(true);
    expect((ctx as unknown as { lineWidth: number }).lineWidth).toBe(MENU_CLOSE_X_BORDER_WIDTH);
    expect(gradientStops.length).toBeGreaterThan(8);
  });
});
