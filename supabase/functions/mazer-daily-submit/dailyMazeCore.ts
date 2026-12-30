// MAZER-CHAL-001: Daily maze core (one shared maze per UTC day).
//
// FROZEN v1 SERVER COPY (Zac 2026-12-29: one Mazer Generator). The deployed Edge Function `mazer-daily-submit` replays
// submitted moves on THIS maze. The client no longer builds it: every mode plays the Mazer Generator (src/legacy-runtime/
// mazerGeneratorModes.ts) and the client keeps only the calendar helpers (src/legacy-runtime/dailyCalendar.ts, pinned
// against this file by tests/legacy-runtime/dailyCalendarServerParity.test.ts). The server moves to the Mazer Generator
// only through the SQL/Edge proposal docs/ops/sql-proposals/mazer-generator-server-20261230/ (verify.ts branch contract mazer-generator-v1; not applied).
// It has ZERO imports, no DOM, no Phaser, no Date.now(), no Math.random(): every output is a pure function of the UTC date key.
//
// Spec (Zac, 2026-12-18): one maze per day, resets 00:00 UTC; size ramps from about 15x15 on Monday to 25x25 on
// Sunday; first try per day is scored by time, moves break ties; the server replays the moves. Account based (the
// server keys attempts on the account), never device based.
// Rules v2 (Zac, 2026-12-19): EVERY day carries keys (1 or more) AND Switches, and the keys and the goal are always
// cut off from the start by a gap that only a Switch's wrap (the game's tile-edge warp path) reconnects, so no day is
// solved by walking the plain maze.
//
// Day salt: the server hands out a random salt for the day when the player starts the day's try
// (mazer_daily_start_v1). The salt is part of the seed, so nobody can build (and pre-solve) the day's maze before
// their scored try starts; the server ranks by its own start-to-finish clock. Salt '' is the unsalted maze (tests,
// previews, offline).
//
// Grid model: grid[y][x] === true is floor, false is wall; size is odd and the outer ring is wall. A move is one tile
// step: 'U' (y - 1), 'D' (y + 1), 'L' (x - 1), 'R' (x + 1). The client records only steps that moved the player.
//
// Wrap model (the game's bleed path, legacyBleedPaths.ts): a wrap is one row (horizontal) or column (vertical) whose
// two border tiles open once its Switch is lit; stepping off one border tile re-enters at the opposite one (a step is
// taken modulo the board size, and a border tile is a wall unless its wrap is lit). The tile next to each border tile
// is the wrap's mouth.
//
// Chain model (like the game's keys behind Switches, legacyGatedKeyPlan.ts): the carve is cut into regions R0 (start)
// .. Rk by removing one passage per wrap, on the in-board path between that wrap's two mouths, so the only link from
// R(i-1) to R(i) is wrap i. Switch i sits in R(i-1) (light Switch 1, take wrap 1, find Switch 2 over there, ...), the
// goal sits in Rk and every key sits in R1..Rk, so with every Switch ignored no key and not the goal can be reached.
// The goal opens on the last key (any order). A Switch is at least DAILY_SWITCH_MIN_MOUTH_DISTANCE steps from its
// wrap's mouth, never next to it and off the shortest walk to that mouth, so lighting it is a trip. Every build is
// then checked by the lit-state solver (`solveDailyMaze`, which also gives the par) and by a reachability check with
// every wrap shut. Both are guarantees, not best effort (the GEN-036/037 rule: a guarantee is a search for a board that
// carries the feature, never a looser filter): a carve that fails any rule is re-carved from the next attempt seed.

export const DAILY_MAZE_VERSION = 2;

