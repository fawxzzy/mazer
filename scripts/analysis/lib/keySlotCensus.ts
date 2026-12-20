// Key-slot census (2026-12-20, Zac's picks R15 = B / R16 = D): for one board a player really gets, where does the key slot beside
// the end tile sit on screen (render/keyEndSlot.ts, the same function the scene paints with), and what does it cover?
// Pure and read-only: it builds the shipped maze, the shipped play layout and the shipped HUD frame, and measures.
//
// Hard flags (the slot must never do these):
//   slot-off-screen   any part of the slot's backing is outside the viewport
//   slot-header       the slot's backing overlaps the header furniture: the Menu icon or the coin count (their real rectangles,
//                     hudKeepOutFootprint.ts resolveHudPixelRects without the old key pill). The header ROW itself may be crossed
//                     where nothing is drawn: on a 320 px phone the end tile can sit in the free gap between the coin count and Menu.
//   slot-over-star    the slot's backing overlaps the end tile
// Soft counts (the slot steps back to 38% alpha for the player and the uncollected keys, resolveShardHudAlpha):
//   overStart / overKeys / overCoins   cells whose CENTRE lies under the slot's backing
import { applyLegacyGatedKeys } from '../../../src/legacy-runtime/legacyGatedKeyRun';
import { resolveLegacyPlayLayoutForGrid } from '../../../src/legacy-runtime/legacyBoardFullHeight';
import { planLegacyCoins } from '../../../src/legacy-runtime/legacyCoinPlan';
import type { LegacyMazeSnapshot } from '../../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../../src/legacy-runtime/legacyMazeGenerationJob';
import { resolveLegacyMazeRenderFrameFor } from '../../../src/legacy-runtime/legacyMazeRenderFrame';
import { resolveLegacyProgressionScaleDetail } from '../../../src/legacy-runtime/legacyProgression';
import { resolveFootprintHeader, resolveHudPixelRects } from '../../../src/render/hudKeepOutFootprint';
import { resolveKeyEndSlot, type KeyEndSlotLayout } from '../../../src/render/keyEndSlot';
import { resolveKeySlotAvoidRects, resolveShardHudFrame } from '../../../src/render/shardPlayPresenter';
import { createShippedPlayJobInput, installShardsLikePlay, type ShardSweepViewport } from './shardPlacementSweep';
import { trackForLevel } from './progressionLadderSampling';

export interface KeySlotCensusRow {
  readonly level: number;
  readonly vp: string;
  readonly seed: number;
  readonly above: boolean;
  readonly tilePx: number;
  readonly slot: Pick<KeyEndSlotLayout, 'left' | 'top' | 'width' | 'height'>;
  /** The slot's top edge is inside the header row (allowed where nothing is drawn; counted so a spread shows). */
  readonly inHeaderBand: boolean;
  readonly overStart: boolean;
  readonly overKeys: number;
  readonly overCoins: number;
  readonly flags: readonly string[];
}

const BOARD_SCALE_SETTING = 50;

/** One board exactly as play builds it, then the slot over it. Null when the level carries no key (no lock, no slot). */
export const runKeySlotCensusBoard = (level: number, viewport: ShardSweepViewport, seed: number): KeySlotCensusRow | null => {
  const source = runLegacyMazeGenerationJob(createShippedPlayJobInput(level, viewport, seed)) as LegacyMazeSnapshot;
  const maze = applyLegacyGatedKeys(source, { mode: 'play', level, hazardLayerOn: true });
  const { run } = installShardsLikePlay(maze, level);
  const keys = run.describe().cells;
  if (keys.length === 0) return null;
  const { scale } = resolveLegacyProgressionScaleDetail(BOARD_SCALE_SETTING, trackForLevel(level), {
    surface: 'play', viewport: { width: viewport.width, height: viewport.height, useFloatingTouchControls: true }
  });
  const vp = { width: viewport.width, height: viewport.height, browserMobileParity: false };
  const layout = resolveLegacyPlayLayoutForGrid(vp, scale, BOARD_SCALE_SETTING, maze.width, maze.height);
  const frame = resolveLegacyMazeRenderFrameFor(layout.boardLeft, layout.boardTop, layout.boardWidth, layout.boardHeight, maze.width, maze.height);
  const header = resolveFootprintHeader(layout);
  const hud = resolveShardHudFrame(header);
  if (hud === null) return null;
  const centre = (p: { x: number; y: number }) => ({ x: frame.boardLeft + ((p.x + 0.5) * frame.tileSize), y: frame.boardTop + ((p.y + 0.5) * frame.tileSize) });
  const slot = resolveKeyEndSlot({ star: centre(maze.goal), tile: frame.tileSize, headerBottom: hud.top + hud.size, viewHeight: Number.POSITIVE_INFINITY, avoid: resolveKeySlotAvoidRects(header) });
  if (slot === null) return null;
  const under = (p: { x: number; y: number }): boolean => {
    const c = centre(p);
    return c.x >= slot.left && c.x <= slot.left + slot.width && c.y >= slot.top && c.y <= slot.top + slot.height;
  };
  const coins = planLegacyCoins(maze, { level, avoid: keys }).coins;
  const flags: string[] = [];
  if (slot.left < 0 || slot.top < 0 || slot.left + slot.width > viewport.width || slot.top + slot.height > viewport.height) flags.push('slot-off-screen');
  const overlaps = (r: { left: number; top: number; right: number; bottom: number }): boolean => (
    slot.left < r.right && slot.left + slot.width > r.left && slot.top < r.bottom && slot.top + slot.height > r.top
  );
  if (resolveHudPixelRects(layout, 0, undefined, level).some(overlaps)) flags.push('slot-header');
  const star = centre(maze.goal);
  const half = frame.tileSize / 2;
  if (slot.top < star.y + half && slot.top + slot.height > star.y - half && slot.left < star.x + half && slot.left + slot.width > star.x - half) flags.push('slot-over-star');
  return {
    level, vp: viewport.name, seed, above: slot.above, tilePx: frame.tileSize,
    slot: { left: slot.left, top: slot.top, width: slot.width, height: slot.height },
    inHeaderBand: slot.top < hud.top + hud.size,
    overStart: under(maze.start), overKeys: keys.filter(under).length, overCoins: coins.filter(under).length, flags
  };
};

