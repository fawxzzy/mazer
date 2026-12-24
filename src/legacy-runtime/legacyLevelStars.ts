/**
 * Star ratings per level (Zac's picks 2026-12-18, "CCBB"): pure rules, par and copy. No DOM, no Phaser, no storage.
 *
 *  1 C "Balanced rule": 3 stars when the moves are within par + 10% (rounded up), 2 stars within 1.5 x par (rounded up),
 *    else 1 star. A finished level always earns at least 1 star; stars never gate progression, coins or the leaderboard.
 *  2 C "Notice card": the level-end card shows "Level N" with the stars and auto-hides (no tap).
 *  3 B "Pause line": one short line on the pause screen; the shorter form below LEVEL_STARS_SHORT_LINE_MAX_WIDTH_PX.
 *  4 B "stars table + sync RPC": legacyLevelStarsSync.ts and docs/ops/sql-proposals/mazer-level-stars-20261218.
 *
 * Par = the moves on the best route, planned with the game's own step function (advanceLegacyPlayStep): cardinal moves
 * only (play input is cardinal), walls, edge wraps and closed bleed-gate cells exactly as the player meets them. So par
 * never counts a move the player cannot make. A move = one accepted step; a refused step (wall bump, closed Pulse Gate
 * wait) is not a move. Switch lighting (stepping on a gate tile opens its wrap) and in-order keys are modelled, so par is
 * the exact minimum on the installed board (gates reset at install and restart). A board whose keys or end cannot be
 * reached gets no par and no rating.
 *
 * Switch: ON for everyone (LEVEL_STARS_BUILD_DEFAULT, flipped 2026-12-19 once the account table was applied). `?stars=off`
 * (also 0 / false) turns it off for that page load and `?stars=on` (also 1 / true) forces it on. Query only, never remembered,
 * never device state.
 */

import type { LegacyMazeSnapshot, LegacyPoint } from './legacyMaze';
import { advanceLegacyPlayStep } from './legacyPlayStep';

export type LevelStarCount = 1 | 2 | 3;

export interface LevelStarsPoint {
  readonly x: number;
  readonly y: number;
}

export const LEVEL_STARS_BUILD_DEFAULT = true;
export const LEVEL_STARS_QUERY_KEY = 'stars';
/** At or under this viewport width (CSS px) the pause line drops the word "best" so it clears the ? button (iPhone SE). */
export const LEVEL_STARS_SHORT_LINE_MAX_WIDTH_PX = 359;
/** The highest level the account table takes (matches the SQL check). */
export const LEVEL_STARS_MAX_LEVEL = 100_000;
export const LEVEL_STARS_MAX_MOVES = 1_000_000;

const ON = new Set(['on', '1', 'true']);
const OFF = new Set(['off', '0', 'false']);

/** Pure: the preview switch from a location search string. */
export const resolveLevelStarsEnabled = (search: string | null | undefined, buildDefault = LEVEL_STARS_BUILD_DEFAULT): boolean => {
  if (typeof search !== 'string' || search.length === 0) return buildDefault;
  let value: string | null = null;
  try {
    value = new URLSearchParams(search).get(LEVEL_STARS_QUERY_KEY);
  } catch {
    return buildDefault;
  }
  const v = value?.trim().toLowerCase() ?? '';
  if (ON.has(v)) return true;
  if (OFF.has(v)) return false;
  return buildDefault;
};

const isCount = (value: number, max: number): boolean => Number.isInteger(value) && value >= 1 && value <= max;

/** Moves at or under this earn 3 stars. */
export const threeStarLimit = (par: number): number => par + Math.ceil(par * 0.1);
/** Moves at or under this earn 2 stars. */
export const twoStarLimit = (par: number): number => Math.ceil(par * 1.5);

/** Pure: the balanced rule. null when the inputs are not a real run (no par, no moves). */
export const rateLevelRun = (moves: number, par: number | null): LevelStarCount | null => {
  if (par === null || !isCount(par, LEVEL_STARS_MAX_MOVES) || !isCount(moves, LEVEL_STARS_MAX_MOVES)) return null;
  if (moves <= threeStarLimit(par)) return 3;
  if (moves <= twoStarLimit(par)) return 2;
  return 1;
};

export interface LevelStarsStep {
  readonly deltaX: number;
  readonly deltaY: number;
}

/** The four moves the player can ask for; play input is always cardinal (legacyDirectionalIntent.ts). */
const CARDINAL_STEPS: readonly LevelStarsStep[] = [
  { deltaX: 1, deltaY: 0 },
  { deltaX: -1, deltaY: 0 },
  { deltaX: 0, deltaY: 1 },
  { deltaX: 0, deltaY: -1 }
];

