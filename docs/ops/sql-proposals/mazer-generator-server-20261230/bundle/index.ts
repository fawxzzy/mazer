// supabase/functions/mazer-daily-submit/index.ts
import { createClient } from "jsr:@supabase/supabase-js@2";

// supabase/functions/mazer-daily-submit/dailyMazeCore.ts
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
    const at2 = queue[head++];
    const x = at2 % size;
    const y = (at2 - x) / size;
    for (const [, dx, dy] of STEPS) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) {
        continue;
      }
      const index2 = ny * size + nx;
      if (dist[index2] !== -1) {
        continue;
      }
      if (!isFloor(grid, nx, ny)) {
        continue;
      }
      dist[index2] = dist[at2] + 1;
      queue[tail++] = index2;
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
    const at2 = stack[stack.length - 1];
    const cx = at2 % cells;
    const cy = (at2 - cx) / cells;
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
var pointOf = (index2, size) => ({ x: index2 % size, y: Math.floor(index2 / size) });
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
  let at2 = from;
  while (at2 !== to) {
    const x = at2 % size;
    const y = (at2 - x) / size;
    for (const [, dx, dy] of STEPS) {
      const next = (y + dy) * size + x + dx;
      if (isFloor(grid, x + dx, y + dy) && fromTo[next] === fromTo[at2] - 1) {
        at2 = next;
        break;
      }
    }
    path.push(at2);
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
      const index2 = y * size + x;
      const d = dist[index2];
      if (d > bestDist && !taken.has(index2)) {
        bestDist = d;
        best = index2;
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
  for (let at2 = found; prev[at2] !== -1; at2 = prev[at2]) {
    codes.push(STEPS[move[at2]][0]);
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

// src/legacy-runtime/dailyCalendar.ts
var DAILY_MAZE_VERSION2 = 2;
var SALT_PATTERN2 = /^[0-9a-f]{0,64}$/;
var DATE_KEY_PATTERN2 = /^(\d{4})-(\d{2})-(\d{2})$/;
var DAY_MS2 = 864e5;
var dailyDateKeyForInstant2 = (epochMs) => {
  const date = new Date(Math.floor(epochMs / DAY_MS2) * DAY_MS2);
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};
var isValidDailyDateKey2 = (dateKey) => {
  const match = DATE_KEY_PATTERN2.exec(dateKey);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const ms = Date.UTC(year, Number(match[2]) - 1, Number(match[3]));
  return year >= 2e3 && year <= 9999 && dailyDateKeyForInstant2(ms) === dateKey;
};
var dateKeyToUtcMs2 = (dateKey) => {
  const match = DATE_KEY_PATTERN2.exec(dateKey);
  if (!match || !isValidDailyDateKey2(dateKey)) {
    throw new Error(`Invalid daily date key: ${dateKey}`);
  }
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
};
var dailyWeekday2 = (dateKey) => (new Date(dateKeyToUtcMs2(dateKey)).getUTCDay() + 6) % 7;
var dailyHash322 = (text) => {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
};
var isValidDailySalt2 = (salt) => typeof salt === "string" && SALT_PATTERN2.test(salt);
var dailySeedForDate2 = (dateKey, salt = "") => {
  dateKeyToUtcMs2(dateKey);
  if (!isValidDailySalt2(salt)) {
    throw new Error("Invalid daily salt");
  }
  return dailyHash322(`mazer-daily-v${DAILY_MAZE_VERSION2}:${dateKey}${salt === "" ? "" : `:${salt}`}`);
};

// src/legacy-runtime/legacyBoardScale.ts
var LEGACY_BOARD_FLOOR_SCALE_STEP = 0.05;
var LEGACY_BOARD_MIN_TILE_PX = 10;
var LEGACY_BOARD_BASE_SCALE = 38;
var LEGACY_BOARD_MAX_SCALE = 40;
var LEGACY_BOARD_GROWTH_HALF_LEVELS = 200;
var LEGACY_BOARD_MAX_SCALE_STEP = 0.01 + 1e-4;
var resolveLegacyBoardScaleForLevel = (level) => {
  const steps = Number.isFinite(level) ? Math.max(0, level - 1) : 0;
  const span = LEGACY_BOARD_MAX_SCALE - LEGACY_BOARD_BASE_SCALE;
  const raw = LEGACY_BOARD_BASE_SCALE + span * steps / (steps + LEGACY_BOARD_GROWTH_HALF_LEVELS);
  return Math.round(raw * 1e4) / 1e4;
};
var LEGACY_BOARD_SIZE_RULE_LATEST = 3;
var LEGACY_BOARD_SIZE_RULE2_RAMP = [
  [1, 22],
  [10, 23],
  [16, 26],
  [40, 28]
];
var LEGACY_BOARD_SIZE_RULE2_START_SCALE = LEGACY_BOARD_SIZE_RULE2_RAMP[0][1];
var LEGACY_BOARD_SIZE_RULE2_CAP_LEVEL = 250;
var LEGACY_BOARD_SIZE_RULE2_CAP_SCALE = 88;
var LEGACY_BOARD_SIZE_RULE2_MIN_TILE_PX = 5.5;
var LEGACY_BOARD_SIZE_RULE2_FLOOR_STEP = 0.25;
var resolveLegacyBoardScaleForLevelRule2 = (level) => {
  const ordinal = Number.isFinite(level) ? Math.max(1, level) : 1;
  if (ordinal >= LEGACY_BOARD_SIZE_RULE2_CAP_LEVEL) {
    return LEGACY_BOARD_SIZE_RULE2_CAP_SCALE;
  }
  const ramp = LEGACY_BOARD_SIZE_RULE2_RAMP;
  const [rampEndLevel, rampEndScale] = ramp[ramp.length - 1];
  let raw;
  if (ordinal <= rampEndLevel) {
    let index2 = 1;
    while (ramp[index2][0] < ordinal) {
      index2 += 1;
    }
    const [fromLevel, fromScale] = ramp[index2 - 1];
    const [toLevel, toScale] = ramp[index2];
    raw = fromScale + (toScale - fromScale) * (ordinal - fromLevel) / (toLevel - fromLevel);
  } else {
    const easeLevels = LEGACY_BOARD_SIZE_RULE2_CAP_LEVEL - rampEndLevel;
    const easeSteps = ordinal - rampEndLevel;
    raw = rampEndScale + (LEGACY_BOARD_SIZE_RULE2_CAP_SCALE - rampEndScale) * easeSteps * easeSteps / (easeLevels * easeLevels);
  }
  return Math.min(LEGACY_BOARD_SIZE_RULE2_CAP_SCALE, Math.round(raw * 1e4) / 1e4);
};
var LEGACY_BOARD_SIZE_RULE3_CAP_LEVEL = 600;
var LEGACY_BOARD_SIZE_RULE3_CAP_SCALE = 112;
var LEGACY_BOARD_SIZE_RULE3_MIN_TILE_PX = LEGACY_BOARD_SIZE_RULE2_MIN_TILE_PX;
var resolveLegacyBoardScaleForLevelRule3 = (level) => {
  const ordinal = Number.isFinite(level) ? Math.max(1, level) : 1;
  const [rampEndLevel, rampEndScale] = LEGACY_BOARD_SIZE_RULE2_RAMP[LEGACY_BOARD_SIZE_RULE2_RAMP.length - 1];
  if (ordinal <= rampEndLevel) {
    return resolveLegacyBoardScaleForLevelRule2(ordinal);
  }
  if (ordinal >= LEGACY_BOARD_SIZE_RULE3_CAP_LEVEL) {
    return LEGACY_BOARD_SIZE_RULE3_CAP_SCALE;
  }
  const t = (ordinal - rampEndLevel) / (LEGACY_BOARD_SIZE_RULE3_CAP_LEVEL - rampEndLevel);
  const raw = rampEndScale + (LEGACY_BOARD_SIZE_RULE3_CAP_SCALE - rampEndScale) * t * Math.sqrt(t);
  const eased = Math.min(LEGACY_BOARD_SIZE_RULE3_CAP_SCALE, Math.round(raw * 1e4) / 1e4);
  return ordinal < LEGACY_BOARD_SIZE_RULE2_CAP_LEVEL ? Math.min(resolveLegacyBoardScaleForLevelRule2(ordinal), eased) : eased;
};
var resolveLegacyBoardScaleForRule = (level, rule) => {
  if (rule === 3) {
    return resolveLegacyBoardScaleForLevelRule3(level);
  }
  return rule === 2 ? resolveLegacyBoardScaleForLevelRule2(level) : resolveLegacyBoardScaleForLevel(level);
};
var resolveLegacyBoardSizeRuleSpec = (rule) => (
  // Rules 2 and 3 share the start scale, the lattice, the 5.5 px floor and the 15-cell axis; only the top differs.
  rule === 2 || rule === 3 ? {
    rule,
    baseScale: LEGACY_BOARD_SIZE_RULE2_START_SCALE,
    maxScale: rule === 3 ? LEGACY_BOARD_SIZE_RULE3_CAP_SCALE : LEGACY_BOARD_SIZE_RULE2_CAP_SCALE,
    minTilePx: rule === 3 ? LEGACY_BOARD_SIZE_RULE3_MIN_TILE_PX : LEGACY_BOARD_SIZE_RULE2_MIN_TILE_PX,
    floorStep: LEGACY_BOARD_SIZE_RULE2_FLOOR_STEP,
    minScale: LEGACY_BOARD_SIZE_RULE2_START_SCALE,
    minGridAxis: 15
  } : {
    rule: 1,
    baseScale: LEGACY_BOARD_BASE_SCALE,
    maxScale: LEGACY_BOARD_MAX_SCALE,
    minTilePx: LEGACY_BOARD_MIN_TILE_PX,
    floorStep: LEGACY_BOARD_FLOOR_SCALE_STEP,
    minScale: 25,
    minGridAxis: 25
  }
);
var resolveLegacyBoardDimensions = (scale, aspectRatio) => {
  const safeAspectRatio = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  const ratioRoot = Math.sqrt(safeAspectRatio);
  return {
    width: Math.round(scale * ratioRoot),
    height: Math.round(scale / ratioRoot)
  };
};

// src/legacy-runtime/legacyBleedPaths.ts
var BLEED_LARGE_AXIS_LENGTH = 41;
var BLEED_DEFAULT_MIN_ROUTE_RATIO = 0.6;
var BLEED_DEFAULT_MAX_SINGLE_SAVING_RATIO = 0.3;
var BLEED_TARGET_SAVING_RATIO = 0.15;
var bleedPathKey = (path) => `${path.axis}:${path.line}`;
var isBleedPathAvailable = (path, triggered) => path.gated !== true || triggered?.has(bleedPathKey(path)) === true;
var resolveBleedAxisLength = (axis, width, height) => axis === "horizontal" ? height : width;
var resolveBleedAxisCap = (axisLength, requestedPerSide) => axisLength >= BLEED_LARGE_AXIS_LENGTH && (requestedPerSide ?? 0) >= 2 ? 2 : 1;
var DEFAULT_MIN_SEPARATION = (axisLength) => Math.max(8, Math.floor(axisLength / 3));
var BLEED_LADDER_MIN_ROUTE_RATIO = 0.5;
var BLEED_LADDER_MAX_SINGLE_SAVING_RATIO = 0.45;
var BLEED_LADDER_MIN_SEPARATION = (axisLength) => Math.max(4, Math.floor(axisLength / 6));
var dimensions = (grid) => ({
  width: grid[0]?.length ?? 0,
  height: grid.length
});
var isOpenAt = (grid, x, y) => grid[y]?.[x] === true;
var listBleedPaths = (grid) => {
  const { width, height } = dimensions(grid);
  const paths = [];
  for (let y = 1; y < height - 1; y += 1) {
    if (isOpenAt(grid, 0, y) && isOpenAt(grid, width - 1, y)) {
      paths.push({ axis: "horizontal", line: y });
    }
  }
  for (let x = 1; x < width - 1; x += 1) {
    if (isOpenAt(grid, x, 0) && isOpenAt(grid, x, height - 1)) {
      paths.push({ axis: "vertical", line: x });
    }
  }
  return paths;
};
var measureBleedShortestSteps = (grid, start, goal, closedKeys = /* @__PURE__ */ new Set()) => {
  const { width, height } = dimensions(grid);
  if (!isOpenAt(grid, start.x, start.y) || !isOpenAt(grid, goal.x, goal.y)) {
    return null;
  }
  const dist = new Int32Array(width * height).fill(-1);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;
  const startIndex = start.y * width + start.x;
  const goalIndex = goal.y * width + goal.x;
  dist[startIndex] = 0;
  queue[tail++] = startIndex;
  const visit = (from, x, y) => {
    if (!isOpenAt(grid, x, y)) {
      return;
    }
    const index2 = y * width + x;
    if (dist[index2] !== -1) {
      return;
    }
    dist[index2] = dist[from] + 1;
    queue[tail++] = index2;
  };
  while (head < tail) {
    const current = queue[head++];
    if (current === goalIndex) {
      return dist[current];
    }
    const x = current % width;
    const y = (current - x) / width;
    if (x > 0) {
      visit(current, x - 1, y);
    } else if (!closedKeys.has(`horizontal:${y}`)) {
      visit(current, width - 1, y);
    }
    if (x < width - 1) {
      visit(current, x + 1, y);
    } else if (!closedKeys.has(`horizontal:${y}`)) {
      visit(current, 0, y);
    }
    if (y > 0) {
      visit(current, x, y - 1);
    } else if (!closedKeys.has(`vertical:${x}`)) {
      visit(current, x, height - 1);
    }
    if (y < height - 1) {
      visit(current, x, y + 1);
    } else if (!closedKeys.has(`vertical:${x}`)) {
      visit(current, x, 0);
    }
  }
  return null;
};
var closedExcept = (paths, kept) => {
  const closed = /* @__PURE__ */ new Set();
  for (const path of paths) {
    if (!kept.has(bleedPathKey(path))) {
      closed.add(bleedPathKey(path));
    }
  }
  return closed;
};
var auditBleedPaths = (grid, start, goal, triggered) => {
  const all = listBleedPaths(grid);
  const available = all.filter((path) => isBleedPathAvailable(path, triggered));
  const directSteps = measureBleedShortestSteps(grid, start, goal, closedExcept(all, /* @__PURE__ */ new Set()));
  const playableSteps = measureBleedShortestSteps(
    grid,
    start,
    goal,
    closedExcept(all, new Set(available.map(bleedPathKey)))
  );
  const paths = all.map((path) => {
    const stepsAlone = measureBleedShortestSteps(grid, start, goal, closedExcept(all, /* @__PURE__ */ new Set([bleedPathKey(path)])));
    return {
      ...path,
      stepsAlone,
      saving: directSteps !== null && stepsAlone !== null ? Math.max(0, directSteps - stepsAlone) : 0
    };
  });
  return {
    paths,
    perAxis: {
      horizontal: all.filter((path) => path.axis === "horizontal").length,
      vertical: all.filter((path) => path.axis === "vertical").length
    },
    directSteps,
    playableSteps
  };
};
var selectBleedPathsToKeep = (grid, start, goal, options) => {
  const { width, height } = dimensions(grid);
  const audit = auditBleedPaths(grid, start, goal);
  const all = audit.paths;
  if (all.length === 0 || audit.directSteps === null) {
    return { kept: all.map(({ axis, line }) => ({ axis, line })), closed: [] };
  }
  const direct = audit.directSteps;
  const floorSteps = Math.ceil(direct * options.minRouteRatio);
  const singleLimit = Math.floor(direct * options.maxSingleSavingRatio);
  const ordered = [...all].sort((left, right) => left.saving - right.saving || left.line - right.line || (left.axis === right.axis ? 0 : left.axis === "horizontal" ? -1 : 1));
  const kept = /* @__PURE__ */ new Set();
  const keptByAxis = { horizontal: [], vertical: [] };
  const accept = (path) => {
    kept.add(bleedPathKey(path));
    keptByAxis[path.axis].push(path.line);
  };
  for (const path of ordered) {
    const axisLength = resolveBleedAxisLength(path.axis, width, height);
    const lines = keptByAxis[path.axis];
    if (lines.length >= options.capPerAxis[path.axis]) {
      continue;
    }
    if (lines.some((line) => Math.abs(line - path.line) < options.minSeparation(axisLength))) {
      continue;
    }
    if (path.saving > singleLimit) {
      continue;
    }
    const trial = new Set(kept);
    trial.add(bleedPathKey(path));
    const steps = measureBleedShortestSteps(grid, start, goal, closedExcept(all, trial));
    if (steps === null || steps < floorSteps) {
      continue;
    }
    accept(path);
  }
  for (const axis of ["horizontal", "vertical"]) {
    if (options.requiredAxes[axis] && keptByAxis[axis].length === 0) {
      const fallback = ordered.find((path) => path.axis === axis);
      if (fallback) {
        accept(fallback);
      }
    }
  }
  return {
    kept: all.filter((path) => kept.has(bleedPathKey(path))).map(({ axis, line }) => ({ axis, line })),
    closed: all.filter((path) => !kept.has(bleedPathKey(path))).map(({ axis, line }) => ({ axis, line }))
  };
};
var enforceBleedPathLimits = (grid, start, goal, options) => {
  const { width, height } = dimensions(grid);
  const { closed } = selectBleedPathsToKeep(grid, start, goal, options);
  const clearedTiles = [];
  for (const path of closed) {
    const points = path.axis === "horizontal" ? [{ x: 0, y: path.line }, { x: width - 1, y: path.line }] : [{ x: path.line, y: 0 }, { x: path.line, y: height - 1 }];
    for (const point of points) {
      if (grid[point.y][point.x] === true) {
        grid[point.y][point.x] = false;
        clearedTiles.push(point);
      }
    }
  }
  return { closed, clearedTiles };
};

// src/legacy-runtime/legacyBleedGateState.ts
var BLEED_GATE_ACTIVATE_MS = 600;
var BLEED_GATE_REVEAL_MS = 1600;
var BLEED_GATE_ANIMATION_MS = BLEED_GATE_ACTIVATE_MS + BLEED_GATE_REVEAL_MS;
var runtimes = /* @__PURE__ */ new WeakMap();
var bleedGateKey = (gate) => `${gate.axis}:${gate.line}`;
var runtimeFor = (gates) => {
  let runtime = runtimes.get(gates);
  if (!runtime) {
    runtime = { triggeredAtMs: /* @__PURE__ */ new Map(), revision: 0 };
    runtimes.set(gates, runtime);
  }
  return runtime;
};
var mazeWidth = (maze) => maze.width ?? maze.grid[0]?.length ?? 0;
var mazeHeight = (maze) => maze.height ?? maze.grid.length;
var resolveLegacyBleedGateBorderCells = (gate, width, height) => gate.axis === "horizontal" ? [{ x: 0, y: gate.line }, { x: width - 1, y: gate.line }] : [{ x: gate.line, y: 0 }, { x: gate.line, y: height - 1 }];
var isLegacyBleedGateCellHidden = (maze, x, y) => {
  const gates = maze.bleedGates;
  if (!gates || gates.length === 0) {
    return false;
  }
  const width = mazeWidth(maze);
  const height = mazeHeight(maze);
  const onBorder = x === 0 || y === 0 || x === width - 1 || y === height - 1;
  if (!onBorder) {
    return false;
  }
  const triggered = runtimes.get(gates)?.triggeredAtMs;
  for (const gate of gates) {
    if (triggered?.has(bleedGateKey(gate)) === true) {
      continue;
    }
    const hit = gate.axis === "horizontal" ? y === gate.line && (x === 0 || x === width - 1) : x === gate.line && (y === 0 || y === height - 1);
    if (hit) {
      return true;
    }
  }
  return false;
};
var triggerLegacyBleedGate = (maze, gate, nowMs) => {
  if (!maze.bleedGates) {
    return false;
  }
  const runtime = runtimeFor(maze.bleedGates);
  const key = bleedGateKey(gate);
  if (runtime.triggeredAtMs.has(key)) {
    return false;
  }
  runtime.triggeredAtMs.set(key, nowMs);
  runtime.revision += 1;
  return true;
};
var LEGACY_BLEED_GATE_TRAIL_LOOKBACK = 4;
var syncLegacyBleedGatePassOver = (maze, player, trail, nowMs) => {
  const gates = maze.bleedGates;
  if (!gates || gates.length === 0) {
    return [];
  }
  const lit = [];
  const recent = [player, ...trail.slice(Math.max(0, trail.length - LEGACY_BLEED_GATE_TRAIL_LOOKBACK))];
  for (const gate of gates) {
    if (recent.some((point) => point.x === gate.x && point.y === gate.y) && triggerLegacyBleedGate(maze, gate, nowMs)) {
      lit.push(gate);
    }
  }
  return lit;
};

// src/legacy-runtime/legacyDefaults.ts
var clampInteger = (value, min, max) => Math.max(min, Math.min(max, Math.round(value)));

// src/legacy-runtime/legacyHudKeepOut.ts
var LEGACY_HUD_KEEP_OUT_MAX_RECTS = 6;
var normalizeLegacyHudKeepOut = (value) => {
  if (!Array.isArray(value)) return null;
  const rects = [];
  for (const raw of value.slice(0, LEGACY_HUD_KEEP_OUT_MAX_RECTS)) {
    const rect = raw;
    if (rect === null || typeof rect !== "object") continue;
    const { left, top, cols, rows } = rect;
    if (![left, top, cols, rows].every((n) => typeof n === "number" && Number.isFinite(n))) continue;
    const l = Math.max(0, Math.floor(left));
    const t = Math.max(0, Math.floor(top));
    const c = Math.floor(cols);
    const r = Math.floor(rows);
    if (c >= 1 && r >= 1) rects.push({ left: l, top: t, cols: c, rows: r });
  }
  return rects.length > 0 ? rects : null;
};
var isCellInHudKeepOut = (rects, x, y) => {
  if (rects === null || rects === void 0) return false;
  for (const rect of rects) {
    if (x >= rect.left && x < rect.left + rect.cols && y >= rect.top && y < rect.top + rect.rows) return true;
  }
  return false;
};

// src/legacy-runtime/legacyMazeLoops.ts
var LEGACY_EMPTY_LOOP_PLAN = Object.freeze({
  shortcuts: 0,
  alternates: 0,
  decoys: 0,
  maxConnector: 0,
  cellBudget: 0
});
var legacyLoopPlanSize = (plan) => plan.shortcuts + plan.alternates + plan.decoys;
var LOOP_SHORTCUT_MIN_SAVE = 6;
var LOOP_SHORTCUT_MAX_SAVE_PERCENT = 12;
var LOOP_TOTAL_SAVE_PERCENT = 18;
var LOOP_TOLERANCE_MIN = 4;
var LOOP_TOLERANCE_PERCENT = 12;
var LOOP_ALTERNATE_GAIN_PERCENT = 4;
var LOOP_MIN_SEGMENT = 8;
var LOOP_ATTEMPTS = 28;
var LOOP_DECOY_MIN_CELLS = 5;
var LOOP_FELT_HEADROOM = 10;
var createLoopSearch = (width, height, open) => {
  const size = width * height;
  const step = [1, -1, width, -width];
  const interior = (cell) => {
    const x = cell % width;
    const y = (cell - x) / width;
    return x >= 1 && y >= 1 && x <= width - 2 && y <= height - 2;
  };
  const openCount = (cell) => open[cell + 1] + open[cell - 1] + open[cell + width] + open[cell - width];
  const queue = new Int32Array(size);
  const mark = new Int32Array(size);
  const parent = new Int32Array(size);
  const depth = new Int32Array(size);
  let markStamp = 0;
  const CANDIDATE_LIMIT = 96;
  const collect = (host, hostIndex, maxCells, idx2) => {
    const found = [];
    if (maxCells < 1) {
      return found;
    }
    markStamp += 1;
    let head = 0;
    let tail = 0;
    for (let d = 0; d < 4; d += 1) {
      const cell = host + step[d];
      if (!interior(cell) || open[cell] === 1) {
        continue;
      }
      const count = openCount(cell);
      if (count === 2) {
        const far = cell + step[d];
        if (open[far] === 1 && idx2[far] >= 0 && Math.abs(idx2[far] - hostIndex) >= LOOP_MIN_SEGMENT) {
          found.push({ path: [cell], targetIndex: idx2[far] });
        }
        continue;
      }
      if (count !== 1) {
        continue;
      }
      mark[cell] = markStamp;
      parent[cell] = -1;
      depth[cell] = 1;
      queue[tail] = cell;
      tail += 1;
    }
    while (head < tail && found.length < CANDIDATE_LIMIT) {
      const cell = queue[head];
      head += 1;
      const cellDepth = depth[cell];
      if (cellDepth >= maxCells) {
        continue;
      }
      for (let d = 0; d < 4; d += 1) {
        const next = cell + step[d];
        if (!interior(next) || open[next] === 1 || mark[next] === markStamp) {
          continue;
        }
        const count = openCount(next);
        if (count === 1) {
          mark[next] = markStamp;
          let far = -1;
          for (let e = 0; e < 4; e += 1) {
            if (open[next + step[e]] === 1) {
              far = next + step[e];
            }
          }
          if (far >= 0 && idx2[far] >= 0 && Math.abs(idx2[far] - hostIndex) >= LOOP_MIN_SEGMENT) {
            const path = [next];
            for (let at2 = cell; at2 !== -1; at2 = parent[at2]) {
              path.push(at2);
            }
            path.reverse();
            found.push({ path, targetIndex: idx2[far] });
          }
          continue;
        }
        if (count !== 0) {
          continue;
        }
        mark[next] = markStamp;
        parent[next] = cell;
        depth[next] = cellDepth + 1;
        queue[tail] = next;
        tail += 1;
      }
    }
    return found;
  };
  const carve2 = (cells) => {
    const done = [];
    for (let k = 0; k < cells.length; k += 1) {
      const cell = cells[k];
      const expected = k === cells.length - 1 ? 2 : 1;
      if (!interior(cell) || open[cell] === 1 || openCount(cell) !== expected) {
        done.forEach((undo) => {
          open[undo] = 0;
        });
        return false;
      }
      open[cell] = 1;
      done.push(cell);
    }
    return true;
  };
  return { collect, carve: carve2 };
};
var breakAccidentalCycles = (width, height, open, startCell, goalCell, protectedRoute) => {
  const size = width * height;
  const closed = [];
  const step = [1, -1, width, -width];
  const inGrid = (cell, d) => {
    const x = cell % width;
    const y = (cell - x) / width;
    if (d === 0) {
      return x < width - 1;
    }
    if (d === 1) {
      return x > 0;
    }
    if (d === 2) {
      return y < height - 1;
    }
    return y > 0;
  };
  const interior = (cell) => {
    const x = cell % width;
    const y = (cell - x) / width;
    return x >= 1 && y >= 1 && x <= width - 2 && y <= height - 2;
  };
  const degree = (cell) => {
    let n = 0;
    for (let d = 0; d < 4; d += 1) {
      if (inGrid(cell, d) && open[cell + step[d]] === 1) {
        n += 1;
      }
    }
    return n;
  };
  for (let round = 0; round < 24; round += 1) {
    const disc = new Int32Array(size).fill(-1);
    const parent = new Int32Array(size).fill(-1);
    let clock = 0;
    let chord = null;
    for (let root = 0; root < size && chord === null; root += 1) {
      if (open[root] !== 1 || disc[root] !== -1) {
        continue;
      }
      const stackCell = [root];
      const stackDir = [0];
      disc[root] = clock;
      clock += 1;
      while (stackCell.length > 0 && chord === null) {
        const top = stackCell.length - 1;
        const cell = stackCell[top];
        const d = stackDir[top];
        if (d >= 4) {
          stackCell.pop();
          stackDir.pop();
          continue;
        }
        stackDir[top] = d + 1;
        if (!inGrid(cell, d)) {
          continue;
        }
        const next = cell + step[d];
        if (open[next] !== 1 || next === parent[cell]) {
          continue;
        }
        if (disc[next] === -1) {
          disc[next] = clock;
          clock += 1;
          parent[next] = cell;
          stackCell.push(next);
          stackDir.push(0);
        } else if (disc[next] < disc[cell]) {
          chord = [cell, next];
        }
      }
    }
    if (chord === null) {
      break;
    }
    const cycle = [];
    for (let at2 = chord[0]; at2 !== -1; at2 = parent[at2]) {
      cycle.push(at2);
      if (at2 === chord[1]) {
        break;
      }
    }
    const candidates = cycle.map((cell, index2) => ({ cell, index: index2 })).filter(({ cell }) => interior(cell) && cell !== startCell && cell !== goalCell && degree(cell) === 2);
    if (candidates.length === 0) {
      break;
    }
    const middle = (cycle.length - 1) / 2;
    const rank = (entry) => (protectedRoute.has(entry.cell) ? 1e3 : 0) + Math.abs(entry.index - middle);
    candidates.sort((a, b) => rank(a) - rank(b));
    const cut = candidates[0].cell;
    open[cut] = 0;
    closed.push(cut);
  }
  return closed;
};
var createRouteMeter = (size, neighbors, startCell, goalCell) => {
  const dist = new Int32Array(size);
  const queue = new Int32Array(size);
  return (open) => {
    dist.fill(-1);
    let head = 0;
    let tail = 0;
    dist[startCell] = 0;
    queue[tail] = startCell;
    tail += 1;
    while (head < tail) {
      const cell = queue[head];
      head += 1;
      if (cell === goalCell) {
        return dist[cell];
      }
      for (let d = 0; d < 4; d += 1) {
        const next = neighbors[cell * 4 + d];
        if (open[next] !== 1 || dist[next] !== -1) {
          continue;
        }
        dist[next] = dist[cell] + 1;
        queue[tail] = next;
        tail += 1;
      }
    }
    return -1;
  };
};
var planarNeighborCache = /* @__PURE__ */ new Map();
var createPlanarNeighbors = (width, height) => {
  const key = width * 4096 + height;
  const cached = planarNeighborCache.get(key);
  if (cached !== void 0) {
    return cached;
  }
  const table = new Int32Array(width * height * 4);
  for (let cell = 0; cell < width * height; cell += 1) {
    const x = cell % width;
    const y = (cell - x) / width;
    table[cell * 4] = x < width - 1 ? cell + 1 : -1;
    table[cell * 4 + 1] = x > 0 ? cell - 1 : -1;
    table[cell * 4 + 2] = y < height - 1 ? cell + width : -1;
    table[cell * 4 + 3] = y > 0 ? cell - width : -1;
  }
  planarNeighborCache.set(key, table);
  return table;
};
var carveLegacyLoops = (input) => {
  const { width, open, neighbors, startCell, goalCell, plan, rand, evaluate, feltLimit, search } = input;
  const size = width * input.height;
  const records = [];
  let cellsCarved = 0;
  let attempts = 0;
  const rejected = { noConnector: 0, kindMismatch: 0, carveFailed: 0, feltRejected: 0 };
  const wanted = [];
  for (let n = 0; n < plan.shortcuts; n += 1) {
    wanted.push("shortcut");
  }
  for (let n = 0; n < plan.alternates; n += 1) {
    wanted.push("alternate");
  }
  if (wanted.length === 0) {
    return { records, cellsCarved, attempts, rejected };
  }
  for (let index2 = wanted.length - 1; index2 > 0; index2 -= 1) {
    const other = rand() % (index2 + 1);
    const tmp = wanted[index2];
    wanted[index2] = wanted[other];
    wanted[other] = tmp;
  }
  const dS = new Int32Array(size);
  const dG = new Int32Array(size);
  const queue = new Int32Array(size);
  const bfs = (from, out) => {
    out.fill(-1);
    let head = 0;
    let tail = 0;
    out[from] = 0;
    queue[tail] = from;
    tail += 1;
    while (head < tail) {
      const cell = queue[head];
      head += 1;
      for (let d = 0; d < 4; d += 1) {
        const next = neighbors[cell * 4 + d];
        if (open[next] !== 1 || out[next] !== -1) {
          continue;
        }
        out[next] = out[cell] + 1;
        queue[tail] = next;
        tail += 1;
      }
    }
  };
  const buildRoute = () => {
    bfs(startCell, dS);
    bfs(goalCell, dG);
    const route2 = [startCell];
    for (let cell = startCell; cell !== goalCell; ) {
      let chosen = -1;
      for (let d = 0; d < 4; d += 1) {
        const next = neighbors[cell * 4 + d];
        if (open[next] === 1 && dS[next] === dS[cell] + 1 && dG[next] === dG[cell] - 1) {
          chosen = next;
          break;
        }
      }
      if (chosen < 0) {
        return [];
      }
      route2.push(chosen);
      cell = chosen;
    }
    return route2;
  };
  const routeIdx = new Int32Array(size);
  let route = buildRoute();
  const refreshRoute = () => {
    routeIdx.fill(-1);
    route.forEach((cell, index2) => {
      routeIdx[cell] = index2;
    });
  };
  refreshRoute();
  const initialRoute = route.length - 1;
  evaluate();
  if (route.length < 2 * LOOP_MIN_SEGMENT + 6) {
    return { records, cellsCarved, attempts, rejected };
  }
  let savedTotal = 0;
  for (const kind of wanted) {
    if (cellsCarved >= plan.cellBudget) {
      break;
    }
    for (let attempt = 0; attempt < LOOP_ATTEMPTS; attempt += 1) {
      attempts += 1;
      const routeLength = route.length - 1;
      const tolerance = Math.max(LOOP_TOLERANCE_MIN, Math.floor(routeLength * LOOP_TOLERANCE_PERCENT / 100));
      const gainLimit = Math.max(2, Math.floor(routeLength * LOOP_ALTERNATE_GAIN_PERCENT / 100));
      const minSave = Math.max(LOOP_SHORTCUT_MIN_SAVE, Math.ceil(routeLength / 20));
      const maxSave = Math.max(
        minSave,
        Math.min(
          Math.floor(routeLength * LOOP_SHORTCUT_MAX_SAVE_PERCENT / 100),
          Math.floor(initialRoute * LOOP_TOTAL_SAVE_PERCENT / 100) - savedTotal
        )
      );
      const hostIndex = 2 + rand() % Math.max(1, routeLength - 3);
      const host = route[hostIndex];
      const budgetLeft = plan.cellBudget - cellsCarved;
      const candidates = search.collect(host, hostIndex, Math.min(plan.maxConnector, budgetLeft), routeIdx);
      if (candidates.length === 0) {
        rejected.noConnector += 1;
        continue;
      }
      const fitting = candidates.filter((candidate) => {
        const segment2 = Math.abs(candidate.targetIndex - hostIndex);
        const saving2 = segment2 - (candidate.path.length + 1);
        if (kind === "shortcut") {
          return saving2 >= minSave && saving2 <= maxSave;
        }
        return saving2 >= -tolerance && saving2 <= gainLimit && candidate.path.length >= 3;
      });
      if (fitting.length === 0) {
        rejected.kindMismatch += 1;
        continue;
      }
      const chosen = fitting[rand() % fitting.length];
      if (!search.carve(chosen.path)) {
        rejected.carveFailed += 1;
        continue;
      }
      const next = evaluate();
      if (!next.reachedGoal || next.steps > feltLimit) {
        chosen.path.forEach((cell) => {
          open[cell] = 0;
        });
        rejected.feltRejected += 1;
        continue;
      }
      const segment = Math.abs(chosen.targetIndex - hostIndex);
      const saving = segment - (chosen.path.length + 1);
      records.push({
        kind,
        cells: chosen.path,
        from: Math.min(hostIndex, chosen.targetIndex),
        to: Math.max(hostIndex, chosen.targetIndex),
        saving
      });
      cellsCarved += chosen.path.length;
      if (saving > 0) {
        savedTotal += saving;
      }
      route = buildRoute();
      refreshRoute();
      if (route.length < 2 * LOOP_MIN_SEGMENT + 6) {
        return { records, cellsCarved, attempts, rejected };
      }
      break;
    }
  }
  return { records, cellsCarved, attempts, rejected };
};

// src/legacy-runtime/legacyGeometryBudget.ts
var GEOMETRY_BUDGET_WINDOW = 1;
var GEOMETRY_BUDGET_MIN_STEP = GEOMETRY_BUDGET_WINDOW + 1;
var GEOMETRY_BUDGET_BASE_CANDIDATES = 24;
var SCHEDULE_CONTROL_POINTS = [
  [2, 89],
  [4, 123],
  [6, 153],
  [10, 215],
  [16, 372],
  [36, 435]
];
var GEOMETRY_BUDGET_TAIL_STEP = 2;
var resolveGeometryBudgetSchedule = (level) => {
  const points = SCHEDULE_CONTROL_POINTS;
  const last = points[points.length - 1];
  if (level >= last[0]) {
    return last[1] + GEOMETRY_BUDGET_TAIL_STEP * (level - last[0]);
  }
  for (let index2 = 1; index2 < points.length; index2 += 1) {
    const [toLevel, toValue] = points[index2];
    if (level <= toLevel) {
      const [fromLevel, fromValue] = points[index2 - 1];
      return fromValue + Math.floor((toValue - fromValue) * (level - fromLevel) / (toLevel - fromLevel));
    }
  }
  return last[1];
};
var GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL = 100;
var GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL = 140;
var GEOMETRY_BUDGET_STYLE_BANDS = [
  { fromLevel: 2, rungs: 0 },
  { fromLevel: 10, rungs: 1 },
  { fromLevel: 30, rungs: 2 },
  { fromLevel: GEOMETRY_BUDGET_WRAP_FADE_TO_LEVEL, rungs: 0 }
];
var GEOMETRY_BUDGET_TAPE = ["wrap:v", "wrap:h"];
var BASE_PROFILE = {
  borderFeederTargetPerSide: 0,
  checkpointCountMultiplier: 0.42,
  checkpointCountOverride: 1,
  maxDeadEndCount: 0,
  minCheckpoints: 1,
  requiredOppositeBorderConnections: { horizontal: false, vertical: false },
  routeQualityReinforcementMultiplier: 0,
  shortcutCountMultiplier: 0,
  // 0.8, not the 0.95 the first ladder used: a base maze whose route is short and
  // cheap to build (about 2 ms instead of 4.4 ms, and 71% instead of 30% of bases
  // fit under the level-2 target), because the tuner stretches the route to each
  // level's route target itself. Measured capacity at the top of the ladder is the
  // same or better (p10 763 vs 691).
  straightnessBias: 0.8,
  // MAZER-L8b (owner pick 2026-11-19): each mandatory wrap line is picked by trial so the wrap saves a modest
  // share of the shortest route (aim 15%) instead of the carve-cost pick that routinely removed 50-80% of it.
  // Measured over levels 10-120 x 20 seeds x both boards (docs/research/MAZER_BLEED_PATH_AUDIT.md): mean route
  // left with every wrap open 71% -> 87%, builds 80 -> 29 ms mean, every maze still in its felt window.
  // Ladder only: the default profile keeps its many openings. The menu demo reads this profile too (MAZER-MENU-BLEED).
  bleedPlacement: "least-saving"
};
var resolveGeometryBudgetProfileForRungs = (rungs, level) => {
  const owned = Math.min(GEOMETRY_BUDGET_TAPE.length, Math.max(0, Math.trunc(rungs)));
  const profile = {
    ...BASE_PROFILE,
    requiredOppositeBorderConnections: {
      horizontal: owned >= 2,
      vertical: owned >= 1
    }
  };
  return level !== void 0 ? { ...profile, geometryBudgetLevel: level, journeyLegs: resolveGeometryBudgetJourneyLegs(level) } : profile;
};
var resolveGeometryBudgetJourneyLegs = (level) => level < 4 ? 1 : level < 10 ? 2 : 3;
var mix32 = (a, b) => {
  let h = (a ^ Math.imul(b + 2654435769 | 0, 2246822507)) >>> 0;
  h = Math.imul(h ^ h >>> 16, 73244475) >>> 0;
  h = Math.imul(h ^ h >>> 16, 73244475) >>> 0;
  return (h ^ h >>> 16) >>> 0;
};
var resolveGeometryBudgetCandidateSeed = (playSeed, level, candidateIndex) => mix32(mix32(playSeed >>> 0, level), candidateIndex);
var GEOMETRY_BUDGET_CEILING = 930;
var GEOMETRY_BUDGET_FRINGE_CAP = 5;
var GEOMETRY_BUDGET_FELT_SATURATION_LEVEL = (() => {
  let level = 2;
  while (resolveGeometryBudgetSchedule(level + 1) <= GEOMETRY_BUDGET_CEILING) {
    level += 1;
  }
  return level;
})();
var GEOMETRY_BUDGET_TOP_TARGET = resolveGeometryBudgetSchedule(GEOMETRY_BUDGET_FELT_SATURATION_LEVEL);
var GEOMETRY_BUDGET_FRINGE_STEP = 1;
var GEOMETRY_BUDGET_FRINGE_END_LEVEL = GEOMETRY_BUDGET_FELT_SATURATION_LEVEL + Math.floor(GEOMETRY_BUDGET_FRINGE_CAP / GEOMETRY_BUDGET_FRINGE_STEP);
var GEOMETRY_BUDGET_REVERSE_FLOOR_PERMILLE = 975;
var GEOMETRY_BUDGET_REVERSE_FLOOR_WRAP_PERMILLE = 400;
var GEOMETRY_BUDGET_TUNE_ATTEMPTS = 2;
var GEOMETRY_BUDGET_SATURATION_LEVEL = GEOMETRY_BUDGET_FRINGE_END_LEVEL;
var LAST_BUDGET_LEVEL = GEOMETRY_BUDGET_SATURATION_LEVEL;
var clampBudgetLevel = (level) => Math.min(
  LAST_BUDGET_LEVEL,
  Math.max(2, Math.trunc(Number.isFinite(level) ? level : 2))
);
var resolveGeometryBudgetFeltLevel = (level) => Math.min(
  GEOMETRY_BUDGET_FELT_SATURATION_LEVEL,
  clampBudgetLevel(level)
);
var resolveGeometryBudgetFringeCells = (level) => {
  const past = clampBudgetLevel(level) - GEOMETRY_BUDGET_FELT_SATURATION_LEVEL;
  return past <= 0 ? 0 : Math.min(GEOMETRY_BUDGET_FRINGE_CAP, past * GEOMETRY_BUDGET_FRINGE_STEP);
};
var resolveGeometryBudgetTarget = (level) => {
  const normalized = Math.trunc(level);
  if (!Number.isFinite(normalized) || normalized < 2 || normalized > LAST_BUDGET_LEVEL) {
    return null;
  }
  return resolveGeometryBudgetSchedule(Math.min(normalized, GEOMETRY_BUDGET_FELT_SATURATION_LEVEL));
};
var resolveGeometryBudgetReverseFloor = (level, wrapRungs = 0) => {
  if (!(level >= 2)) {
    return 0;
  }
  const target = resolveGeometryBudgetTarget(resolveGeometryBudgetFeltLevel(level));
  if (target === null) {
    return 0;
  }
  const permille = wrapRungs > 0 ? GEOMETRY_BUDGET_REVERSE_FLOOR_WRAP_PERMILLE : GEOMETRY_BUDGET_REVERSE_FLOOR_PERMILLE;
  return Math.floor(target * permille / 1e3);
};
var resolveGeometryBudgetRungCount = (level) => {
  const normalized = resolveGeometryBudgetFeltLevel(level);
  let rungs = 0;
  for (const band of GEOMETRY_BUDGET_STYLE_BANDS) {
    if (normalized >= band.fromLevel) {
      rungs = band.rungs;
    }
  }
  return rungs;
};
var resolveGeometryBudgetLoneWrapAxis = (level, seed) => {
  const bounded = resolveGeometryBudgetFeltLevel(level);
  return mix32(seed >>> 0, Math.imul(bounded, 41) + 23) % 1e3 < 500 ? "horizontal" : "vertical";
};
var resolveGeometryBudgetGateWrapFloor = (level, gateLevel) => {
  const felt = resolveGeometryBudgetFeltLevel(level);
  return gateLevel && felt >= GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL ? 1 : 0;
};
var GEOMETRY_BUDGET_WRAP_CEILING_ALLOWANCE_PER_WRAP = 60;
var resolveGeometryBudgetWrapCeilingAllowance = (wraps) => Math.max(0, Math.trunc(wraps)) * GEOMETRY_BUDGET_WRAP_CEILING_ALLOWANCE_PER_WRAP;
var resolveGeometryBudgetGateSearch = (level, gateLevel, wrapRungs) => {
  if (!gateLevel) {
    return false;
  }
  if (resolveGeometryBudgetGateWrapFloor(level, gateLevel) > 0) {
    return true;
  }
  return resolveGeometryBudgetFeltLevel(level) < GEOMETRY_BUDGET_WRAP_FADE_FROM_LEVEL && wrapRungs > 0;
};
var GEOMETRY_BUDGET_WRAP_BASE_ATTEMPTS = 12;
var GEOMETRY_BUDGET_ROUTE_SHARE_PERCENT = 12;
var resolveGeometryBudgetRouteTarget = (level) => {
  const target = resolveGeometryBudgetTarget(resolveGeometryBudgetFeltLevel(level)) ?? GEOMETRY_BUDGET_TOP_TARGET;
  return Math.floor(target * GEOMETRY_BUDGET_ROUTE_SHARE_PERCENT / 100);
};
var FILL_FLOOR_POINTS = [
  [10, 196],
  [20, 324],
  [50, 413],
  [100, 460],
  [150, 483],
  [198, 523],
  [283, 540]
];
var GEOMETRY_BUDGET_FILL_PERCENT = 97;
var GEOMETRY_BUDGET_FILL_FIRST_LEVEL = 10;
var resolveGeometryBudgetFillFloor = (level) => {
  const bounded = Math.trunc(Number.isFinite(level) ? level : 0);
  if (bounded < GEOMETRY_BUDGET_FILL_FIRST_LEVEL) {
    return 0;
  }
  const felt = Math.min(bounded, GEOMETRY_BUDGET_FELT_SATURATION_LEVEL);
  const points = FILL_FLOOR_POINTS;
  let value = points[points.length - 1][1];
  for (let index2 = 1; index2 < points.length; index2 += 1) {
    const [toLevel, toValue] = points[index2];
    if (felt <= toLevel) {
      const [fromLevel, fromValue] = points[index2 - 1];
      value = fromValue + Math.floor((toValue - fromValue) * (felt - fromLevel) / (toLevel - fromLevel));
      break;
    }
  }
  return Math.floor(value * GEOMETRY_BUDGET_FILL_PERCENT / 100);
};
var GEOMETRY_BUDGET_FILL_REFERENCE_CELLS = 25 * 51;
var resolveGeometryBudgetBoardFillFloor = (fillFloor, boardCells) => {
  if (!(fillFloor > 0) || !Number.isFinite(boardCells) || boardCells <= GEOMETRY_BUDGET_FILL_REFERENCE_CELLS) {
    return Math.max(0, Math.trunc(Number.isFinite(fillFloor) ? fillFloor : 0));
  }
  return Math.floor(fillFloor * boardCells / GEOMETRY_BUDGET_FILL_REFERENCE_CELLS);
};
var GEOMETRY_BUDGET_FELT_REFERENCE_SCALE = 38;
var resolveGeometryBudgetBoardFeltPermille = (scale) => {
  if (!Number.isFinite(scale) || scale <= GEOMETRY_BUDGET_FELT_REFERENCE_SCALE) {
    return 1e3;
  }
  const reference = GEOMETRY_BUDGET_FELT_REFERENCE_SCALE * GEOMETRY_BUDGET_FELT_REFERENCE_SCALE;
  return Math.floor(1e3 * Math.round(scale * 1e4) * Math.round(scale * 1e4) / (reference * 1e8));
};
var scaleGeometryBudgetFelt = (value, permille) => permille <= 1e3 ? value : Math.floor(value * permille / 1e3);
var resolveGeometryBudgetMaxBranch = (level) => Math.min(40, 8 + Math.floor(resolveGeometryBudgetFeltLevel(level) / 6));
var resolveGeometryBudgetRouteBranch = (level) => Math.min(16, 6 + Math.floor(resolveGeometryBudgetFeltLevel(level) / 10));
var resolveGeometryBudgetForks = (level) => Math.min(30, 2 + Math.floor(resolveGeometryBudgetFeltLevel(level) / 5));
var GEOMETRY_BUDGET_LOOP_FIRST_LEVEL = 12;
var GEOMETRY_BUDGET_LOOP_FULL_LEVEL = 120;
var GEOMETRY_BUDGET_LOOP_PURE_FLOOR_PERCENT = 30;
var GEOMETRY_BUDGET_LOOP_REFERENCE_CELLS = 1275;
var GEOMETRY_BUDGET_LOOP_MAX_COUNT = 8;
var GEOMETRY_BUDGET_LOOP_BASE_ATTEMPTS = 6;
var GEOMETRY_BUDGET_TIE_RETRY_BASES = 5;
var resolveGeometryBudgetLoopPurePercent = (level) => {
  const bounded = resolveGeometryBudgetFeltLevel(level);
  if (bounded < GEOMETRY_BUDGET_LOOP_FIRST_LEVEL) {
    return 100;
  }
  const span = GEOMETRY_BUDGET_LOOP_FULL_LEVEL - (GEOMETRY_BUDGET_LOOP_FIRST_LEVEL - 1);
  const drop = Math.floor((bounded - (GEOMETRY_BUDGET_LOOP_FIRST_LEVEL - 1)) * (100 - GEOMETRY_BUDGET_LOOP_PURE_FLOOR_PERCENT) / span);
  return 100 - Math.min(100 - GEOMETRY_BUDGET_LOOP_PURE_FLOOR_PERCENT, drop);
};
var resolveGeometryBudgetLoopPlan = (level, seed, cells) => {
  const bounded = resolveGeometryBudgetFeltLevel(level);
  if (bounded < GEOMETRY_BUDGET_LOOP_FIRST_LEVEL) {
    return LEGACY_EMPTY_LOOP_PLAN;
  }
  const salt = Math.imul(bounded, 31) >>> 0;
  if (mix32(seed >>> 0, salt + 1) % 100 < resolveGeometryBudgetLoopPurePercent(bounded)) {
    return LEGACY_EMPTY_LOOP_PLAN;
  }
  const areaScale = Math.max(1, cells) / GEOMETRY_BUDGET_LOOP_REFERENCE_CELLS;
  const base = 1 + Math.floor((bounded - GEOMETRY_BUDGET_LOOP_FIRST_LEVEL) / 36);
  const jitter = mix32(seed >>> 0, salt + 2) % 3 - 1;
  const count = Math.min(GEOMETRY_BUDGET_LOOP_MAX_COUNT, Math.max(1, Math.round(base * areaScale) + jitter));
  const decoyPercent = Math.min(40, Math.max(0, Math.floor((bounded - 30) / 2)));
  const alternatePercent = Math.min(45, 10 + Math.floor((bounded - GEOMETRY_BUDGET_LOOP_FIRST_LEVEL) / 2));
  let shortcuts = 0;
  let alternates = 0;
  let decoys = 0;
  for (let index2 = 0; index2 < count; index2 += 1) {
    const roll = mix32(seed >>> 0, salt + 3 + index2) % 100;
    if (roll < decoyPercent) {
      decoys += 1;
    } else if (roll < decoyPercent + alternatePercent) {
      alternates += 1;
    } else {
      shortcuts += 1;
    }
  }
  return {
    shortcuts,
    alternates,
    decoys,
    maxConnector: Math.min(36, 10 + Math.floor(bounded / 6)),
    cellBudget: Math.round(Math.max(1, cells) * 0.06)
  };
};
var resolveGeometryBudgetProfile = (level) => resolveGeometryBudgetProfileForRungs(resolveGeometryBudgetRungCount(level), clampBudgetLevel(level));

// src/legacy-runtime/legacyMazeIslands.ts
var DX = [1, -1, 0, 0];
var DY = [0, 0, 1, -1];
var flood = (maze, fromX, fromY, visited, wrap) => {
  const { width, height, grid } = maze;
  if (grid[fromY]?.[fromX] !== true || visited[fromY * width + fromX] === 1) {
    return 0;
  }
  const stack = [fromY * width + fromX];
  visited[fromY * width + fromX] = 1;
  let count = 0;
  while (stack.length > 0) {
    const cell = stack.pop();
    count += 1;
    const x = cell % width;
    const y = Math.floor(cell / width);
    for (let d = 0; d < 4; d += 1) {
      if (!wrap && (x + DX[d] < 0 || x + DX[d] >= width || y + DY[d] < 0 || y + DY[d] >= height)) {
        continue;
      }
      const nx = (x + DX[d] + width) % width;
      const ny = (y + DY[d] + height) % height;
      const index2 = ny * width + nx;
      if (grid[ny]?.[nx] === true && visited[index2] === 0) {
        visited[index2] = 1;
        stack.push(index2);
      }
    }
  }
  return count;
};
var findFloorIslands = (maze, wrap = true) => {
  const { width, height, grid } = maze;
  const visited = new Uint8Array(width * height);
  const reachableCells = flood(maze, maze.start.x, maze.start.y, visited, wrap);
  let floorCells = 0;
  const islands = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (grid[y]?.[x] !== true) {
        continue;
      }
      floorCells += 1;
      if (visited[y * width + x] === 1) {
        continue;
      }
      const before = visited.slice();
      flood(maze, x, y, visited, wrap);
      const cells = [];
      for (let i = 0; i < visited.length; i += 1) {
        if (visited[i] === 1 && before[i] === 0) {
          cells.push({ x: i % width, y: Math.floor(i / width) });
        }
      }
      islands.push({ cells });
    }
  }
  const islandCells = islands.reduce((sum, island) => sum + island.cells.length, 0);
  return { floorCells, reachableCells, islands, islandCells };
};
var fillFloorIslands = (maze) => {
  const report = findFloorIslands(maze);
  const filled = [];
  for (const island of report.islands) {
    for (const cell of island.cells) {
      maze.grid[cell.y][cell.x] = false;
      filled.push({ x: cell.x, y: cell.y });
    }
  }
  filled.sort((a, b) => a.y - b.y || a.x - b.x);
  return filled;
};
var fillUnreachableCells = (open, neighbors, startCell) => {
  const seen = new Uint8Array(open.length);
  if (open[startCell] === 1) {
    const stack = [startCell];
    seen[startCell] = 1;
    while (stack.length > 0) {
      const cell = stack.pop();
      for (let d = 0; d < 4; d += 1) {
        const next = neighbors[cell * 4 + d];
        if (open[next] === 1 && seen[next] === 0) {
          seen[next] = 1;
          stack.push(next);
        }
      }
    }
  }
  const filled = [];
  for (let cell = 0; cell < open.length; cell += 1) {
    if (open[cell] === 1 && seen[cell] === 0) {
      open[cell] = 0;
      filled.push(cell);
    }
  }
  return filled;
};

// src/legacy-runtime/legacyMenuSnapshot.ts
var LEGACY_MENU_BLUEPRINT_SOURCE_SIZE = 25;
var LEGACY_MENU_SNAPSHOT_SIZE = 49;
var LEGACY_MENU_SNAPSHOT_COORDINATE_SCALE = Math.trunc(
  (LEGACY_MENU_SNAPSHOT_SIZE - 1) / (LEGACY_MENU_BLUEPRINT_SOURCE_SIZE - 1)
);

// src/config/tuning.ts
var legacyTuning = {
  board: {
    // Legacy C++ truth (`MazerGameModeBase::SetupGrid`): default `_Scale` when unset.
    scale: 50,
    // Legacy C++ truth (`MazerGameModeBase`): checkpoint scalar used in count formula.
    checkPointModifier: 0.35,
    // Rebuild lane balance kept from current gameplay pass.
    shortcutCountModifier: {
      menu: 0.13,
      game: 0.18
    },
    frame: {
      shadowOffsetY: 8,
      shadowExpandPx: 24,
      shadowAlpha: 0.32,
      outerExpandPx: 18,
      outerAlpha: 0.76,
      outerStrokeWidth: 2,
      innerStrokeWidth: 2,
      panelAlpha: 0.66,
      glowExpandPx: 30,
      glowAlpha: 0.06,
      wellInsetPx: 8,
      wellAlpha: 0.08,
      edgeShadeWidthPx: 8,
      edgeShadeAlpha: 0.06,
      cornerTickInsetPx: 10,
      cornerTickLengthPx: 18,
      cornerTickAlpha: 0.14,
      topHighlightInsetPx: 8,
      topHighlightHeightPx: 2,
      topHighlightAlpha: 0.1
    },
    tile: {
      floorInsetRatio: 0.1,
      floorInsetAlpha: 0.92,
      floorSheenAlpha: 0.14,
      wallAlpha: 1,
      floorGridAlpha: 0.05,
      bevelRatio: 0.08,
      floorHighlightAlpha: 0.22,
      floorShadowAlpha: 0.16
    },
    goalPulse: {
      basePulse: 0.98,
      waveAmplitude: 0.24,
      waveSpeed: 54e-4,
      glowAlpha: 0.68,
      ringAlpha: 1,
      outerRingAlpha: 0.74,
      glowRadiusRatio: 0.68,
      ringRadiusRatio: 0.35,
      outerRingRadiusRatio: 0.62,
      coreRadiusRatio: 0.18,
      ringWidthRatio: 0.085,
      outerRingWidthRatio: 0.036,
      sparkLengthRatio: 0.3,
      sparkAlpha: 0.74,
      coreHighlightRadiusRatio: 0.082,
      tileHaloAlpha: 0.4,
      beaconRadiusRatio: 0.88,
      beaconAlpha: 0.24,
      reticleInsetRatio: 0.1
    },
    trail: {
      minAlpha: 0.24,
      maxAlpha: 0.9,
      minLineAlpha: 0.38,
      maxLineAlpha: 0.98,
      insetRatio: 0.31,
      lineWidthRatio: 0.12,
      glowLineWidthRatio: 0.2,
      glowMinAlpha: 0.12,
      glowMaxAlpha: 0.24,
      nodeRadiusRatio: 0.074,
      headAlphaBoost: 0.16,
      headRadiusRatio: 0.138,
      headPulseAmplitude: 0.08,
      backtrackAlphaScale: 0.48,
      backtrackLineAlphaScale: 0.58,
      backtrackInsetRatio: 0.41,
      backtrackNodeRadiusRatio: 0.084,
      backtrackOutlineAlpha: 0.9,
      backtrackGlowAlpha: 0.16,
      backtrackLineWidthRatio: 0.084,
      backtrackGlowLineWidthRatio: 0.15,
      targetBracketInsetRatio: 0.14,
      targetBracketLengthRatio: 0.18,
      targetBracketAlpha: 0.82,
      targetTileAlpha: 0.16
    },
    actor: {
      shadowAlpha: 0.76,
      shadowRadiusRatio: 0.4,
      shadowOffsetYRatio: 0.05,
      emphasisFloorAlpha: 0.34,
      emphasisFloorRadiusRatio: 0.74,
      haloAlpha: 0.46,
      haloMinimumAlpha: 0.42,
      haloRadiusRatio: 0.5,
      coreRadiusRatio: 0.38,
      ringRadiusRatio: 0.4,
      ringWidthRatio: 0.11,
      focusRingAlpha: 0.92,
      focusRingRadiusRatio: 0.62,
      focusRingWidthRatio: 0.058,
      outerRingRadiusRatio: 0.56,
      outerRingAlpha: 0.54,
      outerRingMinimumAlpha: 0.72,
      highlightOffsetRatio: 0.072,
      highlightRadiusRatio: 0.112,
      silhouetteRadiusRatio: 0.5,
      silhouetteStrokeWidthRatio: 0.12,
      minimumVisibleRadiusRatio: 0.3,
      pointerOffsetRatio: 0.25,
      pointerLengthRatio: 0.38,
      pointerBaseWidthRatio: 0.13,
      pointerRadiusRatio: 0.065,
      pointerWidthRatio: 0.074,
      pulseAmplitude: 0.13,
      pulseSpeed: 61e-4,
      backtrackHaloAlpha: 0.28,
      deadEndRingAlpha: 0.84,
      reacquireRingAlpha: 0.98,
      anticipationNudgeRatio: 0.09,
      reacquireNudgeRatio: 0.05,
      goalHaloAlpha: 0.74
    },
    telegraph: {
      tileInsetRatio: 0.18,
      laneWidthRatio: 0.1,
      gateBarWidthRatio: 0.12,
      ringWidthRatio: 0.052,
      pulseAlphaMin: 0.26,
      pulseAlphaMax: 0.84,
      readinessAlphaScale: 0.78,
      connectorOffsetRatio: 0.16,
      keyRadiusRatio: 0.16
    }
  },
  menu: {
    layout: {
      narrowBreakpoint: 620,
      smallMazeMaxSpanTiles: 25,
      mediumMazeMaxSpanTiles: 39,
      smallMazeMaxSafeOccupancyWide: 0.74,
      smallMazeMaxSafeOccupancyCompact: 0.82,
      mediumMazeMaxSafeOccupancyWide: 0.88,
      mediumMazeMaxSafeOccupancyCompact: 0.92,
      smallMazeMaxTilePxWide: 18,
      smallMazeMaxTilePxCompact: 14
    },
    intentFeed: {
      insetXPx: 18,
      insetYPx: 20,
      widthPx: 472,
      compactWidthPx: 348,
      minWidthPx: 252,
      compactMinWidthPx: 220,
      maxWidthRatio: 0.34,
      compactMaxWidthRatio: 0.82,
      maxVisibleEntries: 5,
      portraitVisibleEntries: 3,
      landscapeVisibleEntries: 4,
      expandedVisibleEntries: 5,
      compactLandscapeVisibleEntriesMinWidthPx: 700,
      compactLandscapeVisibleEntriesMinHeightPx: 420,
      expandedVisibleEntriesMinWidthPx: 960,
      expandedVisibleEntriesMinHeightPx: 700,
      minHeightPx: 72,
      compactMinHeightPx: 64,
      paddingXPx: 20,
      paddingYPx: 10,
      compactPaddingYPx: 8,
      lineHeightPx: 24,
      compactLineHeightPx: 20,
      entryGapPx: 4,
      compactEntryGapPx: 2,
      statusFontPx: 16,
      compactStatusFontPx: 14,
      entryFontPx: 15,
      compactEntryFontPx: 13,
      summaryMaxChars: 40,
      compactSummaryMaxChars: 30,
      statusMaxChars: 40,
      compactStatusMaxChars: 30,
      fadeDurationMs: 540,
      transitionMs: 440,
      transitionStartAlpha: 0.52,
      replacementOverlapMs: 180,
      slideOffsetLines: 0.56,
      upwardDriftPx: 10,
      compactUpwardDriftPx: 8,
      lineAlphaScales: [1, 0.72, 0.5, 0.32, 0.18],
      occlusionPadPx: 36,
      boardGapPx: 12,
      installGapPx: 12,
      commentaryRailEnabled: false,
      commentaryRailMinViewportWidthPx: 960,
      commentaryRailMinViewportHeightPx: 620,
      commentaryRailMinAspectRatio: 1.2,
      desktopBottomWidthPx: 780,
      desktopBottomMinWidthPx: 500,
      desktopBottomMaxWidthRatio: 0.6
    },
    runtime: {
      diagnosticsPublishIntervalMs: 1500,
      recentFrameWindow: 180,
      heapSampleWindow: 45,
      degradeAverageFrameMs: 19,
      recoverAverageFrameMs: 16.5,
      degradeSpikeCount: 4,
      recoverSpikeCount: 1,
      heapGrowthThrottleBytes: 125e4,
      heapGrowthRecoverBytes: 6e5,
      postHiddenRecoveryMs: 2200,
      spikeFrameMs: 50,
      lowPowerHardwareConcurrencyMax: 4,
      // full was 83ms (~12fps) -- a deliberate battery-saving throttle, but
      // far too coarse for the starfield's fast/near "warp streak" stars and
      // the continuously-time-driven glass shard/drift rune motion, both of
      // which sample raw current time on every actual redraw: at 12fps that
      // reads as visibly choppy/glitchy rather than smooth drift. update()
      // already drives this at the real per-frame rate regardless -- this
      // was purely an extra throttle on top, so lowering it to match a
      // real frame is a straight smoothness win, not new per-frame cost.
      // throttled/hidden are real performance-degradation fallbacks. throttled used to be 250 ms (4 updates a
      // second), which on a phone that counts as low power (4 or fewer cores, or Save-Data) made every star hop
      // four times a second instead of drifting; 100 ms (10 a second) keeps most of the saving and reads as motion.
      ambientUpdateIntervalMs: {
        // MAZER-PERF-010: ~30 Hz, not 16 ms. The starfield replays ~4.7k Graphics commands per redraw, the largest remaining
        // per-frame menu cost; stars drift slowly and twinkle off the scene clock, so 30 Hz still reads as continuous motion
        // (the 83 ms / 12 fps value described above is the one that looked choppy) and the redraw cost halves.
        full: 33,
        throttled: 100,
        hidden: 1e3
      },
      deferredTasksPerFrame: {
        full: 2,
        throttled: 1,
        hidden: 0
      }
    }
  },
  demo: {
    seed: 1988,
    cadence: {
      // Legacy AI was timer-driven (`_PlayerAiDelayDuration`); exact value was BP-driven.
      spawnHoldMs: 360,
      exploreStepMs: 138,
      backtrackStepMs: 138,
      decisionPauseMs: 138,
      anticipationStepMs: 138,
      branchCommitMs: 138,
      branchResumeMs: 138,
      // Ambient shell should linger at the solved end-state long enough to read the full route.
      goalHoldMs: 3900,
      resetHoldMs: 620
    },
    lifecycle: {
      exitArrivalInsetRatio: 0.18,
      reducedMotionChunkSize: 5
    },
    behavior: {
      trailMaxLength: 46,
      aiTilePathAdditionalPaths: 0,
      preserveVisitedOnAiReset: true,
      emulateLogicSwitchPotentialCheckBug: true,
      regenerateSeedStep: 1,
      prerollSteps: 24
    }
  },
  colors: {
    background: {
      deepSpace: 1248547,
      nebula: 3217487,
      nebulaCore: 5649789,
      vignette: 591120,
      star: 16117759,
      cloud: 5911691
    },
    frame: {
      shadow: 132106,
      outer: 856344,
      outerStroke: 3294300,
      innerStroke: 8168912,
      topHighlight: 14216447,
      panel: 1447453,
      panelStroke: 3159882,
      glow: 7505880,
      well: 592914
    },
    wall: {
      // Direct legacy defaults from `MazerGameInstance.h` originals.
      linearRgb: { r: 0.067708, g: 0.067708, b: 0.067708 }
    },
    path: {
      // Direct legacy defaults from `MazerGameInstance.h` originals.
      linearRgb: { r: 0.19099, g: 0.192708, b: 0.18769 }
    },
    player: 7985151,
    playerCore: 16186367,
    playerHalo: 10806527,
    playerShadow: 329487,
    trail: 4371711,
    trailCore: 12054783,
    trailGlow: 1399179,
    goal: 16736884,
    goalCore: 16770794,
    floor: 13158600,
    hud: {
      panel: 462874,
      panelStroke: 7248854,
      accent: 8110591,
      shadow: 66828,
      timerText: 13172688,
      goalText: 16753579,
      hintText: 12109016
    }
  }
};

// src/legacy-runtime/legacyLevelOneShape.ts
var LEGACY_LEVEL_ONE_VARIANTS = Object.freeze(["today", "bend"]);
var resolveLegacyCorridorStepOver = (cross) => Math.max(2, Math.min(5, Math.floor(cross / 4)));
var resolveLegacyCorridorShapeCells = (width, height, shape) => {
  const horizontal = height <= width;
  const length = horizontal ? width : height;
  const cross = horizontal ? height : width;
  const centre = Math.floor(cross / 2);
  const toCell = (u, v) => horizontal ? { x: u, y: v } : { x: v, y: u };
  const first = 1;
  const last = length - 2;
  const straight = () => {
    const route2 = [];
    for (let u = first; u <= last; u += 1) route2.push(toCell(u, centre));
    return { route: route2 };
  };
  const step = resolveLegacyCorridorStepOver(cross);
  const turnAt = Math.round(length * 0.4);
  const side = centre - step;
  const roomForShape = shape === "bend" && side >= 1 && turnAt >= 4 && turnAt <= last - 4;
  if (!roomForShape) return straight();
  const route = [];
  for (let u = first; u <= turnAt; u += 1) route.push(toCell(u, centre));
  for (let v = centre - 1; v >= side; v -= 1) route.push(toCell(turnAt, v));
  for (let u = turnAt + 1; u <= last; u += 1) route.push(toCell(u, side));
  return { route };
};

// src/legacy-runtime/legacyMaze.ts
var LEGACY_MIN_SCALE = 25;
var LEGACY_MIN_GRID_AXIS = 15;
var LEGACY_DEFAULT_MIN_GRID_AXIS = LEGACY_MIN_SCALE;
var resolveMinGridAxis = (minAxis) => typeof minAxis === "number" && Number.isFinite(minAxis) ? clampInteger(minAxis, LEGACY_MIN_GRID_AXIS, LEGACY_DEFAULT_MIN_GRID_AXIS) : LEGACY_DEFAULT_MIN_GRID_AXIS;
var LEGACY_GRID_GROWTH_MAX = 60;
var resolveGridGrowth = (growth) => {
  const axis = (value) => typeof value === "number" && Number.isFinite(value) ? Math.floor(clampInteger(value, 0, LEGACY_GRID_GROWTH_MAX) / 2) * 2 : 0;
  const rows = axis(growth?.rows);
  const cols = axis(growth?.cols);
  return rows > 0 || cols > 0 ? { rows, cols } : null;
};
var resolveWrapShape = (shape) => {
  const axis = (value) => typeof value === "number" && Number.isFinite(value) ? clampInteger(value, 0, 2) : 0;
  const horizontal = axis(shape?.horizontal);
  const vertical = axis(shape?.vertical);
  return horizontal > 0 || vertical > 0 ? { horizontal, vertical } : null;
};
var LEGACY_JOURNEY_MAX_LEGS = 4;
var LEGACY_MAX_SCALE = 150;
var LEGACY_MENU_MIN_SHORTCUT_COUNT = 6;
var DEFAULT_LEGACY_MAZE_GENERATION_PROFILE = {
  borderFeederTargetPerSide: null,
  checkpointCountMultiplier: 1,
  checkpointCountOverride: null,
  maxDeadEndCount: null,
  minCheckpoints: 4,
  requiredOppositeBorderConnections: {
    horizontal: true,
    vertical: true
  },
  routeQualityReinforcementMultiplier: 1,
  shortcutCountMultiplier: 1,
  straightnessBias: 0
};
var normalizeLegacyMazeGenerationProfile = (profile) => ({
  borderFeederTargetPerSide: profile?.borderFeederTargetPerSide === null || profile?.borderFeederTargetPerSide === void 0 ? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.borderFeederTargetPerSide : clampInteger(profile.borderFeederTargetPerSide, 0, 8),
  checkpointCountMultiplier: Math.max(0.2, Math.min(1.6, profile?.checkpointCountMultiplier ?? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.checkpointCountMultiplier)),
  checkpointCountOverride: profile?.checkpointCountOverride === null || profile?.checkpointCountOverride === void 0 ? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.checkpointCountOverride : clampInteger(profile.checkpointCountOverride, 1, 400),
  maxDeadEndCount: profile?.maxDeadEndCount === null || profile?.maxDeadEndCount === void 0 ? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.maxDeadEndCount : clampInteger(profile.maxDeadEndCount, 0, 999),
  // Only materialised when set, so every non-corridor profile keeps its
  // exact prior shape (no `layout` key at all).
  ...profile?.layout === "corridor" ? { layout: "corridor" } : {},
  ...profile?.layout === "corridor" && profile.corridorShape === "bend" ? { corridorShape: profile.corridorShape } : {},
  // Same rule: only materialised for a valid budget level (2..LAST_BUDGET_LEVEL).
  ...typeof profile?.geometryBudgetLevel === "number" && Number.isInteger(profile.geometryBudgetLevel) && profile.geometryBudgetLevel >= 2 && profile.geometryBudgetLevel <= LAST_BUDGET_LEVEL ? { geometryBudgetLevel: profile.geometryBudgetLevel } : {},
  // Same rule: only materialised for a valid journey leg count.
  ...typeof profile?.journeyLegs === "number" && Number.isInteger(profile.journeyLegs) && profile.journeyLegs >= 1 && profile.journeyLegs <= LEGACY_JOURNEY_MAX_LEGS ? { journeyLegs: profile.journeyLegs } : {},
  ...profile?.journeyStart === true ? { journeyStart: true } : {},
  ...profile?.bleedPlacement === "least-saving" ? { bleedPlacement: "least-saving" } : {},
  // Same rule: only materialised when it asks for a wrap, so every other profile keeps its exact prior shape.
  ...resolveWrapShape(profile?.wrapShape) !== null ? { wrapShape: resolveWrapShape(profile?.wrapShape) } : {},
  ...typeof profile?.wrapLadderLevel === "number" && Number.isInteger(profile.wrapLadderLevel) && profile.wrapLadderLevel >= 2 ? { wrapLadderLevel: profile.wrapLadderLevel } : {},
  // Same rule: only materialised below the default floor, so every other profile keeps its exact prior shape.
  ...typeof profile?.minGridAxis === "number" && resolveMinGridAxis(profile.minGridAxis) < LEGACY_DEFAULT_MIN_GRID_AXIS ? { minGridAxis: resolveMinGridAxis(profile.minGridAxis) } : {},
  ...profile?.feltScalesWithBoard === true ? { feltScalesWithBoard: true } : {},
  // Same rule: only materialised when it grows the grid, so every other profile keeps its exact prior shape.
  ...resolveGridGrowth(profile?.gridGrowth) !== null ? { gridGrowth: resolveGridGrowth(profile?.gridGrowth) } : {},
  // Same rule: only materialised when the screen has a footprint to keep clear.
  ...normalizeLegacyHudKeepOut(profile?.hudKeepOut) !== null ? { hudKeepOut: normalizeLegacyHudKeepOut(profile?.hudKeepOut) } : {},
  minCheckpoints: clampInteger(profile?.minCheckpoints ?? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.minCheckpoints, 1, 50),
  requiredOppositeBorderConnections: {
    horizontal: profile?.requiredOppositeBorderConnections?.horizontal ?? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.requiredOppositeBorderConnections.horizontal,
    vertical: profile?.requiredOppositeBorderConnections?.vertical ?? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.requiredOppositeBorderConnections.vertical
  },
  routeQualityReinforcementMultiplier: Math.max(0, Math.min(2, profile?.routeQualityReinforcementMultiplier ?? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.routeQualityReinforcementMultiplier)),
  shortcutCountMultiplier: Math.max(0, Math.min(2, profile?.shortcutCountMultiplier ?? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.shortcutCountMultiplier)),
  straightnessBias: Math.max(0, Math.min(1, profile?.straightnessBias ?? DEFAULT_LEGACY_MAZE_GENERATION_PROFILE.straightnessBias))
});
var createSeededRng = (seed) => {
  let state = seed >>> 0 || 1;
  return () => {
    state = Math.imul(state, 1664525) + 1013904223 >>> 0;
    return state / 4294967296;
  };
};
var normalizeGridDimension = (scale, minAxis) => {
  const floor = resolveMinGridAxis(minAxis);
  const clamped = clampInteger(scale, floor, LEGACY_MAX_SCALE);
  const normalized = clamped % 2 === 0 ? clamped - 1 : clamped;
  return Math.max(floor, normalized);
};
var resolveLegacyGeneratedMenuShortcutCount = (width, height) => {
  const size = Math.round((normalizeGridDimension(width) + normalizeGridDimension(height)) / 2);
  if (size <= 35) {
    return Math.trunc(size * legacyTuning.board.shortcutCountModifier.menu);
  }
  return Math.max(
    LEGACY_MENU_MIN_SHORTCUT_COUNT,
    Math.trunc(size * legacyTuning.board.shortcutCountModifier.menu)
  );
};
var keyForPoint = (point) => `${point.x},${point.y}`;
var createEmptyGrid = (width, height) => Array.from({ length: height }, () => Array.from({ length: width }, () => false));
var createLegacyFloorGrid = (width, height) => {
  const grid = Array.from({ length: height }, () => Array.from({ length: width }, () => true));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        grid[y][x] = false;
      }
    }
  }
  return grid;
};
var clonePoint = (point) => ({ x: point.x, y: point.y });
var resolveWrappedGridPoint = (grid, point) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  if (width <= 0 || height <= 0) {
    return null;
  }
  if (point.x === -1 && point.y >= 0 && point.y < height) {
    return { x: width - 1, y: point.y };
  }
  if (point.x === width && point.y >= 0 && point.y < height) {
    return { x: 0, y: point.y };
  }
  if (point.y === -1 && point.x >= 0 && point.x < width) {
    return { x: point.x, y: height - 1 };
  }
  if (point.y === height && point.x >= 0 && point.x < width) {
    return { x: point.x, y: 0 };
  }
  return null;
};
var resolveLegacyGridStepTarget = (grid, point, direction) => {
  const direct = {
    x: point.x + direction.x,
    y: point.y + direction.y
  };
  if (grid[direct.y]?.[direct.x] === true) {
    return direct;
  }
  const wrapped = resolveWrappedGridPoint(grid, direct);
  return wrapped && grid[wrapped.y]?.[wrapped.x] === true && (wrapped.x !== point.x || wrapped.y !== point.y) ? wrapped : null;
};
var resolveLegacyWalkableGridNeighbors = (grid, point) => {
  const neighbors = [];
  const seen = /* @__PURE__ */ new Set();
  for (const direction of LEGACY_STEP_DIRECTIONS) {
    const next = resolveLegacyGridStepTarget(grid, point, direction);
    if (!next) {
      continue;
    }
    const key = keyForPoint(next);
    if (!seen.has(key)) {
      seen.add(key);
      neighbors.push(next);
    }
  }
  return neighbors;
};
var walkableNeighbors = (grid, point) => {
  const neighbors = [];
  for (const direction of LEGACY_STEP_DIRECTIONS) {
    const next = {
      x: point.x + direction.x,
      y: point.y + direction.y
    };
    if (grid[next.y]?.[next.x] === true) {
      neighbors.push(next);
    }
  }
  return neighbors;
};
var resolveLegacyGridNeighbors = (grid, point, policy) => policy === "playable-wrap-aware" ? resolveLegacyWalkableGridNeighbors(grid, point) : walkableNeighbors(grid, point);
var resolveLegacyShortestPath = (grid, start, goal, policy) => {
  if (grid[start.y]?.[start.x] !== true || grid[goal.y]?.[goal.x] !== true) {
    return { found: false, path: [], policy, stepCount: null };
  }
  const queue = [start];
  const previous = /* @__PURE__ */ new Map();
  previous.set(keyForPoint(start), null);
  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) {
      break;
    }
    if (current.x === goal.x && current.y === goal.y) {
      break;
    }
    for (const neighbor of resolveLegacyGridNeighbors(grid, current, policy)) {
      const neighborKey = keyForPoint(neighbor);
      if (previous.has(neighborKey)) {
        continue;
      }
      previous.set(neighborKey, keyForPoint(current));
      queue.push(neighbor);
    }
  }
  const goalKey = keyForPoint(goal);
  if (!previous.has(goalKey)) {
    return { found: false, path: [], policy, stepCount: null };
  }
  const path = [];
  let cursor = goalKey;
  while (cursor) {
    const [x, y] = cursor.split(",").map((value) => Number.parseInt(value, 10));
    path.push({ x, y });
    cursor = previous.get(cursor) ?? null;
  }
  path.reverse();
  return {
    found: true,
    path,
    policy,
    stepCount: Math.max(0, path.length - 1)
  };
};
var resolveLegacyPlayableShortestPath = (grid, start, goal) => resolveLegacyShortestPath(grid, start, goal, "playable-wrap-aware");
var auditLegacyCompletedRouteAgainstPlayableShortestPath = (maze, route) => {
  const playableShortest = resolveLegacyPlayableShortestPath(maze.grid, maze.start, maze.goal);
  const startsAtMazeStart = route[0]?.x === maze.start.x && route[0]?.y === maze.start.y;
  const finalPoint = route.at(-1);
  const endsAtMazeGoal = finalPoint?.x === maze.goal.x && finalPoint?.y === maze.goal.y;
  let firstIllegalStepIndex = null;
  for (let index2 = 1; index2 < route.length; index2 += 1) {
    const previous = route[index2 - 1];
    const next = route[index2];
    if (!previous || !next) {
      firstIllegalStepIndex = index2;
      break;
    }
    const legal = resolveLegacyWalkableGridNeighbors(maze.grid, previous).some((candidate) => candidate.x === next.x && candidate.y === next.y);
    if (!legal) {
      firstIllegalStepIndex = index2;
      break;
    }
  }
  const actualStepCount = Math.max(0, route.length - 1);
  const validCompletedRoute = startsAtMazeStart && endsAtMazeGoal && firstIllegalStepIndex === null && playableShortest.found;
  const lowerBoundSatisfied = validCompletedRoute && playableShortest.stepCount !== null && actualStepCount >= playableShortest.stepCount;
  return {
    actualStepCount,
    firstIllegalStepIndex,
    lowerBoundSatisfied,
    playableShortestPathFound: playableShortest.found,
    playableShortestStepCount: playableShortest.stepCount,
    startsAtMazeStart,
    endsAtMazeGoal,
    validCompletedRoute
  };
};
var resolveLegacyWrapTopologyDiagnostics = (maze, requiredConnections = {
  horizontal: false,
  vertical: false
}) => {
  const horizontal = {
    endpointCount: 0,
    pairCount: 0,
    required: requiredConnections.horizontal,
    requiredSatisfied: false,
    unpairedEndpoints: []
  };
  const vertical = {
    endpointCount: 0,
    pairCount: 0,
    required: requiredConnections.vertical,
    requiredSatisfied: false,
    unpairedEndpoints: []
  };
  const cornerBorderFloors = [];
  const decorativeCutoutCandidates = [];
  const inwardDisconnectedEndpoints = [];
  for (let y = 0; y < maze.height; y += 1) {
    for (let x = 0; x < maze.width; x += 1) {
      if (maze.grid[y]?.[x] !== true) {
        continue;
      }
      const point = { x, y };
      if (!isLegacyBorderPoint(maze.width, maze.height, point)) {
        continue;
      }
      if (isLegacyCornerBorderPoint(maze.width, maze.height, point)) {
        cornerBorderFloors.push(point);
        continue;
      }
      const axis = point.x === 0 || point.x === maze.width - 1 ? horizontal : vertical;
      axis.endpointCount += 1;
      const line = point.x === 0 || point.x === maze.width - 1 ? point.y : point.x;
      const lineAxisLength = point.x === 0 || point.x === maze.width - 1 ? maze.height : maze.width;
      if (isLegacyBorderFeederLineReserved(lineAxisLength, line)) {
        decorativeCutoutCandidates.push(point);
      }
      const opposite = resolveLegacyOppositeBorderPoint(maze.width, maze.height, point);
      if (!opposite || maze.grid[opposite.y]?.[opposite.x] !== true) {
        axis.unpairedEndpoints.push(point);
      } else if (point.x === 0 || point.y === 0) {
        axis.pairCount += 1;
      }
      const inward = point.x === 0 ? { x: 1, y: point.y } : point.x === maze.width - 1 ? { x: maze.width - 2, y: point.y } : point.y === 0 ? { x: point.x, y: 1 } : { x: point.x, y: maze.height - 2 };
      if (maze.grid[inward.y]?.[inward.x] !== true) {
        inwardDisconnectedEndpoints.push(point);
      }
    }
  }
  horizontal.requiredSatisfied = !horizontal.required || horizontal.pairCount > 0;
  vertical.requiredSatisfied = !vertical.required || vertical.pairCount > 0;
  const directShortest = resolveLegacyShortestPath(maze.grid, maze.start, maze.goal, "direct-floor");
  const playableShortest = resolveLegacyPlayableShortestPath(maze.grid, maze.start, maze.goal);
  const solutionRouteAudit = auditLegacyCompletedRouteAgainstPlayableShortestPath(maze, maze.solutionPath);
  const graphTopologyValid = cornerBorderFloors.length === 0 && horizontal.unpairedEndpoints.length === 0 && vertical.unpairedEndpoints.length === 0 && inwardDisconnectedEndpoints.length === 0 && horizontal.requiredSatisfied && vertical.requiredSatisfied;
  return {
    contractVersion: "legacy-wrap-topology-v1",
    cornerBorderFloors,
    decorativeCutoutCandidates,
    decorativeCutoutPolicy: "renderer-mask-owned",
    directShortestStepCount: directShortest.stepCount,
    graphPolicy: "playable-wrap-aware",
    graphTopologyValid,
    horizontal,
    inwardDisconnectedEndpoints,
    playableShortcutDelta: directShortest.stepCount !== null && playableShortest.stepCount !== null ? directShortest.stepCount - playableShortest.stepCount : null,
    playableShortestStepCount: playableShortest.stepCount,
    solutionPathPolicy: "direct-floor",
    solutionRouteAudit,
    vertical
  };
};
var buildShortestPath = (grid, start, goal) => resolveLegacyShortestPath(grid, start, goal, "direct-floor").path;
var createEmptyLegacyMazeSearchDiagnostics = (cellCapacity) => ({
  contractVersion: "legacy-maze-search-workspace-v1",
  normalizerCandidateAudits: 0,
  normalizerCandidateVisitedCells: 0,
  normalizerFallbackAudits: 0,
  normalizerFallbackVisitedCells: 0,
  normalizerPasses: 0,
  routeQualityEdgeAudits: 0,
  routeQualityMeasurements: 0,
  routeQualityVisitedCells: 0,
  workspaceAllocations: 1,
  workspaceCellCapacity: cellCapacity
});
var latestLegacyMazeSearchDiagnostics = createEmptyLegacyMazeSearchDiagnostics(0);
var createLegacyGridSearchWorkspace = (grid) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const cellCount = width * height;
  return {
    candidateNeighbors: new Int32Array(4),
    diagnostics: createEmptyLegacyMazeSearchDiagnostics(cellCount),
    height,
    queueDistances: new Int32Array(cellCount),
    queueIndices: new Int32Array(cellCount),
    visitId: 0,
    visitedAt: new Uint32Array(cellCount),
    width
  };
};
var beginLegacyGridSearchVisit = (workspace) => {
  workspace.visitId = workspace.visitId + 1 >>> 0;
  if (workspace.visitId === 0) {
    workspace.visitedAt.fill(0);
    workspace.visitId = 1;
  }
  return workspace.visitId;
};
var measureAlternativeRouteDistanceWithoutEdge = (grid, start, goal, blockedFrom, blockedTo, workspace) => {
  const { height, queueDistances, queueIndices, visitedAt, width } = workspace;
  if (width === 0 || height === 0) {
    return null;
  }
  workspace.diagnostics.routeQualityEdgeAudits += 1;
  const visitId = beginLegacyGridSearchVisit(workspace);
  const startIndex = start.y * width + start.x;
  const goalIndex = goal.y * width + goal.x;
  const blockedFromIndex = blockedFrom.y * width + blockedFrom.x;
  const blockedToIndex = blockedTo.y * width + blockedTo.x;
  let head = 0;
  let tail = 1;
  queueIndices[0] = startIndex;
  queueDistances[0] = 0;
  visitedAt[startIndex] = visitId;
  while (head < tail) {
    const currentIndex = queueIndices[head] ?? -1;
    const currentDistance = queueDistances[head] ?? 0;
    head += 1;
    workspace.diagnostics.routeQualityVisitedCells += 1;
    if (currentIndex === goalIndex) {
      return currentDistance;
    }
    const currentX = currentIndex % width;
    const currentY = Math.floor(currentIndex / width);
    for (const direction of LEGACY_STEP_DIRECTIONS) {
      const nextX = currentX + direction.x;
      const nextY = currentY + direction.y;
      if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height || grid[nextY]?.[nextX] !== true) {
        continue;
      }
      const nextIndex = nextY * width + nextX;
      const crossesBlockedEdge = currentIndex === blockedFromIndex && nextIndex === blockedToIndex || currentIndex === blockedToIndex && nextIndex === blockedFromIndex;
      if (crossesBlockedEdge || visitedAt[nextIndex] === visitId) {
        continue;
      }
      visitedAt[nextIndex] = visitId;
      queueIndices[tail] = nextIndex;
      queueDistances[tail] = currentDistance + 1;
      tail += 1;
    }
  }
  return null;
};
var measureLegacyRouteQuality = (grid, start, goal, solutionPath, workspace) => {
  const sampledSolutionEdges = Math.max(0, solutionPath.length - 1);
  workspace.diagnostics.routeQualityMeasurements += 1;
  const bypassableBands = /* @__PURE__ */ new Set();
  const meaningfulBypassableBands = /* @__PURE__ */ new Set();
  let bypassableSolutionEdges = 0;
  let meaningfulBypassableSolutionEdges = 0;
  const minimumMeaningfulDetour = Math.max(2, Math.ceil(sampledSolutionEdges * 0.03));
  for (let index2 = 1; index2 < solutionPath.length; index2 += 1) {
    const from = solutionPath[index2 - 1];
    const to = solutionPath[index2];
    if (!from || !to) {
      continue;
    }
    const alternativeDistance = measureAlternativeRouteDistanceWithoutEdge(
      grid,
      start,
      goal,
      from,
      to,
      workspace
    );
    if (alternativeDistance === null) {
      continue;
    }
    bypassableSolutionEdges += 1;
    const routeBand = Math.min(4, Math.floor(index2 / Math.max(1, sampledSolutionEdges) * 5));
    bypassableBands.add(routeBand);
    if (alternativeDistance - sampledSolutionEdges < minimumMeaningfulDetour) {
      continue;
    }
    meaningfulBypassableSolutionEdges += 1;
    meaningfulBypassableBands.add(routeBand);
  }
  const minimumMeaningfulEdges = Math.max(2, Math.ceil(sampledSolutionEdges * 0.02));
  return {
    bypassableRouteBands: bypassableBands.size,
    bypassableSolutionEdges,
    meaningfulBypassableRouteBands: meaningfulBypassableBands.size,
    meaningfulBypassableSolutionEdges,
    minimumMeaningfulDetour,
    routeQuality: meaningfulBypassableSolutionEdges >= minimumMeaningfulEdges && meaningfulBypassableBands.size >= 2 ? "multi-route" : "single-route",
    sampledSolutionEdges
  };
};
var resolveReachableFloorDistances = (grid, start) => {
  const reachable = /* @__PURE__ */ new Map();
  if (grid[start.y]?.[start.x] !== true) {
    return reachable;
  }
  const queue = [{ distance: 0, point: start }];
  reachable.set(keyForPoint(start), { distance: 0, point: clonePoint(start) });
  for (let index2 = 0; index2 < queue.length; index2 += 1) {
    const current = queue[index2];
    if (!current) {
      continue;
    }
    for (const direction of LEGACY_STEP_DIRECTIONS) {
      const next = {
        x: current.point.x + direction.x,
        y: current.point.y + direction.y
      };
      const nextKey = keyForPoint(next);
      if (grid[next.y]?.[next.x] !== true || reachable.has(nextKey)) {
        continue;
      }
      const entry = { distance: current.distance + 1, point: next };
      reachable.set(nextKey, entry);
      queue.push(entry);
    }
  }
  return reachable;
};
var wouldCreateLegacyOpenTwoByTwoFloorBlock = (grid, point) => {
  for (let top = point.y - 1; top <= point.y; top += 1) {
    for (let left = point.x - 1; left <= point.x; left += 1) {
      if (top < 0 || left < 0 || top + 1 >= grid.length || left + 1 >= (grid[0]?.length ?? 0)) {
        continue;
      }
      let allWalkable = true;
      for (let y = top; y <= top + 1 && allWalkable; y += 1) {
        for (let x = left; x <= left + 1; x += 1) {
          if ((x !== point.x || y !== point.y) && grid[y]?.[x] !== true) {
            allWalkable = false;
            break;
          }
        }
      }
      if (allWalkable) {
        return true;
      }
    }
  }
  return false;
};
var isLegacyOpenTwoByTwoFloorBlock = (grid, left, top) => grid[top]?.[left] === true && grid[top]?.[left + 1] === true && grid[top + 1]?.[left] === true && grid[top + 1]?.[left + 1] === true;
var canRemoveLegacyFloorWithoutDisconnecting = (grid, point, workspace) => {
  const { candidateNeighbors, height, queueIndices, visitedAt, width } = workspace;
  let neighborCount = 0;
  for (const direction of LEGACY_STEP_DIRECTIONS) {
    const nextX = point.x + direction.x;
    const nextY = point.y + direction.y;
    if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height || grid[nextY]?.[nextX] !== true) {
      continue;
    }
    candidateNeighbors[neighborCount] = nextY * width + nextX;
    neighborCount += 1;
  }
  if (neighborCount <= 1) {
    return true;
  }
  workspace.diagnostics.normalizerCandidateAudits += 1;
  grid[point.y][point.x] = false;
  const visitId = beginLegacyGridSearchVisit(workspace);
  const firstNeighborIndex = candidateNeighbors[0] ?? -1;
  let pendingNeighborCount = neighborCount - 1;
  let head = 0;
  let tail = 1;
  queueIndices[0] = firstNeighborIndex;
  visitedAt[firstNeighborIndex] = visitId;
  while (head < tail && pendingNeighborCount > 0) {
    const currentIndex = queueIndices[head] ?? -1;
    head += 1;
    workspace.diagnostics.normalizerCandidateVisitedCells += 1;
    const currentX = currentIndex % width;
    const currentY = Math.floor(currentIndex / width);
    for (const direction of LEGACY_STEP_DIRECTIONS) {
      const nextX = currentX + direction.x;
      const nextY = currentY + direction.y;
      if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height || grid[nextY]?.[nextX] !== true) {
        continue;
      }
      const nextIndex = nextY * width + nextX;
      if (visitedAt[nextIndex] === visitId) {
        continue;
      }
      visitedAt[nextIndex] = visitId;
      queueIndices[tail] = nextIndex;
      tail += 1;
      for (let neighborIndex = 1; neighborIndex < neighborCount; neighborIndex += 1) {
        if (candidateNeighbors[neighborIndex] === nextIndex) {
          pendingNeighborCount -= 1;
          break;
        }
      }
    }
  }
  grid[point.y][point.x] = true;
  return pendingNeighborCount === 0;
};
var resolveLegacyDetachedFloorsAfterRemoval = (grid, point, start, protectedTiles, workspace) => {
  const { height, queueIndices, visitedAt, width } = workspace;
  grid[point.y][point.x] = false;
  workspace.diagnostics.normalizerFallbackAudits += 1;
  const visitId = beginLegacyGridSearchVisit(workspace);
  let head = 0;
  let tail = 0;
  if (grid[start.y]?.[start.x] === true) {
    const startIndex = start.y * width + start.x;
    queueIndices[tail] = startIndex;
    tail += 1;
    visitedAt[startIndex] = visitId;
  }
  while (head < tail) {
    const currentIndex = queueIndices[head] ?? -1;
    head += 1;
    workspace.diagnostics.normalizerFallbackVisitedCells += 1;
    const currentX = currentIndex % width;
    const currentY = Math.floor(currentIndex / width);
    for (const direction of LEGACY_STEP_DIRECTIONS) {
      const nextX = currentX + direction.x;
      const nextY = currentY + direction.y;
      if (nextX < 0 || nextX >= width || nextY < 0 || nextY >= height || grid[nextY]?.[nextX] !== true) {
        continue;
      }
      const nextIndex = nextY * width + nextX;
      if (visitedAt[nextIndex] === visitId) {
        continue;
      }
      visitedAt[nextIndex] = visitId;
      queueIndices[tail] = nextIndex;
      tail += 1;
    }
  }
  const detached = [];
  for (const protectedIndex of protectedTiles) {
    if (visitedAt[protectedIndex] !== visitId) {
      grid[point.y][point.x] = true;
      return null;
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (grid[y]?.[x] === true && visitedAt[y * width + x] !== visitId) {
        detached.push({ x, y });
      }
    }
  }
  grid[point.y][point.x] = true;
  return detached;
};
var normalizeLegacyOpenTwoByTwoFloorBlocks = (grid, start, protectedPoints, preferredRoute, seed, workspace) => {
  const width = workspace.width;
  const indexForPoint = (point) => point.y * width + point.x;
  const protectedTiles = /* @__PURE__ */ new Set([indexForPoint(start), ...protectedPoints.map(indexForPoint)]);
  const preferredRouteTiles = new Set(preferredRoute.map(indexForPoint));
  const removedTiles = [];
  workspace.diagnostics.normalizerPasses += 1;
  for (let top = 0; top < grid.length - 1; top += 1) {
    for (let left = 0; left < (grid[top]?.length ?? 0) - 1; left += 1) {
      if (!isLegacyOpenTwoByTwoFloorBlock(grid, left, top)) {
        continue;
      }
      const candidates = [
        { x: left, y: top },
        { x: left + 1, y: top },
        { x: left, y: top + 1 },
        { x: left + 1, y: top + 1 }
      ].filter((candidate) => !protectedTiles.has(indexForPoint(candidate))).sort((first, second) => {
        const firstRoutePenalty = preferredRouteTiles.has(indexForPoint(first)) ? 1 : 0;
        const secondRoutePenalty = preferredRouteTiles.has(indexForPoint(second)) ? 1 : 0;
        if (firstRoutePenalty !== secondRoutePenalty) {
          return firstRoutePenalty - secondRoutePenalty;
        }
        const firstTie = (Math.imul(first.x + 17, 2246822519) ^ Math.imul(first.y + 31, 3266489917) ^ seed) >>> 0;
        const secondTie = (Math.imul(second.x + 17, 2246822519) ^ Math.imul(second.y + 31, 3266489917) ^ seed) >>> 0;
        return firstTie - secondTie;
      });
      const removable = candidates.find((candidate) => canRemoveLegacyFloorWithoutDisconnecting(grid, candidate, workspace));
      if (removable) {
        grid[removable.y][removable.x] = false;
        removedTiles.push(clonePoint(removable));
        continue;
      }
      let fallback = null;
      for (const candidate of candidates) {
        const detached = resolveLegacyDetachedFloorsAfterRemoval(grid, candidate, start, protectedTiles, workspace);
        if (detached && (!fallback || detached.length < fallback.detached.length)) {
          fallback = { detached, point: candidate };
        }
      }
      if (!fallback) {
        throw new Error(`Unable to normalize open 2x2 floor block at ${left},${top} without disconnecting protected maze topology.`);
      }
      grid[fallback.point.y][fallback.point.x] = false;
      removedTiles.push(clonePoint(fallback.point));
      for (const detached of fallback.detached) {
        grid[detached.y][detached.x] = false;
        removedTiles.push(clonePoint(detached));
      }
    }
  }
  return removedTiles;
};
var LEGACY_REBASE_ROUTE_SHARE = 0.7;
var resolveLegacyHudAvoid = (profile) => {
  const rects = normalizeLegacyHudKeepOut(profile?.hudKeepOut);
  return rects === null ? void 0 : (point) => isCellInHudKeepOut(rects, point.x, point.y);
};
var pickLegacySpanAwareGoal = (entries, start, longest, minDistance, avoid) => {
  const floor = Math.max(minDistance, Math.floor(longest.distance * LEGACY_REBASE_ROUTE_SHARE));
  const longestAvoided = avoid !== void 0 && avoid(longest.point);
  let best = longest;
  let bestSpan = longestAvoided ? -1 : Math.abs(longest.point.x - start.x) + Math.abs(longest.point.y - start.y);
  let found = !longestAvoided;
  for (const entry of entries) {
    if (entry.distance < floor) {
      continue;
    }
    if (avoid !== void 0 && avoid(entry.point)) {
      continue;
    }
    const span = Math.abs(entry.point.x - start.x) + Math.abs(entry.point.y - start.y);
    if (span > bestSpan || span === bestSpan && entry.distance > best.distance || span === bestSpan && entry.distance === best.distance && (entry.point.y < best.point.y || entry.point.y === best.point.y && entry.point.x < best.point.x)) {
      best = entry;
      bestSpan = span;
      found = true;
    }
  }
  return found || avoid === void 0 ? best : longest;
};
var normalizeLegacyPlayableTopology = (grid, start, goal, avoid) => {
  const reachable = resolveReachableFloorDistances(grid, start);
  let disconnectedComponentsPruned = 0;
  let disconnectedFloorTilesPruned = 0;
  for (let y = 0; y < grid.length; y += 1) {
    const row = grid[y];
    if (!row) {
      continue;
    }
    for (let x = 0; x < row.length; x += 1) {
      if (row[x] !== true || reachable.has(`${x},${y}`)) {
        continue;
      }
      disconnectedComponentsPruned += 1;
      const queue = [{ x, y }];
      row[x] = false;
      for (let index2 = 0; index2 < queue.length; index2 += 1) {
        const current = queue[index2];
        if (!current) {
          continue;
        }
        disconnectedFloorTilesPruned += 1;
        for (const direction of LEGACY_STEP_DIRECTIONS) {
          const next = {
            x: current.x + direction.x,
            y: current.y + direction.y
          };
          if (grid[next.y]?.[next.x] !== true || reachable.has(keyForPoint(next))) {
            continue;
          }
          grid[next.y][next.x] = false;
          queue.push(next);
        }
      }
    }
  }
  let farthest = reachable.get(keyForPoint(start)) ?? { distance: 0, point: clonePoint(start) };
  for (const entry of reachable.values()) {
    if (entry.distance > farthest.distance) {
      farthest = entry;
    }
  }
  const originalGoalDistance = reachable.get(keyForPoint(goal))?.distance ?? null;
  const routeDistanceLinearSize = (grid.length + (grid[0]?.length ?? 0)) / 2;
  const minPlayableRouteDistance = Math.max(LEGACY_MIN_SCALE, Math.floor(routeDistanceLinearSize * 1.5));
  const shouldRebaseGoal = originalGoalDistance === null || originalGoalDistance < Math.min(minPlayableRouteDistance, farthest.distance) || avoid !== void 0 && avoid(goal);
  const rebased = shouldRebaseGoal ? pickLegacySpanAwareGoal(reachable.values(), start, farthest, Math.min(minPlayableRouteDistance, farthest.distance), avoid) : null;
  const resolvedGoal = rebased !== null ? rebased.point : goal;
  const resolvedGoalDistance = rebased !== null ? rebased.distance : originalGoalDistance ?? farthest.distance;
  return {
    goal: clonePoint(resolvedGoal),
    stats: {
      disconnectedComponentsPruned,
      disconnectedFloorTilesPruned,
      goalRebasedToFarthestReachableFloor: shouldRebaseGoal,
      originalGoalDistance,
      reachableFloors: reachable.size,
      resolvedGoalDistance
    }
  };
};
var isLegacyShortcutBridgeCandidate = (grid, point) => resolveLegacyShortcutBridgeEndpoints(grid, point) !== null;
var resolveLegacyShortcutBridgeEndpoints = (grid, point) => {
  if (grid[point.y]?.[point.x] === true) {
    return null;
  }
  const top = grid[point.y - 1]?.[point.x];
  const bottom = grid[point.y + 1]?.[point.x];
  const left = grid[point.y]?.[point.x - 1];
  const right = grid[point.y]?.[point.x + 1];
  if (top === void 0 || bottom === void 0 || left === void 0 || right === void 0) {
    return null;
  }
  const verticalWalls = top === false && bottom === false;
  const horizontalWalls = left === false && right === false;
  const horizontalPaths = left === true && right === true;
  const verticalPaths = top === true && bottom === true;
  if (verticalWalls && horizontalPaths) {
    return [
      { x: point.x - 1, y: point.y },
      { x: point.x + 1, y: point.y }
    ];
  }
  if (horizontalWalls && verticalPaths) {
    return [
      { x: point.x, y: point.y - 1 },
      { x: point.x, y: point.y + 1 }
    ];
  }
  return null;
};
var collectLegacyShortcutWallArray = (grid) => {
  const wallArray = [];
  const directions = [
    { x: 0, y: -1 },
    { x: 0, y: 1 },
    { x: -1, y: 0 },
    { x: 1, y: 0 }
  ];
  for (let y = 0; y < grid.length; y += 1) {
    const row = grid[y];
    if (!row) {
      continue;
    }
    for (let x = 0; x < row.length; x += 1) {
      if (grid[y]?.[x] !== true) {
        continue;
      }
      for (const direction of directions) {
        const neighbor = { x: x + direction.x, y: y + direction.y };
        if (grid[neighbor.y]?.[neighbor.x] === false) {
          wallArray.push(neighbor);
        }
      }
    }
  }
  return wallArray;
};
var applyLegacyShortcutBridges = (grid, rng, shortcutCount, sourceWallArray) => {
  if (shortcutCount <= 0) {
    return {
      createdTiles: [],
      stats: {
        requested: 0,
        attempts: 0,
        wallArrayEntries: 0,
        uniqueWallCandidates: 0,
        created: 0,
        exhaustedWallArray: false
      }
    };
  }
  const wallArray = sourceWallArray?.map(clonePoint) ?? collectLegacyShortcutWallArray(grid);
  const uniqueWallCandidates = new Set(wallArray.map((point) => keyForPoint(point))).size;
  let created = 0;
  let attempts = 0;
  const createdTiles = [];
  while (created < shortcutCount && wallArray.length > 0) {
    attempts += 1;
    const candidateIndex = Math.floor(rng() * wallArray.length);
    const [candidate] = wallArray.splice(candidateIndex, 1);
    if (!candidate || !isLegacyShortcutBridgeCandidate(grid, candidate) || wouldCreateLegacyOpenTwoByTwoFloorBlock(grid, candidate)) {
      continue;
    }
    grid[candidate.y][candidate.x] = true;
    createdTiles.push(clonePoint(candidate));
    created += 1;
  }
  return {
    createdTiles,
    stats: {
      requested: shortcutCount,
      attempts,
      wallArrayEntries: attempts + wallArray.length,
      uniqueWallCandidates,
      created,
      exhaustedWallArray: wallArray.length === 0 && created < shortcutCount
    }
  };
};
var reinforceLegacyRouteQuality = (grid, rng, start, goal, solutionPath, routeQualityStats, maxExtraShortcuts, workspace) => {
  if (routeQualityStats.routeQuality === "multi-route" || maxExtraShortcuts <= 0) {
    return {
      routeQualityStats,
      solutionPath,
      attempts: 0,
      created: 0,
      createdTiles: []
    };
  }
  const wallArray = collectLegacyShortcutWallArray(grid);
  let attempts = 0;
  let created = 0;
  const createdTiles = [];
  let nextSolutionPath = solutionPath;
  let nextRouteQualityStats = routeQualityStats;
  const scoreRouteQualityStats = (stats) => (stats.routeQuality === "multi-route" ? 1e6 : 0) + stats.meaningfulBypassableRouteBands * 1e4 + stats.meaningfulBypassableSolutionEdges * 100 + stats.bypassableRouteBands * 10 + stats.bypassableSolutionEdges;
  while (created < maxExtraShortcuts && wallArray.length > 0 && nextRouteQualityStats.routeQuality !== "multi-route") {
    const currentScore = scoreRouteQualityStats(nextRouteQualityStats);
    const sampleCount = Math.min(wallArray.length, 18);
    let bestCandidate = null;
    let bestCandidateIndex = -1;
    let bestSolutionPath = nextSolutionPath;
    let bestRouteQualityStats = nextRouteQualityStats;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let sampleIndex = 0; sampleIndex < sampleCount; sampleIndex += 1) {
      attempts += 1;
      const candidateIndex = Math.floor(rng() * wallArray.length);
      const candidate = wallArray[candidateIndex];
      if (!candidate || !isLegacyShortcutBridgeCandidate(grid, candidate) || wouldCreateLegacyOpenTwoByTwoFloorBlock(grid, candidate)) {
        continue;
      }
      grid[candidate.y][candidate.x] = true;
      const candidateSolutionPath = buildShortestPath(grid, start, goal);
      const candidateRouteQualityStats = measureLegacyRouteQuality(
        grid,
        start,
        goal,
        candidateSolutionPath,
        workspace
      );
      grid[candidate.y][candidate.x] = false;
      const candidateScore = scoreRouteQualityStats(candidateRouteQualityStats);
      if (candidateScore > bestScore) {
        bestCandidate = candidate;
        bestCandidateIndex = candidateIndex;
        bestSolutionPath = candidateSolutionPath;
        bestRouteQualityStats = candidateRouteQualityStats;
        bestScore = candidateScore;
      }
    }
    if (!bestCandidate || bestCandidateIndex < 0) {
      wallArray.splice(Math.floor(rng() * wallArray.length), 1);
      continue;
    }
    wallArray.splice(bestCandidateIndex, 1);
    if (bestScore < currentScore && created > 0) {
      continue;
    }
    grid[bestCandidate.y][bestCandidate.x] = true;
    createdTiles.push(clonePoint(bestCandidate));
    created += 1;
    nextSolutionPath = bestSolutionPath;
    nextRouteQualityStats = bestRouteQualityStats;
  }
  return {
    routeQualityStats: nextRouteQualityStats,
    solutionPath: nextSolutionPath,
    attempts,
    created,
    createdTiles
  };
};
var resolveFarthestReachableFloor = (grid, start, minDistance = 0, requiredDistance = 0, avoid) => {
  let farthest = { distance: 0, point: clonePoint(start) };
  const reachable = resolveReachableFloorDistances(grid, start);
  for (const entry of reachable.values()) {
    if (entry.distance > farthest.distance) {
      farthest = entry;
    }
  }
  const floorDistance = farthest.distance >= requiredDistance ? Math.max(minDistance, requiredDistance) : minDistance;
  const picked = pickLegacySpanAwareGoal(reachable.values(), start, farthest, floorDistance, avoid);
  return {
    distance: picked.distance,
    point: clonePoint(picked.point)
  };
};
var resolveLegacyFinalRouteState = (grid, start, goal, minimumSolutionPathLength, playableTopologyStats, workspace, avoid) => {
  let resolvedGoal = clonePoint(goal);
  let solutionPath = buildShortestPath(grid, start, resolvedGoal);
  if (solutionPath.length < minimumSolutionPathLength) {
    const farthest = resolveFarthestReachableFloor(grid, start, solutionPath.length, minimumSolutionPathLength - 1, avoid);
    if (farthest.distance + 1 > solutionPath.length) {
      resolvedGoal = farthest.point;
      solutionPath = buildShortestPath(grid, start, resolvedGoal);
      playableTopologyStats.goalRebasedToFarthestReachableFloor = true;
      playableTopologyStats.resolvedGoalDistance = Math.max(
        playableTopologyStats.resolvedGoalDistance,
        Math.max(0, solutionPath.length - 1)
      );
    }
  }
  return {
    goal: resolvedGoal,
    routeQualityStats: measureLegacyRouteQuality(grid, start, resolvedGoal, solutionPath, workspace),
    solutionPath
  };
};
var isLegacyBorderPoint = (width, height, point) => point.x === 0 || point.y === 0 || point.x === width - 1 || point.y === height - 1;
var isLegacyCornerBorderPoint = (width, height, point) => (point.x === 0 || point.x === width - 1) && (point.y === 0 || point.y === height - 1);
var resolveLegacyOppositeBorderPoint = (width, height, point) => {
  if (!isLegacyBorderPoint(width, height, point) || isLegacyCornerBorderPoint(width, height, point)) {
    return null;
  }
  if (point.x === 0) {
    return { x: width - 1, y: point.y };
  }
  if (point.x === width - 1) {
    return { x: 0, y: point.y };
  }
  if (point.y === 0) {
    return { x: point.x, y: height - 1 };
  }
  if (point.y === height - 1) {
    return { x: point.x, y: 0 };
  }
  return null;
};
var resolveLegacyOppositeBorderConnectorStep = (width, point) => {
  if (point.x === 0) {
    return { x: 1, y: 0 };
  }
  if (point.x === width - 1) {
    return { x: -1, y: 0 };
  }
  if (point.y === 0) {
    return { x: 0, y: 1 };
  }
  return { x: 0, y: -1 };
};
var applyLegacyOppositeBorderConnections = (grid, requiredConnections) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const createdTiles = [];
  const seen = /* @__PURE__ */ new Set();
  const sourceBorderPoints = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const point = { x, y };
      if (grid[y]?.[x] === true && isLegacyBorderPoint(width, height, point) && !isLegacyCornerBorderPoint(width, height, point)) {
        sourceBorderPoints.push(point);
      }
    }
  }
  for (const source of sourceBorderPoints) {
    if (source.x === 0 || source.x === width - 1 ? !requiredConnections.horizontal : !requiredConnections.vertical) {
      continue;
    }
    const opposite = resolveLegacyOppositeBorderPoint(width, height, source);
    if (!opposite || grid[opposite.y]?.[opposite.x] === true) {
      continue;
    }
    const step = resolveLegacyOppositeBorderConnectorStep(width, opposite);
    let cursor = clonePoint(opposite);
    while (cursor.x >= 0 && cursor.y >= 0 && cursor.x < width && cursor.y < height) {
      if (grid[cursor.y]?.[cursor.x] === true) {
        break;
      }
      grid[cursor.y][cursor.x] = true;
      const key = keyForPoint(cursor);
      if (!seen.has(key)) {
        seen.add(key);
        createdTiles.push(clonePoint(cursor));
      }
      cursor = { x: cursor.x + step.x, y: cursor.y + step.y };
    }
  }
  return createdTiles;
};
var isLegacyBorderFeederLineReserved = (axisLength, line) => {
  const center = Math.floor(axisLength / 2);
  const centerReserve = Math.max(2, Math.ceil(axisLength * 0.045));
  return line <= 1 || line >= axisLength - 2 || Math.abs(line - center) <= centerReserve;
};
var hasLegacyOppositeBorderAxisConnection = (grid, axis) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const axisLength = axis === "horizontal" ? height : width;
  for (let index2 = 1; index2 < axisLength - 1; index2 += 1) {
    if (axis === "horizontal" ? grid[index2]?.[0] === true && grid[index2]?.[width - 1] === true : grid[0]?.[index2] === true && grid[height - 1]?.[index2] === true) {
      return true;
    }
  }
  return false;
};
var measureLegacyBorderSpokeOpenBlockHazards = (grid, origin, step) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const opened = [];
  let cursor = clonePoint(origin);
  let hazards = 0;
  while (cursor.x >= 0 && cursor.y >= 0 && cursor.x < width && cursor.y < height) {
    if (grid[cursor.y]?.[cursor.x] === true) {
      break;
    }
    if (wouldCreateLegacyOpenTwoByTwoFloorBlock(grid, cursor)) {
      hazards += 1;
    }
    grid[cursor.y][cursor.x] = true;
    opened.push(clonePoint(cursor));
    cursor = { x: cursor.x + step.x, y: cursor.y + step.y };
  }
  for (const point of opened) {
    grid[point.y][point.x] = false;
  }
  return hazards;
};
var resolveLegacyMandatoryBorderLineCost = (grid, axis, line) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const offsetBound = axis === "horizontal" ? width : height;
  let firstDistance = offsetBound;
  let secondDistance = offsetBound;
  for (let offset = 1; offset < offsetBound - 1; offset += 1) {
    const firstPoint = axis === "horizontal" ? { x: offset, y: line } : { x: line, y: offset };
    const secondPoint = axis === "horizontal" ? { x: offsetBound - 1 - offset, y: line } : { x: line, y: offsetBound - 1 - offset };
    if (firstDistance === offsetBound && grid[firstPoint.y]?.[firstPoint.x] === true) {
      firstDistance = offset;
    }
    if (secondDistance === offsetBound && grid[secondPoint.y]?.[secondPoint.x] === true) {
      secondDistance = offset;
    }
    if (firstDistance !== offsetBound && secondDistance !== offsetBound) {
      break;
    }
  }
  return firstDistance + secondDistance;
};
var resolveLegacyMandatoryBorderLineOpenBlockHazards = (grid, axis, line) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  return axis === "horizontal" ? measureLegacyBorderSpokeOpenBlockHazards(grid, { x: 0, y: line }, { x: 1, y: 0 }) + measureLegacyBorderSpokeOpenBlockHazards(grid, { x: width - 1, y: line }, { x: -1, y: 0 }) : measureLegacyBorderSpokeOpenBlockHazards(grid, { x: line, y: 0 }, { x: 0, y: 1 }) + measureLegacyBorderSpokeOpenBlockHazards(grid, { x: line, y: height - 1 }, { x: 0, y: -1 });
};
var resolveLegacyMandatoryBorderLine = (grid, axis, seed) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const axisLength = axis === "horizontal" ? height : width;
  let bestLine = Math.max(1, Math.floor(axisLength / 2));
  let bestScore = Number.POSITIVE_INFINITY;
  for (let line = 1; line < axisLength - 1; line += 1) {
    if (isLegacyBorderFeederLineReserved(axisLength, line)) {
      continue;
    }
    const hazards = resolveLegacyMandatoryBorderLineOpenBlockHazards(grid, axis, line);
    const cost = resolveLegacyMandatoryBorderLineCost(grid, axis, line) + hazards * width * height;
    const tie = ((Math.imul(line + 1, axis === "horizontal" ? 2654435761 : 2246822519) ^ seed) >>> 0) / 4294967296;
    const score = cost + tie;
    if (score < bestScore) {
      bestLine = line;
      bestScore = score;
    }
  }
  return bestLine;
};
var carveLegacyBorderSpoke = (grid, origin, step, createdTiles, seen) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  let cursor = clonePoint(origin);
  let carvedBeyondBorder = false;
  while (cursor.x >= 0 && cursor.y >= 0 && cursor.x < width && cursor.y < height) {
    const wasPath = grid[cursor.y]?.[cursor.x] === true;
    grid[cursor.y][cursor.x] = true;
    if (!wasPath) {
      const key = keyForPoint(cursor);
      if (!seen.has(key)) {
        seen.add(key);
        createdTiles.push(clonePoint(cursor));
      }
    }
    if (wasPath && carvedBeyondBorder) {
      break;
    }
    carvedBeyondBorder = true;
    cursor = { x: cursor.x + step.x, y: cursor.y + step.y };
  }
};
var resolveLeastSavingBleedLine = (grid, axis, start, goal, seededLine, allow) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const axisLength = axis === "horizontal" ? height : width;
  let bestLine = seededLine;
  let bestMiss = Number.POSITIVE_INFINITY;
  for (let line = 1; line < axisLength - 1; line += 1) {
    if (isLegacyBorderFeederLineReserved(axisLength, line) || allow !== void 0 && !allow(line) || resolveLegacyMandatoryBorderLineOpenBlockHazards(grid, axis, line) > 0) {
      continue;
    }
    const trial = grid.map((row) => [...row]);
    const sink = [];
    const seenTrial = /* @__PURE__ */ new Set();
    if (axis === "horizontal") {
      carveLegacyBorderSpoke(trial, { x: 0, y: line }, { x: 1, y: 0 }, sink, seenTrial);
      carveLegacyBorderSpoke(trial, { x: width - 1, y: line }, { x: -1, y: 0 }, sink, seenTrial);
    } else {
      carveLegacyBorderSpoke(trial, { x: line, y: 0 }, { x: 0, y: 1 }, sink, seenTrial);
      carveLegacyBorderSpoke(trial, { x: line, y: height - 1 }, { x: 0, y: -1 }, sink, seenTrial);
    }
    const steps = measureBleedShortestSteps(trial, start, goal);
    const trialDirect = measureBleedShortestSteps(trial, start, goal, /* @__PURE__ */ new Set([`${axis}:${line}`]));
    if (steps === null || trialDirect === null) {
      continue;
    }
    const saving = Math.max(0, trialDirect - steps);
    const miss = Math.abs(saving / Math.max(1, trialDirect) - BLEED_TARGET_SAVING_RATIO);
    if (miss < bestMiss || miss === bestMiss && line === seededLine) {
      bestMiss = miss;
      bestLine = line;
    }
  }
  return bestLine;
};
var applyLegacyMandatoryOppositeBorderAxisConnection = (grid, axis, seed, createdTiles, seen, placement) => {
  if (hasLegacyOppositeBorderAxisConnection(grid, axis)) {
    return;
  }
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const line = placement ? resolveLeastSavingBleedLine(grid, axis, placement.start, placement.goal, resolveLegacyMandatoryBorderLine(grid, axis, seed)) : resolveLegacyMandatoryBorderLine(grid, axis, seed);
  if (axis === "horizontal") {
    carveLegacyBorderSpoke(grid, { x: 0, y: line }, { x: 1, y: 0 }, createdTiles, seen);
    carveLegacyBorderSpoke(grid, { x: width - 1, y: line }, { x: -1, y: 0 }, createdTiles, seen);
    return;
  }
  carveLegacyBorderSpoke(grid, { x: line, y: 0 }, { x: 0, y: 1 }, createdTiles, seen);
  carveLegacyBorderSpoke(grid, { x: line, y: height - 1 }, { x: 0, y: -1 }, createdTiles, seen);
};
var applyLegacyMandatoryOppositeBorderConnections = (grid, seed, requiredConnections, placement) => {
  const createdTiles = [];
  const seen = /* @__PURE__ */ new Set();
  if (requiredConnections.horizontal) {
    applyLegacyMandatoryOppositeBorderAxisConnection(grid, "horizontal", seed ^ 739982445, createdTiles, seen, placement);
  }
  if (requiredConnections.vertical) {
    applyLegacyMandatoryOppositeBorderAxisConnection(grid, "vertical", seed ^ 2135587861, createdTiles, seen, placement);
  }
  return createdTiles;
};
var resolveLegacyBorderFeederSideAxisLength = (side, width, height) => side === "left" || side === "right" ? height : width;
var resolveLegacyBorderFeederTargetPerSide = (axisLength) => Math.max(2, Math.min(6, Math.floor(axisLength / 18)));
var LEGACY_BORDER_FEEDER_MIN_ADJACENT_SPACING = 2;
var applyLegacyWrapLadderSecondWraps = (grid, shape, placement) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const createdTiles = [];
  const seen = /* @__PURE__ */ new Set();
  for (const axis of ["horizontal", "vertical"]) {
    const axisLength = axis === "horizontal" ? height : width;
    const separation = BLEED_LADDER_MIN_SEPARATION(axisLength);
    for (let guard = 0; guard < 2; guard += 1) {
      const wrapLines = listBleedPaths(grid).filter((path) => path.axis === axis).map((path) => path.line);
      if (wrapLines.length === 0 || wrapLines.length >= shape[axis]) {
        break;
      }
      const openings = [];
      for (let line2 = 1; line2 < axisLength - 1; line2 += 1) {
        const open = axis === "horizontal" ? grid[line2]?.[0] === true || grid[line2]?.[width - 1] === true : grid[0]?.[line2] === true || grid[height - 1]?.[line2] === true;
        if (open) {
          openings.push(line2);
        }
      }
      const line = resolveLeastSavingBleedLine(
        grid,
        axis,
        placement.start,
        placement.goal,
        -1,
        (candidate) => wrapLines.every((existing) => Math.abs(existing - candidate) >= separation) && openings.every((existing) => Math.abs(existing - candidate) >= LEGACY_BORDER_FEEDER_MIN_ADJACENT_SPACING)
      );
      if (line < 0) {
        break;
      }
      if (axis === "horizontal") {
        carveLegacyBorderSpoke(grid, { x: 0, y: line }, { x: 1, y: 0 }, createdTiles, seen);
        carveLegacyBorderSpoke(grid, { x: width - 1, y: line }, { x: -1, y: 0 }, createdTiles, seen);
      } else {
        carveLegacyBorderSpoke(grid, { x: line, y: 0 }, { x: 0, y: 1 }, createdTiles, seen);
        carveLegacyBorderSpoke(grid, { x: line, y: height - 1 }, { x: 0, y: -1 }, createdTiles, seen);
      }
    }
  }
  return createdTiles;
};
var isLegacyBorderFeederPresent = (grid, side, line) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  if (side === "left") {
    return grid[line]?.[0] === true;
  }
  if (side === "right") {
    return grid[line]?.[width - 1] === true;
  }
  if (side === "top") {
    return grid[0]?.[line] === true;
  }
  return grid[height - 1]?.[line] === true;
};
var hasLegacyBorderFeederInnerAnchor = (grid, side, line) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  if (side === "left") {
    return grid[line]?.[1] === true;
  }
  if (side === "right") {
    return grid[line]?.[width - 2] === true;
  }
  if (side === "top") {
    return grid[1]?.[line] === true;
  }
  return grid[height - 2]?.[line] === true;
};
var carveLegacyBorderFeeder = (grid, side, line, createdTiles, seen) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const point = side === "left" ? { x: 0, y: line } : side === "right" ? { x: width - 1, y: line } : side === "top" ? { x: line, y: 0 } : { x: line, y: height - 1 };
  if (grid[point.y]?.[point.x] === true) {
    return;
  }
  grid[point.y][point.x] = true;
  const key = keyForPoint(point);
  if (!seen.has(key)) {
    seen.add(key);
    createdTiles.push(clonePoint(point));
  }
};
var resolveLegacyBorderFeederCandidateLines = (grid, side, seed) => {
  const width = grid[0]?.length ?? 0;
  const axisLength = resolveLegacyBorderFeederSideAxisLength(side, width, grid.length);
  const scored = [];
  for (let line = 2; line < axisLength - 2; line += 1) {
    if (isLegacyBorderFeederLineReserved(axisLength, line) || isLegacyBorderFeederPresent(grid, side, line) || !hasLegacyBorderFeederInnerAnchor(grid, side, line)) {
      continue;
    }
    const hash = Math.imul(line + 17, 2654435761) ^ Math.imul(seed + 31, side === "left" ? 2246822519 : side === "right" ? 3266489917 : side === "top" ? 668265263 : 374761393);
    scored.push({
      line,
      score: (hash >>> 0) / 4294967296
    });
  }
  return scored.sort((left, right) => left.score - right.score).map((candidate) => candidate.line);
};
var collectLegacyBorderFeederLinesOnSide = (grid, side) => {
  const width = grid[0]?.length ?? 0;
  const axisLength = resolveLegacyBorderFeederSideAxisLength(side, width, grid.length);
  const lines = [];
  for (let line = 2; line < axisLength - 2; line += 1) {
    if (!isLegacyBorderFeederLineReserved(axisLength, line) && isLegacyBorderFeederPresent(grid, side, line) && hasLegacyBorderFeederInnerAnchor(grid, side, line)) {
      lines.push(line);
    }
  }
  return lines;
};
var resolveLegacyOppositeBorderFeederSide = (side) => {
  if (side === "left") {
    return "right";
  }
  if (side === "right") {
    return "left";
  }
  if (side === "top") {
    return "bottom";
  }
  return "top";
};
var measureLegacyPairedBorderFeederOpenBlockHazards = (grid, side, line) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const oppositeSide = resolveLegacyOppositeBorderFeederSide(side);
  if (hasLegacyBorderFeederInnerAnchor(grid, oppositeSide, line)) {
    return 0;
  }
  if (oppositeSide === "left") {
    return measureLegacyBorderSpokeOpenBlockHazards(grid, { x: 0, y: line }, { x: 1, y: 0 });
  }
  if (oppositeSide === "right") {
    return measureLegacyBorderSpokeOpenBlockHazards(grid, { x: width - 1, y: line }, { x: -1, y: 0 });
  }
  if (oppositeSide === "top") {
    return measureLegacyBorderSpokeOpenBlockHazards(grid, { x: line, y: 0 }, { x: 0, y: 1 });
  }
  return measureLegacyBorderSpokeOpenBlockHazards(grid, { x: line, y: height - 1 }, { x: 0, y: -1 });
};
var applyLegacyPerimeterFeederConnections = (grid, seed, targetPerSideOverride, pairedConnections) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const createdTiles = [];
  const seen = /* @__PURE__ */ new Set();
  const sides = ["left", "right", "top", "bottom"];
  for (const side of sides) {
    const axisLength = resolveLegacyBorderFeederSideAxisLength(side, width, height);
    const targetPerSide = targetPerSideOverride === void 0 || targetPerSideOverride === null ? resolveLegacyBorderFeederTargetPerSide(axisLength) : clampInteger(targetPerSideOverride, 0, 8);
    if (targetPerSide <= 0) {
      continue;
    }
    const sideExistingLines = collectLegacyBorderFeederLinesOnSide(grid, side);
    const axisIsPaired = side === "left" || side === "right" ? pairedConnections.horizontal : pairedConnections.vertical;
    const spacingLines = axisIsPaired ? Array.from(/* @__PURE__ */ new Set([
      ...sideExistingLines,
      ...collectLegacyBorderFeederLinesOnSide(grid, resolveLegacyOppositeBorderFeederSide(side))
    ])).sort((left, right) => left - right) : sideExistingLines;
    let currentCount = sideExistingLines.length;
    if (currentCount >= targetPerSide) {
      continue;
    }
    const candidates = resolveLegacyBorderFeederCandidateLines(grid, side, seed);
    const chosenLines = [];
    const minSpacing = Math.max(3, Math.floor(axisLength / Math.max(3, targetPerSide * 2)));
    for (const line of candidates) {
      if (currentCount >= targetPerSide) {
        break;
      }
      if (spacingLines.some(
        (selectedLine) => Math.abs(selectedLine - line) < LEGACY_BORDER_FEEDER_MIN_ADJACENT_SPACING
      ) || axisIsPaired && measureLegacyPairedBorderFeederOpenBlockHazards(grid, side, line) > 0 || chosenLines.some((chosenLine) => Math.abs(chosenLine - line) < minSpacing)) {
        continue;
      }
      carveLegacyBorderFeeder(grid, side, line, createdTiles, seen);
      chosenLines.push(line);
      currentCount += 1;
    }
    for (const line of candidates) {
      if (currentCount >= targetPerSide) {
        break;
      }
      if (isLegacyBorderFeederPresent(grid, side, line)) {
        continue;
      }
      if ([...spacingLines, ...chosenLines].some((selectedLine) => Math.abs(selectedLine - line) < LEGACY_BORDER_FEEDER_MIN_ADJACENT_SPACING) || axisIsPaired && measureLegacyPairedBorderFeederOpenBlockHazards(grid, side, line) > 0) {
        continue;
      }
      carveLegacyBorderFeeder(grid, side, line, createdTiles, seen);
      chosenLines.push(line);
      currentCount += 1;
    }
  }
  return createdTiles;
};
var normalizeLegacyAdjacentBorderOpenings = (grid, seed) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const removed = [];
  const normalizeAxis = (axis) => {
    const axisLength = axis === "horizontal" ? height : width;
    const lines = [];
    for (let line = 1; line < axisLength - 1; line += 1) {
      const hasOpening = axis === "horizontal" ? grid[line]?.[0] === true || grid[line]?.[width - 1] === true : grid[0]?.[line] === true || grid[height - 1]?.[line] === true;
      if (hasOpening) {
        lines.push(line);
      }
    }
    for (let index2 = 1; index2 < lines.length; index2 += 1) {
      const previous = lines[index2 - 1];
      const current = lines[index2];
      if (previous === void 0 || current === void 0 || current - previous >= LEGACY_BORDER_FEEDER_MIN_ADJACENT_SPACING) {
        continue;
      }
      const closeCurrent = ((Math.imul(current + 1, 2654435761) ^ seed) >>> 0) % 2 === 0;
      const line = closeCurrent ? current : previous;
      const points = axis === "horizontal" ? [{ x: 0, y: line }, { x: width - 1, y: line }] : [{ x: line, y: 0 }, { x: line, y: height - 1 }];
      for (const point of points) {
        if (grid[point.y]?.[point.x] === true) {
          grid[point.y][point.x] = false;
          removed.push(point);
        }
      }
      lines.splice(closeCurrent ? index2 : index2 - 1, 1);
      index2 = Math.max(0, index2 - 1);
    }
  };
  normalizeAxis("horizontal");
  normalizeAxis("vertical");
  return removed;
};
var collectLegacyProtectedBorderTopology = (grid) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const protectedPoints = [];
  const seen = /* @__PURE__ */ new Set();
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const point = { x, y };
      if (grid[y]?.[x] !== true || !isLegacyBorderPoint(width, height, point) || isLegacyCornerBorderPoint(width, height, point)) {
        continue;
      }
      const inwardStep = resolveLegacyOppositeBorderConnectorStep(width, point);
      for (const protectedPoint of [point, { x: point.x + inwardStep.x, y: point.y + inwardStep.y }]) {
        const key = keyForPoint(protectedPoint);
        if (grid[protectedPoint.y]?.[protectedPoint.x] === true && !seen.has(key)) {
          seen.add(key);
          protectedPoints.push(protectedPoint);
        }
      }
    }
  }
  return protectedPoints;
};
var LEGACY_STEP_DIRECTIONS = [
  { x: 0, y: -1 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 1, y: 0 }
];
var isSamePoint = (left, right) => left.x === right.x && left.y === right.y;
var distanceBetween = (left, right) => Math.hypot(left.x - right.x, left.y - right.y);
var hasFullLegacyNeighborContext = (width, height, point) => point.x > 0 && point.y > 0 && point.x < width - 1 && point.y < height - 1;
var isPathAt = (pathMask, point) => pathMask[point.y]?.[point.x] === true;
var countPathNeighbors = (pathMask, point, ignored) => {
  let count = 0;
  for (const direction of LEGACY_STEP_DIRECTIONS) {
    const neighbor = { x: point.x + direction.x, y: point.y + direction.y };
    if (ignored.some((ignoredPoint) => isSamePoint(ignoredPoint, neighbor))) {
      continue;
    }
    if (isPathAt(pathMask, neighbor)) {
      count += 1;
    }
  }
  return count;
};
var canUseLegacyNextTile = (width, height, pathMask, current, next, start, checkpoint, backtracking) => {
  if (!hasFullLegacyNeighborContext(width, height, next) || isPathAt(pathMask, next)) {
    return false;
  }
  if (isSamePoint(next, checkpoint)) {
    return true;
  }
  const neighborPathCount = countPathNeighbors(pathMask, next, [start, current]);
  return backtracking ? neighborPathCount <= 1 : neighborPathCount === 0;
};
var findClosestLegacyNextTile = (width, height, pathMask, current, checkpoint, start, backtracking) => {
  let best = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const direction of LEGACY_STEP_DIRECTIONS) {
    const next = { x: current.x + direction.x, y: current.y + direction.y };
    if (!canUseLegacyNextTile(width, height, pathMask, current, next, start, checkpoint, backtracking)) {
      continue;
    }
    if (isSamePoint(next, checkpoint)) {
      return next;
    }
    const distance = distanceBetween(next, checkpoint);
    if (distance < bestDistance) {
      best = next;
      bestDistance = distance;
    }
  }
  return best;
};
var findRandomLegacyNextTile = (width, height, pathMask, current, checkpoint, start, backtracking, rng) => {
  const direction = LEGACY_STEP_DIRECTIONS[Math.floor(rng() * LEGACY_STEP_DIRECTIONS.length)];
  if (!direction) {
    return null;
  }
  const next = { x: current.x + direction.x, y: current.y + direction.y };
  return canUseLegacyNextTile(width, height, pathMask, current, next, start, checkpoint, backtracking) ? next : null;
};
var findPreferredLegacyNextTile = (width, height, pathMask, current, checkpoint, start, backtracking) => {
  const deltaX = checkpoint.x - current.x;
  const deltaY = checkpoint.y - current.y;
  const direction = Math.abs(deltaX) <= Math.abs(deltaY) ? { x: deltaX > 0 ? 1 : -1, y: 0 } : { x: 0, y: deltaY > 0 ? 1 : -1 };
  const next = { x: current.x + direction.x, y: current.y + direction.y };
  return canUseLegacyNextTile(width, height, pathMask, current, next, start, checkpoint, backtracking) ? next : null;
};
var findLegacyNextTile = (width, height, pathMask, current, checkpoint, start, backtracking, rng, preferredDirection = null, straightnessBias = 0) => {
  if (!backtracking && preferredDirection && straightnessBias > 0 && rng() < straightnessBias) {
    const next = { x: current.x + preferredDirection.x, y: current.y + preferredDirection.y };
    if (canUseLegacyNextTile(width, height, pathMask, current, next, start, checkpoint, backtracking)) {
      return next;
    }
  }
  const selectors = [0, 1, 2];
  while (selectors.length > 0) {
    const selectorIndex = Math.floor(rng() * selectors.length);
    const [selector] = selectors.splice(selectorIndex, 1);
    if (selector === 0) {
      const next = findClosestLegacyNextTile(width, height, pathMask, current, checkpoint, start, backtracking);
      if (next) {
        return next;
      }
    } else if (selector === 1) {
      const next = findRandomLegacyNextTile(width, height, pathMask, current, checkpoint, start, backtracking, rng);
      if (next) {
        return next;
      }
    } else {
      const next = findPreferredLegacyNextTile(width, height, pathMask, current, checkpoint, start, backtracking);
      if (next) {
        return next;
      }
    }
  }
  return null;
};
var hasNeighboringPath = (pathMask, point) => LEGACY_STEP_DIRECTIONS.some((direction) => isPathAt(pathMask, {
  x: point.x + direction.x,
  y: point.y + direction.y
}));
var isAdjacentTo = (left, right) => Math.abs(left.x - right.x) + Math.abs(left.y - right.y) === 1;
var resolveLegacyCheckpoint = (width, height, pathMask, start, remainingCheckpoints, rng) => {
  const subScale = width * 3;
  const gridSize = width * height;
  let attempts = 0;
  let remaining = remainingCheckpoints;
  while (remaining > 0) {
    attempts += 1;
    if (attempts % 10 === 0) {
      remaining -= 1;
      if (remaining <= 0) {
        break;
      }
    }
    const tileIndex = subScale + Math.floor(rng() * Math.max(1, gridSize - subScale));
    const checkpoint = { x: tileIndex % width, y: Math.floor(tileIndex / width) };
    if (hasFullLegacyNeighborContext(width, height, checkpoint) && !isSamePoint(checkpoint, start) && !isAdjacentTo(checkpoint, start) && !isPathAt(pathMask, checkpoint) && !hasNeighboringPath(pathMask, checkpoint)) {
      return { checkpoint, remainingCheckpoints: remaining - 1 };
    }
  }
  return { checkpoint: null, remainingCheckpoints: 0 };
};
var backtrackLegacyPath = (width, height, pathMask, pathTiles, checkpoint, start, rng) => {
  const potentialPathArray = [];
  let smallestDistance = Number.POSITIVE_INFINITY;
  for (const pathTile of pathTiles) {
    const distance = distanceBetween(pathTile, checkpoint);
    if (distance < smallestDistance) {
      smallestDistance = distance;
      potentialPathArray.push(pathTile);
    }
  }
  if (potentialPathArray.length === 0) {
    return null;
  }
  if (Math.floor(rng() * 4) === 3) {
    const candidate = potentialPathArray[Math.floor(rng() * potentialPathArray.length)];
    if (!candidate) {
      return null;
    }
    return findLegacyNextTile(width, height, pathMask, candidate, checkpoint, start, true, rng);
  }
  for (let index2 = potentialPathArray.length - 1; index2 >= 0; index2 -= 1) {
    const candidate = potentialPathArray[index2];
    if (!candidate) {
      continue;
    }
    const next = findLegacyNextTile(width, height, pathMask, candidate, checkpoint, start, true, rng);
    if (next) {
      return next;
    }
  }
  return null;
};
var JOURNEY_END_BAND_SHARE = 0.18;
var JOURNEY_CROSS_EDGE_SHARE = 0.18;
var nudgeLegacyPointOffAvoid = (width, height, point, avoid) => {
  if (!avoid(point)) {
    return point;
  }
  const reach = Math.max(width, height);
  for (let radius = 1; radius <= reach; radius += 1) {
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) {
          continue;
        }
        const next = { x: point.x + dx, y: point.y + dy };
        if (hasFullLegacyNeighborContext(width, height, next) && !avoid(next)) {
          return next;
        }
      }
    }
  }
  return point;
};
var planLegacyJourney = (width, height, legs, rng, avoid) => {
  const alongIsY = height >= width;
  const alongSize = alongIsY ? height : width;
  const crossSize = alongIsY ? width : height;
  const alongSpan = alongSize - 2;
  const crossSpan = crossSize - 2;
  const band = Math.max(2, Math.round(alongSpan * JOURNEY_END_BAND_SHARE));
  const edge = Math.max(2, Math.round(crossSpan * JOURNEY_CROSS_EDGE_SHARE));
  const reversed = rng() < 0.5;
  const pick = (low, size) => low + Math.floor(rng() * Math.max(1, size));
  const toPoint = (along, cross) => {
    const a = reversed ? alongSize - 1 - along : along;
    return alongIsY ? { x: cross, y: a } : { x: a, y: cross };
  };
  const startCrossLow = rng() < 0.5;
  const reach = edge + Math.floor(crossSpan * 0.25);
  const sideCross = (low) => low ? pick(1, reach) : crossSize - 2 - pick(0, reach);
  const plannedStart = toPoint(pick(1, band), sideCross(startCrossLow));
  const start = avoid === void 0 ? plannedStart : nudgeLegacyPointOffAvoid(width, height, plannedStart, avoid);
  const waypoints = [];
  for (let leg = 1; leg < legs; leg += 1) {
    const along = 1 + Math.round((alongSpan - 1) * (leg / legs)) + Math.floor(rng() * 3) - 1;
    waypoints.push(toPoint(along, sideCross(startCrossLow === (leg % 2 === 0))));
  }
  const goalLow = !startCrossLow;
  const plannedGoal = toPoint(alongSize - 2 - pick(0, band), sideCross(goalLow));
  waypoints.push(avoid === void 0 ? plannedGoal : nudgeLegacyPointOffAvoid(width, height, plannedGoal, avoid));
  return { start, waypoints };
};
var resolveLegacyJourneyCheckpoint = (width, height, pathMask, start, planned, avoid) => {
  const acceptable = (point) => hasFullLegacyNeighborContext(width, height, point) && (avoid === void 0 || !avoid(point)) && !isSamePoint(point, start) && !isAdjacentTo(point, start) && !isPathAt(pathMask, point) && !hasNeighboringPath(pathMask, point);
  for (let radius = 0; radius <= 5; radius += 1) {
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) {
          continue;
        }
        const point = { x: planned.x + dx, y: planned.y + dy };
        if (acceptable(point)) {
          return point;
        }
      }
    }
  }
  return null;
};
var createLegacyCheckpointPathMaze = (width, height, seed, generationProfile, hudAvoid) => {
  const rng = createSeededRng(seed);
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  const linearSize = (width + height) / 2;
  const requestedCheckpoints = profile.journeyLegs !== void 0 ? profile.journeyLegs : clampInteger(
    profile.checkpointCountOverride ?? Math.trunc((linearSize + linearSize * legacyTuning.board.checkPointModifier) * profile.checkpointCountMultiplier),
    profile.minCheckpoints,
    Math.trunc(linearSize * 2)
  );
  const pathMask = createEmptyGrid(width, height);
  const pathTiles = [];
  const pathLengths = /* @__PURE__ */ new Map();
  const journey = profile.journeyLegs === void 0 && profile.journeyStart !== true ? null : planLegacyJourney(width, height, profile.journeyLegs ?? 1, rng, hudAvoid);
  const randomStartIndex = journey === null ? Math.floor(rng() * (width * height)) : 0;
  const rawStart = journey?.start ?? { x: randomStartIndex % width, y: Math.floor(randomStartIndex / width) };
  const deterministicSafetyStart = !hasFullLegacyNeighborContext(width, height, rawStart);
  const start = deterministicSafetyStart ? { x: 1, y: 1 } : rawStart;
  const journeyWaypoints = profile.journeyLegs === void 0 ? [] : journey?.waypoints.slice() ?? [];
  let journeyGoal = null;
  let current = clonePoint(start);
  let remainingCheckpoints = requestedCheckpoints;
  let acceptedCheckpoints = 0;
  let backtracks = 0;
  let longestPathLength = 0;
  let goal = clonePoint(start);
  const checkpointTiles = [];
  let pathLengthCount = 0;
  let safetyIterations = 0;
  const safetyIterationLimit = Math.max(width * height * 8, requestedCheckpoints * linearSize * 4);
  let lastDirection = null;
  while (remainingCheckpoints > 0 && safetyIterations < safetyIterationLimit) {
    const plannedWaypoint = journeyWaypoints.shift();
    const journeyCheckpoint = plannedWaypoint === void 0 ? null : resolveLegacyJourneyCheckpoint(
      width,
      height,
      pathMask,
      start,
      plannedWaypoint,
      // Only the last waypoint (the goal) keeps clear of the HUD; the corners of the walk are not marked tiles.
      journeyWaypoints.length === 0 ? hudAvoid : void 0
    );
    const checkpointResult = journeyCheckpoint !== null ? { checkpoint: journeyCheckpoint, remainingCheckpoints: remainingCheckpoints - 1 } : resolveLegacyCheckpoint(width, height, pathMask, start, remainingCheckpoints, rng);
    remainingCheckpoints = checkpointResult.remainingCheckpoints;
    const checkpoint = checkpointResult.checkpoint;
    if (!checkpoint) {
      break;
    }
    acceptedCheckpoints += 1;
    checkpointTiles.push(clonePoint(checkpoint));
    lastDirection = null;
    while (safetyIterations < safetyIterationLimit) {
      safetyIterations += 1;
      if (!isPathAt(pathMask, current)) {
        pathMask[current.y][current.x] = true;
        pathTiles.push(clonePoint(current));
      }
      pathLengths.set(keyForPoint(current), pathLengthCount);
      if (isSamePoint(current, checkpoint)) {
        journeyGoal = journey === null ? null : clonePoint(checkpoint);
        break;
      }
      const previous = clonePoint(current);
      const next = findLegacyNextTile(
        width,
        height,
        pathMask,
        current,
        checkpoint,
        start,
        false,
        rng,
        lastDirection,
        profile.straightnessBias
      );
      if (next) {
        lastDirection = { x: next.x - current.x, y: next.y - current.y };
        current = next;
        pathLengthCount += 1;
        continue;
      }
      if (pathLengthCount > longestPathLength) {
        longestPathLength = pathLengthCount;
        goal = previous;
      }
      const backtracked = backtrackLegacyPath(width, height, pathMask, pathTiles, checkpoint, start, rng);
      backtracks += 1;
      if (!backtracked) {
        break;
      }
      lastDirection = null;
      current = backtracked;
      pathLengthCount = pathLengths.get(keyForPoint(current)) ?? 0;
    }
  }
  if (journeyGoal !== null && !isSamePoint(journeyGoal, start)) {
    goal = journeyGoal;
    longestPathLength = Math.max(longestPathLength, pathLengthCount);
  }
  if (isSamePoint(goal, start) && pathTiles.length > 1) {
    goal = pathTiles[pathTiles.length - 1] ?? start;
    longestPathLength = Math.max(longestPathLength, pathTiles.length - 1);
  }
  const grid = createLegacyFloorGrid(width, height);
  const wallArray = [];
  for (const pathTile of pathTiles) {
    for (const direction of LEGACY_STEP_DIRECTIONS) {
      const neighbor = { x: pathTile.x + direction.x, y: pathTile.y + direction.y };
      if (hasFullLegacyNeighborContext(width, height, neighbor) && !isPathAt(pathMask, neighbor) && !isSamePoint(neighbor, goal)) {
        grid[neighbor.y][neighbor.x] = false;
        wallArray.push(neighbor);
      }
    }
  }
  for (const pathTile of pathTiles) {
    grid[pathTile.y][pathTile.x] = true;
  }
  return {
    grid,
    start,
    goal,
    generationBuildTrace: {
      checkpointTiles,
      pathTiles: pathTiles.map(clonePoint),
      sourceGoal: clonePoint(goal),
      start: clonePoint(start)
    },
    wallArray,
    pathBuilderStats: {
      topology: "legacy-checkpoint-path-builder",
      requestedCheckpoints,
      acceptedCheckpoints,
      pathTiles: pathTiles.length,
      wallArrayEntries: wallArray.length,
      backtracks,
      exhaustedCheckpoints: remainingCheckpoints === 0,
      longestPathLength,
      deterministicSafetyStart
    }
  };
};
var pruneLegacyDeadEnds = (grid, start, goal, solutionPath, maxDeadEndCount, rng) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const protectedTiles = /* @__PURE__ */ new Set([
    keyForPoint(start),
    keyForPoint(goal),
    ...solutionPath.map(keyForPoint)
  ]);
  const prunedTiles = [];
  const countWalkableNeighbors = (point) => LEGACY_STEP_DIRECTIONS.filter((direction) => {
    const neighbor = { x: point.x + direction.x, y: point.y + direction.y };
    return hasFullLegacyNeighborContext(width, height, neighbor) && grid[neighbor.y][neighbor.x] === true;
  }).length;
  const collectDeadEnds = () => {
    const deadEnds2 = [];
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        if (!grid[y][x] || protectedTiles.has(keyForPoint({ x, y }))) {
          continue;
        }
        if (countWalkableNeighbors({ x, y }) <= 1) {
          deadEnds2.push({ x, y });
        }
      }
    }
    return deadEnds2;
  };
  let deadEnds = collectDeadEnds();
  let guard = 0;
  const guardLimit = width * height * 4;
  while (deadEnds.length > maxDeadEndCount && guard < guardLimit) {
    guard += 1;
    const tile = deadEnds[Math.floor(rng() * deadEnds.length)];
    if (!tile) {
      break;
    }
    grid[tile.y][tile.x] = false;
    prunedTiles.push(clonePoint(tile));
    deadEnds = collectDeadEnds();
  }
  return prunedTiles;
};
var createLegacyCorridorMaze = (width, height, seed, shape = void 0) => {
  const grid = createEmptyGrid(width, height);
  const pathTiles = [];
  const shapeCells = resolveLegacyCorridorShapeCells(width, height, shape ?? "straight");
  for (const cell of shapeCells.route) {
    grid[cell.y][cell.x] = true;
    pathTiles.push({ x: cell.x, y: cell.y });
  }
  const start = clonePoint(pathTiles[0]);
  const goal = clonePoint(pathTiles[pathTiles.length - 1]);
  const searchWorkspace = createLegacyGridSearchWorkspace(grid);
  const { goal: normalizedGoal, stats: playableTopologyStats } = normalizeLegacyPlayableTopology(grid, start, goal);
  const solutionPath = buildShortestPath(grid, start, normalizedGoal);
  const routeQualityStats = measureLegacyRouteQuality(grid, start, normalizedGoal, solutionPath, searchWorkspace);
  playableTopologyStats.reachableFloors = resolveReachableFloorDistances(grid, start).size;
  playableTopologyStats.resolvedGoalDistance = Math.max(0, solutionPath.length - 1);
  const wrapTopologyDiagnostics = resolveLegacyWrapTopologyDiagnostics({
    goal: normalizedGoal,
    grid,
    width,
    height,
    solutionPath,
    start
    // A corridor never carries wrap endpoints, so no wrap axis is "required"
    // here whatever the caller's profile defaults say; otherwise a bare
    // { layout: 'corridor' } profile would report an unsatisfied requirement.
  }, { horizontal: false, vertical: false });
  latestLegacyMazeSearchDiagnostics = {
    ...searchWorkspace.diagnostics
  };
  return {
    source: "play-generated",
    width,
    height,
    grid,
    start: clonePoint(start),
    goal: clonePoint(normalizedGoal),
    solutionPath,
    seed,
    wrapTopologyDiagnostics,
    generationBuildTrace: {
      checkpointTiles: [clonePoint(goal)],
      deadEndPrunedTiles: [],
      finalGoal: clonePoint(normalizedGoal),
      pathTiles: pathTiles.map(clonePoint),
      reinforcementShortcutTiles: [],
      shortcutTiles: [],
      sourceGoal: clonePoint(goal),
      start: clonePoint(start)
    },
    pathBuilderStats: {
      topology: "legacy-checkpoint-path-builder",
      requestedCheckpoints: 1,
      acceptedCheckpoints: 1,
      pathTiles: pathTiles.length,
      wallArrayEntries: 0,
      backtracks: 0,
      exhaustedCheckpoints: true,
      longestPathLength: pathTiles.length - 1,
      deterministicSafetyStart: false
    },
    playableTopologyStats,
    routeQualityStats,
    shortcutsCreated: 0,
    shortcutStats: {
      requested: 0,
      attempts: 0,
      wallArrayEntries: 0,
      uniqueWallCandidates: 0,
      created: 0,
      exhaustedWallArray: false,
      qualityReinforcementBudget: 0
    }
  };
};
var createLegacyMaze = (width, height, seed, shortcutCount, generationProfile) => buildLegacyMaze(width, height, seed, shortcutCount, generationProfile, resolveLegacyHudAvoid(generationProfile));
var buildLegacyMaze = (width, height, seed, shortcutCount, generationProfile, hudAvoid) => {
  const minGridAxis = generationProfile?.minGridAxis;
  const normalizedWidth = normalizeGridDimension(width, minGridAxis);
  const normalizedHeight = normalizeGridDimension(height, minGridAxis);
  const linearSize = (normalizedWidth + normalizedHeight) / 2;
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  if (profile.layout === "corridor") {
    return createLegacyCorridorMaze(normalizedWidth, normalizedHeight, seed, profile.corridorShape);
  }
  const {
    grid,
    start: sourceStart,
    goal: sourceGoal,
    generationBuildTrace,
    wallArray,
    pathBuilderStats
  } = createLegacyCheckpointPathMaze(normalizedWidth, normalizedHeight, seed, profile, hudAvoid);
  const searchWorkspace = createLegacyGridSearchWorkspace(grid);
  let start = clonePoint(sourceStart);
  const rng = createSeededRng(seed ^ 1511506142);
  const baseShortcutCount = linearSize > 35 ? shortcutCount ?? Math.trunc(linearSize * legacyTuning.board.shortcutCountModifier.game) : 0;
  const resolvedShortcutCount = clampInteger(
    Math.trunc(baseShortcutCount * profile.shortcutCountMultiplier),
    0,
    Math.max(0, baseShortcutCount * 2)
  );
  const { goal: normalizedGoal, stats: playableTopologyStats } = normalizeLegacyPlayableTopology(grid, start, sourceGoal, hudAvoid);
  const minimumSolutionPathLength = Math.max(LEGACY_MIN_SCALE, Math.floor(linearSize * 1.5));
  let {
    goal,
    routeQualityStats,
    solutionPath
  } = resolveLegacyFinalRouteState(
    grid,
    start,
    normalizedGoal,
    minimumSolutionPathLength,
    playableTopologyStats,
    searchWorkspace,
    hudAvoid
  );
  normalizeLegacyOpenTwoByTwoFloorBlocks(
    grid,
    start,
    [goal],
    solutionPath,
    seed ^ 1831565813,
    searchWorkspace
  );
  ({
    goal,
    routeQualityStats,
    solutionPath
  } = resolveLegacyFinalRouteState(
    grid,
    start,
    goal,
    minimumSolutionPathLength,
    playableTopologyStats,
    searchWorkspace,
    hudAvoid
  ));
  const shortcutResult = applyLegacyShortcutBridges(grid, rng, resolvedShortcutCount, wallArray);
  const shortcutStats = shortcutResult.stats;
  ({
    goal,
    routeQualityStats,
    solutionPath
  } = resolveLegacyFinalRouteState(
    grid,
    start,
    goal,
    minimumSolutionPathLength,
    playableTopologyStats,
    searchWorkspace,
    hudAvoid
  ));
  const routeQualityReinforcementBudget = resolvedShortcutCount > 0 ? Math.trunc(Math.max(8, resolvedShortcutCount * 3) * profile.routeQualityReinforcementMultiplier) : 0;
  shortcutStats.qualityReinforcementBudget = routeQualityReinforcementBudget;
  const resolveRemainingRouteQualityReinforcementBudget = (created) => Math.max(
    0,
    routeQualityReinforcementBudget - created
  );
  const reinforcementStats = reinforceLegacyRouteQuality(
    grid,
    rng,
    start,
    goal,
    solutionPath,
    routeQualityStats,
    resolveRemainingRouteQualityReinforcementBudget(0),
    searchWorkspace
  );
  if (reinforcementStats.created > 0) {
    solutionPath = reinforcementStats.solutionPath;
    routeQualityStats = reinforcementStats.routeQualityStats;
    shortcutStats.created += reinforcementStats.created;
    shortcutStats.qualityReinforcementAttempts = reinforcementStats.attempts;
    shortcutStats.qualityReinforcementCreated = reinforcementStats.created;
  }
  if (solutionPath.length < minimumSolutionPathLength) {
    ({
      goal,
      routeQualityStats,
      solutionPath
    } = resolveLegacyFinalRouteState(
      grid,
      start,
      goal,
      minimumSolutionPathLength,
      playableTopologyStats,
      searchWorkspace,
      hudAvoid
    ));
  }
  const deadEndPruneTiles = profile.maxDeadEndCount === null ? [] : pruneLegacyDeadEnds(grid, start, goal, solutionPath, profile.maxDeadEndCount, rng);
  const feederPairingConnections = profile.borderFeederTargetPerSide === 1 && !profile.requiredOppositeBorderConnections.horizontal && profile.requiredOppositeBorderConnections.vertical ? {
    horizontal: true,
    vertical: profile.requiredOppositeBorderConnections.vertical
  } : profile.requiredOppositeBorderConnections;
  const mandatoryBorderWrapTiles = applyLegacyMandatoryOppositeBorderConnections(
    grid,
    seed,
    feederPairingConnections,
    profile.bleedPlacement === "least-saving" ? { start, goal } : void 0
  );
  const wrapShape = profile.wrapShape;
  const ladderDoubled = wrapShape !== void 0 && (wrapShape.horizontal > 1 || wrapShape.vertical > 1);
  if (wrapShape !== void 0 && ladderDoubled) {
    mandatoryBorderWrapTiles.push(...applyLegacyWrapLadderSecondWraps(grid, wrapShape, { start, goal }));
  }
  const perimeterFeederTiles = applyLegacyPerimeterFeederConnections(
    grid,
    seed,
    profile.borderFeederTargetPerSide,
    profile.requiredOppositeBorderConnections
  );
  const borderWrapTiles = applyLegacyOppositeBorderConnections(grid, profile.requiredOppositeBorderConnections);
  normalizeLegacyAdjacentBorderOpenings(grid, seed ^ 1291169091);
  const bleedLimitClosedTiles = profile.geometryBudgetLevel !== void 0 || profile.bleedPlacement !== void 0 ? enforceBleedPathLimits(grid, start, goal, {
    // Wrap ladder: the shape's count per axis (the ladder already holds a doubled axis to >= 41 cells).
    capPerAxis: wrapShape !== void 0 ? { horizontal: wrapShape.horizontal, vertical: wrapShape.vertical } : {
      horizontal: resolveBleedAxisCap(normalizedHeight, profile.borderFeederTargetPerSide),
      vertical: resolveBleedAxisCap(normalizedWidth, profile.borderFeederTargetPerSide)
    },
    requiredAxes: profile.requiredOppositeBorderConnections,
    minRouteRatio: ladderDoubled ? BLEED_LADDER_MIN_ROUTE_RATIO : BLEED_DEFAULT_MIN_ROUTE_RATIO,
    maxSingleSavingRatio: ladderDoubled ? BLEED_LADDER_MAX_SINGLE_SAVING_RATIO : BLEED_DEFAULT_MAX_SINGLE_SAVING_RATIO,
    minSeparation: ladderDoubled ? BLEED_LADDER_MIN_SEPARATION : DEFAULT_MIN_SEPARATION
  }).clearedTiles : [];
  normalizeLegacyOpenTwoByTwoFloorBlocks(
    grid,
    start,
    [goal, ...collectLegacyProtectedBorderTopology(grid)],
    solutionPath,
    seed ^ 461845907,
    searchWorkspace
  );
  solutionPath = buildShortestPath(grid, start, goal);
  routeQualityStats = measureLegacyRouteQuality(grid, start, goal, solutionPath, searchWorkspace);
  const finalReinforcementStats = reinforceLegacyRouteQuality(
    grid,
    rng,
    start,
    goal,
    solutionPath,
    routeQualityStats,
    resolveRemainingRouteQualityReinforcementBudget(reinforcementStats.created),
    searchWorkspace
  );
  if (finalReinforcementStats.created > 0) {
    solutionPath = finalReinforcementStats.solutionPath;
    routeQualityStats = finalReinforcementStats.routeQualityStats;
    shortcutStats.created += finalReinforcementStats.created;
    shortcutStats.qualityReinforcementAttempts = (shortcutStats.qualityReinforcementAttempts ?? 0) + finalReinforcementStats.attempts;
    shortcutStats.qualityReinforcementCreated = (shortcutStats.qualityReinforcementCreated ?? 0) + finalReinforcementStats.created;
  }
  const baseIslandCells = fillFloorIslands({ width: normalizedWidth, height: normalizedHeight, grid, start }).length;
  playableTopologyStats.reachableFloors = resolveReachableFloorDistances(grid, start).size;
  playableTopologyStats.resolvedGoalDistance = Math.max(0, solutionPath.length - 1);
  const wrapTopologyDiagnostics = resolveLegacyWrapTopologyDiagnostics({
    goal,
    grid,
    width: normalizedWidth,
    height: normalizedHeight,
    solutionPath,
    start
  }, profile.requiredOppositeBorderConnections);
  latestLegacyMazeSearchDiagnostics = {
    ...searchWorkspace.diagnostics
  };
  return {
    source: "play-generated",
    width: normalizedWidth,
    height: normalizedHeight,
    grid,
    start: clonePoint(start),
    goal: clonePoint(goal),
    solutionPath,
    seed,
    ...profile.hudKeepOut !== void 0 ? { hudKeepOut: profile.hudKeepOut } : {},
    wrapTopologyDiagnostics,
    generationBuildTrace: {
      ...generationBuildTrace,
      deadEndPrunedTiles: [...deadEndPruneTiles, ...bleedLimitClosedTiles].map(clonePoint),
      finalGoal: clonePoint(goal),
      reinforcementShortcutTiles: [
        ...reinforcementStats.createdTiles,
        ...finalReinforcementStats.createdTiles,
        ...mandatoryBorderWrapTiles,
        ...perimeterFeederTiles,
        ...borderWrapTiles
      ].map(clonePoint),
      start: clonePoint(start),
      shortcutTiles: shortcutResult.createdTiles.map(clonePoint)
    },
    pathBuilderStats,
    playableTopologyStats,
    routeQualityStats,
    shortcutsCreated: shortcutStats.created,
    shortcutStats,
    ...baseIslandCells > 0 ? { islandStats: { base: baseIslandCells, dropped: 0, forced: 0 } } : {}
  };
};
var createLegacyGeneratedMenuMaze = (width, height, seed, shortcutCount, generationProfile) => ({
  ...createLegacyMaze(
    width,
    height,
    seed,
    shortcutCount ?? resolveLegacyGeneratedMenuShortcutCount(width, height),
    generationProfile
  ),
  source: "menu-generated"
});
var isWalkableTile = (maze, point) => maze.grid[point.y]?.[point.x] === true;
var resolveLegacyNavigationTarget = (maze, point, deltaX, deltaY) => {
  const target = {
    x: point.x + Math.sign(deltaX),
    y: point.y + Math.sign(deltaY)
  };
  if (isWalkableTile(maze, target)) {
    return isLegacyBleedGateCellHidden(maze, target.x, target.y) ? null : target;
  }
  const wrapped = resolveWrappedGridPoint(maze.grid, target);
  return wrapped && isWalkableTile(maze, wrapped) && !isLegacyBleedGateCellHidden(maze, wrapped.x, wrapped.y) ? wrapped : null;
};
var movePoint = (point, deltaX, deltaY) => ({
  x: point.x + deltaX,
  y: point.y + deltaY
});

// src/render/displayCornerMask.ts
var CONTINUOUS_CORNER_SEGMENTS = [
  [
    { along: 1.52866483, across: 0 },
    { along: 1.08849323, across: 0 },
    { along: 0.86840689, across: 0 },
    { along: 0.63149399, across: 0.074911 }
  ],
  [
    { along: 0.63149399, across: 0.074911 },
    { along: 0.37282392, across: 0.16905899 },
    { along: 0.16905899, across: 0.37282392 },
    { along: 0.074911, across: 0.63149399 }
  ],
  [
    { along: 0.074911, across: 0.63149399 },
    { along: 0, across: 0.86840689 },
    { along: 0, across: 1.08849323 },
    { along: 0, across: 1.52866483 }
  ]
];
var cubic = (p0, p1, p2, p3, t) => {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
};
var resolveContinuousCornerDiagonalInset = (radius) => {
  const [p0, p1, p2, p3] = CONTINUOUS_CORNER_SEGMENTS[1];
  return cubic(p0.along, p1.along, p2.along, p3.along, 0.5) * radius;
};

// src/render/edgeCornerAnchor.ts
var EDGE_CORNER_TIP_INSET_PX = 0;
var EDGE_CORNER_ROUNDED_TIP_INSET_PX = 16;
var EDGE_CORNER_ROUNDED_MIN_WIDTH_PX = 375;
var EDGE_CORNER_ROUNDED_MAX_WIDTH_EXCLUSIVE_PX = 500;
var EDGE_CORNER_ROUNDED_MIN_HEIGHT_PX = 780;
var EDGE_CORNER_DISPLAY_RADIUS_PX = 66;
var EDGE_CORNER_DISPLAY_CLEARANCE_PX = 0.5;
var EDGE_CORNER_ROUNDED_BOTTOM_TIP_INSET_PX = Math.ceil(
  resolveContinuousCornerDiagonalInset(EDGE_CORNER_DISPLAY_RADIUS_PX) + EDGE_CORNER_DISPLAY_CLEARANCE_PX
);
var isRoundedDisplayViewport = (viewport) => viewport !== void 0 && Number.isFinite(viewport.width) && Number.isFinite(viewport.height) && viewport.width >= EDGE_CORNER_ROUNDED_MIN_WIDTH_PX && viewport.width < EDGE_CORNER_ROUNDED_MAX_WIDTH_EXCLUSIVE_PX && viewport.height >= EDGE_CORNER_ROUNDED_MIN_HEIGHT_PX;
var EDGE_CORNER_LANDSCAPE_PHONE_MAX_HEIGHT_EXCLUSIVE_PX = 500;
var isPositiveFinite = (value) => value !== void 0 && Number.isFinite(value) && value > 0;
var isRoundedLandscapePhoneViewport = (viewport) => viewport !== void 0 && Number.isFinite(viewport.width) && Number.isFinite(viewport.height) && viewport.width > viewport.height && viewport.height < EDGE_CORNER_LANDSCAPE_PHONE_MAX_HEIGHT_EXCLUSIVE_PX && (isPositiveFinite(viewport.safeAreaBottom) || isPositiveFinite(viewport.safeAreaLeft) || isPositiveFinite(viewport.safeAreaRight));
var resolveEdgeCornerTipInset = (viewport) => {
  if (isRoundedLandscapePhoneViewport(viewport)) {
    return EDGE_CORNER_ROUNDED_BOTTOM_TIP_INSET_PX;
  }
  return isRoundedDisplayViewport(viewport) ? EDGE_CORNER_ROUNDED_TIP_INSET_PX : EDGE_CORNER_TIP_INSET_PX;
};

// src/legacy-runtime/legacyHeaderControl.ts
var clamp = (value, minimum, maximum) => Math.max(minimum, Math.min(maximum, value));
var LEGACY_HEADER_EDGE_INSET_MIN_PX = 10;
var LEGACY_HEADER_EDGE_INSET_MAX_PX = 24;
var LEGACY_HEADER_EDGE_INSET_REFERENCE_WIDTH_PX = 390;
var LEGACY_HEADER_EDGE_INSET_REFERENCE_PX = 16;
var LEGACY_HEADER_EDGE_INSET_SLOPE = 0.0857;
var resolveLegacyHeaderEdgeInset = (viewportWidth) => clamp(
  Math.round(
    LEGACY_HEADER_EDGE_INSET_REFERENCE_PX + (viewportWidth - LEGACY_HEADER_EDGE_INSET_REFERENCE_WIDTH_PX) * LEGACY_HEADER_EDGE_INSET_SLOPE
  ),
  LEGACY_HEADER_EDGE_INSET_MIN_PX,
  LEGACY_HEADER_EDGE_INSET_MAX_PX
);
var LEGACY_HEADER_ICON_GLYPH_SCALE = 1.15;
var LEGACY_HEADER_CORNER_DIAMOND_REACH_PX = 16;
var LEGACY_HEADER_CORNER_DIAMOND_GAP_PX = 4;
var resolveLegacyHeaderCornerDiamondReach = (viewportWidth, viewportHeight) => LEGACY_HEADER_CORNER_DIAMOND_REACH_PX + resolveEdgeCornerTipInset(viewportHeight === void 0 ? void 0 : { height: viewportHeight, width: viewportWidth });
var LEGACY_HEADER_CORNER_CLEARANCE_MIN_WIDTH_PX = 375;
var resolveLegacyHeaderTrailingEdgeInset = (viewportWidth, controlSize, viewportHeight) => Math.max(
  resolveLegacyHeaderEdgeInset(viewportWidth),
  viewportWidth < LEGACY_HEADER_CORNER_CLEARANCE_MIN_WIDTH_PX ? 0 : Math.ceil(
    resolveLegacyHeaderCornerDiamondReach(viewportWidth, viewportHeight) + LEGACY_HEADER_CORNER_DIAMOND_GAP_PX + controlSize * (LEGACY_HEADER_ICON_GLYPH_SCALE - 1) / 2
  )
);
var resolveLegacyHeaderLeadingEdgeInset = (viewportWidth, controlSize, viewportHeight) => {
  const edge = resolveLegacyHeaderEdgeInset(viewportWidth);
  const tipInset = viewportHeight === void 0 ? 0 : resolveEdgeCornerTipInset({ height: viewportHeight, width: viewportWidth });
  if (tipInset <= 0) {
    return edge;
  }
  return Math.max(edge, Math.ceil(
    resolveLegacyHeaderCornerDiamondReach(viewportWidth, viewportHeight) + LEGACY_HEADER_CORNER_DIAMOND_GAP_PX + controlSize * (LEGACY_HEADER_ICON_GLYPH_SCALE - 1) / 2
  ));
};
var resolveLegacyHeaderControlFrame = (input) => {
  const minDimension = Math.max(1, Math.min(input.width, input.height));
  const baseSize = clamp(Math.round(minDimension * 0.085), 36, 40);
  const sizeScale = input.sizeScale ?? 1;
  const size = sizeScale >= 1 ? baseSize : Math.max(32, Math.round(baseSize * sizeScale));
  const safeLeft = Math.max(0, Math.round(input.safeArea?.left ?? 0));
  const safeRight = Math.max(0, Math.round(input.safeArea?.right ?? 0));
  const edgeInset = input.placement === "trailing" ? resolveLegacyHeaderTrailingEdgeInset(input.width, size, input.height) : resolveLegacyHeaderLeadingEdgeInset(input.width, size, input.height);
  const slot = Math.max(0, Math.round(input.slot ?? 0));
  const gap = Math.max(8, Math.round(size * 0.18));
  const top = clamp(
    Math.round(input.hudTop + (input.hudHeight - size) / 2),
    6,
    Math.max(6, input.height - size - 6)
  );
  const left = input.placement === "leading" ? clamp(
    safeLeft + edgeInset + slot * (size + gap),
    8,
    Math.max(8, input.width - size - edgeInset - safeRight)
  ) : clamp(
    input.width - size - edgeInset - safeRight - slot * (size + gap),
    8,
    Math.max(8, input.width - size - 8)
  );
  return {
    bottom: top + size,
    centerX: left + size / 2,
    centerY: top + size / 2,
    height: size,
    left,
    right: left + size,
    top,
    width: size
  };
};

// src/legacy-runtime/legacyMenuTitle.ts
var LEGACY_MENU_PATH_TITLE_PATTERNS = [
  [
    "10001",
    "11011",
    "10101",
    "10101",
    "10001",
    "10001",
    "10001"
  ],
  [
    "01110",
    "10001",
    "10001",
    "11111",
    "10001",
    "10001",
    "10001"
  ],
  [
    "11111",
    "00001",
    "00010",
    "00100",
    "01000",
    "10000",
    "11111"
  ],
  [
    "11111",
    "10000",
    "10000",
    "11110",
    "10000",
    "10000",
    "11111"
  ],
  [
    "11110",
    "10001",
    "10001",
    "11110",
    "10100",
    "10010",
    "10001"
  ]
];
var LEGACY_MENU_PATH_TITLE_LETTER_COLUMNS = 5;
var LEGACY_MENU_PATH_TITLE_LETTER_GAP_COLUMNS = 4;
var LEGACY_MENU_PATH_TITLE_ROWS = 7;
var buildLegacyMenuPathTitleCells = () => {
  const cells = [];
  let order = 0;
  LEGACY_MENU_PATH_TITLE_PATTERNS.forEach((pattern, letterIndex) => {
    const columnOffset = letterIndex * (LEGACY_MENU_PATH_TITLE_LETTER_COLUMNS + LEGACY_MENU_PATH_TITLE_LETTER_GAP_COLUMNS);
    pattern.forEach((rowPattern, row) => {
      [...rowPattern].forEach((value, column) => {
        if (value !== "1") {
          return;
        }
        cells.push({
          column: columnOffset + column,
          row,
          order
        });
        order += 1;
      });
    });
  });
  return cells;
};
var LEGACY_MENU_PATH_TITLE_CELLS = buildLegacyMenuPathTitleCells();
var LEGACY_MENU_PATH_TITLE_COLUMNS = LEGACY_MENU_PATH_TITLE_PATTERNS.length * LEGACY_MENU_PATH_TITLE_LETTER_COLUMNS + (LEGACY_MENU_PATH_TITLE_PATTERNS.length - 1) * LEGACY_MENU_PATH_TITLE_LETTER_GAP_COLUMNS;
var buildLegacyMenuPathTitleGrid = () => {
  const grid = Array.from({ length: LEGACY_MENU_PATH_TITLE_ROWS }, () => Array.from({ length: LEGACY_MENU_PATH_TITLE_COLUMNS }, () => false));
  for (const cell of LEGACY_MENU_PATH_TITLE_CELLS) {
    if (grid[cell.row]) {
      grid[cell.row][cell.column] = true;
    }
  }
  return grid;
};
var LEGACY_MENU_PATH_TITLE_GRID = buildLegacyMenuPathTitleGrid();
var resolveLegacyMenuTitleFontSize = (titleReserveHeight) => Math.max(13, Math.round(titleReserveHeight * 0.68));
var resolveLegacyMenuTitleFootprintWidth = (fontSize) => {
  const cellSize = Math.max(2, Math.round(fontSize / 9));
  const coreWidth = LEGACY_MENU_PATH_TITLE_COLUMNS * cellSize;
  const orbitGap = Math.max(7, Math.round(cellSize * 1.08));
  return coreWidth + orbitGap * 2;
};

// docs/contracts/mazer-ui-rework-design-tokens.v1.json
var mazer_ui_rework_design_tokens_v1_default = {
  schemaVersion: 1,
  wave: "1B",
  themeId: "precision-arcade",
  canonicalThemeId: "precision-arcade",
  status: "live-shared-token-contract",
  sourceRef: "01_FINAL_AUTHORITATIVE_HANDOFF/spec/design-tokens.json (mazer-everything-bundle-20260803)",
  decisionRefs: [
    "single-canonical-theme",
    "renderer-ownership-split"
  ],
  evidenceRef: "docs/contracts/mazer-ui-rework-design-tokens-evidence.v1.json",
  notes: "Wave 1B ('Tokens/theme/profile aliases') establishes one shared Fawxzzy Precision Arcade token source. Phaser consumes numeric aliases from src/theme/tokens.ts; the live DOM shell imports src/theme/tokens.css exactly once through src/styles/base.css. Archived query aliases normalize to the canonical theme without becoming public themes. Offline ambient maze-family scheduling remains a separate variety concept. This integration is presentation-only: maze topology, progression, input, collision, persistence, and lifecycle behavior remain outside the token contract.",
  cssVariablePrefix: "--mazer-token-",
  tokens: {
    color: {
      "bg.canvas": "#03070B",
      "bg.shell": "#07131A",
      "bg.panel": "#0B1A22",
      "bg.elevated": "#10242B",
      "line.subtle": "#23434A",
      "line.normal": "#5D9F98",
      "line.active": "#A7E7D9",
      "brand.mint": "#C3F4B9",
      "world.pathCore": "#E9FFF1",
      "semantic.energy": "#39F58A",
      "semantic.info": "#6BE8E1",
      "semantic.reward": "#F4C84A",
      "semantic.danger": "#FF405D",
      "semantic.anomaly": "#AF79FF",
      "tone.success": "#72E0BF",
      "tone.warning": "#FFCF91",
      "tone.error": "#FF7D7D",
      "tone.info": "#B7F2FF",
      "overlay.scrim": "#02040A",
      "text.primary": "#F1FAF6",
      "text.muted": "#94AAA8",
      "text.disabled": "#5D7478"
    },
    spacingPx: [4, 8, 12, 16, 20, 24, 32, 48, 64],
    radiusPx: {
      control: 8,
      panel: 12,
      sheet: 16,
      round: 999
    },
    strokePx: {
      hairline: 1,
      normal: 2,
      focus: 3
    },
    motionMs: {
      instant: 90,
      press: 140,
      panel: 220,
      emphasis: 420
    },
    motion: {
      durationMs: { fast: 120, base: 200, slow: 300, long: 400, reveal: 700 },
      introBeatMs: 1200,
      staggerMs: { beamTotal: 60 },
      loopMs: { beat: 1200, blink: 2400, drift: 3600 },
      reducedMotionMs: { crossfade: 200, teleportFadeEdge: 45 },
      easing: {
        css: { standard: "ease", inOut: "ease-in-out" },
        functions: ["smoothstep", "smootherstep", "easeOutCubic", "sineInOut"]
      }
    },
    legacy: {
      color: {
        "bg.page": "#02080F",
        "bg.gate": "#031F20",
        "bg.control": "#07131D",
        "bg.toggleOn": "#0F2C22",
        "brand.gate": "#3DDBD4",
        "text.gate": "#A4BEB8",
        "text.bright": "#ECFFF5",
        "text.soft": "#D7F7EE",
        "text.hint": "#7894A0",
        "text.title": "#6BC96F",
        "text.danger": "#FF9D9D",
        "text.signOut": "#FFDCE6",
        "player.core": "#36FF7D",
        "player.halo": "#00B84A",
        "player.markerAccent": "#2BB868",
        "goal.magenta": "#E030C0",
        "goal.violet": "#8B3FF0"
      },
      spacingPx: { rowGapCompact: 10, rowGap: 14, overlayHeaderReserve: 46 },
      radiusPx: { inset: 9, card: 10 },
      hitTargetPx: { headerMin: 32, header: 36, headerMax: 40 },
      fontSizePx: { micro: 9, caption: 11, small: 13, body: 14, label: 16, heading: 18 },
      fonts: { system: '"Segoe UI Variable", "Helvetica Neue", Arial, sans-serif' }
    },
    touchTargetMinPx: 44,
    preferredTouchTargetPx: 56,
    fonts: {
      ui: "Space Grotesk, ui-sans-serif, system-ui",
      metrics: "IBM Plex Mono, ui-monospace, monospace",
      title: "topology-rendered"
    }
  },
  legacyThemeAliases: ["root", "noir", "ember", "vellum", "aurora", "monolith"],
  archivedThemeAliasMap: {
    root: "precision-arcade",
    noir: "precision-arcade",
    ember: "precision-arcade",
    vellum: "precision-arcade",
    aurora: "precision-arcade",
    monolith: "precision-arcade"
  }
};

// src/theme/tokens.ts
var CANONICAL_THEME_ID = mazer_ui_rework_design_tokens_v1_default.canonicalThemeId;
var designTokens = mazer_ui_rework_design_tokens_v1_default.tokens;
var archivedThemeAliasMap = Object.freeze({
  ...mazer_ui_rework_design_tokens_v1_default.archivedThemeAliasMap
});
var legacyThemeAliases = Object.freeze([...mazer_ui_rework_design_tokens_v1_default.legacyThemeAliases]);
var hexToPhaserNumber = (hex) => parseInt(hex.replace(/^#/, ""), 16);
var phaserMaterialAliases = Object.freeze(
  Object.fromEntries(
    Object.entries(designTokens.color).map(([key, hex]) => [key, hexToPhaserNumber(hex)])
  )
);
var cssVariablePrefix = mazer_ui_rework_design_tokens_v1_default.cssVariablePrefix;
var legacyPhaserAliases = Object.freeze(
  Object.fromEntries(
    Object.entries(designTokens.legacy.color).map(([key, hex]) => [key, hexToPhaserNumber(hex)])
  )
);
var clamp01 = (value) => Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
var motionEasing = Object.freeze({
  smoothstep: (t) => {
    const x = clamp01(t);
    return x * x * (3 - 2 * x);
  },
  smootherstep: (t) => {
    const x = clamp01(t);
    const s = x * x * (3 - 2 * x);
    return s * s * (3 - 2 * s);
  },
  easeOutCubic: (t) => 1 - (1 - clamp01(t)) ** 3,
  sineInOut: (t) => 0.5 * (1 - Math.cos(Math.PI * clamp01(t)))
});

// src/legacy-runtime/legacyUiStandards.ts
var LEGACY_UI_MIN_TOUCH_TARGET = designTokens.touchTargetMinPx;

// src/legacy-runtime/legacyMenuLayout.ts
var clamp2 = (value, min, max) => Math.max(min, Math.min(max, value));
var LEGACY_MENU_SIDE_PANEL_WIDTH = 300;
var LEGACY_DIAGNOSTIC_PANEL_WIDTH = 172;
var LEGACY_DIAGNOSTIC_PANEL_HEIGHT = 407;
var LEGACY_PLAY_ULTRA_NARROW_WIDTH = 360;
var LEGACY_PHONE_CLEAN_ZOOM_WIDTH = 420;
var LEGACY_PHONE_CLEAN_SAFE_INSET = 7;
var LEGACY_PHONE_CLEAN_OUTER_MARGIN = 4;
var LEGACY_PLAY_TOP_HUD_MIN = 56;
var LEGACY_PLAY_TOP_HUD_MAX = 72;
var LEGACY_MENU_TOP_HUD_MIN = 56;
var LEGACY_MENU_TOP_HUD_MAX = 72;
var createLane = (top, height) => ({
  top: Math.round(top),
  height: Math.max(0, Math.round(height)),
  bottom: Math.round(top) + Math.max(0, Math.round(height))
});
var resolveLegacyMenuBoardAspectRatio = (width, height, scale, surface = "menu", options = {}) => {
  const normalizedScale = clampInteger(scale, 25, 150);
  const isPortrait = height > width;
  const isPlaySurface = surface === "play";
  const isSidePanelPortrait = isPortrait && width < LEGACY_MENU_SIDE_PANEL_WIDTH;
  const isPlayUltraNarrow = isPlaySurface && isPortrait && width < LEGACY_PLAY_ULTRA_NARROW_WIDTH;
  const isUltraNarrow = isSidePanelPortrait || isPlayUltraNarrow;
  const shouldUseCleanPhoneCadence = isPortrait && !isUltraNarrow && (width <= LEGACY_PHONE_CLEAN_ZOOM_WIDTH || options.browserMobileParity === true);
  const safeAreaTop = Math.max(0, Math.round(options.safeArea?.top ?? 0));
  const safeAreaRight = Math.max(0, Math.round(options.safeArea?.right ?? 0));
  const safeAreaBottom = Math.max(0, Math.round(options.safeArea?.bottom ?? 0));
  const safeAreaLeft = Math.max(0, Math.round(options.safeArea?.left ?? 0));
  const laneGap = isUltraNarrow ? 4 : 8;
  const playTopHudReserve = (isPlaySurface && isPortrait ? Math.round(clamp2(height * 0.072, LEGACY_PLAY_TOP_HUD_MIN, LEGACY_PLAY_TOP_HUD_MAX)) : 56) + safeAreaTop;
  const playControlReserve = isPlaySurface ? options.useFloatingTouchControls === true ? safeAreaBottom + (isUltraNarrow ? 2 : 4) : Math.round(clamp2(width * 0.52, isUltraNarrow ? 160 : 188, 230)) : 0;
  const menuFullBleedTopMargin = safeAreaTop + (isUltraNarrow ? 2 : 4);
  const menuFullBleedBottomMargin = safeAreaBottom + (isUltraNarrow ? 2 : 4);
  const menuAvailableBoardHeight = Math.max(60, height - menuFullBleedTopMargin - menuFullBleedBottomMargin);
  const playTopBoardMargin = options.useFloatingTouchControls === true ? menuFullBleedTopMargin : playTopHudReserve + laneGap;
  const playBottomGapCount = options.useFloatingTouchControls === true ? 0 : 2;
  const playVerticalBoardLimit = height - playTopBoardMargin - (playControlReserve + laneGap * playBottomGapCount) - (options.useFloatingTouchControls === true ? 0 : safeAreaBottom);
  const laneBoardLimit = Math.max(96, isPlaySurface ? playVerticalBoardLimit : menuAvailableBoardHeight);
  const baseBoardScale = isPortrait ? 0.92 : 0.62;
  const cleanPhoneWidthScale = shouldUseCleanPhoneCadence ? 0.98 : null;
  const scaleBias = 1 + (normalizedScale - 50) / 500;
  const menuEdgeMargin = isUltraNarrow ? 4 : shouldUseCleanPhoneCadence ? 4 : 8;
  const menuMaxBoardByWidth = Math.max(60, width - menuEdgeMargin * 2 - safeAreaLeft - safeAreaRight);
  const maxBoardWidthBound = isPlaySurface ? options.useFloatingTouchControls === true ? menuMaxBoardByWidth : width * (cleanPhoneWidthScale ?? (isUltraNarrow ? 0.98 : isPortrait ? 0.92 : 0.78)) : menuMaxBoardByWidth;
  const playFullBleedHeightScale = isPortrait ? 0.74 : 0.86;
  const maxBoardHeightBound = isPlaySurface ? options.useFloatingTouchControls === true ? laneBoardLimit : Math.min(height * playFullBleedHeightScale, laneBoardLimit) : laneBoardLimit;
  const minBoardWidthBound = Math.min(maxBoardWidthBound, 300);
  const minBoardHeightBound = Math.min(maxBoardHeightBound, 300);
  const rawBoardWidthBound = isPlaySurface ? options.useFloatingTouchControls === true ? menuMaxBoardByWidth * scaleBias : width * (cleanPhoneWidthScale ?? baseBoardScale) * scaleBias : menuMaxBoardByWidth * scaleBias;
  const rawBoardHeightBound = isPlaySurface ? options.useFloatingTouchControls === true ? laneBoardLimit * scaleBias : Math.min(height * (isPortrait ? 0.64 : 0.84) * scaleBias, laneBoardLimit) : laneBoardLimit * scaleBias;
  const boardWidthTarget = Math.round(clamp2(rawBoardWidthBound, minBoardWidthBound, maxBoardWidthBound));
  const boardHeightTarget = Math.round(clamp2(rawBoardHeightBound, minBoardHeightBound, maxBoardHeightBound));
  if (boardWidthTarget <= 0 || boardHeightTarget <= 0) {
    return 1;
  }
  const cellCountEstimate = options.knownCellScale ?? normalizedScale;
  const estimatedAspectTileSize = Math.min(boardWidthTarget, boardHeightTarget) / Math.max(1, cellCountEstimate);
  const aspectBleedMargin = isPlaySurface ? 0 : Math.max(2, Math.round(estimatedAspectTileSize));
  const marginedAspectBoardWidthTarget = Math.max(minBoardWidthBound, boardWidthTarget - aspectBleedMargin * 2);
  const marginedAspectBoardHeightTarget = Math.max(minBoardHeightBound, boardHeightTarget - aspectBleedMargin * 2);
  return clamp2(marginedAspectBoardWidthTarget / marginedAspectBoardHeightTarget, 0.45, 2.2);
};
var resolveLegacyMenuLayout = (width, height, scale, mazeWidth2, mazeHeight2, surface = "menu", options = {}) => {
  const normalizedScale = clampInteger(scale, 25, 150);
  const isPortrait = height > width;
  const isPlaySurface = surface === "play";
  const isSidePanelPortrait = isPortrait && width < LEGACY_MENU_SIDE_PANEL_WIDTH;
  const isPlayUltraNarrow = isPlaySurface && isPortrait && width < LEGACY_PLAY_ULTRA_NARROW_WIDTH;
  const isUltraNarrow = isSidePanelPortrait || isPlayUltraNarrow;
  const isConstrainedDiagnosticPanel = isPortrait && Math.round(width) === LEGACY_DIAGNOSTIC_PANEL_WIDTH && Math.round(height) === LEGACY_DIAGNOSTIC_PANEL_HEIGHT;
  const usesStackedButtons = isSidePanelPortrait;
  const shouldUseCleanPhoneCadence = isPortrait && !isUltraNarrow && (width <= LEGACY_PHONE_CLEAN_ZOOM_WIDTH || options.browserMobileParity === true);
  const safeAreaTop = Math.max(0, Math.round(options.safeArea?.top ?? 0));
  const safeAreaRight = Math.max(0, Math.round(options.safeArea?.right ?? 0));
  const safeAreaBottom = Math.max(0, Math.round(options.safeArea?.bottom ?? 0));
  const safeAreaLeft = Math.max(0, Math.round(options.safeArea?.left ?? 0));
  const minimumMenuActionHeight = isConstrainedDiagnosticPanel ? 42 : isPortrait ? LEGACY_UI_MIN_TOUCH_TARGET : 58;
  const buttonHeight = Math.round(clamp2(
    height * (isPortrait ? 0.05 : 0.066),
    minimumMenuActionHeight,
    isPortrait ? 62 : 78
  ));
  const stackGap = Math.round(clamp2(height * 0.02, 7, 12));
  const laneGap = isUltraNarrow ? 4 : 8;
  const menuTopReserve = isUltraNarrow ? 6 : Math.round(clamp2(height * 0.02, 16, 20));
  const menuTopHudReserve = !isPlaySurface ? Math.round(clamp2(height * 0.072, isUltraNarrow ? 44 : LEGACY_MENU_TOP_HUD_MIN, LEGACY_MENU_TOP_HUD_MAX)) : 0;
  let menuTitleFitsInHeader = false;
  let menuHeaderTitleCenterX = width / 2;
  let menuHeaderTitleCenterY = 0;
  let menuInlineTitleFontSize = resolveLegacyMenuTitleFontSize(menuTopHudReserve);
  let menuTitleSqueezed = false;
  let headerIconScale = 1;
  if (!isPlaySurface && menuTopHudReserve > 0) {
    const inlineTitlePreferredFontSize = resolveLegacyMenuTitleFontSize(menuTopHudReserve);
    const inlineTitleMinFontSize = 13;
    const inlineTitlePadding = 8;
    for (let candidateFontSize = inlineTitlePreferredFontSize; candidateFontSize >= inlineTitleMinFontSize; candidateFontSize -= 1) {
      const candidateIconScale = clamp2(
        candidateFontSize / Math.max(1, inlineTitlePreferredFontSize),
        0.78,
        1
      );
      const leadingHeaderFrame = resolveLegacyHeaderControlFrame({
        height,
        hudHeight: menuTopHudReserve,
        hudTop: safeAreaTop,
        placement: "leading",
        safeArea: { left: safeAreaLeft, right: safeAreaRight },
        sizeScale: candidateIconScale,
        width
      });
      const trailingHeaderFrame = resolveLegacyHeaderControlFrame({
        height,
        hudHeight: menuTopHudReserve,
        hudTop: safeAreaTop,
        placement: "trailing",
        safeArea: { left: safeAreaLeft, right: safeAreaRight },
        sizeScale: candidateIconScale,
        slot: 1,
        width
      });
      const inlineTitleWidth = resolveLegacyMenuTitleFootprintWidth(candidateFontSize);
      const centeredTitleLeft = (width - inlineTitleWidth) / 2;
      const centeredTitleRight = (width + inlineTitleWidth) / 2;
      const leadingOccupiedRight = leadingHeaderFrame.right;
      if (centeredTitleLeft < leadingOccupiedRight + inlineTitlePadding || centeredTitleRight > trailingHeaderFrame.left - inlineTitlePadding) {
        continue;
      }
      menuTitleFitsInHeader = true;
      menuInlineTitleFontSize = candidateFontSize;
      menuTitleSqueezed = candidateFontSize < inlineTitlePreferredFontSize;
      headerIconScale = Math.round(candidateIconScale * 100) / 100;
      menuHeaderTitleCenterX = width / 2;
      menuHeaderTitleCenterY = Math.round(leadingHeaderFrame.centerY);
      break;
    }
  }
  const menuTitleReserve = isUltraNarrow ? 32 : Math.round(clamp2(Math.min(height * 0.055, width * 0.11), 34, 56));
  const dockBottomMargin = (isUltraNarrow ? 10 : 20) + safeAreaBottom;
  const playTopHudReserve = (isPlaySurface && isPortrait ? Math.round(clamp2(height * 0.072, LEGACY_PLAY_TOP_HUD_MIN, LEGACY_PLAY_TOP_HUD_MAX)) : 56) + safeAreaTop;
  const playControlReserve = isPlaySurface ? options.useFloatingTouchControls === true ? safeAreaBottom + (isUltraNarrow ? 2 : 4) : Math.round(clamp2(width * 0.52, isUltraNarrow ? 160 : 188, 230)) : 0;
  const menuStackTop = safeAreaTop + menuTopHudReserve + menuTopReserve;
  const menuTitleTop = menuStackTop + laneGap;
  const menuFullBleedTopMargin = safeAreaTop + (isUltraNarrow ? 2 : 4);
  const menuFullBleedBottomMargin = safeAreaBottom + (isUltraNarrow ? 2 : 4);
  const menuBoardTop = menuFullBleedTopMargin;
  const menuBottomReserve = menuFullBleedBottomMargin;
  const menuAvailableBoardHeight = Math.max(60, height - menuBoardTop - menuBottomReserve);
  const playTopBoardMargin = options.useFloatingTouchControls === true ? options.reservePlayHudBand === true && isPortrait ? Math.max(menuFullBleedTopMargin, playTopHudReserve) : menuFullBleedTopMargin : playTopHudReserve + laneGap;
  const playBottomGapCount = options.useFloatingTouchControls === true ? 0 : 2;
  const playVerticalBoardLimit = height - playTopBoardMargin - (playControlReserve + laneGap * playBottomGapCount) - (options.useFloatingTouchControls === true ? 0 : safeAreaBottom);
  const laneBoardLimit = Math.max(96, isPlaySurface ? playVerticalBoardLimit : menuAvailableBoardHeight);
  const baseBoardScale = isPortrait ? 0.92 : 0.62;
  const cleanPhoneWidthScale = shouldUseCleanPhoneCadence ? 0.98 : null;
  const scaleBias = 1 + (normalizedScale - 50) / 500;
  const menuEdgeMargin = isUltraNarrow ? 4 : shouldUseCleanPhoneCadence ? 4 : 8;
  const menuMaxBoardByWidth = Math.max(60, width - menuEdgeMargin * 2 - safeAreaLeft - safeAreaRight);
  const maxBoardWidthBound = isPlaySurface ? options.useFloatingTouchControls === true ? menuMaxBoardByWidth : width * (cleanPhoneWidthScale ?? (isUltraNarrow ? 0.98 : isPortrait ? 0.92 : 0.78)) : menuMaxBoardByWidth;
  const playFullBleedHeightScale = isPortrait ? 0.74 : 0.86;
  const maxBoardHeightBound = isPlaySurface ? options.useFloatingTouchControls === true ? laneBoardLimit : Math.min(height * playFullBleedHeightScale, laneBoardLimit) : laneBoardLimit;
  const minBoardWidthBound = Math.min(maxBoardWidthBound, 300);
  const minBoardHeightBound = Math.min(maxBoardHeightBound, 300);
  const rawBoardWidthBound = isPlaySurface ? options.useFloatingTouchControls === true ? menuMaxBoardByWidth * scaleBias : width * (cleanPhoneWidthScale ?? baseBoardScale) * scaleBias : menuMaxBoardByWidth * scaleBias;
  const rawBoardHeightBound = isPlaySurface ? options.useFloatingTouchControls === true ? laneBoardLimit * scaleBias : Math.min(height * (isPortrait ? 0.64 : 0.84) * scaleBias, laneBoardLimit) : laneBoardLimit * scaleBias;
  const boardWidthTarget = Math.round(clamp2(rawBoardWidthBound, minBoardWidthBound, maxBoardWidthBound));
  const boardHeightTarget = Math.round(clamp2(rawBoardHeightBound, minBoardHeightBound, maxBoardHeightBound));
  const estimatedTileSize = Math.min(
    boardWidthTarget / Math.max(1, mazeWidth2),
    boardHeightTarget / Math.max(1, mazeHeight2)
  );
  const bleedMargin = isPlaySurface ? 0 : Math.max(2, Math.round(estimatedTileSize));
  const marginedBoardWidthTarget = Math.max(minBoardWidthBound, boardWidthTarget - bleedMargin * 2);
  const marginedBoardHeightTarget = Math.max(minBoardHeightBound, boardHeightTarget - bleedMargin * 2);
  const rawTileSizeFromWidth = marginedBoardWidthTarget / Math.max(1, mazeWidth2);
  const rawTileSizeFromHeight = marginedBoardHeightTarget / Math.max(1, mazeHeight2);
  const rawTileSize = Math.min(rawTileSizeFromWidth, rawTileSizeFromHeight);
  const cleanPhoneBoardWidth = Math.max(
    1,
    Math.min(marginedBoardWidthTarget, width - LEGACY_PHONE_CLEAN_OUTER_MARGIN * 2)
  );
  const cleanPhoneInsetPad = LEGACY_PHONE_CLEAN_SAFE_INSET * 2;
  const playHeightInsetPad = isPlaySurface && options.useFloatingTouchControls === true ? cleanPhoneInsetPad : 0;
  const cleanPhoneTileSize = Math.min(
    (cleanPhoneBoardWidth - cleanPhoneInsetPad) / Math.max(1, mazeWidth2),
    (marginedBoardHeightTarget - playHeightInsetPad) / Math.max(1, mazeHeight2)
  );
  const tileSize = isUltraNarrow ? Math.max(3, Number(rawTileSize.toFixed(3))) : shouldUseCleanPhoneCadence ? Math.max(4, Number(cleanPhoneTileSize.toFixed(3))) : Math.max(4, Math.floor(rawTileSize));
  const snappedBoardWidth = shouldUseCleanPhoneCadence ? Math.round(cleanPhoneBoardWidth) : Math.round(tileSize * mazeWidth2 * 1e3) / 1e3;
  const snappedBoardHeight = shouldUseCleanPhoneCadence ? Math.round(tileSize * mazeHeight2 + cleanPhoneInsetPad) : Math.round(tileSize * mazeHeight2 * 1e3) / 1e3;
  const boardLeft = Math.round(safeAreaLeft + (width - safeAreaLeft - safeAreaRight - snappedBoardWidth) / 2);
  const menuBoardZoneTop = menuBoardTop;
  const menuBoardZoneBottom = height - menuBottomReserve;
  const menuBoardZoneHeight = Math.max(0, menuBoardZoneBottom - menuBoardZoneTop);
  const menuBoardCenterOffset = !isPlaySurface ? Math.max(0, (menuBoardZoneHeight - snappedBoardHeight) / 2) : 0;
  const playBoardCenterOffset = isPlaySurface && options.useFloatingTouchControls === true ? Math.max(0, (laneBoardLimit - snappedBoardHeight) / 2) : 0;
  const boardTop = Math.round(
    isPlaySurface ? playTopBoardMargin + playBoardCenterOffset : menuBoardZoneTop + menuBoardCenterOffset
  );
  const menuDockButtonY = height - dockBottomMargin - Math.round(buttonHeight / 2);
  const playRowButtonY = isPortrait ? boardTop + snappedBoardHeight + Math.round(buttonHeight * 0.86) : boardTop + snappedBoardHeight + Math.round(buttonHeight * 0.54);
  const rowButtonY = isPlaySurface ? isPortrait ? Math.round(clamp2(playRowButtonY, boardTop + snappedBoardHeight + 26, height - Math.round(buttonHeight * 0.76))) : Math.round(clamp2(playRowButtonY, boardTop + snappedBoardHeight + 24, height - Math.round(buttonHeight * 0.54))) : menuDockButtonY;
  const buttonWidth = Math.round(clamp2(width * (isPortrait ? 0.29 : 0.118), isUltraNarrow ? 96 : isPortrait ? 118 : 164, isPortrait ? Math.min(132, width - 36) : 238));
  const centerButtonWidth = isPortrait ? buttonWidth : Math.round(clamp2(buttonWidth * 1.14, buttonWidth + 20, 262));
  const centerButtonX = Math.round(width * 0.5);
  const rowButtonGap = Math.round(clamp2(width * (isPortrait ? 0.045 : 0.016), isPortrait ? 14 : 18, isPortrait ? 22 : 34));
  const rowButtonOffset = Math.round(buttonWidth / 2 + rowButtonGap + centerButtonWidth / 2);
  const rowFitsWidth = buttonWidth * 2 + rowButtonGap * 2 + centerButtonWidth <= width - 16;
  const resolvedUsesStackedButtons = usesStackedButtons || !rowFitsWidth;
  const stackHeight = buttonHeight * 2 + stackGap;
  const stackTopMax = height - stackHeight - 18;
  const stackTopMin = Math.min(boardTop + snappedBoardHeight + 12, stackTopMax);
  const stackTop = Math.round(clamp2(
    boardTop + snappedBoardHeight + 18,
    stackTopMin,
    stackTopMax
  ));
  const leftButtonY = resolvedUsesStackedButtons ? stackTop + Math.round(buttonHeight / 2) : rowButtonY;
  const rightButtonY = resolvedUsesStackedButtons ? leftButtonY + buttonHeight + stackGap : rowButtonY;
  const centerButtonY = rowButtonY;
  const titleLaneTop = menuTitleFitsInHeader ? 0 : menuTitleTop;
  const menuPortraitTitleY = menuTitleFitsInHeader ? menuHeaderTitleCenterY : Math.round(titleLaneTop + menuTitleReserve / 2);
  const titleX = menuTitleFitsInHeader ? menuHeaderTitleCenterX : width / 2;
  const actionsLane = isPlaySurface ? null : createLane(menuDockButtonY - Math.round(buttonHeight / 2), buttonHeight);
  const controlsLane = isPlaySurface ? createLane(boardTop + snappedBoardHeight + laneGap, Math.max(0, height - (boardTop + snappedBoardHeight + laneGap))) : null;
  return {
    width,
    height,
    boardLeft,
    boardTop,
    boardWidth: snappedBoardWidth,
    boardHeight: snappedBoardHeight,
    tileSize,
    titleX,
    titleY: Math.round(!isPlaySurface ? menuPortraitTitleY : boardTop),
    titleReserveHeight: isPlaySurface ? Math.round(height * 0.055) : menuTitleFitsInHeader ? menuTitleSqueezed ? Math.round(menuInlineTitleFontSize / 0.68) : menuTopHudReserve : menuTitleReserve,
    headerIconScale,
    headerSafeInset: { left: safeAreaLeft, right: safeAreaRight },
    footerY: height - 18,
    buttonLayout: resolvedUsesStackedButtons ? "stack" : "row",
    buttonY: rowButtonY,
    centerButtonY,
    leftButtonY,
    rightButtonY,
    centerButtonWidth,
    leftButtonX: resolvedUsesStackedButtons ? centerButtonX : centerButtonX - rowButtonOffset,
    centerButtonX,
    rightButtonX: resolvedUsesStackedButtons ? centerButtonX : centerButtonX + rowButtonOffset,
    buttonWidth,
    buttonHeight,
    lanes: {
      actions: actionsLane,
      controls: controlsLane,
      // Lane starts at safeAreaTop (not 0) so resolveLegacyHeaderControlFrame
      // -- which vertically centers header icons within [hudTop,
      // hudTop+hudHeight] -- centers them in the region AFTER the device
      // safe-area inset, not across it. playTopHudReserve already has
      // safeAreaTop folded into its total size (see its own definition
      // above), so subtracting it back out of the height here keeps this
      // lane's bottom edge identical to before; only the top/height split
      // changes. Previously both branches started at 0, which meant a
      // notched/pilled device only pushed the settings cog and level badge
      // down by half of the safe-area inset instead of the full amount,
      // even though the title (a separate, already-correct calculation)
      // pushed down fully -- see the leadingHeaderFrame/trailingHeaderFrame
      // calls above, which pass hudTop: safeAreaTop for the same reason.
      hud: isPlaySurface ? createLane(safeAreaTop, Math.max(0, playTopHudReserve - safeAreaTop)) : menuTopHudReserve > 0 ? createLane(safeAreaTop, menuTopHudReserve) : null,
      maze: createLane(boardTop, snappedBoardHeight),
      title: isPlaySurface || menuTitleFitsInHeader ? null : createLane(titleLaneTop, menuTitleReserve)
    }
  };
};

// src/legacy-runtime/legacyBoardPlan.ts
var clampAspect = (value) => Math.min(2.2, Math.max(0.45, value));
var planLegacyBoard = (viewport, scale, surface = "menu", boardScaleSetting = 50, minGridAxis) => {
  const layoutOptions = {
    browserMobileParity: viewport.browserMobileParity ?? false,
    knownCellScale: scale,
    menuActionMode: "guest",
    safeArea: viewport.safeArea,
    useFloatingTouchControls: true
  };
  const seedAspect = resolveLegacyMenuBoardAspectRatio(viewport.width, viewport.height, boardScaleSetting, surface, layoutOptions);
  const seedDims = resolveLegacyBoardDimensions(scale, seedAspect);
  const seedLayout = resolveLegacyMenuLayout(viewport.width, viewport.height, boardScaleSetting, seedDims.width, seedDims.height, surface, layoutOptions);
  const aspectRatio = seedLayout.boardWidth > 0 && seedLayout.boardHeight > 0 ? clampAspect(seedLayout.boardWidth / seedLayout.boardHeight) : seedAspect;
  const requested = resolveLegacyBoardDimensions(scale, aspectRatio);
  const dims = { width: normalizeGridDimension(requested.width, minGridAxis), height: normalizeGridDimension(requested.height, minGridAxis) };
  const layout = resolveLegacyMenuLayout(viewport.width, viewport.height, boardScaleSetting, dims.width, dims.height, surface, layoutOptions);
  return { scale, aspectRatio, width: dims.width, height: dims.height, tileSize: layout.tileSize };
};
var floorCeilingCache = /* @__PURE__ */ new Map();
var resolveFloorCeiling = (viewport, surface, step, minScale, rule) => {
  const spec = resolveLegacyBoardSizeRuleSpec(rule);
  const key = [
    rule,
    viewport.width,
    viewport.height,
    viewport.safeArea?.top ?? 0,
    viewport.safeArea?.bottom ?? 0,
    viewport.safeArea?.left ?? 0,
    viewport.safeArea?.right ?? 0,
    viewport.browserMobileParity ? 1 : 0,
    surface,
    step,
    minScale
  ].join(":");
  const cached = floorCeilingCache.get(key);
  if (cached !== void 0) {
    return cached;
  }
  const fits = (scale) => planLegacyBoard(viewport, scale, surface, 50, spec.minGridAxis).tileSize >= spec.minTilePx;
  const at2 = (index2) => Math.round((spec.baseScale + index2 * step) * 1e4) / 1e4;
  let ceiling;
  if (fits(spec.baseScale)) {
    let index2 = 0;
    while (at2(index2 + 1) <= spec.maxScale && fits(at2(index2 + 1))) {
      index2 += 1;
    }
    ceiling = at2(index2 + 1) <= spec.maxScale ? at2(index2) : Number.POSITIVE_INFINITY;
  } else {
    let index2 = 0;
    while (at2(index2) > minScale && !fits(at2(index2))) {
      index2 -= 1;
    }
    ceiling = Math.max(minScale, at2(index2));
  }
  if (floorCeilingCache.size >= 256) {
    floorCeilingCache.clear();
  }
  floorCeilingCache.set(key, ceiling);
  return ceiling;
};
var resolveLegacyBoardFloorScale = (viewport, desiredScale, surface, step, minScale = 25, rule = 1) => {
  if (rule === 3 && desiredScale <= LEGACY_BOARD_SIZE_RULE2_CAP_SCALE) {
    return resolveLegacyBoardFloorScale(viewport, desiredScale, surface, step, minScale, 2);
  }
  const spec = resolveLegacyBoardSizeRuleSpec(rule);
  const ceiling = resolveFloorCeiling(viewport, surface, step, minScale, rule);
  if (desiredScale >= ceiling) {
    return Math.max(minScale, ceiling);
  }
  if (!Number.isFinite(ceiling)) {
    return Math.max(minScale, desiredScale);
  }
  if (rule === 3 && desiredScale <= ceiling - step && planLegacyBoard(viewport, desiredScale, surface, 50, spec.minGridAxis).tileSize >= spec.minTilePx) {
    return Math.max(minScale, desiredScale);
  }
  let index2 = Math.floor((desiredScale - spec.baseScale) / step + 1e-9);
  const scaleAt = (i) => Math.round((spec.baseScale + i * step) * 1e4) / 1e4;
  while (scaleAt(index2) > minScale && planLegacyBoard(viewport, scaleAt(index2), surface, 50, spec.minGridAxis).tileSize < spec.minTilePx) {
    index2 -= 1;
  }
  return Math.max(minScale, scaleAt(index2));
};

// src/legacy-runtime/stampedMemo.ts
var createStampedMemo = (compute, stamp) => {
  const entries = /* @__PURE__ */ new WeakMap();
  let computeCount = 0;
  return {
    resolve(key, arg) {
      const nextStamp = stamp(key, arg);
      const hit = entries.get(key);
      if (hit && hit.stamp.length === nextStamp.length && hit.stamp.every((value2, index2) => value2 === nextStamp[index2])) {
        return { ...hit.value };
      }
      const value = compute(key, arg);
      computeCount += 1;
      entries.set(key, { stamp: nextStamp, value });
      return { ...value };
    },
    get computeCount() {
      return computeCount;
    }
  };
};

// src/brand/mazerIconQualityTarget.ts
var MAZER_ICON_QUALITY_TARGET_VERSION = "mazer-icon-quality-target-v4";
var MAZER_ICON_CACHE_VERSION = "mazer-site-icon-v2";
var MAZER_ICON_SOURCE_SHA256 = "a63351ddd82d63c74203ecdc1bed97cabc1763e8f8a901dbd3c26fa82ee26e9b";
var MAZER_ICON_QUALITY_TARGET = Object.freeze({
  version: MAZER_ICON_QUALITY_TARGET_VERSION,
  cacheVersion: MAZER_ICON_CACHE_VERSION,
  materialVersion: "mazer-precision-arcade-material-v2",
  // Zac's logo (2026-12-29), committed unretouched; the 1024 master is a pinned lanczos3 resize of it.
  sourceLogo: Object.freeze({
    repositoryPath: "src/brand/source-art/mazer-logo-original-1254.png",
    width: 1254,
    height: 1254,
    bytes: 2373039,
    sha256: "1d2d0d2e5a2366856920cc2ea1098a30c65d2db87a1298a3bd2ff13f0a7ece79"
  }),
  sourceMaster: Object.freeze({
    repositoryPath: "src/brand/source-art/mazer-app-icon-master.png",
    width: 1024,
    height: 1024,
    bytes: 1464030,
    sha256: MAZER_ICON_SOURCE_SHA256
  }),
  generator: Object.freeze({
    repositoryPath: "scripts/brand/generate-mazer-icons.mjs",
    command: "npm run brand:icons",
    checkCommand: "npm run brand:icons:check",
    implementation: "sharp-lanczos3-logo-1254-master-1024-png-ico-v3"
  }),
  canonicalAsset: Object.freeze({
    repositoryPath: "public/icons/mazer-app-icon.png",
    publicUrl: `/icons/mazer-app-icon.png?v=${MAZER_ICON_CACHE_VERSION}`,
    width: 1024,
    height: 1024,
    bytes: 1464030,
    sha256: MAZER_ICON_SOURCE_SHA256,
    derivation: "byte-identical-copy"
  }),
  deliveryAssets: Object.freeze([
    Object.freeze({
      role: "browser-default-favicon",
      repositoryPath: "public/favicon.ico",
      publicUrl: `/favicon.ico?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: "16x16 32x32 48x48",
      sha256: "6c101aa5b6999dfb91a64b34bae391f03707090ec82b0f6dae5ff47883f3e539",
      derivation: "glyph-cropped-rounded-lanczos3-png-ico"
    }),
    Object.freeze({
      role: "windows-shortcut",
      repositoryPath: "public/icons/mazer-app-icon.ico",
      publicUrl: `/icons/mazer-app-icon.ico?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: "16x16 32x32 48x48",
      sha256: "6c101aa5b6999dfb91a64b34bae391f03707090ec82b0f6dae5ff47883f3e539",
      derivation: "glyph-cropped-rounded-lanczos3-png-ico"
    }),
    Object.freeze({
      role: "apple-touch",
      repositoryPath: "public/icons/apple-touch-icon.png",
      publicUrl: `/icons/apple-touch-icon.png?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: "180x180",
      sha256: "99f2b463d352c7584337952e1e1485919ae1d78404c3eefe3a914811a6fa25c9",
      derivation: "lanczos3-resize"
    }),
    Object.freeze({
      role: "pwa-standard",
      repositoryPath: "public/icons/icon-192.png",
      publicUrl: `/icons/icon-192.png?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: "192x192",
      sha256: "45de9e073578c147cef476f56b5f4024df78f8a94d7c006f0b62155b839a77b9",
      derivation: "lanczos3-resize"
    }),
    Object.freeze({
      role: "pwa-standard",
      repositoryPath: "public/icons/icon-512.png",
      publicUrl: `/icons/icon-512.png?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: "512x512",
      sha256: "0546514302f902adce45cf1736fbba2cdbe570b4def5eae8b560a5e7cdbcbdac",
      derivation: "lanczos3-resize"
    }),
    Object.freeze({
      role: "pwa-maskable",
      repositoryPath: "public/icons/icon-192-maskable.png",
      publicUrl: `/icons/icon-192-maskable.png?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: "192x192",
      sha256: "eae38fe43b39e20cdac10d613b34d2eb7d8bd8496901f45967efbc8cfea3d4a3",
      derivation: "lanczos3-resize-bright-art-in-safe-circle-edge-colour-padding"
    }),
    Object.freeze({
      role: "pwa-maskable",
      repositoryPath: "public/icons/icon-512-maskable.png",
      publicUrl: `/icons/icon-512-maskable.png?v=${MAZER_ICON_CACHE_VERSION}`,
      sizes: "512x512",
      sha256: "37cc18531d5f52a9efb8d0dad36130f34d4a1843812e71803f8ad1bad58e5bef",
      derivation: "lanczos3-resize-bright-art-in-safe-circle-edge-colour-padding"
    })
  ]),
  maskablePolicy: Object.freeze({
    background: "#000001",
    brightArtMinChannel: 80,
    guaranteedSafeCircleDiameterRatio: 0.8,
    completeVisibleArtFitsSafeCircle: true
  }),
  intentionalConsumers: Object.freeze([
    "browser-favicon",
    "pwa-install-metadata",
    "apple-touch",
    "windows-shortcut",
    "watch-pass-browser-metadata",
    "social-preview-app-image-composition",
    "boot-loader-inline-icon",
    "ios-launch-art",
    "workbox-precache"
  ]),
  supersededEvidence: Object.freeze([
    // The pre-logo site icon (FawxzzyWeb public/apps/mazer/icon.png before 2026-12-29); retired, see tests/brand.
    Object.freeze({
      path: "src/brand/source-art/mazer-app-icon-master.png@pre-2026-12-29",
      sha256: "91764e546b8c1488b3d48baeda927ae18600b088178e190244fb9d8ce35e2440",
      authoritative: false
    }),
    Object.freeze({
      path: "data/atlas/brand/mazer/mazer-app-icon-2026-07-09-source.png",
      sha256: "55677db4dff3896979d3e00e1b9ebcb85fd9fc04f106d5a67701cee61ea467d1",
      authoritative: false
    }),
    Object.freeze({
      path: "data/atlas/ui-visual-proof/mazer/app-icon-2026-07-09/reference.png",
      sha256: "55677db4dff3896979d3e00e1b9ebcb85fd9fc04f106d5a67701cee61ea467d1",
      authoritative: false
    })
  ]),
  visualRules: Object.freeze([
    "site-app-image-is-the-only-master",
    "logo-is-the-source-unretouched",
    "high-quality-lanczos3-downsampling",
    "maskable-safe-zone-padding",
    "no-competing-authoritative-artwork"
  ])
});

// src/render/cyberArcadeMaterial.ts
var CYBER_ARCADE_ICON_TARGET = MAZER_ICON_QUALITY_TARGET.canonicalAsset.repositoryPath;
var color = phaserMaterialAliases;
var cyberArcadeMaterial = Object.freeze({
  substrate: Object.freeze({
    field: color["bg.canvas"],
    fieldRaised: color["bg.shell"],
    panel: color["bg.panel"],
    panelRaised: color["bg.elevated"],
    panelActive: color["bg.elevated"],
    playerPanel: color["bg.shell"],
    playerPanelActive: color["bg.elevated"],
    shadow: color["bg.canvas"]
  }),
  rail: Object.freeze({
    edge: color["line.subtle"],
    muted: color["text.muted"],
    mint: color["brand.mint"],
    cyan: color["semantic.info"],
    white: color["text.primary"]
  }),
  path: Object.freeze({
    core: color["world.pathCore"],
    edge: color["line.normal"]
  }),
  signal: Object.freeze({
    player: color["semantic.energy"],
    playerAccent: color["brand.mint"],
    playerHalo: color["line.active"],
    start: color["semantic.reward"],
    startEdge: color["semantic.reward"],
    goal: color["semantic.danger"],
    goalEdge: color["semantic.danger"],
    warning: color["semantic.reward"],
    warningEdge: color["semantic.danger"],
    memory: color["semantic.info"],
    violet: color["semantic.anomaly"]
  }),
  shine: Object.freeze({
    core: color["text.primary"],
    edge: color["world.pathCore"]
  }),
  typography: Object.freeze({
    metrics: designTokens.fonts.metrics,
    title: designTokens.fonts.title,
    ui: designTokens.fonts.ui
  }),
  controls: Object.freeze({
    minimumTouchTarget: designTokens.touchTargetMinPx,
    panelRadius: designTokens.radiusPx.panel,
    preferredTouchTarget: designTokens.preferredTouchTargetPx,
    radius: designTokens.radiusPx.control,
    sheetRadius: designTokens.radiusPx.sheet
  }),
  motion: Object.freeze({
    panelMs: designTokens.motionMs.panel,
    pressMs: designTokens.motionMs.press
  }),
  geometry: Object.freeze({
    fillAlignment: "integer-logical-pixels",
    strokeAlignment: "half-pixel-centered",
    backingScale: "dpr-aware-capped-2"
  })
});
var CYBER_ARCADE_MATERIAL_SURFACE_ROLES = Object.freeze([
  "background",
  "maze",
  "path",
  "trail",
  "player",
  "title",
  "border",
  "button",
  "compass",
  "overlay"
]);

// src/render/motionScale.ts
var motion = designTokens.motion;
var MOTION_DURATION_MS = Object.freeze({ ...motion.durationMs });
var MOTION_UI_MS = Object.freeze({ ...designTokens.motionMs });
var MOTION_LOOP_MS = Object.freeze({ ...motion.loopMs });
var MOTION_STAGGER_BEAM_TOTAL_MS = motion.staggerMs.beamTotal;
var MOTION_REDUCED_MS = Object.freeze({
  crossfade: motion.reducedMotionMs.crossfade,
  teleportFadeEdge: motion.reducedMotionMs.teleportFadeEdge
});
var MOTION_DURATION_STEPS_MS = Object.freeze(
  Object.values(MOTION_DURATION_MS).sort((a, b) => a - b)
);

// src/render/trailPalette.ts
var PLAYER_COLOR = cyberArcadeMaterial.signal.player;
var IRIDESCENT_TRAIL_CORE_STOPS = Object.freeze([
  1105151,
  // neon cyan
  3715327,
  // electric azure
  6067967,
  // laser blue
  8812799,
  // electric indigo
  12082431,
  // neon violet
  14436080,
  // hot magenta
  15748300,
  // neon pink
  16732058,
  // rose
  16738916,
  // coral
  16747055,
  // neon orange
  16754736,
  // amber
  15003196
  // lemon yellow
]);
var IRIDESCENT_TRAIL_GLOW_STOPS = Object.freeze([
  45784,
  1868512,
  3106528,
  4865240,
  8003544,
  11541688,
  12589214,
  13376626,
  13384252,
  13392400,
  13400596,
  11057176
]);
var IRIDESCENT_TRAIL_SWEEP_PERIOD_MS = MOTION_LOOP_MS.drift * 3;

// src/legacy-runtime/legacyIridescentMaterial.ts
var LEGACY_IRIDESCENT_PATH_CORE_CONTRAST_COLOR = cyberArcadeMaterial.path.core;
var LEGACY_IRIDESCENT_GREEN_ANCHOR = cyberArcadeMaterial.signal.player;
var LEGACY_TRAIL_SHINE_COLOR = cyberArcadeMaterial.shine.core;
var LEGACY_TRAIL_SHINE_EDGE_COLOR = cyberArcadeMaterial.shine.edge;

// src/legacy-runtime/legacyProgression.ts
var LEGACY_PROGRESSION_MIN_COMPLEXITY = 8;
var LEGACY_PROGRESSION_MAX_COMPLEXITY = 400;
var LEGACY_PROGRESSION_BASE_TARGET_COMPLEXITY = 24;
var LEGACY_PROGRESSION_PLAYER_BASE_TARGET_COMPLEXITY = LEGACY_PROGRESSION_MIN_COMPLEXITY;
var LEGACY_PROGRESSION_AI_BASE_TARGET_COMPLEXITY = LEGACY_PROGRESSION_MIN_COMPLEXITY;
var LEGACY_PROGRESSION_AI_BASELINE_VERSION = 3;
var LEGACY_PROGRESSION_PLAYER_BASELINE_VERSION = 5;
var LEGACY_PROGRESSION_PLAYER_BASELINE_V5_PROVENANCE_STRUGGLE_CYCLES = Number.MAX_SAFE_INTEGER;
var LEGACY_PROGRESSION_COMPLETION_DIFFICULTY_STEP = 4;
var LEGACY_PROGRESSION_SIGNAL_WINDOW_LIMIT = 6;
var LEGACY_PROGRESSION_MENU_MIN_TILE_PX = 5.35;
var LEGACY_PROGRESSION_PHONE_MENU_TARGET_TILE_PX = 8;
var LEGACY_PROGRESSION_PLAY_MIN_TILE_PX = 5.25;
var LEGACY_PROGRESSION_RENDER_SAFE_INSET_RATIO = 0.018;
var LEGACY_PROGRESSION_RENDER_SAFE_INSET_MIN = 4;
var LEGACY_PROGRESSION_RENDER_SAFE_INSET_MAX = 7;
var LEGACY_PROGRESSION_PHONE_MENU_MAX_WIDTH = 430;
var resolveLegacyBoardSizeRuleForSurface = (surface) => surface === "play" ? LEGACY_BOARD_SIZE_RULE_LATEST : 1;
var LEGACY_PROGRESS_PLAYER_CORE_COLOR = legacyPhaserAliases["player.core"];
var LEGACY_PROGRESS_PLAYER_HALO_COLOR = legacyPhaserAliases["player.halo"];
var LEGACY_PROGRESS_PLAYER_CORE_HEX = designTokens.legacy.color["player.core"].toLowerCase();
var LEGACY_PROGRESS_COLOR_TIERS = [
  {
    badgeColor: LEGACY_PROGRESS_PLAYER_CORE_HEX,
    playerCoreColor: LEGACY_PROGRESS_PLAYER_CORE_COLOR,
    playerHaloColor: LEGACY_PROGRESS_PLAYER_HALO_COLOR,
    rankColor: LEGACY_PROGRESS_PLAYER_CORE_COLOR,
    trailColor: LEGACY_PROGRESS_PLAYER_CORE_COLOR,
    trailPulseColor: LEGACY_TRAIL_SHINE_COLOR,
    trailPulseEdgeColor: LEGACY_TRAIL_SHINE_EDGE_COLOR
  },
  {
    badgeColor: "#59fff0",
    playerCoreColor: LEGACY_PROGRESS_PLAYER_CORE_COLOR,
    playerHaloColor: LEGACY_PROGRESS_PLAYER_HALO_COLOR,
    rankColor: 5898224,
    trailColor: LEGACY_PROGRESS_PLAYER_CORE_COLOR,
    trailPulseColor: LEGACY_TRAIL_SHINE_COLOR,
    trailPulseEdgeColor: LEGACY_TRAIL_SHINE_EDGE_COLOR
  },
  {
    badgeColor: "#7da8ff",
    playerCoreColor: LEGACY_PROGRESS_PLAYER_CORE_COLOR,
    playerHaloColor: LEGACY_PROGRESS_PLAYER_HALO_COLOR,
    rankColor: 8235263,
    trailColor: LEGACY_PROGRESS_PLAYER_CORE_COLOR,
    trailPulseColor: LEGACY_TRAIL_SHINE_COLOR,
    trailPulseEdgeColor: LEGACY_TRAIL_SHINE_EDGE_COLOR
  },
  {
    badgeColor: "#fff05a",
    playerCoreColor: LEGACY_PROGRESS_PLAYER_CORE_COLOR,
    playerHaloColor: LEGACY_PROGRESS_PLAYER_HALO_COLOR,
    rankColor: 16773210,
    trailColor: LEGACY_PROGRESS_PLAYER_CORE_COLOR,
    trailPulseColor: LEGACY_TRAIL_SHINE_COLOR,
    trailPulseEdgeColor: LEGACY_TRAIL_SHINE_EDGE_COLOR
  },
  {
    badgeColor: "#ff61c7",
    playerCoreColor: LEGACY_PROGRESS_PLAYER_CORE_COLOR,
    playerHaloColor: LEGACY_PROGRESS_PLAYER_HALO_COLOR,
    rankColor: 16736711,
    trailColor: LEGACY_PROGRESS_PLAYER_CORE_COLOR,
    trailPulseColor: LEGACY_TRAIL_SHINE_COLOR,
    trailPulseEdgeColor: LEGACY_TRAIL_SHINE_EDGE_COLOR
  },
  {
    badgeColor: "#ffd36a",
    playerCoreColor: LEGACY_PROGRESS_PLAYER_CORE_COLOR,
    playerHaloColor: LEGACY_PROGRESS_PLAYER_HALO_COLOR,
    rankColor: 16765802,
    trailColor: LEGACY_PROGRESS_PLAYER_CORE_COLOR,
    trailPulseColor: LEGACY_TRAIL_SHINE_COLOR,
    trailPulseEdgeColor: LEGACY_TRAIL_SHINE_EDGE_COLOR
  }
];
var LEGACY_PROGRESSION_ORDINAL_PATTERN = /^(0|[1-9]\d*)$/;
var parseLegacyProgressionOrdinal = (value) => {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return BigInt(value);
  }
  if (typeof value === "string" && LEGACY_PROGRESSION_ORDINAL_PATTERN.test(value)) {
    return BigInt(value);
  }
  return null;
};
var normalizeLegacyProgressionOrdinal = (value, fallback = "0") => (parseLegacyProgressionOrdinal(value) ?? parseLegacyProgressionOrdinal(fallback) ?? 0n).toString();
var normalizeLegacyPositiveProgressionOrdinal = (value, fallback = "1") => {
  const normalized = parseLegacyProgressionOrdinal(value);
  if (normalized !== null && normalized >= 1n) {
    return normalized.toString();
  }
  const normalizedFallback = parseLegacyProgressionOrdinal(fallback);
  return normalizedFallback !== null && normalizedFallback >= 1n ? normalizedFallback.toString() : "1";
};
var compareLegacyProgressionOrdinals = (left, right) => {
  const leftValue = BigInt(normalizeLegacyProgressionOrdinal(left));
  const rightValue = BigInt(normalizeLegacyProgressionOrdinal(right));
  return leftValue === rightValue ? 0 : leftValue > rightValue ? 1 : -1;
};
var incrementLegacyProgressionOrdinal = (value) => (BigInt(normalizeLegacyProgressionOrdinal(value)) + 1n).toString();
var resolveLegacyProgressionOrdinalModulo = (value, modulus) => {
  if (!Number.isSafeInteger(modulus) || modulus <= 0) {
    throw new Error(`Progression ordinal modulus must be a positive safe integer, got ${modulus}`);
  }
  return Number(BigInt(normalizeLegacyProgressionOrdinal(value)) % BigInt(modulus));
};
var copyTrack = (track) => ({
  ...track,
  recentSignals: [...track.recentSignals]
});
var roundNumber = (value, precision = 3) => {
  const scale = 10 ** precision;
  return Math.round(value * scale) / scale;
};
var countWalkableTiles = (maze) => maze.grid.reduce(
  (total, row) => total + row.filter(Boolean).length,
  0
);
var isLegacyProgressionWalkable = (maze, x, y) => maze.grid[y]?.[x] === true;
var resolveLegacyProgressionWrappedContinuityMetrics = (maze) => {
  const wrappedPairs = /* @__PURE__ */ new Set();
  let choicePressure = 0;
  const maxX = maze.width - 1;
  const maxY = maze.height - 1;
  for (let row = 0; row < maze.height; row += 1) {
    if (isLegacyProgressionWalkable(maze, 0, row) && isLegacyProgressionWalkable(maze, maxX, row)) {
      wrappedPairs.add(`h:${row}`);
      const leftChoices = Math.max(0, collectLegacyProgressionWalkableNeighbors(maze, 0, row).length - 1);
      const rightChoices = Math.max(0, collectLegacyProgressionWalkableNeighbors(maze, maxX, row).length - 1);
      choicePressure += Math.min(4, leftChoices + rightChoices);
    }
  }
  for (let column = 0; column < maze.width; column += 1) {
    if (isLegacyProgressionWalkable(maze, column, 0) && isLegacyProgressionWalkable(maze, column, maxY)) {
      wrappedPairs.add(`v:${column}`);
      const topChoices = Math.max(0, collectLegacyProgressionWalkableNeighbors(maze, column, 0).length - 1);
      const bottomChoices = Math.max(0, collectLegacyProgressionWalkableNeighbors(maze, column, maxY).length - 1);
      choicePressure += Math.min(4, topChoices + bottomChoices);
    }
  }
  return {
    choicePressure,
    count: wrappedPairs.size
  };
};
var collectLegacyProgressionWalkableNeighbors = (maze, x, y) => {
  const maxX = maze.width - 1;
  const maxY = maze.height - 1;
  return [
    { x: x - 1 < 0 ? maxX : x - 1, y },
    { x: x + 1 > maxX ? 0 : x + 1, y },
    { x, y: y - 1 < 0 ? maxY : y - 1 },
    { x, y: y + 1 > maxY ? 0 : y + 1 }
  ].filter((point) => isLegacyProgressionWalkable(maze, point.x, point.y));
};
var distanceToLegacyGoal = (maze, point) => {
  const dx = Math.min(
    Math.abs(point.x - maze.goal.x),
    maze.width - Math.abs(point.x - maze.goal.x)
  );
  const dy = Math.min(
    Math.abs(point.y - maze.goal.y),
    maze.height - Math.abs(point.y - maze.goal.y)
  );
  return Math.sqrt(dx ** 2 + dy ** 2);
};
var resolveLegacyProgressionTopologyMetrics = (maze) => {
  let deadEndCount = 0;
  let isolatedGapCount = 0;
  let splitCount = 0;
  let weightedDeadEndPressure = 0;
  let weightedSplitPressure = 0;
  const linearSize = (maze.width + maze.height) / 2;
  const maxGoalDistance = Math.max(1, Math.sqrt(2) * linearSize);
  for (let y = 0; y < maze.height; y += 1) {
    for (let x = 0; x < maze.width; x += 1) {
      const neighbors = collectLegacyProgressionWalkableNeighbors(maze, x, y);
      const neighborCount = neighbors.length;
      if (isLegacyProgressionWalkable(maze, x, y)) {
        if (neighborCount <= 1) {
          deadEndCount += 1;
          const goalProximity = 1 - Math.min(1, distanceToLegacyGoal(maze, { x, y }) / maxGoalDistance);
          weightedDeadEndPressure += 0.35 + goalProximity * 0.9;
        }
        if (neighborCount >= 3) {
          splitCount += 1;
          const currentDistance = distanceToLegacyGoal(maze, { x, y });
          const plausibleChoiceCount = neighbors.filter((neighbor) => distanceToLegacyGoal(maze, neighbor) <= currentDistance + Math.max(2, linearSize * 0.08)).length;
          weightedSplitPressure += 0.5 + (neighborCount - 2) * 0.28 + plausibleChoiceCount * 0.22;
        }
        continue;
      }
      const isInterior = x > 0 && y > 0 && x < maze.width - 1 && y < maze.height - 1;
      if (isInterior && neighborCount >= 3) {
        isolatedGapCount += 1;
      }
    }
  }
  return {
    deadEndCount,
    isolatedGapCount,
    splitCount,
    weightedDeadEndPressure,
    weightedSplitPressure
  };
};
var resolveLegacyProgressionRank = (targetComplexity) => {
  if (targetComplexity >= 125) {
    return "S";
  }
  if (targetComplexity >= 96) {
    return "A";
  }
  if (targetComplexity >= 70) {
    return "B";
  }
  if (targetComplexity >= 46) {
    return "C";
  }
  if (targetComplexity >= 28) {
    return "D";
  }
  return "E";
};
var resolveLegacyProgressionLevel = (targetComplexity) => clampInteger(Math.floor((targetComplexity - LEGACY_PROGRESSION_MIN_COMPLEXITY) / 4) + 1, 1, 99);
var resolveGeometryBudgetLevel = (trackOrTargetComplexity) => {
  const targetComplexity = typeof trackOrTargetComplexity === "number" ? trackOrTargetComplexity : trackOrTargetComplexity.targetComplexity;
  let level = resolveLegacyProgressionLevel(targetComplexity);
  if (typeof trackOrTargetComplexity !== "number") {
    const ordinal = Number(trackOrTargetComplexity.level);
    if (Number.isFinite(ordinal) && ordinal > level) {
      level = Math.min(LAST_BUDGET_LEVEL, Math.trunc(ordinal));
    }
  }
  if (level < 2) {
    return null;
  }
  return Math.min(level, LAST_BUDGET_LEVEL);
};
var resolveWrapLadderLevel = (trackOrTargetComplexity) => {
  const targetComplexity = typeof trackOrTargetComplexity === "number" ? trackOrTargetComplexity : trackOrTargetComplexity.targetComplexity;
  let level = resolveLegacyProgressionLevel(targetComplexity);
  if (typeof trackOrTargetComplexity !== "number") {
    const ordinal = Number(trackOrTargetComplexity.level);
    if (Number.isFinite(ordinal) && ordinal > level) {
      level = Math.trunc(ordinal);
    }
  }
  return level < 2 ? 0 : level;
};
var resolveLegacyProgressionDifficultyStep = (targetComplexity) => {
  const difficultyLevel = resolveLegacyProgressionLevel(targetComplexity);
  return clampInteger(Math.floor(difficultyLevel / 2) + 1, 1, 99);
};
var resolveLegacyProgressionDifficultyProfile = (trackOrTargetComplexity) => {
  const targetComplexity = typeof trackOrTargetComplexity === "number" ? trackOrTargetComplexity : trackOrTargetComplexity.targetComplexity;
  const normalizedLevel = resolveLegacyProgressionDifficultyStep(targetComplexity);
  if (normalizedLevel <= 1) {
    return {
      band: "tutorial",
      branchPressure: "minimal",
      deadEndPressure: "minimal",
      expectedEdgeWraps: { horizontal: 0, vertical: 0 },
      fillPressure: "open",
      label: "Level 1 / first clear",
      levelRange: { min: 1, max: 1 },
      shortcutPressure: "off",
      targetScale: 29
    };
  }
  if (normalizedLevel <= 8) {
    const starterDepth = clampInteger(normalizedLevel - 2, 0, 6);
    return {
      band: "starter",
      branchPressure: starterDepth <= 1 ? "minimal" : "light",
      deadEndPressure: starterDepth <= 2 ? "minimal" : "light",
      expectedEdgeWraps: { horizontal: 0, vertical: starterDepth >= 4 ? 1 : 0 },
      fillPressure: "open",
      label: "Starter maze",
      levelRange: { min: 2, max: 8 },
      shortcutPressure: starterDepth <= 2 ? "off" : starterDepth <= 4 ? "rare" : "light",
      targetScale: 29 + Math.min(6, starterDepth + 1)
    };
  }
  if (normalizedLevel <= 18) {
    return {
      band: "explorer",
      branchPressure: "moderate",
      deadEndPressure: "light",
      expectedEdgeWraps: { horizontal: 1, vertical: 1 },
      fillPressure: "balanced",
      label: "Explorer maze",
      levelRange: { min: 9, max: 18 },
      shortcutPressure: "light",
      targetScale: 43
    };
  }
  if (normalizedLevel <= 29) {
    return {
      band: "navigator",
      branchPressure: "moderate",
      deadEndPressure: "moderate",
      expectedEdgeWraps: { horizontal: 1, vertical: 1 },
      fillPressure: "balanced",
      label: "Navigator maze",
      levelRange: { min: 19, max: 29 },
      shortcutPressure: "moderate",
      targetScale: 55
    };
  }
  if (normalizedLevel <= 41) {
    return {
      band: "architect",
      branchPressure: "high",
      deadEndPressure: "high",
      expectedEdgeWraps: { horizontal: 2, vertical: 2 },
      fillPressure: "dense",
      label: "Architect maze",
      levelRange: { min: 30, max: 41 },
      shortcutPressure: "high",
      targetScale: 71
    };
  }
  return {
    band: "mythic",
    branchPressure: "extreme",
    deadEndPressure: "high",
    expectedEdgeWraps: { horizontal: 2, vertical: 2 },
    fillPressure: "maze-dense",
    label: "Mythic maze",
    levelRange: { min: 42, max: 99 },
    shortcutPressure: "extreme",
    targetScale: 96
  };
};
var resolveLegacyMazeGenerationBaseProfileForProgression = (trackOrTargetComplexity) => {
  const profile = resolveLegacyProgressionDifficultyProfile(trackOrTargetComplexity);
  const targetComplexity = typeof trackOrTargetComplexity === "number" ? trackOrTargetComplexity : trackOrTargetComplexity.targetComplexity;
  const geometryBudgetLevel = resolveGeometryBudgetLevel(trackOrTargetComplexity);
  if (geometryBudgetLevel !== null) {
    const ladderLevel = resolveWrapLadderLevel(trackOrTargetComplexity);
    const budgetProfile = resolveGeometryBudgetProfile(geometryBudgetLevel);
    return ladderLevel > geometryBudgetLevel ? { ...budgetProfile, wrapLadderLevel: ladderLevel } : budgetProfile;
  }
  const level = resolveLegacyProgressionDifficultyStep(targetComplexity);
  switch (profile.band) {
    case "tutorial":
      return {
        borderFeederTargetPerSide: 0,
        checkpointCountMultiplier: 0.42,
        checkpointCountOverride: 1,
        maxDeadEndCount: 0,
        // Level 1 is a literal straight corridor: createLegacyMaze bypasses
        // the path builder entirely for this layout (the knobs around this
        // line only matter if the layout is ever removed).
        layout: "corridor",
        minCheckpoints: 1,
        requiredOppositeBorderConnections: { horizontal: false, vertical: false },
        routeQualityReinforcementMultiplier: 0,
        shortcutCountMultiplier: 0,
        straightnessBias: 0.88
      };
    case "starter": {
      const starterDepthInt = clampInteger(level - 2, 0, 6);
      const isSecondOfPair = targetComplexity > 8 && targetComplexity % 8 === 0;
      const starterDepth = starterDepthInt + (isSecondOfPair ? 0.5 : 0);
      const checkpointOverrideTable = [2, 3, 5, 8, 14, 24, 40, 54];
      const maxDeadEndTable = [0, 1, 2, 3, 5, 8, 13, 18];
      const lowIndex = Math.floor(starterDepth);
      const highIndex = Math.min(lowIndex + 1, checkpointOverrideTable.length - 1);
      const interpolationFraction = starterDepth - lowIndex;
      const interpolateTable = (table) => Math.floor(
        table[lowIndex] + (table[highIndex] - table[lowIndex]) * interpolationFraction
      );
      const checkpointCountOverride = interpolateTable(checkpointOverrideTable);
      return {
        borderFeederTargetPerSide: starterDepthInt >= 6 ? 1 : 0,
        // checkpointCountMultiplier is only ever consulted when
        // checkpointCountOverride is null, which never happens inside
        // starter -- kept on the plain integer depth (not the fractional
        // one) since it's inert here either way, and this avoids
        // implying it participates in the fine ramp above.
        checkpointCountMultiplier: 0.44 + starterDepthInt * (0.2 / 6),
        checkpointCountOverride,
        // Same cliff, same fix: this used to run out at depth 4 (value 3)
        // and fall through to null (no cap at all) for depths 5-6 --
        // going from "at most 3 dead ends" to "unlimited" in one step.
        // Extended two more steps instead of uncapping.
        maxDeadEndCount: interpolateTable(maxDeadEndTable),
        minCheckpoints: Math.min(4, checkpointCountOverride ?? 4),
        requiredOppositeBorderConnections: { horizontal: false, vertical: starterDepthInt >= 6 },
        // Deliberately kept on the plain integer depth, NOT the
        // fractional one used for checkpoint/dead-end density above.
        // These two feed shortcut/reinforcement placement, a different
        // mechanism than corridor density -- un-pairing them too pushed
        // one specific level's measured complexity (via the generator's
        // own seed-sensitive shortcut placement, not a deliberate
        // ordering choice) high enough to trip the fixed-seed
        // nondecreasing-curve check between two adjacent early levels.
        // The visible "level 2 and 3 look the same" complaint this whole
        // change targets is about corridor/dead-end density, not
        // shortcut placement, so there's no visual reason to un-pair
        // these too.
        routeQualityReinforcementMultiplier: Math.min(0.35, starterDepthInt * (0.35 / 6)),
        shortcutCountMultiplier: Math.min(0.35, starterDepthInt * (0.35 / 6)),
        straightnessBias: Math.max(0.1, 0.6 - starterDepthInt * 0.08)
      };
    }
    case "explorer":
      return {
        // Bleed-off density stays low and grows slowly across the higher
        // bands too (1/1/2/2 instead of the old 2/2/3/4) -- per-side
        // feeder counts compound with the always-on mandatory
        // opposite-border connection, so even "2 per side" meant a lot of
        // simultaneous bleed-off points on one maze.
        borderFeederTargetPerSide: 1,
        checkpointCountMultiplier: 0.86,
        checkpointCountOverride: null,
        maxDeadEndCount: null,
        minCheckpoints: 4,
        requiredOppositeBorderConnections: { horizontal: true, vertical: true },
        routeQualityReinforcementMultiplier: 0.7,
        shortcutCountMultiplier: 0.62,
        straightnessBias: 0
      };
    case "navigator":
      return {
        borderFeederTargetPerSide: 1,
        checkpointCountMultiplier: 1,
        checkpointCountOverride: null,
        maxDeadEndCount: null,
        minCheckpoints: 4,
        requiredOppositeBorderConnections: { horizontal: true, vertical: true },
        routeQualityReinforcementMultiplier: 1,
        shortcutCountMultiplier: 1,
        straightnessBias: 0
      };
    case "architect":
      return {
        borderFeederTargetPerSide: 2,
        checkpointCountMultiplier: 1.16,
        checkpointCountOverride: null,
        maxDeadEndCount: null,
        minCheckpoints: 4,
        requiredOppositeBorderConnections: { horizontal: true, vertical: true },
        routeQualityReinforcementMultiplier: 1.22,
        shortcutCountMultiplier: 1.28,
        straightnessBias: 0
      };
    case "mythic":
      return {
        borderFeederTargetPerSide: 2,
        checkpointCountMultiplier: 1.32,
        checkpointCountOverride: null,
        maxDeadEndCount: null,
        minCheckpoints: 4,
        requiredOppositeBorderConnections: { horizontal: true, vertical: true },
        routeQualityReinforcementMultiplier: 1.45,
        shortcutCountMultiplier: 1.58,
        straightnessBias: 0
      };
    default:
      return profile.band;
  }
};
var applyLegacyMazeGenerationScaleContext = (profile, scaleContext) => {
  if (scaleContext === void 0 || profile.geometryBudgetLevel !== void 0 || !profile.borderFeederTargetPerSide || profile.borderFeederTargetPerSide <= 0) {
    return profile;
  }
  const deviceScaledFeederTarget = Math.max(
    1,
    Math.round(profile.borderFeederTargetPerSide * (0.5 + 0.5 * scaleContext.fraction))
  );
  return {
    ...profile,
    borderFeederTargetPerSide: deviceScaledFeederTarget
  };
};
var resolveLegacyMazeGenerationProfileForProgression = (trackOrTargetComplexity, scaleContext) => {
  const profile = applyLegacyMazeGenerationScaleContext(
    resolveLegacyMazeGenerationBaseProfileForProgression(trackOrTargetComplexity),
    scaleContext
  );
  if (scaleContext?.sizeRule === void 0 || scaleContext.sizeRule === 1) {
    return profile;
  }
  return { ...profile, minGridAxis: resolveLegacyBoardSizeRuleSpec(scaleContext.sizeRule).minGridAxis, feltScalesWithBoard: true };
};
var resolveLegacyProgressionColorTier = (targetComplexity) => clampInteger(
  Math.floor((resolveLegacyProgressionLevel(targetComplexity) - 1) / 5),
  0,
  LEGACY_PROGRESS_COLOR_TIERS.length - 1
);
var createTrack = (targetComplexity = LEGACY_PROGRESSION_BASE_TARGET_COMPLEXITY) => {
  const normalizedTarget = clampInteger(targetComplexity, LEGACY_PROGRESSION_MIN_COMPLEXITY, LEGACY_PROGRESSION_MAX_COMPLEXITY);
  return {
    bestCompletionTimeMs: null,
    cleanCycles: 0,
    colorTier: resolveLegacyProgressionColorTier(normalizedTarget),
    completedCycles: "0",
    lastCompletedAt: null,
    lastCompletionTimeMs: null,
    lastMazeSeed: null,
    lastReceiptId: null,
    lastSignal: "hold",
    level: String(resolveLegacyProgressionLevel(normalizedTarget)),
    paceScore: 0,
    peakComplexity: normalizedTarget,
    rank: resolveLegacyProgressionRank(normalizedTarget),
    recentSignals: [],
    struggleCycles: 0,
    targetComplexity: normalizedTarget
  };
};
var createPlayerBaselineTrack = () => ({
  ...createTrack(LEGACY_PROGRESSION_PLAYER_BASE_TARGET_COMPLEXITY),
  struggleCycles: LEGACY_PROGRESSION_PLAYER_BASELINE_V5_PROVENANCE_STRUGGLE_CYCLES
});
var createEmptyLegacyProgressionState = () => ({
  version: 1,
  aiRunnerBaselineVersion: LEGACY_PROGRESSION_AI_BASELINE_VERSION,
  playerProgressionBaselineVersion: LEGACY_PROGRESSION_PLAYER_BASELINE_VERSION,
  updatedAt: null,
  tracks: {
    player: createPlayerBaselineTrack(),
    "ai-runner": createTrack(LEGACY_PROGRESSION_AI_BASE_TARGET_COMPLEXITY)
  }
});
var isRecord = (value) => value !== null && typeof value === "object";
var normalizeNonNegativeInteger = (value, fallback = 0) => typeof value === "number" && Number.isFinite(value) ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.round(value))) : fallback;
var normalizeNullableNonNegativeInteger = (value, fallback = null) => typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.round(value)) : fallback;
var normalizeSignal = (value) => value === "challenge" || value === "ease" || value === "hold" ? value : "hold";
var normalizeSignalWindow = (value, fallback = []) => (Array.isArray(value) ? value : fallback).map(normalizeSignal).slice(0, LEGACY_PROGRESSION_SIGNAL_WINDOW_LIMIT);
var normalizeTrack = (value, fallback) => {
  if (!isRecord(value)) {
    return copyTrack(fallback);
  }
  const targetComplexity = clampInteger(
    normalizeNonNegativeInteger(value.targetComplexity, fallback.targetComplexity),
    LEGACY_PROGRESSION_MIN_COMPLEXITY,
    LEGACY_PROGRESSION_MAX_COMPLEXITY
  );
  const peakComplexity = clampInteger(
    normalizeNonNegativeInteger(value.peakComplexity, Math.max(fallback.peakComplexity, targetComplexity)),
    LEGACY_PROGRESSION_MIN_COMPLEXITY,
    LEGACY_PROGRESSION_MAX_COMPLEXITY
  );
  return {
    bestCompletionTimeMs: normalizeNullableNonNegativeInteger(value.bestCompletionTimeMs, fallback.bestCompletionTimeMs),
    cleanCycles: normalizeNonNegativeInteger(value.cleanCycles, fallback.cleanCycles),
    colorTier: resolveLegacyProgressionColorTier(targetComplexity),
    completedCycles: normalizeLegacyProgressionOrdinal(value.completedCycles, fallback.completedCycles),
    lastCompletedAt: typeof value.lastCompletedAt === "string" ? value.lastCompletedAt : fallback.lastCompletedAt,
    lastCompletionTimeMs: normalizeNullableNonNegativeInteger(value.lastCompletionTimeMs, fallback.lastCompletionTimeMs),
    lastMazeSeed: typeof value.lastMazeSeed === "number" && Number.isFinite(value.lastMazeSeed) ? Math.max(0, Math.round(value.lastMazeSeed)) : fallback.lastMazeSeed,
    lastReceiptId: typeof value.lastReceiptId === "string" && value.lastReceiptId.length > 0 ? value.lastReceiptId : fallback.lastReceiptId,
    lastSignal: normalizeSignal(value.lastSignal),
    // `level` is the player-facing completion ordinal. Old states that do
    // not carry it fall back to their bounded difficulty-derived value, but
    // a present positive integer is never recomputed from difficulty.
    level: normalizeLegacyPositiveProgressionOrdinal(value.level, String(resolveLegacyProgressionLevel(targetComplexity))),
    paceScore: clampInteger(normalizeNonNegativeInteger(value.paceScore, fallback.paceScore), 0, 100),
    peakComplexity,
    rank: resolveLegacyProgressionRank(targetComplexity),
    recentSignals: normalizeSignalWindow(value.recentSignals, fallback.recentSignals),
    struggleCycles: normalizeNonNegativeInteger(value.struggleCycles, fallback.struggleCycles),
    targetComplexity
  };
};
var rebaseLegacyPlayerProgressionBaseline = () => {
  return createPlayerBaselineTrack();
};
var hasLegacyPlayerBaselineV5Provenance = (track) => track.struggleCycles >= LEGACY_PROGRESSION_PLAYER_BASELINE_V5_PROVENANCE_STRUGGLE_CYCLES;
var resolveLegacyPlayerMaxTargetComplexityForCompletedCycles = (completedCycles) => {
  const cyclesToMaximum = Math.ceil(
    (LEGACY_PROGRESSION_MAX_COMPLEXITY - LEGACY_PROGRESSION_PLAYER_BASE_TARGET_COMPLEXITY) / LEGACY_PROGRESSION_COMPLETION_DIFFICULTY_STEP
  );
  if (compareLegacyProgressionOrdinals(completedCycles, String(cyclesToMaximum)) >= 0) {
    return LEGACY_PROGRESSION_MAX_COMPLEXITY;
  }
  const boundedCycles = resolveLegacyProgressionOrdinalModulo(completedCycles, cyclesToMaximum + 1);
  return clampInteger(
    LEGACY_PROGRESSION_PLAYER_BASE_TARGET_COMPLEXITY + boundedCycles * LEGACY_PROGRESSION_COMPLETION_DIFFICULTY_STEP,
    LEGACY_PROGRESSION_MIN_COMPLEXITY,
    LEGACY_PROGRESSION_MAX_COMPLEXITY
  );
};
var hasCoherentLegacyPlayerOrdinal = (track) => compareLegacyProgressionOrdinals(
  track.level,
  incrementLegacyProgressionOrdinal(track.completedCycles)
) <= 0;
var hasCoherentLegacyPlayerProgression = (track) => hasCoherentLegacyPlayerOrdinal(track) && track.targetComplexity <= resolveLegacyPlayerMaxTargetComplexityForCompletedCycles(track.completedCycles);
var normalizeLegacyProgressionStateForSource = (value, source) => {
  const fallback = createEmptyLegacyProgressionState();
  if (!isRecord(value)) {
    return fallback;
  }
  const tracks = isRecord(value.tracks) ? value.tracks : {};
  const aiRunnerBaselineVersion = normalizeNonNegativeInteger(
    value.aiRunnerBaselineVersion,
    0
  );
  const shouldResetLegacyAiRunner = aiRunnerBaselineVersion < LEGACY_PROGRESSION_AI_BASELINE_VERSION;
  const normalizedPlayer = normalizeTrack(tracks.player, fallback.tracks.player);
  const playerOrdinalIsCoherent = hasCoherentLegacyPlayerOrdinal(normalizedPlayer);
  const playerProgressionIsCoherent = hasCoherentLegacyPlayerProgression(normalizedPlayer);
  const shouldRebaseLegacyPlayerProgression = source === "authoritative-remote" ? !playerOrdinalIsCoherent : !playerProgressionIsCoherent || !hasLegacyPlayerBaselineV5Provenance(normalizedPlayer);
  const player = shouldRebaseLegacyPlayerProgression ? rebaseLegacyPlayerProgressionBaseline() : source === "authoritative-remote" ? normalizeTrack({
    ...normalizedPlayer,
    // A coherent own-row Supabase read is authoritative evidence that
    // historical progression belongs to this account. Stamp the existing
    // local provenance sentinel before caching it so the next offline read
    // does not mistake that trusted server state for an unproven local edit.
    struggleCycles: Math.max(
      normalizedPlayer.struggleCycles,
      LEGACY_PROGRESSION_PLAYER_BASELINE_V5_PROVENANCE_STRUGGLE_CYCLES
    ),
    // Historical difficulty formulas changed independently from the
    // visible completion ordinal. Keep the server-proven level/cycles but
    // cap obsolete difficulty pressure at today's safe earned ceiling.
    targetComplexity: Math.min(
      normalizedPlayer.targetComplexity,
      resolveLegacyPlayerMaxTargetComplexityForCompletedCycles(normalizedPlayer.completedCycles)
    )
  }, fallback.tracks.player) : normalizedPlayer;
  return {
    version: 1,
    aiRunnerBaselineVersion: LEGACY_PROGRESSION_AI_BASELINE_VERSION,
    playerProgressionBaselineVersion: LEGACY_PROGRESSION_PLAYER_BASELINE_VERSION,
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : null,
    tracks: {
      player,
      "ai-runner": shouldResetLegacyAiRunner ? copyTrack(fallback.tracks["ai-runner"]) : normalizeTrack(tracks["ai-runner"], fallback.tracks["ai-runner"])
    }
  };
};
var normalizeLegacyProgressionState = (value) => normalizeLegacyProgressionStateForSource(value, "local-unproven");
var resolveLegacyMazeComplexity = (maze) => {
  const walkableTiles = countWalkableTiles(maze);
  const floorRatio = walkableTiles / Math.max(1, maze.width * maze.height);
  const topology = resolveLegacyProgressionTopologyMetrics(maze);
  const edgeWrapMetrics = resolveLegacyProgressionWrappedContinuityMetrics(maze);
  const edgeWrapCount = edgeWrapMetrics.count;
  const linearSize = (maze.width + maze.height) / 2;
  const sizeScore = linearSize * 0.52;
  const solutionScore = maze.solutionPath.length * 0.24;
  const floorScore = floorRatio * 16;
  const routeScore = maze.routeQualityStats ? (maze.routeQualityStats.routeQuality === "multi-route" ? 8 : 2) + maze.routeQualityStats.meaningfulBypassableRouteBands * 4 + maze.routeQualityStats.meaningfulBypassableSolutionEdges * 2.2 + maze.routeQualityStats.minimumMeaningfulDetour * 0.6 : 2;
  const shortcutScore = (maze.shortcutsCreated ?? maze.shortcutStats?.created ?? 0) * 1.8;
  const checkpointScore = (maze.pathBuilderStats?.acceptedCheckpoints ?? maze.generation?.budget.checkpointCount ?? 0) * 0.08;
  const edgeWrapScore = Math.min(16, edgeWrapCount * 2.4);
  const edgeWrapChoiceScore = Math.min(10, edgeWrapMetrics.choicePressure * 0.65);
  const edgeWrapShortcutReliefScore = edgeWrapCount > 0 ? Math.min(12, Math.max(0, (linearSize * 0.72 - maze.solutionPath.length) * edgeWrapCount * 0.22)) : 0;
  const edgeWrapReliefScore = edgeWrapShortcutReliefScore;
  const splitScore = Math.min(20, topology.splitCount * 0.78);
  const deadEndPressureScore = Math.min(18, topology.deadEndCount * 0.72);
  const weightedSplitPressureScore = Math.min(12, topology.weightedSplitPressure * 0.18);
  const weightedDeadEndPressureScore = Math.min(10, topology.weightedDeadEndPressure * 0.16);
  const fillQualityScore = Math.max(
    0,
    Math.min(10, Math.min(1, floorRatio / 0.38) * 10 - Math.min(6, topology.isolatedGapCount * 0.4))
  );
  const total = clampInteger(
    sizeScore + solutionScore + floorScore + routeScore + shortcutScore + checkpointScore + edgeWrapScore + edgeWrapChoiceScore - edgeWrapReliefScore + splitScore + deadEndPressureScore + weightedSplitPressureScore + weightedDeadEndPressureScore + fillQualityScore,
    LEGACY_PROGRESSION_MIN_COMPLEXITY,
    LEGACY_PROGRESSION_MAX_COMPLEXITY
  );
  return {
    checkpointScore: roundNumber(checkpointScore),
    deadEndCount: topology.deadEndCount,
    deadEndPressureScore: roundNumber(deadEndPressureScore),
    edgeWrapChoiceScore: roundNumber(edgeWrapChoiceScore),
    edgeWrapCount,
    edgeWrapReliefScore: roundNumber(edgeWrapReliefScore),
    edgeWrapScore: roundNumber(edgeWrapScore),
    edgeWrapShortcutReliefScore: roundNumber(edgeWrapShortcutReliefScore),
    fillQualityScore: roundNumber(fillQualityScore),
    floorScore: roundNumber(floorScore),
    routeScore: roundNumber(routeScore),
    shortcutScore: roundNumber(shortcutScore),
    sizeScore: roundNumber(sizeScore),
    solutionScore: roundNumber(solutionScore),
    splitCount: topology.splitCount,
    splitScore: roundNumber(splitScore),
    total,
    weightedDeadEndPressureScore: roundNumber(weightedDeadEndPressureScore),
    weightedSplitPressureScore: roundNumber(weightedSplitPressureScore)
  };
};
var LEGACY_PROGRESSION_ABSOLUTE_MAX_SCALE = 150;
var isFiniteViewport = (viewport) => Number.isFinite(viewport.width) && Number.isFinite(viewport.height) && viewport.width > 0 && viewport.height > 0;
var resolveLegacyProgressionBoardLevel = (track) => {
  const complexityLevel = resolveLegacyProgressionLevel(track.targetComplexity);
  const ordinal = Number(track.level);
  return Number.isFinite(ordinal) && ordinal > complexityLevel ? Math.trunc(ordinal) : complexityLevel;
};
var resolveLegacyProgressionScaleDetail = (baseScale, track, options = {}) => {
  const sizeRule = options.sizeRule ?? resolveLegacyBoardSizeRuleForSurface(options.surface);
  const sizeSpec = resolveLegacyBoardSizeRuleSpec(sizeRule);
  const levelScale = resolveLegacyBoardScaleForRule(resolveLegacyProgressionBoardLevel(track), sizeRule);
  const deviceMaxScale = resolveLegacyProgressionViewportScaleCap({
    ...options,
    boardScale: baseScale
  });
  const maxScale = Math.max(sizeSpec.minScale, Math.min(LEGACY_PROGRESSION_ABSOLUTE_MAX_SCALE, deviceMaxScale));
  const minScale = Math.min(sizeSpec.minScale, maxScale);
  const ceilingScale = sizeRule >= 2 ? sizeSpec.maxScale : maxScale;
  const cappedScale = Math.max(minScale, Math.min(ceilingScale, levelScale));
  const scale = options.viewport && isFiniteViewport(options.viewport) ? resolveLegacyBoardFloorScale(
    {
      width: options.viewport.width,
      height: options.viewport.height,
      safeArea: options.viewport.safeArea
    },
    cappedScale,
    options.surface === "play" ? "play" : "menu",
    sizeSpec.floorStep,
    minScale,
    sizeRule
  ) : cappedScale;
  return {
    scale,
    deviceMaxScale: maxScale,
    fraction: maxScale > 0 ? Math.min(1, Math.max(0, scale / maxScale)) : 0,
    sizeRule
  };
};
var resolveLegacyProgressionViewportScaleCap = (options) => {
  const viewport = options.viewport;
  if (!viewport || !Number.isFinite(viewport.width) || !Number.isFinite(viewport.height) || viewport.width <= 0 || viewport.height <= 0) {
    return 96;
  }
  const boardScale = clampInteger(options.boardScale ?? 50, 25, 150);
  const layoutSurface = options.surface === "play" ? "play" : "menu";
  const isPhoneMenu = layoutSurface === "menu" && Math.min(viewport.width, viewport.height) <= LEGACY_PROGRESSION_PHONE_MENU_MAX_WIDTH;
  const minimumTileSize = options.surface === "play" ? LEGACY_PROGRESSION_PLAY_MIN_TILE_PX : isPhoneMenu ? LEGACY_PROGRESSION_PHONE_MENU_TARGET_TILE_PX : LEGACY_PROGRESSION_MENU_MIN_TILE_PX;
  const layoutOptions = {
    safeArea: viewport.safeArea,
    useFloatingTouchControls: viewport.useFloatingTouchControls
  };
  const aspectRatio = resolveLegacyMenuBoardAspectRatio(viewport.width, viewport.height, boardScale, layoutSurface, layoutOptions);
  const ratioRoot = Math.sqrt(aspectRatio);
  for (let candidateScale = 96; candidateScale >= 25; candidateScale -= 1) {
    const candidateWidth = Math.max(1, Math.round(candidateScale * ratioRoot));
    const candidateHeight = Math.max(1, Math.round(candidateScale / ratioRoot));
    const layout = resolveLegacyMenuLayout(
      viewport.width,
      viewport.height,
      boardScale,
      candidateWidth,
      candidateHeight,
      layoutSurface,
      layoutOptions
    );
    const boardSizeForInset = Math.min(layout.boardWidth, layout.boardHeight);
    const safeInset = clampInteger(
      Math.round(boardSizeForInset * LEGACY_PROGRESSION_RENDER_SAFE_INSET_RATIO),
      LEGACY_PROGRESSION_RENDER_SAFE_INSET_MIN,
      LEGACY_PROGRESSION_RENDER_SAFE_INSET_MAX
    );
    const renderWidth = Math.max(1, layout.boardWidth - safeInset * 2);
    const renderHeight = Math.max(1, layout.boardHeight - safeInset * 2);
    const tileSize = Math.min(renderWidth / candidateWidth, renderHeight / candidateHeight);
    if (tileSize >= minimumTileSize) {
      return isPhoneMenu ? Math.min(candidateScale, boardScale) : candidateScale;
    }
  }
  return isPhoneMenu ? Math.min(25, boardScale) : 25;
};
var diagnosticsComplexityMemo = createStampedMemo(
  (maze, _arg) => resolveLegacyMazeComplexity(maze),
  (maze) => [
    maze.grid,
    maze.width,
    maze.height,
    maze.goal,
    maze.solutionPath,
    maze.solutionPath.length,
    maze.routeQualityStats,
    maze.shortcutsCreated,
    maze.shortcutStats,
    maze.pathBuilderStats,
    maze.generation
  ]
);

// src/legacy-runtime/legacyLevelPreview.ts
var LEGACY_LEVEL_PREVIEW_PARAM = "previewLevel";
var LEGACY_LEVEL_PREVIEW_MIN_LEVEL = 1;
var LEGACY_LEVEL_PREVIEW_MAX_LEVEL = 999;
var LEGACY_LEVEL_PREVIEW_CHECKPOINTS = Object.freeze([
  1,
  2,
  5,
  10,
  20,
  30,
  60,
  100,
  150,
  190,
  198,
  218,
  283,
  288,
  300
]);
var POSITIVE_INTEGER_PATTERN = /^\d{1,9}$/;
var toSearchParams = (search) => {
  if (search instanceof URLSearchParams) {
    return search;
  }
  if (typeof search !== "string" || search.length === 0) {
    return new URLSearchParams();
  }
  return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
};
var clampLegacyLevelPreviewLevel = (level) => Math.min(
  LEGACY_LEVEL_PREVIEW_MAX_LEVEL,
  Math.max(LEGACY_LEVEL_PREVIEW_MIN_LEVEL, Math.trunc(level))
);
var resolveLegacyLevelPreviewLevel = (search) => {
  const params = toSearchParams(search);
  const raw = params.get(LEGACY_LEVEL_PREVIEW_PARAM);
  if (raw === null) {
    return null;
  }
  const trimmed = raw.trim();
  if (!POSITIVE_INTEGER_PATTERN.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < LEGACY_LEVEL_PREVIEW_MIN_LEVEL) {
    return null;
  }
  return clampLegacyLevelPreviewLevel(parsed);
};
var isLegacyLevelPreviewRoute = (search) => resolveLegacyLevelPreviewLevel(search) !== null;
var createLegacyLevelPreviewProgressionState = (level) => {
  const bounded = clampLegacyLevelPreviewLevel(level);
  const empty = createEmptyLegacyProgressionState();
  const targetComplexity = Math.min(
    LEGACY_PROGRESSION_MAX_COMPLEXITY,
    LEGACY_PROGRESSION_MIN_COMPLEXITY + (bounded - 1) * 4
  );
  return normalizeLegacyProgressionState({
    ...empty,
    tracks: {
      ...empty.tracks,
      player: {
        ...empty.tracks.player,
        completedCycles: String(bounded - 1),
        level: String(bounded),
        peakComplexity: targetComplexity,
        targetComplexity
      }
    }
  });
};

// src/mazer-core/hazards/loadout.ts
var HAZARD_UNLOCK_LEVELS = {
  blocker: 6,
  timedGate: 11,
  patrol: 16
};
var HAZARD_FIRST_LEVEL = HAZARD_UNLOCK_LEVELS.blocker;
var GATE_TIERS = [
  { period: 4, openFor: 3 },
  { period: 3, openFor: 2 },
  { period: 5, openFor: 3 },
  { period: 4, openFor: 2 },
  { period: 6, openFor: 3 }
];
var PATROL_ROUTE_LENGTHS = [3, 4, 5, 6, 7];
var MAX_GATE_TIER = GATE_TIERS.length - 1;
var MAX_PATROL_TIER = PATROL_ROUTE_LENGTHS.length - 1;

// src/mazer-core/hazards/liveKinds.ts
var HAZARD_LIVE_UNIT_KINDS = Object.freeze(["shard"]);

// src/mazer-core/hazards/schedule.ts
var HAZARD_SCHEDULE_MANIFEST_ID = "mazer-hazard-schedule";
var HAZARD_SCHEDULE_VERSION = 4;
var HAZARD_SHARD_ENTRY_LEVEL = 10;
var HAZARD_CATALOGUE_SCHEDULE = [
  { level: 10, unit: "pulseGate" },
  { level: 20, unit: "sentry" },
  { level: 35, unit: "hunter" },
  { level: HAZARD_SHARD_ENTRY_LEVEL, unit: "shard" }
];
var resolveIntroScheduleFor = (liveKinds) => HAZARD_CATALOGUE_SCHEDULE.filter((entry) => liveKinds.includes(entry.unit));
var HAZARD_INTRO_SCHEDULE = resolveIntroScheduleFor(HAZARD_LIVE_UNIT_KINDS);
var HAZARD_SCHEDULE_FIRST_LEVEL = HAZARD_INTRO_SCHEDULE[0].level;
var HAZARD_TAIL = { fromLevel: 36, everyLevels: 15, unitsPerStep: 1 };
var HAZARD_CAPS = { gates: 6, sentries: 4, hunters: 2, enemiesTotal: 5 };
var HAZARD_FAIRNESS = {
  escapeSlackRatioMin: 0.9,
  noFragileStepInFirstWitnessSteps: 10
};
var HAZARD_EXPOSURE_STAGE_MIN = 0;
var HAZARD_EXPOSURE_STAGE_MAX = HAZARD_INTRO_SCHEDULE.length;
var HAZARD_SHARD_COUNT_THRESHOLDS = [80, 170, 280, 420, 600, 820];
var resolveShardCountForLevel = (level) => 1 + HAZARD_SHARD_COUNT_THRESHOLDS.filter((threshold) => level >= threshold).length;
var HAZARD_SHARD_LOCK = {
  /** Salt of the level hash ("LOCK"), so the lock roll never correlates with the Switch roll (salt 0x6a09e667). */
  salt: 1280262987,
  /** Chance at the entry level on the curve. The entry level itself always locks (`isShardLockLevel`). */
  chanceAtEntry: 0.7,
  fullFromLevel: 30
};
var hashShardLockLevel = (level) => {
  let value = (Math.trunc(level) ^ HAZARD_SHARD_LOCK.salt) >>> 0;
  value ^= value >>> 16;
  value = Math.imul(value, 2146121005) >>> 0;
  value ^= value >>> 15;
  value = Math.imul(value, 2221713035) >>> 0;
  value ^= value >>> 16;
  return value >>> 0;
};
var shardEntryLevel = () => HAZARD_SHARD_ENTRY_LEVEL;
var resolveShardLockChance = (level) => {
  const entry = shardEntryLevel();
  if (!Number.isFinite(level) || level < entry) {
    return 0;
  }
  if (level >= HAZARD_SHARD_LOCK.fullFromLevel) {
    return 1;
  }
  const t = (Math.trunc(level) - entry) / (HAZARD_SHARD_LOCK.fullFromLevel - entry);
  return HAZARD_SHARD_LOCK.chanceAtEntry + (1 - HAZARD_SHARD_LOCK.chanceAtEntry) * t;
};
var isShardLockLevel = (level) => {
  const chance = resolveShardLockChance(level);
  if (Math.trunc(level) === shardEntryLevel()) {
    return true;
  }
  return chance >= 1 || chance > 0 && hashShardLockLevel(level) / 4294967296 < chance;
};
var resolveShardFirstLockLevel = (from = shardEntryLevel()) => {
  let level = Math.max(shardEntryLevel(), Number.isFinite(from) ? Math.trunc(from) : 0);
  while (!isShardLockLevel(level)) {
    level += 1;
  }
  return level;
};
var HUNTER_SPEED_DIVISORS = [3, 2];
var MAX_HUNTER_TIER = HUNTER_SPEED_DIVISORS.length - 1;
var HAZARD_TAIL_COUNT_BASE_PRICE = { gates: 4, sentries: 6, hunters: 10 };
var HAZARD_TAIL_TIER_BASE_PRICE = { gates: 6, sentries: 9, hunters: 12 };
var HAZARD_SCHEDULE_MAX_LEVEL = 1e6;
var resolveHazardKindFirstLevel = (unit) => {
  const entry = HAZARD_CATALOGUE_SCHEDULE.find((candidate) => candidate.unit === unit);
  return unit === "shard" ? resolveShardFirstLockLevel(entry.level) : entry.level;
};
var resolveScheduledStage = (level, liveKinds = HAZARD_LIVE_UNIT_KINDS) => resolveIntroScheduleFor(liveKinds).filter((entry) => resolveHazardKindFirstLevel(entry.unit) <= level).length;
var resolveEffectiveExposureStage = (level, exposureStage, liveKinds = HAZARD_LIVE_UNIT_KINDS) => {
  const scheduled = resolveScheduledStage(level, liveKinds);
  if (exposureStage === void 0) {
    return scheduled;
  }
  if (!Number.isFinite(exposureStage)) {
    return HAZARD_EXPOSURE_STAGE_MIN;
  }
  return Math.max(HAZARD_EXPOSURE_STAGE_MIN, Math.min(scheduled, Math.trunc(exposureStage)));
};
var countPrice = (base, count) => base * (1 + count * count);
var tierPrice = (base, tier) => base * (1 + tier) * (1 + tier);
var nextHazardTailUnit = (state) => {
  const enemies = state.sentries + state.hunters;
  const menu = [];
  if (state.gates < HAZARD_CAPS.gates) {
    menu.push(["gate", countPrice(HAZARD_TAIL_COUNT_BASE_PRICE.gates, state.gates)]);
  }
  if (state.gates > 0 && state.gateTier < MAX_GATE_TIER) {
    menu.push(["gateTier", tierPrice(HAZARD_TAIL_TIER_BASE_PRICE.gates, state.gateTier)]);
  }
  if (state.sentries < HAZARD_CAPS.sentries && enemies < HAZARD_CAPS.enemiesTotal) {
    menu.push(["sentry", countPrice(HAZARD_TAIL_COUNT_BASE_PRICE.sentries, state.sentries)]);
  }
  if (state.sentries > 0 && state.sentryTier < MAX_PATROL_TIER) {
    menu.push(["sentryTier", tierPrice(HAZARD_TAIL_TIER_BASE_PRICE.sentries, state.sentryTier)]);
  }
  if (state.hunters < HAZARD_CAPS.hunters && enemies < HAZARD_CAPS.enemiesTotal) {
    menu.push(["hunter", countPrice(HAZARD_TAIL_COUNT_BASE_PRICE.hunters, state.hunters)]);
  }
  if (state.hunters > 0 && state.hunterTier < MAX_HUNTER_TIER) {
    menu.push(["hunterTier", tierPrice(HAZARD_TAIL_TIER_BASE_PRICE.hunters, state.hunterTier)]);
  }
  let best = "none";
  let bestPrice = Number.POSITIVE_INFINITY;
  for (const [unit, price] of menu) {
    if (price < bestPrice) {
      best = unit;
      bestPrice = price;
    }
  }
  return best;
};
var applyTailUnit = (state, unit) => {
  switch (unit) {
    case "gate":
      state.gates += 1;
      break;
    case "gateTier":
      state.gateTier += 1;
      break;
    case "sentry":
      state.sentries += 1;
      break;
    case "sentryTier":
      state.sentryTier += 1;
      break;
    case "hunter":
      state.hunters += 1;
      break;
    case "hunterTier":
      state.hunterTier += 1;
      break;
    case "none":
      break;
  }
};
var introLevelOf = (unit) => HAZARD_CATALOGUE_SCHEDULE.find((entry) => entry.unit === unit).level;
var allocateHazardUnits = (level, options) => {
  if (!Number.isInteger(level) || level < 1 || level > HAZARD_SCHEDULE_MAX_LEVEL) {
    throw new RangeError(`level must be an integer in 1..${HAZARD_SCHEDULE_MAX_LEVEL}, received ${String(level)}`);
  }
  const { saturationLevel } = options;
  if (!Number.isInteger(saturationLevel) || saturationLevel < 1) {
    throw new RangeError("saturationLevel must be a positive integer");
  }
  const liveKinds = options.liveKinds ?? HAZARD_LIVE_UNIT_KINDS;
  const schedule = resolveIntroScheduleFor(liveKinds);
  const isLive = (unit) => liveKinds.includes(unit);
  const scheduledStage = resolveScheduledStage(level, liveKinds);
  const exposureStage = resolveEffectiveExposureStage(level, options.exposureStage, liveKinds);
  const skipped = exposureStage < scheduledStage ? schedule[exposureStage] : null;
  const allocationLevel = skipped === null || skipped.unit === "shard" ? level : skipped.level;
  const state = { gates: 0, sentries: 0, hunters: 0, gateTier: 0, sentryTier: 0, hunterTier: 0 };
  if (isLive("pulseGate") && allocationLevel >= introLevelOf("pulseGate")) state.gates = 1;
  if (isLive("sentry") && allocationLevel >= introLevelOf("sentry")) state.sentries = 1;
  if (isLive("hunter") && allocationLevel >= introLevelOf("hunter")) state.hunters = 1;
  const tailUnits = [];
  const tailLive = isLive("pulseGate") && isLive("sentry") && isLive("hunter");
  const tailEnd = tailLive ? Math.min(allocationLevel, saturationLevel) : 0;
  for (let at2 = HAZARD_TAIL.fromLevel; at2 <= tailEnd; at2 += HAZARD_TAIL.everyLevels) {
    const unit = nextHazardTailUnit(state);
    applyTailUnit(state, unit);
    tailUnits.push(unit);
  }
  let shards = 0;
  if (isLive("shard") && allocationLevel >= introLevelOf("shard") && isShardLockLevel(allocationLevel)) {
    shards = resolveShardCountForLevel(allocationLevel);
    if (skipped?.unit === "shard") {
      shards = 1;
    }
  }
  let firstEncounter;
  if (skipped !== null) {
    firstEncounter = skipped.unit === "shard" ? shards > 0 ? "shard" : null : skipped.unit;
  } else {
    firstEncounter = schedule.find((entry) => resolveHazardKindFirstLevel(entry.unit) === allocationLevel)?.unit ?? null;
  }
  return {
    manifestId: HAZARD_SCHEDULE_MANIFEST_ID,
    scheduleVersion: HAZARD_SCHEDULE_VERSION,
    level,
    scheduledStage,
    exposureStage,
    allocationLevel,
    firstEncounter,
    gates: state.gates,
    sentries: state.sentries,
    hunters: state.hunters,
    shards,
    gateTier: state.gateTier,
    sentryTier: state.sentryTier,
    hunterTier: state.hunterTier,
    hunterSpeedDivisor: state.hunters > 0 ? HUNTER_SPEED_DIVISORS[state.hunterTier] : null,
    tailUnits,
    saturated: allocationLevel >= saturationLevel
  };
};

// src/mazer-core/hazards/exposure.ts
var HAZARD_EXPOSURE_RECORD_VERSION = 1;
var HAZARD_EXPOSURE_KIND_ORDER = Object.freeze(
  HAZARD_INTRO_SCHEDULE.map((entry) => entry.unit)
);
var toHazardScheduleLevel = (value) => {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 1) {
      return 1;
    }
    return Math.min(HAZARD_SCHEDULE_MAX_LEVEL, Math.trunc(value));
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) {
      return 1;
    }
    const digits = trimmed.replace(/^0+/, "");
    if (digits.length === 0) {
      return 1;
    }
    if (digits.length > String(HAZARD_SCHEDULE_MAX_LEVEL).length) {
      return HAZARD_SCHEDULE_MAX_LEVEL;
    }
    return Math.min(HAZARD_SCHEDULE_MAX_LEVEL, Number(digits));
  }
  return 1;
};
var toStage = (value) => {
  const numeric = typeof value === "string" && /^\s*\d+\s*$/.test(value) ? Number(value) : value;
  if (typeof numeric !== "number" || !Number.isFinite(numeric)) {
    return HAZARD_EXPOSURE_STAGE_MIN;
  }
  return Math.max(HAZARD_EXPOSURE_STAGE_MIN, Math.min(HAZARD_EXPOSURE_STAGE_MAX, Math.trunc(numeric)));
};
var resolveHazardExposureStage = (record, level) => Math.min(resolveScheduledStage(toHazardScheduleLevel(level)), toStage(record.stage));

// src/mazer-core/hazards/graphContract.ts
var HAZARD_GRAPH_CONTRACT = "mazer-hazard-graph-draft-v0";
var HAZARD_MOVE_ORDER = ["up", "left", "down", "right"];
var HAZARD_ACTION_ORDER = ["up", "left", "down", "right", "wait"];
var MOVE_DELTAS = [
  [0, -1],
  [-1, 0],
  [0, 1],
  [1, 0]
];
var requireInteger = (value, label) => {
  if (!Number.isInteger(value)) {
    throw new RangeError(`${label} must be an integer, received ${String(value)}`);
  }
};
var createHazardGraph = (input) => {
  const { width, height, grid } = input;
  requireInteger(width, "width");
  requireInteger(height, "height");
  if (width <= 0 || height <= 0) {
    throw new RangeError("hazard graph requires positive width and height");
  }
  if (grid.length !== height) {
    throw new RangeError(`grid has ${grid.length} rows, expected ${height}`);
  }
  for (let y = 0; y < height; y += 1) {
    if (grid[y].length !== width) {
      throw new RangeError(`grid row ${y} has ${grid[y].length} columns, expected ${width}`);
    }
  }
  const cellCount = width * height;
  const walkable = new Uint8Array(cellCount);
  let walkableCellCount = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (grid[y][x] === true) {
        walkable[y * width + x] = 1;
        walkableCellCount += 1;
      }
    }
  }
  const moves = new Int32Array(cellCount * 4).fill(-1);
  const neighborLists = Array.from({ length: cellCount }, () => []);
  for (let cell = 0; cell < cellCount; cell += 1) {
    if (walkable[cell] === 0) {
      continue;
    }
    const x = cell % width;
    const y = (cell - x) / width;
    for (let d = 0; d < 4; d += 1) {
      const [dx, dy] = MOVE_DELTAS[d];
      const nx = x + dx;
      const ny = y + dy;
      let target = -1;
      if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
        if (walkable[ny * width + nx] === 1) {
          target = ny * width + nx;
        }
      } else {
        const wx = nx === -1 ? width - 1 : nx === width ? 0 : nx;
        const wy = ny === -1 ? height - 1 : ny === height ? 0 : ny;
        const wrapped = wy * width + wx;
        if (walkable[wrapped] === 1 && wrapped !== cell) {
          target = wrapped;
        }
      }
      moves[cell * 4 + d] = target;
      if (target >= 0 && !neighborLists[cell].includes(target)) {
        neighborLists[cell].push(target);
      }
    }
  }
  const assertCell = (cell) => {
    if (!Number.isInteger(cell) || cell < 0 || cell >= cellCount) {
      throw new RangeError(`cell ${String(cell)} is outside the ${width}x${height} graph`);
    }
  };
  return {
    contract: HAZARD_GRAPH_CONTRACT,
    width,
    height,
    cellCount,
    walkableCellCount,
    cellId(x, y) {
      if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= width || y < 0 || y >= height) {
        throw new RangeError(`point (${String(x)}, ${String(y)}) is outside the ${width}x${height} graph`);
      }
      return y * width + x;
    },
    cellX(cell) {
      assertCell(cell);
      return cell % width;
    },
    cellY(cell) {
      assertCell(cell);
      return Math.floor(cell / width);
    },
    isWalkable(cell) {
      return Number.isInteger(cell) && cell >= 0 && cell < cellCount && walkable[cell] === 1;
    },
    moveTarget(cell, direction) {
      assertCell(cell);
      return moves[cell * 4 + HAZARD_MOVE_ORDER.indexOf(direction)];
    },
    neighbors(cell) {
      assertCell(cell);
      return neighborLists[cell];
    },
    degree(cell) {
      assertCell(cell);
      return neighborLists[cell].length;
    },
    isJunction(cell) {
      assertCell(cell);
      return neighborLists[cell].length >= 3;
    },
    isDeadEnd(cell) {
      assertCell(cell);
      return walkable[cell] === 1 && neighborLists[cell].length <= 1;
    }
  };
};
var HazardSpecError = class extends Error {
  code;
  index;
  constructor(code, message, index2) {
    super(message);
    this.name = "HazardSpecError";
    this.code = code;
    this.index = index2;
  }
};
var HAZARD_MAX_PERIOD = 720;
var shuttlePeriod = (routeLength) => routeLength <= 1 ? 1 : 2 * (routeLength - 1);
var shuttleIndexAt = (routeLength, phase) => {
  if (routeLength <= 1) {
    return 0;
  }
  const cycle = shuttlePeriod(routeLength);
  const q = (phase % cycle + cycle) % cycle;
  return q < routeLength ? q : cycle - q;
};
var patrolCellAt = (spec, tick) => spec.route[shuttleIndexAt(spec.route.length, tick + (spec.phase ?? 0))];
var isTimedGateOpenAt = (spec, tick) => {
  const q = ((tick - spec.openFrom) % spec.period + spec.period) % spec.period;
  return q < spec.openFor;
};
var gcd = (left, right) => right === 0 ? left : gcd(right, left % right);
var boundedLcm = (periods, maxPeriod) => {
  let result = 1;
  for (const period of periods) {
    result = result / gcd(result, period) * period;
    if (result > maxPeriod) {
      throw new HazardSpecError(
        "period-too-large",
        `combined hazard period exceeds the bound of ${maxPeriod}`,
        null
      );
    }
  }
  return result;
};
var createHazardTimeline = (graph, specs, options = {}) => {
  const maxPeriod = options.maxPeriod ?? HAZARD_MAX_PERIOD;
  const periods = [];
  const obstacleCells = /* @__PURE__ */ new Set();
  const blockerCells = /* @__PURE__ */ new Set();
  const patrols = [];
  specs.forEach((spec, index2) => {
    if (spec.kind === "blocker" || spec.kind === "timedGate") {
      if (!graph.isWalkable(spec.cell)) {
        throw new HazardSpecError("cell-not-walkable", `hazard ${index2} is on a non-walkable cell`, index2);
      }
      if (obstacleCells.has(spec.cell)) {
        throw new HazardSpecError("duplicate-obstacle-cell", `hazard ${index2} reuses an obstacle cell`, index2);
      }
      obstacleCells.add(spec.cell);
      if (spec.kind === "blocker") {
        blockerCells.add(spec.cell);
        return;
      }
      const { period: period3, openFrom, openFor } = spec;
      if (!Number.isInteger(period3) || !Number.isInteger(openFrom) || !Number.isInteger(openFor) || period3 < 1 || openFrom < 0 || openFrom >= period3 || openFor < 0 || openFor > period3) {
        throw new HazardSpecError("invalid-gate", `timed gate ${index2} has an invalid period or open range`, index2);
      }
      periods.push(period3);
      return;
    }
    const { route, period: period2 } = spec;
    if (route.length === 0 || route.some((cell) => !graph.isWalkable(cell))) {
      throw new HazardSpecError("invalid-patrol-route", `patrol ${index2} needs a non-empty walkable route`, index2);
    }
    for (let i = 1; i < route.length; i += 1) {
      if (!graph.neighbors(route[i - 1]).includes(route[i])) {
        throw new HazardSpecError("invalid-patrol-route", `patrol ${index2} route is not 4-connected at step ${i}`, index2);
      }
    }
    if (period2 !== shuttlePeriod(route.length)) {
      throw new HazardSpecError(
        "invalid-patrol-period",
        `patrol ${index2} period ${period2} must equal the shuttle cycle ${shuttlePeriod(route.length)}`,
        index2
      );
    }
    if (spec.phase !== void 0 && (!Number.isInteger(spec.phase) || spec.phase < 0)) {
      throw new HazardSpecError("invalid-patrol-route", `patrol ${index2} phase must be a non-negative integer`, index2);
    }
    periods.push(period2);
    patrols.push({ spec, index: index2 });
  });
  for (const { spec, index: index2 } of patrols) {
    if (spec.route.some((cell) => blockerCells.has(cell))) {
      throw new HazardSpecError("patrol-overlaps-blocker", `patrol ${index2} route crosses a static blocker`, index2);
    }
  }
  const period = boundedLcm(periods, maxPeriod);
  const cellCount = graph.cellCount;
  const blocked = new Uint8Array(period * cellCount);
  for (let tick = 0; tick < period; tick += 1) {
    for (const cell of blockerCells) {
      blocked[tick * cellCount + cell] = 1;
    }
  }
  for (const spec of specs) {
    if (spec.kind !== "timedGate") {
      continue;
    }
    for (let tick = 0; tick < period; tick += 1) {
      if (!isTimedGateOpenAt(spec, tick)) {
        blocked[tick * cellCount + spec.cell] = 1;
      }
    }
  }
  const enemyTable = [];
  for (let tick = 0; tick < period; tick += 1) {
    enemyTable.push(patrols.map(({ spec }) => patrolCellAt(spec, tick)));
  }
  const reduce = (tick) => {
    if (!Number.isInteger(tick)) {
      throw new RangeError(`tick must be an integer, received ${String(tick)}`);
    }
    return (tick % period + period) % period;
  };
  return {
    period,
    enemyCount: patrols.length,
    specs: specs.slice(),
    blockerCells: [...blockerCells].sort((left, right) => left - right),
    blockedAt(cell, tickMod) {
      if (!Number.isInteger(cell) || cell < 0 || cell >= cellCount) {
        return false;
      }
      return blocked[reduce(tickMod) * cellCount + cell] === 1;
    },
    enemyCellsAt(tickMod) {
      return enemyTable[reduce(tickMod)];
    }
  };
};

// src/mazer-core/hazards/solvability.ts
var createHazardStateSpace = (graph, timeline, maxInvulnerableTurns) => {
  const period = timeline.period;
  const cells = graph.cellCount;
  const levels = maxInvulnerableTurns + 1;
  const stateCount = period * cells * levels;
  const blocked = new Uint8Array(period * cells);
  const occupied = new Uint8Array(period * cells);
  const positions = [];
  for (let tick = 0; tick < period; tick += 1) {
    const here = timeline.enemyCellsAt(tick);
    positions.push(here);
    for (const cell of here) {
      occupied[tick * cells + cell] = 1;
    }
    for (let cell = 0; cell < cells; cell += 1) {
      if (timeline.blockedAt(cell, tick)) {
        blocked[tick * cells + cell] = 1;
      }
    }
  }
  const moveTable = new Int32Array(cells * 4).fill(-1);
  for (let cell = 0; cell < cells; cell += 1) {
    if (!graph.isWalkable(cell)) {
      continue;
    }
    for (let d = 0; d < 4; d += 1) {
      moveTable[cell * 4 + d] = graph.moveTarget(cell, HAZARD_MOVE_ORDER[d]);
    }
  }
  const stateIndex = (cell, tickMod, invulnerable) => (tickMod * cells + cell) * levels + invulnerable;
  const legal = (cell, dest, tickMod, nextTickMod, invulnerable) => {
    if (blocked[nextTickMod * cells + dest] === 1) {
      return false;
    }
    if (invulnerable > 0) {
      return true;
    }
    if (occupied[nextTickMod * cells + dest] === 1) {
      return false;
    }
    if (dest !== cell) {
      const before = positions[tickMod];
      const after = positions[nextTickMod];
      for (let e = 0; e < before.length; e += 1) {
        if (before[e] === dest && after[e] === cell) {
          return false;
        }
      }
    }
    return true;
  };
  const scratch = new Int32Array(4);
  return {
    stateCount,
    period,
    invulnerabilityLevels: levels,
    stateIndex,
    cellOf(state) {
      return Math.floor(state / levels) % cells;
    },
    entryProblem(cell, tickMod, invulnerable) {
      if (blocked[tickMod * cells + cell] === 1) {
        return "blocked";
      }
      if (invulnerable === 0 && occupied[tickMod * cells + cell] === 1) {
        return "contact";
      }
      return null;
    },
    forEachSuccessor(state, visit) {
      const invulnerable = state % levels;
      const rest = Math.floor(state / levels);
      const cell = rest % cells;
      const tickMod = Math.floor(rest / cells);
      const nextTickMod = (tickMod + 1) % period;
      const nextInvulnerable = invulnerable > 0 ? invulnerable - 1 : 0;
      let emittedCount = 0;
      for (let d = 0; d < 4; d += 1) {
        const dest = moveTable[cell * 4 + d];
        if (dest < 0) {
          continue;
        }
        let duplicate = false;
        for (let i = 0; i < emittedCount; i += 1) {
          if (scratch[i] === dest) {
            duplicate = true;
          }
        }
        if (duplicate) {
          continue;
        }
        scratch[emittedCount++] = dest;
        if (legal(cell, dest, tickMod, nextTickMod, invulnerable)) {
          visit(stateIndex(dest, nextTickMod, nextInvulnerable), HAZARD_ACTION_ORDER[d]);
        }
      }
      if (legal(cell, cell, tickMod, nextTickMod, invulnerable)) {
        visit(stateIndex(cell, nextTickMod, nextInvulnerable), "wait");
      }
    }
  };
};

// src/mazer-core/hazards/serialization.ts
var encode = (value, path) => {
  if (value === null) {
    return "null";
  }
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) {
        throw new TypeError(`non-finite number at ${path}`);
      }
      return JSON.stringify(value);
    case "string":
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) {
        return `[${value.map((item, index2) => encode(item, `${path}[${index2}]`)).join(",")}]`;
      }
      const record = value;
      const parts = [];
      for (const key of Object.keys(record).sort()) {
        if (record[key] === void 0) {
          continue;
        }
        parts.push(`${JSON.stringify(key)}:${encode(record[key], `${path}.${key}`)}`);
      }
      return `{${parts.join(",")}}`;
    }
    default:
      throw new TypeError(`unsupported value at ${path}`);
  }
};
var stableStringify = (value) => encode(value, "$");

// src/mazer-core/hazards/validation.ts
var DEFAULT_INVULNERABLE_TURNS = 2;
var resolvePushbackCell = (graph, routeCells, index2) => {
  for (let i = index2 - 1; i >= 0; i -= 1) {
    if (graph.isJunction(routeCells[i])) {
      return routeCells[i];
    }
  }
  return routeCells[0];
};

// src/mazer-core/hazards/placement.ts
var mix322 = (...values) => {
  let h = 2654435769 | 0;
  for (const value of values) {
    h = Math.imul(h ^ (value | 0), 2246822507);
    h ^= h >>> 13;
    h = Math.imul(h, 3266489909);
    h ^= h >>> 16;
  }
  return h >>> 0;
};

// src/mazer-core/hazards/overlay.ts
var HAZARD_SEED_STREAM = 1212242500;
var resolveHazardSeed = (mazeSeed, level) => mix322(mazeSeed, level, HAZARD_SCHEDULE_VERSION, HAZARD_SEED_STREAM);

// src/mazer-core/hazards/shardSolvability.ts
var SHARD_WITNESS_CONTRACT = "mazer-shard-witness-v1";
var SHARD_VERDICT_CONTRACT = "mazer-shard-verdict-v1";
var SHARD_MAX_PRODUCT_STATES = 4e6;
var resolveShardProgressAfter = (shards, cell, next) => next < shards.length && shards[next] === cell ? next + 1 : next;
var findShardInputProblem = (graph, shards, start, goal) => {
  const seen = /* @__PURE__ */ new Set();
  for (const cell of shards) {
    if (!Number.isInteger(cell) || cell < 0 || cell >= graph.cellCount || !graph.isWalkable(cell)) return "shard-not-walkable";
    if (seen.has(cell)) return "shard-duplicate";
    if (cell === start) return "shard-on-start";
    if (cell === goal) return "shard-on-goal";
    seen.add(cell);
  }
  return null;
};
var buildPackedLayer = (graph, timeline) => {
  const space = createHazardStateSpace(graph, timeline, 0);
  const period = space.period;
  const denseOfCell = new Int32Array(graph.cellCount).fill(-1);
  const cells = [];
  for (let cell = 0; cell < graph.cellCount; cell += 1) {
    if (graph.isWalkable(cell)) {
      denseOfCell[cell] = cells.length;
      cells.push(cell);
    }
  }
  const size = cells.length;
  const cellOfDense = Int32Array.from(cells);
  const layer = period * size;
  const successors = new Int32Array(layer * 5).fill(-1);
  const actions = new Uint8Array(layer * 5);
  for (let tickMod = 0; tickMod < period; tickMod += 1) {
    for (let dense = 0; dense < size; dense += 1) {
      const z = tickMod * size + dense;
      let slot = 0;
      space.forEachSuccessor(space.stateIndex(cellOfDense[dense], tickMod, 0), (next, action) => {
        const cell = space.cellOf(next);
        const nextTick = (tickMod + 1) % period;
        successors[z * 5 + slot] = nextTick * size + denseOfCell[cell];
        actions[z * 5 + slot] = HAZARD_ACTION_ORDER.indexOf(action);
        slot += 1;
      });
    }
  }
  return { period, size, cellOfDense, denseOfCell, successors, actions, space };
};
var productStatesOf = (graph, period, shards) => graph.walkableCellCount * period * (shards + 1);
var searchShardWitness = (graph, timeline, packed, options) => {
  const { start, goal, shards } = options;
  const k = shards.length;
  const startTick = options.startTick ?? 0;
  if (!Number.isInteger(startTick) || startTick < 0) {
    throw new RangeError("startTick must be a non-negative integer");
  }
  const productStates = productStatesOf(graph, timeline.period, k);
  if (!graph.isWalkable(start) || !graph.isWalkable(goal)) {
    return { solvable: false, reason: "invalid-endpoint", exploredStates: 0, productStates };
  }
  const problem = findShardInputProblem(graph, shards, start, goal);
  if (problem !== null) {
    return { solvable: false, reason: problem, exploredStates: 0, productStates };
  }
  if (productStates > (options.maxProductStates ?? SHARD_MAX_PRODUCT_STATES)) {
    return { solvable: false, reason: "state-cap", exploredStates: 0, productStates };
  }
  const layerPack = packed ?? buildPackedLayer(graph, timeline);
  const { period, size, cellOfDense, denseOfCell, successors, actions, space } = layerPack;
  const startMod = startTick % period;
  const entry = space.entryProblem(start, startMod, 0);
  if (entry === "blocked") return { solvable: false, reason: "start-blocked", exploredStates: 0, productStates };
  if (entry === "contact") return { solvable: false, reason: "start-contact", exploredStates: 0, productStates };
  const layer = period * size;
  const total = layer * (k + 1);
  const shardDense = shards.map((cell) => denseOfCell[cell]);
  const goalDense = denseOfCell[goal];
  const previous = new Int32Array(total).fill(-2);
  const previousAction = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const startState = startMod * size + denseOfCell[start];
  previous[startState] = -1;
  queue[tail++] = startState;
  let goalState = k === 0 && start === goal ? startState : -1;
  while (goalState < 0 && head < tail) {
    const state = queue[head++];
    const next = Math.floor(state / layer);
    const z = state - next * layer;
    for (let slot = 0; slot < 5; slot += 1) {
      const target = successors[z * 5 + slot];
      if (target < 0) break;
      const dense = target % size;
      const nextAfter = next < k && shardDense[next] === dense ? next + 1 : next;
      const product = nextAfter * layer + target;
      if (previous[product] !== -2) continue;
      previous[product] = state;
      previousAction[product] = actions[z * 5 + slot];
      if (nextAfter === k && dense === goalDense) {
        goalState = product;
        break;
      }
      queue[tail++] = product;
    }
  }
  if (goalState < 0) {
    return { solvable: false, reason: "no-route", exploredStates: tail, productStates };
  }
  const cellsReversed = [];
  const actionsReversed = [];
  for (let cursor = goalState; cursor !== -1; cursor = previous[cursor]) {
    cellsReversed.push(cellOfDense[cursor % layer % size]);
    if (previous[cursor] !== -1) actionsReversed.push(HAZARD_ACTION_ORDER[previousAction[cursor]]);
  }
  const cells = cellsReversed.reverse();
  const actionList = actionsReversed.reverse();
  const shardIndices = [];
  let progress = 0;
  cells.forEach((cell, index2) => {
    const after = resolveShardProgressAfter(shards, cell, progress);
    if (after !== progress) {
      shardIndices.push(index2);
      progress = after;
    }
  });
  return {
    solvable: true,
    exploredStates: tail,
    productStates,
    witness: {
      contract: SHARD_WITNESS_CONTRACT,
      width: graph.width,
      height: graph.height,
      start,
      goal,
      shards: [...shards],
      startTick,
      period,
      ticks: actionList.length,
      waits: actionList.filter((action) => action === "wait").length,
      cells,
      actions: actionList,
      shardIndices
    }
  };
};
var measureFinalShardTicks = (graph, timeline, options, packedLayer) => {
  const { start, goal, prefix } = options;
  const out = new Int32Array(graph.cellCount).fill(-1);
  const n = prefix.length;
  if (!graph.isWalkable(start) || !graph.isWalkable(goal) || findShardInputProblem(graph, prefix, start, goal) !== null) return out;
  if (productStatesOf(graph, timeline.period, n + 1) > (options.maxProductStates ?? SHARD_MAX_PRODUCT_STATES)) return out;
  const packed = packedLayer ?? buildPackedLayer(graph, timeline);
  const { period, size, cellOfDense, denseOfCell, successors, space } = packed;
  const startMod = (options.startTick ?? 0) % period;
  if (space.entryProblem(start, startMod, 0) !== null) return out;
  const layer = period * size;
  const prefixDense = prefix.map((cell) => denseOfCell[cell]);
  const time = new Int32Array(layer * (n + 1)).fill(-1);
  const queue = new Int32Array(layer * (n + 1));
  let head = 0;
  let tail = 0;
  const startState = startMod * size + denseOfCell[start];
  time[startState] = 0;
  queue[tail++] = startState;
  while (head < tail) {
    const state = queue[head++];
    const next = Math.floor(state / layer);
    const z = state - next * layer;
    for (let slot = 0; slot < 5; slot += 1) {
      const target = successors[z * 5 + slot];
      if (target < 0) break;
      const dense = target % size;
      const nextAfter = next < n && prefixDense[next] === dense ? next + 1 : next;
      const product = nextAfter * layer + target;
      if (time[product] !== -1) continue;
      time[product] = time[state] + 1;
      queue[tail++] = product;
    }
  }
  const toGoal = new Int32Array(layer).fill(-1);
  const preds = Array.from({ length: layer }, () => []);
  for (let z = 0; z < layer; z += 1) {
    for (let slot = 0; slot < 5; slot += 1) {
      const target = successors[z * 5 + slot];
      if (target < 0) break;
      preds[target].push(z);
    }
  }
  const goalDense = denseOfCell[goal];
  const back = new Int32Array(layer);
  head = 0;
  tail = 0;
  for (let tickMod = 0; tickMod < period; tickMod += 1) {
    const z = tickMod * size + goalDense;
    toGoal[z] = 0;
    back[tail++] = z;
  }
  while (head < tail) {
    const z = back[head++];
    for (const from of preds[z]) {
      if (toGoal[from] === -1) {
        toGoal[from] = toGoal[z] + 1;
        back[tail++] = from;
      }
    }
  }
  const base = n * layer;
  const used = /* @__PURE__ */ new Set([start, goal, ...prefix]);
  for (let dense = 0; dense < size; dense += 1) {
    const cell = cellOfDense[dense];
    if (used.has(cell)) continue;
    let best = -1;
    for (let tickMod = 0; tickMod < period; tickMod += 1) {
      const z = tickMod * size + dense;
      const arrive = time[base + z];
      const rest = toGoal[z];
      if (arrive >= 0 && rest >= 0 && (best < 0 || arrive + rest < best)) best = arrive + rest;
    }
    out[cell] = best;
  }
  return out;
};
var createShardSolvableQuery = (graph, timeline, options, packedLayer) => {
  const { goal, shards } = options;
  const k = shards.length;
  const packed = packedLayer ?? buildPackedLayer(graph, timeline);
  const { period, size, denseOfCell, successors } = packed;
  const layer = period * size;
  const offsets = new Int32Array(layer + 1);
  for (let z = 0; z < layer; z += 1) {
    for (let slot = 0; slot < 5; slot += 1) {
      const target = successors[z * 5 + slot];
      if (target < 0) break;
      offsets[target + 1] = offsets[target + 1] + 1;
    }
  }
  for (let i = 0; i < layer; i += 1) offsets[i + 1] = offsets[i + 1] + offsets[i];
  const fill = new Int32Array(layer);
  const predecessors = new Int32Array(offsets[layer]);
  for (let z = 0; z < layer; z += 1) {
    for (let slot = 0; slot < 5; slot += 1) {
      const target = successors[z * 5 + slot];
      if (target < 0) break;
      predecessors[offsets[target] + fill[target]] = z;
      fill[target] = fill[target] + 1;
    }
  }
  const solved = new Uint8Array(layer * (k + 1));
  const queue = new Int32Array(layer);
  const goalDense = goal >= 0 && goal < graph.cellCount ? denseOfCell[goal] : -1;
  for (let j = k; j >= 0; j -= 1) {
    const base = j * layer;
    const excluded = j < k ? denseOfCell[shards[j]] : -1;
    let head = 0;
    let tail = 0;
    const mark = (z) => {
      if (solved[base + z] === 0 && z % size !== excluded) {
        solved[base + z] = 1;
        queue[tail++] = z;
      }
    };
    if (j === k) {
      if (goalDense >= 0) {
        for (let tickMod = 0; tickMod < period; tickMod += 1) mark(tickMod * size + goalDense);
      }
    } else {
      for (let tickMod = 0; tickMod < period; tickMod += 1) {
        const arrive = tickMod * size + excluded;
        if (solved[(j + 1) * layer + arrive] !== 1) continue;
        for (let i = offsets[arrive]; i < offsets[arrive + 1]; i += 1) mark(predecessors[i]);
      }
    }
    while (head < tail) {
      const z = queue[head++];
      for (let i = offsets[z]; i < offsets[z + 1]; i += 1) mark(predecessors[i]);
    }
  }
  const maxInvulnerable = options.maxInvulnerableTurns ?? DEFAULT_INVULNERABLE_TURNS;
  const invSpace = maxInvulnerable > 0 ? createHazardStateSpace(graph, timeline, maxInvulnerable) : null;
  const memo = /* @__PURE__ */ new Map();
  const isSolvable = (cell, tickMod, invulnerable, nextBefore) => {
    const next = resolveShardProgressAfter(shards, cell, nextBefore);
    if (next === k && cell === goal) return true;
    const dense = denseOfCell[cell] ?? -1;
    if (dense < 0) return false;
    if (invulnerable === 0) return solved[next * layer + tickMod * size + dense] === 1;
    if (invSpace === null || invulnerable > maxInvulnerable) {
      throw new RangeError(`invulnerable ${invulnerable} exceeds maxInvulnerableTurns ${maxInvulnerable}`);
    }
    const state = invSpace.stateIndex(cell, tickMod, invulnerable);
    const key = state * (k + 1) + next;
    const cached = memo.get(key);
    if (cached !== void 0) return cached;
    const following = [];
    invSpace.forEachSuccessor(state, (successor) => {
      following.push(successor);
    });
    const levels = invSpace.invulnerabilityLevels;
    let result = false;
    for (const successor of following) {
      const rest = Math.floor(successor / levels);
      if (isSolvable(rest % graph.cellCount, Math.floor(rest / graph.cellCount), successor % levels, next)) {
        result = true;
        break;
      }
    }
    memo.set(key, result);
    return result;
  };
  return { period, isSolvable };
};
var reachableWithout = (graph, from, removed) => {
  const seen = new Uint8Array(graph.cellCount);
  if (removed.has(from) || !graph.isWalkable(from)) return seen;
  const queue = new Int32Array(graph.cellCount);
  let head = 0;
  let tail = 0;
  seen[from] = 1;
  queue[tail++] = from;
  while (head < tail) {
    const cell = queue[head++];
    for (const next of graph.neighbors(cell)) {
      if (seen[next] === 0 && !removed.has(next)) {
        seen[next] = 1;
        queue[tail++] = next;
      }
    }
  }
  return seen;
};
var connectsWithout = (graph, from, targets, removed) => {
  const seen = reachableWithout(graph, from, removed);
  return targets.every((cell) => seen[cell] === 1);
};
var sentryRouteCells = (specs) => {
  const cells = /* @__PURE__ */ new Set();
  for (const spec of specs) {
    if (spec.kind === "patrol") for (const cell of spec.route) cells.add(cell);
  }
  return cells;
};
var measureShardEscapeSlack = (space, query, witness) => {
  const period = query.period;
  let survivable = 0;
  let unsurvivable = 0;
  let firstFragile = null;
  let progress = resolveShardProgressAfter(witness.shards, witness.cells[0], 0);
  for (let index2 = 0; index2 < witness.ticks; index2 += 1) {
    const cell = witness.cells[index2];
    if (index2 > 0) progress = resolveShardProgressAfter(witness.shards, cell, progress);
    const nextMod = (witness.startTick + index2 + 1) % period;
    let landing = cell;
    const problem = space.entryProblem(cell, nextMod, 0);
    if (problem === "contact") {
      landing = null;
    } else if (problem === "blocked") {
      landing = null;
      for (let back = index2 - 1; back >= 0; back -= 1) {
        if (witness.cells[back] !== cell) {
          landing = witness.cells[back];
          break;
        }
      }
      if (landing !== null && space.entryProblem(landing, nextMod, 0) !== null) landing = null;
    }
    if (landing !== null && query.isSolvable(landing, nextMod, 0, progress)) {
      survivable += 1;
    } else {
      unsurvivable += 1;
      firstFragile ??= index2;
    }
  }
  const tested = survivable + unsurvivable;
  return {
    tested,
    survivable,
    unsurvivable,
    ratio: tested === 0 ? null : Math.round(survivable / tested * 1e4) / 1e4,
    firstFragileIndex: firstFragile
  };
};
var validateShardRoute = (graph, specs, options) => {
  const { start, goal, shards } = options;
  const invulnerableTurns = options.invulnerableTurns ?? DEFAULT_INVULNERABLE_TURNS;
  const sentryFreeLegs = connectsWithout(graph, start, [goal, ...shards], sentryRouteCells(specs));
  const skipped = { pass: false, skipped: true, checkedStates: 0, failureCount: 0, firstFailure: null };
  const base = { contract: SHARD_VERDICT_CONTRACT, start, goal, shards: [...shards], invulnerableTurns, sentryFreeLegs };
  let timeline;
  try {
    timeline = createHazardTimeline(graph, specs);
  } catch (error) {
    if (!(error instanceof HazardSpecError)) throw error;
    return {
      ...base,
      period: null,
      productStates: 0,
      hazardsPresent: { pass: false, reason: `invalid-spec:${error.code}`, ticks: null, waits: null },
      postContact: skipped,
      escapeSlack: null,
      pass: false,
      witness: null
    };
  }
  const productStates = productStatesOf(graph, timeline.period, shards.length);
  const cap = options.maxProductStates ?? SHARD_MAX_PRODUCT_STATES;
  const packed = productStates <= cap && graph.isWalkable(start) && graph.isWalkable(goal) ? buildPackedLayer(graph, timeline) : null;
  const result = searchShardWitness(graph, timeline, packed, { start, goal, shards, maxProductStates: cap });
  if (!result.solvable || packed === null) {
    return {
      ...base,
      period: timeline.period,
      productStates,
      hazardsPresent: { pass: false, reason: result.solvable ? "state-cap" : result.reason, ticks: null, waits: null },
      postContact: skipped,
      escapeSlack: null,
      pass: false,
      witness: null
    };
  }
  const witness = result.witness;
  const query = createShardSolvableQuery(graph, timeline, { goal, shards, maxInvulnerableTurns: invulnerableTurns }, packed);
  const invSpace = createHazardStateSpace(graph, timeline, invulnerableTurns);
  let failureCount = 0;
  let checkedStates = 0;
  let firstFailure = null;
  let progress = resolveShardProgressAfter(shards, witness.cells[0], 0);
  for (let index2 = 1; index2 < witness.ticks; index2 += 1) {
    progress = resolveShardProgressAfter(shards, witness.cells[index2], progress);
    checkedStates += 1;
    const pushback = resolvePushbackCell(graph, witness.cells, index2);
    const tickMod = (witness.startTick + index2) % timeline.period;
    let reason = null;
    const problem = invSpace.entryProblem(pushback, tickMod, invulnerableTurns);
    if (problem === "blocked") reason = "pushback-cell-blocked";
    else if (problem === "contact") reason = "pushback-cell-contact";
    else if (!query.isSolvable(pushback, tickMod, invulnerableTurns, progress)) reason = "no-route-after-contact";
    if (reason !== null) {
      failureCount += 1;
      firstFailure ??= { witnessIndex: index2, reason };
    }
  }
  const escapeSlack = measureShardEscapeSlack(packed.space, query, witness);
  const postContactPass = failureCount === 0;
  return {
    ...base,
    period: timeline.period,
    productStates,
    hazardsPresent: { pass: true, reason: null, ticks: witness.ticks, waits: witness.waits },
    postContact: { pass: postContactPass, skipped: false, checkedStates, failureCount, firstFailure },
    escapeSlack,
    pass: postContactPass && sentryFreeLegs,
    witness
  };
};

// src/mazer-core/hazards/shardPlacementRules.ts
var SHARD_PLACEMENT_CONTRACT = "mazer-shard-placement-v2";
var SHARD_DETOUR_FLOOR_MIN = 4;
var SHARD_DETOUR_FLOOR_SHARE = 0.25;
var SHARD_DETOUR_BRANCH_SHARE = 0.5;
var SHARD_DETOUR_CEILING_SHARE = 0.6;
var SHARD_END_CLEARANCE_MIN_STEPS = 8;
var SHARD_END_CLEARANCE_SHARE = 0.2;
var SHARD_END_CLEARANCE_TILES = 4;
var SHARD_PAIR_MIN_STEPS = 12;
var SHARD_HUD_KEEP_OUT_MAX_COLS = 8;
var SHARD_HUD_KEEP_OUT_MAX_ROWS = 6;
var SHARD_SWITCH_FLAVOR_LEVELS = { from: 20, to: 140 };
var SHARD_SWITCH_HOME_SAVING = 0.15;
var SHARD_MENU_CELLS_PER_KEY = 700;
var SHARD_MENU_MAX_KEYS = 3;
var clampInt = (value, min, max) => Math.min(max, Math.max(min, Math.round(value)));
var resolveShardPlayHudKeepOut = (board, corner = "right") => ({
  ...corner === "left" ? { corner } : {},
  cols: clampInt(Math.ceil(board.width / 4), 3, SHARD_HUD_KEEP_OUT_MAX_COLS),
  rows: clampInt(Math.ceil(board.height / 16), 2, SHARD_HUD_KEEP_OUT_MAX_ROWS)
});
var resolveShardPlacementProfile = (id, board, hudRects, corner = "right") => id === "menu" ? {
  id,
  strictTail: false,
  maxCount: clampInt(Math.floor(board.width * board.height / SHARD_MENU_CELLS_PER_KEY), 1, SHARD_MENU_MAX_KEYS),
  hudKeepOut: null
} : {
  id,
  strictTail: true,
  maxCount: null,
  hudKeepOut: resolveShardPlayHudKeepOut(board, corner),
  ...hudRects !== void 0 && hudRects !== null && hudRects.length > 0 ? { hudRects } : {}
};
var resolveShardDetourRange = (startGoalDistance, deepestDetour) => {
  const min = Math.max(
    SHARD_DETOUR_FLOOR_MIN,
    Math.ceil(Math.min(SHARD_DETOUR_FLOOR_SHARE * startGoalDistance, SHARD_DETOUR_BRANCH_SHARE * Math.max(0, deepestDetour)))
  );
  return { min, max: Math.max(min, Math.floor(SHARD_DETOUR_CEILING_SHARE * startGoalDistance)) };
};
var resolveShardDetourBand = (startGoalDistance, deepestDetour, count = 1) => {
  const range = resolveShardDetourRange(startGoalDistance, deepestDetour);
  return { min: startGoalDistance + range.min, max: startGoalDistance + range.max * Math.max(1, count) };
};
var resolveShardEndClearance = (startGoalDistance) => Math.max(SHARD_END_CLEARANCE_MIN_STEPS, Math.ceil(SHARD_END_CLEARANCE_SHARE * startGoalDistance));
var resolveShardPairSpacing = (startGoalDistance, count) => Math.max(SHARD_PAIR_MIN_STEPS, Math.ceil(startGoalDistance / (2 * (Math.max(1, count) + 1))));
var resolveShardHudCells = (graph, keepOut, rects) => {
  const cells = /* @__PURE__ */ new Set();
  if (keepOut !== null) {
    const cols = Math.min(graph.width, Math.max(0, Math.floor(keepOut.cols)));
    const rows = Math.min(graph.height, Math.max(0, Math.floor(keepOut.rows)));
    for (let y = 0; y < rows; y += 1) {
      const x0 = keepOut.corner === "left" ? 0 : graph.width - cols;
      for (let x = x0; x < x0 + cols; x += 1) cells.add(y * graph.width + x);
    }
  }
  for (const rect of rects ?? []) {
    const x0 = Math.max(0, Math.floor(rect.left));
    const y0 = Math.max(0, Math.floor(rect.top));
    const x1 = Math.min(graph.width, x0 + Math.max(0, Math.floor(rect.cols)));
    const y1 = Math.min(graph.height, y0 + Math.max(0, Math.floor(rect.rows)));
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) cells.add(y * graph.width + x);
    }
  }
  return cells;
};
var floorDistances = (graph, from) => {
  const distance = new Int32Array(graph.cellCount).fill(-1);
  const queue = new Int32Array(graph.cellCount);
  let head = 0;
  let tail = 0;
  distance[from] = 0;
  queue[tail++] = from;
  while (head < tail) {
    const cell = queue[head++];
    for (const next of graph.neighbors(cell)) {
      if (distance[next] === -1) {
        distance[next] = distance[cell] + 1;
        queue[tail++] = next;
      }
    }
  }
  return distance;
};
var measureShardDeepestDetour = (fromStart, toGoal, startGoalDistance) => {
  let deepest = 0;
  for (let cell = 0; cell < fromStart.length; cell += 1) {
    if (fromStart[cell] >= 0 && toGoal[cell] >= 0) deepest = Math.max(deepest, fromStart[cell] + toGoal[cell] - startGoalDistance);
  }
  return deepest;
};
var createShardPlacementRules = (graph, options) => {
  const { start, goal } = options;
  const fromStart = floorDistances(graph, start);
  const toGoal = floorDistances(graph, goal);
  const d = Math.max(0, fromStart[goal]);
  const endClearance = resolveShardEndClearance(d);
  const pairSpacing = resolveShardPairSpacing(d, options.count);
  const hudCells = resolveShardHudCells(graph, options.profile.hudKeepOut, options.profile.hudRects);
  const preferredCells = new Set(options.preferredCells ?? []);
  const sx = graph.cellX(start);
  const sy = graph.cellY(start);
  const gx = graph.cellX(goal);
  const gy = graph.cellY(goal);
  const tiles = (cell, x, y) => Math.max(Math.abs(graph.cellX(cell) - x), Math.abs(graph.cellY(cell) - y));
  const prefixDistance = /* @__PURE__ */ new Map();
  const distanceFrom = (cell) => {
    let known = prefixDistance.get(cell);
    if (known === void 0) {
      known = floorDistances(graph, cell);
      prefixDistance.set(cell, known);
    }
    return known;
  };
  const qualifies = (cell, prefix) => {
    const a = fromStart[cell];
    const b = toGoal[cell];
    if (a < 0 || b < 0 || a + b === d) return false;
    if (a < endClearance || b < endClearance) return false;
    if (tiles(cell, sx, sy) < SHARD_END_CLEARANCE_TILES || tiles(cell, gx, gy) < SHARD_END_CLEARANCE_TILES) return false;
    for (const earlier of prefix) {
      const steps = distanceFrom(earlier)[cell];
      if (steps < 0 || steps < pairSpacing) return false;
    }
    const previous = prefix[prefix.length - 1];
    return previous === void 0 || a > fromStart[previous];
  };
  return {
    contract: SHARD_PLACEMENT_CONTRACT,
    startGoalDistance: d,
    deepestDetour: measureShardDeepestDetour(fromStart, toGoal, d),
    endClearance,
    pairSpacing,
    hudCells,
    preferredCells,
    fromStart,
    toGoal,
    rankCandidates(candidates, prefix) {
      const passing = candidates.filter((cell) => qualifies(cell, prefix));
      const clear = passing.filter((cell) => !hudCells.has(cell));
      const corridor = clear.length > 0 ? clear : passing;
      const deadEnds = corridor.filter((cell) => graph.degree(cell) === 1);
      const flavour = deadEnds.filter((cell) => preferredCells.has(cell));
      return [flavour, deadEnds, corridor].filter((tier, index2, tiers) => tier.length > 0 && (index2 === 0 || tier.length !== tiers[index2 - 1].length));
    }
  };
};

// src/mazer-core/hazards/shards.ts
var SHARD_LAYER_CONTRACT = "mazer-shard-layer-v2";
var SHARD_SEED_STREAM = 1397248580;
var SHARD_ROUTE_BASE = 160;
var SHARD_ROUTE_STEP = 2;
var SHARD_ROUTE_BAND = 1;
var SHARD_LAYER_ATTEMPTS = 12;
var SHARD_PICK_POOL = 6;
var SHARD_PREFIX_SLACK_SHARE = 0.25;
var SHARD_PREFIX_SLACK_MIN = 8;
var SHARD_OUTWARD_SEARCH_MAX_KEYS = 8;
var advanceShardProgress = resolveShardProgressAfter;
var isStarUnlocked = (next, shardCount) => next >= shardCount;
var resolveShardRouteTarget = (level, saturationLevel) => level < saturationLevel ? null : SHARD_ROUTE_BASE + SHARD_ROUTE_STEP * (level - saturationLevel);
var resolveShardRoutePlan = (level, options) => {
  const allocation = allocateHazardUnits(level, options);
  const maxCount = options.profile?.maxCount ?? null;
  const count = maxCount === null ? allocation.shards : Math.min(allocation.shards, maxCount);
  const strictTail = options.profile?.strictTail ?? true;
  const target = count > 0 && strictTail ? resolveShardRouteTarget(level, options.saturationLevel) : null;
  return { level, saturationLevel: options.saturationLevel, count, strict: target !== null, target };
};
var resolveShardRouteBand = (plan, startGoalDistance) => plan.target !== null ? { min: startGoalDistance + plan.target, max: startGoalDistance + plan.target + SHARD_ROUTE_BAND } : { min: startGoalDistance + 2, max: startGoalDistance + Math.max(4, Math.ceil(startGoalDistance / 2)) };
var shardFloorDistances = (graph, from) => {
  const distance = new Int32Array(graph.cellCount).fill(-1);
  const queue = new Int32Array(graph.cellCount);
  let head = 0;
  let tail = 0;
  distance[from] = 0;
  queue[tail++] = from;
  while (head < tail) {
    const cell = queue[head++];
    for (const next of graph.neighbors(cell)) {
      if (distance[next] === -1) {
        distance[next] = distance[cell] + 1;
        queue[tail++] = next;
      }
    }
  }
  return distance;
};
var resolveShardEligibleCells = (graph, specs, start, goal) => {
  const sentry = sentryRouteCells(specs);
  const occupied = new Set(sentry);
  for (const spec of specs) {
    if (spec.kind !== "patrol") occupied.add(spec.cell);
  }
  const free = reachableWithout(graph, start, sentry);
  if (free[goal] !== 1) return [];
  const cells = [];
  for (let cell = 0; cell < graph.cellCount; cell += 1) {
    if (cell !== start && cell !== goal && graph.isWalkable(cell) && !occupied.has(cell) && free[cell] === 1) cells.push(cell);
  }
  return cells;
};
var placeShards = (graph, options) => {
  const { start, goal, count, min, max, seed } = options;
  if (!Number.isInteger(count) || count < 1) throw new RangeError("count must be a positive integer");
  if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) throw new RangeError("band must be integers with min <= max");
  const excluded = options.excludedCells !== void 0 && options.excludedCells.length > 0 ? new Set(options.excludedCells) : null;
  const allEligible = resolveShardEligibleCells(graph, options.specs ?? [], start, goal);
  const eligible = excluded === null ? allEligible : allEligible.filter((cell) => !excluded.has(cell));
  if (eligible.length === 0) return { placed: false, reason: "no-eligible-cells", closestRoute: null };
  if (eligible.length < count) return { placed: false, reason: "too-few-cells", closestRoute: null };
  const toGoal = shardFloorDistances(graph, goal);
  const used = /* @__PURE__ */ new Set();
  const shards = [];
  const aimMin = min - Math.max(0, options.expectedWaits ?? 0);
  let from = start;
  let spent = 0;
  for (let j = 0; j < count - 1; j += 1) {
    const fromDistance2 = shardFloorDistances(graph, from);
    const remainingLegs = count - j + 1;
    const aim = (aimMin - spent) / remainingLegs;
    const scored = eligible.filter((cell) => !used.has(cell)).map((cell) => {
      const leg = fromDistance2[cell];
      const overshoot = Math.max(0, spent + leg + toGoal[cell] - max);
      return { cell, score: Math.abs(leg - aim) + 4 * overshoot };
    }).sort((x, y) => x.score - y.score || x.cell - y.cell);
    let ranked = scored;
    if (options.rules !== void 0 && scored.length > 0) {
      const slack = Math.max(SHARD_PREFIX_SLACK_MIN, Math.ceil(SHARD_PREFIX_SLACK_SHARE * Math.max(0, aim)));
      const near = scored.filter((entry) => entry.score <= scored[0].score + slack);
      const tier = options.rules.rankCandidates(near.map((entry) => entry.cell), shards)[0];
      if (tier !== void 0) {
        const keep = new Set(tier);
        ranked = near.filter((entry) => keep.has(entry.cell));
      }
    }
    const pool = ranked.slice(0, Math.min(SHARD_PICK_POOL, ranked.length));
    const pick = pool[mix322(seed, j) % pool.length];
    shards.push(pick.cell);
    used.add(pick.cell);
    spent += fromDistance2[pick.cell];
    from = pick.cell;
  }
  const fromDistance = shardFloorDistances(graph, from);
  const routes = options.finalTicks?.(shards) ?? null;
  const routeOf = (cell) => routes === null ? spent + fromDistance[cell] + toGoal[cell] : routes[cell];
  const free = eligible.filter((cell) => !used.has(cell) && routeOf(cell) >= 0);
  const closing = free.filter((cell) => routeOf(cell) >= min && routeOf(cell) <= max);
  const finish = (cell, inBand) => {
    shards.push(cell);
    return { placed: true, shards, tour: spent + fromDistance[cell] + toGoal[cell], route: routeOf(cell), inBand };
  };
  const rules = options.rules;
  if (rules !== void 0) {
    const ruleBand = options.ruleBand ?? null;
    if (ruleBand !== null) {
      const inRuleBand = free.filter((cell) => routeOf(cell) >= ruleBand.min && routeOf(cell) <= ruleBand.max);
      const tier = rules.rankCandidates(inRuleBand, shards)[0];
      if (tier !== void 0) return finish(tier[mix322(seed, count - 1) % tier.length], true);
    } else {
      const clear = closing.filter((cell) => !rules.hudCells.has(cell));
      const band = clear.length > 0 ? clear : closing;
      const previous = shards[shards.length - 1];
      const outward = previous === void 0 ? band : band.filter((cell) => rules.fromStart[cell] > rules.fromStart[previous]);
      const deadEndsOf = (cells) => cells.filter((cell) => graph.degree(cell) === 1);
      const tier = rules.rankCandidates(closing, shards)[0] ?? [deadEndsOf(outward), outward, deadEndsOf(band), band].find((cells) => cells.length > 0) ?? [];
      if (tier.length > 0) {
        let best = tier[0];
        for (const cell of tier) {
          const further = rules.toGoal[cell] - rules.toGoal[best];
          if (further > 0 || further === 0 && cell < best) best = cell;
        }
        return finish(best, true);
      }
    }
  }
  if (closing.length > 0) return finish(closing[mix322(seed, count - 1) % closing.length], true);
  let closest = null;
  let closestGap = Number.POSITIVE_INFINITY;
  for (const cell of free) {
    const route = routeOf(cell);
    const gap = route < min ? min - route : route - max;
    if (gap < closestGap) {
      closestGap = gap;
      closest = cell;
    }
  }
  if (closest === null) return { placed: false, reason: "band-missed", closestRoute: null };
  if (options.strict === false) return finish(closest, false);
  return {
    placed: false,
    reason: routeOf(closest) > max ? "route-too-long-for-target" : "band-missed",
    closestRoute: routeOf(closest)
  };
};
var fnv1a = (text) => {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
};
var computeShardDigest = (record) => fnv1a(stableStringify({ contract: SHARD_LAYER_CONTRACT, level: record.level, seed: record.seed, shards: record.shards, rule: record.rule ?? "v2:play" }));
var resolveShardSeed = (mazeSeed, level) => mix322(resolveHazardSeed(mazeSeed, level), SHARD_SEED_STREAM);
var computeShardLayer = (graph, options) => {
  const { start, goal, level, specs } = options;
  if (!Number.isInteger(options.mazeSeed)) throw new RangeError("mazeSeed must be an integer");
  const profile = options.profile ?? resolveShardPlacementProfile("play", graph);
  const placementRule = options.placementRule ?? "v2";
  const ruleTag = `${placementRule}:${profile.id}`;
  const plan = resolveShardRoutePlan(level, { saturationLevel: options.saturationLevel, exposureStage: options.exposureStage, profile });
  const seed = resolveShardSeed(options.mazeSeed, level);
  const empty = {
    contract: SHARD_LAYER_CONTRACT,
    level,
    plan,
    seed,
    shards: [],
    tour: null,
    routeTicks: null,
    inBand: false,
    verdict: null,
    escapeSlack: null,
    digest: ""
  };
  if (plan.count === 0) {
    return { ...empty, status: "none", band: null, attempts: 0, rejections: [] };
  }
  const rules = placementRule === "v2" ? createShardPlacementRules(graph, { start, goal, count: plan.count, profile, preferredCells: options.preferredCells }) : void 0;
  const startGoalDistance = rules?.startGoalDistance ?? shardFloorDistances(graph, start)[goal];
  const v1Band = resolveShardRouteBand(plan, startGoalDistance);
  const ruleBand = rules !== void 0 && !plan.strict ? resolveShardDetourBand(startGoalDistance, rules.deepestDetour, plan.count) : null;
  const band = ruleBand ?? v1Band;
  const rejections = [];
  let timeline;
  try {
    timeline = createHazardTimeline(graph, specs);
  } catch (error) {
    if (!(error instanceof HazardSpecError)) throw error;
    return { ...empty, status: "failed", band, attempts: 1, rejections: ["verdict-failed"] };
  }
  const finalTicks = (prefix) => measureFinalShardTicks(graph, timeline, { start, goal, prefix, maxProductStates: options.maxProductStates });
  const verify = (shards, tour, requireBand) => {
    const verdict = validateShardRoute(graph, specs, { start, goal, shards, maxProductStates: options.maxProductStates });
    if (!verdict.pass || verdict.witness === null) {
      return verdict.hazardsPresent.pass && !verdict.sentryFreeLegs ? "sentry-on-leg" : "verdict-failed";
    }
    const ticks = verdict.witness.ticks;
    const inBand = ticks >= band.min && ticks <= band.max;
    if (requireBand && !inBand) return "witness-outside-band";
    const slack = verdict.escapeSlack;
    if (slack === null || slack.ratio === null || slack.ratio < HAZARD_FAIRNESS.escapeSlackRatioMin) return "escape-slack-low";
    if (slack.firstFragileIndex !== null && slack.firstFragileIndex < HAZARD_FAIRNESS.noFragileStepInFirstWitnessSteps) {
      return "fragile-early-step";
    }
    return {
      ...empty,
      status: "placed",
      band,
      shards,
      tour,
      routeTicks: ticks,
      inBand,
      verdict,
      escapeSlack: slack,
      attempts: rejections.length + 1,
      rejections: [...rejections],
      digest: computeShardDigest({ level, seed, shards, rule: ruleTag })
    };
  };
  const attempts = plan.count === 1 ? 1 : SHARD_LAYER_ATTEMPTS;
  const keepNearest = plan.strict && options.onStrictMiss === "nearest";
  const candidates = [];
  let expectedWaits = 0;
  const searchOutward = rules !== void 0 && plan.count <= SHARD_OUTWARD_SEARCH_MAX_KEYS;
  const walksOutward = (shards) => rules === void 0 || !searchOutward || shards.every((cell, index2) => index2 === 0 || rules.fromStart[cell] > rules.fromStart[shards[index2 - 1]]);
  let heldBack = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const placement = placeShards(graph, {
      start,
      goal,
      count: plan.count,
      min: v1Band.min,
      max: v1Band.max,
      seed: mix322(seed, attempt),
      specs,
      finalTicks,
      expectedWaits,
      strict: plan.strict && !keepNearest,
      rules,
      ruleBand,
      excludedCells: options.excludedCells
    });
    if (!placement.placed) {
      rejections.push(placement.reason);
      if (placement.reason === "no-eligible-cells" || placement.reason === "too-few-cells") break;
      if (placement.reason === "route-too-long-for-target" && placement.closestRoute !== null) {
        expectedWaits += Math.max(1, placement.closestRoute - band.max);
      }
      continue;
    }
    if (keepNearest && !placement.inBand) {
      const tooLong = placement.route > band.max;
      rejections.push(tooLong ? "route-too-long-for-target" : "band-missed");
      if (tooLong) expectedWaits += Math.max(1, placement.route - band.max);
      const gap = tooLong ? placement.route - band.max : band.min - placement.route;
      candidates.push({ shards: placement.shards, tour: placement.tour, gap, attempt });
      continue;
    }
    if (heldBack !== null && !walksOutward(placement.shards)) continue;
    const result = verify(placement.shards, placement.tour, plan.strict);
    if (typeof result !== "string") {
      if (walksOutward(result.shards)) return result;
      heldBack ??= result;
      continue;
    }
    rejections.push(result);
  }
  if (heldBack !== null) return heldBack;
  candidates.sort((x, y) => x.gap - y.gap || x.attempt - y.attempt);
  for (const candidate of candidates) {
    const result = verify(candidate.shards, candidate.tour, false);
    if (typeof result !== "string") return result;
    rejections.push(result);
  }
  return { ...empty, status: "failed", band, attempts: rejections.length, rejections };
};

// src/legacy-runtime/legacyControlHint.ts
var LEGACY_CONTROL_HINT_TOKEN = Object.freeze({
  id: "level-1.controls",
  trigger: Object.freeze({ kind: "first-occurrence", event: "level-1-play" }),
  repeat: "once",
  revision: 1,
  order: 0,
  copy: Object.freeze({
    titleKey: "hint.level1.controls.title",
    bodyKey: "hint.level1.controls.body",
    continueKey: "hint.level1.controls.continue"
  })
});
var LEGACY_CONTROL_HINT_REGISTRY = Object.freeze({
  schemaVersion: 1,
  tokens: Object.freeze([LEGACY_CONTROL_HINT_TOKEN])
});
var LEGACY_CONTROL_HINT_GOAL_LINE = "Reach the star to clear the maze.";
var LEGACY_CONTROL_HINT_MOVE_TOUCH = "Touch and drag anywhere to move.";
var LEGACY_CONTROL_HINT_MOVE_MOUSE = "Click and drag, or use arrows / WASD.";
var LEGACY_CONTROL_HINT_MOVE_KEYS = "Arrow keys or WASD to move.";
var LEGACY_CONTROL_HINT_MOVE_NEUTRAL = "Drag anywhere, or use arrows / WASD.";
var LEGACY_CONTROL_HINT_COPY_TOUCH = `${LEGACY_CONTROL_HINT_MOVE_TOUCH}
${LEGACY_CONTROL_HINT_GOAL_LINE}`;
var LEGACY_CONTROL_HINT_COPY_MOUSE = `${LEGACY_CONTROL_HINT_MOVE_MOUSE}
${LEGACY_CONTROL_HINT_GOAL_LINE}`;
var LEGACY_CONTROL_HINT_COPY_KEYS = `${LEGACY_CONTROL_HINT_MOVE_KEYS}
${LEGACY_CONTROL_HINT_GOAL_LINE}`;
var LEGACY_CONTROL_HINT_COPY_NEUTRAL = `${LEGACY_CONTROL_HINT_MOVE_NEUTRAL}
${LEGACY_CONTROL_HINT_GOAL_LINE}`;
var LEGACY_CONTROL_HINT_CARD_GOAL_LINE = "Reach the twin stars to clear the maze.";
var LEGACY_CONTROL_HINT_CARD_COPY_TOUCH = `${LEGACY_CONTROL_HINT_MOVE_TOUCH}
${LEGACY_CONTROL_HINT_CARD_GOAL_LINE}`;
var LEGACY_CONTROL_HINT_CARD_COPY_MOUSE = `${LEGACY_CONTROL_HINT_MOVE_MOUSE}
${LEGACY_CONTROL_HINT_CARD_GOAL_LINE}`;
var LEGACY_CONTROL_HINT_CARD_COPY_KEYS = `${LEGACY_CONTROL_HINT_MOVE_KEYS}
${LEGACY_CONTROL_HINT_CARD_GOAL_LINE}`;
var LEGACY_CONTROL_HINT_CARD_COPY_NEUTRAL = `${LEGACY_CONTROL_HINT_MOVE_NEUTRAL}
${LEGACY_CONTROL_HINT_CARD_GOAL_LINE}`;
var LEGACY_CONTROL_HINT_CLASSES = Object.freeze(["touch", "keys"]);

// src/render/reducedMotion.ts
var REDUCED_MOTION_SETTING_LABEL = "Reduce motion";

// src/legacy-runtime/legacyGuideContent.ts
var LEGACY_GUIDE_ROWS = Object.freeze([
  {
    heading: "Goal",
    icon: {
      badge: "circle",
      boardDraw: { module: "src/render/boardTileBake.ts", symbol: "drawBoardMarkers" },
      chipDraw: { marker: "goal", module: "src/render/boardTileBake.ts", symbol: "drawBoardMarkers" },
      glyph: "goal-star",
      lane: null,
      reasonId: "goal-legend-calls-chip-marker-draw",
      status: "shared-with-board"
    },
    id: "goal",
    text: "Reach the spinning twin stars to clear the maze. Colour-blind mode rings them in white."
  },
  {
    heading: "Start",
    icon: {
      badge: "circle",
      boardDraw: { module: "src/render/boardTileBake.ts", symbol: "drawBoardMarkers" },
      chipDraw: { marker: "start", module: "src/render/boardTileBake.ts", symbol: "drawBoardMarkers" },
      glyph: "start-marker",
      lane: null,
      reasonId: "start-legend-calls-chip-marker-draw",
      status: "shared-with-board"
    },
    id: "start",
    text: "The spinning pinwheel on the first tile is where you set off."
  },
  {
    heading: "You",
    icon: {
      badge: "square",
      boardDraw: { module: "src/render/sparkPlayerSkin.ts", symbol: "drawSparkPlayer" },
      chipDraw: { marker: "player", module: "src/render/boardTileBake.ts", symbol: "drawBoardMarkers" },
      glyph: "player-block",
      lane: null,
      reasonId: "player-legend-calls-shared-marker-draw",
      status: "shared-with-board"
    },
    id: "you",
    text: "You are the colour-shifting spark. It points the way you move."
  },
  {
    heading: "Move",
    icon: {
      badge: "circle",
      boardDraw: { module: "src/scenes/MenuScene.ts", symbol: "drawLegacyPlayTouchStick" },
      chipDraw: null,
      glyph: "touch-stick",
      lane: null,
      reasonId: "stick-mirrors-play-stick-style-independent",
      status: "guide-local"
    },
    id: "move",
    text: "Touch and drag anywhere to move. With a mouse, click and drag. Let go to stop."
  },
  {
    heading: "Your trail",
    icon: {
      badge: "square",
      boardDraw: { module: "src/render/boardTileBake.ts", symbol: "computeChipGeometry" },
      chipDraw: null,
      glyph: "trail-swatch",
      lane: null,
      reasonId: "trail-legend-uses-chip-tile-geometry",
      status: "shared-with-board"
    },
    id: "trail",
    text: `Star dust marks your last steps, back-steps too. ${REDUCED_MOTION_SETTING_LABEL} in Settings calms it.`
  },
  {
    heading: "Wrap",
    icon: {
      badge: "circle",
      boardDraw: { module: "src/render/boardTileStyle.ts", symbol: "planBoardDockSlices" },
      chipDraw: null,
      glyph: "wrap-dock",
      lane: null,
      reasonId: "wrap-legend-draws-the-board-dock",
      status: "shared-with-board"
    },
    id: "wrap",
    // First-time cards (spec R2): this row is also the wrap card's body, so it reads right just after a wrap.
    text: "Open edges wrap: walk off one to come back on the far side."
  },
  {
    // MAZER-L10: the bleed gate (Gate D "Pulse ring"). The icon is the board's own SLEEPING gate, still: since Switch D "Socket"
    // (tiles redesign 2026-12-12; was MAZER-VIS-067's pale plate and ink ring) the dark hollow plate with the cyan arrows.
    // 2026-12-09 Switch picks: plus the board's asleep halo (switchAsleepLook drawSwitchHalo, still), via the icon registry.
    // The text names the Socket look (dark tile, cyan arrows; the glow is extra). It was "The pale tile with two arrows" until 2026-12-12.
    // First-time cards (spec D1, slice 3): the tile is called "Switch" on screen; this row is also the Switch card's body.
    heading: "Switch",
    icon: {
      badge: "circle",
      boardDraw: { module: "src/render/bleedGateRenderer.ts", symbol: "drawBleedGatePlan" },
      chipDraw: null,
      glyph: "bleed-gate",
      lane: null,
      reasonId: "bleed-gate-legend-calls-board-gate-draw",
      status: "shared-with-board"
    },
    id: "bleed-gate",
    // Keys engine (manifest v4, 2026-12-09): on Switch levels a key can sit behind the hidden wrap. The heading names the tile.
    text: "The dark tile with cyan arrows. Step on it to open a hidden wrap. A key may wait past it."
  },
  {
    // The locked gate: the twin-star end tile under a padlock until every key is taken. The icon is the board's own dimmed
    // goal under its padlock (mechanic icon 'locked-star', src/render/lockedPadlock.ts). Same claim as the Key row and the
    // `mechanic.locked-gate` first-time card (R5), hidden until that card is met like Wrap and Switch.
    heading: "Locked star",
    icon: {
      badge: "circle",
      boardDraw: { module: "src/render/lockedPadlock.ts", symbol: "drawLockedPadlock" },
      chipDraw: null,
      glyph: "locked-star",
      lane: null,
      reasonId: "locked-star-legend-calls-board-padlock-draw",
      status: "shared-with-board"
    },
    id: "locked-gate",
    text: "A padlock sits on the twin stars until you take every key. Then they open."
  },
  {
    heading: "Modes",
    icon: {
      badge: "circle",
      boardDraw: { module: "src/scenes/MenuScene.ts", symbol: "drawLegacyGlyphWordTileBlock" },
      chipDraw: null,
      glyph: "level-numeral",
      lane: null,
      reasonId: "level-numeral-calls-wordmark-chip-draw",
      status: "shared-with-board"
    },
    // The maze picker (Play opens it). Only what is true today: Endless and Daily (live 2026-12-25) are playable; no dates, no prices.
    id: "modes",
    text: "Play opens the maze picker: Endless, or Daily, one new maze a day. First try free."
  },
  {
    heading: "Online",
    icon: {
      badge: "circle",
      boardDraw: { module: "src/render/presenceCounterView.ts", symbol: "drawPresenceDot" },
      chipDraw: null,
      glyph: "online-count",
      lane: null,
      reasonId: "online-count-calls-leaderboard-header-presence-dot-draw",
      status: "shared-with-board"
    },
    id: "online",
    text: "The glowing dot on the Leaderboard shows how many players are online right now."
  },
  {
    heading: "Menu",
    icon: {
      badge: "circle",
      boardDraw: { module: "src/render/menuToggleArt.ts", symbol: "drawMenuToggle" },
      chipDraw: null,
      glyph: "menu-burger",
      lane: null,
      reasonId: "menu-legend-calls-header-beacon-draw",
      status: "shared-with-board"
    },
    id: "menu",
    text: "Top right: Guide and Sound icons, Profile, Leaderboard, Settings (Purple theme) last."
  },
  {
    // MAZER-PWA-009: the main menu's "Update ready" notice row (legacyMenuRows.ts row id 'update') and the Menu button's
    // "!" badge, shown only once a newer build has finished downloading, never during a run. The icon is the row's own
    // refresh glyph painter (src/render/updateReadyArt.ts), so the Guide and the Menu row cannot drift.
    heading: "Update",
    icon: {
      badge: "circle",
      boardDraw: { module: "src/render/updateReadyArt.ts", symbol: "paintUpdateReadyRefreshGlyph" },
      chipDraw: null,
      glyph: "update-refresh",
      lane: null,
      reasonId: "update-legend-calls-menu-row-refresh-draw",
      status: "shared-with-board"
    },
    id: "update",
    text: "New version? Update ready tops the Menu and a ! marks it. Tap to restart. Never mid-run."
  },
  {
    // MAZER-MSG-003: the main menu's Mail row (legacyMenuRows.ts row id 'mail') and the envelope on the Menu button while
    // something is unread. The icon is the in-game envelope painter (src/render/mailArt.ts), so the Guide, the row and the
    // symbol cannot drift.
    heading: "Mail",
    icon: {
      badge: "circle",
      boardDraw: { module: "src/render/mailArt.ts", symbol: "paintMailEnvelopeGlyph" },
      chipDraw: null,
      glyph: "mail-envelope",
      lane: null,
      reasonId: "mail-legend-calls-menu-row-envelope-draw",
      status: "shared-with-board"
    },
    id: "mail",
    text: "News from us lands in Mail, near the top of the Menu. An envelope marks it."
  },
  {
    heading: "In a maze",
    icon: {
      badge: "circle",
      boardDraw: null,
      chipDraw: null,
      glyph: "menu-pause",
      lane: null,
      reasonId: "in-maze-pause-icon-guide-local-no-board-counterpart",
      status: "guide-local"
    },
    id: "menu-play",
    text: "The same menu pauses the run: Share last level, Reset level restarts, Main menu leaves."
  },
  {
    heading: "Sound",
    icon: {
      badge: "circle",
      boardDraw: null,
      chipDraw: null,
      glyph: "sound-speaker",
      lane: null,
      reasonId: "sound-speaker-guide-local-no-board-counterpart",
      status: "guide-local"
    },
    id: "sound",
    text: "Sound is on by default: soft ticks on steps, bumps and wins. Turn it off from the Menu."
  }
]);
var LEGACY_GUIDE_HELP_MENU_ROW = Object.freeze({
  ...LEGACY_GUIDE_ROWS.find((row) => row.id === "menu"),
  text: "Top right: Guide and Sound icons, Profile, Leaderboard, Settings (Purple theme), Help."
});
var LEGACY_GUIDE_HELP_ROW = Object.freeze({
  heading: "Help",
  icon: {
    badge: "circle",
    boardDraw: null,
    chipDraw: null,
    glyph: "help-lifebuoy",
    lane: null,
    reasonId: "help-lifebuoy-guide-local-shares-menu-row-icon",
    status: "guide-local"
  },
  id: "help",
  text: "Help in the Menu: tap a topic to write to us, or open Quick fixes for short answers."
});
var LEGACY_GUIDE_ROWS_WITH_HELP = Object.freeze(
  LEGACY_GUIDE_ROWS.flatMap((row) => {
    if (row.id === "menu") return [LEGACY_GUIDE_HELP_MENU_ROW];
    if (row.id === "menu-play") return [row, LEGACY_GUIDE_HELP_ROW];
    return [row];
  })
);
var hazardBoardIcon = (glyph, boardDraw, reasonId) => ({
  badge: "circle",
  boardDraw,
  chipDraw: null,
  glyph,
  lane: null,
  reasonId,
  status: "shared-with-board"
});
var LEGACY_GUIDE_HAZARD_ROWS = Object.freeze([
  {
    heading: "Key",
    icon: hazardBoardIcon("hazard-shard", { module: "src/render/shardLook.ts", symbol: "drawShardGem" }, "hazard-shard-icon-calls-board-gem-draw"),
    id: "hazard-shard",
    kind: "shard",
    text: "Take the keys in order. The star stays locked until you do."
  }
]);
var LEGACY_GUIDE_COIN_ROW = Object.freeze({
  heading: "Coin",
  icon: Object.freeze({
    badge: "circle",
    boardDraw: Object.freeze({ module: "src/render/coinLook.ts", symbol: "drawCoinIcon" }),
    chipDraw: null,
    glyph: "coin",
    lane: null,
    reasonId: "coin-icon-calls-board-coin-draw",
    status: "shared-with-board"
  }),
  id: "coin",
  text: "Coins glint in the maze. Collect them if you like: the higher you go, the more there are."
});
var resolveLegacyGuideHazardRow = (kind) => LEGACY_GUIDE_HAZARD_ROWS.find((row) => row.kind === kind);
var LEGACY_GUIDE_PENDING_ROWS = Object.freeze([
  {
    // Gameplay pauses itself when the tab is hidden, the app is backgrounded or
    // the window loses focus, and only Resume continues it. The Pause card is
    // unchanged and no existing row says anything the behaviour contradicts;
    // the row below needs a guide icon, and icon construction is an open
    // owner pick, so the row waits for it instead of borrowing a wrong glyph.
    blockedOn: "guide-icon-construction",
    id: "auto-pause",
    reasonId: "auto-pause-row-needs-owner-icon-pick"
  }
]);
var LEGACY_GUIDE_KEY_BINDINGS = Object.freeze([
  { does: "to move", expectedAction: "move", keys: ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"], label: "Arrow keys" },
  { does: "to move", expectedAction: "move", keys: ["w", "a", "s", "d"], label: "WASD" },
  { does: "pauses", expectedAction: "pause", keys: ["p"], label: "P" },
  { does: "goes back", expectedAction: null, keys: ["Escape"], label: "Esc" },
  { does: "twice quits while paused", expectedAction: "quit", keys: ["q"], label: "Q" }
]);

// src/legacy-runtime/legacyFirstTimeCards.ts
var FIRST_TIME_CARD_REVISION = 1;
var FIRST_TIME_AUTO_DISMISS_MS = 4500;
var MARKER = "New";
var ACTION = "Got it";
var guideRow = (id) => LEGACY_GUIDE_ROWS.find((row) => row.id === id);
var mechanicToken = (id, event, priority) => Object.freeze({
  id,
  trigger: Object.freeze({ kind: "first-occurrence", event }),
  repeat: "once",
  revision: FIRST_TIME_CARD_REVISION,
  order: priority,
  copy: Object.freeze({
    titleKey: `firsttime.${id}.title`,
    bodyKey: `firsttime.${id}.body`,
    continueKey: `firsttime.${id}.continue`
  })
});
var coach = (target, label, ring = "dotted") => Object.freeze({ target, label, ring });
var shardRow = resolveLegacyGuideHazardRow("shard");
var LEGACY_FIRST_TIME_CARDS = Object.freeze([
  Object.freeze({
    // Level-1 control hint (account-wide per input class, own presenter: src/render/legacyControlHintOverlay.ts). Flag on (slice 9) it is a
    // card with this copy (the twin-stars goal line); flag off it stays the unchanged pill.
    id: "level-1.controls",
    token: LEGACY_CONTROL_HINT_TOKEN,
    priority: 0,
    touches: Object.freeze([]),
    store: "account-by-input",
    countsTowardCaps: false,
    notice: Object.freeze({
      marker: MARKER,
      heading: guideRow("move").heading,
      body: LEGACY_CONTROL_HINT_CARD_COPY_NEUTRAL,
      actionLabel: ACTION,
      bodyByInput: Object.freeze({
        touch: LEGACY_CONTROL_HINT_CARD_COPY_TOUCH,
        mouse: LEGACY_CONTROL_HINT_CARD_COPY_MOUSE,
        keys: LEGACY_CONTROL_HINT_CARD_COPY_KEYS,
        neutral: LEGACY_CONTROL_HINT_CARD_COPY_NEUTRAL
      })
    }),
    coach: null,
    guideRowId: "move"
  }),
  Object.freeze({
    id: "mechanic.locked-gate",
    token: mechanicToken("mechanic.locked-gate", "mechanic-touch.locked-gate", 1),
    priority: 1,
    touches: Object.freeze(["shard-level-start", "shard-pickup", "locked-star-step"]),
    store: "account",
    countsTowardCaps: true,
    notice: Object.freeze({ marker: MARKER, heading: shardRow.heading, body: shardRow.text, actionLabel: ACTION }),
    coach: coach("next-untaken-shard", "Take this next"),
    guideRowId: "hazard-shard"
  }),
  Object.freeze({
    id: "mechanic.switch",
    token: mechanicToken("mechanic.switch", "mechanic-touch.switch", 3),
    priority: 3,
    touches: Object.freeze(["switch-trigger"]),
    store: "account",
    countsTowardCaps: true,
    notice: Object.freeze({
      marker: MARKER,
      heading: "Switch",
      body: guideRow("bleed-gate").text,
      actionLabel: ACTION
    }),
    // The pill alone (no dotted ring) on the opened edge (Zac 2026-12-09).
    coach: coach("opened-border-cell", "Open edge", "none"),
    guideRowId: "bleed-gate"
  }),
  Object.freeze({
    id: "mechanic.wrap",
    token: mechanicToken("mechanic.wrap", "mechanic-touch.wrap", 4),
    priority: 4,
    touches: Object.freeze(["wrap-step"]),
    store: "account",
    countsTowardCaps: true,
    notice: Object.freeze({
      marker: MARKER,
      heading: guideRow("wrap").heading,
      body: guideRow("wrap").text,
      actionLabel: ACTION
    }),
    // No label and, since the edge coach went pill-only (Zac 2026-12-09), no ring: the card alone explains it. The mark is
    // kept (drawing nothing) so the card still keeps clear of the edge cell the player walked off.
    coach: coach("wrapped-edge-cell", "", "none"),
    guideRowId: "wrap"
  }),
  Object.freeze({
    id: "tip.trail",
    token: mechanicToken("tip.trail", "mechanic-touch.trail", 5),
    priority: 5,
    touches: Object.freeze(["trail-backstep"]),
    store: "account",
    countsTowardCaps: true,
    notice: Object.freeze({ marker: MARKER, heading: guideRow("trail").heading, body: "Stepping back lays star dust too, so your trail always shows your last steps.", actionLabel: ACTION }),
    coach: null,
    guideRowId: "trail"
  }),
  Object.freeze({
    // Level-1 goal coach: after the control hint is dismissed, a dotted ring on the twin stars. Part of the level-1
    // sequence with the control hint, so it is exempt from the caps like the hint.
    id: "level-1.goal",
    token: mechanicToken("level-1.goal", "level-1.control-hint-dismissed", 6),
    priority: 6,
    touches: Object.freeze(["control-hint-dismissed"]),
    store: "account",
    countsTowardCaps: false,
    notice: null,
    coach: coach("goal-stars", "Reach these"),
    guideRowId: "goal"
  }),
  Object.freeze({
    // Coins (MAZER-ECON-002): optional pickups, so the lowest priority; no ring (a coin is not a route).
    id: "mechanic.coin",
    token: mechanicToken("mechanic.coin", "mechanic-touch.coin", 7),
    priority: 7,
    touches: Object.freeze(["coin-level-start", "coin-pickup"]),
    store: "account",
    countsTowardCaps: true,
    notice: Object.freeze({ marker: MARKER, heading: LEGACY_GUIDE_COIN_ROW.heading, body: LEGACY_GUIDE_COIN_ROW.text, actionLabel: ACTION }),
    coach: null,
    guideRowId: "coin"
  })
]);
var LEGACY_FIRST_TIME_LIVE_CARD_IDS = Object.freeze([
  "mechanic.wrap",
  "mechanic.switch",
  "tip.trail",
  "level-1.goal",
  "mechanic.locked-gate",
  "mechanic.coin"
]);
var LEGACY_FIRST_TIME_TUTORIAL_REGISTRY = Object.freeze({
  schemaVersion: 1,
  tokens: Object.freeze(LEGACY_FIRST_TIME_CARDS.filter((card) => card.store === "account").map((card) => card.token))
});

// src/legacy-runtime/legacyShardHint.ts
var SHARD_HINT_KEYS = Object.freeze({ first: "shard.first", unlocked: "shard.unlocked" });
var SHARD_UNLOCKED_NOTICE = Object.freeze({
  title: "Open",
  body: "Star unlocked. Head for the end.",
  autoDismissMs: FIRST_TIME_AUTO_DISMISS_MS,
  tone: "success"
});
var resolveHazardPreviewSeedRecord = (level) => {
  const at2 = toHazardScheduleLevel(level);
  const stage = resolveScheduledStage(Math.max(0, at2 - 1));
  return {
    v: HAZARD_EXPOSURE_RECORD_VERSION,
    stage,
    introsShown: HAZARD_EXPOSURE_KIND_ORDER.slice(0, stage),
    tierPipThrough: 0
  };
};

// src/legacy-runtime/legacyBleedGates.ts
var BLEED_GATE_FIRST_LEVEL = 20;
var BLEED_GATE_CHANCE_START = 0.3;
var BLEED_GATE_CHANCE_TOP = 0.7;
var BLEED_GATE_CHANCE_TOP_LEVEL = 100;
var BLEED_GATE_MIN_PATH_DISTANCE = 8;
var BLEED_GATE_MIN_PATH_DISTANCE_SHARE = 0.15;
var resolveBleedGateChance = (level) => {
  if (!Number.isFinite(level) || level < BLEED_GATE_FIRST_LEVEL) {
    return 0;
  }
  const span = BLEED_GATE_CHANCE_TOP_LEVEL - BLEED_GATE_FIRST_LEVEL;
  const t = Math.min(1, (Math.trunc(level) - BLEED_GATE_FIRST_LEVEL) / span);
  return BLEED_GATE_CHANCE_START + (BLEED_GATE_CHANCE_TOP - BLEED_GATE_CHANCE_START) * t;
};
var hashLevel = (level) => {
  let value = (Math.trunc(level) ^ 1779033703) >>> 0;
  value ^= value >>> 16;
  value = Math.imul(value, 2146121005) >>> 0;
  value ^= value >>> 15;
  value = Math.imul(value, 2221713035) >>> 0;
  value ^= value >>> 16;
  return value >>> 0;
};
var isBleedGateLevel = (level) => hashLevel(level) / 4294967296 < resolveBleedGateChance(level);
var isSwitchGuaranteeLevel = (level) => Number.isFinite(level) && isBleedGateLevel(level);
var isOpen = (grid, x, y) => grid[y]?.[x] === true;
var measureBleedGateDistanceField = (grid, sources, closedKeys = /* @__PURE__ */ new Set()) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const dist = new Int32Array(width * height).fill(-1);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;
  for (const source of sources) {
    if (isOpen(grid, source.x, source.y)) {
      const index2 = source.y * width + source.x;
      if (dist[index2] === -1) {
        dist[index2] = 0;
        queue[tail++] = index2;
      }
    }
  }
  const visit = (from, x, y) => {
    if (!isOpen(grid, x, y)) {
      return;
    }
    const index2 = y * width + x;
    if (dist[index2] === -1) {
      dist[index2] = dist[from] + 1;
      queue[tail++] = index2;
    }
  };
  while (head < tail) {
    const current = queue[head++];
    const x = current % width;
    const y = (current - x) / width;
    if (x > 0) {
      visit(current, x - 1, y);
    } else if (!closedKeys.has(`horizontal:${y}`)) {
      visit(current, width - 1, y);
    }
    if (x < width - 1) {
      visit(current, x + 1, y);
    } else if (!closedKeys.has(`horizontal:${y}`)) {
      visit(current, 0, y);
    }
    if (y > 0) {
      visit(current, x, y - 1);
    } else if (!closedKeys.has(`vertical:${x}`)) {
      visit(current, x, height - 1);
    }
    if (y < height - 1) {
      visit(current, x, y + 1);
    } else if (!closedKeys.has(`vertical:${x}`)) {
      visit(current, x, 0);
    }
  }
  return dist;
};
var resolveLegacyBleedGateHiddenGrid = (grid, gates, litKeys = /* @__PURE__ */ new Set()) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const hidden = grid.map((row) => [...row]);
  for (const gate of gates) {
    if (litKeys.has(bleedGateKey(gate))) {
      continue;
    }
    for (const cell of resolveLegacyBleedGateBorderCells(gate, width, height)) {
      if (hidden[cell.y]) {
        hidden[cell.y][cell.x] = false;
      }
    }
  }
  return hidden;
};
var countReached2 = (field) => {
  let count = 0;
  for (const value of field) {
    if (value >= 0) {
      count += 1;
    }
  }
  return count;
};
var inBoardNeighbors = (grid, cell) => [
  { x: cell.x - 1, y: cell.y },
  { x: cell.x + 1, y: cell.y },
  { x: cell.x, y: cell.y - 1 },
  { x: cell.x, y: cell.y + 1 }
].filter((point) => isOpen(grid, point.x, point.y));
var resolveLegacyBleedGateCapSafetyGrid = (grid) => (
  // listBleedPaths only reads the grid (its parameter type is just not readonly).
  resolveLegacyBleedGateHiddenGrid(grid, listBleedPaths(grid))
);
var isLegacyBleedGateTileCapSafe = (safetyGrid, cell) => inBoardNeighbors(safetyGrid, cell).length >= 2;
var areLegacyBleedGatesCapSafe = (grid, gates) => {
  const worst = resolveLegacyBleedGateHiddenGrid(grid, gates);
  return gates.every((gate) => inBoardNeighbors(worst, gate).length >= 2);
};
var placeLegacyBleedGateWithin = (maze, only, closed = [], taken = []) => {
  const { width, height, start, goal } = maze;
  const grid = closed.length > 0 ? resolveLegacyBleedGateHiddenGrid(maze.grid, closed) : maze.grid;
  const isTaken = (x, y) => taken.some((tile) => tile.x === x && tile.y === y);
  const paths = listBleedPaths(grid);
  if (paths.length === 0) {
    return null;
  }
  const allOpen = measureBleedGateDistanceField(grid, [start]);
  const goalIndex = goal.y * width + goal.x;
  const openSteps = allOpen[goalIndex];
  if (openSteps < 0) {
    return null;
  }
  const totalReached = countReached2(allOpen);
  const capSafety = resolveLegacyBleedGateCapSafetyGrid(maze.grid);
  const candidates = [];
  for (const path of paths) {
    if (only !== null && (path.axis !== only.axis || path.line !== only.line)) {
      continue;
    }
    const hidden = resolveLegacyBleedGateHiddenGrid(grid, [path]);
    const borders = resolveLegacyBleedGateBorderCells(path, width, height);
    if (borders.some((cell) => cell.x === start.x && cell.y === start.y || cell.x === goal.x && cell.y === goal.y || isTaken(cell.x, cell.y))) {
      continue;
    }
    const hiddenFromStart = measureBleedGateDistanceField(hidden, [start]);
    const hiddenSteps = hiddenFromStart[goalIndex];
    if (hiddenSteps <= openSteps || countReached2(hiddenFromStart) !== totalReached - 2) {
      continue;
    }
    candidates.push({ path, hidden, hiddenFromStart, hiddenSteps });
  }
  candidates.sort((a, b) => b.hiddenSteps - a.hiddenSteps);
  for (const candidate of candidates) {
    const { path, hidden, hiddenFromStart, hiddenSteps } = candidate;
    const borders = resolveLegacyBleedGateBorderCells(path, width, height);
    const mouths = borders.flatMap((cell) => inBoardNeighbors(hidden, cell));
    const fromMouths = measureBleedGateDistanceField(hidden, mouths);
    const toGoal = measureBleedGateDistanceField(grid, [goal]);
    const hiddenToGoal = measureBleedGateDistanceField(hidden, [goal]);
    const minDistance = Math.max(
      BLEED_GATE_MIN_PATH_DISTANCE,
      Math.ceil(BLEED_GATE_MIN_PATH_DISTANCE_SHARE * hiddenSteps)
    );
    let best = null;
    for (let index2 = 0; index2 < width * height; index2 += 1) {
      const x = index2 % width;
      const y = (index2 - x) / width;
      if (!hidden[y][x] || x === start.x && y === start.y || x === goal.x && y === goal.y) {
        continue;
      }
      if (only !== null && (x !== only.x || y !== only.y) || isTaken(x, y)) {
        continue;
      }
      const reach = hiddenFromStart[index2];
      const distance = fromMouths[index2];
      const rest = toGoal[index2];
      if (reach < 0 || rest < 0 || distance < minDistance) {
        continue;
      }
      const gatedRoute = reach + rest;
      if (gatedRoute >= hiddenSteps || gatedRoute <= openSteps || reach + hiddenToGoal[index2] <= hiddenSteps) {
        continue;
      }
      if (!isLegacyBleedGateTileCapSafe(capSafety, { x, y })) {
        continue;
      }
      const spur = inBoardNeighbors(capSafety, { x, y }).some((next) => inBoardNeighbors(capSafety, next).length === 1);
      if (best === null || spur && !best.spur || spur === best.spur && gatedRoute < best.gatedRoute || spur === best.spur && gatedRoute === best.gatedRoute && distance > best.distance) {
        best = { index: index2, gatedRoute, spur, distance };
      }
    }
    if (best !== null) {
      const x = best.index % width;
      const y = (best.index - x) / width;
      return {
        gate: {
          axis: path.axis,
          line: path.line,
          x,
          y,
          pathDistance: best.distance,
          ungatedSaving: hiddenSteps - openSteps,
          gatedSaving: hiddenSteps - best.gatedRoute
        },
        hiddenSteps,
        gatedRouteSteps: best.gatedRoute,
        openSteps
      };
    }
  }
  return null;
};
var BLEED_GATE_MAX_PER_MAZE = 4;
var placeLegacyBleedGateSet = (maze, count, hints) => {
  const placements = [];
  const wanted = hints ? hints.length : Math.min(BLEED_GATE_MAX_PER_MAZE, Math.max(0, Math.trunc(count)));
  for (let index2 = 0; index2 < wanted; index2 += 1) {
    const closed = placements.map((placement2) => placement2.gate);
    const placement = placeLegacyBleedGateWithin(maze, hints ? hints[index2] : null, closed, closed);
    if (placement === null) {
      if (hints) {
        return null;
      }
      break;
    }
    placements.push(placement);
  }
  return placements;
};
var resolveLegacyBleedGatesForLevel = (level, maze, count = 1) => {
  if (!isBleedGateLevel(level)) {
    return [];
  }
  return (placeLegacyBleedGateSet(maze, count) ?? []).map((placement) => placement.gate);
};
var measureLegacyBleedGateWrapPenalty = (maze, hint, count = 1) => {
  const hints = hint ? Array.isArray(hint) ? hint : [hint] : null;
  const placements = hints !== null && hints.length === 0 ? null : placeLegacyBleedGateSet(maze, count, hints);
  if (placements === null || placements.length === 0) {
    return { penalty: 0, gate: null, gates: [] };
  }
  const gates = placements.map((placement) => placement.gate);
  const first = placements[0];
  if (placements.length === 1) {
    return { penalty: Math.max(0, first.gatedRouteSteps - first.openSteps), gate: first.gate, gates };
  }
  const route = resolveLegacyBleedGateRoute({ ...maze, bleedGates: gates });
  return { penalty: route === null ? 0 : Math.max(0, route.steps - first.openSteps), gate: first.gate, gates };
};
var resolveLegacyBleedGateRoute = (maze, litKeys = /* @__PURE__ */ new Set()) => {
  const { width, grid, start, goal } = maze;
  const gates = maze.bleedGates ?? [];
  const goalIndex = goal.y * width + goal.x;
  const fields = /* @__PURE__ */ new Map();
  const fieldFrom = (from, lit) => {
    const key = `${from.x},${from.y}|${[...lit].sort().join(";")}`;
    let field = fields.get(key);
    if (field === void 0) {
      field = measureBleedGateDistanceField(resolveLegacyBleedGateHiddenGrid(grid, gates, lit), [from]);
      fields.set(key, field);
    }
    return field;
  };
  const solve = (from, lit) => {
    const field = fieldFrom(from, lit);
    let best = field[goalIndex] >= 0 ? { via: null, steps: field[goalIndex] } : null;
    for (const gate of gates) {
      if (lit.has(bleedGateKey(gate))) {
        continue;
      }
      const reach = field[gate.y * width + gate.x];
      if (reach < 0 || best !== null && reach >= best.steps) {
        continue;
      }
      const rest = solve(gate, /* @__PURE__ */ new Set([...lit, bleedGateKey(gate)]));
      if (rest !== null && (best === null || reach + rest.steps < best.steps)) {
        best = { via: { x: gate.x, y: gate.y }, steps: reach + rest.steps };
      }
    }
    return best;
  };
  return solve(start, litKeys);
};

// src/legacy-runtime/legacyHudArrangement.ts
var LEGACY_HUD_ARRANGEMENT_DEFAULT = Object.freeze({ keyPill: "coin", coins: true });
var arrangement = LEGACY_HUD_ARRANGEMENT_DEFAULT;
var getLegacyHudArrangement = () => arrangement;
var resolveLegacyShardHudCorner = (hud = arrangement) => hud.keyPill === "coin" ? "left" : "right";

// src/legacy-runtime/legacyLitStateSolver.ts
var index = (width, point) => point.y * width + point.x;
var solveLitState = (maze, keys) => {
  const { width, grid, start, goal, gates } = maze;
  let bfsRuns = 0;
  const reachWith = (litKeys) => {
    bfsRuns += 1;
    return measureBleedGateDistanceField(resolveLegacyBleedGateHiddenGrid(grid, gates, litKeys), [start]);
  };
  const lit = /* @__PURE__ */ new Set();
  const litOrder = [];
  let next = 0;
  let reach = reachWith(lit);
  for (; ; ) {
    while (next < keys.length && reach[index(width, keys[next])] >= 0) {
      next += 1;
    }
    const newlyLit = gates.map((gate, gateIndex) => ({ gate, gateIndex })).filter(({ gate }) => !lit.has(bleedGateKey(gate)) && reach[index(width, gate)] >= 0);
    if (newlyLit.length === 0) {
      break;
    }
    for (const { gate, gateIndex } of newlyLit) {
      lit.add(bleedGateKey(gate));
      litOrder.push(gateIndex);
    }
    reach = reachWith(lit);
  }
  const keysTaken = next;
  const goalReached = keysTaken === keys.length && reach[index(width, goal)] >= 0;
  const allKeys = new Set(gates.map((gate) => bleedGateKey(gate)));
  const allLit = reachWith(allKeys);
  const deadlocked = [];
  const selfLocked = [];
  gates.forEach((gate, gateIndex) => {
    if (lit.has(bleedGateKey(gate)) || allLit[index(width, gate)] < 0) return;
    deadlocked.push(gateIndex);
    const withOwn = new Set(lit);
    withOwn.add(bleedGateKey(gate));
    if (reachWith(withOwn)[index(width, gate)] >= 0) selfLocked.push(gateIndex);
  });
  const oneUnlit = gates.map((gate) => {
    const others = new Set(allKeys);
    others.delete(bleedGateKey(gate));
    return reachWith(others);
  });
  const requires = keys.map((key) => gates.map((_, gateIndex) => gateIndex).filter((gateIndex) => oneUnlit[gateIndex][index(width, key)] < 0));
  return {
    solvable: goalReached,
    litOrder,
    keysTaken,
    stuck: goalReached ? null : keysTaken < keys.length ? "key" : "goal",
    requires,
    deadlocked,
    selfLocked,
    bfsRuns
  };
};

// src/legacy-runtime/legacyGatedKeyPlan.ts
var GATED_KEY_MIN_STRANDED = 8;
var GATED_KEY_MAX_STRANDED_SHARE = 0.4;
var GATED_KEY_MIN_WALL_GAP = 4;
var GATED_KEY_VERIFY_LIMIT = 12;
var isOpen2 = (grid, x, y) => grid[y]?.[x] === true;
var same = (a, b) => a.x === b.x && a.y === b.y;
var idx = (width, p) => p.y * width + p.x;
var at = (width, cell) => ({ x: cell % width, y: Math.floor(cell / width) });
var manhattan = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
var inBoardNeighbors2 = (grid, cell) => [
  { x: cell.x - 1, y: cell.y },
  { x: cell.x + 1, y: cell.y },
  { x: cell.x, y: cell.y - 1 },
  { x: cell.x, y: cell.y + 1 }
].filter((point) => isOpen2(grid, point.x, point.y));
var isSpurTile = (grid, cell) => inBoardNeighbors2(grid, cell).some((next) => inBoardNeighbors2(grid, next).length === 1);
var withWall = (grid, wall) => grid.map((row, y) => y === wall.y ? row.map((open, x) => open && x !== wall.x) : [...row]);
var isStraightConnector = (grid, cell) => {
  const left = isOpen2(grid, cell.x - 1, cell.y);
  const right = isOpen2(grid, cell.x + 1, cell.y);
  const up = isOpen2(grid, cell.x, cell.y - 1);
  const down = isOpen2(grid, cell.x, cell.y + 1);
  return left && right && !up && !down || up && down && !left && !right;
};
var resolveCutVertexReach = (grid, start) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const count = width * height;
  const reached = new Uint8Array(count);
  const disc = new Int32Array(count).fill(-1);
  const low = new Int32Array(count);
  const parent = new Int32Array(count).fill(-1);
  const size = new Int32Array(count);
  const order = new Int32Array(count);
  const open = (i) => grid[Math.floor(i / width)]?.[i % width] === true;
  const neighbor = (i, k) => {
    const x = i % width;
    const y = (i - x) / width;
    if (k === 0) return y * width + (x > 0 ? x - 1 : width - 1);
    if (k === 1) return y * width + (x < width - 1 ? x + 1 : 0);
    if (k === 2) return (y > 0 ? y - 1 : height - 1) * width + x;
    return (y < height - 1 ? y + 1 : 0) * width + x;
  };
  const root = start.y * width + start.x;
  if (count > 0 && start.x >= 0 && start.x < width && start.y >= 0 && start.y < height && open(root)) {
    const stack = new Int32Array(count);
    const next = new Uint8Array(count);
    let time = 0;
    let top = 0;
    stack[top++] = root;
    disc[root] = time;
    low[root] = time;
    order[time] = root;
    time += 1;
    while (top > 0) {
      const u = stack[top - 1];
      if (next[u] < 4) {
        const v = neighbor(u, next[u]);
        next[u] = next[u] + 1;
        if (v === u || !open(v) || v === parent[u]) continue;
        if (disc[v] === -1) {
          parent[v] = u;
          disc[v] = time;
          low[v] = time;
          order[time] = v;
          time += 1;
          stack[top++] = v;
        } else if (disc[v] < low[u]) {
          low[u] = disc[v];
        }
        continue;
      }
      top -= 1;
      size[u] = time - disc[u];
      const p = parent[u];
      if (p >= 0 && low[u] < low[p]) low[p] = low[u];
    }
    for (let i = 0; i < time; i += 1) reached[order[i]] = 1;
  }
  return {
    reached,
    lost: (cell, visit) => {
      if (cell === root || disc[cell] < 0) return;
      for (let k = 0; k < 4; k += 1) {
        const v = neighbor(cell, k);
        if (parent[v] !== cell || low[v] < disc[cell]) continue;
        let twin = false;
        for (let j = 0; j < k; j += 1) if (neighbor(cell, j) === v) twin = true;
        if (twin) continue;
        const from = disc[v];
        for (let t = from; t < from + size[v]; t += 1) visit(order[t]);
      }
    }
  };
};
var shortestPath = (grid, from, to) => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const parent = new Int32Array(width * height).fill(-2);
  const dist = new Int32Array(width * height).fill(-1);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;
  for (const point of from) {
    const i = idx(width, point);
    if (isOpen2(grid, point.x, point.y) && parent[i] === -2) {
      parent[i] = -1;
      dist[i] = 0;
      queue[tail++] = i;
    }
  }
  while (head < tail) {
    const current = queue[head++];
    const x = current % width;
    const y = (current - x) / width;
    const steps = [
      [x > 0 ? x - 1 : width - 1, y],
      [x < width - 1 ? x + 1 : 0, y],
      [x, y > 0 ? y - 1 : height - 1],
      [x, y < height - 1 ? y + 1 : 0]
    ];
    for (const [nx, ny] of steps) {
      const i = ny * width + nx;
      if (isOpen2(grid, nx, ny) && parent[i] === -2) {
        parent[i] = current;
        dist[i] = dist[current] + 1;
        queue[tail++] = i;
      }
    }
  }
  let end = -1;
  for (const point of to) {
    const i = idx(width, point);
    if (dist[i] >= 0 && (end < 0 || dist[i] < dist[end])) end = i;
  }
  if (end < 0) return null;
  const out = [];
  for (let cell = end; cell !== -1; cell = parent[cell]) out.push(cell);
  return out;
};
var withWallGraph = (base, wall) => {
  const lists = /* @__PURE__ */ new Map();
  const listOf = (cell) => {
    if (cell === wall) {
      base.neighbors(cell);
      return [];
    }
    const full = base.neighbors(cell);
    if (!full.includes(wall)) return full;
    let list = lists.get(cell);
    if (list === void 0) {
      list = full.filter((other) => other !== wall);
      lists.set(cell, list);
    }
    return list;
  };
  const wallWalkable = base.isWalkable(wall);
  return {
    contract: base.contract,
    width: base.width,
    height: base.height,
    cellCount: base.cellCount,
    walkableCellCount: base.walkableCellCount - (wallWalkable ? 1 : 0),
    cellId: (x, y) => base.cellId(x, y),
    cellX: (cell) => base.cellX(cell),
    cellY: (cell) => base.cellY(cell),
    isWalkable: (cell) => cell !== wall && base.isWalkable(cell),
    moveTarget: (cell, direction) => {
      const target = base.moveTarget(cell, direction);
      return cell === wall || target === wall ? -1 : target;
    },
    neighbors: listOf,
    degree: (cell) => listOf(cell).length,
    isJunction: (cell) => listOf(cell).length >= 3,
    isDeadEnd: (cell) => cell !== wall && base.isWalkable(cell) && listOf(cell).length <= 1
  };
};
var pickRegionKey = (graph, litGrid, start, goal, region, wall, forbidden, hudKeepOut) => {
  const width = litGrid[0]?.length ?? 0;
  const rules = createShardPlacementRules(graph, {
    start: graph.cellId(start.x, start.y),
    goal: graph.cellId(goal.x, goal.y),
    count: 1,
    profile: resolveShardPlacementProfile("play", graph, hudKeepOut, resolveLegacyShardHudCorner())
  });
  const d = rules.startGoalDistance;
  const range = resolveShardDetourRange(d, rules.deepestDetour);
  const gapOf = (cell) => Math.abs(graph.cellX(cell) - wall.x) + Math.abs(graph.cellY(cell) - wall.y);
  const detourGapOf = (cell) => {
    const detour = rules.fromStart[cell] + rules.toGoal[cell] - d;
    return detour < range.min ? range.min - detour : detour > range.max ? detour - range.max : 0;
  };
  const deadEnds = [...new Set(rules.rankCandidates(region, []).flat())].filter((cell) => !forbidden.has(cell) && graph.degree(cell) === 1 && gapOf(cell) > 1);
  const starNearOf = (cell) => rules.toGoal[cell] >= 0 && rules.toGoal[cell] < GATED_KEY_MIN_WALL_GAP ? 1 : 0;
  let best = null;
  for (const cell of deadEnds) {
    const near = gapOf(cell) < GATED_KEY_MIN_WALL_GAP ? 1 : 0;
    const star = starNearOf(cell);
    const gap = detourGapOf(cell);
    const a = rules.fromStart[cell];
    if (best === null || near < best.near || near === best.near && (star < best.star || star === best.star && (gap < best.gap || gap === best.gap && (a > best.a || a === best.a && cell < best.cell)))) {
      best = { cell, near, star, gap, a };
    }
  }
  if (best !== null) {
    return { key: at(width, best.cell), corridor: false, detourGap: best.gap };
  }
  const fromWall = measureBleedGateDistanceField(litGrid, inBoardNeighbors2(litGrid, wall));
  let corridor = null;
  for (const cell of region) {
    if (forbidden.has(cell) || gapOf(cell) < GATED_KEY_MIN_WALL_GAP) continue;
    const steps = fromWall[cell];
    if (steps < 0) continue;
    const star = starNearOf(cell);
    const hud = rules.hudCells.has(cell) ? 1 : 0;
    if (corridor === null || star < corridor.star || star === corridor.star && (hud < corridor.hud || hud === corridor.hud && (steps > corridor.steps || steps === corridor.steps && cell < corridor.cell))) {
      corridor = { cell, star, hud, steps };
    }
  }
  return corridor === null ? null : { key: at(width, corridor.cell), corridor: true, detourGap: detourGapOf(corridor.cell) };
};
var resolveLegacyGatedKeyReservedCells = (maze, grid, gates) => {
  const { width, height } = maze;
  const reserved = /* @__PURE__ */ new Set([idx(width, maze.start), idx(width, maze.goal)]);
  for (const gate of gates) {
    reserved.add(idx(width, gate));
    for (const border of resolveLegacyBleedGateBorderCells(gate, width, height)) {
      reserved.add(idx(width, border));
      for (const mouth of inBoardNeighbors2(grid, border)) reserved.add(idx(width, mouth));
    }
  }
  return reserved;
};
var pickSwitchTile2 = (grid, fromField, allowed, minSteps, onRoute) => {
  const width = grid[0]?.length ?? 0;
  const capSafety = resolveLegacyBleedGateCapSafetyGrid(grid);
  let best = null;
  for (const cell of allowed) {
    const steps = fromField[cell];
    if (steps < 1) continue;
    if (!isLegacyBleedGateTileCapSafe(capSafety, at(width, cell))) continue;
    const off = onRoute(cell) ? 1 : 0;
    const meets = steps >= minSteps ? 0 : 1;
    const dead = isSpurTile(capSafety, at(width, cell)) ? 0 : 1;
    const wins = best === null || off < best.off || off === best.off && meets < best.meets || off === best.off && meets === best.meets && meets === 1 && steps > best.steps || off === best.off && meets === best.meets && meets === 0 && (dead < best.dead || dead === best.dead && (steps < best.steps || steps === best.steps && cell < best.cell));
    if (wins) best = { cell, off, meets, dead, steps };
  }
  return best === null ? null : at(width, best.cell);
};
var pickStartSideSwitchTile = (litGrid, nothingLit, borders, start, goal, allowed, cutWalk) => {
  const width = litGrid[0]?.length ?? 0;
  const mouths = borders.flatMap((cell) => inBoardNeighbors2(nothingLit, cell));
  const fromMouths = measureBleedGateDistanceField(nothingLit, mouths);
  const unlitFromStart = measureBleedGateDistanceField(nothingLit, [start]);
  const unlitToGoal = measureBleedGateDistanceField(nothingLit, [goal]);
  const litFromStart = measureBleedGateDistanceField(litGrid, [start]);
  const litToGoal = measureBleedGateDistanceField(litGrid, [goal]);
  const goalCell = idx(width, goal);
  const openSteps = litFromStart[goalCell];
  const hiddenSteps = unlitFromStart[goalCell];
  const minDistance = Math.max(
    BLEED_GATE_MIN_PATH_DISTANCE,
    Math.ceil(BLEED_GATE_MIN_PATH_DISTANCE_SHARE * Math.max(0, hiddenSteps >= 0 ? hiddenSteps : cutWalk))
  );
  const far = litFromStart.length;
  const capSafety = resolveLegacyBleedGateCapSafetyGrid(nothingLit);
  let best = null;
  for (const cell of allowed) {
    const reach = unlitFromStart[cell];
    if (reach < 1 || cell === goalCell) continue;
    if (!isLegacyBleedGateTileCapSafe(capSafety, at(width, cell))) continue;
    const distance = fromMouths[cell] >= 0 ? fromMouths[cell] : far;
    const gatedRoute = litToGoal[cell] >= 0 ? reach + litToGoal[cell] : far;
    const onLit = openSteps >= 0 && gatedRoute <= openSteps;
    const onUnlit = hiddenSteps >= 0 && unlitToGoal[cell] >= 0 && reach + unlitToGoal[cell] <= hiddenSteps;
    const off = onLit || onUnlit ? 1 : 0;
    const pays = hiddenSteps < 0 || gatedRoute < hiddenSteps ? 0 : 1;
    const meets = distance >= minDistance && pays === 0 ? 0 : 1;
    const dead = isSpurTile(capSafety, at(width, cell)) ? 0 : 1;
    const rank = meets === 0 ? [off, 0, dead, gatedRoute, -distance, cell] : [off, 1, pays, -distance, 0, cell];
    if (best === null || lexLess(rank, best.rank)) best = { cell, rank };
  }
  return best === null ? null : at(width, best.cell);
};
var lexLess = (a, b) => {
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
};
var checkLegacyGatedKeyPlan = (maze, grid, gates, steps, keys, ungated) => {
  if (!areLegacyBleedGatesCapSafe(grid, gates)) return null;
  const solve = solveLitState({ width: maze.width, grid, start: maze.start, goal: maze.goal, gates }, keys);
  if (!solve.solvable || solve.deadlocked.length > 0 || keys.length !== ungated + steps.length) return null;
  for (let j = 0; j < steps.length; j += 1) {
    if (!solve.requires[ungated + j].includes(steps[j].gateIndex)) return null;
  }
  for (let j = 0; j < ungated; j += 1) {
    if (solve.requires[j].length > 0) return null;
  }
  return solve;
};
var placeUngatedKeys = (maze, grid, gates, gatedKeys, count) => {
  if (count <= 0) return [];
  const { width, height, start, goal } = maze;
  const graph = createHazardGraph({ width, height, grid });
  const rules = createShardPlacementRules(graph, {
    start: graph.cellId(start.x, start.y),
    goal: graph.cellId(goal.x, goal.y),
    count,
    profile: resolveShardPlacementProfile("play", graph, maze.hudKeepOut, resolveLegacyShardHudCorner())
  });
  const unlitReach = measureBleedGateDistanceField(resolveLegacyBleedGateHiddenGrid(grid, gates), [start]);
  const busy = resolveLegacyGatedKeyReservedCells(maze, grid, gates);
  for (const key of gatedKeys) busy.add(idx(width, key));
  const busyPoints = [...busy].map((cell) => at(width, cell));
  const pool = [];
  for (let cell = 0; cell < graph.cellCount; cell += 1) {
    if (graph.isWalkable(cell) && !busy.has(cell) && unlitReach[cell] >= 1) pool.push(cell);
  }
  const prefix = [];
  while (prefix.length < count) {
    const left = pool.filter((cell) => !prefix.includes(cell));
    if (left.length === 0) return null;
    const tier = rules.rankCandidates(left, prefix)[0];
    let next;
    if (tier && tier.length > 0) {
      next = [...tier].sort((a, b) => rules.fromStart[a] - rules.fromStart[b] || a - b)[0];
    } else {
      const others = [...busyPoints, ...prefix.map((c) => at(width, c))];
      const clear = (cell) => others.every((point) => manhattan(point, at(width, cell)) >= GATED_KEY_MIN_WALL_GAP);
      const order = (a, b) => unlitReach[b] - unlitReach[a] || a - b;
      next = left.filter((cell) => graph.degree(cell) === 1 && clear(cell)).sort(order)[0] ?? left.filter(clear).sort(order)[0] ?? [...left].sort(order)[0];
    }
    if (next === void 0) return null;
    prefix.push(next);
  }
  return prefix.map((cell) => at(width, cell));
};
var resolveLegacyGatedKeyPlan = (maze, keyCount, options = {}) => {
  const source = maze.bleedGates ?? [];
  if (source.length === 0 || !(keyCount >= 1)) return null;
  const { width, height, start, goal } = maze;
  const wanted = Math.min(Math.floor(keyCount), source.length);
  let floor = 0;
  for (const row of maze.grid) for (const open of row) if (open) floor += 1;
  const maxStranded = Math.floor(GATED_KEY_MAX_STRANDED_SHARE * floor);
  const isEdge = (i) => i % width === 0 || i % width === width - 1 || i < width || i >= width * (height - 1);
  let grid = maze.grid.map((row) => [...row]);
  let gates = source.map((gate) => ({ ...gate }));
  const steps = [];
  let lastRegion = [];
  while (steps.length < wanted) {
    const usedGates = new Set(steps.map((step) => step.gateIndex));
    const taken = /* @__PURE__ */ new Set([
      idx(width, start),
      idx(width, goal),
      ...gates.map((gate) => idx(width, gate)),
      ...steps.map((step) => idx(width, step.key))
    ]);
    const startWalk = measureBleedGateDistanceField(resolveLegacyBleedGateHiddenGrid(grid, gates), [start]);
    const litBefore = new Set(steps.map((step) => bleedGateKey(gates[step.gateIndex])));
    const pending = [];
    const litCut = resolveCutVertexReach(grid, start);
    const stepGraph = createHazardGraph({ width, height, grid });
    const litLost = new Int32Array(width * height);
    let stamp = 0;
    for (let gateIndex = 0; gateIndex < gates.length; gateIndex += 1) {
      if (usedGates.has(gateIndex)) continue;
      const gate = gates[gateIndex];
      const borders = resolveLegacyBleedGateBorderCells(gate, width, height);
      if (borders.some((cell) => same(cell, start) || same(cell, goal))) continue;
      const borderSet = new Set(borders.map((cell) => idx(width, cell)));
      const own = resolveLegacyBleedGateHiddenGrid(grid, [gate]);
      const path = shortestPath(own, inBoardNeighbors2(own, borders[0]), inBoardNeighbors2(own, borders[1]));
      if (path === null) continue;
      const ownCut = resolveCutVertexReach(own, start);
      const onlyLit = [];
      for (let i = 0; i < litCut.reached.length; i += 1) {
        if (litCut.reached[i] === 1 && ownCut.reached[i] === 0 && !borderSet.has(i)) onlyLit.push(i);
      }
      const byRegion = /* @__PURE__ */ new Map();
      for (const cell of path) {
        if (taken.has(cell) || borderSet.has(cell)) continue;
        const wall = at(width, cell);
        stamp += 1;
        litCut.lost(cell, (i) => {
          litLost[i] = stamp;
        });
        const litReaches = (i) => litCut.reached[i] === 1 && i !== cell && litLost[i] !== stamp;
        if (!litReaches(idx(width, goal))) continue;
        if (steps.some((step) => !litReaches(idx(width, step.key)))) continue;
        const region = [];
        ownCut.lost(cell, (i) => {
          if (litReaches(i)) region.push(i);
        });
        for (const i of onlyLit) if (litReaches(i)) region.push(i);
        if (region.length === 0) continue;
        region.sort((a, b) => a - b);
        const regionKey = `${region.length}:${region[0]}:${region[region.length - 1]}`;
        const straight = isStraightConnector(grid, wall) ? 0 : 1;
        const known = byRegion.get(regionKey);
        if (known === void 0 || straight < known.straight) byRegion.set(regionKey, { cell, region, straight });
      }
      for (const { cell, region, straight } of byRegion.values()) {
        const sized = region.length >= GATED_KEY_MIN_STRANDED && region.length <= maxStranded ? 0 : 1;
        const bound = [steps.length > 0 ? 0 : 1, sized, 0, 0, straight, 0, -region.length, gateIndex, cell];
        pending.push({ gateIndex, gate, borders, cell, region, straight, sized, bound });
      }
    }
    const evaluate = ({ gateIndex, gate, borders, cell, region, straight, sized }) => {
      const wall = at(width, cell);
      const litGrid = withWall(grid, wall);
      const regionSet = new Set(region);
      if (steps.some((step) => regionSet.has(idx(width, step.key))) || gates.some((other, i) => i !== gateIndex && regionSet.has(idx(width, other)))) return null;
      const blocked = (i) => taken.has(i) || regionSet.has(i) || i === cell || isEdge(i);
      const clearOfHud = (tiles) => {
        const clear = tiles.filter((i) => !isCellInHudKeepOut(maze.hudKeepOut, i % width, Math.floor(i / width)));
        return clear.length > 0 ? clear : tiles;
      };
      let tile = null;
      let chained = false;
      if (steps.length > 0) {
        const stepGrid = resolveLegacyBleedGateHiddenGrid(litGrid, gates, litBefore);
        const fromStart = measureBleedGateDistanceField(stepGrid, [start]);
        const fromPrevKey = measureBleedGateDistanceField(stepGrid, [steps[steps.length - 1].key]);
        const inPrev = clearOfHud(lastRegion.filter((i) => !blocked(i) && fromStart[i] >= 0 && fromPrevKey[i] >= GATED_KEY_MIN_WALL_GAP));
        if (inPrev.length > 0) {
          const litFromStart = measureBleedGateDistanceField(litGrid, [start]);
          const litToGoal = measureBleedGateDistanceField(litGrid, [goal]);
          const openSteps = litFromStart[idx(width, goal)];
          const onRoute = (i) => openSteps >= 0 && litFromStart[i] >= 0 && litToGoal[i] >= 0 && litFromStart[i] + litToGoal[i] <= openSteps;
          tile = pickSwitchTile2(stepGrid, fromPrevKey, inPrev, GATED_KEY_MIN_WALL_GAP, onRoute);
        }
        chained = tile !== null;
      }
      if (tile === null) {
        const nothingLit = resolveLegacyBleedGateHiddenGrid(litGrid, gates);
        const unlitFromStart = measureBleedGateDistanceField(nothingLit, [start]);
        const startSide = [];
        for (let i = 0; i < unlitFromStart.length; i += 1) {
          if (unlitFromStart[i] >= 1 && !blocked(i)) startSide.push(i);
        }
        tile = pickStartSideSwitchTile(litGrid, nothingLit, borders, start, goal, clearOfHud(startSide), startWalk[cell]);
        if (tile === null) return null;
      }
      const movedGates = gates.map((other, i) => i === gateIndex ? { ...other, x: tile.x, y: tile.y } : other);
      const forbidden = resolveLegacyGatedKeyReservedCells(maze, litGrid, movedGates);
      for (const step of steps) forbidden.add(idx(width, step.key));
      const picked = pickRegionKey(withWallGraph(stepGraph, cell), litGrid, start, goal, region, wall, forbidden, maze.hudKeepOut);
      if (picked === null) return null;
      const apart = manhattan(picked.key, wall) >= GATED_KEY_MIN_WALL_GAP ? 0 : 1;
      if (getLegacyHudArrangement().keyPill === "coin" && isCellInHudKeepOut(maze.hudKeepOut, picked.key.x, picked.key.y)) return null;
      return {
        grid: litGrid,
        gate: { ...gate, x: tile.x, y: tile.y },
        region,
        step: { gateIndex, wall, key: picked.key, stranded: region.length, chained, corridorKey: picked.corridor },
        rank: [chained ? 0 : 1, sized, picked.corridor ? 1 : 0, apart, straight, picked.detourGap, -region.length, gateIndex, cell]
      };
    };
    pending.sort((a, b) => lexLess(a.bound, b.bound) ? -1 : lexLess(b.bound, a.bound) ? 1 : 0);
    const ready = [];
    let next = 0;
    let verified = 0;
    let committed = false;
    if (options.eager) {
      for (; next < pending.length; next += 1) {
        const candidate = evaluate(pending[next]);
        if (candidate !== null) ready.push(candidate);
      }
    }
    while (verified < GATED_KEY_VERIFY_LIMIT) {
      let bestAt = -1;
      for (let i = 0; i < ready.length; i += 1) if (bestAt < 0 || lexLess(ready[i].rank, ready[bestAt].rank)) bestAt = i;
      const nextBound = next < pending.length ? pending[next].bound : null;
      if (bestAt < 0 || nextBound !== null && lexLess(nextBound, ready[bestAt].rank)) {
        if (nextBound === null) break;
        const candidate2 = evaluate(pending[next]);
        next += 1;
        if (candidate2 !== null) ready.push(candidate2);
        continue;
      }
      const candidate = ready.splice(bestAt, 1)[0];
      verified += 1;
      const trialGates = gates.map((gate, i) => i === candidate.step.gateIndex ? candidate.gate : gate);
      const trialSteps = [...steps, candidate.step];
      if (checkLegacyGatedKeyPlan(maze, candidate.grid, trialGates, trialSteps, trialSteps.map((step) => step.key), 0) === null) continue;
      grid = candidate.grid;
      gates = trialGates;
      steps.push(candidate.step);
      lastRegion = candidate.region;
      committed = true;
      break;
    }
    if (!committed) break;
  }
  if (steps.length === 0) return null;
  const gatedKeys = steps.map((step) => step.key);
  const ungated = placeUngatedKeys(maze, grid, gates, gatedKeys, Math.floor(keyCount) - steps.length);
  if (ungated === null) return null;
  const keys = [...ungated, ...gatedKeys];
  const reserved = resolveLegacyGatedKeyReservedCells(maze, grid, gates);
  const keyCells = keys.map((key) => idx(width, key));
  if (new Set(keyCells).size !== keyCells.length || keyCells.some((cell) => reserved.has(cell))) return null;
  const solve = checkLegacyGatedKeyPlan(maze, grid, gates, steps, keys, ungated.length);
  if (solve === null) return null;
  return { grid, gates, steps, keys, ungatedKeys: ungated.length, wanted, solve };
};

// src/legacy-runtime/legacyCoinPlan.ts
var COIN_COUNT_CURVE = Object.freeze({ base: 1, k: 0.42 });

// src/legacy-runtime/mazerGeneratorModes.ts
var MAZER_SUBMIT_CONTRACT = "mazer-generator-v1";
var DAILY_GAME_LEVEL_LABEL = "DAILY LEVEL";
var MAZER_LEVEL_SCALE_TOLERANCE = 0.1;
var DAILY_MODE_SIZE_BY_WEEKDAY = [31, 31, 33, 33, 35, 35, 37];
var dailyModeSizeForDate = (day) => DAILY_MODE_SIZE_BY_WEEKDAY[dailyWeekday2(day)];
var DAILY_MODE_CONFIG = {
  coins: "none",
  exposure: "schedule",
  fixed: {
    seed: (key) => dailySeedForDate2(key.day, key.salt),
    size: (key) => dailyModeSizeForDate(key.day)
  },
  id: "daily",
  levelLabel: DAILY_GAME_LEVEL_LABEL,
  name: "Daily",
  submit: MAZER_SUBMIT_CONTRACT
};
var resolveMazerLevelForSize = (size) => {
  const rule = resolveLegacyBoardSizeRuleForSurface("play");
  let level = 1;
  while (level < LEGACY_BOARD_SIZE_RULE3_CAP_LEVEL && resolveLegacyBoardScaleForRule(level, rule) < size - MAZER_LEVEL_SCALE_TOLERANCE) {
    level += 1;
  }
  return level;
};
var createMazerLevelTrack = (level) => createLegacyLevelPreviewProgressionState(level).tracks.player;
var resolveMazerScheduleExposureStage = (level) => resolveHazardExposureStage(resolveHazardPreviewSeedRecord(level), level);
var resolveMazerModeInputs = (config, key) => {
  if (config.fixed === null) return null;
  const size = config.fixed.size(key);
  const level = resolveMazerLevelForSize(size);
  return {
    exposureStage: config.exposure === "schedule" ? resolveMazerScheduleExposureStage(level) : 0,
    level,
    seed: config.fixed.seed(key),
    size,
    track: createMazerLevelTrack(level)
  };
};
var mazerMazeFingerprint = (maze) => {
  const rows = maze.grid.map((row) => row.map((open) => open ? "1" : "0").join("")).join("/");
  const body = `${MAZER_SUBMIT_CONTRACT}|${maze.width}x${maze.height}|${rows}|s${maze.start.x},${maze.start.y}|g${maze.goal.x},${maze.goal.y}|r${maze.seed >>> 0}`;
  const fnv = (text) => {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash.toString(16).padStart(8, "0");
  };
  return `${fnv(body)}${fnv(`${body}#2`)}${fnv(`${body}#3`)}${fnv(`${body}#4`)}`;
};

// src/legacy-runtime/legacyGenerationTiming.ts
var LEGACY_MAZE_GENERATION_MEASURE_NAME = "mazer:maze-generation";
var timeLegacyMazeGeneration = (detail, build) => {
  if (typeof performance === "undefined" || typeof performance.measure !== "function") {
    return build();
  }
  const start = performance.now();
  try {
    return build();
  } finally {
    try {
      performance.measure(LEGACY_MAZE_GENERATION_MEASURE_NAME, { detail, end: performance.now(), start });
    } catch {
    }
  }
};

// src/legacy-runtime/legacyWrapLadder.ts
var WRAP_LADDER_STEPS = [
  { fromLevel: 10, wraps: 1 },
  { fromLevel: 30, wraps: 2 },
  { fromLevel: 100, wraps: 3 },
  { fromLevel: 200, wraps: 4 }
];
var SWITCH_LADDER_STEPS = [
  { fromLevel: 20, switches: 1 },
  { fromLevel: 100, switches: 2 },
  { fromLevel: 200, switches: 3 },
  { fromLevel: 300, switches: 4 }
];
var WRAP_LADDER_LONG_AXIS_PAIR_PERMILLE = 300;
var WRAP_LADDER_HORIZONTAL_DOUBLE_PERMILLE = 500;
var stepValue = (steps, level, read) => {
  const bounded = Number.isFinite(level) ? Math.trunc(level) : 0;
  let value = 0;
  for (const step of steps) {
    if (bounded >= step.fromLevel) {
      value = read(step);
    }
  }
  return value;
};
var resolveWrapLadderCount = (level) => stepValue(WRAP_LADDER_STEPS, level, (step) => step.wraps);
var resolveSwitchLadderCap = (level) => stepValue(SWITCH_LADDER_STEPS, level, (step) => step.switches);
var countWrapLadderShape = (shape) => shape.horizontal + shape.vertical;
var isWrapLadderDoubled = (shape) => shape.horizontal > 1 || shape.vertical > 1;
var resolveWrapLadderShape = (level, seed, width, height) => {
  const wanted = resolveWrapLadderCount(level);
  if (wanted <= 0) {
    return { horizontal: 0, vertical: 0 };
  }
  if (wanted === 1) {
    return resolveGeometryBudgetLoneWrapAxis(level, seed) === "horizontal" ? { horizontal: 1, vertical: 0 } : { horizontal: 0, vertical: 1 };
  }
  const bounded = Math.trunc(level);
  const horizontalLarge = height >= BLEED_LARGE_AXIS_LENGTH;
  const verticalLarge = width >= BLEED_LARGE_AXIS_LENGTH;
  const splitHorizontal = mix32(seed >>> 0, Math.imul(bounded, 47) + 31) % 1e3 < WRAP_LADDER_HORIZONTAL_DOUBLE_PERMILLE;
  if (wanted === 2) {
    const longLarge = height >= width ? horizontalLarge : verticalLarge;
    const pairRoll = mix32(seed >>> 0, Math.imul(bounded, 43) + 29) % 1e3;
    if (longLarge && pairRoll < WRAP_LADDER_LONG_AXIS_PAIR_PERMILLE) {
      const horizontal = height !== width ? height > width : splitHorizontal;
      return horizontal ? { horizontal: 2, vertical: 0 } : { horizontal: 0, vertical: 2 };
    }
    return { horizontal: 1, vertical: 1 };
  }
  if (horizontalLarge && verticalLarge) {
    if (wanted >= 4) {
      return { horizontal: 2, vertical: 2 };
    }
    return splitHorizontal ? { horizontal: 2, vertical: 1 } : { horizontal: 1, vertical: 2 };
  }
  if (horizontalLarge) {
    return { horizontal: 2, vertical: 1 };
  }
  if (verticalLarge) {
    return { horizontal: 1, vertical: 2 };
  }
  return { horizontal: 1, vertical: 1 };
};
var reduceWrapLadderShape = (shape, level, seed, width, height) => {
  const total = countWrapLadderShape(shape);
  if (total <= 1) {
    return shape;
  }
  if (shape.horizontal >= 2 && shape.vertical >= 2) {
    return height >= width ? { horizontal: 2, vertical: 1 } : { horizontal: 1, vertical: 2 };
  }
  if (shape.horizontal >= 2 && shape.vertical >= 1) {
    return { horizontal: 1, vertical: 1 };
  }
  if (shape.vertical >= 2 && shape.horizontal >= 1) {
    return { horizontal: 1, vertical: 1 };
  }
  if (shape.horizontal >= 2) {
    return { horizontal: 1, vertical: 0 };
  }
  if (shape.vertical >= 2) {
    return { horizontal: 0, vertical: 1 };
  }
  return resolveGeometryBudgetLoneWrapAxis(level, seed) === "horizontal" ? { horizontal: 1, vertical: 0 } : { horizontal: 0, vertical: 1 };
};

// src/legacy-runtime/legacyMazeStubs.ts
var MIN_DEAD_END_BRANCH_CELLS = 2;
var DX2 = [1, -1, 0, 0];
var DY2 = [0, 0, 1, -1];
var collectDeadEndBranches = (maze) => {
  const { width, height, grid } = maze;
  const neighbors = (x, y) => {
    const out = [];
    for (let d = 0; d < 4; d += 1) {
      const nx = (x + DX2[d] + width) % width;
      const ny = (y + DY2[d] + height) % height;
      if ((nx !== x || ny !== y) && grid[ny]?.[nx] === true) {
        out.push({ x: nx, y: ny });
      }
    }
    return out;
  };
  const branches = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (grid[y]?.[x] !== true) {
        continue;
      }
      const first = neighbors(x, y);
      if (first.length !== 1) {
        continue;
      }
      let length = 1;
      let previous = { x, y };
      let current = first[0];
      let host = current;
      let bare = false;
      for (; ; ) {
        const next = neighbors(current.x, current.y).filter((cell) => cell.x !== previous.x || cell.y !== previous.y);
        if (next.length === 0) {
          bare = true;
          break;
        }
        if (next.length !== 1) {
          break;
        }
        length += 1;
        previous = current;
        current = next[0];
        host = current;
        if (length > width * height) {
          host = null;
          break;
        }
      }
      if (bare) {
        continue;
      }
      branches.push({ tip: { x, y }, host, length });
    }
  }
  return branches;
};
var collectOneTileStubs = (maze) => collectDeadEndBranches(maze).filter((branch) => branch.length < MIN_DEAD_END_BRANCH_CELLS);
var probeDeadEndBranch = (open, neighbors, tip, _startCell, _goalCell) => {
  const onward = (cell, previous2) => {
    const out = [];
    for (let d = 0; d < 4; d += 1) {
      const next = neighbors[cell * 4 + d];
      if (next !== cell && next !== previous2 && open[next] === 1 && !out.includes(next)) {
        out.push(next);
      }
    }
    return out;
  };
  const degree = (cell) => {
    const seen = [];
    for (let d = 0; d < 4; d += 1) {
      const next = neighbors[cell * 4 + d];
      if (next !== cell && open[next] === 1 && !seen.includes(next)) {
        seen.push(next);
      }
    }
    return seen.length;
  };
  if (open[tip] !== 1 || degree(tip) !== 1) {
    return null;
  }
  let previous = -1;
  let current = tip;
  let length = 1;
  const cap = open.length;
  for (; ; ) {
    const next = onward(current, previous)[0];
    if (next === void 0) {
      return { length, host: current };
    }
    if (degree(next) !== 2 || length >= cap) {
      return { length, host: next };
    }
    previous = current;
    current = next;
    length += 1;
  }
};
var planCapPinch = (open, neighbors, cap, host, startCell, goalCell, interior) => {
  const adjacent = (cell) => {
    const out = [];
    for (let d = 0; d < 4; d += 1) {
      const next = neighbors[cell * 4 + d];
      if (next !== cell && open[next] === 1 && !out.includes(next)) {
        out.push(next);
      }
    }
    return out;
  };
  const around = adjacent(host);
  if (around.length < 3) {
    return null;
  }
  const branches = [];
  for (const first of around) {
    if (first === cap) {
      continue;
    }
    const cells = [];
    let previous = host;
    let current = first;
    let pure = false;
    for (let guard = 0; guard <= open.length; guard += 1) {
      if (current === startCell || current === goalCell || current === host || !interior(current) || cells.includes(current)) {
        break;
      }
      cells.push(current);
      const onward = adjacent(current).filter((cell) => cell !== previous);
      if (onward.length === 0) {
        pure = true;
        break;
      }
      if (onward.length > 1) {
        break;
      }
      previous = current;
      current = onward[0];
    }
    if (pure) {
      branches.push(cells);
    }
  }
  const needed = around.length - 2;
  if (branches.length < needed) {
    return null;
  }
  branches.sort((a, b) => a.length - b.length);
  return branches.slice(0, needed).flat();
};
var countStubTips = (context) => {
  let count = 0;
  for (let cell = 0; cell < context.open.length; cell += 1) {
    const probe = probeDeadEndBranch(context.open, context.neighbors, cell, context.startCell, context.goalCell);
    if (probe !== null && probe.length < MIN_DEAD_END_BRANCH_CELLS) {
      count += 1;
    }
  }
  return count;
};
var fixOneTileStubs = (context) => {
  const { open, neighbors, startCell, goalCell, step, interior, rand, verify } = context;
  const stubTips = [];
  for (let cell = 0; cell < open.length; cell += 1) {
    const probe = probeDeadEndBranch(open, neighbors, cell, startCell, goalCell);
    if (probe !== null && probe.length < MIN_DEAD_END_BRANCH_CELLS) {
      stubTips.push(cell);
    }
  }
  const lengthened = [];
  const removed = [];
  let remaining = 0;
  const openCount = (cell) => {
    let n = 0;
    for (let d = 0; d < 4; d += 1) {
      n += open[neighbors[cell * 4 + d]];
    }
    return n;
  };
  for (const tip of stubTips) {
    const probe = probeDeadEndBranch(open, neighbors, tip, startCell, goalCell);
    if (probe === null || probe.length >= MIN_DEAD_END_BRANCH_CELLS) {
      continue;
    }
    let fixed = false;
    if (interior(tip)) {
      let straight = -1;
      for (let d = 0; d < 4; d += 1) {
        if (neighbors[tip * 4 + d] === probe.host) {
          straight = d ^ 1;
        }
      }
      const sides = [0, 1, 2, 3].filter((d) => d !== straight && neighbors[tip * 4 + d] !== probe.host);
      const sideOrder = rand() % 2 === 0 ? sides : sides.slice().reverse();
      const order = straight >= 0 ? [straight, ...sideOrder] : sideOrder;
      for (const d of order) {
        const cell = tip + step[d];
        if (!interior(cell) || open[cell] === 1 || openCount(cell) !== 1) {
          continue;
        }
        open[cell] = 1;
        if (verify()) {
          lengthened.push(cell);
          fixed = true;
          break;
        }
        open[cell] = 0;
      }
    }
    if (!fixed && context.pinchCapHosts === true && (tip === startCell || tip === goalCell) && probe.length === 1 && probe.host !== null) {
      const plan = planCapPinch(open, neighbors, tip, probe.host, startCell, goalCell, interior);
      if (plan !== null && plan.length > 0) {
        for (const cell of plan) {
          open[cell] = 0;
        }
        if (verify()) {
          removed.push(...plan);
          fixed = true;
        } else {
          for (const cell of plan) {
            open[cell] = 1;
          }
        }
      }
    }
    if (!fixed && interior(tip) && tip !== startCell && tip !== goalCell) {
      open[tip] = 0;
      if (verify()) {
        removed.push(tip);
        fixed = true;
      } else {
        open[tip] = 1;
      }
    }
    if (!fixed) {
      remaining += 1;
    }
  }
  return { lengthened, removed, remaining };
};
var forceRemoveOneTileStubs = (maze) => {
  const removed = [];
  for (const branch of collectOneTileStubs(maze)) {
    const isEndpoint = branch.tip.x === maze.start.x && branch.tip.y === maze.start.y || branch.tip.x === maze.goal.x && branch.tip.y === maze.goal.y;
    if (isEndpoint) {
      continue;
    }
    maze.grid[branch.tip.y][branch.tip.x] = false;
    removed.push({ x: branch.tip.x, y: branch.tip.y });
  }
  return removed;
};

// src/legacy-runtime/legacyMazeFeltDifficulty.ts
var FELT_VISION_CELLS = 3;
var DX3 = [1, -1, 0, 0];
var DY3 = [0, 0, 1, -1];
var mixTie = (cell, tieSeed) => {
  let h = (Math.imul(cell + 1, 2654435761) ^ Math.imul(tieSeed, 2246822507)) >>> 0;
  h = Math.imul(h ^ h >>> 15, 739982445) >>> 0;
  return (h ^ h >>> 12) >>> 0;
};
var explorerCache = /* @__PURE__ */ new Map();
var createFeltExplorer = (width, height) => {
  const cacheKey = width * 4096 + height;
  const cached = explorerCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const size = width * height;
  const neighbors = new Int32Array(size * 4);
  for (let cell = 0; cell < size; cell += 1) {
    const x = cell % width;
    const y = (cell - x) / width;
    for (let d = 0; d < 4; d += 1) {
      neighbors[cell * 4 + d] = (y + DY3[d] + height) % height * width + (x + DX3[d] + width) % width;
    }
  }
  const dist2 = new Int32Array(size);
  const visited = new Uint8Array(size);
  const onPath = new Uint8Array(size);
  const pathNext = new Int32Array(size);
  const stackCell = new Int32Array(size + 1);
  const stackNext = new Int8Array(size + 1);
  const stackCount = new Int8Array(size + 1);
  const stackOptions = new Int32Array((size + 1) * 4);
  const stamp = new Int32Array(size);
  let stampCounter = 0;
  const queue = new Int32Array(FELT_VISION_CELLS + 2);
  let distGoal = -1;
  const run = (open, startCell, goalCell, tieSeed = 0) => {
    if (goalCell !== distGoal) {
      const goalX = goalCell % width;
      const goalY = (goalCell - goalX) / width;
      for (let cell = 0; cell < size; cell += 1) {
        const x = cell % width;
        const y = (cell - x) / width;
        const dx = Math.min(Math.abs(x - goalX), width - Math.abs(x - goalX));
        const dy = Math.min(Math.abs(y - goalY), height - Math.abs(y - goalY));
        dist2[cell] = dx * dx + dy * dy;
      }
      distGoal = goalCell;
    }
    visited.fill(0);
    onPath.fill(0);
    pathNext.fill(-1);
    const openDegree = (cell) => {
      let n = 0;
      for (let d = 0; d < 4; d += 1) {
        n += open[neighbors[cell * 4 + d]];
      }
      return n;
    };
    const visibleDeadEnd = (from, entry) => {
      stampCounter += 1;
      stamp[from] = stampCounter;
      stamp[entry] = stampCounter;
      let head = 0;
      let tail = 0;
      queue[tail] = entry;
      tail += 1;
      while (head < tail) {
        const current = queue[head];
        head += 1;
        if (current === goalCell) {
          return false;
        }
        for (let d = 0; d < 4; d += 1) {
          const next = neighbors[current * 4 + d];
          if (open[next] !== 1 || stamp[next] === stampCounter) {
            continue;
          }
          stamp[next] = stampCounter;
          if (tail >= FELT_VISION_CELLS) {
            return false;
          }
          queue[tail] = next;
          tail += 1;
        }
      }
      return true;
    };
    let depth = 0;
    const push = (cell) => {
      visited[cell] = 1;
      const junction = openDegree(cell) >= 3;
      let count = 0;
      const base = depth * 4;
      for (let d = 0; d < 4; d += 1) {
        const next = neighbors[cell * 4 + d];
        if (open[next] !== 1 || visited[next] === 1) {
          continue;
        }
        if (junction && next !== goalCell && visibleDeadEnd(cell, next)) {
          continue;
        }
        let slot = count;
        while (slot > 0) {
          const other = stackOptions[base + slot - 1];
          const before = dist2[next] < dist2[other] || dist2[next] === dist2[other] && mixTie(next, tieSeed) < mixTie(other, tieSeed);
          if (!before) {
            break;
          }
          stackOptions[base + slot] = other;
          slot -= 1;
        }
        stackOptions[base + slot] = next;
        count += 1;
      }
      stackCell[depth] = cell;
      stackNext[depth] = 0;
      stackCount[depth] = count;
    };
    let steps = 0;
    let reachedGoal = false;
    if (open[startCell] === 1) {
      push(startCell);
      const cap = size * 4;
      for (; ; ) {
        const cell = stackCell[depth];
        if (cell === goalCell) {
          reachedGoal = true;
          break;
        }
        if (stackNext[depth] >= stackCount[depth]) {
          if (depth === 0) {
            break;
          }
          depth -= 1;
          steps += 1;
          if (steps > cap) {
            break;
          }
          continue;
        }
        const next = stackOptions[depth * 4 + stackNext[depth]];
        stackNext[depth] = stackNext[depth] + 1;
        if (visited[next] === 1) {
          continue;
        }
        depth += 1;
        steps += 1;
        push(next);
      }
      if (reachedGoal) {
        for (let level = 0; level <= depth; level += 1) {
          const cell = stackCell[level];
          onPath[cell] = 1;
          if (level < depth) {
            pathNext[cell] = stackCell[level + 1];
          }
        }
      }
    }
    return { steps, visited, onPath, pathNext, reachedGoal, pathLength: reachedGoal ? depth : 0 };
  };
  const explorer = { width, height, neighbors, run };
  explorerCache.set(cacheKey, explorer);
  return explorer;
};
var openFromGrid = (maze) => {
  const open = new Uint8Array(maze.width * maze.height);
  for (let y = 0; y < maze.height; y += 1) {
    for (let x = 0; x < maze.width; x += 1) {
      if (maze.grid[y]?.[x] === true) {
        open[y * maze.width + x] = 1;
      }
    }
  }
  return open;
};
var measureFelt = (maze) => {
  const explorer = createFeltExplorer(maze.width, maze.height);
  const run = explorer.run(
    openFromGrid(maze),
    maze.start.y * maze.width + maze.start.x,
    maze.goal.y * maze.width + maze.goal.x
  );
  return { steps: run.steps, pathLength: run.pathLength, reachedGoal: run.reachedGoal };
};

// src/legacy-runtime/legacyMazeStubPass.ts
var STUB_PASS_MAX_ROUNDS = 16;
var createStream = (seed) => {
  let state = (Math.imul(seed >>> 0, 2654435761) ^ 2246822507) >>> 0 || 1;
  return () => {
    state = Math.imul(state, 1664525) + 1013904223 >>> 0;
    return state >>> 8;
  };
};
var applyOneTileStubRule = (maze) => {
  if (collectOneTileStubs(maze).length === 0) {
    return maze;
  }
  const { width, height } = maze;
  const explorer = createFeltExplorer(width, height);
  const open = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (maze.grid[y]?.[x] === true) {
        open[y * width + x] = 1;
      }
    }
  }
  const startCell = maze.start.y * width + maze.start.x;
  const goalCell = maze.goal.y * width + maze.goal.x;
  const interior = (cell) => {
    const x = cell % width;
    const y = (cell - x) / width;
    return x >= 1 && y >= 1 && x <= width - 2 && y <= height - 2;
  };
  const rand = createStream((maze.seed ^ 1779033703) >>> 0);
  const lengthened = [];
  const removed = [];
  for (let round = 0; round < STUB_PASS_MAX_ROUNDS; round += 1) {
    const fixed = fixOneTileStubs({
      open,
      neighbors: explorer.neighbors,
      startCell,
      goalCell,
      step: [1, -1, width, -width],
      interior,
      rand,
      verify: () => true,
      pinchCapHosts: true
    });
    lengthened.push(...fixed.lengthened);
    removed.push(...fixed.removed);
    if (fixed.lengthened.length === 0 && fixed.removed.length === 0) {
      break;
    }
  }
  const grid = [];
  for (let y = 0; y < height; y += 1) {
    const row = [];
    for (let x = 0; x < width; x += 1) {
      row.push(open[y * width + x] === 1);
    }
    grid.push(row);
  }
  const next = { ...maze, grid };
  const relocated = [];
  for (const branch of collectOneTileStubs(next)) {
    const { tip, host } = branch;
    const isStart = tip.x === next.start.x && tip.y === next.start.y;
    const isGoal = tip.x === next.goal.x && tip.y === next.goal.y;
    if (!isStart && !isGoal || host === null) {
      continue;
    }
    const otherEnd = isStart ? next.goal : next.start;
    if (host.x === otherEnd.x && host.y === otherEnd.y) {
      continue;
    }
    if (isCellInHudKeepOut(next.hudKeepOut, host.x, host.y)) {
      continue;
    }
    const path = next.solutionPath;
    const onRoute = path.length > 2 && (isStart ? path[0].x === tip.x && path[0].y === tip.y && path[1].x === host.x && path[1].y === host.y : path[path.length - 1].x === tip.x && path[path.length - 1].y === tip.y && path[path.length - 2].x === host.x && path[path.length - 2].y === host.y);
    if (!onRoute) {
      continue;
    }
    next.grid[tip.y][tip.x] = false;
    if (isStart) {
      next.start = { x: host.x, y: host.y };
      next.solutionPath = path.slice(1);
    } else {
      next.goal = { x: host.x, y: host.y };
      next.solutionPath = path.slice(0, -1);
    }
    if (next.generationBuildTrace) {
      next.generationBuildTrace = isStart ? { ...next.generationBuildTrace, start: { x: host.x, y: host.y } } : { ...next.generationBuildTrace, finalGoal: { x: host.x, y: host.y } };
    }
    relocated.push({ x: tip.x, y: tip.y });
  }
  const forcedTiles = [];
  for (let round = 0; round < STUB_PASS_MAX_ROUNDS; round += 1) {
    const walled = forceRemoveOneTileStubs(next);
    if (walled.length === 0) {
      break;
    }
    forcedTiles.push(...walled);
  }
  if (relocated.length > 0 && next.playableTopologyStats) {
    next.playableTopologyStats = {
      ...next.playableTopologyStats,
      resolvedGoalDistance: Math.max(0, next.solutionPath.length - 1)
    };
  }
  const point = (cell) => ({ x: cell % width, y: Math.floor(cell / width) });
  next.stubStats = { lengthened: lengthened.length, removed: removed.length, forced: forcedTiles.length, ...relocated.length > 0 ? { relocated: relocated.length } : {} };
  if (next.generationBuildTrace) {
    next.generationBuildTrace = {
      ...next.generationBuildTrace,
      decoyTiles: [...next.generationBuildTrace.decoyTiles ?? [], ...lengthened.map(point)],
      decoyPrunedTiles: [...next.generationBuildTrace.decoyPrunedTiles ?? [], ...removed.map(point), ...forcedTiles, ...relocated]
    };
  }
  if (next.playableTopologyStats) {
    next.playableTopologyStats = {
      ...next.playableTopologyStats,
      reachableFloors: Math.max(0, next.playableTopologyStats.reachableFloors + lengthened.length - removed.length - forcedTiles.length - relocated.length)
    };
  }
  return next;
};

// src/legacy-runtime/legacyGuaranteeStubPass.ts
var FALLBACK_STUB_MAX_ROUNDS = 8;
var createStream2 = (seed) => {
  let state = (Math.imul(seed >>> 0, 2654435761) ^ 3144134277) >>> 0 || 1;
  return () => {
    state = Math.imul(state, 1664525) + 1013904223 >>> 0;
    return state >>> 8;
  };
};
var sameSavings = (placements, gates) => placements !== null && placements.length === gates.length && placements.every((placement, index2) => placement.gate.gatedSaving === gates[index2].gatedSaving && placement.gate.ungatedSaving === gates[index2].ungatedSaving);
var MAX_RELOCATE_FELT_DELTA = 1;
var cleanFallbackOneTileStubs = (maze, options = {}) => {
  const unchanged = { maze, lengthened: 0, removed: 0, relocated: 0 };
  const gates = maze.bleedGates ?? [];
  if (gates.length === 0 || collectOneTileStubs(maze).length === 0) {
    return unchanged;
  }
  const { width, height } = maze;
  const explorer = createFeltExplorer(width, height);
  const open = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (maze.grid[y]?.[x] === true) {
        open[y * width + x] = 1;
      }
    }
  }
  const startCell = maze.start.y * width + maze.start.x;
  const goalCell = maze.goal.y * width + maze.goal.x;
  const toGrid = () => {
    const grid2 = [];
    for (let y = 0; y < height; y += 1) {
      const row = [];
      for (let x = 0; x < width; x += 1) {
        row.push(open[y * width + x] === 1);
      }
      grid2.push(row);
    }
    return grid2;
  };
  const feltBefore = measureFelt(maze);
  const interior = (cell) => {
    const x = cell % width;
    const y = (cell - x) / width;
    return x >= 1 && y >= 1 && x <= width - 2 && y <= height - 2;
  };
  const verify = () => {
    const grid2 = toGrid();
    const felt = measureFelt({ ...maze, grid: grid2 });
    if (!felt.reachedGoal || felt.steps !== feltBefore.steps) {
      return false;
    }
    return sameSavings(
      placeLegacyBleedGateSet({ width, height, grid: grid2, start: maze.start, goal: maze.goal }, gates.length, gates),
      gates
    );
  };
  const rand = createStream2((maze.seed ^ 1013904242) >>> 0);
  const lengthened = [];
  const removed = [];
  for (let round = 0; round < FALLBACK_STUB_MAX_ROUNDS; round += 1) {
    const fixed = fixOneTileStubs({
      open,
      neighbors: explorer.neighbors,
      startCell,
      goalCell,
      step: [1, -1, width, -width],
      interior,
      rand,
      verify,
      pinchCapHosts: true
    });
    lengthened.push(...fixed.lengthened);
    removed.push(...fixed.removed);
    if (fixed.lengthened.length === 0 && fixed.removed.length === 0) {
      break;
    }
  }
  let working = { ...maze, grid: toGrid() };
  const relocated = [];
  const nubs = collectOneTileStubs(working).filter((branch) => branch.tip.x === maze.start.x && branch.tip.y === maze.start.y || branch.tip.x === maze.goal.x && branch.tip.y === maze.goal.y);
  for (const { tip, host } of nubs) {
    if (host === null) {
      continue;
    }
    const isStart = tip.x === working.start.x && tip.y === working.start.y;
    const otherEnd = isStart ? working.goal : working.start;
    if (host.x === otherEnd.x && host.y === otherEnd.y || isCellInHudKeepOut(options.hudKeepOut, host.x, host.y)) {
      continue;
    }
    const path = working.solutionPath;
    const onRoute = path.length > 2 && (isStart ? path[0].x === tip.x && path[0].y === tip.y && path[1].x === host.x && path[1].y === host.y : path[path.length - 1].x === tip.x && path[path.length - 1].y === tip.y && path[path.length - 2].x === host.x && path[path.length - 2].y === host.y);
    if (!onRoute) {
      continue;
    }
    const grid2 = working.grid.map((row) => row.slice());
    grid2[tip.y][tip.x] = false;
    const moved = isStart ? { ...working, grid: grid2, start: { x: host.x, y: host.y }, solutionPath: path.slice(1) } : { ...working, grid: grid2, goal: { x: host.x, y: host.y }, solutionPath: path.slice(0, -1) };
    const felt = measureFelt(moved);
    const feltNow = measureFelt(working);
    if (!felt.reachedGoal || Math.abs(felt.steps - feltNow.steps) > MAX_RELOCATE_FELT_DELTA) {
      continue;
    }
    const placed = placeLegacyBleedGateSet({ width, height, grid: grid2, start: moved.start, goal: moved.goal }, gates.length, gates);
    if (!sameSavings(placed, gates)) {
      continue;
    }
    working = moved;
    relocated.push({ x: tip.x, y: tip.y });
  }
  if (lengthened.length === 0 && removed.length === 0 && relocated.length === 0) {
    return unchanged;
  }
  const grid = working.grid;
  const placements = placeLegacyBleedGateSet({ width, height, grid, start: working.start, goal: working.goal }, gates.length, gates);
  if (!sameSavings(placements, gates)) {
    return unchanged;
  }
  const next = { ...working, bleedGates: placements.map((placement) => placement.gate) };
  const point = (cell) => ({ x: cell % width, y: Math.floor(cell / width) });
  const previous = maze.stubStats ?? { lengthened: 0, removed: 0, forced: 0 };
  next.stubStats = {
    ...previous,
    lengthened: previous.lengthened + lengthened.length,
    removed: previous.removed + removed.length,
    ...relocated.length > 0 ? { relocated: (previous.relocated ?? 0) + relocated.length } : {}
  };
  if (maze.generationBuildTrace) {
    const startMoved = next.start.x !== maze.start.x || next.start.y !== maze.start.y;
    const goalMoved = next.goal.x !== maze.goal.x || next.goal.y !== maze.goal.y;
    next.generationBuildTrace = {
      ...maze.generationBuildTrace,
      ...startMoved ? { start: { x: next.start.x, y: next.start.y } } : {},
      ...goalMoved ? { finalGoal: { x: next.goal.x, y: next.goal.y } } : {},
      decoyTiles: [...maze.generationBuildTrace.decoyTiles ?? [], ...lengthened.map(point)],
      decoyPrunedTiles: [...maze.generationBuildTrace.decoyPrunedTiles ?? [], ...removed.map(point), ...relocated]
    };
  }
  if (maze.playableTopologyStats) {
    next.playableTopologyStats = {
      ...maze.playableTopologyStats,
      resolvedGoalDistance: Math.max(0, next.solutionPath.length - 1),
      reachableFloors: Math.max(0, maze.playableTopologyStats.reachableFloors + lengthened.length - removed.length - relocated.length)
    };
  }
  if (relocated.length > 0) {
    if (maze.wrapTopologyDiagnostics && options.rediagnose) {
      next.wrapTopologyDiagnostics = options.rediagnose(next);
    }
    if (maze.reverseStats) {
      const savings = (maze.loopStats?.saved ?? 0) + (maze.wrapStats?.saved ?? 0);
      next.reverseStats = { ...maze.reverseStats, reverseFelt: measureFelt({ ...next, start: next.goal, goal: next.start }).steps - savings };
    }
  }
  return { maze: next, lengthened: lengthened.length, removed: removed.length, relocated: relocated.length };
};

// src/legacy-runtime/legacyMazeStaircase.ts
var LEGACY_STAIRCASE_PARAM = "staircase";
var STAIRCASE_MIN_RUN = 3;
var STAIRCASE_MAX_RUN = 5;
var STAIRCASE_MIN_LEAF_CELLS = 7;
var STAIRCASE_SHARE_PERCENT = 60;
var isQaGated = (params) => {
  const diagnostics = params.get("runtimeDiagnostics")?.trim().toLowerCase();
  return diagnostics === "1" || diagnostics === "true" || isLegacyLevelPreviewRoute(params);
};
var resolveLegacyStaircaseFlag = (search) => {
  const params = search instanceof URLSearchParams ? search : new URLSearchParams(typeof search === "string" ? search.startsWith("?") ? search.slice(1) : search : "");
  const raw = params.get(LEGACY_STAIRCASE_PARAM);
  return raw !== null && /^(1|on|true|yes)$/i.test(raw.trim()) && isQaGated(params);
};
var readLegacyStaircaseFlagFromLocation = () => typeof location !== "undefined" && typeof location.search === "string" && resolveLegacyStaircaseFlag(location.search);
var createStream3 = (seed) => {
  let state = (Math.imul(seed >>> 0, 625341585) ^ 2654435769) >>> 0 || 1;
  return () => {
    state = Math.imul(state, 1664525) + 1013904223 >>> 0;
    return state >>> 8;
  };
};
var latticeSteps = (adx, ady, yFirst) => {
  const steps = [];
  let ix = 0;
  let iy = 0;
  while (ix < adx || iy < ady) {
    const left = (2 * ix + 1) * ady;
    const right = (2 * iy + 1) * adx;
    const takeX = ix < adx && (iy >= ady || (yFirst ? left < right : left <= right));
    steps.push(takeX ? "x" : "y");
    if (takeX) {
      ix += 1;
    } else {
      iy += 1;
    }
  }
  return steps;
};
var countTurns = (cells) => {
  let turns = 0;
  for (let i = 2; i < cells.length; i += 1) {
    if (cells[i] - cells[i - 1] !== cells[i - 1] - cells[i - 2]) {
      turns += 1;
    }
  }
  return turns;
};
var applyStaircasePass = (maze) => {
  const { width, height } = maze;
  const open = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (maze.grid[y]?.[x] === true) {
        open[y * width + x] = 1;
      }
    }
  }
  const startCell = maze.start.y * width + maze.start.x;
  const goalCell = maze.goal.y * width + maze.goal.x;
  const interior = (cell) => {
    const x = cell % width;
    const y = (cell - x) / width;
    return x >= 1 && y >= 1 && x <= width - 2 && y <= height - 2;
  };
  const degree = (cell) => open[cell - 1] + open[cell + 1] + open[cell - width] + open[cell + width];
  const isChainCell = (cell) => open[cell] === 1 && cell !== startCell && cell !== goalCell && interior(cell) && degree(cell) === 2;
  const isFreeTip = (cell) => open[cell] === 1 && cell !== startCell && cell !== goalCell && interior(cell) && degree(cell) === 1;
  const neighborsOf = (cell) => {
    const out = [];
    for (const step of [-1, 1, -width, width]) {
      if (open[cell + step] === 1) {
        out.push(cell + step);
      }
    }
    return out;
  };
  const chains = [];
  const seen = new Uint8Array(width * height);
  for (let cell = 0; cell < open.length; cell += 1) {
    if (seen[cell] === 1 || !isChainCell(cell)) {
      continue;
    }
    seen[cell] = 1;
    const [n1, n2] = neighborsOf(cell);
    const walk = (first) => {
      const cells = [];
      let prev = cell;
      let cur = first;
      while (isChainCell(cur)) {
        if (seen[cur] === 1) {
          return { cells, end: cur, cycle: true };
        }
        seen[cur] = 1;
        cells.push(cur);
        const next2 = neighborsOf(cur).find((candidate) => candidate !== prev);
        if (next2 === void 0) {
          return { cells, end: cur, cycle: true };
        }
        prev = cur;
        cur = next2;
      }
      return { cells, end: cur, cycle: false };
    };
    const left = walk(n1);
    const right = walk(n2);
    if (left.cycle || right.cycle) {
      continue;
    }
    chains.push({ cells: [...left.cells.reverse(), cell, ...right.cells], endA: left.end, endB: right.end });
  }
  const rand = createStream3((maze.seed ^ 1013904242) >>> 0);
  const rewrites = [];
  let skipped = 0;
  let deadEndStaircases = 0;
  const tryRewrite = (previous, next2, fixed, tipEnds) => {
    const fixedDegrees = fixed.map((cell) => degree(cell));
    for (const cell of previous) {
      open[cell] = 0;
    }
    let fits = true;
    const carved = [];
    for (const cell of next2) {
      if (!interior(cell) || open[cell] === 1) {
        fits = false;
        break;
      }
      open[cell] = 1;
      carved.push(cell);
    }
    if (fits) {
      for (let i = 0; i < next2.length && fits; i += 1) {
        const want = tipEnds && i === next2.length - 1 ? 1 : 2;
        if (degree(next2[i]) !== want) {
          fits = false;
        }
      }
      for (let i = 0; i < fixed.length && fits; i += 1) {
        if (degree(fixed[i]) !== fixedDegrees[i]) {
          fits = false;
        }
      }
    }
    if (fits) {
      return true;
    }
    for (const cell of carved) {
      open[cell] = 0;
    }
    for (const cell of previous) {
      open[cell] = 1;
    }
    return false;
  };
  for (const chain of chains) {
    const leafA = isFreeTip(chain.endA);
    const leafB = isFreeTip(chain.endB);
    if (leafA && leafB) {
      continue;
    }
    const isLeaf = leafA || leafB;
    let cells = leafA ? [chain.endB, ...[...chain.cells].reverse(), chain.endA] : [chain.endA, ...chain.cells, chain.endB];
    const last = cells.length - 1;
    let cutAny = false;
    let at2 = 1;
    while (at2 < last) {
      const d1 = cells[at2] - cells[at2 - 1];
      const d2 = cells[at2 + 1] - cells[at2];
      if (d1 === d2) {
        at2 += 1;
        continue;
      }
      let arm1 = 0;
      while (at2 - arm1 - 1 >= 0 && cells[at2 - arm1] - cells[at2 - arm1 - 1] === d1) {
        arm1 += 1;
      }
      let arm2 = 0;
      while (at2 + arm2 + 1 <= last && cells[at2 + arm2 + 1] - cells[at2 + arm2] === d2) {
        arm2 += 1;
      }
      const k1 = Math.min(arm1, STAIRCASE_MAX_RUN);
      const k2 = Math.min(arm2, STAIRCASE_MAX_RUN);
      if (k1 < STAIRCASE_MIN_RUN || k2 < STAIRCASE_MIN_RUN) {
        at2 += 1;
        continue;
      }
      const roll2 = rand() % 100;
      const draw2 = rand();
      if (roll2 >= STAIRCASE_SHARE_PERCENT) {
        skipped += 1;
        at2 += 1;
        continue;
      }
      const sizes = [];
      for (let a = k1; a >= STAIRCASE_MIN_RUN; a -= 1) {
        for (let b = k2; b >= STAIRCASE_MIN_RUN; b -= 1) {
          sizes.push([a, b]);
        }
      }
      sizes.sort((x, y) => y[0] + y[1] - (x[0] + x[1]) || Math.abs(x[0] - x[1]) - Math.abs(y[0] - y[1]));
      const d1Horizontal = Math.abs(d1) === 1;
      let done2 = false;
      let used = 0;
      for (const [ka, kb] of sizes) {
        const q1 = cells[at2 - ka];
        const q2 = cells[at2 + kb];
        if (!interior(q1) || !interior(q2)) {
          continue;
        }
        const previous = cells.slice(at2 - ka + 1, at2 + kb);
        const adx = d1Horizontal ? ka : kb;
        const ady = d1Horizontal ? kb : ka;
        const stepX = d1Horizontal ? d1 : d2;
        const stepY = d1Horizontal ? d2 : d1;
        for (const yFirst of (draw2 & 1) === 0 ? [false, true] : [true, false]) {
          const next2 = [];
          let pos = q1;
          for (const axis of latticeSteps(adx, ady, yFirst)) {
            pos += axis === "x" ? stepX : stepY;
            next2.push(pos);
          }
          next2.pop();
          if (next2.every((cell, index2) => cell === previous[index2])) {
            continue;
          }
          if (tryRewrite(previous, next2, [q1, q2], false)) {
            rewrites.push({ oldCells: [q1, ...previous, q2], newCells: [q1, ...next2, q2] });
            cells = [...cells.slice(0, at2 - ka + 1), ...next2, ...cells.slice(at2 + kb)];
            done2 = true;
            cutAny = true;
            used = kb;
            break;
          }
        }
        if (done2) {
          break;
        }
      }
      if (!done2) {
        skipped += 1;
      }
      at2 += done2 ? used : 1;
    }
    if (!isLeaf || cutAny || cells.length - 1 < STAIRCASE_MIN_LEAF_CELLS || countTurns(cells) > 0) {
      continue;
    }
    const roll = rand() % 100;
    const draw = rand();
    if (roll >= STAIRCASE_SHARE_PERCENT) {
      skipped += 1;
      continue;
    }
    const c1 = cells[1];
    const heading = c1 - cells[0];
    const sideways = Math.abs(heading) === 1 ? width : 1;
    const old = cells.slice(2);
    let done = false;
    for (const side of (draw & 1) === 0 ? [sideways, -sideways] : [-sideways, sideways]) {
      for (const first of (draw & 2) === 0 ? [heading, side] : [side, heading]) {
        const second = first === heading ? side : heading;
        const path = [];
        let pos = c1;
        for (let i = 0; i < old.length; i += 1) {
          pos += i % 2 === 0 ? first : second;
          path.push(pos);
        }
        if (tryRewrite(old, path, [c1], true)) {
          rewrites.push({ oldCells: [c1, ...old], newCells: [c1, ...path] });
          deadEndStaircases += 1;
          done = true;
          break;
        }
      }
      if (done) {
        break;
      }
    }
    if (!done) {
      skipped += 1;
    }
  }
  if (rewrites.length === 0) {
    return { ...maze, staircaseStats: { staircases: 0, deadEndStaircases: 0, skipped, cellsMoved: 0, turnsAdded: 0, reverted: false } };
  }
  const pathCells = maze.solutionPath.map((point) => point.y * width + point.x);
  let cellsMoved = 0;
  let turnsAdded = 0;
  for (const rewrite of rewrites) {
    cellsMoved += rewrite.newCells.filter((cell) => !rewrite.oldCells.includes(cell)).length;
    turnsAdded += Math.max(0, countTurns(rewrite.newCells) - countTurns(rewrite.oldCells));
    const length = rewrite.oldCells.length;
    const forwardAt = pathCells.indexOf(rewrite.oldCells[0]);
    const reverseAt = pathCells.indexOf(rewrite.oldCells[length - 1]);
    if (forwardAt >= 0 && rewrite.oldCells.every((cell, i) => pathCells[forwardAt + i] === cell)) {
      for (let i = 0; i < length; i += 1) {
        pathCells[forwardAt + i] = rewrite.newCells[i];
      }
    } else if (reverseAt >= 0 && rewrite.oldCells.every((_cell, i) => pathCells[reverseAt + i] === rewrite.oldCells[length - 1 - i])) {
      for (let i = 0; i < length; i += 1) {
        pathCells[reverseAt + i] = rewrite.newCells[length - 1 - i];
      }
    }
  }
  const grid = [];
  for (let y = 0; y < height; y += 1) {
    const row = [];
    for (let x = 0; x < width; x += 1) {
      row.push(open[y * width + x] === 1);
    }
    grid.push(row);
  }
  const solutionPath = pathCells.map((cell) => ({ x: cell % width, y: Math.floor(cell / width) }));
  const next = { ...maze, grid, solutionPath };
  const before = measureFelt(maze);
  const after = measureFelt(next);
  const routeSteps = (route) => route.every((cell, i) => {
    if (open[cell] !== 1) {
      return false;
    }
    if (i === 0) {
      return true;
    }
    const jump = Math.abs(cell - route[i - 1]);
    const columnJump = Math.abs(cell % width - route[i - 1] % width);
    return jump === 1 || jump === width || columnJump > 1 || jump > width;
  });
  if (before.steps !== after.steps || before.pathLength !== after.pathLength || !after.reachedGoal || solutionPath.length !== maze.solutionPath.length || !routeSteps(pathCells)) {
    return { ...maze, staircaseStats: { staircases: 0, deadEndStaircases: 0, skipped, cellsMoved: 0, turnsAdded: 0, reverted: true } };
  }
  return {
    ...next,
    staircaseStats: { staircases: rewrites.length, deadEndStaircases, skipped, cellsMoved, turnsAdded, reverted: false }
  };
};

// src/legacy-runtime/legacyMazeQualityPass.ts
var QUALITY_STUB_MAX_LEN = 3;
var QUALITY_STUB_MIN_LOOP = 6;
var QUALITY_DECOY_PER_LEVEL = 30;
var QUALITY_DECOY_MAX = 8;
var QUALITY_DECOY_MIN_EXTRA = 6;
var QUALITY_CONNECTOR_MAX = 5;
var QUALITY_DECOY_TRIES = 160;
var QUALITY_ALTERNATES_MAX = 4;
var passEnabled = true;
var isMazeQualityPassEnabled = () => passEnabled;
var resolveQualityLoopPlan = (feltLevel, cells, fallback) => {
  if (!passEnabled || feltLevel < GEOMETRY_BUDGET_LOOP_FIRST_LEVEL) {
    return fallback;
  }
  const areaScale = Math.max(1, cells) / GEOMETRY_BUDGET_LOOP_REFERENCE_CELLS;
  const alternates = Math.min(
    QUALITY_ALTERNATES_MAX,
    Math.max(1, Math.round((1 + Math.floor((feltLevel - 10) / 50)) * Math.max(0.75, areaScale)))
  );
  return {
    shortcuts: 0,
    alternates,
    decoys: fallback.decoys,
    maxConnector: Math.min(36, 10 + Math.floor(feltLevel / 6)),
    cellBudget: Math.round(Math.max(1, cells) * 0.06)
  };
};
var mix323 = (a, b) => {
  let h = (Math.imul(a ^ 2654435769, 2246822507) ^ Math.imul(b + 1663821227, 3266489909)) >>> 0;
  h = Math.imul(h ^ h >>> 16, 2146121005) >>> 0;
  h = Math.imul(h ^ h >>> 15, 2221713035) >>> 0;
  return (h ^ h >>> 16) >>> 0;
};
var createStream4 = (seed) => {
  let state = mix323(seed >>> 0, 1374496523) || 1;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state;
  };
};
var shuffle = (items, rand) => {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = rand() % (i + 1);
    const t = items[i];
    items[i] = items[j];
    items[j] = t;
  }
  return items;
};
var applyMazeQualityPass = (maze, level, seed, reverseFloor = 0, keep = [], loopConnectors = [], accept) => {
  const { width, height } = maze;
  const size = width * height;
  const stats = { pruned: 0, prunedCells: 0, stubsLooped: 0, decoyLoops: 0, tried: 0 };
  const unchanged = () => ({ grid: maze.grid.map((row) => [...row]), added: [], removed: [], stats, changed: false });
  if (!passEnabled) {
    return unchanged();
  }
  const open = new Uint8Array(size);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (maze.grid[y]?.[x] === true) {
        open[y * width + x] = 1;
      }
    }
  }
  const original = open.slice();
  const toGrid = () => {
    const rows = [];
    for (let y = 0; y < height; y += 1) {
      const row = [];
      for (let x = 0; x < width; x += 1) {
        row.push(open[y * width + x] === 1);
      }
      rows.push(row);
    }
    return rows;
  };
  const kept = new Set(keep.map((point) => point.y * width + point.x));
  const explorer = createFeltExplorer(width, height);
  const nb = explorer.neighbors;
  const planar = new Int32Array(size * 4);
  for (let cell = 0; cell < size; cell += 1) {
    const x = cell % width;
    const y = (cell - x) / width;
    planar[cell * 4 + 0] = x + 1 < width ? cell + 1 : -1;
    planar[cell * 4 + 1] = x > 0 ? cell - 1 : -1;
    planar[cell * 4 + 2] = y + 1 < height ? cell + width : -1;
    planar[cell * 4 + 3] = y > 0 ? cell - width : -1;
  }
  const s = maze.start.y * width + maze.start.x;
  const g = maze.goal.y * width + maze.goal.x;
  const xOf = (c) => c % width;
  const yOf = (c) => (c - c % width) / width;
  const interior = (c) => {
    const x = xOf(c);
    const y = yOf(c);
    return x >= 1 && y >= 1 && x <= width - 2 && y <= height - 2;
  };
  const degree = (c) => {
    let n = 0;
    for (let d = 0; d < 4; d += 1) {
      const m = nb[c * 4 + d];
      if (m !== c && open[m] === 1) {
        n += 1;
      }
    }
    return n;
  };
  const queue = new Int32Array(size);
  const dist = new Int32Array(size);
  const bfs = (table, from, to) => {
    dist.fill(-1);
    let head = 0;
    let tail = 0;
    queue[tail++] = from;
    dist[from] = 0;
    while (head < tail) {
      const c = queue[head++];
      if (c === to) {
        return dist[c];
      }
      for (let d = 0; d < 4; d += 1) {
        const m = table[c * 4 + d];
        if (m >= 0 && open[m] === 1 && dist[m] === -1) {
          dist[m] = dist[c] + 1;
          queue[tail++] = m;
        }
      }
    }
    return -1;
  };
  const steps = () => {
    const run = explorer.run(open, s, g);
    return { steps: run.steps, ok: run.reachedGoal };
  };
  const stubCount = () => countStubTips({ open, neighbors: nb, startCell: s, goalCell: g });
  const base = steps();
  const baseTorus = bfs(nb, s, g);
  const basePlanar = bfs(planar, s, g);
  let baseStubs = stubCount();
  if (!base.ok || baseTorus < 0) {
    return unchanged();
  }
  const connectorCells = loopConnectors.map((point) => point.y * width + point.x).filter((c) => open[c] === 1);
  const closedView = () => {
    const closedNow = connectorCells.filter((c) => open[c] === 1);
    closedNow.forEach((c) => {
      open[c] = 0;
    });
    const run = explorer.run(open, s, g);
    const view = { steps: run.reachedGoal ? run.steps : -1, torus: bfs(nb, s, g), planar: bfs(planar, s, g) };
    closedNow.forEach((c) => {
      open[c] = 1;
    });
    return view;
  };
  const baseClosed = connectorCells.length > 0 ? closedView() : null;
  const holds = () => {
    stats.tried += 1;
    const run = steps();
    if (!run.ok || run.steps !== base.steps) {
      return false;
    }
    if (bfs(nb, s, g) !== baseTorus || bfs(planar, s, g) !== basePlanar) {
      return false;
    }
    if (baseClosed !== null) {
      const view = closedView();
      if (view.steps !== baseClosed.steps || view.torus !== baseClosed.torus || view.planar !== baseClosed.planar) {
        return false;
      }
    }
    if (reverseFloor > 0) {
      const back = explorer.run(open, g, s);
      if (!back.reachedGoal || back.steps < reverseFloor) {
        return false;
      }
    }
    if (stubCount() > baseStubs) {
      return false;
    }
    return accept === void 0 || accept(toGrid());
  };
  const makes2x2 = (c) => {
    const x = xOf(c);
    const y = yOf(c);
    for (const [ox, oy] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) {
      const x0 = x + ox;
      const y0 = y + oy;
      if (x0 < 0 || y0 < 0 || x0 + 1 >= width || y0 + 1 >= height) {
        continue;
      }
      const a = y0 * width + x0;
      if (open[a] && open[a + 1] && open[a + width] && open[a + width + 1]) {
        return true;
      }
    }
    return false;
  };
  const rand = createStream4(mix323(seed >>> 0, level * 7919));
  const looped = level >= GEOMETRY_BUDGET_LOOP_FIRST_LEVEL;
  const branchCells = (tip) => {
    const probe = probeDeadEndBranch(open, nb, tip, s, g);
    if (probe === null) {
      return null;
    }
    const cells = [];
    let prev = -1;
    let cur = tip;
    for (let k = 0; k < probe.length; k += 1) {
      cells.push(cur);
      let next = -1;
      for (let d = 0; d < 4; d += 1) {
        const m = nb[cur * 4 + d];
        if (m !== cur && m !== prev && open[m] === 1) {
          next = m;
          break;
        }
      }
      prev = cur;
      cur = next;
      if (cur < 0) {
        break;
      }
    }
    return { cells, host: probe.host };
  };
  const tips = () => {
    const out = [];
    for (let c = 0; c < size; c += 1) {
      if (open[c] === 1 && c !== s && c !== g && degree(c) === 1) {
        out.push(c);
      }
    }
    return out;
  };
  const closeCells = (cells) => {
    cells.forEach((c) => {
      open[c] = 0;
    });
  };
  const tryPrune = (tip, maxLen) => {
    const branch = branchCells(tip);
    if (branch === null || branch.cells.length > maxLen || branch.cells.includes(s) || branch.cells.includes(g) || branch.cells.some((c) => kept.has(c))) {
      return false;
    }
    closeCells(branch.cells);
    if (holds()) {
      stats.pruned += 1;
      stats.prunedCells += branch.cells.length;
      baseStubs = Math.min(baseStubs, stubCount());
      return true;
    }
    branch.cells.forEach((c) => {
      open[c] = 1;
    });
    return false;
  };
  const connectors = (from, d, maxK) => {
    const out = [];
    const cells = [];
    let prev = from;
    for (let k = 1; k <= maxK; k += 1) {
      const c = nb[prev * 4 + d];
      if (c === prev || open[c] === 1 || !interior(c)) {
        break;
      }
      const others = [];
      for (let e = 0; e < 4; e += 1) {
        const m = nb[c * 4 + e];
        if (m !== c && m !== prev && open[m] === 1) {
          others.push(m);
        }
      }
      cells.push(c);
      if (others.length === 1) {
        out.push({ cells: [...cells], far: others[0] });
        break;
      }
      if (others.length > 1) {
        break;
      }
      prev = c;
    }
    return out;
  };
  const openCells = (cells) => {
    for (const c of cells) {
      open[c] = 1;
      if (makes2x2(c)) {
        closeCells(cells);
        return false;
      }
    }
    return true;
  };
  const routeProjection = () => {
    bfs(nb, s, g);
    const fromS = dist.slice();
    const route = [g];
    let cur = g;
    while (cur !== s) {
      let next = -1;
      for (let d = 0; d < 4; d += 1) {
        const m = nb[cur * 4 + d];
        if (open[m] === 1 && fromS[m] === fromS[cur] - 1) {
          next = m;
          break;
        }
      }
      if (next < 0) {
        break;
      }
      route.push(next);
      cur = next;
    }
    route.reverse();
    const proj = new Int32Array(size).fill(-1);
    const depth = new Int32Array(size).fill(-1);
    let head = 0;
    let tail = 0;
    route.forEach((c, i) => {
      proj[c] = i;
      depth[c] = 0;
      queue[tail++] = c;
    });
    while (head < tail) {
      const c = queue[head++];
      for (let d = 0; d < 4; d += 1) {
        const m = nb[c * 4 + d];
        if (open[m] === 1 && depth[m] === -1) {
          depth[m] = depth[c] + 1;
          proj[m] = proj[c];
          queue[tail++] = m;
        }
      }
    }
    return { proj, depth, routeLen: route.length - 1 };
  };
  if (looped) {
    const want = Math.min(QUALITY_DECOY_MAX, Math.floor(level / QUALITY_DECOY_PER_LEVEL));
    let placed = 0;
    for (let round = 0; round < want && placed < want; round += 1) {
      const { proj, depth, routeLen } = routeProjection();
      const candidates = [];
      for (let src = 0; src < size; src += 1) {
        if (open[src] !== 1 || depth[src] < 1 || src === s || src === g) {
          continue;
        }
        const isTip = degree(src) === 1;
        for (let d = 0; d < 4; d += 1) {
          for (const option of connectors(src, d, QUALITY_CONNECTOR_MAX)) {
            const pa = proj[src];
            const pb = proj[option.far];
            if (pa < 0 || pb < 0 || Math.abs(pa - pb) < 3) {
              continue;
            }
            const extra = depth[src] + depth[option.far] + option.cells.length + 1 - Math.abs(pa - pb);
            if (extra < QUALITY_DECOY_MIN_EXTRA || extra > Math.max(24, routeLen)) {
              continue;
            }
            candidates.push({ ...option, extra, tip: isTip });
          }
        }
      }
      shuffle(candidates, rand);
      candidates.sort((a, b) => Number(b.tip) - Number(a.tip));
      let any = false;
      for (const option of candidates.slice(0, QUALITY_DECOY_TRIES)) {
        if (option.cells.some((c) => open[c] === 1)) {
          continue;
        }
        if (!openCells(option.cells)) {
          continue;
        }
        if (holds()) {
          stats.decoyLoops += 1;
          placed += 1;
          any = true;
          break;
        }
        closeCells(option.cells);
      }
      if (!any) {
        break;
      }
    }
  }
  for (const tip of shuffle(tips(), rand)) {
    if (open[tip] !== 1 || degree(tip) !== 1) {
      continue;
    }
    const branch = branchCells(tip);
    if (branch === null || branch.cells.length > QUALITY_STUB_MAX_LEN) {
      continue;
    }
    if (!looped) {
      tryPrune(tip, QUALITY_STUB_MAX_LEN);
      continue;
    }
    let bridged = false;
    const options = [];
    for (const from of branch.cells) {
      for (let d = 0; d < 4; d += 1) {
        options.push(...connectors(from, d, QUALITY_CONNECTOR_MAX));
      }
    }
    shuffle(options, rand);
    options.sort((a, b) => a.cells.length - b.cells.length);
    for (const option of options) {
      if (branch.cells.includes(option.far) || option.far === branch.host) {
        continue;
      }
      if (bfs(nb, tip, option.far) < QUALITY_STUB_MIN_LOOP) {
        continue;
      }
      if (!openCells(option.cells)) {
        continue;
      }
      if (holds()) {
        stats.stubsLooped += 1;
        bridged = true;
        break;
      }
      closeCells(option.cells);
    }
    if (!bridged) {
      tryPrune(tip, QUALITY_STUB_MAX_LEN);
    }
  }
  const added = [];
  const removed = [];
  for (let c = 0; c < size; c += 1) {
    if (open[c] === 1 && original[c] !== 1) {
      added.push({ x: xOf(c), y: yOf(c) });
    }
    if (open[c] !== 1 && original[c] === 1) {
      removed.push({ x: xOf(c), y: yOf(c) });
    }
  }
  const grid = [];
  for (let y = 0; y < height; y += 1) {
    const row = [];
    for (let x = 0; x < width; x += 1) {
      row.push(open[y * width + x] === 1);
    }
    grid.push(row);
  }
  return { grid, added, removed, stats, changed: added.length > 0 || removed.length > 0 };
};

// src/legacy-runtime/legacyMazeDensity.ts
var HALL_MIN_CELLS = 10;

// src/legacy-runtime/legacyMazeFeltTuning.ts
var FELT_TUNING_OVERSHOOT = 1;
var FELT_TUNING_DEFAULT_MAX_BRANCH = 24;
var FELT_TUNING_DEFAULT_MAX_BUMP_DEPTH = 12;
var FELT_TUNING_DEFAULT_MAX_EVALS = 700;
var FELT_TUNING_ATTEMPTS = 6;
var FELT_LOOP_PRICE_PERCENT = 100;
var FELT_WRAP_PRICE_PERCENT = 100;
var FELT_TIE_SAMPLES = 6;
var FILL_MAX_BRANCH = 6;
var FILL_ROUNDS = 3;
var FILL_MAX_EVALS = 500;
var FILL_HALL_ROUNDS = 3;
var FILL_SPACING = 2;
var FELT_TIE_DEVIATION_LIMIT_PERCENT = 12;
var FELT_TIE_SEVERE_DEVIATION_PERCENT = FELT_TIE_DEVIATION_LIMIT_PERCENT + 8;
var createStream5 = (seed) => {
  let state = (Math.imul(seed >>> 0, 2654435761) ^ 2246822507) >>> 0 || 1;
  return () => {
    state = Math.imul(state, 1664525) + 1013904223 >>> 0;
    return state >>> 8;
  };
};
var measureTieDeviationPercent = (explorer, open, startCell, goalCell, felt) => {
  if (felt <= 0) {
    return 0;
  }
  let sum = 0;
  for (let sample = 1; sample <= FELT_TIE_SAMPLES; sample += 1) {
    sum += explorer.run(open, startCell, goalCell, sample * 7919 | 1).steps;
  }
  return Math.floor(100 * Math.abs(FELT_TIE_SAMPLES * felt - sum) / (FELT_TIE_SAMPLES * felt));
};
var tuneOnce = (maze, baseTarget, seed, options) => {
  let target = baseTarget;
  const overshoot = options.overshoot ?? FELT_TUNING_OVERSHOOT;
  const windowGap = (value) => value < target ? target - value : value > target + overshoot ? value - target - overshoot : 0;
  const maxBranch = Math.max(4, options.maxBranch ?? FELT_TUNING_DEFAULT_MAX_BRANCH);
  const routeBranch = Math.max(4, Math.min(maxBranch, options.routeBranch ?? maxBranch));
  const forkTarget = Math.max(0, Math.trunc(options.forks ?? 0));
  const maxBumpDepth = Math.max(1, options.maxBumpDepth ?? FELT_TUNING_DEFAULT_MAX_BUMP_DEPTH);
  const maxEvals = options.maxEvals ?? FELT_TUNING_DEFAULT_MAX_EVALS;
  const { width, height } = maze;
  const size = width * height;
  const open = new Uint8Array(size);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (maze.grid[y]?.[x] === true) {
        open[y * width + x] = 1;
      }
    }
  }
  const startCell = maze.start.y * width + maze.start.x;
  const goalCell = maze.goal.y * width + maze.goal.x;
  const goalX = maze.goal.x;
  const goalY = maze.goal.y;
  const explorer = createFeltExplorer(width, height);
  const rand = createStream5(seed);
  const interior = (cell) => {
    const x = cell % width;
    const y = (cell - x) / width;
    return x >= 1 && y >= 1 && x <= width - 2 && y <= height - 2;
  };
  const openCount = (cell) => {
    let n = 0;
    for (let d = 0; d < 4; d += 1) {
      n += open[explorer.neighbors[cell * 4 + d]];
    }
    return n;
  };
  const dist2 = (cell) => {
    const x = cell % width;
    const y = (cell - x) / width;
    const dx = Math.min(Math.abs(x - goalX), width - Math.abs(x - goalX));
    const dy = Math.min(Math.abs(y - goalY), height - Math.abs(y - goalY));
    return dx * dx + dy * dy;
  };
  const point = (cell) => ({ x: cell % width, y: (cell - cell % width) / width });
  const step = [1, -1, width, -width];
  const dist2Start = (cell) => {
    const x = cell % width;
    const y = (cell - x) / width;
    const dx = Math.min(Math.abs(x - maze.start.x), width - Math.abs(x - maze.start.x));
    const dy = Math.min(Math.abs(y - maze.start.y), height - Math.abs(y - maze.start.y));
    return dx * dx + dy * dy;
  };
  const doubleLure = options.doubleLure === true;
  const straightBranches = options.straightBranches === true;
  const reverseFloor = Math.max(0, Math.trunc(options.reverseFloor ?? 0));
  const onRoute = new Uint8Array(size);
  maze.solutionPath.forEach((p) => {
    onRoute[p.y * width + p.x] = 1;
  });
  let evals = 0;
  const evaluate = () => {
    evals += 1;
    return explorer.run(open, startCell, goalCell);
  };
  const brokenCells = breakAccidentalCycles(width, height, open, startCell, goalCell, new Set(maze.solutionPath.map((p) => p.y * width + p.x)));
  let loopRecords = [];
  let loopDiagnostics = null;
  const loopTiles = [];
  const loopPlan = options.loops;
  const loopSearch = createLoopSearch(width, height, open);
  if (loopPlan !== void 0 && legacyLoopPlanSize(loopPlan) > 0) {
    const first = evaluate();
    if (first.reachedGoal) {
      const carved = carveLegacyLoops({
        width,
        height,
        open,
        neighbors: explorer.neighbors,
        startCell,
        goalCell,
        plan: loopPlan,
        rand: createStream5((seed ^ 1374496523) >>> 0),
        evaluate,
        feltLimit: baseTarget - LOOP_FELT_HEADROOM,
        search: loopSearch
      });
      loopRecords = carved.records;
      loopDiagnostics = { attempts: carved.attempts, rejected: carved.rejected };
      carved.records.forEach((record) => record.cells.forEach((cell) => {
        onRoute[cell] = 1;
        loopTiles.push({ x: cell % width, y: (cell - cell % width) / width });
      }));
    }
  }
  const stretchTiles = [];
  const stretchRemovedTiles = [];
  let bumps = 0;
  let run = evaluate();
  let routeLength = run.pathLength;
  let hopeless = run.reachedGoal && run.pathLength > baseTarget + overshoot;
  const tryBump = (depthWanted, accept) => {
    const path = [];
    for (let cell = startCell; cell >= 0 && path.length <= size; cell = run.pathNext[cell]) {
      path.push(cell);
      if (cell === goalCell) {
        break;
      }
    }
    const i = rand() % Math.max(1, path.length - 2);
    const a = path[i];
    const b = path[i + 1];
    const c = path[i + 2];
    if (b === void 0 || c === void 0 || b - a !== c - b || !(Math.abs(b - a) === 1 || Math.abs(b - a) === width) || !interior(a) || !interior(b) || !interior(c) || openCount(b) !== 2 || b === startCell || b === goalCell) {
      return false;
    }
    const axis = b - a;
    const perps = Math.abs(axis) === 1 ? [width, -width] : [1, -1];
    const first = rand() % 2;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const p = perps[(first + attempt) % 2];
      for (let d = depthWanted; d >= 1; d -= 1) {
        const chain = [];
        for (let k = 1; k <= d; k += 1) {
          chain.push(a + k * p);
        }
        chain.push(b + d * p);
        for (let k = d; k >= 1; k -= 1) {
          chain.push(c + k * p);
        }
        open[b] = 0;
        const carved = [];
        let ok = true;
        for (let k = 0; k < chain.length && ok; k += 1) {
          const cell = chain[k];
          const last = k === chain.length - 1;
          if (!interior(cell) || open[cell] === 1 || openCount(cell) !== (last ? 2 : 1)) {
            ok = false;
            break;
          }
          open[cell] = 1;
          carved.push(cell);
        }
        if (ok) {
          const next = evaluate();
          if (next.reachedGoal && accept(next)) {
            run = next;
            routeLength = next.pathLength;
            chain.forEach((cell) => {
              onRoute[cell] = 1;
              stretchTiles.push(point(cell));
            });
            stretchRemovedTiles.push(point(b));
            bumps += 1;
            return true;
          }
        }
        carved.forEach((cell) => {
          open[cell] = 0;
        });
        open[b] = 1;
        if (ok) {
          run = evaluate();
        }
      }
    }
    return false;
  };
  const routeTarget = Math.min(options.routeTarget ?? 0, baseTarget - 8);
  if (routeTarget > routeLength && run.reachedGoal && !hopeless) {
    let failures2 = 0;
    while (routeLength < routeTarget && failures2 < 160) {
      const wanted = Math.max(1, Math.min(maxBumpDepth, Math.floor((routeTarget - routeLength) / 2)));
      const before = routeLength;
      if (!tryBump(1 + rand() % wanted, (next) => next.pathLength > before && next.pathLength <= routeTarget + 1)) {
        failures2 += 1;
      }
    }
    run = evaluate();
  }
  const wrapPercent = Math.max(0, Math.trunc(options.wrapPricePercent ?? 0));
  let islandCellsDropped = 0;
  let loopSaving = 0;
  let wrapSaving = 0;
  let overCeiling = false;
  const meter = createRouteMeter(size, explorer.neighbors, startCell, goalCell);
  const planarMeter = createRouteMeter(size, createPlanarNeighbors(width, height), startCell, goalCell);
  const measureSavings = () => {
    const connectors = [];
    loopRecords.forEach((record) => record.cells.forEach((cell) => {
      if (open[cell] === 1) {
        connectors.push(cell);
      }
    }));
    const withLoops = meter(open);
    connectors.forEach((cell) => {
      open[cell] = 0;
    });
    const torusPlain = connectors.length > 0 ? meter(open) : withLoops;
    const planarPlain = planarMeter(open);
    connectors.forEach((cell) => {
      open[cell] = 1;
    });
    return {
      loop: connectors.length > 0 && withLoops > 0 && torusPlain > 0 ? Math.max(0, torusPlain - withLoops) : 0,
      wrap: torusPlain > 0 && planarPlain > 0 ? Math.max(0, planarPlain - torusPlain) : 0
    };
  };
  const priced = (saving, percent) => Math.floor(saving * percent / 100);
  let gatePenalty = 0;
  const currentGrid = () => {
    const rows = [];
    for (let y = 0; y < height; y += 1) {
      const row = [];
      for (let x = 0; x < width; x += 1) {
        row.push(open[y * width + x] === 1);
      }
      rows.push(row);
    }
    return rows;
  };
  let pricedBleedGates = [];
  const total = () => priced(loopSaving, FELT_LOOP_PRICE_PERCENT) + priced(wrapSaving, wrapPercent) - gatePenalty;
  ({ loop: loopSaving, wrap: wrapSaving } = measureSavings());
  {
    let dropped = false;
    while (loopRecords.length > 0 && options.feltCeiling !== void 0 && baseTarget + total() > options.feltCeiling) {
      const last = loopRecords[loopRecords.length - 1];
      last.cells.forEach((cell) => {
        open[cell] = 0;
      });
      loopRecords = loopRecords.slice(0, -1);
      ({ loop: loopSaving, wrap: wrapSaving } = measureSavings());
      dropped = true;
    }
    if (dropped) {
      const stranded = fillUnreachableCells(open, explorer.neighbors, startCell);
      if (stranded.length > 0) {
        islandCellsDropped = stranded.length;
        const gone = new Set(stranded);
        for (let index2 = stretchTiles.length - 1; index2 >= 0; index2 -= 1) {
          const tile = stretchTiles[index2];
          if (gone.has(tile.y * width + tile.x)) {
            stretchTiles.splice(index2, 1);
          }
        }
      }
      loopTiles.length = 0;
      loopRecords.forEach((record) => record.cells.forEach((cell) => {
        loopTiles.push(point(cell));
      }));
      run = evaluate();
    }
    if (options.bleedGatePrice !== void 0 && wrapPercent > 0 && wrapSaving > 0) {
      const gatePrice = options.bleedGatePrice(currentGrid());
      gatePenalty = Math.min(priced(wrapSaving, wrapPercent), Math.max(0, priced(Math.trunc(gatePrice.penalty), wrapPercent)));
      pricedBleedGates = gatePrice.gates;
    }
    overCeiling = options.feltCeiling !== void 0 && priced(wrapSaving, wrapPercent) > 0 && baseTarget + total() > options.feltCeiling;
    if (loopRecords.length > 0 || wrapPercent > 0) {
      target = baseTarget + total();
    }
  }
  const pricedSavingsHold = () => {
    if (loopRecords.length === 0 && wrapPercent <= 0) {
      return true;
    }
    if (pricedBleedGates.length > 0 && options.bleedGatePrice !== void 0) {
      const same2 = options.bleedGatePrice(currentGrid(), pricedBleedGates);
      if (Math.min(priced(wrapSaving, wrapPercent), priced(Math.trunc(same2.penalty), wrapPercent)) !== gatePenalty) {
        return false;
      }
    }
    const now = measureSavings();
    return now.loop === loopSaving && (wrapPercent <= 0 || now.wrap === wrapSaving);
  };
  if (overCeiling) {
    hopeless = true;
  }
  const addedTiles = [];
  const trimmedTiles = [];
  let branchesAdded = 0;
  let cellsTrimmed = 0;
  let capacityExhausted = false;
  const carveBranch = (host, dirIndex, length) => {
    const carved = [];
    let cell = host + step[dirIndex];
    if (!interior(cell) || open[cell] === 1 || openCount(cell) !== 1) {
      return carved;
    }
    let heading = dirIndex;
    for (; ; ) {
      open[cell] = 1;
      carved.push(cell);
      if (carved.length >= length) {
        break;
      }
      const straightFirst = rand() % 3 !== 0 || straightBranches;
      const turnA = (heading < 2 ? 2 : 0) + (rand() & 1);
      const turnB = (heading < 2 ? 2 : 0) + (1 - (turnA & 1));
      const order = straightFirst ? [heading, turnA, turnB] : [turnA, heading, turnB];
      let moved = false;
      for (const next of order) {
        const candidate = cell + step[next];
        if (interior(candidate) && open[candidate] !== 1 && openCount(candidate) === 1) {
          cell = candidate;
          heading = next;
          moved = true;
          break;
        }
      }
      if (!moved) {
        break;
      }
    }
    return carved;
  };
  const trimTip = (tip, count) => {
    const removed = [];
    let cell = tip;
    while (removed.length < count) {
      if (open[cell] !== 1 || onRoute[cell] === 1 || cell === startCell || cell === goalCell || !interior(cell) || openCount(cell) > 1) {
        break;
      }
      let parent = -1;
      for (let d = 0; d < 4; d += 1) {
        const next = explorer.neighbors[cell * 4 + d];
        if (open[next] === 1) {
          parent = next;
        }
      }
      open[cell] = 0;
      removed.push(cell);
      if (parent < 0) {
        break;
      }
      cell = parent;
    }
    return removed;
  };
  let felt = run.steps;
  let failures = 0;
  const failureCap = 40;
  let branchLimit = maxBranch;
  let forksRemaining = forkTarget;
  let forkFailures = 0;
  let decoysRemaining = loopPlan?.decoys ?? 0;
  let decoyFailures = 0;
  const decoyMaxCells = Math.max(LOOP_DECOY_MIN_CELLS, loopPlan?.maxConnector ?? 0);
  const regionIdx = new Int32Array(size);
  const regionQueue = new Int32Array(size);
  const tryDecoyLoop = () => {
    for (let probe = 0; probe < 24; probe += 1) {
      const host = rand() % size;
      if (open[host] !== 1 || run.visited[host] !== 1 || run.onPath[host] === 1 || onRoute[host] === 1 || host === startCell || host === goalCell || !interior(host)) {
        continue;
      }
      regionIdx.fill(-1);
      let head = 0;
      let tail = 0;
      regionIdx[host] = 0;
      regionQueue[tail] = host;
      tail += 1;
      while (head < tail) {
        const cell = regionQueue[head];
        head += 1;
        for (let d = 0; d < 4; d += 1) {
          const next2 = explorer.neighbors[cell * 4 + d];
          if (open[next2] !== 1 || regionIdx[next2] !== -1 || run.onPath[next2] === 1 || run.visited[next2] !== 1) {
            continue;
          }
          regionIdx[next2] = regionIdx[cell] + 1;
          regionQueue[tail] = next2;
          tail += 1;
        }
      }
      if (tail < 12) {
        continue;
      }
      const found = loopSearch.collect(host, 0, decoyMaxCells, regionIdx).filter((candidate) => candidate.path.length >= LOOP_DECOY_MIN_CELLS);
      if (found.length === 0) {
        continue;
      }
      const chosen = found[rand() % found.length];
      if (!loopSearch.carve(chosen.path)) {
        continue;
      }
      const next = evaluate();
      if (next.reachedGoal && windowGap(next.steps) < windowGap(felt)) {
        run = next;
        felt = next.steps;
        decoysRemaining -= 1;
        chosen.path.forEach((cell) => {
          onRoute[cell] = 1;
          loopTiles.push(point(cell));
        });
        loopRecords = [...loopRecords, { kind: "decoy", cells: chosen.path, from: 0, to: 0, saving: 0 }];
        return true;
      }
      chosen.path.forEach((cell) => {
        open[cell] = 0;
      });
      run = evaluate();
      return false;
    }
    return false;
  };
  while (evals < maxEvals && !hopeless && windowGap(felt) > 0) {
    const gap = target - felt;
    if (decoysRemaining > 0 && gap >= 12 && decoyFailures < 16 && rand() % 3 === 0) {
      if (tryDecoyLoop()) {
        failures = 0;
        continue;
      }
      decoyFailures += 1;
    }
    let edited = [];
    let trimmed = [];
    let bumped = false;
    let mode = "branch";
    let forkMode = false;
    if (gap > 0) {
      const wanted = Math.floor(gap / 2);
      mode = wanted >= 4 ? "branch" : "tip";
      let forkShare = 0;
      if (mode === "branch" && forksRemaining > 0) {
        forkShare = Math.floor(wanted / forksRemaining);
        if (forkShare < 4) {
          forksRemaining = 0;
        } else {
          forkMode = true;
        }
      }
      const routeFirst = forkMode || mode === "branch" && rand() % 4 !== 0;
      const usable = (cell, strict = routeFirst) => open[cell] === 1 && run.visited[cell] === 1 && cell !== startCell && cell !== goalCell && interior(cell) && (mode !== "tip" || openCount(cell) === 1 && run.onPath[cell] !== 1) && (!strict || run.onPath[cell] === 1);
      const length = forkMode ? Math.min(routeBranch, forkShare, 4 + rand() % Math.max(1, routeBranch - 3)) : mode === "branch" ? Math.min(wanted, branchLimit) : Math.max(1, Math.min(wanted, 12));
      const minimum = mode === "branch" ? Math.min(length, 4) : 1;
      for (let trial = 0; trial < 90 && edited.length === 0; trial += 1) {
        const strict = routeFirst && (forkMode || trial < 45);
        let chosen = rand() % size;
        if (!usable(chosen, strict)) {
          continue;
        }
        if ((rand() & 1) === 0) {
          const other = rand() % size;
          if (usable(other, strict) && dist2(other) < dist2(chosen)) {
            chosen = other;
          }
        }
        const startDir = rand() % 4;
        for (let k = 0; k < 4 && edited.length === 0; k += 1) {
          const dir = (startDir + k) % 4;
          const entry = chosen + step[dir];
          if (!interior(entry) || open[entry] === 1 || openCount(entry) !== 1) {
            continue;
          }
          if (run.onPath[chosen] === 1) {
            const next = run.pathNext[chosen];
            if (next < 0 || dist2(entry) >= dist2(next)) {
              continue;
            }
            if (doubleLure) {
              let prev = -1;
              for (let q = 0; q < 4; q += 1) {
                const p = explorer.neighbors[chosen * 4 + q];
                if (run.onPath[p] === 1 && run.pathNext[p] === chosen) {
                  prev = p;
                }
              }
              if (prev >= 0 && dist2Start(entry) >= dist2Start(prev)) {
                continue;
              }
            }
          }
          const carved = carveBranch(chosen, dir, run.onPath[chosen] === 1 ? Math.min(length, routeBranch) : length);
          if (carved.length >= minimum) {
            edited = carved;
          } else {
            carved.forEach((cell) => {
              open[cell] = 0;
            });
          }
        }
      }
      if (edited.length === 0 && mode === "tip") {
        const gapBefore = windowGap(felt);
        bumped = tryBump(Math.max(1, Math.min(wanted, maxBumpDepth)), (next) => windowGap(next.steps) < gapBefore && pricedSavingsHold());
        if (bumped) {
          felt = run.steps;
        }
      }
    } else {
      mode = "trim";
      let tip = -1;
      for (let probe = 0; probe < 80 && tip < 0; probe += 1) {
        const cell = rand() % size;
        if (open[cell] === 1 && run.visited[cell] === 1 && run.onPath[cell] !== 1 && onRoute[cell] !== 1 && cell !== startCell && cell !== goalCell && interior(cell) && openCount(cell) === 1) {
          tip = cell;
        }
      }
      if (tip >= 0) {
        trimmed = trimTip(tip, Math.max(1, Math.ceil((-gap - overshoot) / 2)));
      }
    }
    let accepted = bumped;
    if (edited.length > 0 || trimmed.length > 0) {
      const next = evaluate();
      if (windowGap(next.steps) < windowGap(felt)) {
        accepted = true;
        run = next;
        felt = next.steps;
        if (edited.length > 0) {
          if (mode === "branch") {
            branchesAdded += 1;
          }
          if (forkMode) {
            forksRemaining -= 1;
            forkFailures = 0;
          }
          edited.forEach((cell) => addedTiles.push(point(cell)));
        }
        trimmed.forEach((cell) => trimmedTiles.push(point(cell)));
        cellsTrimmed += trimmed.length;
      } else {
        edited.forEach((cell) => {
          open[cell] = 0;
        });
        trimmed.forEach((cell) => {
          open[cell] = 1;
        });
        run = evaluate();
      }
    }
    if (accepted) {
      failures = 0;
    } else {
      if (forkMode) {
        forkFailures += 1;
        if (forkFailures >= 12) {
          forksRemaining = 0;
        }
      }
      failures += 1;
      if (failures % 12 === 0) {
        branchLimit = Math.max(4, Math.floor(branchLimit / 2));
      }
      if (failures >= failureCap) {
        capacityExhausted = gap > 0;
        break;
      }
    }
  }
  const fillTarget = Math.max(0, Math.trunc(options.fillFloor ?? 0));
  const fillTiles = [];
  if (fillTarget > 0 && !hopeless && windowGap(felt) === 0 && run.reachedGoal) {
    const fillRand = createStream5((seed ^ 1013904242) >>> 0);
    const landedSteps = felt;
    let floorNow = 0;
    for (let cell = 0; cell < size; cell += 1) {
      floorNow += open[cell];
    }
    let fillEvals = 0;
    const hostsATip = (cell) => {
      for (let d = 0; d < 4; d += 1) {
        const next = explorer.neighbors[cell * 4 + d];
        if (open[next] === 1 && next !== startCell && next !== goalCell && openCount(next) === 1) {
          return true;
        }
      }
      return false;
    };
    const roomAhead = (host, d) => {
      let room = 0;
      for (let cell = host + step[d]; room < FILL_MAX_BRANCH && interior(cell) && open[cell] !== 1 && openCount(cell) === (room === 0 ? 1 : 0); cell += step[d]) {
        room += 1;
      }
      return room;
    };
    const tryBranch = (host, d) => {
      const entry = host + step[d];
      if (!interior(host) || open[host] !== 1 || host === startCell || host === goalCell || openCount(host) < 2 || hostsATip(host)) {
        return 0;
      }
      const along = d < 2 ? width : 1;
      for (let k = 2; k <= FILL_SPACING; k += 1) {
        if (open[entry + k * along] === 1 || open[entry - k * along] === 1) {
          return 0;
        }
      }
      const room = roomAhead(host, d);
      const picked = room > MIN_DEAD_END_BRANCH_CELLS ? MIN_DEAD_END_BRANCH_CELLS + fillRand() % (room - MIN_DEAD_END_BRANCH_CELLS + 1) : room;
      const lengths = [.../* @__PURE__ */ new Set([picked, Math.min(room, FELT_VISION_CELLS), MIN_DEAD_END_BRANCH_CELLS])].filter((length) => length >= MIN_DEAD_END_BRANCH_CELLS && length <= room);
      for (const length of lengths) {
        if (fillEvals >= FILL_MAX_EVALS) {
          return 0;
        }
        const carved = [];
        for (let k = 0; k < length; k += 1) {
          const cell = entry + k * step[d];
          open[cell] = 1;
          carved.push(cell);
        }
        fillEvals += 1;
        const after = evaluate();
        if (after.reachedGoal && after.steps === landedSteps) {
          carved.forEach((cell) => fillTiles.push(point(cell)));
          return length;
        }
        carved.forEach((cell) => {
          open[cell] = 0;
        });
      }
      return 0;
    };
    const inLine = (cell, axis) => {
      const side = axis === 1 ? width : 1;
      return open[cell] === 1 && open[cell - axis] === 1 && open[cell + axis] === 1 && open[cell - side] !== 1 && open[cell + side] !== 1;
    };
    for (let round = 0; round < FILL_HALL_ROUNDS && fillEvals < FILL_MAX_EVALS; round += 1) {
      const halls = [];
      for (const axis of [1, width]) {
        const outer = axis === 1 ? height : width;
        const inner = axis === 1 ? width : height;
        for (let o = 1; o < outer - 1; o += 1) {
          let cells = [];
          for (let i = 0; i <= inner; i += 1) {
            const cell = axis === 1 ? o * width + i : i * width + o;
            if (i < inner && i > 0 && i < inner - 1 && inLine(cell, axis)) {
              cells.push(cell);
              continue;
            }
            if (cells.length >= HALL_MIN_CELLS) {
              halls.push({ cells, axis });
            }
            cells = [];
          }
        }
      }
      if (halls.length === 0) {
        break;
      }
      let broke = 0;
      for (const hall of halls) {
        const middle = hall.cells.length >> 1;
        for (let offset = 0; offset < hall.cells.length; offset += 1) {
          const index2 = middle + ((offset & 1) === 0 ? offset >> 1 : -(offset + 1 >> 1));
          if (index2 < 2 || index2 > hall.cells.length - 3) {
            continue;
          }
          const host = hall.cells[index2];
          const sides = hall.axis === 1 ? [2, 3] : [0, 1];
          const ordered = roomAhead(host, sides[0]) >= roomAhead(host, sides[1]) ? sides : [sides[1], sides[0]];
          let done = false;
          for (const d of ordered) {
            const entry = host + step[d];
            if (!interior(entry) || open[entry] === 1 || openCount(entry) !== 1) {
              continue;
            }
            const added = tryBranch(host, d);
            if (added > 0) {
              floorNow += added;
              broke += 1;
              done = true;
              break;
            }
          }
          if (done || fillEvals >= FILL_MAX_EVALS) {
            break;
          }
        }
      }
      if (broke === 0) {
        break;
      }
    }
    for (let round = 0; round < FILL_ROUNDS && floorNow < fillTarget && fillEvals < FILL_MAX_EVALS; round += 1) {
      const candidates = [];
      for (let host = 0; host < size; host += 1) {
        if (open[host] !== 1 || host === startCell || host === goalCell || !interior(host) || openCount(host) < 2 || hostsATip(host)) {
          continue;
        }
        for (let d = 0; d < 4; d += 1) {
          const entry = host + step[d];
          if (!interior(entry) || open[entry] === 1 || openCount(entry) !== 1) {
            continue;
          }
          const room = roomAhead(host, d);
          if (room < MIN_DEAD_END_BRANCH_CELLS) {
            continue;
          }
          candidates.push({ key: host * 4 + d, score: room * 4 + fillRand() % 3 });
        }
      }
      candidates.sort((left, right) => right.score - left.score || left.key - right.key);
      let progressed = false;
      for (const candidate of candidates) {
        if (floorNow >= fillTarget || fillEvals >= FILL_MAX_EVALS) {
          break;
        }
        const added = tryBranch(candidate.key >> 2, candidate.key & 3);
        if (added > 0) {
          floorNow += added;
          progressed = true;
        }
      }
      if (!progressed) {
        break;
      }
    }
    run = evaluate();
    felt = run.steps;
  }
  const fringeWanted = Math.max(0, Math.trunc(options.fringeCells ?? 0));
  const fringeTiles = [];
  let fringePlaced = 0;
  if (fringeWanted > 0 && !hopeless && windowGap(felt) === 0) {
    const fringeRand = createStream5((seed ^ 795549075) >>> 0);
    const landedSteps = felt;
    const passes = FELT_VISION_CELLS - MIN_DEAD_END_BRANCH_CELLS + 1;
    for (let pass = 0; pass < passes && fringeWanted - fringePlaced >= MIN_DEAD_END_BRANCH_CELLS; pass += 1) {
      const longest = FELT_VISION_CELLS - pass;
      const candidates = [];
      for (let cell = 0; cell < size; cell += 1) {
        if (open[cell] !== 1 || cell === startCell || cell === goalCell || !interior(cell) || openCount(cell) < 2) {
          continue;
        }
        for (let d = 0; d < 4; d += 1) {
          const entry = cell + step[d];
          if (interior(entry) && open[entry] !== 1 && openCount(entry) === 1) {
            candidates.push(cell * 4 + d);
          }
        }
      }
      for (let index2 = candidates.length - 1; index2 > 0; index2 -= 1) {
        const other = fringeRand() % (index2 + 1);
        const held = candidates[index2];
        candidates[index2] = candidates[other];
        candidates[other] = held;
      }
      for (const candidate of candidates) {
        const owed = fringeWanted - fringePlaced;
        if (owed < MIN_DEAD_END_BRANCH_CELLS) {
          break;
        }
        const host = candidate >> 2;
        const dir = candidate & 3;
        const entry = host + step[dir];
        if (!interior(entry) || open[entry] === 1 || openCount(entry) !== 1 || openCount(host) < 2) {
          continue;
        }
        let wanted = Math.min(owed, MIN_DEAD_END_BRANCH_CELLS + fringeRand() % (longest - MIN_DEAD_END_BRANCH_CELLS + 1));
        if (owed - wanted === 1) {
          wanted = wanted < longest ? wanted + 1 : wanted - 1;
        }
        const chain = [entry];
        open[entry] = 1;
        let heading = dir;
        while (chain.length < wanted) {
          const tail = chain[chain.length - 1];
          const turnFirst = fringeRand() % 2;
          const headings = [heading, (heading < 2 ? 2 : 0) + turnFirst, (heading < 2 ? 2 : 0) + (1 - turnFirst)];
          let grew = false;
          for (const nextHeading of headings) {
            const next = tail + step[nextHeading];
            if (!interior(next) || open[next] === 1 || openCount(next) !== 1) {
              continue;
            }
            open[next] = 1;
            chain.push(next);
            heading = nextHeading;
            grew = true;
            break;
          }
          if (!grew) {
            break;
          }
        }
        const after = chain.length >= MIN_DEAD_END_BRANCH_CELLS ? evaluate() : null;
        if (after !== null && after.reachedGoal && after.steps === landedSteps) {
          fringePlaced += chain.length;
          chain.forEach((cell) => fringeTiles.push(point(cell)));
        } else {
          chain.forEach((cell) => {
            open[cell] = 0;
          });
        }
      }
    }
    for (let round = 0; round < 6 && fringePlaced < fringeWanted; round += 1) {
      const tips = [];
      for (let cell = 0; cell < size; cell += 1) {
        if (!interior(cell) || onRoute[cell] === 1) {
          continue;
        }
        const probe = probeDeadEndBranch(open, explorer.neighbors, cell, startCell, goalCell);
        if (probe !== null && probe.length < FELT_VISION_CELLS) {
          tips.push(cell);
        }
      }
      for (let index2 = tips.length - 1; index2 > 0; index2 -= 1) {
        const other = fringeRand() % (index2 + 1);
        const held = tips[index2];
        tips[index2] = tips[other];
        tips[other] = held;
      }
      const ranked = tips.map((tip) => ({ tip, length: probeDeadEndBranch(open, explorer.neighbors, tip, startCell, goalCell).length })).sort((left, right) => left.length - right.length);
      let progressed = false;
      for (const { tip } of ranked) {
        if (fringePlaced >= fringeWanted) {
          break;
        }
        for (let k = 0; k < 4; k += 1) {
          const cell = tip + step[k];
          if (!interior(cell) || open[cell] === 1 || openCount(cell) !== 1) {
            continue;
          }
          open[cell] = 1;
          const after = evaluate();
          if (after.reachedGoal && after.steps === landedSteps) {
            fringePlaced += 1;
            fringeTiles.push(point(cell));
            progressed = true;
            break;
          }
          open[cell] = 0;
        }
      }
      if (!progressed) {
        break;
      }
    }
    run = evaluate();
    felt = run.steps;
  }
  const fringeShortfall = fringeWanted > 0 ? fringeWanted - fringePlaced : 0;
  let stubLengthened = [];
  let stubRemoved = [];
  let stubRemaining = 0;
  if (run.reachedGoal) {
    const stubContext = { open, neighbors: explorer.neighbors, startCell, goalCell };
    if (countStubTips(stubContext) > 0) {
      const landedSteps = run.steps;
      const fixed = fixOneTileStubs({
        ...stubContext,
        step,
        interior,
        rand: createStream5((seed ^ 1779033703) >>> 0),
        verify: () => {
          const after = evaluate();
          return after.reachedGoal && after.steps === landedSteps;
        }
      });
      stubLengthened = fixed.lengthened.map(point);
      stubRemoved = fixed.removed.map(point);
      stubRemaining = fixed.remaining;
      run = evaluate();
      felt = run.steps;
    }
  }
  let reverseFelt = 0;
  if (run.reachedGoal) {
    const backward = explorer.run(open, goalCell, startCell);
    reverseFelt = backward.reachedGoal ? backward.steps - total() : 0;
    run = evaluate();
  }
  const reverseShortfall = reverseFloor > 0 ? Math.max(0, reverseFloor - reverseFelt) : 0;
  const islandCellsForced = fillUnreachableCells(open, explorer.neighbors, startCell).length;
  const grid = currentGrid();
  const gateShortfall = pricedBleedGates.length > 0 && options.bleedGatePrice !== void 0 ? Math.abs(Math.min(priced(wrapSaving, wrapPercent), priced(Math.trunc(options.bleedGatePrice(grid, pricedBleedGates).penalty), wrapPercent)) - gatePenalty) : 0;
  return {
    grid,
    felt,
    target,
    onTarget: windowGap(felt) === 0 && gateShortfall === 0 && fringeShortfall === 0 && reverseShortfall === 0 && stubRemaining === 0,
    routeLength,
    bumps,
    branchesAdded,
    cellsTrimmed,
    addedTiles,
    trimmedTiles,
    cyclesBroken: brokenCells.length,
    loops: loopRecords,
    loopSaving,
    wrapSaving,
    gatePenalty,
    pricedBleedGates,
    pricedBleedGate: pricedBleedGates[0] ?? null,
    baseTarget,
    loopDiagnostics,
    // Connector cells still open at the end (a later switchback bump can close one).
    loopTiles: loopTiles.filter((tile) => open[tile.y * width + tile.x] === 1),
    fringeTiles,
    fringeShortfall,
    fillTiles,
    stubLengthened,
    stubRemoved,
    stubRemaining,
    islandCellsDropped,
    islandCellsForced,
    reverseFelt,
    reverseShortfall,
    stretchTiles,
    stretchRemovedTiles,
    capacityExhausted,
    evals,
    windowDistance: windowGap(felt) + gateShortfall + fringeShortfall + reverseShortfall + stubRemaining,
    tieDeviationPercent: run.reachedGoal ? measureTieDeviationPercent(explorer, open, startCell, goalCell, felt) : 0,
    hopeless
  };
};
var tuneMazeFeltToTarget = (maze, target, seed, options = {}) => {
  let best = null;
  const attempts = Math.max(1, Math.trunc(options.attempts ?? FELT_TUNING_ATTEMPTS));
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const result = tuneOnce(maze, target, Math.imul(seed >>> 0, 625341585) + Math.imul(attempt, 2654435761) >>> 0, options);
    if (best === null || result.windowDistance < best.windowDistance || result.windowDistance === best.windowDistance && result.tieDeviationPercent < best.tieDeviationPercent) {
      best = result;
    }
    if (result.hopeless) {
      break;
    }
    if (result.onTarget && result.tieDeviationPercent <= FELT_TIE_DEVIATION_LIMIT_PERCENT) {
      break;
    }
    if (result.onTarget && result.loops.length === 0) {
      break;
    }
  }
  return best;
};

// src/legacy-runtime/legacyRuntimeSeed.ts
var DEFAULT_LEGACY_RUNTIME_SEED = 3749;
var toFiniteIntegerSeed = (seed) => {
  if (!Number.isFinite(seed)) {
    return null;
  }
  return Math.abs(Math.trunc(seed)) >>> 0;
};
var normalizeLegacyRuntimeSeed = (seed, fallback = DEFAULT_LEGACY_RUNTIME_SEED) => {
  const normalizedSeed = toFiniteIntegerSeed(seed);
  if (normalizedSeed !== null && normalizedSeed > 0) {
    return normalizedSeed;
  }
  const normalizedFallback = toFiniteIntegerSeed(fallback);
  return normalizedFallback !== null && normalizedFallback > 0 ? normalizedFallback : DEFAULT_LEGACY_RUNTIME_SEED;
};

// src/legacy-runtime/legacyBoardFullHeight.ts
var MAX_STEPS = LEGACY_GRID_GROWTH_MAX / 2;
var applyLegacyGridGrowth = (dims, growth, minGridAxis) => {
  const width = normalizeGridDimension(dims.width, minGridAxis);
  const height = normalizeGridDimension(dims.height, minGridAxis);
  if (growth === void 0) {
    return { width: dims.width, height: dims.height };
  }
  return {
    width: normalizeGridDimension(width + growth.cols, minGridAxis),
    height: normalizeGridDimension(height + growth.rows, minGridAxis)
  };
};

// src/legacy-runtime/legacyGenerationLifecycle.ts
var LEGACY_REQUIRED_GENERATION_PROCESS_STAGE_IDS = [0, 3, 4, 6, 7, 8];
var LEGACY_OPTIONAL_SHORTCUT_PROCESS_STAGE_ID = 5;
var LEGACY_GENERATION_ENTRY_STAGE_ID = 0;
var LEGACY_LEVEL_BUILDING_DELAY_DURATION_MS = null;
var LEGACY_LEVEL_BUILDING_DELAY_DURATION_SOURCE = "legacy-variable-unrecovered";
var LEGACY_MIN_SCALE2 = 25;
var LEGACY_MAX_SCALE2 = 150;
var LEGACY_GENERATION_SELECTION_DEFAULT_CANDIDATES = 3;
var LEGACY_GENERATION_SELECTION_DEFAULT_TOLERANCE = 8;
var LEGACY_GENERATION_SELECTION_MAX_CANDIDATES = 9;
var LEGACY_GENERATION_SELECTION_ADAPTIVE_RETRY_CANDIDATES = 3;
var LEGACY_GENERATION_SELECTION_PRESSURE_RETRY_CANDIDATES = 3;
var LEGACY_GENERATION_SELECTION_PRESSURE_RETRY_MIN_TARGET = 46;
var LEGACY_MENU_MIN_SHORTCUT_COUNT2 = 6;
var resolveLegacyGenerationScale = (scale, minScale = LEGACY_MIN_SCALE2) => Math.max(minScale, Math.min(LEGACY_MAX_SCALE2, Math.round(scale * 1e4) / 1e4));
var resolveLegacyShortcutCountModifier = (mode) => mode === "menu" ? legacyTuning.board.shortcutCountModifier.menu : legacyTuning.board.shortcutCountModifier.game;
var resolveLegacyShortcutCount = (mode, normalizedScale, shortcutCountModifier) => {
  const formulaCount = Math.trunc(normalizedScale * shortcutCountModifier);
  if (mode !== "menu" || normalizedScale <= 35) {
    return formulaCount;
  }
  return Math.max(LEGACY_MENU_MIN_SHORTCUT_COUNT2, formulaCount);
};
var resolveLegacyGenerationBudgetContract = (mode, scale, generationProfile) => {
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  const normalizedScale = resolveLegacyGenerationScale(scale, profile.minGridAxis ?? LEGACY_MIN_SCALE2);
  const checkpointModifier = legacyTuning.board.checkPointModifier;
  const shortcutCountModifier = resolveLegacyShortcutCountModifier(mode);
  const baseCheckpointCount = Math.trunc(normalizedScale + normalizedScale * checkpointModifier);
  const shortcutCount = clampInteger(
    Math.trunc(resolveLegacyShortcutCount(mode, normalizedScale, shortcutCountModifier) * profile.shortcutCountMultiplier),
    0,
    normalizedScale
  );
  return {
    scale: normalizedScale,
    checkpointModifier,
    checkpointCount: clampInteger(
      Math.trunc(baseCheckpointCount * profile.checkpointCountMultiplier),
      4,
      Math.trunc(normalizedScale * 2)
    ),
    shortcutCountModifier,
    shortcutCount,
    shortcutStageEnabled: normalizedScale > 35 && shortcutCount > 0
  };
};
var resolveLegacyGenerationTickGateContract = () => ({
  entryStageId: LEGACY_GENERATION_ENTRY_STAGE_ID,
  waitsForLevelBuildingDelay: true,
  armsDelayStartOnQueue: true,
  consumesWhileUninitialized: true,
  consumesWhileInitialized: false,
  requiresLevelBuildingStartTime: true,
  requiresLevelBuildingDelayStartedFlag: true,
  levelBuildingDelayDurationMs: LEGACY_LEVEL_BUILDING_DELAY_DURATION_MS,
  levelBuildingDelayDurationSource: LEGACY_LEVEL_BUILDING_DELAY_DURATION_SOURCE,
  initializedResetBypassesDelayGate: true,
  resetsLevelBuildingTimerAfterConsume: true
});
var resolveLegacyGenerationProcessStageIds = (scale, generationProfile, mode = "play") => resolveLegacyGenerationBudgetContract(mode, scale, generationProfile).shortcutStageEnabled ? [...LEGACY_REQUIRED_GENERATION_PROCESS_STAGE_IDS.slice(0, 3), LEGACY_OPTIONAL_SHORTCUT_PROCESS_STAGE_ID, ...LEGACY_REQUIRED_GENERATION_PROCESS_STAGE_IDS.slice(3)] : [...LEGACY_REQUIRED_GENERATION_PROCESS_STAGE_IDS];
var resolveLegacyMazeBuildKind = (mode) => mode === "menu" ? "menu-generated" : "play-generated";
var resolveLegacyGenerationStageName = (stageId) => {
  switch (stageId) {
    case 0:
      return "CreateGrid";
    case 3:
      return "MapPath";
    case 4:
      return "CreatePath";
    case 5:
      return "CreateShortCuts";
    case 6:
      return "Draw";
    case 7:
      return "Finalize";
    case 8:
      return "Reset";
    default:
      return stageId;
  }
};
var createLegacyStageContract = (mode, stageId, shortcutStageEnabled) => {
  const pathStageAdvanceTarget = shortcutStageEnabled ? 5 : 6;
  if (mode === "play") {
    switch (stageId) {
      case 7:
        return {
          advancesToStageId: null,
          id: stageId,
          name: resolveLegacyGenerationStageName(stageId),
          completionSignal: "player-finalized",
          executionKind: "finalize-state",
          batchSize: null,
          batchUnit: null,
          skipToStageIdWhenDisabled: null
        };
      case 8:
        return {
          advancesToStageId: null,
          id: stageId,
          name: resolveLegacyGenerationStageName(stageId),
          completionSignal: "play-reset-template-return",
          executionKind: "reset-branch",
          batchSize: null,
          batchUnit: null,
          skipToStageIdWhenDisabled: null
        };
      case 6:
        return {
          advancesToStageId: 7,
          id: stageId,
          name: resolveLegacyGenerationStageName(stageId),
          completionSignal: "draw-iteration-complete",
          executionKind: "row-slice",
          batchSize: 1,
          batchUnit: "rows",
          skipToStageIdWhenDisabled: null
        };
      default:
        return {
          advancesToStageId: stageId === 0 ? 3 : stageId === 3 ? 4 : stageId === 4 ? pathStageAdvanceTarget : stageId === 5 ? 6 : 7,
          id: stageId,
          name: resolveLegacyGenerationStageName(stageId),
          completionSignal: stageId === 0 ? "grid-spawn-complete" : stageId === 3 ? "checkpoint-budget-exhausted" : stageId === 4 ? "path-array-exhausted" : stageId === 5 ? "shortcut-budget-exhausted" : "draw-iteration-complete",
          executionKind: "full-stage",
          batchSize: null,
          batchUnit: null,
          skipToStageIdWhenDisabled: stageId === 5 ? 6 : null
        };
    }
  }
  switch (stageId) {
    case 0:
      return {
        advancesToStageId: 3,
        id: stageId,
        name: resolveLegacyGenerationStageName(stageId),
        completionSignal: "grid-spawn-complete",
        executionKind: "row-slice",
        batchSize: 1,
        batchUnit: "rows",
        skipToStageIdWhenDisabled: null
      };
    case 3:
      return {
        advancesToStageId: 4,
        id: stageId,
        name: resolveLegacyGenerationStageName(stageId),
        completionSignal: "checkpoint-budget-exhausted",
        executionKind: "checkpoint-pass",
        batchSize: 1,
        batchUnit: "checkpoint-passes",
        skipToStageIdWhenDisabled: null
      };
    case 4:
      return {
        advancesToStageId: pathStageAdvanceTarget,
        id: stageId,
        name: resolveLegacyGenerationStageName(stageId),
        completionSignal: "path-array-exhausted",
        executionKind: "path-batch",
        batchSize: 4,
        batchUnit: "path-tiles",
        skipToStageIdWhenDisabled: null
      };
    case 5:
      return {
        advancesToStageId: 6,
        id: stageId,
        name: resolveLegacyGenerationStageName(stageId),
        completionSignal: "shortcut-budget-exhausted",
        executionKind: "shortcut-attempt",
        batchSize: 1,
        batchUnit: "shortcut-attempts",
        skipToStageIdWhenDisabled: 6
      };
    case 6:
      return {
        advancesToStageId: 7,
        id: stageId,
        name: resolveLegacyGenerationStageName(stageId),
        completionSignal: "draw-iteration-complete",
        executionKind: "row-slice",
        batchSize: 1,
        batchUnit: "rows",
        skipToStageIdWhenDisabled: null
      };
    case 7:
      return {
        advancesToStageId: null,
        id: stageId,
        name: resolveLegacyGenerationStageName(stageId),
        completionSignal: "player-finalized",
        executionKind: "finalize-state",
        batchSize: null,
        batchUnit: null,
        skipToStageIdWhenDisabled: null
      };
    case 8:
      return {
        advancesToStageId: LEGACY_GENERATION_ENTRY_STAGE_ID,
        id: stageId,
        name: resolveLegacyGenerationStageName(stageId),
        completionSignal: "menu-reset-delay-rearmed",
        executionKind: "reset-branch",
        batchSize: null,
        batchUnit: null,
        skipToStageIdWhenDisabled: null
      };
    default:
      return stageId;
  }
};
var resolveLegacyGenerationExecutionPlan = (mode, scale, generationProfile) => {
  const budget = resolveLegacyGenerationBudgetContract(mode, scale, generationProfile);
  return resolveLegacyGenerationProcessStageIds(scale, generationProfile, mode).map((stageId) => createLegacyStageContract(mode, stageId, budget.shortcutStageEnabled));
};
var resolveLegacyGenerationStageCursor = (executionPlan, phase) => {
  const fallbackStage = executionPlan[0];
  const stage = executionPlan.find((candidate) => phase === "queued-entry" ? candidate.id === LEGACY_GENERATION_ENTRY_STAGE_ID : phase === "consumed-finalized" ? candidate.id === 7 : candidate.id === 8) ?? fallbackStage;
  if (!stage) {
    throw new Error("Legacy generation stage cursor requires a non-empty execution plan.");
  }
  const stageIndex = executionPlan.findIndex((candidate) => candidate.id === stage.id);
  return {
    phase,
    currentStageId: stage.id,
    completionSignal: stage.completionSignal,
    previousStageIds: executionPlan.slice(0, Math.max(0, stageIndex)).map((candidate) => candidate.id),
    remainingStageIds: executionPlan.slice(stageIndex + 1).map((candidate) => candidate.id),
    processComplete: phase === "consumed-finalized"
  };
};
var classifyLegacyGenerationDelivery = (difference, tolerance) => {
  if (difference < -tolerance) {
    return "under-target";
  }
  if (difference > tolerance) {
    return "over-target";
  }
  return "on-target";
};
var resolveLegacyGenerationDefaultCandidateCount = (targetComplexity) => {
  if (targetComplexity >= 144) {
    return 9;
  }
  if (targetComplexity >= 112) {
    return 7;
  }
  if (targetComplexity >= 72) {
    return 5;
  }
  return LEGACY_GENERATION_SELECTION_DEFAULT_CANDIDATES;
};
var resolveLegacyMazeDimensionsForScale = resolveLegacyBoardDimensions;
var buildLegacyRuntimeMazeForMode = (mode, scale, seed, generationProfile, aspectRatio = 1) => {
  const buildKind = resolveLegacyMazeBuildKind(mode);
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  const budget = resolveLegacyGenerationBudgetContract(mode, scale, profile);
  const resolvedShortcutCount = budget.shortcutStageEnabled ? budget.shortcutCount : 0;
  const { width, height } = applyLegacyGridGrowth(
    resolveLegacyMazeDimensionsForScale(scale, aspectRatio),
    profile.gridGrowth,
    profile.minGridAxis
  );
  return buildKind === "menu-generated" ? createLegacyGeneratedMenuMaze(width, height, seed, resolvedShortcutCount, profile) : createLegacyMaze(width, height, seed, resolvedShortcutCount, profile);
};
var resolveLegacyBuildGridSize = (_mode, scale, generationProfile, aspectRatio) => {
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  const { width, height } = applyLegacyGridGrowth(
    resolveLegacyMazeDimensionsForScale(scale, aspectRatio),
    profile.gridGrowth,
    profile.minGridAxis
  );
  return { width: normalizeGridDimension(width, profile.minGridAxis), height: normalizeGridDimension(height, profile.minGridAxis) };
};
var buildLegacyRuntimeMazeWithStubRule = (mode, scale, seed, generationProfile, aspectRatio = 1) => applyOneTileStubRule(
  buildLegacyRuntimeMazeForMode(mode, scale, seed, generationProfile, aspectRatio)
);
var createLegacyUnderTargetPressureProfile = (generationProfile) => {
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  return normalizeLegacyMazeGenerationProfile({
    journeyLegs: profile.journeyLegs,
    journeyStart: profile.journeyStart,
    borderFeederTargetPerSide: Math.min(8, Math.max(2, (profile.borderFeederTargetPerSide ?? 0) + 1)),
    checkpointCountMultiplier: profile.checkpointCountMultiplier * 1.16,
    requiredOppositeBorderConnections: {
      horizontal: true,
      vertical: true
    },
    routeQualityReinforcementMultiplier: Math.max(0.65, profile.routeQualityReinforcementMultiplier * 1.18),
    shortcutCountMultiplier: Math.max(0.65, profile.shortcutCountMultiplier * 1.18)
  });
};
var createLegacyAdaptiveUnderTargetProfile = (generationProfile) => {
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  return normalizeLegacyMazeGenerationProfile({
    journeyLegs: profile.journeyLegs,
    journeyStart: profile.journeyStart,
    borderFeederTargetPerSide: Math.min(8, Math.max(3, (profile.borderFeederTargetPerSide ?? 0) + 2)),
    checkpointCountMultiplier: profile.checkpointCountMultiplier * 1.28,
    requiredOppositeBorderConnections: {
      horizontal: true,
      vertical: true
    },
    routeQualityReinforcementMultiplier: Math.max(0.82, profile.routeQualityReinforcementMultiplier * 1.32),
    shortcutCountMultiplier: Math.max(0.82, profile.shortcutCountMultiplier * 1.28)
  });
};
var resolveLegacyAdaptiveUnderTargetScale = (scale) => {
  const normalizedScale = resolveLegacyGenerationScale(scale, LEGACY_MIN_GRID_AXIS);
  if (normalizedScale >= LEGACY_MAX_SCALE2) {
    return normalizedScale;
  }
  return clampInteger(
    Math.max(normalizedScale + 2, Math.ceil(normalizedScale * 1.14)),
    LEGACY_MIN_GRID_AXIS,
    Math.min(LEGACY_MAX_SCALE2, Math.max(normalizedScale, LEGACY_BOARD_SIZE_RULE2_CAP_SCALE))
  );
};
var WRAP_LOST_RANK_PENALTY = 0.75;
var GATE_MISSED_RANK_PENALTY = 0.6;
var GATE_MISSED_TIE_RANK_PENALTY = 0.4;
var TIE_SEVERE_RANK_PENALTY = 0.95;
var GATE_PLAIN_FALLBACK_BASES = 4;
var GATE_RESCUE_BASES = 24;
var GATE_RESCUE_FULL_CELLS = 1e3;
var GATE_RESCUE_SEED_INDEX = 2 * GEOMETRY_BUDGET_BASE_CANDIDATES;
var GATE_GUARANTEE_BASES = 24;
var GATE_GUARANTEE_TOLERANCE = 30;
var GATE_GUARANTEE_SEED_INDEX = GATE_RESCUE_SEED_INDEX + GATE_RESCUE_BASES;
var LADDER_SHORTFALL_RANK_PENALTY = 0.08;
var LADDER_SHORTFALL_RANK_CAP = 0.32;
var LADDER_SHAPE_SEARCH_BASES = 4;
var LADDER_STEP_DOWN_BASES = 4;
var LADDER_STEP_DOWN_EXTRA_BASES = 4;
var LADDER_GATE_LONE_WRAP_BASES = 4;
var LADDER_LATE_STEP_DOWN_BASES = 8;
var selectLegacyGeometryBudgetMaze = (mode, scale, seed, generationProfile, budgetLevel, selectionOptions, aspectRatio) => {
  const feltLevel = resolveGeometryBudgetFeltLevel(budgetLevel);
  const fringeCells = resolveGeometryBudgetFringeCells(budgetLevel);
  const fillFloor = resolveGeometryBudgetFillFloor(budgetLevel);
  const feltPermille = generationProfile.feltScalesWithBoard === true ? resolveGeometryBudgetBoardFeltPermille(scale) : 1e3;
  const unscaledGateTarget = resolveGeometryBudgetTarget(feltLevel);
  const gateTarget = unscaledGateTarget === null ? null : scaleGeometryBudgetFelt(unscaledGateTarget, feltPermille);
  const routeTarget = scaleGeometryBudgetFelt(resolveGeometryBudgetRouteTarget(feltLevel), feltPermille);
  const maxBranch = resolveGeometryBudgetMaxBranch(feltLevel);
  const routeBranch = resolveGeometryBudgetRouteBranch(feltLevel);
  const forks = resolveGeometryBudgetForks(feltLevel);
  const ladderLevel = generationProfile.wrapLadderLevel ?? budgetLevel;
  const gateLevel = isBleedGateLevel(ladderLevel);
  const profileRungs = generationProfile.requiredOppositeBorderConnections.horizontal ? 2 : generationProfile.requiredOppositeBorderConnections.vertical ? 1 : 0;
  const ladderGrid = selectionOptions.wrapRungs === void 0 ? resolveLegacyBuildGridSize(mode, scale, generationProfile, aspectRatio) : null;
  const wrapShape = (() => {
    if (ladderGrid !== null) {
      return resolveWrapLadderShape(ladderLevel, seed, ladderGrid.width, ladderGrid.height);
    }
    const rungs = Math.min(profileRungs, Math.max(0, Math.trunc(selectionOptions.wrapRungs ?? 0)));
    if (rungs === 1) {
      return resolveGeometryBudgetLoneWrapAxis(feltLevel, seed) === "horizontal" ? { horizontal: 1, vertical: 0 } : { horizontal: 0, vertical: 1 };
    }
    return { horizontal: rungs >= 2 ? 1 : 0, vertical: rungs >= 1 ? 1 : 0 };
  })();
  const wrapRungs = countWrapLadderShape(wrapShape);
  const switchCap = gateLevel ? selectionOptions.wrapRungs === void 0 ? Math.min(wrapRungs, resolveSwitchLadderCap(ladderLevel)) : 1 : 0;
  const gateSearch = selectionOptions.wrapRungs === void 0 ? gateLevel && wrapRungs > 0 && switchCap > 0 : resolveGeometryBudgetGateSearch(feltLevel, gateLevel, wrapRungs);
  const feltCeilingFor = (wraps) => scaleGeometryBudgetFelt(GEOMETRY_BUDGET_CEILING + resolveGeometryBudgetWrapCeilingAllowance(wraps), feltPermille);
  const wrapPricePercent = selectionOptions.wrapPricePercent ?? FELT_WRAP_PRICE_PERCENT;
  const profileWithShape = (shape) => {
    if (countWrapLadderShape(shape) === 0) {
      return profileRungs === 0 ? generationProfile : { ...generationProfile, requiredOppositeBorderConnections: { horizontal: false, vertical: false } };
    }
    const required = { horizontal: shape.horizontal > 0, vertical: shape.vertical > 0 };
    const sameRequired = required.horizontal === generationProfile.requiredOppositeBorderConnections.horizontal && required.vertical === generationProfile.requiredOppositeBorderConnections.vertical;
    if (isWrapLadderDoubled(shape)) {
      return { ...generationProfile, requiredOppositeBorderConnections: required, wrapShape: { ...shape } };
    }
    return sameRequired ? generationProfile : { ...generationProfile, requiredOppositeBorderConnections: required };
  };
  const stepDownShapes = [wrapShape];
  if (ladderGrid !== null) {
    let shape = wrapShape;
    const floor = gateSearch ? 2 : 1;
    while (countWrapLadderShape(shape) > floor) {
      shape = countWrapLadderShape(shape) === 2 && isWrapLadderDoubled(shape) ? { horizontal: 1, vertical: 1 } : reduceWrapLadderShape(shape, ladderLevel, seed, ladderGrid.width, ladderGrid.height);
      stepDownShapes.push(shape);
    }
  }
  const stepDownStages = stepDownShapes.length - 1;
  const wrappedBaseCount = gateSearch ? GEOMETRY_BUDGET_BASE_CANDIDATES - GATE_PLAIN_FALLBACK_BASES : ladderGrid !== null && stepDownStages > 0 ? Math.min(GEOMETRY_BUDGET_BASE_CANDIDATES - GATE_PLAIN_FALLBACK_BASES, GEOMETRY_BUDGET_WRAP_BASE_ATTEMPTS + LADDER_STEP_DOWN_EXTRA_BASES) : GEOMETRY_BUDGET_WRAP_BASE_ATTEMPTS;
  let shapeLanded = false;
  const lateStepDownFrom = Math.max(LADDER_SHAPE_SEARCH_BASES, wrappedBaseCount - LADDER_LATE_STEP_DOWN_BASES);
  const gateLoneShape = gateSearch && ladderGrid !== null && countWrapLadderShape(stepDownShapes[stepDownStages]) > 1 ? reduceWrapLadderShape({ horizontal: Math.min(1, wrapShape.horizontal), vertical: Math.min(1, wrapShape.vertical) }, ladderLevel, seed, ladderGrid.width, ladderGrid.height) : null;
  let wrappedLanded = false;
  const shapeForBase = (index2) => {
    if (gateLoneShape !== null && !wrappedLanded && index2 >= wrappedBaseCount - LADDER_GATE_LONE_WRAP_BASES) {
      return gateLoneShape;
    }
    if (stepDownStages === 0 || index2 < LADDER_SHAPE_SEARCH_BASES) {
      return wrapShape;
    }
    const from = shapeLanded ? lateStepDownFrom : LADDER_SHAPE_SEARCH_BASES;
    if (index2 < from) {
      return wrapShape;
    }
    const block = shapeLanded ? Math.max(1, Math.floor(LADDER_LATE_STEP_DOWN_BASES / stepDownStages)) : LADDER_STEP_DOWN_BASES;
    const stage = Math.floor((index2 - from) / block) + 1;
    return stepDownShapes[Math.min(stage, stepDownStages)];
  };
  const shapeSearch = mode === "play" && selectionOptions.wrapRungs === void 0;
  const menuLadder = mode === "menu" && selectionOptions.wrapRungs === void 0;
  const measureLadderShortfall = (grid, rungs, gates) => {
    if (rungs === 0) {
      return { wraps: countWrapLadderShape(wrapShape), switches: gateSearch ? switchCap : 0 };
    }
    let horizontal = 0;
    let vertical = 0;
    for (const path of listBleedPaths(grid)) {
      if (path.axis === "horizontal") {
        horizontal += 1;
      } else {
        vertical += 1;
      }
    }
    return {
      wraps: Math.max(0, wrapShape.horizontal - horizontal) + Math.max(0, wrapShape.vertical - vertical),
      switches: gateSearch ? Math.max(0, Math.min(switchCap, horizontal + vertical) - gates) : 0
    };
  };
  let selectedMaze = null;
  let selectedProfile = generationProfile;
  let selectedDistance = Number.POSITIVE_INFINITY;
  let selectedRank = Number.POSITIVE_INFINITY;
  let selectedShortLanding = false;
  let selectedFringe = [];
  let searched = 0;
  const switchGuarantee = selectionOptions.skipSwitchGuarantee !== true && gateSearch && shapeSearch && isSwitchGuaranteeLevel(ladderLevel);
  let guaranteed = null;
  const rescueBases = ladderGrid !== null && wrapRungs > 0 ? Math.min(wrappedBaseCount, GEOMETRY_BUDGET_BASE_CANDIDATES) : 0;
  const gateRescueFrom = GEOMETRY_BUDGET_BASE_CANDIDATES + rescueBases;
  const gateRescueBases = gateSearch && shapeSearch && ladderGrid !== null ? Math.min(GATE_RESCUE_BASES, Math.floor(GATE_RESCUE_BASES * (GATE_RESCUE_FULL_CELLS / Math.max(1, ladderGrid.width * ladderGrid.height)) ** 1.5)) : 0;
  const guaranteeBases = switchGuarantee && gateRescueBases > 0 ? Math.min(GATE_GUARANTEE_BASES, Math.floor(GATE_GUARANTEE_BASES * (GATE_RESCUE_FULL_CELLS / Math.max(1, ladderGrid.width * ladderGrid.height)) ** 1.5)) : 0;
  const guaranteeFrom = gateRescueFrom + gateRescueBases;
  for (let step = 0; step < guaranteeFrom + guaranteeBases; step += 1) {
    const gateRescue = step >= gateRescueFrom;
    const guaranteeStep = step >= guaranteeFrom;
    if (gateRescue && (selectedMaze?.bleedGates?.length ?? 0) > 0) {
      break;
    }
    if (guaranteeStep && guaranteed !== null && guaranteed.distance <= GATE_GUARANTEE_TOLERANCE) {
      break;
    }
    const rescue = !gateRescue && step >= GEOMETRY_BUDGET_BASE_CANDIDATES;
    if (rescue && selectedDistance === 0) {
      continue;
    }
    const index2 = guaranteeStep ? GATE_GUARANTEE_SEED_INDEX + (step - guaranteeFrom) : gateRescue ? GATE_RESCUE_SEED_INDEX + (step - gateRescueFrom) : rescue ? step - GEOMETRY_BUDGET_BASE_CANDIDATES : step;
    const candidateSeed = resolveGeometryBudgetCandidateSeed(seed, feltLevel, index2);
    const wrappedBase = !rescue && wrapRungs > 0 && (gateRescue || index2 < wrappedBaseCount);
    const baseShape = gateRescue ? wrapShape : wrappedBase ? shapeForBase(index2) : { horizontal: 0, vertical: 0 };
    const baseRungs = countWrapLadderShape(baseShape);
    if (baseRungs === 0 && wrapRungs > 0 && selectionOptions.wrapRungs === void 0 && selectedMaze !== null && selectedRank <= LADDER_SHORTFALL_RANK_CAP) {
      if (switchGuarantee && (selectedMaze.bleedGates?.length ?? 0) === 0 && step < gateRescueFrom) {
        step = gateRescueFrom - 1;
        continue;
      }
      break;
    }
    const baseProfile = profileWithShape(baseShape);
    const reverseFloor = scaleGeometryBudgetFelt(resolveGeometryBudgetReverseFloor(feltLevel, baseRungs), feltPermille);
    const feltCeiling = feltCeilingFor(baseRungs);
    const base = buildLegacyRuntimeMazeForMode(mode, scale, candidateSeed, baseProfile, aspectRatio);
    searched += 1;
    let tuned = null;
    let distance = 0;
    let tieBiased = false;
    let tieSevere = false;
    if (gateTarget !== null) {
      const loops = index2 < GEOMETRY_BUDGET_LOOP_BASE_ATTEMPTS ? selectionOptions.loopPlan ?? resolveQualityLoopPlan(feltLevel, base.width * base.height, resolveGeometryBudgetLoopPlan(feltLevel, seed, base.width * base.height)) : LEGACY_EMPTY_LOOP_PLAN;
      const bleedGatePrice = gateLevel ? (grid, hint) => measureLegacyBleedGateWrapPenalty(
        { width: grid[0]?.length ?? 0, height: grid.length, grid, start: base.start, goal: base.goal },
        hint,
        Math.max(1, switchCap)
      ) : void 0;
      tuned = tuneMazeFeltToTarget(
        base,
        gateTarget,
        resolveGeometryBudgetCandidateSeed(seed, feltLevel, GEOMETRY_BUDGET_BASE_CANDIDATES + index2),
        { overshoot: GEOMETRY_BUDGET_WINDOW, routeTarget, maxBranch, routeBranch, forks, loops, feltCeiling, wrapPricePercent, bleedGatePrice, fringeCells, attempts: GEOMETRY_BUDGET_TUNE_ATTEMPTS, doubleLure: true, straightBranches: true, fillFloor: resolveGeometryBudgetBoardFillFloor(fillFloor, base.width * base.height), reverseFloor }
      );
      distance = tuned.windowDistance;
      tieBiased = distance === 0 && tuned.tieDeviationPercent > FELT_TIE_DEVIATION_LIMIT_PERCENT;
      tieSevere = gateLevel && tuned.pricedBleedGates.length > 0 && tieBiased && tuned.tieDeviationPercent > FELT_TIE_SEVERE_DEVIATION_PERCENT;
    }
    const wrapLost = (base.islandStats?.base ?? 0) > 0 && baseRungs > 0;
    const gateMissed = gateSearch && tuned !== null && tuned.pricedBleedGates.length === 0;
    const gateRankPenalty = gateMissed && distance === 0 ? tieBiased ? GATE_MISSED_TIE_RANK_PENALTY : GATE_MISSED_RANK_PENALTY : 0;
    const ladderShortfall = tuned === null || ladderGrid === null ? null : measureLadderShortfall(tuned.grid, baseRungs, tuned.pricedBleedGates.length);
    if (ladderShortfall !== null && index2 < LADDER_SHAPE_SEARCH_BASES && distance === 0 && !wrapLost && baseRungs === wrapRungs && ladderShortfall.wraps === 0) {
      shapeLanded = true;
    }
    if (distance === 0 && !wrapLost && baseRungs > 0) {
      wrappedLanded = true;
    }
    const shortfall = ladderShortfall === null || !shapeSearch ? 0 : ladderShortfall.wraps + ladderShortfall.switches;
    const shortfallRankPenalty = Math.min(LADDER_SHORTFALL_RANK_CAP, shortfall * LADDER_SHORTFALL_RANK_PENALTY);
    const rank = (tieSevere ? distance + TIE_SEVERE_RANK_PENALTY : tieBiased ? distance + 0.5 : distance) + (wrapLost ? WRAP_LOST_RANK_PENALTY : gateRankPenalty) + shortfallRankPenalty;
    const rescueTaken = gateRescue && distance === 0 && !wrapLost && !gateMissed && !tieSevere;
    let selectedNow = false;
    if (gateRescue ? rescueTaken : selectedMaze === null || rank < selectedRank) {
      selectedNow = true;
      selectedMaze = tuned === null ? base : assembleTunedMaze(base, tuned, baseProfile, reverseFloor, gateLevel);
      selectedProfile = baseProfile;
      selectedFringe = tuned === null ? [] : tuned.fringeTiles;
      selectedDistance = distance;
      selectedRank = rank;
      selectedShortLanding = distance === 0 && !wrapLost && (!gateMissed || menuLadder) && !tieBiased;
    }
    if (switchGuarantee && tuned !== null && !wrapLost && tuned.pricedBleedGates.length > 0 && (guaranteed === null || rank < guaranteed.rank)) {
      const assembled = selectedNow && selectedMaze !== null ? selectedMaze : assembleTunedMaze(base, tuned, baseProfile, reverseFloor, gateLevel);
      if ((assembled.bleedGates?.length ?? 0) > 0) {
        guaranteed = { maze: assembled, profile: baseProfile, fringe: tuned.fringeTiles, distance, rank };
      }
    }
    if (distance === 0 && !wrapLost && !gateMissed && (baseRungs === 0 || shortfall === 0) && (!tieBiased || index2 >= GEOMETRY_BUDGET_TIE_RETRY_BASES - 1)) {
      break;
    }
    if (selectedShortLanding && wrapRungs > 0 && index2 >= LADDER_SHAPE_SEARCH_BASES - 1) {
      break;
    }
  }
  if (selectedMaze === null) {
    selectedMaze = buildLegacyRuntimeMazeForMode(mode, scale, seed, generationProfile, aspectRatio);
  }
  if (guaranteed !== null && (selectedMaze.bleedGates?.length ?? 0) === 0) {
    selectedMaze = guaranteed.maze;
    selectedProfile = guaranteed.profile;
    selectedFringe = guaranteed.fringe;
    selectedDistance = guaranteed.distance;
    const cleaned = cleanFallbackOneTileStubs(selectedMaze, {
      hudKeepOut: normalizeLegacyHudKeepOut(generationProfile.hudKeepOut),
      rediagnose: (maze) => resolveLegacyWrapTopologyDiagnostics(maze, selectedProfile.requiredOppositeBorderConnections)
    });
    if (cleaned.maze !== selectedMaze) {
      selectedMaze = cleaned.maze;
      gateDecidedMazes.add(selectedMaze);
    }
  }
  if (isMazeQualityPassEnabled() && gateTarget !== null && selectedDistance === 0) {
    selectedMaze = applyQualityPassToMaze(selectedMaze, selectedProfile, budgetLevel, seed, selectedFringe);
  }
  const complexity = resolveLegacyMazeComplexity(selectedMaze);
  const reviewTarget = clampInteger(selectionOptions.targetComplexity ?? complexity.total, 0, 999);
  return {
    maze: selectedMaze,
    profile: selectedProfile,
    review: {
      adaptiveRetryCandidateCount: 0,
      adaptiveRetryScale: null,
      adaptiveRetryUsed: false,
      allCandidatesOverTarget: false,
      allCandidatesUnderTarget: false,
      candidateCount: GEOMETRY_BUDGET_BASE_CANDIDATES,
      candidateComplexityMax: complexity.total,
      candidateComplexityMin: complexity.total,
      // The 400-capped complexity target is not what budget levels are tuned
      // on, so the under/over-target label is cosmetic here and always
      // 'on-target'; the tuning distance is reported in selectedDistance.
      delivery: "on-target",
      difference: complexity.total - reviewTarget,
      initialWindowOverTarget: false,
      initialWindowUnderTarget: false,
      measuredComplexity: complexity.total,
      pressureRetryCandidateCount: 0,
      pressureRetryUsed: false,
      searchedCandidateCount: searched,
      selectedDistance,
      selectedSeed: selectedMaze.seed,
      targetComplexity: reviewTarget,
      tolerance: 0
    }
  };
};
var assembleTunedMaze = (base, tuned, generationProfile, reverseFloor, gateLevel = false) => {
  const routed = tuned.bumps > 0 || tuned.loops.length > 0 || tuned.cyclesBroken > 0 ? resolveLegacyShortestPath(tuned.grid, base.start, base.goal, "direct-floor") : null;
  const solutionPath = routed !== null && routed.found ? routed.path : base.solutionPath;
  const next = { ...base, grid: tuned.grid, solutionPath };
  const forcedStubs = tuned.stubRemaining > 0 ? forceRemoveOneTileStubs(next) : [];
  if (tuned.stubLengthened.length > 0 || tuned.stubRemoved.length > 0 || forcedStubs.length > 0) {
    next.stubStats = { lengthened: tuned.stubLengthened.length, removed: tuned.stubRemoved.length, forced: forcedStubs.length };
  }
  const islandBase = base.islandStats?.base ?? 0;
  if (islandBase > 0 || tuned.islandCellsDropped > 0 || tuned.islandCellsForced > 0) {
    next.islandStats = { base: islandBase, dropped: tuned.islandCellsDropped, forced: tuned.islandCellsForced };
  }
  if (tuned.loops.length > 0) {
    next.loopStats = {
      alternates: tuned.loops.filter((loop) => loop.kind === "alternate").length,
      cells: tuned.loopTiles.length,
      decoys: tuned.loops.filter((loop) => loop.kind === "decoy").length,
      saved: tuned.loopSaving,
      shortcuts: tuned.loops.filter((loop) => loop.kind === "shortcut").length
    };
  }
  const wraps = generationProfile.wrapShape !== void 0 ? listBleedPaths(tuned.grid).length : (generationProfile.requiredOppositeBorderConnections.vertical ? 1 : 0) + (generationProfile.requiredOppositeBorderConnections.horizontal ? 1 : 0);
  if (wraps > 0 || tuned.wrapSaving > 0) {
    next.wrapStats = { rungs: wraps, saved: Math.max(0, tuned.wrapSaving - tuned.gatePenalty) };
  }
  if (tuned.fringeTiles.length > 0) {
    next.fringeStats = { cells: tuned.fringeTiles.length };
  }
  next.reverseStats = { reverseFelt: tuned.reverseFelt, floor: reverseFloor };
  if (routed !== null && routed.found) {
    next.wrapTopologyDiagnostics = resolveLegacyWrapTopologyDiagnostics(
      next,
      generationProfile.requiredOppositeBorderConnections
    );
    if (base.playableTopologyStats) {
      next.playableTopologyStats = {
        ...base.playableTopologyStats,
        resolvedGoalDistance: Math.max(0, solutionPath.length - 1)
      };
    }
  }
  if (base.generationBuildTrace) {
    next.generationBuildTrace = {
      ...base.generationBuildTrace,
      decoyTiles: [...tuned.loopTiles, ...tuned.stretchTiles, ...tuned.addedTiles, ...tuned.fringeTiles, ...tuned.fillTiles, ...tuned.stubLengthened].map((point) => ({ ...point })),
      decoyPrunedTiles: [...tuned.stretchRemovedTiles, ...tuned.trimmedTiles, ...tuned.stubRemoved, ...forcedStubs].map((point) => ({ ...point }))
    };
  }
  if (gateLevel) {
    gateDecidedMazes.add(next);
    if (tuned.pricedBleedGates.length > 0) {
      const placements = placeLegacyBleedGateSet(next, tuned.pricedBleedGates.length, tuned.pricedBleedGates);
      if (placements !== null && placements.length > 0) {
        next.bleedGates = placements.map((placement) => placement.gate);
      }
    }
  }
  return next;
};
var gateDecidedMazes = /* @__PURE__ */ new WeakSet();
var applyQualityPassToMaze = (maze, profile, level, seed, fringe) => {
  const loopConnectors = maze.loopStats === void 0 ? [] : (maze.generationBuildTrace?.decoyTiles ?? []).slice(0, maze.loopStats.cells);
  const savings = (maze.loopStats?.saved ?? 0) + (maze.wrapStats?.saved ?? 0);
  const floor = maze.reverseStats?.floor ?? 0;
  const pricedGates = gateDecidedMazes.has(maze) && (maze.bleedGates?.length ?? 0) > 0 ? maze.bleedGates : void 0;
  const sameGates = (placements, gates) => placements !== null && placements.length === gates.length && placements.every((placement, index2) => placement.gate.gatedSaving === gates[index2].gatedSaving && placement.gate.ungatedSaving === gates[index2].ungatedSaving);
  const keepsGate = pricedGates === void 0 ? void 0 : (grid) => sameGates(
    placeLegacyBleedGateSet({ width: maze.width, height: maze.height, grid, start: maze.start, goal: maze.goal }, pricedGates.length, pricedGates),
    pricedGates
  );
  const pass = applyMazeQualityPass(maze, level, seed, floor > 0 ? floor + savings : 0, fringe, loopConnectors, keepsGate);
  if (!pass.changed) {
    return maze;
  }
  const routed = resolveLegacyShortestPath(pass.grid, maze.start, maze.goal, "direct-floor");
  const next = { ...maze, grid: pass.grid, solutionPath: routed.found ? routed.path : maze.solutionPath };
  if (routed.found && maze.wrapTopologyDiagnostics) {
    next.wrapTopologyDiagnostics = resolveLegacyWrapTopologyDiagnostics(next, profile.requiredOppositeBorderConnections);
  }
  if (maze.reverseStats) {
    next.reverseStats = { ...maze.reverseStats, reverseFelt: measureFelt({ ...next, start: next.goal, goal: next.start }).steps - savings };
  }
  if (maze.generationBuildTrace) {
    next.generationBuildTrace = {
      ...maze.generationBuildTrace,
      decoyTiles: [...maze.generationBuildTrace.decoyTiles ?? [], ...pass.added],
      decoyPrunedTiles: [...maze.generationBuildTrace.decoyPrunedTiles ?? [], ...pass.removed]
    };
  }
  if (gateDecidedMazes.has(maze)) {
    const old = maze.bleedGates ?? [];
    if (old.length > 0) {
      const placements = placeLegacyBleedGateSet(next, old.length, old);
      if (!sameGates(placements, old)) {
        return maze;
      }
      next.bleedGates = placements.map((placement) => placement.gate);
    }
    gateDecidedMazes.add(next);
  }
  return next;
};
var attachLegacyBleedGates = (result, level) => {
  if (gateDecidedMazes.has(result.maze)) {
    return result;
  }
  const bleedGates = resolveLegacyBleedGatesForLevel(level, result.maze, Math.max(1, resolveSwitchLadderCap(level)));
  return bleedGates.length > 0 ? { ...result, maze: { ...result.maze, bleedGates } } : result;
};
var selectLegacyRuntimeMazeForMode = (mode, scale, seed, generationProfile, selectionOptions = {}, aspectRatio = 1) => {
  const budgetProfile = normalizeLegacyMazeGenerationProfile(generationProfile);
  if (budgetProfile.geometryBudgetLevel !== void 0) {
    return attachLegacyBleedGates(
      selectLegacyGeometryBudgetMaze(
        mode,
        scale,
        seed,
        budgetProfile,
        budgetProfile.geometryBudgetLevel,
        selectionOptions,
        aspectRatio
      ),
      budgetProfile.wrapLadderLevel ?? budgetProfile.geometryBudgetLevel
    );
  }
  const targetComplexity = selectionOptions.targetComplexity;
  if (targetComplexity === null || targetComplexity === void 0 || !Number.isFinite(targetComplexity)) {
    return {
      maze: buildLegacyRuntimeMazeWithStubRule(mode, scale, seed, generationProfile, aspectRatio)
    };
  }
  const candidateCount = clampInteger(
    selectionOptions.candidateCount ?? resolveLegacyGenerationDefaultCandidateCount(targetComplexity),
    1,
    LEGACY_GENERATION_SELECTION_MAX_CANDIDATES
  );
  const tolerance = clampInteger(
    selectionOptions.tolerance ?? LEGACY_GENERATION_SELECTION_DEFAULT_TOLERANCE,
    0,
    999
  );
  const roundedTargetComplexity = clampInteger(targetComplexity, 0, 999);
  let bestMaze = null;
  let bestMeasuredComplexity = 0;
  let bestDifference = Number.POSITIVE_INFINITY;
  let bestDistance = Number.POSITIVE_INFINITY;
  let candidateComplexityMin = Number.POSITIVE_INFINITY;
  let candidateComplexityMax = Number.NEGATIVE_INFINITY;
  let initialCandidateComplexityMin = Number.POSITIVE_INFINITY;
  let initialCandidateComplexityMax = Number.NEGATIVE_INFINITY;
  let searchedCandidateCount = 0;
  let adaptiveRetryCandidateCount = 0;
  let adaptiveRetryScale = null;
  const inspectCandidate = (candidateSeed, candidateScale, profile, isInitialWindow = false) => {
    searchedCandidateCount += 1;
    const candidateMaze = buildLegacyRuntimeMazeWithStubRule(mode, candidateScale, candidateSeed, profile, aspectRatio);
    const measuredComplexity = resolveLegacyMazeComplexity(candidateMaze).total;
    const difference = measuredComplexity - roundedTargetComplexity;
    const distance = Math.abs(difference);
    candidateComplexityMin = Math.min(candidateComplexityMin, measuredComplexity);
    candidateComplexityMax = Math.max(candidateComplexityMax, measuredComplexity);
    if (isInitialWindow) {
      initialCandidateComplexityMin = Math.min(initialCandidateComplexityMin, measuredComplexity);
      initialCandidateComplexityMax = Math.max(initialCandidateComplexityMax, measuredComplexity);
    }
    if (bestMaze === null || distance < bestDistance) {
      bestMaze = candidateMaze;
      bestMeasuredComplexity = measuredComplexity;
      bestDifference = difference;
      bestDistance = distance;
    }
  };
  for (let index2 = 0; index2 < candidateCount; index2 += 1) {
    const candidateSeed = seed + index2 >>> 0;
    inspectCandidate(candidateSeed, scale, generationProfile, true);
  }
  const initialWindowUnderTarget = initialCandidateComplexityMax < roundedTargetComplexity - tolerance;
  const initialWindowOverTarget = initialCandidateComplexityMin > roundedTargetComplexity + tolerance;
  const isCorridorLayout = normalizeLegacyMazeGenerationProfile(generationProfile).layout === "corridor";
  const pressureRetryCandidateCount = initialWindowUnderTarget && !isCorridorLayout && roundedTargetComplexity >= LEGACY_GENERATION_SELECTION_PRESSURE_RETRY_MIN_TARGET ? LEGACY_GENERATION_SELECTION_PRESSURE_RETRY_CANDIDATES : 0;
  if (pressureRetryCandidateCount > 0) {
    const pressureProfile = createLegacyUnderTargetPressureProfile(generationProfile);
    for (let index2 = 0; index2 < pressureRetryCandidateCount; index2 += 1) {
      const candidateSeed = seed + candidateCount + index2 >>> 0;
      inspectCandidate(candidateSeed, scale, pressureProfile);
    }
  }
  const shouldRunAdaptiveRetry = pressureRetryCandidateCount > 0 && candidateComplexityMax < roundedTargetComplexity - tolerance;
  if (shouldRunAdaptiveRetry) {
    const adaptiveProfile = createLegacyAdaptiveUnderTargetProfile(generationProfile);
    adaptiveRetryScale = resolveLegacyAdaptiveUnderTargetScale(scale);
    adaptiveRetryCandidateCount = LEGACY_GENERATION_SELECTION_ADAPTIVE_RETRY_CANDIDATES;
    for (let index2 = 0; index2 < adaptiveRetryCandidateCount; index2 += 1) {
      const candidateSeed = seed + candidateCount + pressureRetryCandidateCount + index2 >>> 0;
      inspectCandidate(candidateSeed, adaptiveRetryScale, adaptiveProfile);
    }
  }
  const selectedMaze = bestMaze ?? buildLegacyRuntimeMazeWithStubRule(mode, scale, seed, generationProfile, aspectRatio);
  return {
    maze: selectedMaze,
    review: {
      adaptiveRetryCandidateCount,
      adaptiveRetryScale,
      adaptiveRetryUsed: adaptiveRetryCandidateCount > 0,
      allCandidatesOverTarget: candidateComplexityMin > roundedTargetComplexity + tolerance,
      allCandidatesUnderTarget: candidateComplexityMax < roundedTargetComplexity - tolerance,
      candidateCount,
      candidateComplexityMax: Number.isFinite(candidateComplexityMax) ? candidateComplexityMax : bestMeasuredComplexity,
      candidateComplexityMin: Number.isFinite(candidateComplexityMin) ? candidateComplexityMin : bestMeasuredComplexity,
      delivery: classifyLegacyGenerationDelivery(bestDifference, tolerance),
      difference: bestDifference,
      initialWindowOverTarget,
      initialWindowUnderTarget,
      measuredComplexity: bestMeasuredComplexity,
      pressureRetryCandidateCount,
      pressureRetryUsed: pressureRetryCandidateCount > 0,
      searchedCandidateCount,
      selectedDistance: bestDistance,
      selectedSeed: selectedMaze.seed,
      targetComplexity: roundedTargetComplexity,
      tolerance
    }
  };
};
var generateLegacyRuntimeMazeWithKeepOut = (mode, scale, seed, generationProfile, selectionOptions = {}, aspectRatio = 1) => {
  const hudKeepOut = normalizeLegacyHudKeepOut(generationProfile?.hudKeepOut);
  if (hudKeepOut === null) {
    return generateSelectedLegacyRuntimeMaze(mode, scale, seed, generationProfile, selectionOptions, aspectRatio);
  }
  const { hudKeepOut: _footprint, ...plainProfile } = generationProfile ?? {};
  const plain = generateSelectedLegacyRuntimeMaze(mode, scale, seed, plainProfile, selectionOptions, aspectRatio);
  const collides = isCellInHudKeepOut(hudKeepOut, plain.start.x, plain.start.y) || isCellInHudKeepOut(hudKeepOut, plain.goal.x, plain.goal.y);
  const built = collides ? generateSelectedLegacyRuntimeMaze(mode, scale, seed, generationProfile, selectionOptions, aspectRatio) : plain;
  return { ...built, hudKeepOut };
};
var generateLegacyRuntimeMazeForMode = (mode, scale, seed, generationProfile, selectionOptions = {}, aspectRatio = 1) => {
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  const guaranteeLevel = profile.geometryBudgetLevel !== void 0 ? profile.wrapLadderLevel ?? profile.geometryBudgetLevel : null;
  if (mode !== "play" || selectionOptions.skipSwitchGuarantee === true || selectionOptions.wrapRungs !== void 0 || guaranteeLevel === null || !isSwitchGuaranteeLevel(guaranteeLevel)) {
    return generateLegacyRuntimeMazeWithKeepOut(mode, scale, seed, generationProfile, selectionOptions, aspectRatio);
  }
  const phaseOne = generateLegacyRuntimeMazeWithKeepOut(mode, scale, seed, generationProfile, { ...selectionOptions, skipSwitchGuarantee: true }, aspectRatio);
  if ((phaseOne.bleedGates?.length ?? 0) > 0) {
    return phaseOne;
  }
  return generateLegacyRuntimeMazeWithKeepOut(mode, scale, seed, generationProfile, selectionOptions, aspectRatio);
};
var generateSelectedLegacyRuntimeMaze = (mode, scale, seed, generationProfile, selectionOptions = {}, aspectRatio = 1) => {
  const buildKind = resolveLegacyMazeBuildKind(mode);
  const profile = normalizeLegacyMazeGenerationProfile(generationProfile);
  const executionPlan = resolveLegacyGenerationExecutionPlan(mode, scale, profile);
  const budget = resolveLegacyGenerationBudgetContract(mode, scale, profile);
  const gate = resolveLegacyGenerationTickGateContract();
  const selected = selectLegacyRuntimeMazeForMode(mode, scale, seed, profile, selectionOptions, aspectRatio);
  const { profile: builtProfile, review } = selected;
  const maze = selectionOptions.staircase ?? readLegacyStaircaseFlagFromLocation() ? applyStaircasePass(selected.maze) : selected.maze;
  return {
    ...maze,
    generation: {
      budget,
      buildKind,
      executionPlan,
      gate,
      profile: builtProfile ?? profile,
      processStageIds: resolveLegacyGenerationProcessStageIds(scale, profile, mode),
      ...review ? { selection: review } : {},
      stageCursor: resolveLegacyGenerationStageCursor(executionPlan, "consumed-finalized")
    }
  };
};
var createLegacyRuntimeMazeForMode = (mode, scale, seed, generationProfile, selectionOptions = {}, aspectRatio = 1) => timeLegacyMazeGeneration(
  { mode, scale },
  () => generateLegacyRuntimeMazeForMode(mode, scale, seed, generationProfile, selectionOptions, aspectRatio)
);
var stepLegacyGenerationSeed = (seed) => seed + 1 >>> 0;
var createLegacyGenerationRequest = ({
  aspectRatio,
  currentSeed,
  dueAtMs,
  generationProfile,
  mode,
  precompute = false,
  precomputedMazeOverride,
  queuedAtMs = dueAtMs,
  reason,
  scale,
  selectionCandidateCount,
  selectionTolerance,
  seedOverride,
  stepSeed = false,
  targetComplexity
}) => {
  const seed = seedOverride !== void 0 ? normalizeLegacyRuntimeSeed(seedOverride, currentSeed) : stepSeed ? stepLegacyGenerationSeed(currentSeed) : currentSeed;
  const profile = generationProfile ? normalizeLegacyMazeGenerationProfile(generationProfile) : void 0;
  const executionPlan = resolveLegacyGenerationExecutionPlan(mode, scale, profile);
  const normalizedTargetComplexity = targetComplexity !== void 0 ? clampInteger(targetComplexity, 0, 999) : void 0;
  const precomputedMaze = precomputedMazeOverride ?? (precompute ? createLegacyRuntimeMazeForMode(mode, scale, seed, profile, {
    candidateCount: selectionCandidateCount,
    targetComplexity: normalizedTargetComplexity,
    tolerance: selectionTolerance
  }, aspectRatio ?? 1) : void 0);
  return {
    mode,
    reason,
    seed,
    ...aspectRatio !== void 0 ? { aspectRatio } : {},
    ...precomputedMaze !== void 0 ? { precomputedMaze } : {},
    ...selectionCandidateCount !== void 0 ? { selectionCandidateCount } : {},
    ...selectionTolerance !== void 0 ? { selectionTolerance } : {},
    dueAtMs: Math.max(0, Math.round(dueAtMs)),
    queuedAtMs: Math.max(0, Math.round(queuedAtMs)),
    budget: resolveLegacyGenerationBudgetContract(mode, scale, profile),
    buildKind: resolveLegacyMazeBuildKind(mode),
    executionPlan,
    gate: resolveLegacyGenerationTickGateContract(),
    ...profile ? { generationProfile: profile } : {},
    ...normalizedTargetComplexity !== void 0 ? { targetComplexity: normalizedTargetComplexity } : {},
    processStageIds: resolveLegacyGenerationProcessStageIds(scale, profile, mode),
    stageCursor: resolveLegacyGenerationStageCursor(executionPlan, "queued-entry")
  };
};
var consumeLegacyGenerationRequest = (request, scale) => request.precomputedMaze ?? createLegacyRuntimeMazeForMode(
  request.mode,
  scale,
  request.seed,
  request.generationProfile,
  {
    candidateCount: request.selectionCandidateCount,
    targetComplexity: request.targetComplexity,
    tolerance: request.selectionTolerance
  },
  request.aspectRatio ?? 1
);
var consumeLegacyGenerationRequestState = (request, scale) => {
  const maze = consumeLegacyGenerationRequest(request, scale);
  const initialPlayer = { ...maze.start };
  return {
    maze,
    initialPlayer,
    initialTrail: [{ ...maze.start }],
    startsPlayTimer: request.mode === "play",
    titleVisible: request.mode === "menu"
  };
};

// src/legacy-runtime/legacyGatedKeyRun.ts
var appliedBySource = /* @__PURE__ */ new WeakMap();
var planOf = /* @__PURE__ */ new WeakMap();
var resolveLegacyGatedKeyCount = (level, exposureStage) => {
  try {
    return allocateHazardUnits(level, exposureStage === void 0 ? { saturationLevel: GEOMETRY_BUDGET_SATURATION_LEVEL } : { saturationLevel: GEOMETRY_BUDGET_SATURATION_LEVEL, exposureStage }).shards;
  } catch {
    return 0;
  }
};
var applyLegacyGatedKeys = (maze, options) => {
  if (options.mode !== "play" || (maze.bleedGates?.length ?? 0) === 0) {
    return maze;
  }
  const memoKey = `${options.level}:${options.exposureStage ?? ""}`;
  let bySource = appliedBySource.get(maze);
  const known = bySource?.get(memoKey);
  if (known) {
    return known;
  }
  let next = maze;
  try {
    const keyCount = resolveLegacyGatedKeyCount(options.level, options.exposureStage);
    const plan = keyCount > 0 ? resolveLegacyGatedKeyPlan(maze, keyCount) : null;
    if (plan) {
      const applied = { ...maze, grid: plan.grid, bleedGates: plan.gates };
      const direct = resolveLegacyShortestPath(applied.grid, applied.start, applied.goal, "direct-floor");
      const routed = direct.found ? direct : resolveLegacyShortestPath(applied.grid, applied.start, applied.goal, "playable-wrap-aware");
      next = { ...applied, solutionPath: routed.found ? routed.path : maze.solutionPath };
      planOf.set(next, plan);
    }
  } catch {
    next = maze;
  }
  if (!bySource) {
    bySource = /* @__PURE__ */ new Map();
    appliedBySource.set(maze, bySource);
  }
  bySource.set(memoKey, next);
  return next;
};
var resolveLegacyGatedKeyPinnedCells = (maze) => {
  const plan = planOf.get(maze);
  return plan ? plan.keys.map((key) => key.y * maze.width + key.x) : void 0;
};
var resolveLegacyGatedKeyDigest = (maze) => {
  const plan = planOf.get(maze);
  return plan ? `gated:g${plan.steps.length}/w${plan.wanted}/k${plan.keys.length}` : void 0;
};

// src/legacy-runtime/legacyPlayStep.ts
var LEGACY_PLAY_TRAIL_FADE_TAIL = 16;
var copyPoint = (point) => ({ x: point.x, y: point.y });
var normalizeDelta = (delta) => Math.sign(delta);
var resolveLegacyPlayCollisionDelta = (maze, player, deltaX, deltaY) => {
  const normalizedDeltaX = normalizeDelta(deltaX);
  const normalizedDeltaY = normalizeDelta(deltaY);
  const gatedDeltaX = normalizedDeltaX !== 0 && resolveLegacyNavigationTarget(maze, player, normalizedDeltaX, 0) ? normalizedDeltaX : 0;
  const gatedDeltaY = normalizedDeltaY !== 0 && resolveLegacyNavigationTarget(maze, player, 0, normalizedDeltaY) ? normalizedDeltaY : 0;
  if (gatedDeltaX === 0 && gatedDeltaY === 0) {
    return { deltaX: 0, deltaY: 0 };
  }
  const finalTarget = resolveLegacyNavigationTarget(maze, player, gatedDeltaX, gatedDeltaY) ?? movePoint(player, gatedDeltaX, gatedDeltaY);
  if (!isWalkableTile(maze, finalTarget)) {
    return { deltaX: 0, deltaY: 0 };
  }
  return { deltaX: gatedDeltaX, deltaY: gatedDeltaY };
};
var advanceLegacyPlayStep = ({
  deltaX,
  deltaY,
  maze,
  player,
  toggleTrailFade,
  trail,
  trailFadeTail = LEGACY_PLAY_TRAIL_FADE_TAIL
}) => {
  const gatedDelta = resolveLegacyPlayCollisionDelta(maze, player, deltaX, deltaY);
  if (gatedDelta.deltaX === 0 && gatedDelta.deltaY === 0) {
    return {
      moved: false,
      player: copyPoint(player),
      reachedGoal: false,
      trail: trail.map(copyPoint)
    };
  }
  const next = resolveLegacyNavigationTarget(maze, player, gatedDelta.deltaX, gatedDelta.deltaY) ?? movePoint(player, gatedDelta.deltaX, gatedDelta.deltaY);
  const nextPlayer = copyPoint(next);
  const nextTrail = [...trail.map(copyPoint), copyPoint(nextPlayer)];
  const boundedTrail = toggleTrailFade && nextTrail.length > trailFadeTail ? nextTrail.slice(nextTrail.length - trailFadeTail) : nextTrail;
  return {
    moved: true,
    player: nextPlayer,
    reachedGoal: nextPlayer.x === maze.goal.x && nextPlayer.y === maze.goal.y,
    trail: boundedTrail
  };
};

// src/legacy-runtime/legacyTrackLevel.ts
var parseLegacyTrackLevel = (level) => {
  const parsed = typeof level === "number" ? level : Number.parseInt(level, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 1;
};

// src/legacy-runtime/legacyHazardGraphAdapter.ts
var legacyPointToHazardCell = (graph, point) => graph.cellId(point.x, point.y);
var maskLegacyBleedGatedCells = (grid, bleedGates) => {
  if (!bleedGates || bleedGates.length === 0) {
    return grid;
  }
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const masked = grid.map((row) => [...row]);
  for (const gate of bleedGates) {
    for (const cell of resolveLegacyBleedGateBorderCells(gate, width, height)) {
      if (masked[cell.y]?.[cell.x] === true) {
        masked[cell.y][cell.x] = false;
      }
    }
  }
  return masked;
};
var createLegacyMazeHazardGraph = (maze) => {
  const grid = maskLegacyBleedGatedCells(maze.grid, maze.bleedGates);
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const graph = createHazardGraph({ width, height, grid });
  return {
    graph,
    start: legacyPointToHazardCell(graph, maze.start),
    goal: legacyPointToHazardCell(graph, maze.goal)
  };
};

// src/legacy-runtime/legacyShardRun.ts
var resolveLegacyShardSwitchFlavourCells = (maze, level) => {
  const gates = maze.bleedGates ?? [];
  if (gates.length === 0 || level < SHARD_SWITCH_FLAVOR_LEVELS.from || level > SHARD_SWITCH_FLAVOR_LEVELS.to) return [];
  const { graph, start, goal } = createLegacyMazeHazardGraph(maze);
  const fromStart = shardFloorDistances(graph, start);
  const toGoal = shardFloorDistances(graph, goal);
  const found = /* @__PURE__ */ new Set();
  for (const gate of gates) {
    if (gate.x < 0 || gate.y < 0 || gate.x >= graph.width || gate.y >= graph.height) continue;
    const switchCell = graph.cellId(gate.x, gate.y);
    if (!graph.isWalkable(switchCell) || fromStart[switchCell] < 0) continue;
    const fromSwitch = shardFloorDistances(graph, switchCell);
    const lit = createLegacyMazeHazardGraph({ ...maze, bleedGates: gates.filter((other) => other !== gate) });
    const litHome = shardFloorDistances(lit.graph, lit.goal);
    for (let cell = 0; cell < graph.cellCount; cell += 1) {
      if (cell === start || cell === goal || graph.degree(cell) !== 1 || fromStart[cell] < 0 || toGoal[cell] <= 0) continue;
      const onWayOut = fromStart[switchCell] + fromSwitch[cell] === fromStart[cell];
      if (onWayOut && litHome[cell] >= 0 && litHome[cell] <= (1 - SHARD_SWITCH_HOME_SAVING) * toGoal[cell]) found.add(cell);
    }
  }
  return [...found].sort((a, b) => a - b);
};
var LegacyShardRun = class {
  width = 0;
  cells = [];
  next = 0;
  changes = 0;
  status = "off";
  digest = "";
  routeTicks = null;
  inBand = false;
  rejections = [];
  computeMs = 0;
  /** Bumps on every install, clear and collect, so a view can redraw only when something changed. */
  get version() {
    return this.changes;
  }
  get count() {
    return this.cells.length;
  }
  get collected() {
    return this.next;
  }
  /** True while this maze has shards (locked or not). */
  get active() {
    return this.cells.length > 0;
  }
  /** True while the end star is locked: shards exist and not all were taken. */
  get goalLocked() {
    return this.cells.length > 0 && !isStarUnlocked(this.next, this.cells.length);
  }
  shardX(index2) {
    return (this.cells[index2] ?? 0) % Math.max(1, this.width);
  }
  shardY(index2) {
    return Math.floor((this.cells[index2] ?? 0) / Math.max(1, this.width));
  }
  clear() {
    this.cells = [];
    this.next = 0;
    this.status = "off";
    this.digest = "";
    this.rejections = [];
    this.routeTicks = null;
    this.inBand = false;
    this.computeMs = 0;
    this.changes += 1;
  }
  install(maze, options, now = () => 0) {
    this.clear();
    if (options.mode === "menu" && maze.source === "menu-snapshot") {
      return { status: "off", count: 0 };
    }
    const startedAt = now();
    const pinned = options.mode === "play" ? resolveLegacyGatedKeyPinnedCells(maze) : void 0;
    if (pinned !== void 0 && pinned.length > 0) {
      this.width = maze.width;
      this.status = "placed";
      this.cells = [...pinned];
      this.digest = resolveLegacyGatedKeyDigest(maze) ?? "gated";
      this.computeMs = Math.max(0, now() - startedAt);
      this.changes += 1;
      return { status: this.status, count: this.cells.length };
    }
    try {
      const { graph, start, goal } = createLegacyMazeHazardGraph(maze);
      const profile = resolveShardPlacementProfile(options.mode === "menu" ? "menu" : options.placementProfile ?? "play", graph, maze.hudKeepOut, resolveLegacyShardHudCorner());
      const result = computeShardLayer(graph, {
        start,
        goal,
        mazeSeed: Math.trunc(maze.seed) | 0,
        level: options.level,
        saturationLevel: options.saturationLevel,
        exposureStage: options.exposureStage,
        specs: [],
        onStrictMiss: "nearest",
        placementRule: options.placementRule ?? "v2",
        profile: options.hudKeepOut === void 0 ? profile : { ...profile, hudKeepOut: options.hudKeepOut },
        preferredCells: resolveLegacyShardSwitchFlavourCells(maze, options.level),
        // No key on a Switch, a wrap tile or its mouth (review of #813): the graph walls every gated wrap, so the wrap
        // tile reads as a perfect dead end. Boards without a Switch pass nothing (pool unchanged).
        excludedCells: (maze.bleedGates?.length ?? 0) > 0 ? [...resolveLegacyGatedKeyReservedCells(maze, maze.grid, maze.bleedGates ?? [])] : void 0
      });
      this.width = graph.width;
      this.status = result.status;
      this.rejections = [...result.rejections];
      if (result.status === "placed") {
        this.cells = [...result.shards];
        this.digest = result.digest;
        this.routeTicks = result.routeTicks;
        this.inBand = result.inBand;
      }
    } catch {
      this.status = "failed";
      this.cells = [];
    }
    this.computeMs = Math.max(0, now() - startedAt);
    this.changes += 1;
    return { status: this.status, count: this.cells.length };
  }
  /** A new attempt at the same maze (pause > Reset level): every shard goes back and the star locks again. */
  restart() {
    if (this.next === 0) {
      return;
    }
    this.next = 0;
    this.changes += 1;
  }
  /** Call after the player lands on `point`. Only the next shard in order can be taken. */
  noteArrival(point) {
    if (!this.goalLocked) {
      return null;
    }
    const cell = point.y * this.width + point.x;
    const after = advanceShardProgress(this.cells, cell, this.next);
    if (after === this.next) {
      return null;
    }
    this.next = after;
    this.changes += 1;
    return isStarUnlocked(after, this.cells.length) ? "unlocked" : "collected";
  }
  describe() {
    return {
      status: this.status,
      count: this.cells.length,
      collected: this.next,
      locked: this.goalLocked,
      cells: this.cells.map((_, index2) => ({ x: this.shardX(index2), y: this.shardY(index2) })),
      digest: this.digest,
      rejections: this.rejections,
      routeTicks: this.routeTicks,
      inBand: this.inBand,
      computeMs: Math.round(this.computeMs * 1e3) / 1e3
    };
  }
};

// src/legacy-runtime/mazerGeneratorReplay.ts
var MAZER_BASE_SCALE = 50;
var MAZER_MAX_MOVES_PER_TILE = 8;
var MAZER_MAX_MOVES_ABSOLUTE = 5e3;
var MAZER_SHAPE_BOUNDS = Object.freeze({
  aspectMax: 2.2,
  aspectMin: 0.45,
  growthMax: LEGACY_GRID_GROWTH_MAX,
  keepOutCellsMax: 18,
  /**
   * The most cells all keep-out rectangles together may cover. The generator retries its search until the start, star and keys sit
   * outside them, so a very big keep-out (24 x 24 allowed first) made the slowest builds measured. The HUD keep-out grows as the
   * screen shrinks (the Menu icon and key counter are a fixed size in pixels, the tiles get smaller). Measured with the scene's own
   * resolvers over 200..1600 x 320..2400 screens (tests/legacy-runtime/mazerScreenBounds.test.ts, scratch-test/keepout-sweep.mjs):
   * every real phone, tablet and desktop (320 x 480 up) covers at most 80 cells (9 columns x 4 rows a rectangle), and the smallest
   * odd screens (a 200 px wide window, a 47 px notch) at most 231 cells (15 x 8 a rectangle). An earlier cap of 60 refused a
   * 320 x 568 phone on Fri, Sat and Sun (68, 68 and 72 cells). 256 leaves 11% over the largest measured and the regression test
   * keeps it above the sweep. The server cost of a big keep-out is measured in scratch-test/cpu-scan.mjs (README, Timing).
   */
  keepOutAreaMax: 256,
  keepOutOriginMax: 200,
  keepOutRectsMax: LEGACY_HUD_KEEP_OUT_MAX_RECTS,
  scaleMinShare: 0.9,
  /**
   * The most cells a verified board may have (width x height after growth). A real screen builds 1000 to 1500 cells (a 21 x 51 tall
   * phone, a 47 x 29 desktop); the numbers alone allow 105 x 81 = 8500, which costs the server about 1.8 s of build time (measured
   * under Node, scratch-test/timing.mjs). The cap keeps the worst case a forger can ask for near twice the biggest real board.
   */
  cellsMax: 3e3,
  /**
   * The fewest cells a verified board may have. The build is NOT cheapest on the smallest board: boards under about 900 cells make
   * the generator retry its quality search (median about 1 s under Node on a loaded machine, against about 0.12 s at 1000 cells and
   * up; scratch-test/scan.mjs). The Daily's own size ladder builds at least 897 cells at the level's scale on any screen shape, and
   * the smallest real viewport still reaches 0.99x of it, so a floor of 800 refuses no real screen and removes the slowest builds.
   */
  cellsMin: 800
});
var resolveMazerLevelScale = (track) => resolveLegacyProgressionScaleDetail(MAZER_BASE_SCALE, track, { surface: "play" }).scale;
var isNum = (value) => typeof value === "number" && Number.isFinite(value);
var inRange = (value, min, max) => isNum(value) && value >= min && value <= max;
var parseMazerDeviceShape = (raw, levelScale) => {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const shape = raw;
  const bounds = MAZER_SHAPE_BOUNDS;
  if (!inRange(shape.aspectRatio, bounds.aspectMin, bounds.aspectMax)) return null;
  if (!inRange(shape.scale, levelScale * bounds.scaleMinShare, levelScale + 1e-6)) return null;
  if (!inRange(shape.fraction, 0, 1)) return null;
  let gridGrowth = null;
  if (shape.gridGrowth !== null && shape.gridGrowth !== void 0) {
    const growth = shape.gridGrowth;
    if (typeof growth !== "object" || Array.isArray(growth)) return null;
    if (!inRange(growth.rows, 0, bounds.growthMax) || !inRange(growth.cols, 0, bounds.growthMax)) return null;
    gridGrowth = { cols: growth.cols, rows: growth.rows };
  }
  let hudKeepOut = null;
  if (shape.hudKeepOut !== null && shape.hudKeepOut !== void 0) {
    if (!Array.isArray(shape.hudKeepOut) || shape.hudKeepOut.length > bounds.keepOutRectsMax) return null;
    hudKeepOut = [];
    for (const rect of shape.hudKeepOut) {
      if (rect === null || typeof rect !== "object") return null;
      const r = rect;
      if (!inRange(r.left, 0, bounds.keepOutOriginMax) || !inRange(r.top, 0, bounds.keepOutOriginMax)) return null;
      if (!inRange(r.cols, 1, bounds.keepOutCellsMax) || !inRange(r.rows, 1, bounds.keepOutCellsMax)) return null;
      hudKeepOut.push({ cols: r.cols, left: r.left, rows: r.rows, top: r.top });
    }
    if (hudKeepOut.reduce((sum, r) => sum + r.cols * r.rows, 0) > bounds.keepOutAreaMax) return null;
  }
  return { aspectRatio: shape.aspectRatio, fraction: shape.fraction, gridGrowth, hudKeepOut, scale: shape.scale };
};
var resolveMazerShapedProfile = (track, shape) => {
  const sizeRule = resolveLegacyBoardSizeRuleForSurface("play");
  const base = resolveLegacyMazeGenerationProfileForProgression(track, { fraction: shape.fraction, sizeRule });
  const grown = shape.gridGrowth !== null && (shape.gridGrowth.rows > 0 || shape.gridGrowth.cols > 0) ? { ...base, gridGrowth: { cols: shape.gridGrowth.cols, rows: shape.gridGrowth.rows } } : base;
  return shape.hudKeepOut === null ? grown : { ...grown, hudKeepOut: shape.hudKeepOut };
};
var mazerBoardCells = (generation) => {
  const base = resolveLegacyBoardDimensions(generation.scale, generation.aspectRatio);
  const axis = generation.profile.minGridAxis;
  const growth = generation.profile.gridGrowth;
  return normalizeGridDimension(base.width + (growth?.cols ?? 0), axis) * normalizeGridDimension(base.height + (growth?.rows ?? 0), axis);
};
var resolveMazerGeneration = (inputs, shape) => ({
  aspectRatio: shape.aspectRatio,
  exposureStage: inputs.exposureStage,
  level: parseLegacyTrackLevel(inputs.track.level),
  profile: resolveMazerShapedProfile(inputs.track, shape),
  scale: shape.scale,
  seed: inputs.seed,
  targetComplexity: inputs.track.targetComplexity
});
var buildMazerPlayableMaze = (config, key, shape) => {
  const inputs = resolveMazerModeInputs(config, key);
  if (inputs === null) return null;
  const pinned = resolveMazerGeneration(inputs, shape);
  const request = createLegacyGenerationRequest({
    aspectRatio: pinned.aspectRatio,
    currentSeed: pinned.seed,
    dueAtMs: 0,
    generationProfile: pinned.profile,
    mode: "play",
    queuedAtMs: 0,
    reason: "play-start",
    scale: pinned.scale,
    seedOverride: pinned.seed,
    targetComplexity: pinned.targetComplexity
  });
  const generated = consumeLegacyGenerationRequestState(request, request.budget.scale).maze;
  const maze = applyLegacyGatedKeys(generated, { exposureStage: pinned.exposureStage, level: pinned.level, mode: "play" });
  const shards = new LegacyShardRun();
  shards.install(maze, {
    exposureStage: pinned.exposureStage,
    level: pinned.level,
    mode: "play",
    placementProfile: "play",
    saturationLevel: GEOMETRY_BUDGET_SATURATION_LEVEL
  });
  return { fingerprint: mazerMazeFingerprint(maze), inputs, maze, shards };
};
var STEP_DELTAS = Object.freeze({
  D: [0, 1],
  L: [-1, 0],
  R: [1, 0],
  U: [0, -1]
});
var mazerMaxMoves = (maze) => Math.min(maze.width * maze.height * MAZER_MAX_MOVES_PER_TILE, MAZER_MAX_MOVES_ABSOLUTE);
var replayMazerMoves = (play, moves) => {
  const { maze, shards } = play;
  if (typeof moves !== "string" || moves.length === 0) return { ok: false, reason: "empty", index: 0 };
  const limit = mazerMaxMoves(maze);
  if (moves.length > limit) return { ok: false, reason: "too-long", index: limit };
  let player = { x: maze.start.x, y: maze.start.y };
  let trail = [{ x: maze.start.x, y: maze.start.y }];
  let switchLit = false;
  for (let i = 0; i < moves.length; i += 1) {
    const delta = STEP_DELTAS[moves[i]];
    if (delta === void 0) return { ok: false, reason: "bad-move", index: i };
    const step = advanceLegacyPlayStep({
      deltaX: delta[0],
      deltaY: delta[1],
      maze,
      player,
      toggleTrailFade: true,
      trail
    });
    if (!step.moved) return { ok: false, reason: "blocked", index: i };
    player = step.player;
    trail = step.trail;
    if (syncLegacyBleedGatePassOver(maze, player, trail, i + 1).length > 0) switchLit = true;
    shards.noteArrival(player);
    if (step.reachedGoal && !shards.goalLocked) {
      if (i !== moves.length - 1) return { ok: false, reason: "moves-after-goal", index: i + 1 };
      return { ok: true, keys: shards.collected, moves: moves.length, switchLit };
    }
  }
  return { ok: false, reason: "not-finished", index: moves.length };
};
var verifyMazerSubmission = (input) => {
  if (input.moves.length === 0) return { fingerprint: null, kind: "client-fault", reason: "empty" };
  const modeInputs = resolveMazerModeInputs(input.config, input.key);
  if (modeInputs === null) return { fingerprint: null, kind: "client-fault", reason: "fingerprint" };
  const shape = parseMazerDeviceShape(input.shape, resolveMazerLevelScale(modeInputs.track));
  if (shape === null) return { fingerprint: null, kind: "client-fault", reason: "fingerprint" };
  const cells = mazerBoardCells(resolveMazerGeneration(modeInputs, shape));
  if (cells > MAZER_SHAPE_BOUNDS.cellsMax || cells < MAZER_SHAPE_BOUNDS.cellsMin) return { fingerprint: null, kind: "client-fault", reason: "fingerprint" };
  const play = buildMazerPlayableMaze(input.config, input.key, shape);
  if (play === null) return { fingerprint: null, kind: "client-fault", reason: "fingerprint" };
  if (input.clientFingerprint !== play.fingerprint) return { fingerprint: play.fingerprint, kind: "client-fault", reason: "fingerprint" };
  const replay = replayMazerMoves(play, input.moves);
  if (replay.ok) return { fingerprint: play.fingerprint, kind: "verified", moves: replay.moves, switchLit: replay.switchLit };
  if (replay.reason === "empty") return { fingerprint: null, kind: "client-fault", reason: "empty" };
  return { fingerprint: play.fingerprint, kind: "rejected", reason: replay.reason };
};

// supabase/functions/mazer-daily-submit/verify.ts
var emptyMovesFault = (moves) => moves.length === 0 ? { kind: "client-fault", fingerprint: null, reason: "empty" } : null;
var DB_FINGERPRINT_LENGTH = 16;
var verifyMazerGeneratorSubmission = (input) => {
  const verdict = verifyMazerSubmission({
    clientFingerprint: input.clientFingerprint,
    config: DAILY_MODE_CONFIG,
    key: { day: input.day, salt: input.salt, tryNo: input.tryNo },
    moves: input.moves,
    shape: input.shape
  });
  const stored = verdict.fingerprint === null ? null : verdict.fingerprint.slice(0, DB_FINGERPRINT_LENGTH);
  if (verdict.kind === "verified") return { kind: "verified", fingerprint: stored, moves: verdict.moves, switchLit: verdict.switchLit };
  if (verdict.kind === "rejected") return { kind: "rejected", fingerprint: stored, reason: verdict.reason };
  return { kind: "client-fault", fingerprint: stored, reason: verdict.reason };
};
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
var MAZER_GENERATOR_CONTRACT = "mazer-generator-v1";
var MAZER_FINGERPRINT = /^[0-9a-f]{32}$/;
var MAX_BOARD_AXIS = 250;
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
  let contract = "v1";
  if (body.contract !== void 0) {
    if (body.contract !== MAZER_GENERATOR_CONTRACT) return null;
    contract = MAZER_GENERATOR_CONTRACT;
    for (const axis of [body.width, body.height]) {
      if (axis !== void 0 && (!Number.isInteger(axis) || axis < 1 || axis > MAX_BOARD_AXIS)) return null;
    }
  }
  if (typeof body.fingerprint !== "string" || !(contract === "v1" ? FINGERPRINT : MAZER_FINGERPRINT).test(body.fingerprint)) return null;
  const clientMs = Number.isInteger(body.clientMs) && body.clientMs >= 0 && body.clientMs <= 864e5 ? body.clientMs : null;
  let tryNo = null;
  if (body.tryNo !== void 0 && body.tryNo !== null) {
    if (!Number.isInteger(body.tryNo) || body.tryNo < 1 || body.tryNo > MAX_TRY_NO) return null;
    tryNo = body.tryNo;
  }
  return { day: body.day, moves: body.moves, clientMs, fingerprint: body.fingerprint, contract, shape: contract === "v1" ? null : body.shape ?? null, tryNo };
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
  const salt = ctx.salt;
  const attempt = () => {
    try {
      return parsed.contract === MAZER_GENERATOR_CONTRACT ? verifyMazerGeneratorSubmission({ day: parsed.day, salt, tryNo: ctx.tryNo, moves: parsed.moves, clientFingerprint: parsed.fingerprint, shape: parsed.shape }) : verifyDailySubmission({ day: parsed.day, salt, moves: parsed.moves, clientFingerprint: parsed.fingerprint });
    } catch {
      return null;
    }
  };
  const outcome = attempt();
  if (outcome === null) {
    log({ verdict: "client-fault", rejectReason: "verify-error" });
    return json(422, { ok: false, reason: "fingerprint", tryKept: true });
  }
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
