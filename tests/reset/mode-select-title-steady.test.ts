import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildDailyRedoCardStats } from '../../src/legacy-runtime/legacyDailyCard';

/*
 * Zac's playtest 2026-12-28, item 6: the "Choose a maze" title jumped when sliding between modes.
 *
 * Root cause (measured at 390x844 DPR 3, Chromium, `?lab=streak&streakDay=7`): `.mms-stack` is centred vertically
 * (justify-content: center), so any row in it whose height differs per slide moves every row above the centre. The only
 * per-slide row is `.mms-chips` (the centred mode's facts). Daily's facts plus the streak chip wrapped to 2 rows
 * (28 -> 64 px) and lifted the title 18 px (y 170.3 -> 152.3) on that slide only. The rail itself holds every card at
 * once, so its height never changes per slide; the play button is position: fixed and the Back pill a fixed size.
 *
 * The pattern pinned here: under flag `dailyRedo` the selector carries `mms-steady`, and in that mode the chip row has a
 * fixed one-row block size (no wrap, fixed height), so the stack height and the title box are identical on every
 * slide. Unit tests have no layout engine; the real-browser proof is the Playwright phone run in the PR body
 * (title box 93.8,170.3,202.4,33.6 on every slide, both button states, Chromium and WebKit; before the fix: two boxes).
 */

const ROOT = join(__dirname, '..', '..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');
const css = read('src/ui/modeSelect/modeSelect.css').replace(/\/\*[\s\S]*?\*\//g, '');

const rule = (selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(^|\\})\\s*${escaped}\\s*\\{([^{}]*)\\}`).exec(css);
  expect(match, `rule ${selector}`).not.toBeNull();
  return match![2]!;
};
const prop = (body: string, name: string): string | null => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`).exec(body)?.[1]?.trim() ?? null;

describe('mode select: the title never moves between slides (flag dailyRedo)', () => {
  it('the stack is vertically centred, so the chip row is the one per-slide height that could move the title', () => {
    const stack = rule('.mms-stack');
    expect(prop(stack, 'justify-content')).toBe('center');
    expect(prop(stack, 'flex-direction')).toBe('column');
    // The shipped chip row wraps (that is the jump); the steady rule below overrides it.
    expect(prop(rule('.mms-chips'), 'flex-wrap')).toBe('wrap');
  });

  it('in steady mode the chip row is one fixed row: no wrap, fixed height equal to its min height', () => {
    const steady = rule('.mms-steady .mms-chips');
    expect(prop(steady, 'flex-wrap')).toBe('nowrap');
    const height = prop(steady, 'height');
    expect(height).toMatch(/^\d+px$/);
    expect(prop(steady, 'min-height')).toBe(height);
    expect(prop(rule('.mms-chips'), 'min-height')).toBe(height);
    // Visible, never hidden: hidden cut the Level chip's glyph canvas (it is larger than the chip).
    expect(prop(steady, 'overflow')).toBe('visible');
  });

  it('the play button is fixed to the viewport and the Back pill has a fixed width', () => {
    expect(prop(rule('.mazer-mode-select .mms-play'), 'position')).toBe('fixed');
    expect(prop(rule('.mazer-mode-select .mms-back.mms-fxlabel'), 'width')).toMatch(/^\d+px$/);
    expect(prop(rule('.mazer-mode-select .mms-back.mms-fxlabel'), 'white-space')).toBe('nowrap');
  });

  it('the mode-select layer turns steady mode on with the flag, and the Daily card keeps one short fact', () => {
    const layer = read('src/legacy-runtime/legacyModeSelectLayer.ts');
    expect(layer).toMatch(/if \(redo\) \{[\s\S]{0,400}classList\.add\('mms-steady'\)/);
    const stats = buildDailyRedoCardStats({ nowMs: Date.UTC(2026, 11, 28, 15, 0, 0) } as never);
    expect(stats).toHaveLength(1);
    expect(stats[0]).toEqual({ label: 'Ends', value: '09:00' });
  });
});

/*
 * Same playtest, found in the phone captures: the button's visible word is a canvas glyph that always said ENTER (SOON
 * when disabled), so the DOM label "Pay 5 to try again" was invisible and a used-up day read "SOON". A mode can now
 * name its word (`glyph` -> `data-fx-word`); with none the canvas keeps ENTER / SOON, so flag-off is unchanged.
 */
describe('mode select: the button canvas draws the mode\'s own word when it names one', () => {
  it('the rail mirrors resolvePlay().glyph into data-fx-word and removes it when absent', () => {
    const rail = read('src/ui/modeSelect/modeSelectRail.ts');
    expect(rail).toMatch(/if \(action\.glyph\) play\.dataset\.fxWord = action\.glyph;/);
    expect(rail).toMatch(/delete play\.dataset\.fxWord/);
  });

  it('the canvas reads data-fx-word first, fits a long word (cell >= 2 px), and keeps ENTER / SOON otherwise', () => {
    const fx = read('src/ui/modeSelect/modeSelectFx.ts');
    expect(fx).toContain('const own = (play.dataset as DOMStringMap | undefined)?.fxWord;');
    expect(fx).toMatch(/own && isLegacyGlyphWordRenderable\(own\) \? own : \(locked \? 'SOON' : 'ENTER'\)/);
    expect(fx).toMatch(/Math\.max\(2, Math\.min\(baseCell,/);
  });
});
