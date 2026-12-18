// Shard + coin placement census (2026-12-18): for one board a player really gets, count the shards (keys) and coins
// placed and flag every one that is unreachable, overlapping, off the board, under the HUD, or missing. Pure checker
// over a finished maze (read-only: it never edits a maze, never calls the generator beyond the shipped job).
//
// Flags (one string per finding; empty list = clean board):
//   shard-missing      fewer shards placed than the level asks (allocateHazardUnits), or a status other than 'placed'
//   shard-extra        more shards than asked
//   shard-off-board    a shard outside width x height or on a non-integer cell
//   shard-wall         a shard on a wall tile
//   shard-unreachable  a shard the player cannot reach from the start even with every Switch lit (all wraps open)
//   shard-reserved     a shard on the start, the star, a Switch, a wrap tile or a wrap mouth
//   shard-overlap      two shards on one cell
//   shard-hud          a shard inside the HUD keep-out cell rectangles (maze.hudKeepOut: the footprint the game builds against,
//                      cell centre inside the real pill + step-back margin, resolved from the real layout at the real key count)
//   coin-missing       fewer coins placed than the caps allow (cappedCoinCount of the eligible floor)
//   coin-over-cap      more coins than the curve / floor share / absolute cap allow
//   coin-off-board     a coin outside the board
//   coin-wall          a coin on a wall tile
//   coin-unreachable   a coin the player cannot reach from the start with nothing lit (the coin contract: no Switch needed)
//   coin-reserved      a coin on the start, the star, a Switch, a wrap tile or a wrap mouth
//   coin-on-shard      a coin on a shard cell
//   coin-on-gate       a coin on a live Pulse Gate cell
//   coin-overlap       two coins on one cell
//   coin-spacing       two coins closer than the spacing the plan settled on
//   coin-hud           a coin inside the HUD keep-out cell rectangles
//   coin-early         coins on a level below COIN_FIRST_LEVEL
// Not flags, counted: `coinsCapped` (the curve asked for more than the floor share allowed, by contract) and `hudChipTouches`
// (shards whose tile touches the analysis chip: widest 3-key pill + 8 px, any part of the tile; measureShardQuality). The
// first census run flagged 25 boards on that stricter px test alone; every one has its cell centre outside the footprint, so
// no key is under the pill the player sees (the pill steps back only for a marked tile whose centre is inside it).
import { measureBleedGateDistanceField, resolveLegacyBleedGateHiddenGrid } from '../../../src/legacy-runtime/legacyBleedGates';
import { COIN_FIRST_LEVEL, cappedCoinCount, coinCountForLevel, planLegacyCoins, type LegacyCoinPlan } from '../../../src/legacy-runtime/legacyCoinPlan';
import { resolveLegacyGatedKeyReservedCells } from '../../../src/legacy-runtime/legacyGatedKeyPlan';
import { applyLegacyGatedKeys } from '../../../src/legacy-runtime/legacyGatedKeyRun';
import { isCellInHudKeepOut } from '../../../src/legacy-runtime/legacyHudKeepOut';
import type { LegacyMazeSnapshot } from '../../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../../src/legacy-runtime/legacyMazeGenerationJob';
import { GEOMETRY_BUDGET_SATURATION_LEVEL } from '../../../src/legacy-runtime/legacyGeometryBudget';
import { allocateHazardUnits } from '../../../src/mazer-core/hazards';
import { createShippedPlayJobInput, installShardsLikePlay, shardSweepSeed, type ShardSweepViewport } from './shardPlacementSweep';
import { measureShardQuality } from './shardPlacementQuality';

/**
 * The nine viewports of the Switch-guarantee census (scripts/analysis/switch-viewport-census.ts CENSUS_VIEWPORTS and
 * tests/legacy-runtime/switchLevelGuarantee.test.ts). That script runs on import, so the list is repeated here; the
 * census test reads both files and fails when they drift.
 */
export const PLACEMENT_CENSUS_VIEWPORTS: readonly ShardSweepViewport[] = [
  { name: '320', width: 320, height: 568 },
  { name: '390', width: 390, height: 844 },
  { name: '430', width: 430, height: 932 },
  { name: 'land844', width: 844, height: 390 },
  { name: 'land568', width: 568, height: 320 },
  { name: 'tab768', width: 768, height: 1024 },
  { name: 'desk1280', width: 1280, height: 720 },
  { name: 'desk1920', width: 1920, height: 1080 },
  { name: 'square800', width: 800, height: 800 }
];

