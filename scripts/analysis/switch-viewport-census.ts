// Switch-guarantee viewport census (MAZER-GEN-037, 2026-12-18): does a Switch level (isBleedGateLevel) carry its Switch on
// EVERY viewport, not only the three phone widths? Same code path the browser runs: the shipped play generation job (HUD
// keep-out), then the gated-key cut. Writes a grid hash per board so two checkouts' --json files can be diffed
// (a board that already carries a Switch must keep its grid byte for byte).
//   npx vite-node scripts/analysis/switch-viewport-census.ts [--from=20] [--to=200] [--seeds=2] [--vps=all|phones] [--json=<out>]
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createShippedPlayJobInput, shardSweepSeed } from './lib/shardPlacementSweep';
import { isBleedGateLevel } from '../../src/legacy-runtime/legacyBleedGates';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { collectOneTileStubs } from '../../src/legacy-runtime/legacyMazeStubs';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';

const arg = (name: string, fallback: string): string => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const from = Number(arg('from', '20'));
const to = Number(arg('to', '200'));
const seeds = Number(arg('seeds', '2'));
const out = arg('json', '');
export const CENSUS_VIEWPORTS = [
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
const VIEWPORTS = arg('vps', 'all') === 'phones' ? CENSUS_VIEWPORTS.slice(0, 3) : CENSUS_VIEWPORTS;

interface Row { level: number; vp: string; seed: number; gated: boolean; grid: string; ms: number; distance: number; stubs: number }
const rows: Row[] = [];
for (let level = from; level <= to; level += 1) {
  if (!isBleedGateLevel(level)) { continue; }
  for (const vp of VIEWPORTS) {
    for (let k = 0; k < seeds; k += 1) {
      const seed = shardSweepSeed(level, 0, k);
      const startedAt = performance.now();
      const source = runLegacyMazeGenerationJob(createShippedPlayJobInput(level, vp, seed)) as LegacyMazeSnapshot;
      const ms = Math.round(performance.now() - startedAt);
      const cut = applyLegacyGatedKeys(source, { mode: 'play', level, hazardLayerOn: true });
      const cells = source.grid.map((row) => row.map((open) => (open ? '1' : '0')).join('')).join('/');
      const grid = createHash('sha1').update(`${source.width}x${source.height}:${source.start.x},${source.start.y}>${source.goal.x},${source.goal.y}:${cells}`).digest('hex').slice(0, 16);
      const distance = source.generation?.selection?.selectedDistance ?? 0; // > 0: a Switch fallback off its felt window
      rows.push({ level, vp: vp.name, seed, gated: (cut.bleedGates?.length ?? 0) > 0, grid, ms, distance, stubs: collectOneTileStubs(source).length });
    }
  }
}
const ungated = rows.filter((r) => !r.gated);
const summary = {
  boards: rows.length,
  levels: [...new Set(rows.map((r) => r.level))].length,
  ungated: ungated.length,
  ungatedList: ungated.map((r) => `L${r.level}@${r.vp}#${r.seed}`),
  ungatedLevels: [...new Set(ungated.map((r) => r.level))],
  byViewport: VIEWPORTS.map((vp) => ({ vp: vp.name, boards: rows.filter((r) => r.vp === vp.name).length, ungated: ungated.filter((r) => r.vp === vp.name).length })),
  slowestMs: Math.max(0, ...rows.map((r) => r.ms)),
  offWindow: rows.filter((r) => r.distance > 0).length,
  maxDistance: Math.max(0, ...rows.map((r) => r.distance)),
  // MAZER-GEN-037: a one-tile stub on any board (the fallbacks used to keep the endpoint nub the tuner could not clear)
  stubBoards: rows.filter((r) => r.stubs > 0).length,
  stubList: rows.filter((r) => r.stubs > 0).map((r) => `L${r.level}@${r.vp}#${r.seed}`)
};
if (out) { writeFileSync(out, JSON.stringify({ summary, rows }, null, 1)); }
console.log(JSON.stringify(summary, null, 1));
