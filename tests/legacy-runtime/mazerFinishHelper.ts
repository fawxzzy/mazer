// Test helper (not a test): a "real client finish" for a Daily try, built the way the game does it. The maze comes from the
// Mazer Generator through the Daily mode config (mazerGeneratorReplay.buildMazerPlayableMaze), the route walks start -> each key
// in order -> the end star over plain floor, and the body is exactly what the client sends (dailyTrySession.ts): the contract
// name, the 32-hex fingerprint, the played board's width and height, the move letters.
import { buildMazerPlayableMaze, resolveMazerLevelScale, type MazerDeviceShape, type MazerPlayable } from '../../src/legacy-runtime/mazerGeneratorReplay';
import { DAILY_MODE_CONFIG, MAZER_SUBMIT_CONTRACT, resolveMazerModeInputs, type MazerModeKey } from '../../src/legacy-runtime/mazerGeneratorModes';
import type { LegacyPoint } from '../../src/legacy-runtime/legacyMaze';
import { advanceLegacyPlayStep } from '../../src/legacy-runtime/legacyPlayStep';
import { isLegacyBleedGateTriggered, syncLegacyBleedGatePassOver } from '../../src/legacy-runtime/legacyBleedGateState';

const STEPS: readonly (readonly [string, number, number])[] = [['U', 0, -1], ['D', 0, 1], ['L', -1, 0], ['R', 1, 0]];

/**
 * Shortest route from `from` to `to` as U/D/L/R letters under the gates lit RIGHT NOW, or null when there is none. Every
 * neighbour is the game's own `advanceLegacyPlayStep`, so the route uses the board's wrap edges exactly as a player does and
 * stays out of a hidden (unlit) Switch path.
 */
export const floorRoute = (maze: MazerPlayable['maze'], from: LegacyPoint, to: LegacyPoint): string | null => {
  const at = (p: LegacyPoint): number => p.y * maze.width + p.x;
  const previous = new Map<number, { from: number; letter: string } | null>([[at(from), null]]);
  const queue: LegacyPoint[] = [{ x: from.x, y: from.y }];
  for (let head = 0; head < queue.length; head += 1) {
    const cell = queue[head] as LegacyPoint;
    if (cell.x === to.x && cell.y === to.y) break;
    for (const [letter, deltaX, deltaY] of STEPS) {
      const step = advanceLegacyPlayStep({ deltaX, deltaY, maze, player: cell, toggleTrailFade: true, trail: [{ x: cell.x, y: cell.y }] });
      if (!step.moved || previous.has(at(step.player))) continue;
      previous.set(at(step.player), { from: at(cell), letter });
      queue.push({ x: step.player.x, y: step.player.y });
    }
  }
  if (!previous.has(at(to))) return null;
  let route = '';
  for (let cursor = at(to), link = previous.get(cursor); link; link = previous.get(cursor)) {
    route = link.letter + route;
    cursor = link.from;
  }
  return route;
};

const DELTA: Readonly<Record<string, readonly [number, number]>> = { D: [0, 1], L: [-1, 0], R: [1, 0], U: [0, -1] };

/** Walks `route` on `maze` the way a player does (lighting every Switch passed over); returns where it ends. */
const walk = (maze: MazerPlayable['maze'], from: LegacyPoint, route: string): LegacyPoint => {
  let player = from;
  let trail: LegacyPoint[] = [{ x: from.x, y: from.y }];
  let moves = 0;
  for (const letter of route) {
    const [deltaX, deltaY] = DELTA[letter] as readonly [number, number];
    const step = advanceLegacyPlayStep({ deltaX, deltaY, maze, player, toggleTrailFade: true, trail });
    player = step.player;
    trail = step.trail;
    moves += 1;
    syncLegacyBleedGatePassOver(maze, player, trail, moves);
  }
  return player;
};

/**
 * The legs a player walks to reach `to`: straight there when the way is open, otherwise first to a Switch (an unlit gate
 * tile) that opens a hidden path, then on. Returns the letters, with `maze`'s gates lit as the walk leaves them.
 */