// Monday .. Sunday (UTC). Sizes are odd so the cell lattice fits; Thursday and Friday share 21.
export const DAILY_SIZE_BY_WEEKDAY: readonly number[] = [15, 17, 19, 21, 21, 23, 25];
// Switches (= wraps = gated regions) and keys per weekday: both ramp with the size; every day has at least one of each,
// and at least one key per gated region.
export const DAILY_SWITCHES_BY_WEEKDAY: readonly number[] = [1, 1, 1, 2, 2, 2, 3];
export const DAILY_KEYS_BY_WEEKDAY: readonly number[] = [1, 1, 2, 2, 3, 3, 3];
export const DAILY_SWITCH_MIN_MOUTH_DISTANCE = 6;
// Among valid Switch tiles the one whose detour (extra steps against walking straight to the mouth) is nearest this
// share of the straight walk wins, never below DAILY_SWITCH_MIN_DETOUR.
export const DAILY_SWITCH_TARGET_DETOUR_SHARE = 0.5;
export const DAILY_SWITCH_MIN_DETOUR = 4;
// A cut must leave every region at least this many tiles, and the start side near its fair share of what is left.
export const DAILY_REGION_MIN_TILES = 12;
export const DAILY_CUT_SHARE_TOLERANCE = 0.2;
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
  // Switch i lights wrap i; in chain order (Switch 1 is in the start region).
  switches: DailySwitch[];
  // Every key must be collected (any order) before the goal opens.
  keys: DailyPoint[];
  // The best finish (lit-state solver): light the Switches, take the wraps, collect every key, reach the goal.
  parMoves: number;
}

export type DailyWrapAxis = 'horizontal' | 'vertical';

export interface DailyWrap {
  axis: DailyWrapAxis;
  // Row index of a horizontal wrap, column index of a vertical one (odd, never the first or last cell line).
  line: number;
}

