/**
 * Coin pickups (MAZER-ECON-002, coin slice): WHERE the coins on a level are and HOW MANY.
 *
 * A pure, post-generation read of the finished maze. It never changes the maze, never consumes the shard / gated-key seed
 * streams (its own `mix32` stream tag), and never gates a level: coins are optional and every coin sits on a floor cell the
 * player can walk to without a Switch or a wrap.
 *
 *  - None on level 1; from level 2 up (COIN_FIRST_LEVEL).
 *  - Count: `coinCountForLevel(level)`, then capped by the floor (<= COIN_MAX_FLOOR_SHARE of the eligible cells) and by
 *    COIN_ABSOLUTE_CAP. ONE curve, the "Scarce" curve Zac picked on 2026-12-11: round(1 + 0.42 * sqrt(level - 2)), so
 *    L5/13/30/60/100/200/999 ask for 2/2/3/4/5/7/14 (tests/legacy-runtime/legacyCoinPlan.test.ts pins those numbers).
 *  - Cells: every floor cell reachable from the start on plain floor, minus the start, the star, the keys' cells, every Switch,
 *    wrap tile and wrap mouth (resolveLegacyGatedKeyReservedCells), and the HUD keep-out (maze.hudKeepOut). About half the
 *    coins sit OFF the shortest start-to-star route (a detour to take), the rest anywhere; coins keep a minimum spacing.
 *  - Ids: `L<level>:<seed>:<cell>`, stable for one maze, so the balance store can bank each coin once (legacyCoinStore.ts).
 *
 * Pure: no Phaser, DOM, storage or wall clock. Deterministic for (maze, level).
 */
import { mix32 } from '../mazer-core/hazards/placement';
import { resolveLegacyBleedGateHiddenGrid } from './legacyBleedGates';
import type { LegacyBleedGate } from './legacyBleedGateState';
import { resolveLegacyGatedKeyReservedCells } from './legacyGatedKeyPlan';
import { isCellInHudKeepOut, type LegacyHudCellRect } from './legacyHudKeepOut';

/** The count curve (Zac's "Scarce" pick, 2026-12-11): round(base + k * sqrt(level - COIN_FIRST_LEVEL)). */
export const COIN_COUNT_CURVE = Object.freeze({ base: 1, k: 0.42 });

/** Coins start on level 2 (level 1 teaches the controls and the star; Zac's spec). */
export const COIN_FIRST_LEVEL = 2;
/** The coin stream tag ('coin'): its own mix32 stream, apart from every shard / key / hazard stream. */
export const COIN_SEED_STREAM = 0x636f696e;
/** Never more than this share of the eligible floor holds coins, so a small board never fills up. */
export const COIN_MAX_FLOOR_SHARE = 0.12;
/** The most coins any level holds (the curve reaches it only far past level 999). */
export const COIN_ABSOLUTE_CAP = 30;
/** Share of the coins placed OFF the shortest start-to-star route when enough off-route floor exists. */
export const COIN_OFF_ROUTE_SHARE = 0.5;
/** Spacing tried first (Manhattan cells between two coins); relaxed one step at a time when a small board cannot fit it. */
export const COIN_MIN_SPACING = 3;

export interface CoinPoint { readonly x: number; readonly y: number }

export interface LegacyCoinCell extends CoinPoint {
  /** Row-major cell index. */
  readonly index: number;
  /** Banking id, stable for this maze: `L<level>:<seed>:<index>`. */
  readonly id: string;
  /** True when the coin sits on the shortest start-to-star route (collected on the way, no detour). */
  readonly onRoute: boolean;
}

export interface LegacyCoinPlan {
  readonly level: number;
  readonly coins: readonly LegacyCoinCell[];
  /** The count the curve asked for before the floor caps. */
  readonly wanted: number;
  /** Eligible floor cells (reachable, not reserved, not under the HUD). */
  readonly eligible: number;
  /** The spacing the placement settled on (COIN_MIN_SPACING, or less on a small board). */
  readonly spacing: number;
}

/** The count a level asks for, before the floor caps. 0 below COIN_FIRST_LEVEL. */
export const coinCountForLevel = (level: number): number => {
  if (!Number.isFinite(level) || level < COIN_FIRST_LEVEL) return 0;
  const l = Math.floor(level);
  return Math.round(COIN_COUNT_CURVE.base + (COIN_COUNT_CURVE.k * Math.sqrt(l - COIN_FIRST_LEVEL)));
};

/** The count after the caps: the curve's ask, at most COIN_MAX_FLOOR_SHARE of `eligible`, at most COIN_ABSOLUTE_CAP. */
export const cappedCoinCount = (level: number, eligible: number): number => (
  Math.max(0, Math.min(coinCountForLevel(level), COIN_ABSOLUTE_CAP, Math.floor(Math.max(0, eligible) * COIN_MAX_FLOOR_SHARE)))
);

export interface CoinPlanMaze {
  readonly width: number;
  readonly height: number;
  readonly grid: readonly (readonly boolean[])[];
  readonly start: CoinPoint;
  readonly goal: CoinPoint;
  readonly seed: number;
  readonly solutionPath?: readonly CoinPoint[];
  readonly bleedGates?: readonly LegacyBleedGate[];
  readonly hudKeepOut?: readonly LegacyHudCellRect[];
}

