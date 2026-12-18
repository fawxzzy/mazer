// Shard + coin placement census over levels x the nine census viewports (2026-12-18). Same code path the browser runs
// (shipped play job, gated-key cut, shard run, coin plan); prints one row per board and a flag tally; exits 1 when a board
// is flagged. See scripts/analysis/lib/placementCensus.ts for the flag list.
//   npx vite-node scripts/analysis/placement-census.ts [--levels=2,5,13,22,30,60,100,150,200] [--from=N --to=M --step=S]
//     [--seeds=1] [--vps=all|phones] [--only-flagged] [--json=<out>]
import { writeFileSync } from 'node:fs';
import {
  PLACEMENT_CENSUS_VIEWPORTS,
  formatPlacementCensus,
  placementCensusSeed,
  runPlacementCensusBoard,
  type PlacementCensusRow
} from './lib/placementCensus';

const arg = (name: string, fallback: string): string => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const levels = arg('from', '') !== ''
  ? Array.from({ length: Math.floor((Number(arg('to', arg('from', '1'))) - Number(arg('from', '1'))) / Math.max(1, Number(arg('step', '1')))) + 1 }, (_, i) => Number(arg('from', '1')) + (i * Math.max(1, Number(arg('step', '1')))))
  : arg('levels', '2,5,13,22,30,60,100,150,200').split(',').filter(Boolean).map(Number);
const seeds = Number(arg('seeds', '1'));
const viewports = arg('vps', 'all') === 'phones' ? PLACEMENT_CENSUS_VIEWPORTS.slice(0, 3) : PLACEMENT_CENSUS_VIEWPORTS;
const onlyFlagged = process.argv.includes('--only-flagged');
const out = arg('json', '');

const rows: PlacementCensusRow[] = [];
for (const level of levels) {
  for (const vp of viewports) {
    for (let k = 0; k < seeds; k += 1) rows.push(runPlacementCensusBoard(level, vp, placementCensusSeed(level, k)));
  }
}
const shown = onlyFlagged ? rows.filter((r) => r.flags.length > 0) : rows;
for (const line of formatPlacementCensus(shown)) console.log(line);
if (onlyFlagged) console.log(`(all ${rows.length} boards checked; flagged only shown)`);
if (out) writeFileSync(out, JSON.stringify(rows, null, 1));
if (rows.some((r) => r.flags.length > 0)) process.exitCode = 1;