export interface DailySwitch {
  tile: DailyPoint;
  wrap: DailyWrap;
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

export const dailySwitchCountForDate = (dateKey: string): number => DAILY_SWITCHES_BY_WEEKDAY[dailyWeekday(dateKey)] as number;

export const dailyKeyCountForDate = (dateKey: string): number => DAILY_KEYS_BY_WEEKDAY[dailyWeekday(dateKey)] as number;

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

// Breadth-first distances over floor tiles from (sx, sy), every wrap shut; -1 = unreachable.
const distancesFrom = (grid: boolean[][], size: number, sx: number, sy: number): Int32Array => {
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
      if (!isFloor(grid, nx, ny)) {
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

// ---------------------------------------------------------------- wraps and regions

// Wrap lines run on odd cell lines from 3 to size - 4, so a mouth is never a corner (the start corners) and two wraps
// never share a mouth.
const listWrapLines = (size: number): DailyWrap[] => {
  const lines: DailyWrap[] = [];
  for (const axis of ['horizontal', 'vertical'] as const) {
    for (let line = 3; line <= size - 4; line += 2) {
      lines.push({ axis, line });
    }
  }
  return lines;
};

// The two in-board tiles next to the wrap's border tiles, as tile indexes.
const wrapMouths = (wrap: DailyWrap, size: number): [number, number] => (
  wrap.axis === 'horizontal'
    ? [(wrap.line * size) + 1, (wrap.line * size) + size - 2]
    : [size + wrap.line, ((size - 2) * size) + wrap.line]
);

const isWrapBorderTile = (wrap: DailyWrap, size: number, x: number, y: number): boolean => (
  wrap.axis === 'horizontal'
    ? y === wrap.line && (x === 0 || x === size - 1)
    : x === wrap.line && (y === 0 || y === size - 1)
);

const pointOf = (index: number, size: number): DailyPoint => ({ x: index % size, y: Math.floor(index / size) });

const countReached = (dist: Int32Array): number => {
  let count = 0;
  for (let i = 0; i < dist.length; i += 1) {
    if ((dist[i] as number) >= 0) {
      count += 1;
    }
  }
  return count;
};

// Tile indexes of one shortest floor path from `from` to `to` (both included); empty when there is none.
const pathBetween = (grid: boolean[][], size: number, from: number, to: number): number[] => {
  const fromTo = distancesFrom(grid, size, to % size, Math.floor(to / size));
  if ((fromTo[from] as number) < 0) {
    return [];
  }
  const path = [from];
  let at = from;
  while (at !== to) {
    const x = at % size;
    const y = (at - x) / size;
    for (const [, dx, dy] of STEPS) {
      const next = ((y + dy) * size) + x + dx;
      if (isFloor(grid, x + dx, y + dy) && (fromTo[next] as number) === (fromTo[at] as number) - 1) {
        at = next;
        break;
      }
    }
    path.push(at);
  }
  return path;
};

interface ChainLink {
  wrap: DailyWrap;
  // The wrap's mouth in the region before it, and in the region it opens.
  nearMouth: number;
  farMouth: number;
}

// Cuts the (still loop-free) carve into count + 1 regions chained by wraps. Each step picks a wrap whose two mouths are
// both in the current region and walls ONE passage on the path between them; on a tree that strands the far mouth's
// side. The cut whose start-side share is nearest its fair share of what is left wins (row of the path order on ties).
const cutChain = (grid: boolean[][], size: number, start: DailyPoint, count: number, rng: () => number): ChainLink[] | null => {
  const links: ChainLink[] = [];
  const used = new Set<string>();
  const lines = listWrapLines(size);
  let entry = (start.y * size) + start.x;
  for (let step = 0; step < count; step += 1) {
    const regionsLeft = count - step + 1;
    const target = 1 / regionsLeft;
    const fromEntry = distancesFrom(grid, size, entry % size, Math.floor(entry / size));
    const regionTiles = countReached(fromEntry);
    let picked: { cut: number; link: ChainLink } | null = null;
    // The first wrap whose best cut is within the tolerance wins; failing that, the best cut seen on any wrap.
    let fallback: { cut: number; link: ChainLink } | null = null;
    let fallbackMiss = Number.POSITIVE_INFINITY;
    for (const wrap of shuffleInPlace(lines.filter((w) => !used.has(`${w.axis}${w.line}`)), rng)) {
      const [m1, m2] = wrapMouths(wrap, size);
      if ((fromEntry[m1] as number) < 0 || (fromEntry[m2] as number) < 0 || m1 === entry || m2 === entry) {
        continue;
      }
      let best: { cut: number; link: ChainLink } | null = null;
      let bestMiss = Number.POSITIVE_INFINITY;
      for (const tile of pathBetween(grid, size, m1, m2)) {
        const x = tile % size;
        const y = (tile - x) / size;
        if (x % 2 === 1 && y % 2 === 1) {
          continue; // a cell, not a passage
        }
        (grid[y] as boolean[])[x] = false;
        const side = distancesFrom(grid, size, entry % size, Math.floor(entry / size));
        (grid[y] as boolean[])[x] = true;
        const nearTiles = countReached(side);
        const farTiles = regionTiles - 1 - nearTiles;
        const m1Near = (side[m1] as number) >= 0;
        if (m1Near === ((side[m2] as number) >= 0)) {
          continue;
        }
        if (nearTiles < DAILY_REGION_MIN_TILES || farTiles < DAILY_REGION_MIN_TILES * (regionsLeft - 1)) {
          continue;
        }
        // Lookahead: when another cut follows, the far side must still hold both mouths of some unused line.
        const onFar = (tile: number): boolean => (fromEntry[tile] as number) >= 0 && (side[tile] as number) < 0;
        if (regionsLeft > 2 && !lines.some((w) => {
          const [a, b] = wrapMouths(w, size);
          return !used.has(`${w.axis}${w.line}`) && (w.axis !== wrap.axis || w.line !== wrap.line) && onFar(a) && onFar(b);
        })) {
          continue;
        }
        const miss = Math.abs((nearTiles / (regionTiles - 1)) - target);
        if (miss < bestMiss) {
          bestMiss = miss;
          best = { cut: tile, link: { wrap, nearMouth: m1Near ? m1 : m2, farMouth: m1Near ? m2 : m1 } };
        }
      }
      if (best !== null && bestMiss <= DAILY_CUT_SHARE_TOLERANCE) {
        picked = best;
        break;
      }
      if (best !== null && bestMiss < fallbackMiss) {
        fallbackMiss = bestMiss;
        fallback = best;
      }
    }
    picked ??= fallback;
    if (picked === null) {
      return null;
    }
    (grid[Math.floor(picked.cut / size)] as boolean[])[picked.cut % size] = false;
    used.add(`${picked.link.wrap.axis}${picked.link.wrap.line}`);
    links.push(picked.link);
    entry = picked.link.farMouth;
  }
  return links;
};

// Component label per floor tile (-1 = wall).
const labelRegions = (grid: boolean[][], size: number): Int32Array => {
  const labels = new Int32Array(size * size).fill(-1);
  let next = 0;
  for (let i = 0; i < labels.length; i += 1) {
    const x = i % size;
    const y = (i - x) / size;
    if (labels[i] !== -1 || !isFloor(grid, x, y)) {
      continue;
    }
    const dist = distancesFrom(grid, size, x, y);
    for (let j = 0; j < dist.length; j += 1) {
      if ((dist[j] as number) >= 0) {
        labels[j] = next;
      }
    }
    next += 1;
  }
  return labels;
};

// Switch for a wrap, inside the region it is reached from: far from the mouth, not next to it, off the straight walk
// from the region's entry to the mouth; the detour nearest the target wins (row-major on ties).
const pickSwitchTile = (grid: boolean[][], size: number, entry: number, mouth: number, taken: Set<number>): number | null => {
  const fromEntry = distancesFrom(grid, size, entry % size, Math.floor(entry / size));
  const fromMouth = distancesFrom(grid, size, mouth % size, Math.floor(mouth / size));
  const straight = fromEntry[mouth] as number;
  const target = Math.max(DAILY_SWITCH_MIN_DETOUR, Math.round(straight * DAILY_SWITCH_TARGET_DETOUR_SHARE));
  const mx = mouth % size;
  const my = Math.floor(mouth / size);
  let best: number | null = null;
  let bestMiss = Number.POSITIVE_INFINITY;
  for (let i = 0; i < fromEntry.length; i += 1) {
    const toEntry = fromEntry[i] as number;
    const toMouth = fromMouth[i] as number;
    if (toEntry < 0 || toMouth < DAILY_SWITCH_MIN_MOUTH_DISTANCE || taken.has(i)) {
      continue;
    }
    const x = i % size;
    const y = (i - x) / size;
    if (Math.abs(x - mx) + Math.abs(y - my) <= 1) {
      continue;
    }
    const detour = toEntry + toMouth - straight;
    if (detour < DAILY_SWITCH_MIN_DETOUR) {
      continue;
    }
    const miss = Math.abs(detour - target);
    if (miss < bestMiss) {
      bestMiss = miss;
      best = i;
    }
  }
  return best;
};

// Key spots in one region: a dead end off the region's through walk (rng pick), else any free tile off it.
const pickKeyTile = (grid: boolean[][], size: number, labels: Int32Array, region: number, onWalk: Set<number>, taken: Set<number>, rng: () => number): number | null => {
  const deadEnds: number[] = [];
  const others: number[] = [];
  for (let i = 0; i < labels.length; i += 1) {
    if (labels[i] !== region || onWalk.has(i) || taken.has(i)) {
      continue;
    }
    const x = i % size;
    const y = (i - x) / size;
    let open = 0;
    for (const [, dx, dy] of STEPS) {
      if (isFloor(grid, x + dx, y + dy)) {
        open += 1;
      }
    }
    (open === 1 ? deadEnds : others).push(i);
  }
  const pool = deadEnds.length > 0 ? deadEnds : others;
  return pool.length === 0 ? null : pool[Math.floor(rng() * pool.length)] as number;
};

const farthestCellIn = (dist: Int32Array, size: number, taken: Set<number>): number | null => {
  let best: number | null = null;
  let bestDist = 0;
  for (let y = 1; y < size - 1; y += 2) {
    for (let x = 1; x < size - 1; x += 2) {
      const index = (y * size) + x;
      const d = dist[index] as number;
      if (d > bestDist && !taken.has(index)) {
        bestDist = d;
        best = index;
      }
    }
  }
  return best;
};

// ---------------------------------------------------------------- lit-state solver

interface DailyRuleMaze {
  size: number;
  grid: boolean[][];
  start: DailyPoint;
  goal: DailyPoint;
  switches: DailySwitch[];
  keys: DailyPoint[];
}

// Solver limit: Switches + keys (the state space grows as 2 ^ (switches + keys)).
const SOLVER_MAX_FLAGS = 12;

/**
 * Shortest move string that finishes the maze under the replay rules (a Switch lights when stood on and opens its
 * wrap for good, keys are picked up when stood on, the goal finishes once every key is held), or null when there is
 * none. Breadth-first over (tile, lit Switches, held keys); moves try U, D, L, R in that order, so the answer is stable.
 */
export const solveDailyMaze = (maze: DailyRuleMaze): string | null => {
  const { size, grid, start, goal, switches, keys } = maze;
  const flags = switches.length + keys.length;
  if (flags > SOLVER_MAX_FLAGS) {
    return null;
  }
  const tiles = size * size;
  const litStates = 1 << switches.length;
  const allKeys = (1 << keys.length) - 1;
  const switchBit = new Int32Array(tiles);
  const keyBit = new Int32Array(tiles);
  const wrapBit = new Int32Array(tiles);
  switches.forEach((s, i) => {
    switchBit[(s.tile.y * size) + s.tile.x] |= 1 << i;
    for (let j = 0; j < tiles; j += 1) {
      if (isWrapBorderTile(s.wrap, size, j % size, Math.floor(j / size))) {
        wrapBit[j] |= 1 << i;
      }
    }
  });
  keys.forEach((k, i) => {
    keyBit[(k.y * size) + k.x] |= 1 << i;
  });
  const goalIndex = (goal.y * size) + goal.x;
  const total = tiles << flags;
  const prev = new Int32Array(total).fill(-2);
  const move = new Uint8Array(total);
  const queue = new Int32Array(total);
  // Like the replay, a Switch lights and a key is taken only when a step enters its tile, never on the start tile.
  const startState = (start.y * size) + start.x;
  let head = 0;
  let tail = 0;
  prev[startState] = -1;
  queue[tail++] = startState;
  let found = -1;
  while (head < tail && found < 0) {
    const state = queue[head++] as number;
    const tile = state % tiles;
    const masks = (state - tile) / tiles;
    const lit = masks % litStates;
    const held = (masks - lit) / litStates;
    const x = tile % size;
    const y = (tile - x) / size;
    for (let m = 0; m < STEPS.length; m += 1) {
      const [, dx, dy] = STEPS[m] as readonly [string, number, number];
      const nx = (x + dx + size) % size;
      const ny = (y + dy + size) % size;
      const next = (ny * size) + nx;
      if (!isFloor(grid, nx, ny) && ((wrapBit[next] as number) & lit) === 0) {
        continue;
      }
      const nextLit = lit | (switchBit[next] as number);
      const nextHeld = held | (keyBit[next] as number);
      const nextState = (((nextHeld * litStates) + nextLit) * tiles) + next;
      if (prev[nextState] !== -2) {
        continue;
      }
      prev[nextState] = state;
      move[nextState] = m;
      if (next === goalIndex && nextHeld === allKeys) {
        found = nextState;
        break;
      }
      queue[tail++] = nextState;
    }
  }
  if (found < 0) {
    return null;
  }
  const codes: string[] = [];
  for (let at = found; prev[at] !== -1; at = prev[at] as number) {
    codes.push((STEPS[move[at] as number] as readonly [string, number, number])[0]);
  }
  return codes.reverse().join('');
};

// ---------------------------------------------------------------- the day's maze

export const buildDailyMaze = (dateKey: string, salt = ''): DailyMaze => {
  const seed = dailySeedForDate(dateKey, salt);
  const weekday = dailyWeekday(dateKey);
  const size = dailySizeForDate(dateKey);
  const switchCount = dailySwitchCountForDate(dateKey);
  const keyCount = dailyKeyCountForDate(dateKey);
  const last = size - 2;
  const corners: DailyPoint[] = [{ x: 1, y: 1 }, { x: last, y: 1 }, { x: 1, y: last }, { x: last, y: last }];

  for (let attempt = 0; attempt < DAILY_MAX_ATTEMPTS; attempt += 1) {
    const rng = createRng(attemptSeed(seed, attempt));
    const grid = carve(size, rng);
    const start = corners[Math.floor(rng() * corners.length)] as DailyPoint;
    const links = cutChain(grid, size, start, switchCount, rng);
    if (links === null) {
      continue;
    }
    // Loops only inside a region, so no loop can bridge a cut.
    let labels = labelRegions(grid, size);
    const inRegionWalls = listSeparatingWalls(grid, size).filter((wall) => {
      const a = isFloor(grid, wall.x - 1, wall.y) ? (wall.y * size) + wall.x - 1 : ((wall.y - 1) * size) + wall.x;
      const b = isFloor(grid, wall.x - 1, wall.y) ? (wall.y * size) + wall.x + 1 : ((wall.y + 1) * size) + wall.x;
      return labels[a] === labels[b];
    });
    for (const wall of shuffleInPlace(inRegionWalls, rng).slice(0, Math.floor(size / DAILY_LOOPS_PER_SIZE_DIVISOR))) {
      (grid[wall.y] as boolean[])[wall.x] = true;
    }
    labels = labelRegions(grid, size);

    const entries = [(start.y * size) + start.x, ...links.map((link) => link.farMouth)];
    const taken = new Set<number>([entries[0] as number]);
    for (const link of links) {
      taken.add(link.nearMouth);
      taken.add(link.farMouth);
    }
    const lastEntry = entries[switchCount] as number;
    const goalIndex = farthestCellIn(distancesFrom(grid, size, lastEntry % size, Math.floor(lastEntry / size)), size, taken);
    if (goalIndex === null) {
      continue;
    }
    taken.add(goalIndex);
    const switchTiles: number[] = [];
    for (let i = 0; i < switchCount; i += 1) {
      const tile = pickSwitchTile(grid, size, entries[i] as number, (links[i] as ChainLink).nearMouth, taken);
      if (tile === null) {
        break;
      }
      switchTiles.push(tile);
      taken.add(tile);
    }
    if (switchTiles.length !== switchCount) {
      continue;
    }
    // Key j goes to region 1 + (j mod switchCount): one per gated region first, extras from the first gated region on.
    // It avoids the region's through walk (entry -> next Switch -> next mouth, or entry -> goal), so it is a side trip.
    const keyTiles: number[] = [];
    for (let j = 0; j < keyCount; j += 1) {
      const region = 1 + (j % switchCount);
      const entry = entries[region] as number;
      const onWalk = new Set<number>(region < switchCount
        ? [...pathBetween(grid, size, entry, switchTiles[region] as number), ...pathBetween(grid, size, switchTiles[region] as number, (links[region] as ChainLink).nearMouth)]
        : pathBetween(grid, size, entry, goalIndex));
      const tile = pickKeyTile(grid, size, labels, labels[entry] as number, onWalk, taken, rng);
      if (tile === null) {
        break;
      }
      keyTiles.push(tile);
      taken.add(tile);
    }
    if (keyTiles.length !== keyCount) {
      continue;
    }

    const maze: DailyMaze = {
      version: DAILY_MAZE_VERSION,
      dateKey,
      salt,
      weekday,
      seed,
      attempt,
      size,
      grid,
      start,
      goal: pointOf(goalIndex, size),
      switches: links.map((link, i) => ({ tile: pointOf(switchTiles[i] as number, size), wrap: link.wrap })),
      keys: keyTiles.map((tile) => pointOf(tile, size)),
      parMoves: 0
    };
    // Checks on the finished maze, independent of how it was built: with every wrap shut nothing that matters is
    // reachable, and the lit-state solver finishes it.
    const shut = distancesFrom(grid, size, start.x, start.y);
    if ((shut[goalIndex] as number) >= 0 || keyTiles.some((tile) => (shut[tile] as number) >= 0)) {
      continue;
    }
    const par = solveDailyMaze(maze);
    if (par === null) {
      continue;
    }
    maze.parMoves = par.length;
    return maze;
  }
  throw new Error(`No daily maze that keeps the rules for ${dateKey} in ${DAILY_MAX_ATTEMPTS} attempts`);
};

// A short stable id of the maze content (grid, start, goal, Switches with their wraps, keys). Client and server compare it.
export const dailyMazeFingerprint = (maze: DailyMaze): string => {
  const rows = maze.grid.map((row) => row.map((open) => (open ? '1' : '0')).join('')).join('/');
  const point = (p: DailyPoint): string => `${p.x},${p.y}`;
  const switches = maze.switches.map((s) => `${point(s.tile)}${s.wrap.axis === 'horizontal' ? 'h' : 'v'}${s.wrap.line}`).join(';');
  const body = `v${maze.version}|${maze.dateKey}${maze.salt === '' ? '' : `:${maze.salt}`}|${maze.size}|${rows}|s${point(maze.start)}|g${point(maze.goal)}|w${switches}|k${maze.keys.map(point).join(';')}`;
  return `${dailyHash32(body).toString(16).padStart(8, '0')}${dailyHash32(`${body}#2`).toString(16).padStart(8, '0')}`;
};

// ---------------------------------------------------------------- replay

export const dailyMaxMoves = (size: number): number => size * size * DAILY_MAX_MOVES_PER_TILE;

/** One step from (x, y) on the board, wrapping at the edge (only a lit wrap's border tile is open there). */
export const dailyStep = (size: number, x: number, y: number, code: string): DailyPoint | null => {
  const step = STEPS.find(([c]) => c === code);
  return step ? { x: (x + step[1] + size) % size, y: (y + step[2] + size) % size } : null;
};

// Replays a move list on the day's maze. Valid only if every step enters an open tile (a wrap's border tiles count
// once its Switch is lit; stepping off one re-enters at the other) and the LAST step lands on the goal holding every key
// (no moves after the finish). Standing on the goal without every key does not finish.
export const replayDailyMoves = (maze: DailyMaze, moves: string): DailyReplayResult => {
  const { grid, size, start, goal, switches, keys } = maze;
  if (!Array.isArray(grid) || grid.length !== size || !isFloor(grid, start.x, start.y) || !Array.isArray(switches) || !Array.isArray(keys)) {
    return { ok: false, reason: 'bad-maze', index: 0 };
  }
  if (typeof moves !== 'string' || moves.length === 0) {
    return { ok: false, reason: 'empty', index: 0 };
  }
  if (moves.length > dailyMaxMoves(size)) {
    return { ok: false, reason: 'too-long', index: dailyMaxMoves(size) };
  }
  const lit = switches.map(() => false);
  const held = keys.map(() => false);
  let heldCount = 0;
  let x = start.x;
  let y = start.y;
  let switchLitAtMove: number | null = null;
  for (let i = 0; i < moves.length; i += 1) {
    const next = dailyStep(size, x, y, moves[i] as string);
    if (next === null) {
      return { ok: false, reason: 'bad-move', index: i };
    }
    const throughWrap = switches.some((s, j) => lit[j] === true && isWrapBorderTile(s.wrap, size, next.x, next.y));
    if (!isFloor(grid, next.x, next.y) && !throughWrap) {
      return { ok: false, reason: 'blocked', index: i };
    }
    x = next.x;
    y = next.y;
    for (let j = 0; j < switches.length; j += 1) {
      const tile = (switches[j] as DailySwitch).tile;
      if (!lit[j] && tile.x === x && tile.y === y) {
        lit[j] = true;
        if (switchLitAtMove === null) {
          switchLitAtMove = i + 1;
        }
      }
    }
    for (let j = 0; j < keys.length; j += 1) {
      const key = keys[j] as DailyPoint;
      if (!held[j] && key.x === x && key.y === y) {
        held[j] = true;
        heldCount += 1;
      }
    }
    if (x === goal.x && y === goal.y && heldCount === keys.length) {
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