export interface CensusCell { readonly x: number; readonly y: number }

export interface PlacementCensusInput {
  readonly maze: LegacyMazeSnapshot;
  readonly level: number;
  /** Shards the level asks for. */
  readonly shardsAsked: number;
  /** Shards the run placed (cells) and its install status. */
  readonly shards: readonly CensusCell[];
  readonly shardStatus: string;
  /** The coin plan the scene would install for this maze (after the keys). */
  readonly coinPlan: LegacyCoinPlan;
  /** Live Pulse Gate cells (coins must keep off them). */
  readonly gateCells: readonly CensusCell[];
}

export interface PlacementCensusRow {
  readonly level: number;
  readonly vp: string;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly switches: number;
  readonly shardsAsked: number;
  readonly shardsPlaced: number;
  readonly coinsWanted: number;
  readonly coinsPlaced: number;
  readonly coinsCapped: boolean;
  /** Shards whose tile touches the conservative analysis chip (soft, not a flag). */
  readonly hudChipTouches: number;
  readonly eligible: number;
  readonly flags: readonly string[];
}

const inBoard = (maze: { width: number; height: number }, p: CensusCell): boolean => (
  Number.isInteger(p.x) && Number.isInteger(p.y) && p.x >= 0 && p.y >= 0 && p.x < maze.width && p.y < maze.height
);

/** Row-major flags of the cells reachable from `start` on `grid` by orthogonal floor steps. */
export const reachableFrom = (grid: readonly (readonly boolean[])[], start: CensusCell): Uint8Array => {
  const height = grid.length;
  const width = grid[0]?.length ?? 0;
  const seen = new Uint8Array(width * height);
  if (!grid[start.y]?.[start.x]) return seen;
  const queue = [(start.y * width) + start.x];
  seen[queue[0]!] = 1;
  for (let head = 0; head < queue.length; head += 1) {
    const cell = queue[head]!;
    const x = cell % width;
    const y = Math.floor(cell / width);
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as const) {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || !grid[ny]![nx]) continue;
      const next = (ny * width) + nx;
      if (seen[next] === 1) continue;
      seen[next] = 1;
      queue.push(next);
    }
  }
  return seen;
};

/** Pure checker: every flag for one board (see the header). Deterministic, no side effects. */
export const checkPlacementCensus = (input: PlacementCensusInput): string[] => {
  const { maze, level } = input;
  const flags = new Set<string>();
  const { width, height } = maze;
  const grid = maze.grid;
  const gates = maze.bleedGates ?? [];
  // Every Switch lit: the wrap-aware walk with every wrap open (a gated key sits in a pocket only a lit wrap reaches).
  const lit = measureBleedGateDistanceField(grid, [maze.start]);
  const unlit = reachableFrom(resolveLegacyBleedGateHiddenGrid(grid, gates), maze.start);
  const reserved = resolveLegacyGatedKeyReservedCells(maze, grid as boolean[][], gates);
  const idx = (p: CensusCell): number => (p.y * width) + p.x;
  const floor = (p: CensusCell): boolean => grid[p.y]?.[p.x] === true;

  const shardIds = new Set<number>();
  input.shards.forEach((p) => {
    if (!inBoard(maze, p)) { flags.add('shard-off-board'); return; }
    if (!floor(p)) flags.add('shard-wall');
    else if (lit[idx(p)]! < 0) flags.add('shard-unreachable');
    if (reserved.has(idx(p))) flags.add('shard-reserved');
    if (shardIds.has(idx(p))) flags.add('shard-overlap');
    shardIds.add(idx(p));
    if (isCellInHudKeepOut(maze.hudKeepOut, p.x, p.y)) flags.add('shard-hud');
  });
  if (input.shards.length < input.shardsAsked || (input.shardsAsked > 0 && input.shardStatus !== 'placed')) flags.add('shard-missing');
  if (input.shards.length > input.shardsAsked) flags.add('shard-extra');

  const plan = input.coinPlan;
  const gateIds = new Set(input.gateCells.filter((p) => inBoard(maze, p)).map(idx));
  const coinIds = new Set<number>();
  for (const coin of plan.coins) {
    if (!inBoard(maze, coin)) { flags.add('coin-off-board'); continue; }
    if (!floor(coin)) flags.add('coin-wall');
    else if (unlit[idx(coin)] !== 1) flags.add('coin-unreachable');
    if (reserved.has(idx(coin))) flags.add('coin-reserved');
    if (shardIds.has(idx(coin))) flags.add('coin-on-shard');
    if (gateIds.has(idx(coin))) flags.add('coin-on-gate');
    if (coinIds.has(idx(coin))) flags.add('coin-overlap');
    coinIds.add(idx(coin));
    if (isCellInHudKeepOut(maze.hudKeepOut, coin.x, coin.y)) flags.add('coin-hud');
  }
  for (let i = 0; i < plan.coins.length; i += 1) {
    for (let j = i + 1; j < plan.coins.length; j += 1) {
      const a = plan.coins[i]!;
      const b = plan.coins[j]!;
      if (idx(a) !== idx(b) && Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < plan.spacing) flags.add('coin-spacing');
    }
  }
  if (level < COIN_FIRST_LEVEL && plan.coins.length > 0) flags.add('coin-early');
  if (level >= COIN_FIRST_LEVEL) {
    const allowed = cappedCoinCount(level, plan.eligible);
    if (plan.coins.length < allowed) flags.add('coin-missing');
    if (plan.coins.length > allowed) flags.add('coin-over-cap');
  }
  return [...flags].sort();
};

