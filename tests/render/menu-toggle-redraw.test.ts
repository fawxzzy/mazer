import { describe, expect, test, vi } from 'vitest';
import type Phaser from 'phaser';
import { LegacyMenuDropdownController, type MenuDropdownHost } from '../../src/render/menuDropdownButtons';
import { buildLegacyMenuRows, type LegacyMainMenuRowId } from '../../src/legacy-runtime/legacyMenuRows';
import { buildMenuQuickInput } from '../../src/render/menuQuickButtonInput';
import { MENU_TOGGLE_RING_STEPS, resolveMenuToggleRingPhase } from '../../src/render/menuToggleArt';

// Cost pin for the Menu Beacon (reviewer P3, #835): the ring is the only thing that animates, and it must cost about
// MENU_TOGGLE_RING_STEPS Graphics redraws per header loop while closed and NOTHING while open. Counts real `clear()` calls
// on the toggle's Graphics through the real controller, not source text.
const LOOP_MS = 2400;

const fake = (): Record<string, unknown> => {
  const target: Record<string, unknown> = {};
  const proxy: Record<string, unknown> = new Proxy(target, {
    get(obj, prop) {
      if (typeof prop === 'symbol' || prop in obj) {
        return obj[prop as string];
      }
      if (prop === 'on') {
        return () => proxy;
      }
      if (['input', 'texture'].includes(prop)) {
        return undefined;
      }
      if (['x', 'y', 'width', 'height'].includes(prop)) {
        return 0;
      }
      return () => proxy;
    }
  });
  return proxy;
};

const setup = () => {
  let realNow = 1000;
  const counter = { clears: 0 };
  const countingGraphics = (): Record<string, unknown> => {
    const proxy: Record<string, unknown> = new Proxy({}, {
      get(_obj, prop) {
        if (typeof prop === 'symbol') {
          return undefined;
        }
        if (prop === 'clear') {
          return () => { counter.clears += 1; return proxy; };
        }
        if (['x', 'y', 'width', 'height'].includes(prop)) {
          return 0;
        }
        return () => proxy;
      }
    });
    return proxy;
  };
  const add = { graphics: countingGraphics, image: fake, rectangle: fake, text: fake };
  const host: MenuDropdownHost<LegacyMainMenuRowId> = {
    ringPhase: (time) => resolveMenuToggleRingPhase(time, false, LOOP_MS),
    drawIcon: vi.fn(),
    fontFamily: 'test',
    keepOpenOnSelect: () => true,
    now: () => realNow,
    placeIcon: vi.fn(),
    prepareText: vi.fn(),
    reducedMotion: () => false,
    requestRebuild: vi.fn(),
    scene: { add, textures: { exists: () => false } } as unknown as Phaser.Scene,
    select: vi.fn(),
    textureKey: () => null
  };
  const controller = new LegacyMenuDropdownController<LegacyMainMenuRowId>(host);
  const build = () => controller.buildButtons({
    items: buildLegacyMenuRows('main', { helpAvailable: true, profileAvailable: true, soundEnabled: true }),
    quick: buildMenuQuickInput<LegacyMainMenuRowId>({ soundEnabled: true }),
    toggleFrame: { height: 36, left: 342, top: 22, width: 36 },
    toggleHit: { bottom: 62, centerX: 360, centerY: 40, height: 44, left: 338, right: 382, top: 18, width: 44 },
    viewport: { height: 844, width: 390 }
  });
  return { build, controller, counter, setNow: (value: number) => { realNow = value; } };
};

describe('Menu Beacon redraw cost', () => {
  test('closed: one header loop redraws the toggle about MENU_TOGGLE_RING_STEPS times, not every frame', () => {
    const { build, counter } = setup();
    const toggle = build()[0]!;
    toggle.updateFrame?.(0);
    const before = counter.clears;
    let frames = 0;
    for (let time = 0; time < LOOP_MS; time += 16) {
      toggle.updateFrame?.(time);
      frames += 1;
    }
    const redraws = counter.clears - before;
    expect(frames).toBeGreaterThan(100);
    expect(redraws).toBeGreaterThan(0);
    expect(redraws).toBeLessThanOrEqual(MENU_TOGGLE_RING_STEPS + 1);
  });

  test('open and settled: the held ring phase means zero redraws over a whole loop', () => {
    const { build, controller, counter, setNow } = setup();
    const toggle = build()[0]!;
    controller.open();
    setNow(1000 + 5000);
    toggle.updateFrame?.(0);
    toggle.updateFrame?.(16);
    const before = counter.clears;
    for (let time = 32; time < LOOP_MS; time += 16) {
      toggle.updateFrame?.(time);
    }
    expect(counter.clears - before).toBe(0);
  });
});
