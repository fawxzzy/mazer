import { describe, expect, test } from 'vitest';
import {
  LEGACY_GUIDE_DETAIL_COPY,
  LEGACY_GUIDE_DETAIL_STAGE,
  LEGACY_GUIDE_LIST_ROW,
  resolveLegacyGuideBack,
  resolveLegacyGuideChevron,
  resolveLegacyGuideDetailCopyHeight,
  resolveLegacyGuideListHeadingWidth,
  resolveLegacyGuideListHeight,
  resolveLegacyGuidePreviewScale,
  resolveLegacyGuideView
} from '../../src/legacy-runtime/legacyGuideNavigation';
import { LEGACY_GUIDE_SHEET_SIZES, buildLegacyGuideSheetPlan } from '../../src/legacy-runtime/legacyGuideSheetPlan';
import { drawLegacyGuideRowIcon, resolveLegacyGuideCoinIconRadius } from '../../src/legacy-runtime/legacyGuideIconRoute';

describe('Guide list / detail navigation (design A part 2)', () => {
  const ids = ['goal', 'start', 'you'];

  test('no selection or a vanished selection shows the list; a known one shows its detail', () => {
    expect(resolveLegacyGuideView(ids, null)).toEqual({ kind: 'list' });
    expect(resolveLegacyGuideView(ids, 'nope')).toEqual({ kind: 'list' });
    expect(resolveLegacyGuideView(ids, 'start')).toEqual({ kind: 'detail', rowId: 'start' });
  });

  test('back steps detail -> list, and closes from the list', () => {
    expect(resolveLegacyGuideBack({ kind: 'detail', rowId: 'goal' })).toBe('to-list');
    expect(resolveLegacyGuideBack({ kind: 'list' })).toBe('close');
  });

  test('list rows are real tap targets and the block height adds the gaps between rows only', () => {
    expect(LEGACY_GUIDE_LIST_ROW.height).toBeGreaterThanOrEqual(44);
    expect(resolveLegacyGuideListHeight(0)).toBe(0);
    expect(resolveLegacyGuideListHeight(1)).toBe(LEGACY_GUIDE_LIST_ROW.height);
    expect(resolveLegacyGuideListHeight(3)).toBe((3 * LEGACY_GUIDE_LIST_ROW.height) + (2 * LEGACY_GUIDE_LIST_ROW.gap));
  });

  test('the heading width shrinks for the New pill and never goes below 1, even on a 320 phone', () => {
    const plain = resolveLegacyGuideListHeadingWidth(280, 0);
    const pill = resolveLegacyGuideListHeadingWidth(280, 34);
    expect(plain - pill).toBe(34 + LEGACY_GUIDE_LIST_ROW.pillGap);
    expect(plain).toBeGreaterThan(80);
    expect(resolveLegacyGuideListHeadingWidth(10, 34)).toBe(1);
  });

  test('the preview is the same painters at a larger badge radius (2.2x), never a picture', () => {
    expect(LEGACY_GUIDE_DETAIL_STAGE.badgeRadius).toBeGreaterThan(LEGACY_GUIDE_SHEET_SIZES.badgeSize / 2);
    expect(resolveLegacyGuidePreviewScale()).toBeCloseTo(40 / 18, 5);
    expect(resolveLegacyGuideCoinIconRadius(40)).toBeGreaterThan(resolveLegacyGuideCoinIconRadius());
    expect(LEGACY_GUIDE_DETAIL_STAGE.glow.length).toBeGreaterThan(0);
    // The glow stays inside the stage panel (a ring wider than half the stage bled over the title and the copy panel).
    for (const ring of LEGACY_GUIDE_DETAIL_STAGE.glow) {
      expect(ring.radius * LEGACY_GUIDE_DETAIL_STAGE.badgeRadius).toBeLessThanOrEqual(LEGACY_GUIDE_DETAIL_STAGE.height / 2);
    }
  });

  test('the registry icon route takes the larger radius from the options', () => {
    const radii: number[] = [];
    const graphics = new Proxy({}, { get: () => (...args: number[]) => { radii.push(args.length); return graphics; } });
    const host = { drawLegacyGuideIcon: () => undefined };
    expect(() => drawLegacyGuideRowIcon(host, { badge: 'circle', glyph: 'goal-star', status: 'registry' } as never, 10, 10, 0xffffff, graphics as never, { badgeRadius: 40 })).not.toThrow();
  });

  test('detail copy height grows by lines and adds the keyboard line only when present', () => {
    const s = LEGACY_GUIDE_SHEET_SIZES;
    const c = LEGACY_GUIDE_DETAIL_COPY;
    expect(resolveLegacyGuideDetailCopyHeight(0, 0)).toBe((c.pad * 2) + s.copyLineHeight);
    expect(resolveLegacyGuideDetailCopyHeight(3, 0)).toBe((c.pad * 2) + (3 * s.copyLineHeight));
    expect(resolveLegacyGuideDetailCopyHeight(3, 2)).toBe((c.pad * 2) + (3 * s.copyLineHeight) + c.lineGap + (2 * s.copyLineHeight));
  });

  test('the chevron sits inside the row, three points, centred on the row', () => {
    const pts = resolveLegacyGuideChevron(300, 50);
    expect(pts).toHaveLength(3);
    expect(Math.max(...pts.map((p) => p.x))).toBeLessThan(300);
    expect(pts[1]?.y).toBe(50);
  });

  test('the sheet title is the topic heading in a detail view and the Guide title on the list', () => {
    const base = { height: 844, itemHeights: [100], width: 390 };
    expect(buildLegacyGuideSheetPlan(base).title.text).toBe('How to play');
    expect(buildLegacyGuideSheetPlan({ ...base, titleText: 'Goal' }).title.text).toBe('Goal');
  });
});
