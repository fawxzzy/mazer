/**
 * Pure layout plan for the Leaderboard sheet (redesign 2026-11-06).
 *
 * Same card, padding, title slot, exit row and scroll rail as the shared
 * Settings sheet (legacySettingsSheetPlan.ts): this module reuses
 * LEGACY_SETTINGS_SIZES so the two sheets cannot drift apart.
 *
 *   header Menu button, drawn as an X (the close control, >= 44 x 44; `exit` is its hit rect) above the card
 *   card (hangs under the header row, shrinks to its content, never taller than the space under the header)
 *     title
 *     tab strip           one underline tab per mode (>= 44 px tall), hairline under the strip
 *     meaning row         "Highest level reached" left, "● 12 online" right (layout C "Menu X", Zac 2026-12-19;
 *                         replaces the Back to menu row and the centred ENDLESS-between-rules block)
 *     column header       # | PLAYER | LEVEL, pinned
 *     list viewport       the top N rows, the only part that scrolls
 *     You row             pinned under the list, always visible
 *   or, for a state (loading failure, empty, signed out, gate): the exit row
 *   and one centred state block with at most one action (>= 48 px).
 *
 * Rows are display-only, 48 px tall at every viewport. The scene only paints
 * this plan, so every state is testable without Phaser. Rows live in
 * list-content space (screen y = list.viewport.top + row.rect.top - scrollOffset).
 */
import {
  LEGACY_SETTINGS_SIZES,
  type LegacySettingsRect
} from './legacySettingsSheetPlan';
import type {
  LegacyLeaderboardRowModel,
  LegacyLeaderboardSelfRowModel,
  LegacyLeaderboardStateModel,
  LegacyLeaderboardViewModel
} from './legacyLeaderboardView';
import { LEGACY_SHEET_SHELL_SIZES, placeLegacySheetShellCard, resolveLegacySheetShellFrame } from './legacySheetShell';
import type { LegacyOverlayPanelLayout } from './legacyUiStandards';

export type LegacyLeaderboardPlanRect = LegacySettingsRect;

export const LEGACY_LEADERBOARD_SHEET_SIZES = Object.freeze({
  /** Display rows; >= the 44 px touch-target floor at every viewport. */
  rowHeight: 48,
  /** Pinned You row (two lines: label + username). */
  selfRowHeight: 56,
  selfRowGap: 8,
  /** The one-line Profile hint under the You row (MAZER-ACCT-047). */
  selfHintGap: 4,
  selfHintHeight: 18,
  selfHintFontSize: 12,
  columnHeaderHeight: 24,
  /** Gap between the exit row and what follows (spacing token 12). */
  sectionGap: LEGACY_SETTINGS_SIZES.sectionGap,
  /** Row inner padding. */
  rowPadX: 8,
  rankColumnWidth: 48,
  levelColumnWidth: 56,
  columnGap: 8,
  levelRightInset: 12,
  /** Top-3 accent bar. */
  accentBarWidth: 3,
  stateHeadingFontSize: 18,
  stateHeadingHeight: 26,
  stateBodyFontSize: 15,
  stateBodyLineHeight: 21,
  stateIconSize: 48,
  stateGap: 12,
  /** Estimated glyph width used to size the state body (the painter wraps for real). */
  stateBodyCharWidth: 8,
  modeEyebrowFontSize: 15,
  modeEyebrowLetterSpacing: 0,
  /** Tab strip: a >= 44 px hit row (the underline sits on its bottom edge). */
  tabHeight: 44,
  /** Space between the title and the tab strip. */
  titleToTabs: 6,
  /** Space between the tab strip and the meaning row (the gap Zac asked for). */
  tabsToMeta: 14,
  modeCaptionFontSize: 13,
  modeCaptionHeight: 18,
  /** The wrapped one-sentence note under the caption on the Streak and Coins boards (view.boardNote). */
  boardNoteFontSize: 12,
  boardNoteLineHeight: 16,
  boardNoteGap: 4,
  /** Space between the meaning row and the column header. */
  metaToColumns: 10,
  onlineFontSize: 12,
  /** Width kept at the right end of the meaning row for the online counter. */
  onlineRoom: 96,
  /** Gap between the header Menu X and the card (read from the shared sheet shell, never a second copy). */
  headerGap: LEGACY_SHEET_SHELL_SIZES.headerGap,
  /** The header X's hit rect is never smaller than this (read from the shared sheet shell). */
  exitMinHit: LEGACY_SHEET_SHELL_SIZES.exitMinHit,
  /** The tab indicator: inset from each side of the tab and thickness. */
  tabIndicatorInset: 14,
  /** Estimated bold 15 px glyph width used to size the tab. */
  tabCharWidth: 9,
  tabIndicatorThickness: 3,
  /** The sheet's own hairline: same 1 px stroke and alpha as the pinned column header's rule. */
  ruleAlpha: 0.4
});

