// Switch-on-a-cap census (tiles redesign 2026-12-12, Zac: "no Switch on a dead-end last tile"): on the board a player
// really gets (lib/shardPlacementSweep.ts mirrors MenuScene's play-start job, then the keys-behind-Switches cut), per
// level: how many Switches the board carries and how many sit on a drawn dead-end cap in the worst lit state (every
// Switch unlit, so every guarded wrap drawn as wall: open in-board degree <= 1).
//
//   npx vite-node --script scripts/analysis/switch-cap-census.ts -- [--from=1] [--to=300] [--step=1] [--seeds=1]
//     [--out=<file.json>]
//
// Exits 1 when any Switch sits on a cap (the generator rule `isLegacyBleedGateTileCapSafe` forbids it).
import { writeFileSync } from 'node:fs';
import { resolveLegacyBleedGateHiddenGrid } from '../../src/legacy-runtime/legacyBleedGates';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { SHARD_SWEEP_VIEWPORTS, createShippedPlayJobInput, shardSweepSeed } from './lib/shardPlacementSweep';

const arg = (name: string, fallback: string): string => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const from = Number(arg('from', '1'));
const to = Number(arg('to', '300'));
const step = Math.max(1, Number(arg('step', '1')));
const seeds = Math.max(1, Number(arg('seeds', '1')));
const out = arg('out', '');

const openDegree = (grid: readonly (readonly boolean[])[], x: number, y: number): number => (
  [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].filter(([cx, cy]) => grid[cy!]?.[cx!] === true).length
);

let boards = 0;
let switches = 0;
let onCap = 0;
const rows: Array<{ level: number; viewport: string; seed: number; switches: number; onCap: number; tiles: string[] }> = [];
for (let level = from; level <= to; level += step) {
  for (const viewport of SHARD_SWEEP_VIEWPORTS) {
    for (let index = 0; index < seeds; index += 1) {
      const seed = shardSweepSeed(level, SHARD_SWEEP_VIEWPORTS.indexOf(viewport), index);
      const source = runLegacyMazeGenerationJob(createShippedPlayJobInput(level, viewport, seed)) as LegacyMazeSnapshot;
      const maze = applyLegacyGatedKeys(source, { mode: 'play', hazardLayerOn: true, level });
      const gates = maze.bleedGates ?? [];
      const worst = resolveLegacyBleedGateHiddenGrid(maze.grid, gates);
      const capped = gates.filter((gate) => openDegree(worst, gate.x, gate.y) <= 1);
      boards += 1;
      switches += gates.length;
      onCap += capped.length;
      rows.push({ level, viewport: viewport.name, seed, switches: gates.length, onCap: capped.length, tiles: gates.map((g) => `${g.x},${g.y}`) });
    }
  }
}
const summary = { from, to, step, seeds, boards, switches, onCap, boardsWithSwitch: rows.filter((r) => r.switches > 0).length };
console.log(JSON.stringify(summary));
if (out) writeFileSync(out, JSON.stringify({ summary, rows }, null, 2));
process.exit(onCap > 0 ? 1 : 0);
