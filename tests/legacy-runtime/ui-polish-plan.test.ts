/**
 * UI polish pass (ui-polish-20261230): each snap resolver returns TODAY's value with the flag off (the shipping game)
 * and the design-token value with it on. Same-class guard: a new snap added to uiPolishPlan.ts gets a row here.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  LEGACY_MENU_DROPDOWN_CLOSE_MS,
  LEGACY_MENU_DROPDOWN_LABEL_FONT_PX,
  LEGACY_MENU_DROPDOWN_OPEN_MS,
  resolveLegacyMenuDropdownLinearProgress,
  resolveLegacyMenuDropdownProgress,
  setLegacyMenuDropdownOpen
} from '../../src/legacy-runtime/legacyMenuDropdown';
import { MAZER_IDLE_PREFETCH_START_DELAY_MS } from '../../src/boot/lazyChunkPrefetch';
import { designTokens } from '../../src/theme/tokens';
import {
  LEGACY_DROPDOWN_CLOSE_MS_TODAY,
  LEGACY_DROPDOWN_OPEN_MS_TODAY,
  LEGACY_PREFETCH_START_DELAY_MS_TODAY,
  UI_POLISH_PREFETCH_FIRST_IDS,
  resolvePolishDropdownDimLayerAlpha,
  resolvePolishDropdownDurationMs,
  resolvePolishDropdownLabelFontPx,
  resolvePolishOverlayTitleFontPx,
  resolvePolishPrefetchOrder,
  resolvePolishPrefetchStartDelayMs,
  resolvePolishSheetExitMs
} from '../../src/ui/polish/uiPolishPlan';
import { POLISH_LEAVING_ATTRIBUTE, removePolishSheet } from '../../src/ui/polish/polishSheetExit';

const COMPACT = 420;

describe('UI polish plan: flag off is today, flag on is the token scale', () => {
  test('canvas sheet title: 24 / 28 / 34 by width today; 28 everywhere with polish; auth keeps 48', () => {
    for (const [width, today] of [[320, 24], [390, 24], [430, 28], [1280, 34]] as const) {
      expect(resolvePolishOverlayTitleFontPx({ auth: false, compactBreakpoint: COMPACT, width }, false)).toBe(today);
      expect(resolvePolishOverlayTitleFontPx({ auth: false, compactBreakpoint: COMPACT, width }, true)).toBe(28);
    }
    expect(resolvePolishOverlayTitleFontPx({ auth: true, compactBreakpoint: COMPACT, width: 390 }, false)).toBe(48);
    expect(resolvePolishOverlayTitleFontPx({ auth: true, compactBreakpoint: COMPACT, width: 390 }, true)).toBe(48);
  });

  test('dropdown timing: 180 / 140 today (the shipped constants); base 200 / fast 120 with polish', () => {
    expect(LEGACY_DROPDOWN_OPEN_MS_TODAY).toBe(LEGACY_MENU_DROPDOWN_OPEN_MS);
    expect(LEGACY_DROPDOWN_CLOSE_MS_TODAY).toBe(LEGACY_MENU_DROPDOWN_CLOSE_MS);
    expect(resolvePolishDropdownDurationMs(true, false)).toBe(180);
    expect(resolvePolishDropdownDurationMs(false, false)).toBe(140);
    expect(resolvePolishDropdownDurationMs(true, true)).toBe(designTokens.motion.durationMs.base);
    expect(resolvePolishDropdownDurationMs(false, true)).toBe(designTokens.motion.durationMs.fast);
  });

  test('dropdown progress: the default (no polish argument) is byte-for-byte today', () => {
    const closed = { changedAt: Number.NEGATIVE_INFINITY, fromProgress: 0, open: false };
    const open = setLegacyMenuDropdownOpen(closed, true, 1000, false);
    expect(open).toEqual(setLegacyMenuDropdownOpen(closed, true, 1000, false, false, false));
    for (const t of [0, 45, 90, 179, 180, 200]) {
      expect(resolveLegacyMenuDropdownLinearProgress(open, 1000 + t, false)).toBe(Math.min(1, t / LEGACY_MENU_DROPDOWN_OPEN_MS));
      expect(resolveLegacyMenuDropdownProgress(open, 1000 + t, false, false)).toBe(resolveLegacyMenuDropdownProgress(open, 1000 + t, false));
    }
    expect(resolveLegacyMenuDropdownLinearProgress(open, 1100, false, true)).toBeCloseTo(0.5, 6);
    expect(resolveLegacyMenuDropdownLinearProgress(open, 1200, false, true)).toBe(1);
    expect(resolveLegacyMenuDropdownLinearProgress(open, 1100, true, true)).toBe(1);
  });

  test('dropdown row label: 15 today, 16 (the same-role row label) with polish', () => {
    expect(resolvePolishDropdownLabelFontPx(LEGACY_MENU_DROPDOWN_LABEL_FONT_PX, false)).toBe(15);
    expect(resolvePolishDropdownLabelFontPx(LEGACY_MENU_DROPDOWN_LABEL_FONT_PX, true)).toBe(16);
  });

  test('in-game Menu dim: full strength today; follows the open progress with polish', () => {
    expect(resolvePolishDropdownDimLayerAlpha(0, false)).toBe(1);
    expect(resolvePolishDropdownDimLayerAlpha(0.3, false)).toBe(1);
    expect(resolvePolishDropdownDimLayerAlpha(0, true)).toBe(0);
    expect(resolvePolishDropdownDimLayerAlpha(0.3, true)).toBe(0.3);
    expect(resolvePolishDropdownDimLayerAlpha(2, true)).toBe(1);
    expect(resolvePolishDropdownDimLayerAlpha(Number.NaN, true)).toBe(1);
  });

  test('sheet exit: none today or under reduced motion; the fast step with polish', () => {
    expect(resolvePolishSheetExitMs(false, false)).toBe(0);
    expect(resolvePolishSheetExitMs(true, true)).toBe(0);
    expect(resolvePolishSheetExitMs(true, false)).toBe(designTokens.motion.durationMs.fast);
  });

  test('chunk warm-up: today\'s delay and order off; 600 ms and first-tap chunks first on, nothing added or dropped', () => {
    expect(LEGACY_PREFETCH_START_DELAY_MS_TODAY).toBe(MAZER_IDLE_PREFETCH_START_DELAY_MS);
    expect(resolvePolishPrefetchStartDelayMs(false)).toBe(MAZER_IDLE_PREFETCH_START_DELAY_MS);
    expect(resolvePolishPrefetchStartDelayMs(true)).toBe(600);
    const chunks = ['help', 'notice', 'feedback', 'mail', 'mail-catalog', 'mode-select', 'share-card'].map((id) => ({ id }));
    expect(resolvePolishPrefetchOrder(chunks, false)).toBe(chunks);
    const on = resolvePolishPrefetchOrder(chunks, true).map((c) => c.id);
    expect(on.slice(0, UI_POLISH_PREFETCH_FIRST_IDS.length)).toEqual([...UI_POLISH_PREFETCH_FIRST_IDS]);
    expect([...on].sort()).toEqual(chunks.map((c) => c.id).sort());
    expect(on.slice(UI_POLISH_PREFETCH_FIRST_IDS.length)).toEqual(['notice', 'feedback', 'share-card']);
  });
});

describe('UI polish sheet exit helper', () => {
  const fakeRoot = (polish: boolean, reduced = false) => {
    const calls: string[] = [];
    const timers: { fn: () => void; ms: number }[] = [];
    const attrs = new Map<string, string>();
    const rootAttrs = new Map<string, string>(polish ? [['data-mazer-polish', 'on']] : []);
    const view = {
      document: null,
      matchMedia: () => ({ matches: false }),
      setTimeout: (fn: () => void, ms: number) => { timers.push({ fn, ms }); return 1; }
    };
    const doc = {
      defaultView: view,
      documentElement: {
        getAttribute: (name: string) => (name === 'data-mazer-motion' ? (reduced ? 'reduced' : 'full') : (rootAttrs.get(name) ?? null)),
        dataset: { mazerMotion: reduced ? 'reduced' : 'full' }
      }
    };
    (view as { document: unknown }).document = doc;
    const root = {
      inert: false,
      isConnected: true,
      ownerDocument: doc,
      remove: () => { calls.push('remove'); },
      setAttribute: (name: string, value: string) => { attrs.set(name, value); }
    };
    return { attrs, calls, root: root as unknown as HTMLElement, timers };
  };

  test('flag off: beforeRemove then remove, at once (today\'s order)', () => {
    const f = fakeRoot(false);
    removePolishSheet(f.root, () => f.calls.push('destroy'));
    expect(f.calls).toEqual(['destroy', 'remove']);
    expect(f.timers).toEqual([]);
    expect(f.attrs.size).toBe(0);
  });

  test('flag on: marked leaving and inert, removed after the fast step', () => {
    const f = fakeRoot(true);
    removePolishSheet(f.root, () => f.calls.push('destroy'));
    expect(f.calls).toEqual([]);
    expect(f.attrs.get(POLISH_LEAVING_ATTRIBUTE)).toBe('true');
    expect((f.root as unknown as { inert: boolean }).inert).toBe(true);
    expect(f.timers.map((t) => t.ms)).toEqual([designTokens.motion.durationMs.fast]);
    f.timers[0].fn();
    expect(f.calls).toEqual(['destroy', 'remove']);
  });

  test('the mode selector leaves at once: a fade-out over the game build lengthened the Endless tap frame (WebKit A/B 2026-12-31)', () => {
    const mount = readFileSync('src/ui/modeSelect/modeSelectMount.ts', 'utf8');
    expect(mount).not.toContain('removePolishSheet');
    expect(mount).toContain('layer.remove();');
  });
});
