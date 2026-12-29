/**
 * Daily redo v2 (flag `dailyRedo`, Zac 2026-12-28: "just use the same one and tweak it to fit the daily"): the Daily try
 * plays in the game itself, the same MenuScene play path Endless uses (build-in, board, HUD, controls, sounds). This is
 * only the Daily CONFIG the game is handed, not an engine or a screen:
 *
 *   maze      today's maze from the Daily core (dailyMazeCore.ts, the bytes the server replays), as the game's maze
 *             snapshot: its Switches are the game's own Switch gates (bleed gates: a wrap's border tiles stay shut until
 *             the Switch tile is walked over) and its keys are pinned keys for the game's own key layer.
 *   label     "DAILY LEVEL" where Endless shows the level number during the build-in.
 *   moves     the game's accepted steps turned into the core's move letters (U/D/L/R), so the server's replay walks the
 *             same route. A diagonal step is split into its two straight steps (the order the core accepts).
 *
 * Pure: no Phaser, no DOM, no network.
 */
import { dailyStep, solveDailyMaze, type DailyMaze, type DailyPoint } from './dailyMazeCore';
import type { LegacyBleedGate } from './legacyBleedGateState';
import type { LegacyMazeSnapshot, LegacyPoint } from './legacyMaze';

/** Shown where Endless shows "Level N" while the board builds in (same glyph font, same reveal). */
export const DAILY_GAME_LEVEL_LABEL = 'DAILY LEVEL';
/** The label keeps the Endless number's cell size unless that is wider than this share of the screen; then the cells
 *  shrink to the largest whole size that fits (11 letters cannot fit a phone at the 1-digit size). */
export const DAILY_GAME_LEVEL_LABEL_MAX_WIDTH_SHARE = 0.86;

const isWrapBorder = (daily: DailyMaze, index: number, x: number, y: number): boolean => {
  const wrap = daily.switches[index]!.wrap;
  const last = daily.size - 1;
  return wrap.axis === 'horizontal' ? y === wrap.line && (x === 0 || x === last) : x === wrap.line && (y === 0 || y === last);
};

const routePoints = (daily: DailyMaze, route: string): LegacyPoint[] => {
  const points: LegacyPoint[] = [{ x: daily.start.x, y: daily.start.y }];
  let at: DailyPoint = daily.start;
  for (const code of route) {
    const next = dailyStep(daily.size, at.x, at.y, code);
    if (next === null) break;
    points.push(next);
    at = next;
  }
  return points;
};

/**
 * Today's maze as the game's maze snapshot. Every wrap's two border tiles are open in the grid and hidden by its gate
 * until the Switch is lit (the game's bleed-gate rule, legacyBleedGateState.ts), which is the core's rule: a wrap's
 * border tile counts once its Switch is lit. A fresh grid: the core maze is never mutated.
 */
export const dailyMazeToGameMaze = (daily: DailyMaze): LegacyMazeSnapshot => {
  const grid = daily.grid.map((row) => [...row]);
  for (let i = 0; i < daily.switches.length; i += 1) {
    const { axis, line } = daily.switches[i]!.wrap;
    const last = daily.size - 1;
    if (axis === 'horizontal') {
      grid[line]![0] = true;
      grid[line]![last] = true;
    } else {
      grid[0]![line] = true;
      grid[last]![line] = true;
    }
  }
  const bleedGates: LegacyBleedGate[] = daily.switches.map((s) => ({
    axis: s.wrap.axis,
    gatedSaving: 0,
    line: s.wrap.line,
    pathDistance: 0,
    ungatedSaving: 0,
    x: s.tile.x,
    y: s.tile.y
  }));
  return {
    bleedGates,
    goal: { x: daily.goal.x, y: daily.goal.y },
    grid,
    height: daily.size,
    seed: daily.seed,
    solutionPath: routePoints(daily, solveDailyMaze(daily) ?? ''),
    source: 'play-generated',
    start: { x: daily.start.x, y: daily.start.y },
    width: daily.size
  };
};

