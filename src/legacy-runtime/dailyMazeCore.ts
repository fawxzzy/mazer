// MAZER-CHAL-001: Daily maze core (one shared maze per UTC day).
//
// This file is the ONE source of truth for the daily maze on both sides:
// - the client builds the day's maze from it and records the player's moves;
// - the server (a proposed Edge Function, see docs/ops/MAZER-DAILY-MAZE.md) replays the submitted move list with the
//   SAME code to verify a finish before it is ranked.
// It therefore has ZERO imports, no DOM, no Phaser, no Date.now(), no Math.random(): every output is a pure function
// of the UTC date key. The server copy must stay byte-identical (pinned by tests/legacy-runtime/dailyMazeCore.test.ts).
//
// Spec (Zac, 2026-12-18): one maze per day, resets 00:00 UTC; size ramps from about 15x15 on Monday to 25x25 on
// Sunday; a Switch on Thursday to Sunday; first try per day is scored by time, moves break ties; the server replays
// the moves. Account based (the server keys attempts on the account), never device based.
//
// Day salt: the server hands out a random salt for the day when the player starts the day's try
// (mazer_daily_start_v1). The salt is part of the seed, so nobody can build (and pre-solve) the day's maze before
// their scored try starts; the server ranks by its own start-to-finish clock. Salt '' is the unsalted maze (tests,
// previews, offline).
//
// Grid model: grid[y][x] === true is floor, false is wall; size is odd and the outer ring is wall. A move is one tile
// step: 'U' (y - 1), 'D' (y + 1), 'L' (x - 1), 'R' (x + 1). The client records only steps that moved the player.
//
// Switch model (Switch days only): one wall tile (the door) hides a shortcut; it opens once the player has stood on
// the Switch tile. Like the game's Switch (legacyBleedGates.ts) the Switch sits off the plain shortest route, at least
// DAILY_SWITCH_MIN_DOOR_DISTANCE steps from either side of its door and never next to it, and it always pays: walking
// to it and then through the door is strictly shorter than the plain route. The pay rule is a guarantee, not best
// effort (the GEN-036/037 rule: a guarantee is a search for a board that carries the feature, never a looser filter):
// a carve with no paying Switch is re-carved from the next attempt seed.

export const DAILY_MAZE_VERSION = 1;

// Monday .. Sunday (UTC). Sizes are odd so the cell lattice fits; Thursday and Friday share 21.
export const DAILY_SIZE_BY_WEEKDAY: readonly number[] = [15, 17, 19, 21, 21, 23, 25];
// Weekday indexes (0 = Monday) that carry a Switch: Thursday to Sunday.
export const DAILY_SWITCH_WEEKDAYS: readonly number[] = [3, 4, 5, 6];
export const DAILY_SWITCH_MIN_DOOR_DISTANCE = 8;
export const DAILY_SWITCH_MIN_SAVING = 2;
// The Switch should help without flattening the size ramp: among paying Switches the one whose saving is nearest this
// share of the plain route wins (a census picked by largest saving cut a 21x21 day to a 12-move par).
export const DAILY_SWITCH_TARGET_SAVING_SHARE = 0.2;
export const DAILY_MAX_ATTEMPTS = 64;
// Extra loops (walls opened between two corridors) per maze, so a day is not one forced corridor tree.
export const DAILY_LOOPS_PER_SIZE_DIVISOR = 4;
// Replay limits: a move list longer than this is rejected before replay (bounds server CPU).
export const DAILY_MAX_MOVES_PER_TILE = 8;
// The fastest a player can step (held key repeat). A claimed time below moves * this is not plausible.
export const DAILY_MIN_MS_PER_MOVE = 40;

export interface DailyPoint {
  x: number;
  y: number;
}

