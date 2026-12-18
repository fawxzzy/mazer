import { type DailyMaze, type DailyPoint } from '../../legacy-runtime/dailyMazeCore';

/**
 * Pure share text for the daily results card (proposal; not wired into the game). No clock, no DOM.
 * The grid is spoiler-free: it squeezes the player's route onto a fixed SHARE_GRID_SIZE square, so it shows the
 * rough shape of the run and never the maze walls.
 */
export const SHARE_GRID_SIZE = 7;

const STEP: Readonly<Record<string, DailyPoint>> = {
  U: { x: 0, y: -1 },
  D: { x: 0, y: 1 },
  L: { x: -1, y: 0 },
  R: { x: 1, y: 0 }
};

export const SHARE_CELL = { visited: '🟩', empty: '⬛', switchTile: '🟨', goal: '🏁', start: '🟦' } as const;

/** Every tile the move string visits, start first. Unknown codes are skipped (the server verifies the real run). */
export const dailyRoutePoints = (maze: DailyMaze, moves: string): DailyPoint[] => {
  const points: DailyPoint[] = [{ x: maze.start.x, y: maze.start.y }];
  let x = maze.start.x;
  let y = maze.start.y;
  for (const code of moves) {
    const step = STEP[code];
    if (!step) continue;
    x += step.x;
    y += step.y;
    points.push({ x, y });
  }
  return points;
};

const bucket = (value: number, size: number): number => Math.min(SHARE_GRID_SIZE - 1, Math.floor((value * SHARE_GRID_SIZE) / size));

export const dailyShareGrid = (maze: DailyMaze, moves: string): string[] => {
  const cells: string[][] = Array.from({ length: SHARE_GRID_SIZE }, () => Array.from({ length: SHARE_GRID_SIZE }, () => SHARE_CELL.empty as string));
  const route = dailyRoutePoints(maze, moves);
  for (const p of route) cells[bucket(p.y, maze.size)]![bucket(p.x, maze.size)] = SHARE_CELL.visited;
  const switchLit = maze.switchTile !== null && route.some((p) => p.x === maze.switchTile!.x && p.y === maze.switchTile!.y);
  if (maze.switchTile && switchLit) cells[bucket(maze.switchTile.y, maze.size)]![bucket(maze.switchTile.x, maze.size)] = SHARE_CELL.switchTile;
  cells[bucket(maze.start.y, maze.size)]![bucket(maze.start.x, maze.size)] = SHARE_CELL.start;
  cells[bucket(maze.goal.y, maze.size)]![bucket(maze.goal.x, maze.size)] = SHARE_CELL.goal;
  return cells.map((row) => row.join(''));
};

export const formatDailyTime = (timeMs: number): string => {
  const total = Math.max(0, Math.round(timeMs));
  const minutes = Math.floor(total / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const tenths = Math.floor((total % 1000) / 100);
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths}`;
};

export interface DailyShareInput {
  maze: DailyMaze;
  moves: string;
  timeMs: number;
  /** Server place; null when the player is outside the placed list or the day is not final. */
  place: number | null;
  streak: number;
}

export const dailyShareText = (input: DailyShareInput): string => {
  const { maze } = input;
  const head = `Mazer Daily ${maze.dateKey} · ${maze.size}x${maze.size}${maze.switchTile ? ' · Switch' : ''}`;
  const stats = `${formatDailyTime(input.timeMs)} · ${input.moves.length} moves${input.place ? ` · #${input.place}` : ''}`;
  const streak = input.streak > 1 ? `\n${input.streak}-day streak` : '';
  return `${head}\n${stats}${streak}\n${dailyShareGrid(maze, input.moves).join('\n')}`;
};
