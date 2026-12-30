/**
 * Test-only routes on the FROZEN v1 server maze (supabase/functions/mazer-daily-submit/dailyMazeCore.ts): the par route and a
 * slower detour, used by the server flow tests (dailyMazeSubmit / dailyMazeVerify). They lived in the old Daily lab model
 * (deleted 2026-12-29 with the old Daily screen); the client no longer builds or solves this maze.
 */
import { dailyStep, solveDailyMaze, type DailyMaze } from '../../../supabase/functions/mazer-daily-submit/dailyMazeCore';

const STEPS: readonly [string, number, number][] = [['U', 0, -1], ['D', 0, 1], ['L', -1, 0], ['R', 1, 0]];

type Point = { readonly x: number; readonly y: number };

// A side-trip tile: plain floor (a wrap's border tile is never floor) that holds no Switch, key or goal, so a side trip
// changes nothing but the move count.
const isPlainSideTile = (maze: DailyMaze, x: number, y: number): boolean => (
  maze.grid[y]?.[x] === true
  && !(maze.goal.x === x && maze.goal.y === y)
  && !maze.keys.some((k) => k.x === x && k.y === y)
  && !maze.switches.some((s) => s.tile.x === x && s.tile.y === y)
);

/**
 * The par route (rules v2, every day): light the Switches, take their wraps, collect every key, reach the goal. It is
 * the core's lit-state solver answer, so its length is the maze's parMoves. Empty when there is none.
 */
export const dailyBestMoves = (maze: DailyMaze): string => solveDailyMaze(maze) ?? '';

/**
 * Kept for callers of the v1 API: since rules v2 there is no plain route (the goal is cut off until a Switch's wrap is
 * taken), so the shortest finish IS the par route.
 */

const REVERSE: Readonly<Record<string, string>> = { D: 'U', L: 'R', R: 'L', U: 'D' };

/**
 * A slower sample run: the par route with out-and-back side trips into plain branches (never onto a Switch, key or the
 * goal), added until at least `extra` steps were added. Every side trip retraces its own tiles, so the result still
 * replays and lights and collects exactly what the par route does.
 */
export const dailyDetourMoves = (maze: DailyMaze, extra: number): string => {
  const base = dailyBestMoves(maze);
  const onRoute = new Set<number>();
  const tiles: Point[] = [maze.start];
  for (const code of base) {
    const last = tiles[tiles.length - 1]!;
    tiles.push(dailyStep(maze.size, last.x, last.y, code)!);
  }
  for (const t of tiles) onRoute.add((t.y * maze.size) + t.x);
  let added = 0;
  let out = '';
  for (let i = 0; i < base.length; i += 1) {
    const here = tiles[i]!;
    if (added < extra) {
      for (const [code, dx, dy] of STEPS) {
        const first = { x: here.x + dx, y: here.y + dy };
        if (!isPlainSideTile(maze, first.x, first.y) || onRoute.has((first.y * maze.size) + first.x)) continue;
        // Walk the side corridor (first open tile off the route each step, no tile twice), then retrace it.
        const trip: string[] = [code];
        const seen = new Set<number>([(first.y * maze.size) + first.x]);
        let at = first;
        // Out and back costs twice the trip, so a trip is at most half of what is still missing.
        while (trip.length < Math.ceil((extra - added) / 2)) {
          const next = STEPS.find(([, sx, sy]) => {
            const k = ((at.y + sy) * maze.size) + at.x + sx;
            return isPlainSideTile(maze, at.x + sx, at.y + sy) && !seen.has(k) && !onRoute.has(k);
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