export interface DailyMaze {
  version: number;
  dateKey: string;
  salt: string;
  weekday: number;
  seed: number;
  attempt: number;
  size: number;
  grid: boolean[][];
  start: DailyPoint;
  goal: DailyPoint;
  switchTile: DailyPoint | null;
  doorTile: DailyPoint | null;
  // Shortest finish without the Switch (door shut) and the best finish overall (via the Switch when it pays).
  plainRouteMoves: number;
  parMoves: number;
}

export type DailyReplayFailure =
  | 'bad-maze'
  | 'empty'
  | 'too-long'
  | 'bad-move'
  | 'blocked'
  | 'moves-after-goal'
  | 'not-finished';

export type DailyReplayResult =
  | { ok: true; moves: number; switchLit: boolean; switchLitAtMove: number | null }
  | { ok: false; reason: DailyReplayFailure; index: number };

const SALT_PATTERN = /^[0-9a-f]{0,64}$/;
const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

// ---------------------------------------------------------------- date and seed

export const dailyDateKeyForInstant = (epochMs: number): string => {
  const date = new Date(Math.floor(epochMs / DAY_MS) * DAY_MS);
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

export const isValidDailyDateKey = (dateKey: string): boolean => {
  const match = DATE_KEY_PATTERN.exec(dateKey);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const ms = Date.UTC(year, Number(match[2]) - 1, Number(match[3]));
  return year >= 2000 && year <= 9999 && dailyDateKeyForInstant(ms) === dateKey;
};

const dateKeyToUtcMs = (dateKey: string): number => {
  const match = DATE_KEY_PATTERN.exec(dateKey);
  if (!match || !isValidDailyDateKey(dateKey)) {
    throw new Error(`Invalid daily date key: ${dateKey}`);
  }
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
};

// 0 = Monday .. 6 = Sunday (UTC).
export const dailyWeekday = (dateKey: string): number => (new Date(dateKeyToUtcMs(dateKey)).getUTCDay() + 6) % 7;

export const dailySizeForDate = (dateKey: string): number => DAILY_SIZE_BY_WEEKDAY[dailyWeekday(dateKey)] as number;

export const dailyHasSwitch = (dateKey: string): boolean => DAILY_SWITCH_WEEKDAYS.includes(dailyWeekday(dateKey));

// FNV-1a, 32 bit, over UTF-16 code units (the input is ASCII).
export const dailyHash32 = (text: string): number => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
};

export const isValidDailySalt = (salt: string): boolean => typeof salt === 'string' && SALT_PATTERN.test(salt);

export const dailySeedForDate = (dateKey: string, salt = ''): number => {
  dateKeyToUtcMs(dateKey);
  if (!isValidDailySalt(salt)) {
    throw new Error('Invalid daily salt');
  }
  return dailyHash32(`mazer-daily-v${DAILY_MAZE_VERSION}:${dateKey}${salt === '' ? '' : `:${salt}`}`);
};

const attemptSeed = (seed: number, attempt: number): number => (seed ^ Math.imul(attempt, 0x9e3779b9)) >>> 0;

// mulberry32
const createRng = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const shuffleInPlace = <T>(items: T[], rng: () => number): T[] => {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const held = items[i] as T;
    items[i] = items[j] as T;
    items[j] = held;
  }
  return items;
};

// ---------------------------------------------------------------- grid helpers

const STEPS: ReadonlyArray<readonly [string, number, number]> = [['U', 0, -1], ['D', 0, 1], ['L', -1, 0], ['R', 1, 0]];

const isFloor = (grid: boolean[][], x: number, y: number): boolean => grid[y]?.[x] === true;

