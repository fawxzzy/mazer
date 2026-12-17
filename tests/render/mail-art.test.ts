import { describe, expect, it } from 'vitest';
import { MAIL_PULSE_MS, resolveMailSymbolPlan } from '../../src/render/mailArt';

const base = { centerX: 100, centerY: 50, openProgress: 0, panelOpen: false, size: 40 };

describe('mail symbol plan', () => {
  it('sits top right, and moves to the top left when the Update-ready ring holds the right', () => {
    const right = resolveMailSymbolPlan(base);
    const left = resolveMailSymbolPlan({ ...base, side: 'left' });
    expect(right.visible).toBe(true);
    expect(right.x).toBeGreaterThan(100);
    expect(left.x).toBeLessThan(100);
    expect(left.y).toBe(right.y);
    expect(right.y).toBeLessThan(50);
  });

  it('hides while the panel is open and fades with the open progress', () => {
    expect(resolveMailSymbolPlan({ ...base, panelOpen: true }).visible).toBe(false);
    expect(resolveMailSymbolPlan({ ...base, openProgress: 0.5 }).alpha).toBeCloseTo(0.5);
    expect(resolveMailSymbolPlan({ ...base, openProgress: 1 }).visible).toBe(false);
  });

  it('pulses once: a 0..1 progress inside the window, none outside or when not asked', () => {
    expect(resolveMailSymbolPlan(base).pulse).toBeNull();
    expect(resolveMailSymbolPlan({ ...base, pulseElapsedMs: null }).pulse).toBeNull();
    expect(resolveMailSymbolPlan({ ...base, pulseElapsedMs: MAIL_PULSE_MS / 2 }).pulse).toBeCloseTo(0.5);
    expect(resolveMailSymbolPlan({ ...base, pulseElapsedMs: MAIL_PULSE_MS + 1 }).pulse).toBeNull();
  });
});

describe('Mail symbol beside the Menu Beacon (no overlap)', () => {
  // The unread dot is the envelope's rightmost ink: it reaches 7.5 + 4.2 px right of the envelope centre.
  const DOT_RIGHT_PX = 7.5 + 4.2;

  it('the envelope and its unread dot clear the block AND the whole reach of its ring, whichever side is asked for', async () => {
    const { MENU_TOGGLE_PLATE_PX, MENU_TOGGLE_RING_GROW_PX, MENU_TOGGLE_RING_REACH_PX } = await import('../../src/render/menuToggleArt');
    const centerX = 352;
    const centerY = 38;
    // The ring's stroke is 2 px wide, so its outer edge at the far end of the sweep is grow + 1 px past the block.
    expect(MENU_TOGGLE_RING_REACH_PX).toBe(MENU_TOGGLE_RING_GROW_PX + 1);
    const ringLeft = centerX - (MENU_TOGGLE_PLATE_PX / 2) - MENU_TOGGLE_RING_REACH_PX;
    for (const side of [undefined, 'right', 'left'] as const) {
      const plan = resolveMailSymbolPlan({ centerX, centerY, size: 48, panelOpen: false, openProgress: 0, side, plateSize: MENU_TOGGLE_PLATE_PX });
      expect(plan.x + DOT_RIGHT_PX).toBeLessThanOrEqual(ringLeft);
      expect(plan.y).toBe(centerY);
    }
  });

  it.each([320, 375, 390])('at %i px wide the envelope stays on screen and keeps a gap to the ring', async (width) => {
    const { MENU_TOGGLE_PLATE_PX, MENU_TOGGLE_RING_REACH_PX } = await import('../../src/render/menuToggleArt');
    const { MAIL_SYMBOL_LEFT_EXTENT_PX } = await import('../../src/render/mailArt');
    const centerX = width - 14 - 24;
    const plan = resolveMailSymbolPlan({ centerX, centerY: 38, size: 48, panelOpen: false, openProgress: 0, plateSize: MENU_TOGGLE_PLATE_PX });
    const ringLeft = centerX - (MENU_TOGGLE_PLATE_PX / 2) - MENU_TOGGLE_RING_REACH_PX;
    expect(ringLeft - (plan.x + DOT_RIGHT_PX)).toBeGreaterThanOrEqual(1);
    expect(plan.x - MAIL_SYMBOL_LEFT_EXTENT_PX).toBeGreaterThanOrEqual(0);
  });
});