export interface DailyGameRun {
  readonly daily: DailyMaze;
  /** The snapshot the game plays (pass it as the play maze; pin its keys with pinLegacyGatedKeys). */
  readonly maze: LegacyMazeSnapshot;
  readonly keys: readonly LegacyPoint[];
  readonly tryNo: number;
  /** One accepted game step (from the player's tile before it to the tile after it). */
  noteStep(from: LegacyPoint, to: LegacyPoint): void;
  /** The move letters so far, as the server replays them. */
  moves(): string;
  /** True once the core's own rules say the try finished (goal reached holding every key). */
  finished(): boolean;
  /** True if a game step could not be written as core moves (never expected; the try is then sent as it stands). */
  desynced(): boolean;
  /** A new attempt at the same maze (Pause > Reset level): back to the start, nothing lit or held. */
  reset(): void;
}

interface CoreState {
  x: number;
  y: number;
  lit: boolean[];
  held: boolean[];
}

const STRAIGHT: ReadonlyArray<readonly [string, number, number]> = [['U', 0, -1], ['D', 0, 1], ['L', -1, 0], ['R', 1, 0]];

export const createDailyGameRun = (daily: DailyMaze, tryNo: number): DailyGameRun => {
  const maze = dailyMazeToGameMaze(daily);
  const size = daily.size;
  const fresh = (): CoreState => ({ held: daily.keys.map(() => false), lit: daily.switches.map(() => false), x: daily.start.x, y: daily.start.y });
  let state = fresh();
  let codes = '';
  let lost = false;

  const open = (s: CoreState, x: number, y: number): boolean => (
    daily.grid[y]?.[x] === true || daily.switches.some((_, j) => s.lit[j] === true && isWrapBorder(daily, j, x, y))
  );
  const done = (s: CoreState): boolean => s.x === daily.goal.x && s.y === daily.goal.y && s.held.every(Boolean);
  /** The core's step, or null when it would be blocked. Mutates `s`. */
  const apply = (s: CoreState, code: string): boolean => {
    const next = dailyStep(size, s.x, s.y, code);
    if (next === null || !open(s, next.x, next.y)) return false;
    s.x = next.x;
    s.y = next.y;
    daily.switches.forEach((sw, j) => { if (sw.tile.x === s.x && sw.tile.y === s.y) s.lit[j] = true; });
    daily.keys.forEach((k, j) => { if (k.x === s.x && k.y === s.y) s.held[j] = true; });
    return true;
  };
  const axisCode = (d: number, neg: string, pos: string): string | null => {
    const m = ((d % size) + size) % size;
    if (m === 1) return pos;
    if (m === size - 1) return neg;
    return null;
  };

  return {
    daily,
    desynced: () => lost,
    finished: () => done(state),
    keys: daily.keys.map((k) => ({ x: k.x, y: k.y })),
    maze,
    moves: () => codes,
    noteStep: (from, to) => {
      if (lost || done(state)) return;
      if (from.x !== state.x || from.y !== state.y) {
        lost = true;
        return;
      }
      const dx = to.x === from.x ? null : axisCode(to.x - from.x, 'L', 'R');
      const dy = to.y === from.y ? null : axisCode(to.y - from.y, 'U', 'D');
      const orders: string[][] = dx && dy ? [[dx, dy], [dy, dx]] : dx ? [[dx]] : dy ? [[dy]] : [];
      for (const order of orders) {
        const trial: CoreState = { held: [...state.held], lit: [...state.lit], x: state.x, y: state.y };
        // A finish part-way (the core rejects moves after the goal) does not count: try the other order.
        const ok = order.every((code, i) => apply(trial, code) && (i === order.length - 1 || !done(trial)));
        if (ok && trial.x === to.x && trial.y === to.y) {
          state = trial;
          codes += order.join('');
          return;
        }
      }
      lost = true;
    },
    reset: () => {
      state = fresh();
      codes = '';
      lost = false;
    },
    tryNo
  };
};

/** The straight step letters (exported for tests). */
export const DAILY_GAME_STEP_CODES = STRAIGHT.map(([code]) => code);
