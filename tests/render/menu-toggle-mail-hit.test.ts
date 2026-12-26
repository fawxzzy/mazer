import { describe, expect, test, vi } from 'vitest';
import type Phaser from 'phaser';
import { LegacyMenuDropdownController, type MenuDropdownHost } from '../../src/render/menuDropdownButtons';
import { buildLegacyMenuRows, type LegacyMainMenuRowId } from '../../src/legacy-runtime/legacyMenuRows';
import { buildMenuQuickInput } from '../../src/render/menuQuickButtonInput';
import { MAIL_SYMBOL_LEFT_EXTENT_PX, resolveMailSymbolPlan } from '../../src/render/mailArt';
import { MENU_TOGGLE_PLATE_PX } from '../../src/render/menuToggleArt';

// The unread Mail envelope sits LEFT of the Menu Beacon, inside the front door's 28 px no-start margin. A tap on it must open
// the Menu, so the toggle's hit zone has to cover it; an uncovered tap there does nothing (or, at its far edge, starts a run).
const TOGGLE_HIT = { bottom: 62, centerX: 360, centerY: 40, height: 44, left: 338, right: 382, top: 18, width: 44 };
const TOGGLE_FRAME = { height: 36, left: 342, top: 22, width: 36 };

const fake = (): Record<string, unknown> => {
  const proxy: Record<string, unknown> = new Proxy({}, {
    get(_obj, prop) {
      if (typeof prop === 'symbol') {
        return undefined;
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

const firstHitRect = (mailSymbol: boolean, options: { readonly mailGapExtraPx?: number; readonly open?: boolean; readonly updateBadge?: boolean } = {}) => {
  const rectangle = vi.fn(() => fake());
  const add = { graphics: fake, image: fake, rectangle, text: fake };
  const host: MenuDropdownHost<LegacyMainMenuRowId> = {
    drawIcon: vi.fn(),
    fontFamily: 'test',
    keepOpenOnSelect: () => true,
    now: () => 1000,
    placeIcon: vi.fn(),
    prepareText: vi.fn(),
    reducedMotion: () => false,
    requestRebuild: vi.fn(),
    ringPhase: () => 0,
    scene: { add, textures: { exists: () => false } } as unknown as Phaser.Scene,
    select: vi.fn(),
    textureKey: () => null
  };
  const controller = new LegacyMenuDropdownController<LegacyMainMenuRowId>(host);
  if (options.open === true) {
    controller.open();
  }
  controller.buildButtons({
    items: buildLegacyMenuRows('main', { helpAvailable: true, profileAvailable: true, soundEnabled: true }),
    quick: buildMenuQuickInput<LegacyMainMenuRowId>({ soundEnabled: true }),
    toggle: { mailGapExtraPx: options.mailGapExtraPx, mailSymbol, updateBadge: options.updateBadge === true },
    toggleFrame: TOGGLE_FRAME,
    toggleHit: TOGGLE_HIT,
    viewport: { height: 844, width: 390 }
  });
  const [x, y, width, height] = rectangle.mock.calls[0] as unknown as [number, number, number, number];
  return { height, left: x - (width / 2), right: x + (width / 2), top: y - (height / 2), width };
};

describe('the Mail envelope is part of the Menu tap target', () => {
  const centerX = TOGGLE_FRAME.left + (TOGGLE_FRAME.width / 2);
  const centerY = TOGGLE_FRAME.top + (TOGGLE_FRAME.height / 2);
  const envelope = resolveMailSymbolPlan({ centerX, centerY, openProgress: 0, panelOpen: false, plateSize: MENU_TOGGLE_PLATE_PX, size: 36 });

  test('with the envelope showing, the zone reaches past its left ink and still ends where the toggle zone ends', () => {
    const hit = firstHitRect(true);
    expect(hit.left).toBeLessThanOrEqual(envelope.x - MAIL_SYMBOL_LEFT_EXTENT_PX);
    expect(envelope.x).toBeGreaterThan(hit.left);
    expect(envelope.x).toBeLessThan(hit.right);
    expect(hit.right).toBe(TOGGLE_HIT.right);
    expect(hit.top).toBe(TOGGLE_HIT.top);
    expect(hit.height).toBe(TOGGLE_HIT.height);
  });

  test('without the envelope the zone is exactly the toggle zone', () => {
    const hit = firstHitRect(false);
    expect(hit.left).toBe(TOGGLE_HIT.left);
    expect(hit.right).toBe(TOGGLE_HIT.right);
  });

  test('while the Menu is open the envelope is hidden, so the zone is the toggle zone again (the X must not grow a dead strip)', () => {
    const hit = firstHitRect(true, { open: true });
    expect(hit.left).toBe(TOGGLE_HIT.left);
    expect(hit.right).toBe(TOGGLE_HIT.right);
  });

  test('the gold Update-ready ring does not change the zone: envelope plus ring covers the same strip as the envelope alone', () => {
    const both = firstHitRect(true, { updateBadge: true });
    const mailOnly = firstHitRect(true);
    expect(both.left).toBe(mailOnly.left);
    expect(both.right).toBe(mailOnly.right);
    expect(firstHitRect(false, { updateBadge: true }).left).toBe(TOGGLE_HIT.left);
  });

  test('look flag lookMailGap: the extra gap moves the envelope and the zone left by exactly that much, and never the right edge', () => {
    const today = firstHitRect(true);
    for (const extra of [4, 8, 12]) {
      const moved = firstHitRect(true, { mailGapExtraPx: extra });
      expect(moved.left).toBe(today.left - extra);
      expect(moved.right).toBe(today.right);
      const plan = resolveMailSymbolPlan({ centerX, centerY, extraGapPx: extra, openProgress: 0, panelOpen: false, plateSize: MENU_TOGGLE_PLATE_PX, size: 36 });
      expect(plan.x).toBe(envelope.x - extra);
      expect(moved.left).toBeLessThanOrEqual(plan.x - MAIL_SYMBOL_LEFT_EXTENT_PX);
    }
    expect(firstHitRect(true, { mailGapExtraPx: 0 }).left).toBe(today.left);
    expect(firstHitRect(false, { mailGapExtraPx: 12 }).left).toBe(TOGGLE_HIT.left);
  });
});
