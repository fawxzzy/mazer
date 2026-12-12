// Switch-gate census (MAZER-ECON-002 review, 2026-12-12): how many boards keep or lose their Switch gate when the HUD moves
// from the pre-coin layout (key pill under the Menu button, no coin pill: what main shipped before coins) to the coin layout
// (coin pill in the leading slot, key pill right of it, keys' corner zone top-left).
//   npx vite-node scripts/analysis/switch-gate-census.ts [--from=1] [--to=600] [--seeds=2] [--json=<out file>]
// Same code path the browser runs: the shipped play generation job (with its HUD keep-out), then the gated-key cut.
// A board is "Switch-gated" when the cut leaves at least one Switch (bleedGates). Phone sizes: 320x568, 390x844, 430x932.
import { writeFileSync } from 'node:fs';
import { createShippedPlayJobInput, shardSweepSeed } from './lib/shardPlacementSweep';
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
const seeds = Number(arg('seeds', '2'));
const out = arg('json', '');
const VIEWPORTS = [
  { name: '320', width: 320, height: 568 },
  { name: '390', width: 390, height: 844 },
  { name: '430', width: 430, height: 932 }
];
const PRE_COIN = { keyPill: 'menu', coins: false } as const;

const gatedOn = (level: number, vp: (typeof VIEWPORTS)[number], seed: number): boolean => {
  const source = runLegacyMazeGenerationJob(createShippedPlayJobInput(level, vp, seed)) as LegacyMazeSnapshot;
  const cut = applyLegacyGatedKeys(source, { mode: 'play', level, hazardLayerOn: true });
  return (cut.bleedGates?.length ?? 0) > 0;
};

interface Row { level: number; vp: string; seed: number; before: boolean; after: boolean }
const rows: Row[] = [];
for (let level = from; level <= to; level += 1) {
  for (const vp of VIEWPORTS) {
    for (let k = 0; k < seeds; k += 1) {
      const seed = shardSweepSeed(level, 0, k);
      setLegacyHudArrangement(PRE_COIN);
      const before = gatedOn(level, vp, seed);
      setLegacyHudArrangement(LEGACY_HUD_ARRANGEMENT_DEFAULT);
      const after = gatedOn(level, vp, seed);
      rows.push({ level, vp: vp.name, seed, before, after });
    }
  }
}
const lost = rows.filter((r) => r.before && !r.after);
const gained = rows.filter((r) => !r.before && r.after);
const summary = {
  boards: rows.length,
  gatedBefore: rows.filter((r) => r.before).length,
  gatedAfter: rows.filter((r) => r.after).length,
  lost: lost.length,
  gained: gained.length,
  lostLevels: [...new Set(lost.map((r) => r.level))].sort((a, b) => a - b),
  lostAtOrBelow100: lost.filter((r) => r.level <= 100).map((r) => `L${r.level}@${r.vp}#${r.seed}`),
  gainedLevels: [...new Set(gained.map((r) => r.level))].sort((a, b) => a - b),
  byViewport: VIEWPORTS.map((vp) => ({
    vp: vp.name,
    gatedBefore: rows.filter((r) => r.vp === vp.name && r.before).length,
    gatedAfter: rows.filter((r) => r.vp === vp.name && r.after).length,
    lost: lost.filter((r) => r.vp === vp.name).length,
    gained: gained.filter((r) => r.vp === vp.name).length
  }))
};
if (out) writeFileSync(out, JSON.stringify({ summary, rows }, null, 1));
console.log(JSON.stringify(summary, null, 1));
