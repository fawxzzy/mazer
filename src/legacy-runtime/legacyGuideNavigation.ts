/**
 * Guide navigation and list/detail geometry (design batch A part 2, Zac 2026-12-19): the Guide is a LIST of topics; tapping one
 * opens its DETAIL view (a small live preview of the real game art, then the copy); back returns to the list, and back from the
 * list closes the sheet. Pure and Phaser-free so the rules are unit-tested; the painter (legacyGuideGlossaryPainter.ts) owns the
 * module-level selection and the drawing.
 */
import { LEGACY_GUIDE_SHEET_SIZES } from './legacyGuideSheetPlan';

export type LegacyGuideView =
  | { readonly kind: 'list' }
  | { readonly kind: 'detail'; readonly rowId: string };

/** The view for `selectedId`: a selection that is no longer in the model (a first-time row hidden again) falls back to the list. */
export const resolveLegacyGuideView = (rowIds: readonly string[], selectedId: string | null): LegacyGuideView => (
  selectedId !== null && rowIds.includes(selectedId) ? { kind: 'detail', rowId: selectedId } : { kind: 'list' }
);

/** What the back control does: step from a detail view to the list, or close the sheet from the list. */
export const resolveLegacyGuideBack = (view: LegacyGuideView): 'to-list' | 'close' => (
  view.kind === 'detail' ? 'to-list' : 'close'
);

/** List rows: one tap target per topic, >= 44 high (touchTargetMinPx), drawn as the Guide's cyber panel. */
export const LEGACY_GUIDE_LIST_ROW = Object.freeze({
  /** Chevron zone at the right edge of a row (the row says "tap to open"). */
  chevronWidth: 20,
  headingFontSize: 16,
  height: 56,
  /** Left and right padding inside a row. */
  padX: 14,
  /** Gap between rows. */
  gap: 8,
  /** Gap between the heading and the "New" pill. */
  pillGap: 8
});

/** Height of the list's rows block for `count` rows (no trailing gap). */
export const resolveLegacyGuideListHeight = (count: number): number => {
  const n = Math.max(0, Math.floor(count));
  return n === 0 ? 0 : (n * LEGACY_GUIDE_LIST_ROW.height) + ((n - 1) * LEGACY_GUIDE_LIST_ROW.gap);
};

/** Width the heading may use in a list row: badge, gaps, chevron (and the "New" pill when the row has one) come off the row. */
export const resolveLegacyGuideListHeadingWidth = (rowWidth: number, pillWidth: number): number => {
  const r = LEGACY_GUIDE_LIST_ROW;
  const s = LEGACY_GUIDE_SHEET_SIZES;
  const pill = pillWidth > 0 ? pillWidth + r.pillGap : 0;
  return Math.max(1, rowWidth - r.padX - s.badgeSize - s.badgeTextGap - pill - r.chevronWidth - r.padX);
};

/**
 * The detail view's preview stage: a panel holding the topic's real icon painter drawn `scale` times the Guide badge
 * (badge radius 18 -> 40), over a soft accent glow. Nothing in it is a picture: the same painters the board and the list use.
 */
export const LEGACY_GUIDE_DETAIL_STAGE = Object.freeze({
  /** Badge radius the preview is painted at (the list badge is badgeSize / 2 = 18). */
  badgeRadius: 40,
  height: 136,
  /** Glow rings behind the icon: radius as a multiple of badgeRadius, fill alpha. */
  glow: Object.freeze([
    Object.freeze({ alpha: 0.05, radius: 1.62 }),
    Object.freeze({ alpha: 0.07, radius: 1.4 }),
    Object.freeze({ alpha: 0.09, radius: 1.2 })
  ])
});

/** Scale of the preview against the Guide badge (used for guide-local glyphs, drawn into a scaled Graphics). */
export const resolveLegacyGuidePreviewScale = (): number => (
  LEGACY_GUIDE_DETAIL_STAGE.badgeRadius / (LEGACY_GUIDE_SHEET_SIZES.badgeSize / 2)
);

/** The copy panel under the stage. */
export const LEGACY_GUIDE_DETAIL_COPY = Object.freeze({
  /** Gap between the copy and the keyboard line when both show. */
  lineGap: 8,
  pad: 14
});

/** Height of the detail copy panel for `copyLines` copy lines and (Move only, keyboard devices) `keyboardLines` more. */
export const resolveLegacyGuideDetailCopyHeight = (copyLines: number, keyboardLines: number): number => {
  const s = LEGACY_GUIDE_SHEET_SIZES;
  const c = LEGACY_GUIDE_DETAIL_COPY;
  const copy = Math.max(1, Math.floor(copyLines)) * s.copyLineHeight;
  const keys = keyboardLines > 0 ? c.lineGap + (Math.floor(keyboardLines) * s.copyLineHeight) : 0;
  return (c.pad * 2) + copy + keys;
};

/** The chevron's three points for a row whose right edge is `right` and vertical centre `centerY` (a ">" 6 wide, 10 tall). */
export const resolveLegacyGuideChevron = (right: number, centerY: number): ReadonlyArray<{ x: number; y: number }> => {
  const x = right - LEGACY_GUIDE_LIST_ROW.padX - 6;
  return [{ x, y: centerY - 5 }, { x: x + 6, y: centerY }, { x, y: centerY + 5 }];
};
