import { describe, expect, it } from 'vitest';
import { buildDailyMaze } from '../../src/legacy-runtime/dailyMazeCore';
import {
  DAILY_BOARD_LEVEL,
  DAILY_DOCK_TILES,
  DAILY_MAX_TILE_CSS,
  DAILY_MIN_TILE_CSS,
  buildDailyBakeInput,
  dailyWrapBorderTiles,
  lerpDailyPlayer,
  resolveDailyBoardPad,
  resolveDailyCanvasSide,
  resolveDailyTileSize
} from '../../src/ui/daily/dailyPlayBoard';
import { dailyPlayHudLine, DAILY_PLAY_COPY } from '../../src/ui/daily/dailyTryCopy';

// The pure parts of the daily board painter (the canvas part is checked in a real browser). Mon..Sun mazes have 1..3 Switches.
const maze = buildDailyMaze('2026-12-24', '');

describe('daily board fit', () => {
  it('a whole-pixel tile that fits the board plus the dock margin, clamped', () => {
    const tile = resolveDailyTileSize(358, maze.size);
    expect(Number.isInteger(tile)).toBe(true);
    expect(maze.size * tile + 2 * resolveDailyBoardPad(tile)).toBeLessThanOrEqual(358);
    expect(resolveDailyTileSize(0, maze.size)).toBe(DAILY_MIN_TILE_CSS);
    expect(resolveDailyTileSize(Number.NaN, maze.size)).toBe(DAILY_MIN_TILE_CSS);
    expect(resolveDailyTileSize(5000, 15)).toBe(DAILY_MAX_TILE_CSS);
  });
  it('the canvas is square and holds the board plus a pad on every side', () => {
    const tile = 20;
    expect(resolveDailyCanvasSide(15, tile)).toBe(15 * tile + 2 * resolveDailyBoardPad(tile));
    expect(resolveDailyBoardPad(tile)).toBeGreaterThanOrEqual(Math.ceil(tile * DAILY_DOCK_TILES));
  });
  it('fits every weekday size (15..25) at phone width without dropping below the minimum tile', () => {
    for (const day of ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']) {
      const m = buildDailyMaze(day, '');
      const tile = resolveDailyTileSize(358, m.size);
      expect(tile).toBeGreaterThanOrEqual(DAILY_MIN_TILE_CSS);
      expect(resolveDailyCanvasSide(m.size, tile)).toBeLessThanOrEqual(358);
    }
  });
});

describe('daily bake input', () => {
  it('unlit: the maze grid as is, one gate per Switch, no docks, keyline style at the reference level', () => {
    const input = buildDailyBakeInput(maze, maze.switches.map(() => false), 20, 2);
    expect(input).toMatchObject({ devicePixelRatio: 2, height: maze.size, level: DAILY_BOARD_LEVEL, style: 'keyline', tileSize: 20, width: maze.size });
    expect(input.docks).toEqual([]);
    expect(input.grid).toEqual(maze.grid);
    expect(input.gates).toHaveLength(maze.switches.length);
    expect(input.gates?.every((g) => g.lit === false)).toBe(true);
  });
  it('lit: the wrap border tiles turn to floor with a dock beyond the edge; the maze itself is not mutated', () => {
    const before = JSON.stringify(maze.grid);
    const lit = maze.switches.map(() => true);
    const input = buildDailyBakeInput(maze, lit, 20, 1);
    maze.switches.forEach((s) => {
      for (const t of dailyWrapBorderTiles(s.wrap, maze.size)) expect(input.grid[t.y]![t.x]).toBe(true);
    });
    expect(input.docks.length).toBe(maze.switches.length * 2);
    for (const d of input.docks) expect(d.lengthPx).toBeCloseTo(20 * DAILY_DOCK_TILES);
    expect(JSON.stringify(maze.grid)).toBe(before);
    expect(input.gates?.every((g) => g.lit)).toBe(true);
  });
  it('only the lit Switch opens its own wrap', () => {
    if (maze.switches.length < 2) return;
    const lit = maze.switches.map((_, i) => i === 0);
    const input = buildDailyBakeInput(maze, lit, 20, 1);
    expect(input.docks.length).toBe(2);
  });
});

describe('daily player glide', () => {
  it('interpolates one tile and clamps t', () => {
    expect(lerpDailyPlayer({ x: 2, y: 3 }, { x: 3, y: 3 }, 0.5, 15)).toEqual({ x: 2.5, y: 3 });
    expect(lerpDailyPlayer({ x: 2, y: 3 }, { x: 2, y: 4 }, 2, 15)).toEqual({ x: 2, y: 4 });
    expect(lerpDailyPlayer({ x: 2, y: 3 }, { x: 2, y: 4 }, -1, 15)).toEqual({ x: 2, y: 3 });
  });
  it('a wrap crossing snaps (no glide across the board)', () => {
    expect(lerpDailyPlayer({ x: 0, y: 5 }, { x: 14, y: 5 }, 0.3, 15)).toEqual({ x: 14, y: 5 });
    expect(lerpDailyPlayer({ x: 7, y: 14 }, { x: 7, y: 0 }, 0.3, 15)).toEqual({ x: 7, y: 0 });
  });
});

describe('daily HUD line', () => {
  it('keys, switches and moves; singular move; parts that do not exist are left out', () => {
    expect(dailyPlayHudLine({ keysHeld: 1, keysTotal: 2, litCount: 0, moves: 12, switchesTotal: 1 })).toBe('Keys 1/2 · Switches 0/1 · 12 moves');
    expect(dailyPlayHudLine({ keysHeld: 0, keysTotal: 0, litCount: 0, moves: 1, switchesTotal: 0 })).toBe('1 move');
  });
  it('the play copy never promises a later update', () => {
    expect(JSON.stringify(DAILY_PLAY_COPY)).not.toMatch(/later|soon update|comes in/i);
  });
});
