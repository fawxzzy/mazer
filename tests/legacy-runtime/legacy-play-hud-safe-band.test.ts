import { describe, expect, test, vi } from 'vitest';
import { createShippedPlayJobInput } from '../../scripts/analysis/lib/shardPlacementSweep';
import { resolveLegacyPlayLayoutForGrid } from '../../src/legacy-runtime/legacyBoardFullHeight';
import { resolveLegacyGatedKeyCount } from '../../src/legacy-runtime/legacyGatedKeyRun';
import { resolveLegacyBuildGridSize } from '../../src/legacy-runtime/legacyGenerationLifecycle';
import { resolveLegacyMazeRenderFrameFor } from '../../src/legacy-runtime/legacyMazeRenderFrame';
import {
  resolveLegacyMenuBoardAspectRatio,
  resolveLegacyMenuLayout,
  type LegacyMenuLayoutOptions
} from '../../src/legacy-runtime/legacyMenuLayout';
import { resolveHudPixelRects } from '../../src/render/hudKeepOutFootprint';

vi.mock('phaser', () => ({ default: { Renderer: { Canvas: { SetTransform: () => true } } } }));

/*
 * HUD safe band (design-batch B item 4, 2026-12-19; new-player playthrough F4). Root cause: the floating-controls play
 * board started a 4 px hair below the top edge, so its top rows ran under the Menu icon and the coin/key counters (L2
 * player under the Menu icon, L13 corridor under the coin pill). The keep-out footprint only kept the START, END and keys
 * out; corridors and the player still went under the HUD. With reservePlayHudBand the portrait play board starts below the
 * HUD lane, so no tile centre at all (start, end star, keys, corridors) can sit under a HUD rect.
 */

const VIEWPORTS = [
  { name: '390x844', width: 390, height: 844, safeArea: undefined },
  { name: '320x568', width: 320, height: 568, safeArea: undefined },
  // A notched phone: the band sits under the safe-area top, the bottom keeps the home-indicator inset.
  { name: '390x844 notch', width: 390, height: 844, safeArea: { top: 47, bottom: 34 } }
] as const;
// No keys, coins, one to four keys (two-row pill) and past the key ladder.
const LEVELS = [1, 2, 13, 20, 100, 250, 283, 400];

const bandOptions = (safeArea?: { top?: number; bottom?: number }): LegacyMenuLayoutOptions => ({
  browserMobileParity: false,
  menuActionMode: 'guest',
  reservePlayHudBand: true,
  safeArea,
  useFloatingTouchControls: true
});

const tileCentresUnderHud = (
  layout: ReturnType<typeof resolveLegacyMenuLayout>,
  gridWidth: number,
  gridHeight: number,
  keyCount: number,
  level: number
): string[] => {
  const frame = resolveLegacyMazeRenderFrameFor(layout.boardLeft, layout.boardTop, layout.boardWidth, layout.boardHeight, gridWidth, gridHeight);
  const rects = resolveHudPixelRects(layout, keyCount, undefined, level);
  const hits: string[] = [];
  for (let y = 0; y < gridHeight; y += 1) {
    for (let x = 0; x < gridWidth; x += 1) {
      const cx = frame.boardLeft + ((x + 0.5) * frame.tileSize);
      const cy = frame.boardTop + ((y + 0.5) * frame.tileSize);
      if (rects.some((r) => cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom)) hits.push(`${x},${y}`);
    }
  }
  return hits;
};

