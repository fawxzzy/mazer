import { buildDailyMaze, dailyDateKeyForInstant, dailyWeekday, type DailyMaze } from '../../legacy-runtime/dailyMazeCore';
import type { DailyDoneLook, DailyLabView } from '../../legacy-runtime/legacyDailyLab';
import type { DailyBoardRow, DailyScreenModel } from './dailyScreen';
import { dailyShareGrid, dailyShareText } from './dailyShare';

/**
 * Sample data for the daily maze LAB (MAZER-CHAL-001 PR 3). The server is not live (the SQL proposal is not applied),
 * so the board, place and coins are fixed samples; the maze is today's real maze (unsalted) and each sample run is a real
 * route on it (7th: the par route through the Switch door; 412th: the plain route with side trips), so the done images
 * draw runs that really replay. Pure: the clock comes in.
 */
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const NAMES = ['mazefox', 'Player 3f2a', 'quietlynx', 'nightowl', 'Player 91bc', 'greenlamp', 'tinker', 'Player 07de', 'northwind', 'bluejay'];
export const DAILY_LAB_FIELD = 1_310;
export const DAILY_LAB_DEFAULT_STREAK = 3;
export const DAILY_LAB_OUT_EXTRA_STEPS = 40;

const STEPS: readonly [string, number, number][] = [['U', 0, -1], ['D', 0, 1], ['L', -1, 0], ['R', 1, 0]];

type Point = { readonly x: number; readonly y: number };

const isOpen = (maze: DailyMaze, x: number, y: number, doorOpen: boolean): boolean => (
  maze.grid[y]?.[x] === true || (doorOpen && maze.doorTile !== null && maze.doorTile.x === x && maze.doorTile.y === y)
);

// BFS step string from `from` to `to`; `avoid` tiles are never entered (the goal, on a leg that must not finish).
const shortestLeg = (maze: DailyMaze, from: Point, to: Point, doorOpen: boolean, avoid: Point | null = null): string | null => {
  const { size } = maze;
  const prev = new Map<number, [number, string]>();
  const key = (x: number, y: number): number => (y * size) + x;
  const queue: [number, number][] = [[from.x, from.y]];
  prev.set(key(from.x, from.y), [-1, '']);
  for (let head = 0; head < queue.length; head += 1) {
    const [x, y] = queue[head]!;
    if (x === to.x && y === to.y) break;
    for (const [code, dx, dy] of STEPS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!isOpen(maze, nx, ny, doorOpen) || prev.has(key(nx, ny)) || (avoid !== null && avoid.x === nx && avoid.y === ny)) continue;
      prev.set(key(nx, ny), [key(x, y), code]);
      queue.push([nx, ny]);
    }
  }
  let at = key(to.x, to.y);
  if (!prev.has(at)) return null;
  const codes: string[] = [];
  while (at !== key(from.x, from.y)) {
    const [back, code] = prev.get(at)!;
    codes.push(code);
    at = back;
  }
  return codes.reverse().join('');
};

/** Shortest move string from start to goal on floor tiles (door shut). Empty when there is none. */
export const dailyShortestMoves = (maze: DailyMaze): string => shortestLeg(maze, maze.start, maze.goal, false) ?? '';

/** The par route: on a Switch day, start to the Switch, then through the opened door to the goal; else the plain route. */
export const dailyBestMoves = (maze: DailyMaze): string => {
  const plain = dailyShortestMoves(maze);
  if (maze.switchTile === null) return plain;
  const toSwitch = shortestLeg(maze, maze.start, maze.switchTile, false, maze.goal);
  const toGoal = shortestLeg(maze, maze.switchTile, maze.goal, true);
  if (toSwitch === null || toGoal === null) return plain;
  const best = toSwitch + toGoal;
  return best.length < plain.length ? best : plain;
};

const REVERSE: Readonly<Record<string, string>> = { D: 'U', L: 'R', R: 'L', U: 'D' };

/**
 * A slower sample run: the plain route with out-and-back side trips into branches (never onto the goal), added until
 * at least `extra` steps were added. Every side trip retraces its own tiles, so the result still replays.
 */