/** Generate one board exactly as play does, install keys + coins, and check it. */
export const runPlacementCensusBoard = (level: number, viewport: ShardSweepViewport, seed: number): PlacementCensusRow => {
  const source = runLegacyMazeGenerationJob(createShippedPlayJobInput(level, viewport, seed)) as LegacyMazeSnapshot;
  const maze = applyLegacyGatedKeys(source, { mode: 'play', level, hazardLayerOn: true });
  const { result, run, gates } = installShardsLikePlay(maze, level);
  const shards = run.describe().cells;
  const coinPlan = planLegacyCoins(maze, { level, avoid: shards });
  const gateCells = gates.liveGateSpecs().map((spec) => spec.cell).filter((cell): cell is number => typeof cell === 'number')
    .map((cell) => ({ x: cell % maze.width, y: Math.floor(cell / maze.width) }));
  const shardsAsked = allocateHazardUnits(level, { saturationLevel: GEOMETRY_BUDGET_SATURATION_LEVEL }).shards;
  const hudChipTouches = shards.length > 0 ? measureShardQuality(maze, shards, viewport).shards.filter((s) => s.underHud).length : 0;
  const flags = checkPlacementCensus({ maze, level, shardsAsked, shards, shardStatus: result.status, coinPlan, gateCells });
  return {
    level,
    vp: viewport.name,
    seed,
    width: maze.width,
    height: maze.height,
    switches: maze.bleedGates?.length ?? 0,
    shardsAsked,
    shardsPlaced: shards.length,
    coinsWanted: coinCountForLevel(level),
    coinsPlaced: coinPlan.coins.length,
    coinsCapped: coinPlan.wanted > cappedCoinCount(level, coinPlan.eligible),
    eligible: coinPlan.eligible,
    hudChipTouches,
    flags
  };
};

/** The census seed for (level, index): the same one switch-viewport-census.ts uses, so boards line up across tools. */
export const placementCensusSeed = (level: number, index: number): number => shardSweepSeed(level, 0, index);

/** Table lines (plain text) for a set of rows: one per board, then a flag tally. */
export const formatPlacementCensus = (rows: readonly PlacementCensusRow[]): string[] => {
  const lines = ['level vp        seed       grid    sw shards  coins(wanted,elig) chip flags'];
  for (const r of rows) {
    lines.push([
      `L${r.level}`.padEnd(5), r.vp.padEnd(9), String(r.seed).padEnd(10), `${r.width}x${r.height}`.padEnd(7), String(r.switches).padEnd(2),
      `${r.shardsPlaced}/${r.shardsAsked}`.padEnd(6), `${r.coinsPlaced}/${r.coinsWanted}${r.coinsCapped ? 'c' : ' '},${r.eligible}`.padEnd(18), String(r.hudChipTouches).padEnd(4),
      r.flags.length === 0 ? 'ok' : r.flags.join(',')
    ].join(' '));
  }
  const tally = new Map<string, number>();
  for (const r of rows) for (const f of r.flags) tally.set(f, (tally.get(f) ?? 0) + 1);
  lines.push(`boards ${rows.length}, flagged ${rows.filter((r) => r.flags.length > 0).length}, chip-touch boards ${rows.filter((r) => r.hudChipTouches > 0).length}${tally.size > 0 ? `: ${[...tally].map(([f, n]) => `${f} ${n}`).join(', ')}` : ''}`);
  return lines;
};
