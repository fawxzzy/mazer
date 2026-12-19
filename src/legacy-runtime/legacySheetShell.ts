/**
 * The shared sheet shell (design batch A, Zac 2026-12-19): the one frame every menu sheet hangs in. The Leaderboard
 * (layout C "Menu X", #870) introduced it; Settings, the Guide and Help now use the same frame instead of their own copy.
 *
 *   header control      the header Menu button's frame turns into the sheet's exit: an X (close) on the Leaderboard,
 *                       a back arrow (back) on a sheet opened from the Menu dropdown. `exit` is its hit rect (>= 44 x 44).
 *   card                hangs `headerGap` px under the header row (the exit stays in reach), never taller than the space
 *                       under it; with no header control (pure tests) it is centred in the panel like before.
 *     title             the shared title slot (createOverlayTitle)
 *     body              the sheet's own content
 *
 * Pure (no Phaser, no DOM): the canvas sheets read it through their plans, the DOM Help sheet through CSS variables
 * (`resolveLegacySheetShellCssVars`), so the two kinds of sheet cannot drift apart.
 */
import { LEGACY_SETTINGS_SIZES } from './legacySettingsSheetPlan';
import {
  LEGACY_UI_COMPACT_BREAKPOINT,
  resolveLegacyOverlayPanelLayout,
  type LegacyOverlayPanelLayout
} from './legacyUiStandards';

export interface LegacySheetShellRect {
  height: number;
  left: number;
  top: number;
  width: number;
}

/** What the header control shows while a sheet is open. */
export type LegacySheetShellExitKind = 'close' | 'back';

export const LEGACY_SHEET_SHELL_SIZES = Object.freeze({
  /** Gap between the header control and the card. */
  headerGap: 10,
  /** The exit's hit rect is never smaller than this. */
  exitMinHit: 44,
  /** Card width cap: compact (< LEGACY_UI_COMPACT_BREAKPOINT) and regular. */
  cardMaxWidthCompact: 360,
  cardMaxWidthRegular: 400,
  /** Side room the card keeps inside the panel: compact and regular. */
  cardSideRoomCompact: 16,
  cardSideRoomRegular: 48
});

/** Accessible names of the exit control (the X keeps its Leaderboard name). */
export const LEGACY_SHEET_SHELL_EXIT_LABELS = Object.freeze({
  back: 'Back',
  close: 'Back to menu'
});

export interface LegacySheetShellInput {
  width: number;
  height: number;
  safeArea?: { bottom?: number; top?: number };
  /** The header Menu button's frame (it turns into the exit). Omitted in pure tests: the card then uses the whole panel. */
  headerControl?: LegacySheetShellRect;
}

export interface LegacySheetShellFrame {
  panel: LegacyOverlayPanelLayout;
  compact: boolean;
  cardPadding: number;
  titleHeight: number;
  cardWidth: number;
  innerWidth: number;
  cardLeft: number;
  innerLeft: number;
  /** Top of the space the card may use (under the header control when there is one). */
  areaTop: number;
  availableHeight: number;
  /** True when the card hangs from the header control (the exit is drawn there). */
  hangsFromHeader: boolean;
  /** The exit's hit rect (the header control grown to >= 44 x 44), or null without a header control. */
  exit: LegacySheetShellRect | null;
}

const rectOf = (left: number, top: number, width: number, height: number): LegacySheetShellRect => ({ height, left, top, width });

export const resolveLegacySheetShellFrame = (input: LegacySheetShellInput): LegacySheetShellFrame => {
  const s = LEGACY_SETTINGS_SIZES;
  const z = LEGACY_SHEET_SHELL_SIZES;
  const panel = resolveLegacyOverlayPanelLayout(input.width, input.height, input.safeArea ?? {});
  const compact = panel.width < LEGACY_UI_COMPACT_BREAKPOINT;
  const cardPadding = compact ? s.cardPaddingCompact : s.cardPaddingRegular;
  const titleHeight = compact ? s.titleHeightCompact : s.titleHeightRegular;
  const cardWidth = Math.min(
    compact ? z.cardMaxWidthCompact : z.cardMaxWidthRegular,
    Math.max(1, panel.width - (compact ? z.cardSideRoomCompact : z.cardSideRoomRegular))
  );
  const innerWidth = Math.max(1, cardWidth - (cardPadding * 2));
  const header = input.headerControl;
  const areaTop = header === undefined ? panel.top : Math.max(panel.top, header.top + header.height + z.headerGap);
  const availableHeight = Math.max(1, (panel.top + panel.height) - areaTop);
  const cardLeft = Math.round(panel.centerX - (cardWidth / 2));
  const exit = header === undefined
    ? null
    : rectOf(
      header.left - Math.max(0, Math.ceil((z.exitMinHit - header.width) / 2)),
      header.top - Math.max(0, Math.ceil((z.exitMinHit - header.height) / 2)),
      Math.max(z.exitMinHit, header.width),
      Math.max(z.exitMinHit, header.height)
    );
  return {
    areaTop,
    availableHeight,
    cardLeft,
    cardPadding,
    cardWidth,
    compact,
    exit,
    hangsFromHeader: header !== undefined,
    innerLeft: cardLeft + cardPadding,
    innerWidth,
    panel,
    titleHeight
  };
};

/** The card's top and height for a body of `naturalHeight` px: it hangs from the header row, else it is centred. */
export const placeLegacySheetShellCard = (
  frame: LegacySheetShellFrame,
  naturalHeight: number
): { top: number; height: number } => {
  const height = Math.min(naturalHeight, frame.availableHeight);
  const top = frame.hangsFromHeader
    ? frame.areaTop
    : Math.round(frame.areaTop + ((frame.availableHeight - height) / 2));
  return { height, top };
};

/**
 * The DOM sheets (Help) read the same frame as CSS custom properties: the card's left edge, width, top and the most
 * height it may take, plus the exit's hit rect, all in css px.
 */
export const resolveLegacySheetShellCssVars = (frame: LegacySheetShellFrame): Record<string, string> => {
  const px = (value: number): string => `${Math.round(value)}px`;
  const vars: Record<string, string> = {
    '--mazer-sheet-left': px(frame.cardLeft),
    '--mazer-sheet-max-height': px(frame.availableHeight),
    '--mazer-sheet-top': px(frame.areaTop),
    '--mazer-sheet-width': px(frame.cardWidth)
  };
  if (frame.exit !== null) {
    vars['--mazer-sheet-exit-left'] = px(frame.exit.left);
    vars['--mazer-sheet-exit-top'] = px(frame.exit.top);
    vars['--mazer-sheet-exit-size'] = px(Math.max(frame.exit.width, frame.exit.height));
  }
  return vars;
};