export const dailyDetourMoves = (maze: DailyMaze, extra: number): string => {
  const base = dailyShortestMoves(maze);
  const onRoute = new Set<number>();
  const tiles: Point[] = [maze.start];
  for (const code of base) {
    const [, dx, dy] = STEPS.find(([c]) => c === code)!;
    const last = tiles[tiles.length - 1]!;
    tiles.push({ x: last.x + dx, y: last.y + dy });
  }
  for (const t of tiles) onRoute.add((t.y * maze.size) + t.x);
  let added = 0;
  let out = '';
  for (let i = 0; i < base.length; i += 1) {
    const here = tiles[i]!;
    if (added < extra) {
      for (const [code, dx, dy] of STEPS) {
        const first = { x: here.x + dx, y: here.y + dy };
        if (!isOpen(maze, first.x, first.y, false) || onRoute.has((first.y * maze.size) + first.x)) continue;
        // Walk the side corridor (first open tile off the route each step, no tile twice), then retrace it.
        const trip: string[] = [code];
        const seen = new Set<number>([(first.y * maze.size) + first.x]);
        let at = first;
        // Out and back costs twice the trip, so a trip is at most half of what is still missing.
        while (trip.length < Math.ceil((extra - added) / 2)) {
          const next = STEPS.find(([, sx, sy]) => {
            const k = ((at.y + sy) * maze.size) + at.x + sx;
            return isOpen(maze, at.x + sx, at.y + sy, false) && !seen.has(k) && !onRoute.has(k);
          });
          if (!next) break;
          at = { x: at.x + next[1], y: at.y + next[2] };
          seen.add((at.y * maze.size) + at.x);
          trip.push(next[0]);
        }
        out += trip.join('') + trip.slice().reverse().map((c) => REVERSE[c]).join('');
        added += trip.length * 2;
        break;
      }
    }
    out += base[i];
  }
  return out;
};

export const ordinal = (n: number): string => {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
};

export interface DailyLabModelInput {
  readonly nowMs: number;
  readonly view: DailyLabView;
  readonly doneLook: DailyDoneLook;
  readonly streak: number;
}

export const buildDailyLabModel = (input: DailyLabModelInput): DailyScreenModel => {
  const dateKey = dailyDateKeyForInstant(input.nowMs);
  const maze = buildDailyMaze(dateKey);
  const out = input.view === 'out';
  const best = dailyBestMoves(maze);
  // 7th: the par route (Switch taken). 412th: the plain route with side trips, about 40 steps slower.
  const moves = out ? dailyDetourMoves(maze, DAILY_LAB_OUT_EXTRA_STEPS) : best;
  const [year, month, day] = dateKey.split('-').map(Number) as [number, number, number];
  const nextDayMs = Date.UTC(year, month - 1, day + 1);
  const board: DailyBoardRow[] = NAMES.map((name, i) => ({ moves: best.length + (i * 2), name, place: i + 1, timeMs: 21_400 + (i * 1_870) }));
  const place = out ? 412 : 7;
  const timeMs = out ? 118_300 : 33_900;
  // The streak counts today. Once today's maze is done the streak is at least 1, so "No streak" on a results
  // screen reads as a first day ("Streak started"), never "Play tomorrow to start a streak".
  const streak = input.view === 'start' ? Math.max(0, input.streak) : Math.max(1, input.streak);
  const fieldText = DAILY_LAB_FIELD.toLocaleString('en-US');
  return {
    board: input.view === 'start'
      ? board
      : out
        ? [...board.slice(0, 5), { moves: moves.length, name: 'You', place, self: true, timeMs }]
        : board.map((row) => (row.place === place ? { ...row, moves: moves.length, name: 'You', self: true, timeMs } : row)),
    dateLabel: `${day} ${MONTHS[month - 1]} ${year}`,
    doneLook: input.doneLook,
    hasSwitch: maze.switchTile !== null,
    look: 'card',
    resetsInMs: Math.max(0, nextDayMs - input.nowMs),
    result: {
      coins: out ? 12 : 30,
      field: DAILY_LAB_FIELD,
      maze,
      moves: moves.length,
      ownPlaceLabel: out ? `You finished ${ordinal(place)} of ${fieldText} (outside the top 100)` : `You finished ${ordinal(place)} of ${fieldText}`,
      place: out ? null : place,
      rank: place,
      routeMoves: moves,
      shareGrid: dailyShareGrid(maze, moves),
      shareText: dailyShareText({ maze, moves, place: out ? null : place, streak, timeMs }),
      timeMs
    },
    size: maze.size,
    streak,
    view: input.view === 'start' ? 'start' : 'results',
    weekdayLabel: WEEKDAYS[dailyWeekday(dateKey)] as string
  };
};