// Breadth-first distances from (sx, sy); -1 = unreachable. `door` (when given) counts as floor.
const distancesFrom = (grid: boolean[][], size: number, sx: number, sy: number, door: DailyPoint | null = null): Int32Array => {
  const dist = new Int32Array(size * size).fill(-1);
  const queue = new Int32Array(size * size);
  let head = 0;
  let tail = 0;
  dist[(sy * size) + sx] = 0;
  queue[tail++] = (sy * size) + sx;
  while (head < tail) {
    const at = queue[head++] as number;
    const x = at % size;
    const y = (at - x) / size;
    for (const [, dx, dy] of STEPS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) {
        continue;
      }
      const index = (ny * size) + nx;
      if (dist[index] !== -1) {
        continue;
      }
      const open = isFloor(grid, nx, ny) || (door !== null && door.x === nx && door.y === ny);
      if (!open) {
        continue;
      }
      dist[index] = (dist[at] as number) + 1;
      queue[tail++] = index;
    }
  }
  return dist;
};

const carve = (size: number, rng: () => number): boolean[][] => {
  const grid: boolean[][] = Array.from({ length: size }, () => Array.from({ length: size }, () => false));
  const cells = (size - 1) / 2;
  const visited = new Uint8Array(cells * cells);
  const stack: number[] = [0];
  visited[0] = 1;
  (grid[1] as boolean[])[1] = true;
  while (stack.length > 0) {
    const at = stack[stack.length - 1] as number;
    const cx = at % cells;
    const cy = (at - cx) / cells;
    const options: Array<[number, number]> = [];
    for (const [, dx, dy] of STEPS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx >= 0 && ny >= 0 && nx < cells && ny < cells && visited[(ny * cells) + nx] === 0) {
        options.push([nx, ny]);
      }
    }
    if (options.length === 0) {
      stack.pop();
      continue;
    }
    const [nx, ny] = options[Math.floor(rng() * options.length)] as [number, number];
    visited[(ny * cells) + nx] = 1;
    (grid[(2 * ny) + 1] as boolean[])[(2 * nx) + 1] = true;
    (grid[cy + ny + 1] as boolean[])[cx + nx + 1] = true;
    stack.push((ny * cells) + nx);
  }
  return grid;
};

// Interior wall tiles with floor on two opposite sides (a wall between two corridors), in row-major order.
const listSeparatingWalls = (grid: boolean[][], size: number): DailyPoint[] => {
  const walls: DailyPoint[] = [];
  for (let y = 1; y < size - 1; y += 1) {
    for (let x = 1; x < size - 1; x += 1) {
      if (isFloor(grid, x, y)) {
        continue;
      }
      const horizontal = isFloor(grid, x - 1, y) && isFloor(grid, x + 1, y);
      const vertical = isFloor(grid, x, y - 1) && isFloor(grid, x, y + 1);
      if (horizontal !== vertical) {
        walls.push({ x, y });
      }
    }
  }
  return walls;
};

const doorMouths = (grid: boolean[][], door: DailyPoint): [DailyPoint, DailyPoint] => (
  isFloor(grid, door.x - 1, door.y)
    ? [{ x: door.x - 1, y: door.y }, { x: door.x + 1, y: door.y }]
    : [{ x: door.x, y: door.y - 1 }, { x: door.x, y: door.y + 1 }]
);

interface SwitchPick {
  door: DailyPoint;
  switchTile: DailyPoint;
  parMoves: number;
}

