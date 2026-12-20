/**
 * The Guide ("How to play"): a LIST of topics and a DETAIL view per topic (design batch A part 2, Zac 2026-12-19; it was an icon
 * glossary grid, option C of the 2026-11-23 Guide redesign). Every row of the Guide model is one list row (the board's own icon
 * badge, the heading, a chevron); tapping it opens the detail view: a stage showing the topic's REAL icon painter at 2.2x over a
 * soft accent glow (the Coin's coin turns, the board's own spin), then the copy. Back (the header arrow, or `Got it`/`Back` in the
 * pause Guide, or Escape) steps detail -> list, and from the list closes the sheet.
 *
 * Nothing here is a mock: it paints through the scene's own pieces (card, title, kit buttons, `drawLegacyGuideIcon`,
 * the text helper, scroll rail) and the shared sheet plan. The scene is passed as an untyped host because those pieces
 * are private members of MenuScene (a Wave 5C file: new behaviour lives in new modules).
 *
 * First-time cards slice 4 (`?lab=firsttime` only, absent from the model otherwise): a small "New" pill on the rows in
 * `model.newRowIds`, and a row of ghost buttons at the foot of the list for `model.footActions` ("All tips", "Show tips
 * again"); a tap runs the action in legacyFirstTimeGuideHost.ts (Phaser-free, safe to import here).
 */
import { runLegacyFirstTimeGuideFootAction } from './legacyFirstTimeGuideHost';
import type { LegacyGuideRow, LegacyGuideSheetModel } from './legacyGuideContent';
import {
  LEGACY_GUIDE_SHEET_SIZES,
  buildLegacyGuideSheetPlan,
  type LegacyGuideSheetPlan
} from './legacyGuideSheetPlan';
import {
  LEGACY_GUIDE_DETAIL_COPY,
  LEGACY_GUIDE_DETAIL_STAGE,
  LEGACY_GUIDE_LIST_ROW,
  resolveLegacyGuideBack,
  resolveLegacyGuideChevron,
  resolveLegacyGuideDetailCopyHeight,
  resolveLegacyGuideListHeadingWidth,
  resolveLegacyGuidePreviewScale,
  resolveLegacyGuideView,
  type LegacyGuideView
} from './legacyGuideNavigation';
import { LEGACY_SHEET_SHELL_EXIT_LABELS, type LegacySheetShellRect } from './legacySheetShell';
import { cyberArcadeMaterial, toCyberArcadeCssHex } from '../render/cyberArcadeMaterial';
import { readMazerViewportGeometry } from '../boot/viewportGeometry';
import { drawLegacyGuideRowIcon, resolveLegacyGuideCoinIconRadius, resolveLegacyGuideMechanicIcon } from './legacyGuideIconRoute';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Host = any;
type Mask = <T>(text: T) => T;

interface Item {
  height: number;
  paint(top: number, g: Host, mask: Mask): void;
}

/**
 * First-time cards: the "New" pill sits inline at the right of a list row, before the chevron.
 */
export const GUIDE_GLOSSARY_NEW_PILL = Object.freeze({ width: 34, height: 16, inset: 6, fontSize: 10 });
export const GUIDE_GLOSSARY_FOOT_ACTION_HEIGHT = 40;
export const GUIDE_GLOSSARY_FOOT_ACTION_GAP = 8;

const S = LEGACY_GUIDE_SHEET_SIZES;
const WHITE = (): string => toCyberArcadeCssHex(cyberArcadeMaterial.rail.white);
const MUTED = (): string => toCyberArcadeCssHex(cyberArcadeMaterial.rail.muted);
const MINT_CSS = (): string => toCyberArcadeCssHex(cyberArcadeMaterial.rail.mint);

let selectedId: string | null = null;

/** Called when the Guide closes so it always opens on the list. */
export const resetGuideGlossarySelection = (): void => {
  selectedId = null;
};

