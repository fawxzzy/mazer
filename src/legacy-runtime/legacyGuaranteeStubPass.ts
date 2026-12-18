// One-tile stub clean-up for the Switch-guarantee FALLBACK boards (MAZER-GEN-037 follow-up).
//
// A Switch level whose search found no board carrying a Switch inside its felt window ships the best landing that
// DOES carry one (the guarantee, legacyGenerationLifecycle.ts). That board is off its window, so the quality pass
// (selectedDistance === 0 only) never ran on it, and the tuner's own stub clean-up had to give up on a tip it could
// not clear without moving the landed number: measured, about a quarter of the fallbacks kept a one-tile nub, most of
// them at the goal (the forced wall-up never touches an endpoint).
//
// Here the same lengthen / pinch moves of the unverified menu pass (legacyMazeStubPass.ts) run on the fallback with a
// verifier that is strict instead of absent: an edit stays only when (a) the felt step count the explorer measures is
// exactly the one before the edit (so the board lands no further from its window), and (b) every Switch lands again
// with the same gated and ungated saving (the priced puzzle is untouched). The start and goal never move (HUD keep-out
// concerns only those two tiles), no tile is relocated, and a board with no stub is returned as the SAME object, so
// every other board is byte-identical by construction.
import { isCellInHudKeepOut } from './legacyHudKeepOut';
import type { LegacyHudCellRect } from './legacyHudKeepOut';
import { placeLegacyBleedGateSet } from './legacyBleedGates';
import type { LegacyBleedGate } from './legacyBleedGateState';
import type { LegacyMazeSnapshot } from './legacyMaze';
import { createFeltExplorer, measureFelt } from './legacyMazeFeltDifficulty';
import { collectOneTileStubs, fixOneTileStubs } from './legacyMazeStubs';

type FallbackMaze = Omit<LegacyMazeSnapshot, 'generation'>;

const FALLBACK_STUB_MAX_ROUNDS = 8;

const createStream = (seed: number): (() => number) => {
  let state = (Math.imul(seed >>> 0, 0x9e3779b1) ^ 0xbb67ae85) >>> 0 || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state >>> 8;
  };
};

const sameSavings = (placements: ReturnType<typeof placeLegacyBleedGateSet>, gates: readonly LegacyBleedGate[]): boolean => (
  placements !== null
  && placements.length === gates.length
  && placements.every((placement, index) => (
    placement.gate.gatedSaving === gates[index]!.gatedSaving && placement.gate.ungatedSaving === gates[index]!.ungatedSaving
  ))
);

export interface FallbackStubCleanResult {
  readonly maze: FallbackMaze;
  readonly lengthened: number;
  readonly removed: number;
  readonly relocated: number;
}

export interface FallbackStubCleanOptions {
  // HUD footprint of the profile: an endpoint never moves onto a tile the HUD covers.
  readonly hudKeepOut?: readonly LegacyHudCellRect[] | null;
  // Re-derives the wrap diagnostics from a maze whose route changed (the same call the quality pass makes).
  readonly rediagnose?: (maze: FallbackMaze) => FallbackMaze['wrapTopologyDiagnostics'];
}

// An endpoint nub nothing could be opened behind (a dense board: every wall cell touches other floor) moves one cell onto
// its host junction and its old cell is walled up (the menu pass does the same, legacyMazeStubPass.ts). That is one route
// step, so it is taken only when the felt steps move by at most one and every Switch lands with the same saving.
const MAX_RELOCATE_FELT_DELTA = 1;

