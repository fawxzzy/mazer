import { describe, expect, test } from 'vitest';
import { MENU_DROPDOWN_FOREGROUND } from '../../src/render/menuDropdownArt';
import {
  MENU_TOGGLE_KEYLINE_ALPHA_MAX,
  MENU_TOGGLE_KEYLINE_ALPHA_MIN,
  MENU_TOGGLE_PLATE_PX,
  drawMenuToggle,
  resolveMenuTogglePlatePlan,
  type MenuToggleGraphics
} from '../../src/render/menuToggleArt';

interface Call { readonly name: string; readonly args: readonly unknown[] }

const recording = (): { graphics: MenuToggleGraphics; calls: Call[] } => {
  const calls: Call[] = [];
  const graphics = new Proxy({}, {
    get: (_t, name: string) => (...args: unknown[]) => { calls.push({ args, name }); return graphics; }
  }) as MenuToggleGraphics;
  return { calls, graphics };
};

describe('Menu button chip (Zac 2026-12-17: the dropdown button is hard to spot)', () => {
  test('the glyph never follows the blink: it holds full alpha at the trough and the peak', () => {
    for (const blink of [0, 0.25, 0.5, 1]) {
      expect(resolveMenuTogglePlatePlan({ blink, openProgress: 0, pressed: false }).glyphAlpha).toBe(1);
    }
  });

  test('the blink moves to the keyline, which never drops under its floor', () => {
    const trough = resolveMenuTogglePlatePlan({ blink: 0, openProgress: 0, pressed: false });
    const peak = resolveMenuTogglePlatePlan({ blink: 1, openProgress: 0, pressed: false });
    expect(trough.keylineAlpha).toBeCloseTo(MENU_TOGGLE_KEYLINE_ALPHA_MIN, 6);
    expect(peak.keylineAlpha).toBeCloseTo(MENU_TOGGLE_KEYLINE_ALPHA_MAX, 6);
    expect(trough.keylineAlpha).toBeGreaterThanOrEqual(0.5);
  });

  test('pressed and open light the chip (tint + bright keyline) whatever the blink', () => {
    const rest = resolveMenuTogglePlatePlan({ blink: 0, openProgress: 0, pressed: false });
    const pressed = resolveMenuTogglePlatePlan({ blink: 0, openProgress: 0, pressed: true });
    const open = resolveMenuTogglePlatePlan({ blink: 0, openProgress: 1, pressed: false });
    for (const lit of [pressed, open]) {
      expect(lit.tintAlpha).toBeGreaterThan(rest.tintAlpha);
      expect(lit.keylineAlpha).toBeGreaterThan(rest.keylineAlpha);
    }
  });

  test('a faded control fades plate, keyline and glyph together; bad input is clamped', () => {
    const plan = resolveMenuTogglePlatePlan({ alpha: 0.5, blink: Number.NaN, openProgress: 7, pressed: false });
    expect(plan.glyphAlpha).toBe(0.5);
    expect(plan.fillAlpha).toBeLessThanOrEqual(0.5);
    expect(plan.keylineAlpha).toBeLessThanOrEqual(0.5);
  });

  test('the plate is at least the 40 px quick-chip size and the draw paints plate then the three lines', () => {
    expect(MENU_TOGGLE_PLATE_PX).toBeGreaterThanOrEqual(40);
    const { calls, graphics } = recording();
    drawMenuToggle(graphics, 0, 0, 44, 0, MENU_DROPDOWN_FOREGROUND, { blink: 1 });
    const names = calls.map((c) => c.name);
    const plateAt = names.indexOf('fillRoundedRect');
    const lineAt = names.findIndex((n) => n === 'lineBetween' || n === 'strokePath' || n === 'strokeLineShape' || n === 'fillRect');
    expect(plateAt).toBeGreaterThanOrEqual(0);
    expect(lineAt).toBeGreaterThan(plateAt);
    const plate = calls.find((c) => c.name === 'strokeRoundedRect' && c.args[2] === MENU_TOGGLE_PLATE_PX - 1);
    expect(plate).toBeDefined();
  });

  test('a custom plate size (the Guide row) shrinks the plate, not the glyph geometry call count', () => {
    const big = recording();
    const small = recording();
    drawMenuToggle(big.graphics, 0, 0, 30, 0, MENU_DROPDOWN_FOREGROUND, {});
    drawMenuToggle(small.graphics, 0, 0, 30, 0, MENU_DROPDOWN_FOREGROUND, { plateSize: 28 });
    expect(small.calls.length).toBe(big.calls.length);
    expect(small.calls.find((c) => c.name === 'strokeRoundedRect' && c.args[2] === 27)).toBeDefined();
  });
});