/** The topic whose detail view is open, or null on the list (tests, diagnostics). */
export const readGuideGlossarySelection = (): string | null => selectedId;

/**
 * The back step the scene runs (header arrow, `Back` footer, Escape, scrim): from a detail view it returns to the list and says
 * `to-list` (the caller resets the scroll and repaints); from the list it says `close` (the caller closes the sheet).
 */
export const stepGuideGlossaryBack = (): 'to-list' | 'close' => {
  const step = resolveLegacyGuideBack(selectedId === null ? { kind: 'list' } : { kind: 'detail', rowId: selectedId });
  if (step === 'to-list') {
    selectedId = null;
  }
  return step;
};

const rowViewOf = (model: LegacyGuideSheetModel): LegacyGuideView => resolveLegacyGuideView(model.rows.map((row) => row.id), selectedId);

/** Wrapped lines of `text` at the detail copy width (the helper wraps 16 px inside the width it is given). */
const wrappedLines = (host: Host, text: string, width: number): number => (
  host.measureLegacySheetWrappedLines(text, Math.max(1, width) + 16, S.copyFontSize)
);

/**
 * One row icon in the list. The Coin row's coin turns (MAZER-ECON-002, the board's own spin): the tile is drawn here and the coin is one
 * sprite from the coin presenter on the board coins' shared frame, masked like the sheet text and destroyed by the scene's UI
 * clear (accountStatusImages). With the spin off (or no sprite support) the still face-on coin is drawn as before.
 */
const paintRowIcon = (host: Host, row: LegacyGuideRow, cx: number, cy: number, accent: number, g: Host, mask: Mask): void => {
  const spin = row.icon.glyph === 'coin' && typeof host.coins?.addGuideSpin === 'function'
    ? host.coins.addGuideSpin(Math.round(cx), Math.round(cy), resolveLegacyGuideCoinIconRadius())
    : null;
  drawLegacyGuideRowIcon(host, row.icon, cx, cy, accent, g, { coinFaceOverlaid: spin !== null });
  if (spin !== null) {
    host.accountStatusImages.push(mask(spin));
  }
};

/**
 * The detail preview: the SAME painters as the list badge, drawn larger. Board things (goal, start, you, trail, wrap, switch,
 * locked star, coin ...) go through the mechanic icon registry at a bigger badge radius; guide-local glyphs (Move, Online, Menu,
 * Update, Mail, Sound ...) are the scene's own `drawLegacyGuideIcon` drawn into a Graphics scaled up. The coin is the live spinning sprite.
 */
const paintPreview = (host: Host, row: LegacyGuideRow, cx: number, cy: number, accent: number, g: Host, mask: Mask): void => {
  const radius = LEGACY_GUIDE_DETAIL_STAGE.badgeRadius;
  if (resolveLegacyGuideMechanicIcon(row.icon.glyph) !== null) {
    const spin = row.icon.glyph === 'coin' && typeof host.coins?.addGuideSpin === 'function'
      ? host.coins.addGuideSpin(Math.round(cx), Math.round(cy), resolveLegacyGuideCoinIconRadius(radius))
      : null;
    drawLegacyGuideRowIcon(host, row.icon, cx, cy, accent, g, { badgeRadius: radius, coinFaceOverlaid: spin !== null });
    if (spin !== null) {
      host.accountStatusImages.push(mask(spin));
    }
    return;
  }
  const scaled = host.add.graphics();
  host.uiGraphics.push(scaled);
  mask(scaled);
  scaled.setPosition(cx, cy);
  scaled.setScale(resolveLegacyGuidePreviewScale());
  host.drawLegacyGuideIcon(row.icon, 0, 0, accent, scaled);
};