// Returns the maze itself (same object) when there is no stub or nothing could be cleared under the verifier.
export const cleanFallbackOneTileStubs = (maze: FallbackMaze, options: FallbackStubCleanOptions = {}): FallbackStubCleanResult => {
  const unchanged: FallbackStubCleanResult = { maze, lengthened: 0, removed: 0, relocated: 0 };
  const gates = maze.bleedGates ?? [];
  if (gates.length === 0 || collectOneTileStubs(maze).length === 0) { return unchanged; }
  const { width, height } = maze;
  const explorer = createFeltExplorer(width, height);
  const open = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (maze.grid[y]?.[x] === true) { open[(y * width) + x] = 1; }
    }
  }
  const startCell = (maze.start.y * width) + maze.start.x;
  const goalCell = (maze.goal.y * width) + maze.goal.x;
  const toGrid = (): boolean[][] => {
    const grid: boolean[][] = [];
    for (let y = 0; y < height; y += 1) {
      const row: boolean[] = [];
      for (let x = 0; x < width; x += 1) { row.push(open[(y * width) + x] === 1); }
      grid.push(row);
    }
    return grid;
  };
  const feltBefore = measureFelt(maze);
  const interior = (cell: number): boolean => {
    const x = cell % width;
    const y = (cell - x) / width;
    return x >= 1 && y >= 1 && x <= width - 2 && y <= height - 2;
  };
  const verify = (): boolean => {
    const grid = toGrid();
    const felt = measureFelt({ ...maze, grid });
    if (!felt.reachedGoal || felt.steps !== feltBefore.steps) { return false; }
    return sameSavings(
      placeLegacyBleedGateSet({ width, height, grid, start: maze.start, goal: maze.goal }, gates.length, gates),
      gates
    );
  };
  const rand = createStream((maze.seed ^ 0x3c6ef372) >>> 0);
  const lengthened: number[] = [];
  const removed: number[] = [];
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
    if (fixed.lengthened.length === 0 && fixed.removed.length === 0) { break; }
  }
  // Relocation (endpoints only), one verified move at a time on a working copy of the maze.
  let working: FallbackMaze = { ...maze, grid: toGrid() };
  const relocated: { x: number; y: number }[] = [];
  const nubs = collectOneTileStubs(working).filter((branch) => (
    (branch.tip.x === maze.start.x && branch.tip.y === maze.start.y) || (branch.tip.x === maze.goal.x && branch.tip.y === maze.goal.y)
  ));
  for (const { tip, host } of nubs) {
    if (host === null) { continue; }
    const isStart = tip.x === working.start.x && tip.y === working.start.y;
    const otherEnd = isStart ? working.goal : working.start;
    if ((host.x === otherEnd.x && host.y === otherEnd.y) || isCellInHudKeepOut(options.hudKeepOut, host.x, host.y)) { continue; }
    const path = working.solutionPath;
    const onRoute = path.length > 2 && (isStart
      ? path[0]!.x === tip.x && path[0]!.y === tip.y && path[1]!.x === host.x && path[1]!.y === host.y
      : path[path.length - 1]!.x === tip.x && path[path.length - 1]!.y === tip.y
        && path[path.length - 2]!.x === host.x && path[path.length - 2]!.y === host.y);
    if (!onRoute) { continue; }
    const grid = working.grid.map((row) => row.slice());
    grid[tip.y]![tip.x] = false;
    const moved: FallbackMaze = isStart
      ? { ...working, grid, start: { x: host.x, y: host.y }, solutionPath: path.slice(1) }
      : { ...working, grid, goal: { x: host.x, y: host.y }, solutionPath: path.slice(0, -1) };
    const felt = measureFelt(moved);
    const feltNow = measureFelt(working);
    if (!felt.reachedGoal || Math.abs(felt.steps - feltNow.steps) > MAX_RELOCATE_FELT_DELTA) { continue; }
    const placed = placeLegacyBleedGateSet({ width, height, grid, start: moved.start, goal: moved.goal }, gates.length, gates);
    if (!sameSavings(placed, gates)) { continue; }
    working = moved;
    relocated.push({ x: tip.x, y: tip.y });
  }
  if (lengthened.length === 0 && removed.length === 0 && relocated.length === 0) { return unchanged; }
  const grid = working.grid;
  const placements = placeLegacyBleedGateSet({ width, height, grid, start: working.start, goal: working.goal }, gates.length, gates);
  if (!sameSavings(placements, gates)) { return unchanged; }
  const next: FallbackMaze = { ...working, bleedGates: placements!.map((placement) => placement.gate) };
  // Dead-end side branches never touch the route, so solutionPath stands unless an endpoint moved; the stub stats and
  // build trace record what moved, the floor count follows.
  const point = (cell: number): { x: number; y: number } => ({ x: cell % width, y: Math.floor(cell / width) });
  const previous = maze.stubStats ?? { lengthened: 0, removed: 0, forced: 0 };
  next.stubStats = {
    ...previous,
    lengthened: previous.lengthened + lengthened.length,
    removed: previous.removed + removed.length,
    ...(relocated.length > 0 ? { relocated: (previous.relocated ?? 0) + relocated.length } : {})
  };
  if (maze.generationBuildTrace) {
    const startMoved = next.start.x !== maze.start.x || next.start.y !== maze.start.y;
    const goalMoved = next.goal.x !== maze.goal.x || next.goal.y !== maze.goal.y;
    next.generationBuildTrace = {
      ...maze.generationBuildTrace,
      ...(startMoved ? { start: { x: next.start.x, y: next.start.y } } : {}),
      ...(goalMoved ? { finalGoal: { x: next.goal.x, y: next.goal.y } } : {}),
      decoyTiles: [...(maze.generationBuildTrace.decoyTiles ?? []), ...lengthened.map(point)],
      decoyPrunedTiles: [...(maze.generationBuildTrace.decoyPrunedTiles ?? []), ...removed.map(point), ...relocated]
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
    if (maze.wrapTopologyDiagnostics && options.rediagnose) { next.wrapTopologyDiagnostics = options.rediagnose(next); }
    if (maze.reverseStats) {
      const savings = (maze.loopStats?.saved ?? 0) + (maze.wrapStats?.saved ?? 0);
      next.reverseStats = { ...maze.reverseStats, reverseFelt: measureFelt({ ...next, start: next.goal, goal: next.start }).steps - savings };
    }
  }
  return { maze: next, lengthened: lengthened.length, removed: removed.length, relocated: relocated.length };
};
