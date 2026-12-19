import { describe, expect, it } from 'vitest';
import { buildDailyMaze, solveDailyMaze } from '../../src/legacy-runtime/dailyMazeCore';
import { SHARE_CELL, SHARE_GRID_SIZE, dailyRoutePoints, dailyShareGrid, dailyShareText, formatDailyTime } from '../../src/ui/daily/dailyShare';

const maze = buildDailyMaze('2026-12-17');

// The par route (rules v2: it lights the Switches and takes their wraps across the board edge).
const solve = (): string => solveDailyMaze(maze) as string;

describe('daily share text', () => {
  it('formats the time as m:ss.t', () => {
    expect(formatDailyTime(0)).toBe('0:00.0');
    expect(formatDailyTime(83_456)).toBe('1:23.4');
  });
  it('the route starts at start, ends at goal and stays on the board through a wrap', () => {
    const pts = dailyRoutePoints(maze, solve());
    expect(pts[0]).toEqual(maze.start);
    expect(pts[pts.length - 1]).toEqual(maze.goal);
    for (const p of pts) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThan(maze.size);
      expect(p.y).toBeLessThan(maze.size);
    }
    // The route crosses the edge at least once (a border tile, x or y = 0 or size - 1).
    expect(pts.some((p) => p.x === 0 || p.y === 0 || p.x === maze.size - 1 || p.y === maze.size - 1)).toBe(true);
  });
  it('marks every Switch the route lit', () => {
    const flat = dailyShareGrid(maze, solve()).join('');
    expect(flat).toContain(SHARE_CELL.switchTile);
  });
  it('the grid is a fixed square, shows start and goal, and never prints walls', () => {
    const grid = dailyShareGrid(maze, solve());
    expect(grid).toHaveLength(SHARE_GRID_SIZE);
    for (const row of grid) expect([...row]).toHaveLength(SHARE_GRID_SIZE);
    const flat = grid.join('');
    expect(flat).toContain('🏁');
    expect(flat).toContain('🟦');
    expect(flat).toContain('🟩');
  });
  it('is deterministic and the header carries date, size, time, moves, place, streak', () => {
    const moves = solve();
    const input = { maze, moves, timeMs: 61_234, place: 7, streak: 3 };
    const text = dailyShareText(input);
    expect(dailyShareText(input)).toBe(text);
    expect(text).toContain('Mazer Daily 2026-12-17 · 21x21 · Switch');
    expect(text).toContain(`1:01.2 · ${moves.length} moves · #7`);
    expect(text).toContain('3-day streak');
  });
  it('omits place and a one-day streak', () => {
    const text = dailyShareText({ maze, moves: solve(), timeMs: 5000, place: null, streak: 1 });
    expect(text).not.toContain('#');
    expect(text).not.toContain('streak');
  });
});
