import { describe, expect, it } from 'vitest';
import {
  LEGACY_SHEET_SHELL_SIZES,
  placeLegacySheetShellCard,
  resolveLegacySheetShellCssVars,
  resolveLegacySheetShellFrame
} from '../../src/legacy-runtime/legacySheetShell';
import { buildLegacyLeaderboardOverlayPlan } from '../../src/legacy-runtime/legacyLeaderboardOverlayPlan';
import { buildLegacyLeaderboardViewModel } from '../../src/legacy-runtime/legacyLeaderboardView';
import { buildLegacySettingsSheetPlan } from '../../src/legacy-runtime/legacySettingsSheetPlan';
import { resolveSheetBackArrowGeometry } from '../../src/render/sheetBackControl';

const HEADER = { height: 36, left: 338, top: 14, width: 36 };
const VIEWPORTS = [{ height: 844, width: 390 }, { height: 568, width: 320 }, { height: 720, width: 1280 }];

describe('shared sheet shell (design batch A)', () => {
  it('grows the header control into a >= 44 px exit and hangs the card under it', () => {
    for (const viewport of VIEWPORTS) {
      const frame = resolveLegacySheetShellFrame({ ...viewport, headerControl: HEADER });
      expect(frame.exit).not.toBeNull();
      expect(frame.exit!.width).toBeGreaterThanOrEqual(LEGACY_SHEET_SHELL_SIZES.exitMinHit);
      expect(frame.exit!.height).toBeGreaterThanOrEqual(LEGACY_SHEET_SHELL_SIZES.exitMinHit);
      expect(frame.areaTop).toBeGreaterThanOrEqual(HEADER.top + HEADER.height + LEGACY_SHEET_SHELL_SIZES.headerGap);
      const card = placeLegacySheetShellCard(frame, 10_000);
      expect(card.top).toBe(frame.areaTop);
      expect(card.top + card.height).toBeLessThanOrEqual(frame.panel.top + frame.panel.height);
      expect(frame.cardLeft + frame.cardWidth).toBeLessThanOrEqual(viewport.width);
    }
  });

  it('centres the card when there is no header control', () => {
    const frame = resolveLegacySheetShellFrame({ height: 844, width: 390 });
    expect(frame.exit).toBeNull();
    const card = placeLegacySheetShellCard(frame, 200);
    expect(card.top).toBe(Math.round(frame.areaTop + ((frame.availableHeight - 200) / 2)));
  });

  it('is the frame the Leaderboard plan uses (same card left, width and top)', () => {
    const view = buildLegacyLeaderboardViewModel({ phase: 'loading' } as never);
    for (const viewport of VIEWPORTS) {
      const frame = resolveLegacySheetShellFrame({ ...viewport, headerControl: HEADER });
      const plan = buildLegacyLeaderboardOverlayPlan(view, viewport.width, viewport.height, {}, { headerControl: HEADER });
      expect(plan.card.left).toBe(frame.cardLeft);
      expect(plan.card.width).toBe(frame.cardWidth);
      expect(plan.card.top).toBe(frame.areaTop);
      expect(plan.exit).toEqual(frame.exit);
    }
  });

  it('Settings (menu) hangs from the same frame, swaps Back to menu for the back arrow; pause keeps Resume', () => {
    for (const viewport of VIEWPORTS) {
      const frame = resolveLegacySheetShellFrame({ ...viewport, headerControl: HEADER });
      const plan = buildLegacySettingsSheetPlan({ ...viewport, context: 'menu', headerControl: HEADER, signedIn: true });
      expect(plan.card.left).toBe(frame.cardLeft);
      expect(plan.card.width).toBe(frame.cardWidth);
      expect(plan.card.top).toBe(frame.areaTop);
      expect(plan.exit).toEqual(frame.exit);
      expect(plan.items.map((item) => item.model.id)).not.toContain('back-to-menu');
    }
    const legacy = buildLegacySettingsSheetPlan({ context: 'menu', height: 844, signedIn: true, width: 390 });
    expect(legacy.exit).toBeNull();
    expect(legacy.items[0]?.model.id).toBe('back-to-menu');
    const pause = buildLegacySettingsSheetPlan({ context: 'pause', headerControl: HEADER, height: 844, width: 390 });
    expect(pause.items.map((item) => item.model.id)).toContain('resume');
  });

  it('draws the back arrow as a shaft plus two wings meeting at a tip left of centre', () => {
    const arrow = resolveSheetBackArrowGeometry(100, 50, 36);
    expect(arrow.segments).toHaveLength(3);
    const tips = arrow.segments.map((segment) => [segment.x1, segment.y1]);
    expect(new Set(tips.map((tip) => tip.join(',')))).toEqual(new Set(['92.08,50']));
    expect(arrow.segments[0]!.x2).toBeGreaterThan(100);
    expect(arrow.lineWidth).toBeGreaterThanOrEqual(2);
  });

  it('hands the DOM sheets the same frame as css px variables', () => {
    const frame = resolveLegacySheetShellFrame({ height: 844, width: 390, headerControl: HEADER });
    const vars = resolveLegacySheetShellCssVars(frame);
    expect(vars['--mazer-sheet-left']).toBe(`${frame.cardLeft}px`);
    expect(vars['--mazer-sheet-width']).toBe(`${frame.cardWidth}px`);
    expect(vars['--mazer-sheet-top']).toBe(`${frame.areaTop}px`);
    expect(vars['--mazer-sheet-exit-size']).toBe(`${Math.max(frame.exit!.width, frame.exit!.height)}px`);
  });
});
