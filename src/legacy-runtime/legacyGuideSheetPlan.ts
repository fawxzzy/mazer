/**
 * Pure geometry for the "How to play" sheet (the Guide), shared by the main
 * menu Settings and the in-game Pause Settings. Same card width, title and
 * scroll rail as legacySettingsSheetPlan.ts so the two sheets read as
 * one family; the content is legacyGuideContent.ts.
 *
 * The scene owns text measurement (Phaser), so this plan takes the measured
 * height of every body item and returns where each one sits, whether the body
 * must scroll, and the fixed footer (`Got it`, 48 high, never scrolls away).
 * Pause (no header control): `Got it` is the Guide's only exit control, so the card gets the whole panel height and is
 * centred in it. Main menu (design batch A part 2, Zac 2026-12-19): the card hangs from the shared sheet shell
 * (legacySheetShell.ts) like Settings, the header Menu button's back arrow is the exit and the `Got it` footer is gone.
 *
 * Sizes are token terms: hit targets from touchTargetMinPx, gaps from the
 * spacing scale, copy at legacy.fontSizePx.body (14). Copy wraps; it never
 * shrinks below 14.
 */
import { designTokens } from '../theme/tokens';
import type { LegacyOverlayPanelLayout } from './legacyUiStandards';
import { LEGACY_GUIDE_TITLE } from './legacyGuideContent';
import { LEGACY_SETTINGS_SIZES, type LegacySettingsRect } from './legacySettingsSheetPlan';
import {
  placeLegacySheetShellCard,
  resolveLegacySheetShellFrame,
  type LegacySheetShellRect
} from './legacySheetShell';

const SPACING = designTokens.spacingPx;
const FONT = designTokens.legacy.fontSizePx;

export const LEGACY_GUIDE_SHEET_SIZES = Object.freeze({
  /** Icon badge box (the badge shape is drawn inside it). */
  badgeSize: 36,
  badgeTextGap: SPACING[3] ?? 16,
  copyFontSize: FONT.body,
  copyLineHeight: 20,
  headingFontSize: FONT.body,
  headingLineHeight: 18,
  /** Primary `Got it` footer button. >= touchTargetMinPx. */
  footerHeight: 48,
  footerGap: SPACING[3] ?? 16,
  itemGap: SPACING[1] ?? 8,
  rowMinHeight: 56,
  rowPaddingY: 10,
  scrollRailOverhang: LEGACY_SETTINGS_SIZES.scrollRailOverhang
});

/** Row height for a guide row whose copy wraps onto `copyLineCount` lines. */
export const resolveLegacyGuideRowHeight = (copyLineCount: number): number => {
  const s = LEGACY_GUIDE_SHEET_SIZES;
  const lines = Math.max(1, Math.floor(copyLineCount));
  return Math.max(
    s.rowMinHeight,
    (s.rowPaddingY * 2) + s.headingLineHeight + (lines * s.copyLineHeight)
  );
};

/** Height of the keyboard line (plain wrapped text, no icon) for `lineCount` lines. */
export const resolveLegacyGuideKeyboardLineHeight = (lineCount: number): number => {
  const s = LEGACY_GUIDE_SHEET_SIZES;
  return (s.rowPaddingY * 2) + (Math.max(1, Math.floor(lineCount)) * s.copyLineHeight);
};

export interface LegacyGuideSheetPlanInput {
  /** Measured height of each body item, top to bottom (rows, then the optional keyboard line). */
  itemHeights: readonly number[];
  height: number;
  safeArea?: { bottom?: number; top?: number };
  width: number;
  /** The header Menu button's frame (the main-menu Guide): the card hangs under it, the back arrow is the exit, no `Got it` footer. */
  headerControl?: LegacySheetShellRect;
  /** The title text: the list shows "How to play", a detail view shows its topic's heading. Default: the Guide title. */
  titleText?: string;
}