const buildListItems = (host: Host, model: LegacyGuideSheetModel, width: number): Item[] => {
  const r = LEGACY_GUIDE_LIST_ROW;
  const pill = GUIDE_GLOSSARY_NEW_PILL;
  const items: Item[] = model.rows.map((row) => ({
    height: r.height,
    paint: (top, g, mask) => {
      const left = host.__guideLeft as number;
      const accent = host.resolveLegacyGuideAccent(row.icon.glyph) as number;
      const isNew = model.newRowIds?.has(row.id) === true;
      host.drawLegacyCyberPanel(g, {
        alpha: 0.55,
        fill: cyberArcadeMaterial.substrate.field,
        height: r.height,
        left,
        radius: 12,
        stroke: cyberArcadeMaterial.rail.cyan,
        top,
        width
      });
      const centerY = top + (r.height / 2);
      paintRowIcon(host, row, left + r.padX + (S.badgeSize / 2), centerY, accent, g, mask);
      const textLeft = left + r.padX + S.badgeSize + S.badgeTextGap;
      const textWidth = resolveLegacyGuideListHeadingWidth(width, isNew ? pill.width : 0);
      const heading = host.addLegacySheetWrappedText(row.heading, textLeft - 8, centerY, textWidth + 16, WHITE(),
        r.headingFontSize, S.headingFontSize, 1, { alpha: 1, bold: true });
      mask(heading);
      if (isNew) {
        const pillLeft = left + width - r.padX - r.chevronWidth - pill.width;
        const pillTop = centerY - (pill.height / 2);
        g.fillStyle(cyberArcadeMaterial.substrate.field, 1);
        g.fillRoundedRect(pillLeft, pillTop, pill.width, pill.height, pill.height / 2);
        g.fillStyle(cyberArcadeMaterial.rail.mint, 0.18);
        g.fillRoundedRect(pillLeft, pillTop, pill.width, pill.height, pill.height / 2);
        g.lineStyle(1, cyberArcadeMaterial.rail.mint, 0.95);
        g.strokeRoundedRect(pillLeft, pillTop, pill.width, pill.height, pill.height / 2);
        // The helper wraps at width - 16: pass the pill width + 16 so the label never wraps.
        mask(host.addLegacySheetWrappedText(model.newPillLabel ?? '', pillLeft, centerY, pill.width + 16, MINT_CSS(),
          pill.fontSize, pill.fontSize, 1, { alpha: 1, bold: true })
          .setOrigin(0.5, 0.5).setPosition(pillLeft + (pill.width / 2), centerY).setAlign('center'));
      }
      // The chevron says "tap to open", in the topic's own accent.
      const points = resolveLegacyGuideChevron(left + width, centerY);
      g.lineStyle(2, accent, 0.9);
      g.beginPath();
      g.moveTo(points[0]!.x, points[0]!.y);
      g.lineTo(points[1]!.x, points[1]!.y);
      g.lineTo(points[2]!.x, points[2]!.y);
      g.strokePath();
      host.uiButtons.push(host.createLegacyAuthActionButton(
        left + (width / 2), centerY, width, r.height, '',
        () => { selectedId = row.id; host.resetLegacyOverlayScrollState(); host.uiDirty = true; }, 'ghost'
      ));
    }
  }));
  const footActions = model.footActions ?? [];
  if (footActions.length > 0) {
    items.push({
      height: GUIDE_GLOSSARY_FOOT_ACTION_HEIGHT,
      paint: (top) => {
        const left = host.__guideLeft as number;
        const buttonW = (width - (GUIDE_GLOSSARY_FOOT_ACTION_GAP * (footActions.length - 1))) / footActions.length;
        footActions.forEach((action, index) => {
          const centerX = left + (index * (buttonW + GUIDE_GLOSSARY_FOOT_ACTION_GAP)) + (buttonW / 2);
          host.uiButtons.push(host.createLegacyAuthActionButton(
            centerX, top + (GUIDE_GLOSSARY_FOOT_ACTION_HEIGHT / 2), buttonW, GUIDE_GLOSSARY_FOOT_ACTION_HEIGHT, action.label,
            () => runLegacyFirstTimeGuideFootAction(host, action.id), 'ghost'
          ));
        });
      }
    });
  }
  return items;
};