const pickSwitch = (grid: boolean[][], size: number, start: DailyPoint, goal: DailyPoint, plain: number, fromStart: Int32Array, fromGoal: Int32Array): SwitchPick | null => {
  let best: SwitchPick | null = null;
  let bestMiss = Number.POSITIVE_INFINITY;
  const targetSaving = Math.max(DAILY_SWITCH_MIN_SAVING, Math.round(plain * DAILY_SWITCH_TARGET_SAVING_SHARE));
  for (const door of listSeparatingWalls(grid, size)) {
    const [a, b] = doorMouths(grid, door);
    const fromA = distancesFrom(grid, size, a.x, a.y);
    const fromB = distancesFrom(grid, size, b.x, b.y);
    const openFromGoal = distancesFrom(grid, size, goal.x, goal.y, door);
    const openPlain = openFromGoal[(start.y * size) + start.x] as number;
    if (openPlain < 0 || plain - openPlain < DAILY_SWITCH_MIN_SAVING) {
      continue;
    }
    for (let y = 1; y < size - 1; y += 1) {
      for (let x = 1; x < size - 1; x += 1) {
        if (!isFloor(grid, x, y) || (x === start.x && y === start.y) || (x === goal.x && y === goal.y)) {
          continue;
        }
        if (Math.abs(x - door.x) + Math.abs(y - door.y) <= 1) {
          continue;
        }
        const index = (y * size) + x;
        const toStart = fromStart[index] as number;
        // Off the plain shortest route, so lighting it is a choice.
        if (toStart + (fromGoal[index] as number) <= plain) {
          continue;
        }
        if ((fromA[index] as number) < DAILY_SWITCH_MIN_DOOR_DISTANCE || (fromB[index] as number) < DAILY_SWITCH_MIN_DOOR_DISTANCE) {
          continue;
        }
        const viaSwitch = toStart + (openFromGoal[index] as number);
        if (plain - viaSwitch < DAILY_SWITCH_MIN_SAVING) {
          continue;
        }
        // Saving nearest the target wins; ties keep the first in row-major order (doors, then Switch tiles).
        const miss = Math.abs((plain - viaSwitch) - targetSaving);
        if (miss < bestMiss) {
          bestMiss = miss;
          best = { door, switchTile: { x, y }, parMoves: viaSwitch };
        }
      }
    }
  }
  return best;
};

const farthestCell = (dist: Int32Array, size: number): DailyPoint => {
  let best: DailyPoint = { x: 1, y: 1 };
  let bestDist = -1;
  for (let y = 1; y < size - 1; y += 2) {
    for (let x = 1; x < size - 1; x += 2) {
      const d = dist[(y * size) + x] as number;
      if (d > bestDist) {
        bestDist = d;
        best = { x, y };
      }
    }
  }
  return best;
};

// ---------------------------------------------------------------- the day's maze

export const buildDailyMaze = (dateKey: string, salt = ''): DailyMaze => {
  const seed = dailySeedForDate(dateKey, salt);
  const weekday = dailyWeekday(dateKey);
  const size = dailySizeForDate(dateKey);
  const wantsSwitch = dailyHasSwitch(dateKey);
  const last = size - 2;
  const corners: DailyPoint[] = [{ x: 1, y: 1 }, { x: last, y: 1 }, { x: 1, y: last }, { x: last, y: last }];

  for (let attempt = 0; attempt < DAILY_MAX_ATTEMPTS; attempt += 1) {
    const rng = createRng(attemptSeed(seed, attempt));
    const grid = carve(size, rng);
    const loops = Math.floor(size / DAILY_LOOPS_PER_SIZE_DIVISOR);
    for (const wall of shuffleInPlace(listSeparatingWalls(grid, size), rng).slice(0, loops)) {
      (grid[wall.y] as boolean[])[wall.x] = true;
    }
    const start = corners[Math.floor(rng() * corners.length)] as DailyPoint;
    const fromStart = distancesFrom(grid, size, start.x, start.y);
    const goal = farthestCell(fromStart, size);
    const plain = fromStart[(goal.y * size) + goal.x] as number;
    if (!wantsSwitch) {
      return { version: DAILY_MAZE_VERSION, dateKey, salt, weekday, seed, attempt, size, grid, start, goal, switchTile: null, doorTile: null, plainRouteMoves: plain, parMoves: plain };
    }
    const fromGoal = distancesFrom(grid, size, goal.x, goal.y);
    const pick = pickSwitch(grid, size, start, goal, plain, fromStart, fromGoal);
    if (pick) {
      return {
        version: DAILY_MAZE_VERSION,
        dateKey,
        salt,
        weekday,
        seed,
        attempt,
        size,
        grid,
        start,
        goal,
        switchTile: pick.switchTile,
        doorTile: pick.door,
        plainRouteMoves: plain,
        parMoves: pick.parMoves
      };
    }
  }
  throw new Error(`No daily maze with a paying Switch for ${dateKey} in ${DAILY_MAX_ATTEMPTS} attempts`);
};