describe('play HUD safe band: no tile centre under a HUD rect', () => {
  for (const vp of VIEWPORTS) {
    for (const level of LEVELS) {
      test(`${vp.name} L${level}: shipped grid`, () => {
        const input = createShippedPlayJobInput(level, { name: vp.name, width: vp.width, height: vp.height }, 11);
        const grid = resolveLegacyBuildGridSize('play', input.scale, input.profile, input.aspectRatio);
        const keyCount = resolveLegacyGatedKeyCount(level);
        const banded = resolveLegacyMenuLayout(vp.width, vp.height, 50, grid.width, grid.height, 'play', { ...bandOptions(vp.safeArea), knownCellScale: input.scale });
        expect(tileCentresUnderHud(banded, grid.width, grid.height, keyCount, level)).toEqual([]);
        // The board starts at the HUD lane's bottom edge (or lower) and ends above the home-indicator inset.
        const hud = banded.lanes.hud;
        expect(hud).not.toBeNull();
        expect(banded.boardTop).toBeGreaterThanOrEqual(hud!.bottom);
        expect(banded.boardTop + banded.boardHeight).toBeLessThanOrEqual(vp.height - (vp.safeArea?.bottom ?? 0));
        expect(banded.boardLeft).toBeGreaterThanOrEqual(0);
        expect(banded.boardLeft + banded.boardWidth).toBeLessThanOrEqual(vp.width);
      });
    }
  }

  test('non-vacuous: without the band the top rows DO run under the HUD on the playthrough screens', () => {
    for (const [vp, level] of [[VIEWPORTS[0], 2], [VIEWPORTS[0], 13], [VIEWPORTS[1], 2]] as const) {
      const input = createShippedPlayJobInput(level, { name: vp.name, width: vp.width, height: vp.height }, 11);
      const grid = resolveLegacyBuildGridSize('play', input.scale, input.profile, input.aspectRatio);
      const viewport = { width: vp.width, height: vp.height, browserMobileParity: false };
      const unbanded = resolveLegacyPlayLayoutForGrid(viewport, input.scale, 50, grid.width, grid.height);
      expect(tileCentresUnderHud(unbanded, grid.width, grid.height, resolveLegacyGatedKeyCount(level), level).length).toBeGreaterThan(0);
    }
  });

  test('endless-size sweep: any portrait grid from 7x7 to 45x99 stays clear of the HUD with four keys showing', () => {
    for (const vp of VIEWPORTS) {
      for (let w = 7; w <= 45; w += 2) {
        for (let h = 7; h <= 99; h += 4) {
          const layout = resolveLegacyMenuLayout(vp.width, vp.height, 50, w, h, 'play', bandOptions(vp.safeArea));
          expect(tileCentresUnderHud(layout, w, h, 4, 400), `${vp.name} ${w}x${h}`).toEqual([]);
        }
      }
    }
  });
});

describe('play HUD safe band: generation inputs are untouched', () => {
  test('the aspect ratio the generator targets ignores the band', () => {
    for (const vp of VIEWPORTS) {
      const base = { browserMobileParity: false, menuActionMode: 'guest', safeArea: vp.safeArea, useFloatingTouchControls: true } as const;
      expect(resolveLegacyMenuBoardAspectRatio(vp.width, vp.height, 50, 'play', { ...base, reservePlayHudBand: true }))
        .toBe(resolveLegacyMenuBoardAspectRatio(vp.width, vp.height, 50, 'play', base));
    }
  });

  test('the band only moves and shrinks the board: same grid, menu surface and landscape unchanged', () => {
    const plain = resolveLegacyMenuLayout(390, 844, 50, 21, 45, 'play', { ...bandOptions(), reservePlayHudBand: false });
    const banded = resolveLegacyMenuLayout(390, 844, 50, 21, 45, 'play', bandOptions());
    expect(banded.boardTop).toBeGreaterThan(plain.boardTop);
    expect(banded.tileSize).toBeLessThanOrEqual(plain.tileSize);
    expect(banded.lanes.hud).toEqual(plain.lanes.hud);
    expect(resolveLegacyMenuLayout(390, 844, 50, 21, 45, 'menu', bandOptions()))
      .toEqual(resolveLegacyMenuLayout(390, 844, 50, 21, 45, 'menu', { ...bandOptions(), reservePlayHudBand: false }));
    expect(resolveLegacyMenuLayout(844, 390, 50, 45, 21, 'play', bandOptions()))
      .toEqual(resolveLegacyMenuLayout(844, 390, 50, 45, 21, 'play', { ...bandOptions(), reservePlayHudBand: false }));
  });
});
