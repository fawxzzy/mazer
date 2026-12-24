/**
 * Guide icon route: the Guide sheet's icons for every board thing come from the ONE mechanic icon registry
 * (src/render/mechanicIcons.ts), the same images the in-flow notice and the coach mark show, drawn by the board's own
 * painters. Glyphs with no board thing (Move, Levels, Online, Menu, Update, In a maze, Sound, Sentry, Hunter) keep the scene's
 * own guide draw (MenuScene.drawLegacyGuideIcon).
 *
 * For goal, start, player, trail, wrap and switch the registry reproduces MenuScene's guide draw call for call
 * (tests/render/mechanic-icons.test.ts runs both), so routing those rows here changes no pixel. Pulse Gate and Shard
 * move from guide-local placeholders to the board art.
 */
import type { LegacyGuideGlyph, LegacyGuideIconSpec } from './legacyGuideContent';
import { LEGACY_GUIDE_SHEET_SIZES } from './legacyGuideSheetPlan';
import type { IconGraphics } from '../render/iconGraphics';
import { DEFAULT_BOARD_TILE_STYLE, type BoardTileStyleId } from '../render/boardTileStyle';
import { drawMechanicIcon, resolveMechanicIconCell, type MechanicIconId } from '../render/mechanicIcons';
import { resolveCoinIconGeometry } from '../render/coinLook';

export const LEGACY_GUIDE_GLYPH_MECHANIC_ICON: Readonly<Partial<Record<LegacyGuideGlyph, MechanicIconId>>> = Object.freeze({
  'goal-star': 'goal',
  'start-marker': 'start',
  'player-block': 'player',
  'trail-swatch': 'trail',
  'wrap-dock': 'wrap',
  'bleed-gate': 'switch',
  'locked-star': 'locked-star',
  'hazard-gate': 'pulse-gate',
  'hazard-shard': 'shard',
  'coin': 'coin'
});

export const resolveLegacyGuideMechanicIcon = (glyph: LegacyGuideGlyph): MechanicIconId | null => (
  LEGACY_GUIDE_GLYPH_MECHANIC_ICON[glyph] ?? null
);

/** The scene surface the route reads (MenuScene; tests pass a stub). */
export interface LegacyGuideIconHost {
  boardTileStyle?: BoardTileStyleId;
  resolveBoardTileBackingScale?: () => number;
  drawLegacyGuideIcon: (icon: LegacyGuideIconSpec, centerX: number, centerY: number, accent: number, graphics: unknown) => void;
}

/**
 * The Guide coin's radius (px): the same size as the still coin the registry draws in a Guide icon, so the spinning sprite that
 * replaces it (coinPlayPresenter.addGuideSpin) sits exactly where the still coin would.
 */
export const resolveLegacyGuideCoinIconRadius = (badgeRadius: number = LEGACY_GUIDE_SHEET_SIZES.badgeSize / 2): number => (
  resolveCoinIconGeometry(0, 0, resolveMechanicIconCell(badgeRadius)).radius
);

export interface LegacyGuideRowIconOptions {
  /** The coin face is a spinning sprite placed on top (the Guide's Coin row): draw only the tile under it, no still coin. */
  readonly coinFaceOverlaid?: boolean;
  /** Badge radius to paint a board-thing icon at (default: the list badge, badgeSize / 2). The Guide detail preview paints it larger. */
  readonly badgeRadius?: number;
}

/** Draws one Guide icon: registry art for board things, the scene's guide draw for the rest. */
export const drawLegacyGuideRowIcon = (
  host: LegacyGuideIconHost,
  icon: LegacyGuideIconSpec,
  centerX: number,
  centerY: number,
  accent: number,
  graphics: IconGraphics,
  options: LegacyGuideRowIconOptions = {}
): void => {
  const mapped = resolveLegacyGuideMechanicIcon(icon.glyph);
  if (mapped === null) {
    host.drawLegacyGuideIcon(icon, centerX, centerY, accent, graphics);
    return;
  }
  const id: MechanicIconId = mapped === 'coin' && options.coinFaceOverlaid === true ? 'tile' : mapped;
  drawMechanicIcon(graphics, id, centerX, centerY, options.badgeRadius ?? (LEGACY_GUIDE_SHEET_SIZES.badgeSize / 2), {
    accent,
    badge: icon.badge,
    env: {
      boardTileStyle: host.boardTileStyle ?? DEFAULT_BOARD_TILE_STYLE,
      devicePixelRatio: typeof host.resolveBoardTileBackingScale === 'function' ? host.resolveBoardTileBackingScale() : 1
    }
  });
};