/** The planner gives up (no par, no rating) past this many (cell, lit Switches, next key) states. */
export const LEVEL_STARS_MAX_PLAN_STATES = 2_000_000;
/** Switches a board can carry that the planner models exactly (BLEED_GATE_MAX_PER_MAZE is 4). */
export const LEVEL_STARS_MAX_PLAN_SWITCHES = 8;

/**
 * Pure: one move, decided by the game's own step function (advanceLegacyPlayStep: walls, edge wraps, hidden bleed-gate
 * cells), so par can never count a move the player cannot make. null when the move is refused.
 */
const stepTarget = (maze: LegacyMazeSnapshot, from: LegacyPoint, step: LevelStarsStep): LegacyPoint | null => {
  const result = advanceLegacyPlayStep({
    maze,
    player: from,
    trail: [],
    deltaX: step.deltaX,
    deltaY: step.deltaY,
    toggleTrailFade: false
  });
  return result.moved ? result.player : null;
};

export interface LevelStarsRoutePlan {
  /** Moves on the best route; always equal to steps.length. */
  readonly par: number;
  /** The route itself, one cardinal move per entry, replayable with advanceLegacyPlayStep. */
  readonly steps: readonly LevelStarsStep[];
}

/**
 * Pure: the exact best route for a board, built from the game's real moves (see stepTarget).
 *
 * Modelled as the game plays it:
 *  - Switches (bleed gates): a gated wrap's two border cells stay closed until the player steps on the gate tile; then
 *    they stay open for the attempt. Each lit/unlit combination gets its own view of the board (a fresh bleedGates array
 *    holding only the unlit gates, so the runtime lit-state of the real board never leaks into the plan).
 *  - Keys are taken only in order (legacyShardRun: the next key advances only on keys[next]); the end finishes the level
 *    only once every key is taken, before that it is a plain tile.
 * BFS over (cell, lit Switches, next key), so par is the true minimum number of accepted moves from the installed board
 * (gates reset at install and on restart). null when the keys or the end cannot be reached, or the board is too big to plan.
 */
export const computeRoutePlan = (
  maze: LegacyMazeSnapshot,
  start: LevelStarsPoint,
  keys: readonly LevelStarsPoint[],
  goal: LevelStarsPoint
): LevelStarsRoutePlan | null => {
  const height = maze.grid.length;
  const width = maze.grid[0]?.length ?? 0;
  if (width === 0 || height === 0) return null;
  const inside = (p: LevelStarsPoint): boolean => p.x >= 0 && p.y >= 0 && p.x < width && p.y < height;
  if (!inside(start) || !inside(goal) || keys.some((k) => !inside(k))) return null;
  if (maze.grid[start.y]?.[start.x] !== true) return null;

  const gates = maze.bleedGates ?? [];
  if (gates.length > LEVEL_STARS_MAX_PLAN_SWITCHES) return null;
  const masks = 1 << gates.length;
  const keyCount = keys.length;
  const size = width * height;
  const stateCount = size * masks * (keyCount + 1);
  if (stateCount > LEVEL_STARS_MAX_PLAN_STATES) return null;

  const cellOf = (p: LevelStarsPoint): number => (p.y * width) + p.x;
  // gateBit[cell] = the lit bits stepping on this cell sets (a gate tile lights its Switch).
  const gateBit = new Int32Array(size);
  gates.forEach((gate, i) => {
    if (gate.x >= 0 && gate.y >= 0 && gate.x < width && gate.y < height) gateBit[cellOf(gate)] |= 1 << i;
  });

  // nb[m][cell * 4 + s] = the cell move s lands on with lit mask m, or -1 when refused.
  // Switches only hide border cells, so a lit mask can only change the moves of cells on or next to the border: every
  // mask after the first copies mask 0's table and re-asks the step function for that ring only.
  const nb: Int32Array[] = [];
  const nearBorder = (x: number, y: number): boolean => x <= 1 || y <= 1 || x >= width - 2 || y >= height - 2;
  for (let m = 0; m < masks; m += 1) {
    const view: LegacyMazeSnapshot = { ...maze, bleedGates: gates.filter((_, i) => (m & (1 << i)) === 0) };
    const table = m === 0 ? new Int32Array(size * 4).fill(-1) : Int32Array.from(nb[0]!);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (maze.grid[y]?.[x] !== true || (m > 0 && !nearBorder(x, y))) continue;
        for (let s = 0; s < CARDINAL_STEPS.length; s += 1) table[(cellOf({ x, y }) * 4) + s] = -1;
        for (let s = 0; s < CARDINAL_STEPS.length; s += 1) {
          const next = stepTarget(view, { x, y }, CARDINAL_STEPS[s]!);
          if (next !== null && inside(next)) table[(cellOf({ x, y }) * 4) + s] = cellOf(next);
        }
      }
    }
    nb.push(table);
  }

  const keyCells = keys.map(cellOf);
  const goalCell = cellOf(goal);
  const advanceKeys = (cell: number, next: number): number => {
    let n = next;
    while (n < keyCount && keyCells[n] === cell) n += 1;
    return n;
  };
  const encode = (cell: number, mask: number, next: number): number => (((cell * masks) + mask) * (keyCount + 1)) + next;

  const parent = new Int32Array(stateCount).fill(-1);
  const via = new Int8Array(stateCount).fill(-1);
  const seen = new Uint8Array(stateCount);
  const queue = new Int32Array(stateCount);
  let head = 0;
  let tail = 0;
  const startCell = cellOf(start);
  const source = encode(startCell, gateBit[startCell]!, advanceKeys(startCell, 0));
  seen[source] = 1;
  queue[tail++] = source;
  let found = -1;
  while (head < tail) {
    const state = queue[head++]!;
    const next = state % (keyCount + 1);
    const rest = (state - next) / (keyCount + 1);
    const mask = rest % masks;
    const cell = (rest - mask) / masks;
    if (cell === goalCell && next === keyCount && state !== source) {
      found = state;
      break;
    }
    const table = nb[mask]!;
    for (let s = 0; s < CARDINAL_STEPS.length; s += 1) {
      const to = table[(cell * 4) + s]!;
      if (to < 0) continue;
      const target = encode(to, mask | gateBit[to]!, advanceKeys(to, next));
      if (seen[target] === 1) continue;
      seen[target] = 1;
      parent[target] = state;
      via[target] = s;
      queue[tail++] = target;
    }
  }
  if (found < 0) return null;

  const steps: LevelStarsStep[] = [];
  for (let at = found; at !== source; at = parent[at]!) steps.push(CARDINAL_STEPS[via[at]!]!);
  steps.reverse();
  return steps.length >= 1 ? { par: steps.length, steps } : null;
};

