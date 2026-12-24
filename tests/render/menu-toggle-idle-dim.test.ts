import { describe, expect, it } from 'vitest';
import {
  MENU_TOGGLE_IDLE_AFTER_MS,
  MENU_TOGGLE_IDLE_ALPHA,
  MENU_TOGGLE_IDLE_FADE_MS,
  MENU_TOGGLE_IDLE_STEPS,
  MENU_TOGGLE_REST_ALPHA,
  resolveMenuToggleIdleAlpha
} from '../../src/render/menuToggleIdleDim';

describe('Menu button idle dim (design batch B)', () => {
  it('rests 15% dimmer and halves after 1.75 s, from one constant', () => {
    expect(MENU_TOGGLE_REST_ALPHA).toBe(0.85);
    expect(MENU_TOGGLE_IDLE_ALPHA).toBe(0.5);
    expect(MENU_TOGGLE_IDLE_AFTER_MS).toBe(1750);
  });

  it('holds the rest strength until the idle spell ends', () => {
    expect(resolveMenuToggleIdleAlpha({ nowMs: 1000, lastActivityMs: 1000, reducedMotion: false })).toBe(0.85);
    expect(resolveMenuToggleIdleAlpha({ nowMs: 1000 + MENU_TOGGLE_IDLE_AFTER_MS - 1, lastActivityMs: 1000, reducedMotion: false })).toBe(0.85);
  });

  it('fades to half over the fade window in a few quantised steps, then holds', () => {
    const seen = new Set<number>();
    let previous = MENU_TOGGLE_REST_ALPHA;
    for (let t = 0; t <= MENU_TOGGLE_IDLE_FADE_MS + 200; t += 5) {
      const alpha = resolveMenuToggleIdleAlpha({ nowMs: MENU_TOGGLE_IDLE_AFTER_MS + t, lastActivityMs: 0, reducedMotion: false });
      expect(alpha).toBeLessThanOrEqual(previous);
      previous = alpha;
      seen.add(alpha);
    }
    expect(previous).toBe(MENU_TOGGLE_IDLE_ALPHA);
    expect(seen.size).toBeLessThanOrEqual(MENU_TOGGLE_IDLE_STEPS + 1);
  });

  it('any input restores the rest strength at once', () => {
    const idle = resolveMenuToggleIdleAlpha({ nowMs: 10_000, lastActivityMs: 0, reducedMotion: false });
    expect(idle).toBe(MENU_TOGGLE_IDLE_ALPHA);
    expect(resolveMenuToggleIdleAlpha({ nowMs: 10_000, lastActivityMs: 10_000, reducedMotion: false })).toBe(MENU_TOGGLE_REST_ALPHA);
  });

  it('reduced motion swaps the fade for one step at the same moment', () => {
    expect(resolveMenuToggleIdleAlpha({ nowMs: MENU_TOGGLE_IDLE_AFTER_MS - 1, lastActivityMs: 0, reducedMotion: true })).toBe(0.85);
    expect(resolveMenuToggleIdleAlpha({ nowMs: MENU_TOGGLE_IDLE_AFTER_MS, lastActivityMs: 0, reducedMotion: true })).toBe(0.5);
  });

  it('open or pressed holds the rest strength', () => {
    expect(resolveMenuToggleIdleAlpha({ nowMs: 10_000, lastActivityMs: 0, reducedMotion: false, held: true })).toBe(0.85);
  });
});