export interface LegacyLeaderboardPlanRow {
  model: LegacyLeaderboardRowModel;
  /** Row rect in list-content space (left is the list's own left, 0). */
  rect: LegacyLeaderboardPlanRect;
  /** Row-local x anchors. */
  rankCenterX: number;
  nameLeft: number;
  nameMaxWidth: number;
  levelRight: number;
  levelMaxWidth: number;
}

export interface LegacyLeaderboardPlanSelfRow {
  model: LegacyLeaderboardSelfRowModel;
  /** Screen-space rect. */
  rect: LegacyLeaderboardPlanRect;
  rankCenterX: number;
  nameLeft: number;
  nameMaxWidth: number;
  levelRight: number;
  levelMaxWidth: number;
}

export interface LegacyLeaderboardPlanStateBlock {
  model: LegacyLeaderboardStateModel;
  rect: LegacyLeaderboardPlanRect;
  centerX: number;
  iconCenterY: number;
  headingCenterY: number | null;
  bodyTop: number;
  bodyHeight: number;
  bodyMaxWidth: number;
  action: LegacyLeaderboardPlanRect | null;
}

export interface LegacyLeaderboardOverlayPlan {
  panel: LegacyOverlayPanelLayout;
  compact: boolean;
  card: LegacyLeaderboardPlanRect;
  cardPadding: number;
  title: { centerX: number; centerY: number; text: string };
  exit: LegacyLeaderboardPlanRect;
  exitLabel: string;
  /**
   * Tab strip + meaning row under the title (layout C): the selected mode's underline tab and its one-line meaning, left
   * aligned, with the online counter at the right end of the same row. `rect` spans both rows. Null for the signed-out and
   * username-gate bodies (no mode is shown when the board itself is not).
   */
  modeHeader: {
    accessibilityLabel: string;
    caption: { centerX: number; centerY: number; fontSize: number; left: number; maxWidth: number; text: string };
    /** The selected tab's label, centred in its rect (kept under the `eyebrow` name for the painter). */
    eyebrow: { centerX: number; centerY: number; fontSize: number; letterSpacing: number; maxWidth: number; text: string };
    /** Tab strip (>= 44 px tall): the hairline sits on its bottom edge, the selected indicator on the tab. */
    tab: LegacyLeaderboardPlanRect;
    /** The selected tab itself (>= 44 px tall): the label is centred in it and the indicator sits on its bottom edge. */
    tabItem: LegacyLeaderboardPlanRect;
    /**
     * The wrapped note under the caption (Streak and Coins boards: what the number counts); null on the Level board and
     * the old sheet. `height` is the reserved block (gap included) already counted in the card and in every block below.
     */
    note: { fontSize: number; height: number; left: number; lineHeight: number; lines: number; maxWidth: number; text: string; top: number } | null;
    /** The hairline under the strip. */
    rule: { centerY: number; left: number; right: number };
    rect: LegacyLeaderboardPlanRect;
    /**
     * Boards lab only (view.boardTabs): Level | Streak | Coins as three equal underline tabs across the strip, one line,
     * each rect a full-height (>= 44 px) hit target. `tabItem` is then the selected one. Null on the live sheet.
     */
    boardTabs: ReadonlyArray<{
      id: string;
      accessibilityLabel: string;
      selected: boolean;
      label: { centerX: number; centerY: number; fontSize: number; maxWidth: number; text: string };
      rect: LegacyLeaderboardPlanRect;
    }> | null;
  } | null;
  /**
   * The ONE online counter slot ("● 12 online", global, identical for every mode): at the right end of the meaning row.
   * Null unless the view shows a loaded board (view.showsOnlineCount). The scene paints the live count into it in place
   * and draws nothing while the count is unknown.
   */
  online: { centerX: number; centerY: number; fontSize: number; maxWidth: number } | null;
  columnHeader: {
    centerY: number;
    levelRight: number;
    playerLeft: number;
    rankCenterX: number;
    rect: LegacyLeaderboardPlanRect;
    ruleY: number;
  } | null;
  list: {
    contentHeight: number;
    maxScrollOffset: number;
    railViewport: LegacyLeaderboardPlanRect;
    rows: readonly LegacyLeaderboardPlanRow[];
    scrollable: boolean;
    skeletonRows: readonly LegacyLeaderboardPlanRect[];
    viewport: LegacyLeaderboardPlanRect;
  } | null;
  selfRow: LegacyLeaderboardPlanSelfRow | null;
  /** The plain Profile hint under the You row; null when there is no You row. */
  selfHint: { centerX: number; centerY: number; maxWidth: number; text: string } | null;
  stateBlock: LegacyLeaderboardPlanStateBlock | null;
  /** Natural (unclipped) card height. */
  naturalCardHeight: number;
  availableHeight: number;
}

