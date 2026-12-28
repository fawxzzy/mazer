import {
  bakeBoardTiles,
  computeChipTileAt,
  drawBoardMarkers,
  type BoardTileBakeInput,
  type BoardTileBakeResult,
  type BoardTileDock,
  type ChipTileGeometry,
  type TileBakeContext2D,
  type TileBakeSurface
} from '../../render/boardTileBake';
import { setDomCanvasCssSize } from '../../render/domCanvasCssSize';
import { clampBoardDevicePixelRatio } from '../../render/boardTileStyle';
import { KEYLINE_REFERENCE_LEVEL } from '../../render/boardKeylineTone';
import { CanvasIconGraphics, type IconCanvasTarget } from '../../render/iconGraphics';
import { SHARD_TONE_REST, drawShardGem, resolveShardBoardGlyph } from '../../render/shardLook';
import type { DailyMaze, DailyWrap } from '../../legacy-runtime/dailyMazeCore';
import { isDailyWrapBorderTile, type DailyPlayStateSnapshot } from '../../legacy-runtime/dailyPlayState';

/**
 * The daily play board painter (MAZER-CHAL-001, lane DAILY-SCENE 2026-12-24): the real game's board look on a plain DOM
 * canvas, no Phaser. It reuses the game's own pieces so the daily maze looks like the maze the player knows:
 * `bakeBoardTiles` (tile style Keyline, the colour ramp of level 13), `drawBoardMarkers` (the start and goal tiles and the
 * player in their real skins) and `drawShardGem` (the key). A Switch is a baked gate tile (the Socket plate); once lit its
 * wrap's two border tiles become floor with a dock beyond the edge, like a bleed gate on the Endless board.
 *
 * The pure helpers (bake input, fit, lerp) are tested without a canvas; `createDailyBoardPainter` needs a canvas element.
 */

/** The ramp colour of the daily board (the Keyline reference level, boardKeylineTone.ts). One look for every day. */
export const DAILY_BOARD_LEVEL = KEYLINE_REFERENCE_LEVEL;
export const DAILY_MIN_TILE_CSS = 6;
export const DAILY_MAX_TILE_CSS = 40;
/** The tile floor of a FROZEN board (the redo finish, input locked): it may shrink below the play floor to stay above the popup. */
export const DAILY_FROZEN_MIN_TILE_CSS = 4;
/** A lit wrap's dock beyond the board edge, in tiles. */
export const DAILY_DOCK_TILES = 0.6;
/** One step glides over this long (ms); the pace gate (dailyPlayInput.ts) is longer, so a step always finishes first. */
export const DAILY_STEP_GLIDE_MS = 60;

/** The tile size (whole css px) that fits `size` tiles plus the dock margin in `availableCssWidth`. */
export const resolveDailyTileSize = (availableCssWidth: number, size: number, minTile = DAILY_MIN_TILE_CSS): number => {
  if (!Number.isFinite(availableCssWidth) || availableCssWidth <= 0 || size <= 0) return minTile;
  const tile = Math.floor(availableCssWidth / (size + 2 * DAILY_DOCK_TILES + 0.4));
  return Math.max(minTile, Math.min(DAILY_MAX_TILE_CSS, tile));
};

/** Margin round the board that holds a lit wrap's dock (css px, whole). */
export const resolveDailyBoardPad = (tileCss: number): number => Math.ceil(tileCss * DAILY_DOCK_TILES) + 2;

/** The square canvas side (css px) for a board of `size` tiles of `tileCss`. */
export const resolveDailyCanvasSide = (size: number, tileCss: number): number => (size * tileCss) + (2 * resolveDailyBoardPad(tileCss));

export const dailyWrapBorderTiles = (wrap: DailyWrap, size: number): Array<{ x: number; y: number; side: BoardTileDock['side'] }> => (
  wrap.axis === 'horizontal'
    ? [{ side: 'left', x: 0, y: wrap.line }, { side: 'right', x: size - 1, y: wrap.line }]
    : [{ side: 'top', x: wrap.line, y: 0 }, { side: 'bottom', x: wrap.line, y: size - 1 }]
);

/** The game's bake input for the daily board with these Switches lit (a lit wrap's border tiles are floor + a dock). */
export const buildDailyBakeInput = (maze: DailyMaze, lit: readonly boolean[], tileSize: number, devicePixelRatio: number): BoardTileBakeInput => {
  const { size } = maze;
  const grid = maze.grid.map((row) => row.slice());
  const docks: BoardTileDock[] = [];
  maze.switches.forEach((s, i) => {
    if (lit[i] !== true) return;
    for (const tile of dailyWrapBorderTiles(s.wrap, size)) {
      if (!isDailyWrapBorderTile(s.wrap, size, tile.x, tile.y)) continue;
      (grid[tile.y] as boolean[])[tile.x] = true;
      docks.push({ lengthPx: tileSize * DAILY_DOCK_TILES, side: tile.side, x: tile.x, y: tile.y });
    }
  });
  return {
    devicePixelRatio,
    docks,
    gates: maze.switches.map((s, i) => ({ lit: lit[i] === true, x: s.tile.x, y: s.tile.y })),
    goal: maze.goal,
    grid,
    height: size,
    level: DAILY_BOARD_LEVEL,
    start: maze.start,
    style: 'keyline',
    tileSize,
    width: size
  };
};

