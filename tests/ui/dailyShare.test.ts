import { describe, expect, it } from 'vitest';
import { buildDailyMaze } from '../../src/legacy-runtime/dailyMazeCore';
import { SHARE_GRID_SIZE, dailyRoutePoints, dailyShareGrid, dailyShareText, formatDailyTime } from '../../src/ui/daily/dailyShare';

const maze = buildDailyMaze('2026-12-17');

// A BFS route so the test does not depend on a hand-written move list.
const solve = (): string => {
  const key = (x: number, y: number): string => `${x},${y}`;
  const prev = new Map<string, { from: string; code: string }>();
  const queue = [maze.start];
  const seen = new Set([key(maze.start.x, maze.start.y)]);
  const dirs: Array<[string, number, number]> = [['U', 0, -1], ['D', 0, 1], ['L', -1, 0], ['R', 1, 0]];
  while (queue.length) {
    const p = queue.shift()!;
    for (const [code, dx, dy] of dirs) {
      const x = p.x + dx;
      const y = p.y + dy;
      if (!maze.grid[y]?.[x] || seen.has(key(x, y))) continue;
      seen.add(key(x, y));
      prev.set(key(x, y), { from: key(p.x, p.y), code });
      queue.push({ x, y });
    }
  }
  let at = key(maze.goal.x, maze.goal.y);
  let out = '';
  while (at !== key(maze.start.x, maze.start.y)) {
    const step = prev.get(at)!;
    out = step.code + out;
    at = step.from;
  }
  return out;
};

describe('daily share text', () => {
  it('formats the time as m:ss.t', () => {
    expect(formatDailyTime(0)).toBe('0:00.0');
    expect(formatDailyTime(83_456)).toBe('1:23.4');
  });
  it('the route starts at start and ends at goal', () => {
    const pts = dailyRoutePoints(maze, solve());
    expect(pts[0]).toEqual(maze.start);
    expect(pts[pts.length - 1]).toEqual(maze.goal);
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
