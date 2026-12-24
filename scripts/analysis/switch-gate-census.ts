// Switch-gate census (MAZER-ECON-002 review, 2026-12-12): how many boards keep or lose their Switch gate when the HUD moves
// from the pre-coin layout (key pill under the Menu button, no coin pill: what main shipped before coins) to the coin layout
// (coin pill in the leading slot, key pill right of it, keys' corner zone top-left).
//   npx vite-node scripts/analysis/switch-gate-census.ts [--from=1] [--to=600] [--step=1] [--seeds=2] [--json=<out file>]
// Same code path the browser runs: the shipped play generation job (with its HUD keep-out), then the gated-key cut.
// A board is "Switch-gated" when the cut leaves at least one Switch (bleedGates). Phone sizes: 320x568, 390x844, 430x932.
// MAZER-GEN-035: also counts the boards of a Switch level (isBleedGateLevel) that carry no Switch on the shipped HUD, and
// writes a grid hash and the generation time of each shipped board, so two checkouts' --json files can be diffed for
// boards whose grid changed (run the same script in each checkout, then compare `grid` per key).
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createShippedPlayJobInput, shardSweepSeed } from './lib/shardPlacementSweep';
import { isBleedGateLevel } from '../../src/legacy-runtime/legacyBleedGates';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { LEGACY_HUD_ARRANGEMENT_DEFAULT, setLegacyHudArrangement } from '../../src/legacy-runtime/legacyHudArrangement';

const arg = (name: string, fallback: string): string => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const from = Number(arg('from', '1'));
const to = Number(arg('to', '600'));
const step = Number(arg('step', '1'));
const seeds = Number(arg('seeds', '2'));
const out = arg('json', '');
const VIEWPORTS = [
  { name: '320', width: 320, height: 568 },
  { name: '390', width: 390, height: 844 },
  { name: '430', width: 430, height: 932 }
];
const PRE_COIN = { keyPill: 'menu', coins: false } as const;

const generate = (level: number, vp: (typeof VIEWPORTS)[number], seed: number): { gated: boolean; grid: string; ms: number } => {
  const startedAt = performance.now();
  const source = runLegacyMazeGenerationJob(createShippedPlayJobInput(level, vp, seed)) as LegacyMazeSnapshot;
  const ms = Math.round(performance.now() - startedAt);
  const cut = applyLegacyGatedKeys(source, { mode: 'play', level, hazardLayerOn: true });
  const cells = source.grid.map((row) => row.map((open) => (open ? '1' : '0')).join('')).join('/');
  const grid = createHash('sha1').update(`${source.width}x${source.height}:${source.start.x},${source.start.y}>${source.goal.x},${source.goal.y}:${cells}`).digest('hex').slice(0, 16);
  return { gated: (cut.bleedGates?.length ?? 0) > 0, grid, ms };
};

interface Row { level: number; vp: string; seed: number; switchLevel: boolean; before: boolean; after: boolean; grid: string; ms: number }
const rows: Row[] = [];
for (let level = from; level <= to; level += step) {
  for (const vp of VIEWPORTS) {
    for (let k = 0; k < seeds; k += 1) {
      const seed = shardSweepSeed(level, 0, k);
      setLegacyHudArrangement(PRE_COIN);
      const before = generate(level, vp, seed).gated;
      setLegacyHudArrangement(LEGACY_HUD_ARRANGEMENT_DEFAULT);
      const after = generate(level, vp, seed);
      rows.push({ level, vp: vp.name, seed, switchLevel: isBleedGateLevel(level), before, after: after.gated, grid: after.grid, ms: after.ms });
    }
  }
}
const lost = rows.filter((r) => r.before && !r.after);
const gained = rows.filter((r) => !r.before && r.after);
const switchBoards = rows.filter((r) => r.switchLevel);
const ungated = switchBoards.filter((r) => !r.after);
const summary = {
  boards: rows.length,
  gatedBefore: rows.filter((r) => r.before).length,
  gatedAfter: rows.filter((r) => r.after).length,
  lost: lost.length,
  gained: gained.length,
  lostLevels: [...new Set(lost.map((r) => r.level))].sort((a, b) => a - b),
  lostAtOrBelow100: lost.filter((r) => r.level <= 100).map((r) => `L${r.level}@${r.vp}#${r.seed}`),
  gainedLevels: [...new Set(gained.map((r) => r.level))].sort((a, b) => a - b),
  switchLevelBoards: switchBoards.length,
  switchLevelUngated: ungated.length,
  switchLevelUngatedList: ungated.map((r) => `L${r.level}@${r.vp}#${r.seed}`),
  byViewport: VIEWPORTS.map((vp) => ({
    vp: vp.name,
    gatedBefore: rows.filter((r) => r.vp === vp.name && r.before).length,
    gatedAfter: rows.filter((r) => r.vp === vp.name && r.after).length,
    lost: lost.filter((r) => r.vp === vp.name).length,
    gained: gained.filter((r) => r.vp === vp.name).length,
    switchLevelUngated: ungated.filter((r) => r.vp === vp.name).length
  }))
};
if (out) writeFileSync(out, JSON.stringify({ summary, rows }, null, 1));
console.log(JSON.stringify(summary, null, 1));