/** The player's drawn position: `t` 0..1 from the previous tile to the current one (a wrap crossing snaps, no glide). */
export const lerpDailyPlayer = (
  from: { x: number; y: number },
  to: { x: number; y: number },
  t: number,
  size: number
): { x: number; y: number } => {
  if (Math.abs(to.x - from.x) > 1 || Math.abs(to.y - from.y) > 1 || size <= 0) return { x: to.x, y: to.y };
  const k = Math.max(0, Math.min(1, t));
  return { x: from.x + ((to.x - from.x) * k), y: from.y + ((to.y - from.y) * k) };
};

export interface DailyBoardPainterOptions {
  readonly canvas: HTMLCanvasElement;
  readonly maze: DailyMaze;
  readonly doc?: Document;
}

export interface DailyBoardFrame {
  readonly play: Pick<DailyPlayStateSnapshot, 'lit' | 'held'>;
  /** The drawn player cell (fractional while a step glides). */
  readonly player: { x: number; y: number };
}

export interface DailyBoardPainter {
  /** Size the canvas for `availableCssWidth` at this device pixel ratio. Returns the tile size used. */
  /** `minTile`: the tile floor (default the play floor, DAILY_MIN_TILE_CSS). */
  fit(availableCssWidth: number, devicePixelRatio: number, minTile?: number): number;
  draw(frame: DailyBoardFrame): void;
  /** CSS px per tile of the current fit (0 before the first fit). */
  tileCss(): number;
}

export const createDailyBoardPainter = (options: DailyBoardPainterOptions): DailyBoardPainter => {
  const { canvas, maze } = options;
  const doc = options.doc ?? document;
  let tile = 0;
  let dpr = 1;
  let bakedKey = '';
  let bake: BoardTileBakeResult<HTMLCanvasElement> | null = null;
  let startTile: ChipTileGeometry | null = null;
  let goalTile: ChipTileGeometry | null = null;

  const factory = (pixelWidth: number, pixelHeight: number): TileBakeSurface<HTMLCanvasElement> => {
    const surface = doc.createElement('canvas');
    surface.width = Math.max(1, pixelWidth);
    surface.height = Math.max(1, pixelHeight);
    const ctx = surface.getContext('2d');
    if (!ctx) throw new Error('daily board: 2D canvas context unavailable');
    return { canvas: surface, ctx: ctx as unknown as TileBakeSurface<HTMLCanvasElement>['ctx'] };
  };

  const rebake = (lit: readonly boolean[]): void => {
    const key = `${tile}|${dpr}|${lit.map((l) => (l ? '1' : '0')).join('')}`;
    if (bake !== null && key === bakedKey) return;
    const input = buildDailyBakeInput(maze, lit, tile, dpr);
    bake = bakeBoardTiles(input, factory);
    startTile = computeChipTileAt(input, maze.start);
    goalTile = computeChipTileAt(input, maze.goal);
    bakedKey = key;
  };

  return {
    draw: (frame) => {
      if (tile <= 0) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      rebake(frame.play.lit);
      if (bake === null) return;
      const pad = resolveDailyBoardPad(tile);
      const side = resolveDailyCanvasSide(maze.size, tile);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, side, side);
      ctx.drawImage(bake.canvas, pad - bake.originX, pad - bake.originY, bake.width, bake.height);
      // Keys not taken yet: the game's gem, fitted to the tile (shardLook.ts).
      const glyph = resolveShardBoardGlyph(tile);
      const gems = new CanvasIconGraphics(ctx as unknown as IconCanvasTarget);
      maze.keys.forEach((k, i) => {
        if (frame.play.held[i] === true) return;
        drawShardGem(gems, pad + ((k.x + 0.5) * tile), pad + ((k.y + 0.5) * tile), glyph.halfHeight, glyph.halfWidth, 1, glyph.keylinePx, SHARD_TONE_REST);
      });
      drawBoardMarkers(ctx as unknown as TileBakeContext2D, {
        devicePixelRatio: dpr,
        endpointTimeMs: 0,
        goal: maze.goal,
        goalTile,
        originX: pad,
        originY: pad,
        player: frame.player,
        reducedMotion: true,
        start: maze.start,
        startTile,
        style: 'keyline',
        tileSize: tile
      });
    },
    fit: (availableCssWidth, devicePixelRatio, minTile) => {
      tile = resolveDailyTileSize(availableCssWidth, maze.size, minTile);
      dpr = clampBoardDevicePixelRatio(devicePixelRatio);
      const side = resolveDailyCanvasSide(maze.size, tile);
      canvas.width = Math.round(side * dpr);
      canvas.height = Math.round(side * dpr);
      setDomCanvasCssSize(canvas, `${side}px`);
      bakedKey = '';
      return tile;
    },
    tileCss: () => tile
  };
};
