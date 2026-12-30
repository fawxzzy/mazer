// supabase/functions/mazer-daily-submit/index.ts
import { createClient } from "jsr:@supabase/supabase-js@2";

// src/legacy-runtime/dailyMazeCore.ts
var DAILY_MAZE_VERSION = 2;
var DAILY_SIZE_BY_WEEKDAY = [15, 17, 19, 21, 21, 23, 25];
var DAILY_SWITCHES_BY_WEEKDAY = [1, 1, 1, 2, 2, 2, 3];
var DAILY_KEYS_BY_WEEKDAY = [1, 1, 2, 2, 3, 3, 3];
var DAILY_SWITCH_MIN_MOUTH_DISTANCE = 6;
var DAILY_SWITCH_TARGET_DETOUR_SHARE = 0.5;
var DAILY_SWITCH_MIN_DETOUR = 4;
var DAILY_REGION_MIN_TILES = 12;
var DAILY_CUT_SHARE_TOLERANCE = 0.2;
var DAILY_MAX_ATTEMPTS = 64;
var DAILY_LOOPS_PER_SIZE_DIVISOR = 4;
var DAILY_MAX_MOVES_PER_TILE = 8;
var SALT_PATTERN = /^[0-9a-f]{0,64}$/;
var DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
var DAY_MS = 864e5;
var dailyDateKeyForInstant = (epochMs) => {
  const date = new Date(Math.floor(epochMs / DAY_MS) * DAY_MS);
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};
var isValidDailyDateKey = (dateKey) => {
  const match = DATE_KEY_PATTERN.exec(dateKey);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const ms = Date.UTC(year, Number(match[2]) - 1, Number(match[3]));
  return year >= 2e3 && year <= 9999 && dailyDateKeyForInstant(ms) === dateKey;
};
var dateKeyToUtcMs = (dateKey) => {
  const match = DATE_KEY_PATTERN.exec(dateKey);
  if (!match || !isValidDailyDateKey(dateKey)) {
    throw new Error(`Invalid daily date key: ${dateKey}`);
  }
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
};
var dailyWeekday = (dateKey) => (new Date(dateKeyToUtcMs(dateKey)).getUTCDay() + 6) % 7;
var dailySizeForDate = (dateKey) => DAILY_SIZE_BY_WEEKDAY[dailyWeekday(dateKey)];
var dailySwitchCountForDate = (dateKey) => DAILY_SWITCHES_BY_WEEKDAY[dailyWeekday(dateKey)];
var dailyKeyCountForDate = (dateKey) => DAILY_KEYS_BY_WEEKDAY[dailyWeekday(dateKey)];
var dailyHash32 = (text) => {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
};
var isValidDailySalt = (salt) => typeof salt === "string" && SALT_PATTERN.test(salt);
var dailySeedForDate = (dateKey, salt = "") => {
  dateKeyToUtcMs(dateKey);
  if (!isValidDailySalt(salt)) {
    throw new Error("Invalid daily salt");
  }
  return dailyHash32(`mazer-daily-v${DAILY_MAZE_VERSION}:${dateKey}${salt === "" ? "" : `:${salt}`}`);
};
var attemptSeed = (seed, attempt) => (seed ^ Math.imul(attempt, 2654435769)) >>> 0;
var createRng = (seed) => {
  let state = seed >>> 0;
  return () => {
    state = state + 1831565813 >>> 0;
    let t = state;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
};
var shuffleInPlace = (items, rng) => {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const held = items[i];
    items[i] = items[j];
    items[j] = held;
  }
  return items;
};
var STEPS = [["U", 0, -1], ["D", 0, 1], ["L", -1, 0], ["R", 1, 0]];
var isFloor = (grid, x, y) => grid[y]?.[x] === true;
var distancesFrom = (grid, size, sx, sy) => {
  const dist = new Int32Array(size * size).fill(-1);
  const queue = new Int32Array(size * size);
  let head = 0;
  let tail = 0;
  dist[sy * size + sx] = 0;
  queue[tail++] = sy * size + sx;
  while (head < tail) {
    const at = queue[head++];
    const x = at % size;
    const y = (at - x) / size;
    for (const [, dx, dy] of STEPS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) {
        continue;
      }
      const index = ny * size + nx;
      if (dist[index] !== -1) {
        continue;
      }
      if (!isFloor(grid, nx, ny)) {
        continue;
      }
      dist[index] = dist[at] + 1;
      queue[tail++] = index;
    }
  }
  return dist;
};
var carve = (size, rng) => {
  const grid = Array.from({ length: size }, () => Array.from({ length: size }, () => false));
  const cells = (size - 1) / 2;
  const visited = new Uint8Array(cells * cells);
  const stack = [0];
  visited[0] = 1;
  grid[1][1] = true;
  while (stack.length > 0) {
    const at = stack[stack.length - 1];
    const cx = at % cells;
    const cy = (at - cx) / cells;
    const options = [];
    for (const [, dx, dy] of STEPS) {
      const nx2 = cx + dx;
      const ny2 = cy + dy;
      if (nx2 >= 0 && ny2 >= 0 && nx2 < cells && ny2 < cells && visited[ny2 * cells + nx2] === 0) {
        options.push([nx2, ny2]);
      }
    }
    if (options.length === 0) {
      stack.pop();
      continue;
    }
    const [nx, ny] = options[Math.floor(rng() * options.length)];
    visited[ny * cells + nx] = 1;
    grid[2 * ny + 1][2 * nx + 1] = true;
    grid[cy + ny + 1][cx + nx + 1] = true;
    stack.push(ny * cells + nx);
  }
  return grid;
};
var listSeparatingWalls = (grid, size) => {
  const walls = [];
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
var listWrapLines = (size) => {
  const lines = [];
  for (const axis of ["horizontal", "vertical"]) {
    for (let line = 3; line <= size - 4; line += 2) {
      lines.push({ axis, line });
    }
  }
  return lines;
};
var wrapMouths = (wrap, size) => wrap.axis === "horizontal" ? [wrap.line * size + 1, wrap.line * size + size - 2] : [size + wrap.line, (size - 2) * size + wrap.line];
var isWrapBorderTile = (wrap, size, x, y) => wrap.axis === "horizontal" ? y === wrap.line && (x === 0 || x === size - 1) : x === wrap.line && (y === 0 || y === size - 1);
var pointOf = (index, size) => ({ x: index % size, y: Math.floor(index / size) });
var countReached = (dist) => {
  let count = 0;
  for (let i = 0; i < dist.length; i += 1) {
    if (dist[i] >= 0) {
      count += 1;
    }
  }
  return count;
};
var pathBetween = (grid, size, from, to) => {
  const fromTo = distancesFrom(grid, size, to % size, Math.floor(to / size));
  if (fromTo[from] < 0) {
    return [];
  }
  const path = [from];
  let at = from;
  while (at !== to) {
    const x = at % size;
    const y = (at - x) / size;
    for (const [, dx, dy] of STEPS) {
      const next = (y + dy) * size + x + dx;
      if (isFloor(grid, x + dx, y + dy) && fromTo[next] === fromTo[at] - 1) {
        at = next;
        break;
      }
    }
    path.push(at);
  }
  return path;
};
var cutChain = (grid, size, start, count, rng) => {
  const links = [];
  const used = /* @__PURE__ */ new Set();
  const lines = listWrapLines(size);
  let entry = start.y * size + start.x;
  for (let step = 0; step < count; step += 1) {
    const regionsLeft = count - step + 1;
    const target = 1 / regionsLeft;
    const fromEntry = distancesFrom(grid, size, entry % size, Math.floor(entry / size));
    const regionTiles = countReached(fromEntry);
    let picked = null;
    let fallback = null;
    let fallbackMiss = Number.POSITIVE_INFINITY;
    for (const wrap of shuffleInPlace(lines.filter((w) => !used.has(`${w.axis}${w.line}`)), rng)) {
      const [m1, m2] = wrapMouths(wrap, size);
      if (fromEntry[m1] < 0 || fromEntry[m2] < 0 || m1 === entry || m2 === entry) {
        continue;
      }
      let best = null;
      let bestMiss = Number.POSITIVE_INFINITY;
      for (const tile of pathBetween(grid, size, m1, m2)) {
        const x = tile % size;
        const y = (tile - x) / size;
        if (x % 2 === 1 && y % 2 === 1) {
          continue;
        }
        grid[y][x] = false;
        const side = distancesFrom(grid, size, entry % size, Math.floor(entry / size));
        grid[y][x] = true;
        const nearTiles = countReached(side);
        const farTiles = regionTiles - 1 - nearTiles;
        const m1Near = side[m1] >= 0;
        if (m1Near === side[m2] >= 0) {
          continue;
        }
        if (nearTiles < DAILY_REGION_MIN_TILES || farTiles < DAILY_REGION_MIN_TILES * (regionsLeft - 1)) {
          continue;
        }
        const onFar = (tile2) => fromEntry[tile2] >= 0 && side[tile2] < 0;
        if (regionsLeft > 2 && !lines.some((w) => {
          const [a, b] = wrapMouths(w, size);
          return !used.has(`${w.axis}${w.line}`) && (w.axis !== wrap.axis || w.line !== wrap.line) && onFar(a) && onFar(b);
        })) {
          continue;
        }
        const miss = Math.abs(nearTiles / (regionTiles - 1) - target);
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
    grid[Math.floor(picked.cut / size)][picked.cut % size] = false;
    used.add(`${picked.link.wrap.axis}${picked.link.wrap.line}`);
    links.push(picked.link);
    entry = picked.link.farMouth;
  }
  return links;
};
var labelRegions = (grid, size) => {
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
      if (dist[j] >= 0) {
        labels[j] = next;
      }
    }
    next += 1;
  }
  return labels;
};
var pickSwitchTile = (grid, size, entry, mouth, taken) => {
  const fromEntry = distancesFrom(grid, size, entry % size, Math.floor(entry / size));
  const fromMouth = distancesFrom(grid, size, mouth % size, Math.floor(mouth / size));
  const straight = fromEntry[mouth];
  const target = Math.max(DAILY_SWITCH_MIN_DETOUR, Math.round(straight * DAILY_SWITCH_TARGET_DETOUR_SHARE));
  const mx = mouth % size;
  const my = Math.floor(mouth / size);
  let best = null;
  let bestMiss = Number.POSITIVE_INFINITY;
  for (let i = 0; i < fromEntry.length; i += 1) {
    const toEntry = fromEntry[i];
    const toMouth = fromMouth[i];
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
var pickKeyTile = (grid, size, labels, region, onWalk, taken, rng) => {
  const deadEnds = [];
  const others = [];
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
  return pool.length === 0 ? null : pool[Math.floor(rng() * pool.length)];
};
var farthestCellIn = (dist, size, taken) => {
  let best = null;
  let bestDist = 0;
  for (let y = 1; y < size - 1; y += 2) {
    for (let x = 1; x < size - 1; x += 2) {
      const index = y * size + x;
      const d = dist[index];
      if (d > bestDist && !taken.has(index)) {
        bestDist = d;
        best = index;
      }
    }
  }
  return best;
};
var SOLVER_MAX_FLAGS = 12;
var solveDailyMaze = (maze) => {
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
    switchBit[s.tile.y * size + s.tile.x] |= 1 << i;
    for (let j = 0; j < tiles; j += 1) {
      if (isWrapBorderTile(s.wrap, size, j % size, Math.floor(j / size))) {
        wrapBit[j] |= 1 << i;
      }
    }
  });
  keys.forEach((k, i) => {
    keyBit[k.y * size + k.x] |= 1 << i;
  });
  const goalIndex = goal.y * size + goal.x;
  const total = tiles << flags;
  const prev = new Int32Array(total).fill(-2);
  const move = new Uint8Array(total);
  const queue = new Int32Array(total);
  const startState = start.y * size + start.x;
  let head = 0;
  let tail = 0;
  prev[startState] = -1;
  queue[tail++] = startState;
  let found = -1;
  while (head < tail && found < 0) {
    const state = queue[head++];
    const tile = state % tiles;
    const masks = (state - tile) / tiles;
    const lit = masks % litStates;
    const held = (masks - lit) / litStates;
    const x = tile % size;
    const y = (tile - x) / size;
    for (let m = 0; m < STEPS.length; m += 1) {
      const [, dx, dy] = STEPS[m];
      const nx = (x + dx + size) % size;
      const ny = (y + dy + size) % size;
      const next = ny * size + nx;
      if (!isFloor(grid, nx, ny) && (wrapBit[next] & lit) === 0) {
        continue;
      }
      const nextLit = lit | switchBit[next];
      const nextHeld = held | keyBit[next];
      const nextState = (nextHeld * litStates + nextLit) * tiles + next;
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
  const codes = [];
  for (let at = found; prev[at] !== -1; at = prev[at]) {
    codes.push(STEPS[move[at]][0]);
  }
  return codes.reverse().join("");
};
var buildDailyMaze = (dateKey, salt = "") => {
  const seed = dailySeedForDate(dateKey, salt);
  const weekday = dailyWeekday(dateKey);
  const size = dailySizeForDate(dateKey);
  const switchCount = dailySwitchCountForDate(dateKey);
  const keyCount = dailyKeyCountForDate(dateKey);
  const last = size - 2;
  const corners = [{ x: 1, y: 1 }, { x: last, y: 1 }, { x: 1, y: last }, { x: last, y: last }];
  for (let attempt = 0; attempt < DAILY_MAX_ATTEMPTS; attempt += 1) {
    const rng = createRng(attemptSeed(seed, attempt));
    const grid = carve(size, rng);
    const start = corners[Math.floor(rng() * corners.length)];
    const links = cutChain(grid, size, start, switchCount, rng);
    if (links === null) {
      continue;
    }
    let labels = labelRegions(grid, size);
    const inRegionWalls = listSeparatingWalls(grid, size).filter((wall) => {
      const a = isFloor(grid, wall.x - 1, wall.y) ? wall.y * size + wall.x - 1 : (wall.y - 1) * size + wall.x;
      const b = isFloor(grid, wall.x - 1, wall.y) ? wall.y * size + wall.x + 1 : (wall.y + 1) * size + wall.x;
      return labels[a] === labels[b];
    });
    for (const wall of shuffleInPlace(inRegionWalls, rng).slice(0, Math.floor(size / DAILY_LOOPS_PER_SIZE_DIVISOR))) {
      grid[wall.y][wall.x] = true;
    }
    labels = labelRegions(grid, size);
    const entries = [start.y * size + start.x, ...links.map((link) => link.farMouth)];
    const taken = /* @__PURE__ */ new Set([entries[0]]);
    for (const link of links) {
      taken.add(link.nearMouth);
      taken.add(link.farMouth);
    }
    const lastEntry = entries[switchCount];
    const goalIndex = farthestCellIn(distancesFrom(grid, size, lastEntry % size, Math.floor(lastEntry / size)), size, taken);
    if (goalIndex === null) {
      continue;
    }
    taken.add(goalIndex);
    const switchTiles = [];
    for (let i = 0; i < switchCount; i += 1) {
      const tile = pickSwitchTile(grid, size, entries[i], links[i].nearMouth, taken);
      if (tile === null) {
        break;
      }
      switchTiles.push(tile);
      taken.add(tile);
    }
    if (switchTiles.length !== switchCount) {
      continue;
    }
    const keyTiles = [];
    for (let j = 0; j < keyCount; j += 1) {
      const region = 1 + j % switchCount;
      const entry = entries[region];
      const onWalk = new Set(region < switchCount ? [...pathBetween(grid, size, entry, switchTiles[region]), ...pathBetween(grid, size, switchTiles[region], links[region].nearMouth)] : pathBetween(grid, size, entry, goalIndex));
      const tile = pickKeyTile(grid, size, labels, labels[entry], onWalk, taken, rng);
      if (tile === null) {
        break;
      }
      keyTiles.push(tile);
      taken.add(tile);
    }
    if (keyTiles.length !== keyCount) {
      continue;
    }
    const maze = {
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
      switches: links.map((link, i) => ({ tile: pointOf(switchTiles[i], size), wrap: link.wrap })),
      keys: keyTiles.map((tile) => pointOf(tile, size)),
      parMoves: 0
    };
    const shut = distancesFrom(grid, size, start.x, start.y);
    if (shut[goalIndex] >= 0 || keyTiles.some((tile) => shut[tile] >= 0)) {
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
var dailyMazeFingerprint = (maze) => {
  const rows = maze.grid.map((row) => row.map((open) => open ? "1" : "0").join("")).join("/");
  const point = (p) => `${p.x},${p.y}`;
  const switches = maze.switches.map((s) => `${point(s.tile)}${s.wrap.axis === "horizontal" ? "h" : "v"}${s.wrap.line}`).join(";");
  const body = `v${maze.version}|${maze.dateKey}${maze.salt === "" ? "" : `:${maze.salt}`}|${maze.size}|${rows}|s${point(maze.start)}|g${point(maze.goal)}|w${switches}|k${maze.keys.map(point).join(";")}`;
  return `${dailyHash32(body).toString(16).padStart(8, "0")}${dailyHash32(`${body}#2`).toString(16).padStart(8, "0")}`;
};
var dailyMaxMoves = (size) => size * size * DAILY_MAX_MOVES_PER_TILE;
var dailyStep = (size, x, y, code) => {
  const step = STEPS.find(([c]) => c === code);
  return step ? { x: (x + step[1] + size) % size, y: (y + step[2] + size) % size } : null;
};
var replayDailyMoves = (maze, moves) => {
  const { grid, size, start, goal, switches, keys } = maze;
  if (!Array.isArray(grid) || grid.length !== size || !isFloor(grid, start.x, start.y) || !Array.isArray(switches) || !Array.isArray(keys)) {
    return { ok: false, reason: "bad-maze", index: 0 };
  }
  if (typeof moves !== "string" || moves.length === 0) {
    return { ok: false, reason: "empty", index: 0 };
  }
  if (moves.length > dailyMaxMoves(size)) {
    return { ok: false, reason: "too-long", index: dailyMaxMoves(size) };
  }
  const lit = switches.map(() => false);
  const held = keys.map(() => false);
  let heldCount = 0;
  let x = start.x;
  let y = start.y;
  let switchLitAtMove = null;
  for (let i = 0; i < moves.length; i += 1) {
    const next = dailyStep(size, x, y, moves[i]);
    if (next === null) {
      return { ok: false, reason: "bad-move", index: i };
    }
    const throughWrap = switches.some((s, j) => lit[j] === true && isWrapBorderTile(s.wrap, size, next.x, next.y));
    if (!isFloor(grid, next.x, next.y) && !throughWrap) {
      return { ok: false, reason: "blocked", index: i };
    }
    x = next.x;
    y = next.y;
    for (let j = 0; j < switches.length; j += 1) {
      const tile = switches[j].tile;
      if (!lit[j] && tile.x === x && tile.y === y) {
        lit[j] = true;
        if (switchLitAtMove === null) {
          switchLitAtMove = i + 1;
        }
      }
    }
    for (let j = 0; j < keys.length; j += 1) {
      const key = keys[j];
      if (!held[j] && key.x === x && key.y === y) {
        held[j] = true;
        heldCount += 1;
      }
    }
    if (x === goal.x && y === goal.y && heldCount === keys.length) {
      if (i !== moves.length - 1) {
        return { ok: false, reason: "moves-after-goal", index: i + 1 };
      }
      return { ok: true, moves: moves.length, switchLit: switchLitAtMove !== null, switchLitAtMove };
    }
  }
  return { ok: false, reason: "not-finished", index: moves.length };
};

// supabase/functions/mazer-daily-submit/verify.ts
var emptyMovesFault = (moves) => moves.length === 0 ? { kind: "client-fault", fingerprint: null, reason: "empty" } : null;
var verifyDailySubmission = (input) => {
  const empty = emptyMovesFault(input.moves);
  if (empty) return empty;
  const maze = buildDailyMaze(input.day, input.salt);
  const fingerprint = dailyMazeFingerprint(maze);
  if (input.clientFingerprint !== fingerprint) return { kind: "client-fault", fingerprint, reason: "fingerprint" };
  const replay = replayDailyMoves(maze, input.moves);
  if (replay.ok) return { kind: "verified", fingerprint, moves: replay.moves, switchLit: replay.switchLit };
  return { kind: "rejected", fingerprint, reason: replay.reason };
};

// supabase/functions/mazer-daily-submit/submit.ts
var MAX_BODY_BYTES = 16384;
var FINGERPRINT = /^[0-9a-f]{16}$/;
var MAX_TRY_NO = 4;
var CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};
var json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { ...CORS, "Content-Type": "application/json" }
});
var parseSubmitBody = (raw) => {
  if (!raw || typeof raw !== "object") return null;
  const body = raw;
  if (typeof body.day !== "string" || !isValidDailyDateKey(body.day)) return null;
  if (typeof body.moves !== "string") return null;
  if (typeof body.fingerprint !== "string" || !FINGERPRINT.test(body.fingerprint)) return null;
  const clientMs = Number.isInteger(body.clientMs) && body.clientMs >= 0 && body.clientMs <= 864e5 ? body.clientMs : null;
  let tryNo = null;
  if (body.tryNo !== void 0 && body.tryNo !== null) {
    if (!Number.isInteger(body.tryNo) || body.tryNo < 1 || body.tryNo > MAX_TRY_NO) return null;
    tryNo = body.tryNo;
  }
  return { day: body.day, moves: body.moves, clientMs, fingerprint: body.fingerprint, tryNo };
};
var readBodyCapped = async (req, max) => {
  const declared = req.headers.get("Content-Length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > max)) return null;
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks = [];
  let total = 0;
  for (; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};
var handleDailySubmit = async (req, deps) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { ok: false, reason: "method" });
  const log = (fields) => deps.log?.(JSON.stringify({ fn: "mazer-daily-submit", ...fields }));
  const bytes = await readBodyCapped(req, MAX_BODY_BYTES);
  if (!bytes) return json(413, { ok: false, reason: "too-large" });
  const userId = await deps.getUserId(req.headers.get("Authorization") ?? "");
  if (!userId) return json(401, { ok: false, reason: "auth" });
  let parsed = null;
  try {
    parsed = parseSubmitBody(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  } catch {
    parsed = null;
  }
  if (!parsed) return json(400, { ok: false, reason: "bad-body" });
  const context = await deps.rpc("mazer_daily_replay_context_v1", { p_user_id: userId, p_day: parsed.day });
  if (context.error) return json(502, { ok: false, reason: "context" });
  const ctx = context.data;
  if (!ctx || !ctx.found) return json(409, { ok: false, reason: "no-attempt" });
  if (parsed.tryNo !== null && parsed.tryNo !== ctx.tryNo) {
    log({ verdict: "stale-try" });
    return json(409, { ok: false, reason: "stale-try", tryNo: ctx.tryNo ?? null });
  }
  if (ctx.status !== "started") {
    log({ verdict: "stored", status: ctx.status ?? null });
    return ctx.outcome ? json(200, ctx.outcome) : json(409, { ok: false, reason: "not-started" });
  }
  const empty = emptyMovesFault(parsed.moves);
  if (empty) {
    log({ verdict: "client-fault", rejectReason: empty.reason });
    return json(422, { ok: false, reason: empty.reason, tryKept: true });
  }
  if (ctx.mazeVersion !== DAILY_MAZE_VERSION || typeof ctx.salt !== "string" || !isValidDailySalt(ctx.salt)) {
    return json(500, { ok: false, reason: "server-version" });
  }
  const outcome = verifyDailySubmission({ day: parsed.day, salt: ctx.salt, moves: parsed.moves, clientFingerprint: parsed.fingerprint });
  if (outcome.kind === "client-fault") {
    log({ verdict: "client-fault", rejectReason: outcome.reason });
    return json(422, { ok: false, reason: outcome.reason, tryKept: true });
  }
  const verified = outcome.kind === "verified";
  const rejectReason = outcome.kind === "rejected" ? outcome.reason : null;
  const verdict = verified ? "verified" : "rejected";
  const fingerprint = outcome.fingerprint;
  const record = await deps.rpc("mazer_daily_record_v1", {
    p_user_id: userId,
    p_day: parsed.day,
    p_try_no: ctx.tryNo,
    p_maze_fingerprint: fingerprint,
    p_move_list: verified ? parsed.moves : null,
    p_client_ms: parsed.clientMs,
    p_switch_lit: verified ? outcome.switchLit : null,
    p_verdict: verdict,
    p_reject_reason: rejectReason
  });
  if (record.error) return json(502, { ok: false, reason: "record" });
  log({ verdict, rejectReason });
  return json(200, record.data);
};

// supabase/functions/mazer-daily-submit/index.ts
Deno.serve(async (req) => {
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anonKey || !serviceKey) return json(500, { ok: false, reason: "config" });
  const admin = createClient(url, serviceKey, { db: { schema: "mazer" }, auth: { persistSession: false } });
  return handleDailySubmit(req, {
    getUserId: async (authorization) => {
      const userClient = createClient(url, anonKey, {
        global: { headers: { Authorization: authorization } },
        auth: { persistSession: false }
      });
      const { data, error } = await userClient.auth.getUser();
      return error ? null : data?.user?.id ?? null;
    },
    rpc: async (name, args) => {
      const { data, error } = await admin.rpc(name, args);
      return { data, error };
    },
    log: (line) => console.log(line)
  });
});