// A short stable id of the maze content (grid, start, goal, Switch, door). Client and server compare it.
export const dailyMazeFingerprint = (maze: DailyMaze): string => {
  const rows = maze.grid.map((row) => row.map((open) => (open ? '1' : '0')).join('')).join('/');
  const point = (p: DailyPoint | null): string => (p ? `${p.x},${p.y}` : '-');
  const body = `v${maze.version}|${maze.dateKey}${maze.salt === '' ? '' : `:${maze.salt}`}|${maze.size}|${rows}|s${point(maze.start)}|g${point(maze.goal)}|w${point(maze.switchTile)}|d${point(maze.doorTile)}`;
  return `${dailyHash32(body).toString(16).padStart(8, '0')}${dailyHash32(`${body}#2`).toString(16).padStart(8, '0')}`;
};

// ---------------------------------------------------------------- replay

export const dailyMaxMoves = (size: number): number => size * size * DAILY_MAX_MOVES_PER_TILE;

// Replays a move list on the day's maze. Valid only if every step enters an open tile (the door counts once the
// Switch is lit) and the LAST step lands on the goal (no moves after the finish).
export const replayDailyMoves = (maze: DailyMaze, moves: string): DailyReplayResult => {
  const { grid, size, start, goal, switchTile, doorTile } = maze;
  if (!Array.isArray(grid) || grid.length !== size || !isFloor(grid, start.x, start.y)) {
    return { ok: false, reason: 'bad-maze', index: 0 };
  }
  if (typeof moves !== 'string' || moves.length === 0) {
    return { ok: false, reason: 'empty', index: 0 };
  }
  if (moves.length > dailyMaxMoves(size)) {
    return { ok: false, reason: 'too-long', index: dailyMaxMoves(size) };
  }
  let x = start.x;
  let y = start.y;
  let switchLitAtMove: number | null = null;
  for (let i = 0; i < moves.length; i += 1) {
    const step = STEPS.find(([code]) => code === moves[i]);
    if (!step) {
      return { ok: false, reason: 'bad-move', index: i };
    }
    const nx = x + step[1];
    const ny = y + step[2];
    const throughDoor = doorTile !== null && switchLitAtMove !== null && doorTile.x === nx && doorTile.y === ny;
    if (!isFloor(grid, nx, ny) && !throughDoor) {
      return { ok: false, reason: 'blocked', index: i };
    }
    x = nx;
    y = ny;
    if (switchTile !== null && switchLitAtMove === null && switchTile.x === x && switchTile.y === y) {
      switchLitAtMove = i + 1;
    }
    if (x === goal.x && y === goal.y) {
      if (i !== moves.length - 1) {
        return { ok: false, reason: 'moves-after-goal', index: i + 1 };
      }
      return { ok: true, moves: moves.length, switchLit: switchLitAtMove !== null, switchLitAtMove };
    }
  }
  return { ok: false, reason: 'not-finished', index: moves.length };
};

// A claimed finish time is plausible only if it is not faster than the fastest possible stepping.
export const isPlausibleDailyTime = (timeMs: number, moves: number): boolean => (
  Number.isInteger(timeMs) && Number.isInteger(moves) && moves > 0 && timeMs >= moves * DAILY_MIN_MS_PER_MOVE
);

export interface DailyResultOrderKey {
  timeMs: number;
  moves: number;
  // Server finish instant (epoch ms): the earlier finisher wins a full tie.
  finishedAtMs: number;
}

// Leaderboard order: time, then moves, then who finished first. Negative = a ranks above b.
export const compareDailyResults = (a: DailyResultOrderKey, b: DailyResultOrderKey): number => (
  (a.timeMs - b.timeMs) || (a.moves - b.moves) || (a.finishedAtMs - b.finishedAtMs)
);
