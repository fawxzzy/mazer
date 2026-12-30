// Test helper (not a test): the Daily device shape a REAL screen produces, resolved with the game's own functions in the order
// MenuScene.resolveDailyDeviceShape reads them (scale options -> scale and fraction -> aspect ratio -> generation profile ->
// full-height growth -> HUD keep-out). It mirrors the scene the way scripts/analysis/lib/shardPlacementSweep.ts does for
// Endless, and adds the Daily's own inputs (the day's track, level and key stage) and the safe area / browser-mobile-parity
// that the scene passes. Importing it needs `vi.mock('phaser', ...)` (the HUD footprint reads the Phaser-backed pill layout).
import { resolveLegacyFullHeightGrowth } from '../../src/legacy-runtime/legacyBoardFullHeight';
import { shouldUseLegacyBrowserMobileParity } from '../../src/legacy-runtime/legacyBrowserMobileParity';
import { resolveLegacyGatedKeyCount } from '../../src/legacy-runtime/legacyGatedKeyRun';
import { resolveLegacyBuildGridSize } from '../../src/legacy-runtime/legacyGenerationLifecycle';
import { resolveLegacyMenuBoardAspectRatio, resolveLegacyMenuLayout } from '../../src/legacy-runtime/legacyMenuLayout';
import {
  LEGACY_PROGRESSION_PHONE_MENU_MAX_WIDTH,
  resolveLegacyMazeGenerationProfileForProgression,
  resolveLegacyProgressionScaleDetail
} from '../../src/legacy-runtime/legacyProgression';
import { DAILY_MODE_CONFIG, resolveMazerModeInputs, type MazerModeKey } from '../../src/legacy-runtime/mazerGeneratorModes';
import type { MazerDeviceShape } from '../../src/legacy-runtime/mazerGeneratorReplay';
import { resolveLegacyPlayHudKeepOut } from '../../src/render/hudKeepOutFootprint';

/** The board-scale setting every device holds (the retired Board Zoom; MAZER_BASE_SCALE). */
const BOARD_SCALE_SETTING = 50;
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export interface ScreenSafeArea {
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly left?: number;
}

export interface RealScreen {
  readonly width: number;
  readonly height: number;
  readonly safeArea?: ScreenSafeArea;
  /** A desktop browser window 431..600 px wide and taller than wide plays with the phone layout (no touch, no coarse pointer). */
  readonly browserMobileParity?: boolean;
}

/** The shape the Daily client sends from `screen` for `key`, or null when the day builds no maze. */
export const dailyShapeForScreen = (key: MazerModeKey, screen: RealScreen): MazerDeviceShape | null => {
  const inputs = resolveMazerModeInputs(DAILY_MODE_CONFIG, key);
  if (inputs === null) return null;
  const { track, level, exposureStage } = inputs;
  const parity = screen.browserMobileParity ?? shouldUseLegacyBrowserMobileParity({ height: screen.height, width: screen.width }, { matchMedia: () => ({ matches: false }) });
  const safeArea = screen.safeArea ?? { bottom: 0, left: 0, right: 0, top: 0 };
  // MenuScene.resolveLegacyProgressionScaleOptionsForMode('play')
  const scaleOptions = {
    surface: 'play' as const,
    viewport: { height: screen.height, safeArea, useFloatingTouchControls: true, width: parity ? LEGACY_PROGRESSION_PHONE_MENU_MAX_WIDTH : screen.width }
  };
  const { scale, fraction, sizeRule } = resolveLegacyProgressionScaleDetail(BOARD_SCALE_SETTING, track, scaleOptions);
  // MenuScene.resolveLegacyBoardAspectRatioForMode('play', scale)
  const layoutOptions = { browserMobileParity: parity, knownCellScale: scale, menuActionMode: 'guest' as const, safeArea, useFloatingTouchControls: true };
  const seedAspect = resolveLegacyMenuBoardAspectRatio(screen.width, screen.height, BOARD_SCALE_SETTING, 'play', layoutOptions);
  const root = Math.sqrt(seedAspect);
  const probe = resolveLegacyMenuLayout(
    screen.width, screen.height, BOARD_SCALE_SETTING, Math.max(1, Math.round(scale * root)), Math.max(1, Math.round(scale / root)), 'play', layoutOptions
  );
  const aspectRatio = probe.boardWidth <= 0 || probe.boardHeight <= 0 ? seedAspect : clamp(probe.boardWidth / probe.boardHeight, 0.45, 2.2);
  // MenuScene.resolveLegacyMazeGenerationProfileForMode('play'), without the Level 1 shape (the Daily is never level 1)
  const profile = resolveLegacyMazeGenerationProfileForProgression(track, { fraction, sizeRule });
  const viewport = { browserMobileParity: parity, height: screen.height, safeArea, width: screen.width };
  const gridGrowth = resolveLegacyFullHeightGrowth({ aspectRatio, boardScaleSetting: BOARD_SCALE_SETTING, minGridAxis: profile.minGridAxis, scale, viewport });
  const grown = gridGrowth.rows > 0 || gridGrowth.cols > 0 ? { ...profile, gridGrowth } : profile;
  const keepOut = resolveLegacyPlayHudKeepOut({
    boardScaleSetting: BOARD_SCALE_SETTING,
    gridSize: resolveLegacyBuildGridSize('play', scale, grown, aspectRatio),
    keyCount: resolveLegacyGatedKeyCount(level, exposureStage),
    level,
    scale,
    viewport
  });
  return {
    aspectRatio,
    fraction,
    gridGrowth: grown.gridGrowth === undefined ? null : { cols: grown.gridGrowth.cols, rows: grown.gridGrowth.rows },
    hudKeepOut: keepOut === undefined ? null : keepOut.map((rect) => ({ ...rect })),
    scale
  };
};