export const routeLegs = (maze: MazerPlayable['maze'], from: LegacyPoint, to: LegacyPoint): { moves: string; end: LegacyPoint } | null => {
  let at = from;
  let moves = '';
  for (let guard = 0; guard < 16; guard += 1) {
    const direct = floorRoute(maze, at, to);
    if (direct !== null) return { moves: moves + direct, end: to };
    const gates = (maze.bleedGates ?? []).filter((gate) => !isLegacyBleedGateTriggered(maze, gate));
    const next = gates
      .map((gate) => ({ gate, route: floorRoute(maze, at, { x: gate.x, y: gate.y }) }))
      .filter((entry): entry is { gate: typeof gates[number]; route: string } => entry.route !== null)
      .sort((a, b) => a.route.length - b.route.length)[0];
    if (next === undefined) return null;
    moves += next.route;
    at = walk(maze, at, next.route);
  }
  return null;
};

/** Hand-written board shapes of four screens (Option A): what a client of that screen sends. Scale follows the day's level scale. */
export const DEVICE_SHAPE_NAMES = ['tall-phone', 'small-phone', 'tablet', 'desktop'] as const;
export type DeviceShapeName = (typeof DEVICE_SHAPE_NAMES)[number];

export const deviceShapeFor = (key: MazerModeKey, name: DeviceShapeName): MazerDeviceShape => {
  const inputs = resolveMazerModeInputs(DAILY_MODE_CONFIG, key);
  if (inputs === null) throw new Error('the Daily mode fixes its inputs');
  const levelScale = resolveMazerLevelScale(inputs.track);
  switch (name) {
    case 'tall-phone':
      return { aspectRatio: 0.48, fraction: 0.55, gridGrowth: { cols: 0, rows: 6 }, hudKeepOut: [{ cols: 5, left: 0, rows: 2, top: 0 }, { cols: 6, left: 14, rows: 2, top: 0 }], scale: levelScale };
    case 'small-phone':
      return { aspectRatio: 0.52, fraction: 0.7, gridGrowth: null, hudKeepOut: [{ cols: 4, left: 0, rows: 2, top: 0 }], scale: levelScale * 0.95 };
    case 'tablet':
      return { aspectRatio: 0.75, fraction: 0.4, gridGrowth: { cols: 2, rows: 2 }, hudKeepOut: null, scale: levelScale };
    default:
      return { aspectRatio: 1.6, fraction: 0.3, gridGrowth: null, hudKeepOut: null, scale: levelScale };
  }
};

export interface ClientFinish {
  readonly play: MazerPlayable;
  readonly moves: string;
  /** The body the client posts to the Edge Function. */
  readonly body: {
    readonly clientMs: number;
    readonly contract: typeof MAZER_SUBMIT_CONTRACT;
    readonly day: string;
    readonly fingerprint: string;
    readonly height: number;
    readonly moves: string;
    readonly shape: MazerDeviceShape;
    readonly tryNo: number;
    readonly width: number;
  };
}

/** The finish a player who walks start -> keys in order -> end star sends for `key`. */
export const clientFinishFor = (key: MazerModeKey, shape: MazerDeviceShape = deviceShapeFor(key, 'tall-phone')): ClientFinish => {
  // Walk on a scratch build (a walk lights its Switches); hand back a fresh one, as the server builds.
  const scratch = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key, shape);
  const play = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key, shape);
  if (scratch === null || play === null) throw new Error('the Daily mode builds a maze for every key');
  const { maze, shards } = scratch;
  let at: LegacyPoint = maze.start;
  let moves = '';
  const stops: LegacyPoint[] = [];
  for (let i = 0; i < shards.count; i += 1) stops.push({ x: shards.shardX(i), y: shards.shardY(i) });
  stops.push(maze.goal);
  for (const stop of stops) {
    const leg = routeLegs(maze, at, stop);
    if (leg === null) throw new Error(`no route to ${stop.x},${stop.y} for ${key.day}`);
    // Walk the whole leg so every Switch it passes is lit before the next leg is planned.
    walk(maze, at, leg.moves);
    moves += leg.moves;
    at = stop;
  }
  return {
    body: { clientMs: 60_000, contract: MAZER_SUBMIT_CONTRACT, day: key.day, fingerprint: play.fingerprint, height: maze.height, moves, shape, tryNo: key.tryNo, width: maze.width },
    moves,
    play
  };
};

/** One Monday-to-Sunday week from `monday`, every weekday size of the ladder. */
export const weekDays = (monday: string): string[] => (
  Array.from({ length: 7 }, (_, d) => new Date(Date.parse(`${monday}T12:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10))
);
