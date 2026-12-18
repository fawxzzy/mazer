import { describe, expect, test } from 'vitest';
import { MENU_DROPDOWN_ACCENT, MENU_DROPDOWN_PANEL_FILL } from '../../src/render/menuDropdownArt';
import {
  MENU_TOGGLE_FILL_ALPHA,
  MENU_TOGGLE_FILL_ALPHA_PRESSED,
  MENU_TOGGLE_PLATE_PX,
  MENU_TOGGLE_RING_ALPHA_MAX,
  MENU_TOGGLE_RING_GROW_PX,
  MENU_TOGGLE_RING_REDUCED_PHASE,
  MENU_TOGGLE_RING_STEPS,
  drawMenuToggle,
  resolveMenuTogglePlatePlan,
  resolveMenuToggleRingPhase,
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

describe('Menu button Beacon (Zac 2026-12-17: the dropdown button is hard to spot; he picked Beacon)', () => {
  test('the lines never follow the pulse: full alpha and the dark ink at the ring trough and peak', () => {
    for (const ring of [0, 0.25, 0.5, 1]) {
      const plan = resolveMenuTogglePlatePlan({ openProgress: 0, pressed: false, ring });
      expect(plan.glyphAlpha).toBe(1);
      expect(plan.glyphColor).toBe(MENU_DROPDOWN_PANEL_FILL);
    }
  });

  test('the block is the accent colour (or the theme accent the caller passes) at a high fill alpha', () => {
    const rest = resolveMenuTogglePlatePlan({ openProgress: 0, pressed: false, ring: 0.5 });
    expect(rest.fillColor).toBe(MENU_DROPDOWN_ACCENT);
    expect(rest.fillAlpha).toBeCloseTo(MENU_TOGGLE_FILL_ALPHA, 6);
    expect(rest.fillAlpha).toBeGreaterThanOrEqual(0.9);
    const themed = resolveMenuTogglePlatePlan({ accent: 0xff8800, openProgress: 0, pressed: false, ring: 0.5 });
    expect(themed.fillColor).toBe(0xff8800);
    expect(themed.ringColor).toBe(0xff8800);
  });

  test('the ring grows out and fades: strongest at the edge, gone at the far end', () => {
    const start = resolveMenuTogglePlatePlan({ openProgress: 0, pressed: false, ring: 0 });
    const mid = resolveMenuTogglePlatePlan({ openProgress: 0, pressed: false, ring: 0.5 });
    const end = resolveMenuTogglePlatePlan({ openProgress: 0, pressed: false, ring: 1 });
    expect(start.ringAlpha).toBeCloseTo(MENU_TOGGLE_RING_ALPHA_MAX, 6);
    expect(start.ringGrowPx).toBe(0);
    expect(mid.ringAlpha).toBeLessThan(start.ringAlpha);
    expect(mid.ringGrowPx).toBeGreaterThan(start.ringGrowPx);
    expect(end.ringAlpha).toBe(0);
    expect(end.ringGrowPx).toBe(MENU_TOGGLE_RING_GROW_PX);
  });

  test('pressed dims the block and drops the ring; open (past halfway) drops the ring too', () => {
    const rest = resolveMenuTogglePlatePlan({ openProgress: 0, pressed: false, ring: 0.2 });
    const pressed = resolveMenuTogglePlatePlan({ openProgress: 0, pressed: true, ring: 0.2 });
    const open = resolveMenuTogglePlatePlan({ openProgress: 1, pressed: false, ring: 0.2 });
    expect(pressed.fillAlpha).toBeCloseTo(MENU_TOGGLE_FILL_ALPHA_PRESSED, 6);
    expect(pressed.fillAlpha).toBeLessThan(rest.fillAlpha);
    expect(pressed.ringAlpha).toBe(0);
    expect(open.ringAlpha).toBe(0);
    expect(open.fillAlpha).toBeCloseTo(MENU_TOGGLE_FILL_ALPHA, 6);
  });

  test('a faded control fades block, ring and lines together; bad input is clamped', () => {
    const plan = resolveMenuTogglePlatePlan({ alpha: 0.5, openProgress: 7, pressed: false, ring: Number.NaN });
    expect(plan.glyphAlpha).toBe(0.5);
    expect(plan.fillAlpha).toBeLessThanOrEqual(0.5);
    expect(plan.ringAlpha).toBeLessThanOrEqual(0.5);
  });

  test('the ring phase is one quantised sweep per loop and Reduced Motion holds it still', () => {
    const period = 2400;
    expect(resolveMenuToggleRingPhase(0, false, period)).toBe(0);
    expect(resolveMenuToggleRingPhase(period / 2, false, period)).toBeCloseTo(0.5, 6);
    expect(resolveMenuToggleRingPhase(period - 1, false, period)).toBeLessThan(1);
    expect(resolveMenuToggleRingPhase(period, false, period)).toBe(0);
    // Quantised: only MENU_TOGGLE_RING_STEPS distinct values over a loop, so the Graphics redraw about 8 times a second.
    const seen = new Set<number>();
    for (let time = 0; time < period; time += 7) {
      seen.add(resolveMenuToggleRingPhase(time, false, period));
    }
    expect(seen.size).toBe(MENU_TOGGLE_RING_STEPS);
    // Reduced Motion: the same still ring at any time.
    for (const time of [0, 600, 1234, 99999]) {
      expect(resolveMenuToggleRingPhase(time, true, period)).toBe(MENU_TOGGLE_RING_REDUCED_PHASE);
    }
    // A negative clock (a frozen / rewound frame time) still lands in 0..1.
    const negative = resolveMenuToggleRingPhase(-500, false, period);
    expect(negative).toBeGreaterThanOrEqual(0);
    expect(negative).toBeLessThan(1);
  });

  test('the block is at least the 40 px quick-chip size and the draw paints ring, block, then the three lines', () => {
    expect(MENU_TOGGLE_PLATE_PX).toBeGreaterThanOrEqual(40);
    const { calls, graphics } = recording();
    drawMenuToggle(graphics, 0, 0, 44, 0, MENU_DROPDOWN_ACCENT, { ring: 0.1 });
    const names = calls.map((c) => c.name);
    const ringAt = names.indexOf('strokeRoundedRect');
    const blockAt = names.indexOf('fillRoundedRect');
    const lineAt = names.findIndex((n) => n === 'lineBetween' || n === 'strokePath' || n === 'strokeLineShape' || n === 'fillRect');
    expect(ringAt).toBeGreaterThanOrEqual(0);
    expect(blockAt).toBeGreaterThan(ringAt);
    expect(lineAt).toBeGreaterThan(blockAt);
    const block = calls[blockAt]!;
    expect(block.args[2]).toBe(MENU_TOGGLE_PLATE_PX);
    expect(block.args[3]).toBe(MENU_TOGGLE_PLATE_PX);
  });

  test('no ring is drawn at the far end of the sweep, pressed, or open', () => {
    for (const options of [{ ring: 1 }, { pressed: true, ring: 0.1 }]) {
      const { calls, graphics } = recording();
      drawMenuToggle(graphics, 0, 0, 44, 0, MENU_DROPDOWN_ACCENT, options);
      expect(calls.some((c) => c.name === 'strokeRoundedRect')).toBe(false);
      expect(calls.some((c) => c.name === 'fillRoundedRect')).toBe(true);
    }
    const open = recording();
    drawMenuToggle(open.graphics, 0, 0, 44, 1, MENU_DROPDOWN_ACCENT, { ring: 0.1 });
    expect(open.calls.some((c) => c.name === 'strokeRoundedRect')).toBe(false);
  });

  test('a custom block size (the Guide row) shrinks the block, not the glyph geometry call count', () => {
    const big = recording();
    const small = recording();
    drawMenuToggle(big.graphics, 0, 0, 30, 0, MENU_DROPDOWN_ACCENT, { ring: 1 });
    drawMenuToggle(small.graphics, 0, 0, 30, 0, MENU_DROPDOWN_ACCENT, { plateSize: 28, ring: 1 });
    expect(small.calls.length).toBe(big.calls.length);
    expect(small.calls.find((c) => c.name === 'fillRoundedRect' && c.args[2] === 28)).toBeDefined();
  });

  test('the lines are drawn in the dark control ink, never the block colour (they would vanish on the block)', () => {
    const { calls, graphics } = recording();
    drawMenuToggle(graphics, 0, 0, 44, 0, MENU_DROPDOWN_ACCENT, { ring: 1 });
    const blockAt = calls.findIndex((c) => c.name === 'fillRoundedRect');
    // Every line stroke after the block is the dark ink. (The icon set's spark dot ahead of each line is the same cyan as the
    // block, so it is invisible on it by design and is not asserted here.)
    const strokes = calls.slice(blockAt + 1).filter((c) => c.name === 'lineStyle');
    expect(strokes.length).toBeGreaterThan(0);
    expect(strokes.every((c) => c.args[1] === MENU_DROPDOWN_PANEL_FILL)).toBe(true);
    const caps = calls.slice(blockAt + 1).filter((c) => c.name === 'fillStyle' && c.args[0] === MENU_DROPDOWN_PANEL_FILL);
    expect(caps.length).toBeGreaterThan(0);
  });
});