/** Detail items: the preview stage, then the copy (and, on the Move topic of a keyboard device, the key line). */
const buildDetailItems = (host: Host, model: LegacyGuideSheetModel, row: LegacyGuideRow, width: number): Item[] => {
  const stage = LEGACY_GUIDE_DETAIL_STAGE;
  const c = LEGACY_GUIDE_DETAIL_COPY;
  const textWidth = width - (c.pad * 2);
  const keyboardLine = row.id === 'move' ? model.keyboardLine : null;
  const copyLines = wrappedLines(host, row.text, textWidth);
  const keyboardLines = keyboardLine === null ? 0 : wrappedLines(host, keyboardLine, textWidth);
  const copyHeight = resolveLegacyGuideDetailCopyHeight(copyLines, keyboardLines);
  const stageItem: Item = {
    height: stage.height,
    paint: (top, g, mask) => {
      const left = host.__guideLeft as number;
      const accent = host.resolveLegacyGuideAccent(row.icon.glyph) as number;
      host.drawLegacyCyberPanel(g, {
        active: true, alpha: 0.7, fill: cyberArcadeMaterial.substrate.field, height: stage.height, left, radius: 14, stroke: accent, top, width
      });
      const cx = left + (width / 2);
      const cy = top + (stage.height / 2);
      for (const ring of stage.glow) {
        g.fillStyle(accent, ring.alpha);
        g.fillCircle(cx, cy, stage.badgeRadius * ring.radius);
      }
      paintPreview(host, row, cx, cy, accent, g, mask);
    }
  };
  const copyItem: Item = {
    height: copyHeight,
    paint: (top, g, mask) => {
      const left = host.__guideLeft as number;
      const accent = host.resolveLegacyGuideAccent(row.icon.glyph) as number;
      host.drawLegacyCyberPanel(g, {
        alpha: 0.55, fill: cyberArcadeMaterial.substrate.field, height: copyHeight, left, radius: 12, stroke: cyberArcadeMaterial.rail.mint, top, width
      });
      // An accent bar down the panel's left edge ties the copy to the stage above it.
      g.fillStyle(accent, 0.9);
      g.fillRoundedRect(left + 1, top + 10, 3, copyHeight - 20, 1.5);
      const copyBlock = copyLines * S.copyLineHeight;
      mask(host.addLegacySheetWrappedText(row.text, left + c.pad - 8, top + c.pad + (copyBlock / 2), textWidth + 16, WHITE(),
        S.copyFontSize, S.copyFontSize, copyLines + 1, { alpha: 0.95 }));
      if (keyboardLine !== null) {
        const keysTop = top + c.pad + copyBlock + c.lineGap;
        mask(host.addLegacySheetWrappedText(keyboardLine, left + c.pad - 8, keysTop + ((keyboardLines * S.copyLineHeight) / 2), textWidth + 16, MUTED(),
          S.copyFontSize, S.copyFontSize, keyboardLines + 1, { alpha: 0.92 }));
      }
    }
  };
  return [stageItem, copyItem];
};

const buildItems = (host: Host, model: LegacyGuideSheetModel, width: number): Item[] => {
  const view = rowViewOf(model);
  if (view.kind === 'detail') {
    const row = model.rows.find((entry) => entry.id === view.rowId)!;
    return buildDetailItems(host, model, row, width);
  }
  return buildListItems(host, model, width);
};

/**
 * Paints the Guide sheet for `model`; returns the card rect (the scene stores it as the overlay bounds).
 * `headerControl` (the main-menu Guide, design batch A part 2): the card hangs from the shared sheet shell, the header
 * back arrow is the exit and there is no `Got it` footer. Without it (the pause Guide) the footer is the exit: `Got it` on the
 * list, `Back` on a detail view. Either way the control runs the scene's `backFromLegacyGuideSheet` (detail -> list, list -> close).
 */