const rectOf = (left: number, top: number, width: number, height: number): LegacyLeaderboardPlanRect => ({
  height,
  left,
  top,
  width
});

const resolveColumns = (
  width: number
): { levelMaxWidth: number; levelRight: number; nameLeft: number; nameMaxWidth: number; rankCenterX: number } => {
  const z = LEGACY_LEADERBOARD_SHEET_SIZES;
  const rankLeft = z.rowPadX;
  const nameLeft = rankLeft + z.rankColumnWidth + z.columnGap;
  const levelRight = width - z.levelRightInset;
  const levelMaxWidth = z.levelColumnWidth;
  return {
    levelMaxWidth,
    levelRight,
    nameLeft,
    nameMaxWidth: Math.max(40, levelRight - levelMaxWidth - z.columnGap - nameLeft),
    rankCenterX: rankLeft + (z.rankColumnWidth / 2)
  };
};

const estimateBodyLines = (text: string, maxWidth: number): number => {
  const perLine = Math.max(12, Math.floor(maxWidth / LEGACY_LEADERBOARD_SHEET_SIZES.stateBodyCharWidth));
  return Math.max(1, Math.ceil(text.length / perLine));
};

export const buildLegacyLeaderboardOverlayPlan = (
  view: LegacyLeaderboardViewModel,
  width: number,
  height: number,
  safeArea: { bottom?: number; top?: number } = {},
  options: {
    /** The header Menu button's frame (it turns into the X). Omitted in pure tests: the card then uses the whole panel. */
    headerControl?: LegacyLeaderboardPlanRect;
    measureBodyLines?: (text: string, maxWidth: number, fontSize: number) => number;
  } = {}
): LegacyLeaderboardOverlayPlan => {
  const s = LEGACY_SETTINGS_SIZES;
  const z = LEGACY_LEADERBOARD_SHEET_SIZES;
  // Design batch A (2026-12-19): the frame (panel, card width/padding, header hang, exit hit rect) is the shared sheet shell.
  const shell = resolveLegacySheetShellFrame({ headerControl: options.headerControl, height, safeArea, width });
  const { availableHeight, cardPadding, cardWidth, compact, innerWidth, panel, titleHeight } = shell;

  const showList = view.rows.length > 0 || view.skeletonRowCount > 0;
  // The header slot is kept while loading (a status line takes the captions' place) so the layout does not jump.
  const hasColumns = showList;
  const hasSelf = view.selfRow !== null && view.rows.length > 0;

  const hasMode = view.modeHeader !== null;
  const noteText = hasMode ? view.boardNote : null;
  const noteMaxWidth = Math.max(40, innerWidth - 8);
  const noteLines = noteText === null
    ? 0
    : Math.max(1, options.measureBodyLines !== undefined
      ? Math.round(options.measureBodyLines(noteText, noteMaxWidth, z.boardNoteFontSize))
      // Estimated 12 px glyph width: 6.5 px (the state body estimate is for 15 px).
      : Math.ceil((noteText.length * 6.5) / noteMaxWidth));
  const noteBlock = noteText === null ? 0 : z.boardNoteGap + (noteLines * z.boardNoteLineHeight);
  const modeBlock = hasMode ? z.titleToTabs + z.tabHeight + z.tabsToMeta + z.modeCaptionHeight + noteBlock : 0;
  const headBlock = cardPadding + titleHeight + modeBlock + cardPadding;
  const colBlock = hasColumns ? z.metaToColumns + z.columnHeaderHeight : 0;
  const hasSelfHint = hasSelf && view.selfNameHint !== null;
  const selfBlock = (hasSelf ? z.selfRowGap + z.selfRowHeight : 0)
    + (hasSelfHint ? z.selfHintGap + z.selfHintHeight : 0);

  let stateHeight = 0;
  let stateBodyLines = 0;
  const bodyMaxWidth = Math.max(40, innerWidth - 8);
  if (view.state !== null) {
    stateBodyLines = Math.max(1, options.measureBodyLines !== undefined
      ? Math.round(options.measureBodyLines(view.state.text, bodyMaxWidth, z.stateBodyFontSize))
      : estimateBodyLines(view.state.text, bodyMaxWidth));
    stateHeight = z.sectionGap
      + z.stateIconSize + z.stateGap
      + (view.state.heading === null ? 0 : z.stateHeadingHeight + 6)
      + (stateBodyLines * z.stateBodyLineHeight)
      + (view.state.action === null ? 0 : z.stateGap + 4 + s.actionHeight)
      + z.sectionGap;
  }

  const listCount = view.rows.length > 0 ? view.rows.length : view.skeletonRowCount;
  const listContentHeight = listCount * z.rowHeight;
  const fixedHeight = headBlock + colBlock + selfBlock;
  const naturalCardHeight = showList
    ? fixedHeight + listContentHeight
    : headBlock + stateHeight;
  // The card hangs from the header row when there is one (the X stays in reach); otherwise it centres like before.
  const { height: cardHeight, top: cardTop } = placeLegacySheetShellCard(shell, naturalCardHeight);
  const { cardLeft, innerLeft } = shell;
  const headerCenterX = innerLeft + (innerWidth / 2);

  const exit = shell.exit ?? rectOf(innerLeft, cardTop, 0, 0);

  const tabTop = cardTop + cardPadding + titleHeight + z.titleToTabs;
  const metaTop = tabTop + z.tabHeight + z.tabsToMeta;
  const metaCenterY = metaTop + Math.round(z.modeCaptionHeight / 2);
  const afterExit = cardTop + cardPadding + titleHeight + modeBlock;
  const showsOnline = hasMode && view.showsOnlineCount;
  const tabRect = rectOf(innerLeft, tabTop, innerWidth, z.tabHeight);
  const tabLabel = view.modeHeader === null ? '' : view.modeHeader.eyebrow;
  const tabItemWidth = Math.min(innerWidth, Math.max(z.exitMinHit, Math.round(tabLabel.length * z.tabCharWidth) + (z.tabIndicatorInset * 2)));
  const boardCount = view.boardTabs?.tabs.length ?? 0;
  const boardTabs: NonNullable<LegacyLeaderboardOverlayPlan['modeHeader']>['boardTabs'] = view.boardTabs === null || boardCount === 0
    ? null
    : view.boardTabs.tabs.map((tab, index) => {
      // Equal segments, integer edges, the last one absorbs the rounding so the row spans the strip exactly.
      const left = innerLeft + Math.round((innerWidth * index) / boardCount);
      const right = innerLeft + Math.round((innerWidth * (index + 1)) / boardCount);
      const width = right - left;
      return {
        accessibilityLabel: tab.accessibilityLabel,
        id: tab.id,
        label: {
          centerX: left + Math.round(width / 2),
          centerY: tabTop + Math.round(z.tabHeight / 2),
          fontSize: z.modeEyebrowFontSize,
          maxWidth: Math.max(1, width - 8),
          text: tab.label
        },
        rect: rectOf(left, tabTop, width, z.tabHeight),
        selected: tab.selected
      };
    });
  const tabItem = boardTabs === null
    ? rectOf(innerLeft, tabTop, tabItemWidth, z.tabHeight)
    : (boardTabs.find((tab) => tab.selected) ?? boardTabs[0]!).rect;
  const modeHeader: LegacyLeaderboardOverlayPlan['modeHeader'] = view.modeHeader === null
    ? null
    : {
      accessibilityLabel: view.modeHeader.accessibilityLabel,
      boardTabs,
      caption: {
        centerX: headerCenterX,
        centerY: metaCenterY,
        fontSize: z.modeCaptionFontSize,
        left: innerLeft + 4,
        maxWidth: Math.max(40, innerWidth - 8 - (showsOnline ? z.onlineRoom : 0)),
        text: view.modeHeader.caption
      },
      eyebrow: {
        centerX: innerLeft + Math.round(tabItemWidth / 2),
        centerY: tabTop + Math.round(z.tabHeight / 2),
        fontSize: z.modeEyebrowFontSize,
        letterSpacing: z.modeEyebrowLetterSpacing,
        maxWidth: tabItemWidth,
        text: view.modeHeader.eyebrow
      },
      note: noteText === null
        ? null
        : {
          fontSize: z.boardNoteFontSize,
          height: noteLines * z.boardNoteLineHeight,
          left: innerLeft + 4,
          lineHeight: z.boardNoteLineHeight,
          lines: noteLines,
          maxWidth: noteMaxWidth,
          text: noteText,
          top: metaTop + z.modeCaptionHeight + z.boardNoteGap
        },
      rect: rectOf(innerLeft, tabTop, innerWidth, z.tabHeight + z.tabsToMeta + z.modeCaptionHeight + noteBlock),
      rule: { centerY: tabTop + z.tabHeight - 0.5, left: innerLeft, right: innerLeft + innerWidth },
      tab: tabRect,
      tabItem
    };
  const online: LegacyLeaderboardOverlayPlan['online'] = showsOnline
    ? { centerX: innerLeft + innerWidth - 34, centerY: metaCenterY, fontSize: z.onlineFontSize, maxWidth: z.onlineRoom }
    : null;

  let columnHeader: LegacyLeaderboardOverlayPlan['columnHeader'] = null;
  if (hasColumns) {
    const cols = resolveColumns(innerWidth);
    const top = afterExit + z.metaToColumns;
    columnHeader = {
      centerY: top + Math.round(z.columnHeaderHeight / 2) - 1,
      levelRight: innerLeft + cols.levelRight,
      playerLeft: innerLeft + cols.nameLeft,
      rankCenterX: innerLeft + cols.rankCenterX,
      rect: rectOf(innerLeft, top, innerWidth, z.columnHeaderHeight),
      ruleY: top + z.columnHeaderHeight - 1
    };
  }

  let list: LegacyLeaderboardOverlayPlan['list'] = null;
  if (showList) {
    const listTop = afterExit + colBlock;
    const viewportHeight = Math.max(0, cardHeight - fixedHeight);
    const cols = resolveColumns(innerWidth);
    const rows = view.rows.map((model, index): LegacyLeaderboardPlanRow => ({
      ...cols,
      model,
      rect: rectOf(0, index * z.rowHeight, innerWidth, z.rowHeight)
    }));
    const skeletonRows = rows.length > 0
      ? []
      : Array.from({ length: view.skeletonRowCount }, (_, index) => rectOf(
        0,
        (index * z.rowHeight) + 10,
        innerWidth,
        z.rowHeight - 20
      ));
    list = {
      contentHeight: listContentHeight,
      maxScrollOffset: Math.max(0, listContentHeight - viewportHeight),
      railViewport: rectOf(innerLeft, listTop, innerWidth + s.scrollRailOverhang, viewportHeight),
      rows,
      scrollable: listContentHeight > viewportHeight,
      skeletonRows,
      viewport: rectOf(innerLeft, listTop, innerWidth, viewportHeight)
    };
  }

  let selfRow: LegacyLeaderboardOverlayPlan['selfRow'] = null;
  if (hasSelf && view.selfRow !== null && list !== null) {
    const cols = resolveColumns(innerWidth);
    const top = list.viewport.top + list.viewport.height + z.selfRowGap;
    selfRow = {
      ...cols,
      model: view.selfRow,
      rect: rectOf(innerLeft, top, innerWidth, z.selfRowHeight)
    };
  }
  const selfHint: LegacyLeaderboardOverlayPlan['selfHint'] = selfRow !== null && hasSelfHint && view.selfNameHint !== null
    ? {
      centerX: innerLeft + (innerWidth / 2),
      centerY: selfRow.rect.top + selfRow.rect.height + z.selfHintGap + Math.round(z.selfHintHeight / 2),
      maxWidth: innerWidth,
      text: view.selfNameHint
    }
    : null;

  let stateBlock: LegacyLeaderboardOverlayPlan['stateBlock'] = null;
  if (view.state !== null) {
    const top = afterExit + z.sectionGap;
    const centerX = innerLeft + (innerWidth / 2);
    const iconCenterY = top + (z.stateIconSize / 2);
    let cursor = top + z.stateIconSize + z.stateGap;
    const headingCenterY = view.state.heading === null ? null : cursor + (z.stateHeadingHeight / 2);
    if (view.state.heading !== null) {
      cursor += z.stateHeadingHeight + 6;
    }
    const bodyTop = cursor;
    const bodyHeight = stateBodyLines * z.stateBodyLineHeight;
    cursor += bodyHeight;
    const actionWidth = Math.min(innerWidth, 260);
    const action = view.state.action === null
      ? null
      : rectOf(centerX - (actionWidth / 2), cursor + z.stateGap + 4, actionWidth, s.actionHeight);
    stateBlock = {
      action,
      bodyHeight,
      bodyMaxWidth,
      bodyTop,
      centerX,
      headingCenterY,
      iconCenterY,
      model: view.state,
      rect: rectOf(innerLeft, top, innerWidth, stateHeight - (z.sectionGap * 2))
    };
  }

  return {
    availableHeight,
    card: rectOf(cardLeft, cardTop, cardWidth, cardHeight),
    cardPadding,
    columnHeader,
    compact,
    exit,
    exitLabel: view.exit.label,
    list,
    modeHeader,
    naturalCardHeight,
    online,
    panel,
    selfRow,
    selfHint,
    stateBlock,
    title: {
      centerX: panel.centerX,
      centerY: cardTop + cardPadding + Math.round(titleHeight / 2),
      text: view.header.title
    }
  };
};

/** Screen-space rect of a list row for a scroll offset (clamped by the caller). */
export const resolveLegacyLeaderboardRowScreenRect = (
  plan: LegacyLeaderboardOverlayPlan,
  row: Pick<LegacyLeaderboardPlanRow, 'rect'>,
  scrollOffset = 0
): LegacyLeaderboardPlanRect => {
  const list = plan.list;
  if (list === null) {
    return row.rect;
  }
  const offset = Math.min(list.maxScrollOffset, Math.max(0, scrollOffset));
  return rectOf(
    list.viewport.left + row.rect.left,
    list.viewport.top + row.rect.top - offset,
    row.rect.width,
    row.rect.height
  );
};

/** The viewports every leaderboard plan must hold at (the audit set). */
export const LEGACY_LEADERBOARD_PLAN_VIEWPORTS: ReadonlyArray<{ height: number; width: number }> = Object.freeze([
  { height: 568, width: 320 },
  { height: 844, width: 390 },
  { height: 720, width: 1280 }
]);