/** Pure: par for a board (computeRoutePlan's move count), or null when the board has no route. */
export const computeRoutePar = (
  maze: LegacyMazeSnapshot,
  start: LevelStarsPoint,
  keys: readonly LevelStarsPoint[],
  goal: LevelStarsPoint
): number | null => computeRoutePlan(maze, start, keys, goal)?.par ?? null;

const WORDS: Record<LevelStarCount, string> = { 1: 'Cleared', 2: 'Nice route', 3: 'Perfect route' };

/** The word for a star count (card heading). */
export const levelStarsWord = (stars: LevelStarCount): string => WORDS[stars];

/** Text form of a rating: filled then empty stars (screen readers get levelStarsLabel instead). */
export const levelStarsGlyphs = (stars: number): string => {
  const n = Math.max(0, Math.min(3, Math.trunc(stars)));
  return `${'★'.repeat(n)}${'☆'.repeat(3 - n)}`;
};

export const levelStarsLabel = (stars: number): string => {
  const n = Math.max(0, Math.min(3, Math.trunc(stars)));
  return `${n} of 3 stars`;
};

export interface LevelStarsCardCopy {
  readonly title: string;
  readonly heading: string;
  readonly body: string;
  readonly stars: LevelStarCount;
}

/** Pure: the level-end card. The 3-star target is left out once the run already has 3 stars. */
export const buildLevelStarsCardCopy = (level: number, moves: number, par: number, stars: LevelStarCount): LevelStarsCardCopy => {
  const parts = [`${moves} moves`, `best route ${par}`];
  if (stars < 3) parts.push(`★★★ at ${threeStarLimit(par)}`);
  return { title: `Level ${level}`, heading: levelStarsWord(stars), body: parts.join(' · '), stars };
};

export interface LevelStarsPauseLine {
  readonly text: string;
  readonly label: string;
}

/**
 * Pure: the pause line. Long: "Level 13 ★★☆ best | ★ 41"; short (narrow screens): "L13 ★★☆ | ★ 41". A level not yet
 * rated shows three empty stars and no "best".
 */
export const buildLevelStarsPauseLine = (input: {
  readonly level: number;
  readonly best: number | null;
  readonly total: number;
  readonly viewportWidth: number;
}): LevelStarsPauseLine => {
  const short = input.viewportWidth <= LEVEL_STARS_SHORT_LINE_MAX_WIDTH_PX;
  const rated = input.best !== null && input.best >= 1;
  const stars = levelStarsGlyphs(rated ? input.best ?? 0 : 0);
  const head = short ? `L${input.level}` : `Level ${input.level}`;
  const best = rated && !short ? ' best' : '';
  const total = Math.max(0, Math.trunc(input.total));
  const label = `Level ${input.level}: ${rated ? `best ${levelStarsLabel(input.best ?? 0)}` : 'not rated yet'}. ${total} stars in total.`;
  return { text: `${head} ${stars}${best} | ★ ${total}`, label };
};