export interface LegacyGuideSheetPlan {
  availableHeight: number;
  /** Visible scrollable window inside the card (screen space). */
  bodyViewport: LegacySettingsRect;
  card: LegacySettingsRect;
  cardPadding: number;
  compact: boolean;
  contentHeight: number;
  /** Fixed `Got it` button, inside the card below the body (zero height, and not drawn, when `hasFooter` is false). */
  footer: LegacySettingsRect;
  /** False on the shared sheet shell: the header back arrow is the exit there. */
  hasFooter: boolean;
  /** The shell's back control hit rect (>= 44 x 44) when the sheet hangs from the header, else null. */
  exit: LegacySettingsRect | null;
  /** Item tops in body-content space: screen y = bodyViewport.top + itemTops[i] - scrollOffset. */
  itemTops: readonly number[];
  /** Width available to each item (the full inner width: the rail sits in the card padding). */
  itemWidth: number;
  /** Viewport handed to the scroll-rail metrics (body window widened into the card padding). */
  scrollRailViewport: LegacySettingsRect;
  maxScrollOffset: number;
  panel: LegacyOverlayPanelLayout;
  scrollable: boolean;
  title: { centerX: number; centerY: number; fontSize: number; text: string };
}

const rectOf = (left: number, top: number, width: number, height: number): LegacySettingsRect => ({
  height,
  left,
  top,
  width
});

export const buildLegacyGuideSheetPlan = (input: LegacyGuideSheetPlanInput): LegacyGuideSheetPlan => {
  const g = LEGACY_GUIDE_SHEET_SIZES;
  const s = LEGACY_SETTINGS_SIZES;
  const shell = resolveLegacySheetShellFrame({
    headerControl: input.headerControl,
    height: input.height,
    safeArea: input.safeArea,
    width: input.width
  });
  const { cardLeft, cardPadding, cardWidth, compact, innerWidth, panel, titleHeight } = shell;
  const titleGap = compact ? s.titleGapCompact : s.titleGapRegular;
  const hasFooter = !shell.hangsFromHeader;
  const footerGap = hasFooter ? g.footerGap : 0;
  const footerHeight = hasFooter ? g.footerHeight : 0;

  let cursor = 0;
  const rawTops = input.itemHeights.map((height, index) => {
    cursor += index === 0 ? 0 : g.itemGap;
    const top = cursor;
    cursor += height;
    return top;
  });
  const contentHeight = cursor;

  const availableHeight = shell.availableHeight;
  const chrome = (cardPadding * 2) + titleHeight + titleGap + footerGap + footerHeight;
  const naturalCardHeight = chrome + contentHeight;
  const { height: cardHeight, top: cardTop } = placeLegacySheetShellCard(shell, naturalCardHeight);
  const bodyTop = cardTop + cardPadding + titleHeight + titleGap;
  const bodyHeight = Math.max(0, cardHeight - chrome);
  const scrollable = contentHeight > bodyHeight;

  return {
    availableHeight,
    bodyViewport: rectOf(cardLeft + cardPadding, bodyTop, innerWidth, bodyHeight),
    card: rectOf(cardLeft, cardTop, cardWidth, cardHeight),
    cardPadding,
    compact,
    contentHeight,
    exit: shell.exit,
    footer: rectOf(cardLeft + cardPadding, bodyTop + bodyHeight + footerGap, innerWidth, footerHeight),
    hasFooter,
    itemTops: rawTops,
    itemWidth: innerWidth,
    scrollRailViewport: rectOf(cardLeft + cardPadding, bodyTop, innerWidth + g.scrollRailOverhang, bodyHeight),
    maxScrollOffset: Math.max(0, contentHeight - bodyHeight),
    panel,
    scrollable,
    title: {
      centerX: panel.centerX,
      centerY: cardTop + cardPadding + Math.round(titleHeight / 2),
      fontSize: compact ? s.titleFontSizeCompact : s.titleFontSizeRegular,
      text: input.titleText ?? LEGACY_GUIDE_TITLE
    }
  };
};

/** Viewports every guide plan must hold at (the audit set). */
export const LEGACY_GUIDE_PLAN_VIEWPORTS: ReadonlyArray<{ height: number; width: number }> = Object.freeze([
  { height: 568, width: 320 },
  { height: 844, width: 390 },
  { height: 720, width: 1280 }
]);