export interface CoinPlanOptions {
  readonly level: number;
  /** Cells that already hold something (the keys' cells, Pulse Gates): coins keep off them. */
  readonly avoid?: readonly CoinPoint[];
}

const EMPTY_PLAN = (level: number, eligible = 0, wanted = 0): LegacyCoinPlan => (
  Object.freeze({ level, coins: Object.freeze([]), wanted, eligible, spacing: COIN_MIN_SPACING })
);

/** Cells reachable from the start by plain floor steps (no wrap, no Switch). Row-major flags. */
const reachableFloor = (maze: CoinPlanMaze): Uint8Array => {
  const { width, height } = maze;
  // The unlit view: every Switch's wrap is closed, so a pocket that only a Switch opens never holds a coin.
  const grid = resolveLegacyBleedGateHiddenGrid(maze.grid, maze.bleedGates ?? []);
  const seen = new Uint8Array(width * height);
  const startIndex = (maze.start.y * width) + maze.start.x;
  if (!grid[maze.start.y]?.[maze.start.x]) return seen;
  const queue: number[] = [startIndex];
  seen[startIndex] = 1;
  for (let head = 0; head < queue.length; head += 1) {
    const cell = queue[head]!;
    const x = cell % width;
    const y = Math.floor(cell / width);
    const next: [number, number][] = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]];
    for (const [nx, ny] of next) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || !grid[ny]![nx]) continue;
      const ni = (ny * width) + nx;
      if (seen[ni] === 1) continue;
      seen[ni] = 1;
      queue.push(ni);
    }
  }
  return seen;
};

/** The eligible cells (row-major ids, ascending) and the on-route flags. Exported for the tests and the measurement script. */
export const resolveCoinEligibleCells = (maze: CoinPlanMaze, avoid: readonly CoinPoint[] = []): { cells: number[]; route: ReadonlySet<number> } => {
  const { width, height } = maze;
  const reachable = reachableFloor(maze);
  const reserved = resolveLegacyGatedKeyReservedCells(maze, maze.grid as boolean[][], maze.bleedGates ?? []);
  for (const point of avoid) reserved.add((point.y * width) + point.x);
  const route = new Set<number>((maze.solutionPath ?? []).map((p) => (p.y * width) + p.x));
  const cells: number[] = [];
  for (let index = 0; index < width * height; index += 1) {
    if (reachable[index] !== 1 || reserved.has(index)) continue;
    const x = index % width;
    const y = Math.floor(index / width);
    if (isCellInHudKeepOut(maze.hudKeepOut, x, y)) continue;
    cells.push(index);
  }
  return { cells, route };
};

/**
 * The coins of one level on one finished maze. Deterministic: the same maze and level always give the same cells.
 * Level 1 (and below) gives an empty plan.
 */
export const planLegacyCoins = (maze: CoinPlanMaze, options: CoinPlanOptions): LegacyCoinPlan => {
  const level = Math.floor(options.level);
  if (!(level >= COIN_FIRST_LEVEL) || maze.width <= 0 || maze.height <= 0) return EMPTY_PLAN(level);
  const wanted = coinCountForLevel(level);
  const { cells, route } = resolveCoinEligibleCells(maze, options.avoid);
  const count = cappedCoinCount(level, cells.length);
  if (count <= 0) return EMPTY_PLAN(level, cells.length, wanted);

  const seed = mix32(maze.seed >>> 0, level, COIN_SEED_STREAM);
  const rank = (index: number): number => mix32(seed, index);
  const ordered = [...cells].sort((a, b) => (rank(a) - rank(b)) || (a - b));
  const offRoute = ordered.filter((c) => !route.has(c));
  const width = maze.width;

  const place = (spacing: number): number[] => {
    const picked: number[] = [];
    const clear = (cell: number): boolean => {
      const cx = cell % width;
      const cy = Math.floor(cell / width);
      return picked.every((p) => (Math.abs((p % width) - cx) + Math.abs(Math.floor(p / width) - cy)) >= spacing);
    };
    const offTarget = Math.min(offRoute.length, Math.ceil(count * COIN_OFF_ROUTE_SHARE));
    for (const cell of offRoute) {
      if (picked.length >= offTarget) break;
      if (clear(cell)) picked.push(cell);
    }
    for (const cell of ordered) {
      if (picked.length >= count) break;
      if (!picked.includes(cell) && clear(cell)) picked.push(cell);
    }
    return picked;
  };

  let spacing = COIN_MIN_SPACING;
  let picked = place(spacing);
  while (picked.length < count && spacing > 0) {
    spacing -= 1;
    picked = place(spacing);
  }
  // Stable order: row-major, so the plan reads the same everywhere (ids, the describe dump, the tests).
  picked.sort((a, b) => a - b);
  const mazeSeed = maze.seed >>> 0;
  const coins = picked.map((index): LegacyCoinCell => ({
    x: index % width,
    y: Math.floor(index / width),
    index,
    id: `L${level}:${mazeSeed}:${index}`,
    onRoute: route.has(index)
  }));
  return Object.freeze({ level, coins: Object.freeze(coins), wanted, eligible: cells.length, spacing });
};