export const paintGuideGlossarySheet = (
  host: Host, model: LegacyGuideSheetModel, headerControl?: LegacySheetShellRect
): { left: number; top: number; width: number; height: number } => {
  const view = rowViewOf(model);
  if (view.kind === 'list') {
    // A selection whose row is gone (a first-time row hidden again) must not leave a stale detail target behind.
    selectedId = null;
  }
  const detailRow = view.kind === 'detail' ? model.rows.find((entry) => entry.id === view.rowId)! : null;
  const planInput = {
    headerControl,
    titleText: detailRow?.heading,
    height: host.layout.height as number,
    safeArea: readMazerViewportGeometry().safeArea,
    width: host.layout.width as number
  };
  let plan: LegacyGuideSheetPlan = buildLegacyGuideSheetPlan({
    ...planInput, itemHeights: buildItems(host, model, Number.MAX_SAFE_INTEGER / 4).map((item) => item.height)
  });
  // Measure at the real column width (the rail gutter narrows it when the body scrolls), then re-plan.
  for (let pass = 0; pass < 2; pass += 1) {
    host.__guideLeft = plan.bodyViewport.left;
    plan = buildLegacyGuideSheetPlan({ ...planInput, itemHeights: buildItems(host, model, plan.itemWidth).map((item) => item.height) });
  }
  host.__guideLeft = plan.bodyViewport.left;
  const items = buildItems(host, model, plan.itemWidth);

  host.overlayMovementSpeedSliderBounds = null;
  host.drawLegacySheetCard(plan.card);
  host.createOverlayTitle(plan.title.text, plan.title.centerY);
  if (plan.exit !== null && headerControl !== undefined) {
    host.uiButtons.push(host.createLegacyLeaderboardExitX(
      plan.exit, headerControl, LEGACY_SHEET_SHELL_EXIT_LABELS.back, 'back', () => host.backFromLegacyGuideSheet()
    ));
  }

  const scrollMetrics = host.applyLegacySheetScroll(plan.scrollRailViewport, plan.contentHeight, plan.scrollable);
  const scrollOffset = (scrollMetrics?.offset ?? 0) as number;
  const viewport = plan.bodyViewport;
  let g: Host = host.overlayGraphics;
  let guideMask: unknown = null;
  if (plan.scrollable) {
    g = host.add.graphics();
    host.overlayGuideGraphics = g;
    const maskGraphics = host.make.graphics({ x: 0, y: 0 }, false);
    maskGraphics.fillStyle(cyberArcadeMaterial.rail.white, 1);
    maskGraphics.fillRect(viewport.left, viewport.top, viewport.width, viewport.height);
    guideMask = maskGraphics.createGeometryMask();
    g.setMask(guideMask);
    host.overlayGuideMaskGraphics = maskGraphics;
    host.overlayGuideMask = guideMask;
  }
  const mask: Mask = (text) => {
    if (guideMask !== null) {
      (text as unknown as { setMask(m: unknown): void }).setMask(guideMask);
    }
    return text;
  };
  items.forEach((item, index) => {
    const top = viewport.top + (plan.itemTops[index] ?? 0) - scrollOffset;
    if (top < viewport.top + viewport.height && top + item.height > viewport.top) {
      item.paint(top, g, mask);
    }
  });
  if (scrollMetrics !== null) {
    host.drawLegacyOverlayScrollFacade(scrollMetrics);
  }
  if (plan.hasFooter) {
    host.uiButtons.push(host.createLegacyAuthActionButton(
      plan.footer.left + (plan.footer.width / 2), plan.footer.top + (plan.footer.height / 2), plan.footer.width, plan.footer.height,
      view.kind === 'detail' ? LEGACY_SHEET_SHELL_EXIT_LABELS.back : model.closeLabel, () => host.backFromLegacyGuideSheet(), 'primary'
    ));
  }
  return plan.card;
};
