// Key-slot census over many boards: where the key slot beside the end tile lands on the nine census viewports, and what it covers.
//   npx vite-node --script scripts/analysis/key-slot-census.ts -- [--from=2] [--to=300] [--step=7] [--seeds=2] [--assert]
// `--assert` exits 1 when any board has a hard flag (keySlotCensus.ts: slot-off-screen, slot-header, slot-over-star).
import { PLACEMENT_CENSUS_VIEWPORTS, placementCensusSeed } from './lib/placementCensus';
import { runKeySlotCensusBoard, type KeySlotCensusRow } from './lib/keySlotCensus';

const arg = (name: string, fallback: number): number => {
  const hit = process.argv.find((value) => value.startsWith(`--${name}=`));
  return hit ? Number(hit.slice(name.length + 3)) : fallback;
};
const from = arg('from', 2);
const to = arg('to', 300);
const step = Math.max(1, arg('step', 7));
const seeds = Math.max(1, arg('seeds', 2));

const rows: KeySlotCensusRow[] = [];
for (let level = from; level <= to; level += step) {
  for (const viewport of PLACEMENT_CENSUS_VIEWPORTS) {
    for (let index = 0; index < seeds; index += 1) {
      const row = runKeySlotCensusBoard(level, viewport, placementCensusSeed(level, index));
      if (row !== null) rows.push(row);
    }
  }
}
const count = (pick: (r: KeySlotCensusRow) => boolean): number => rows.filter(pick).length;
const pct = (n: number): string => `${n} (${((100 * n) / Math.max(1, rows.length)).toFixed(1)}%)`;
console.log(`boards ${rows.length} (levels ${from}..${to} step ${step}, ${seeds} seeds, ${PLACEMENT_CENSUS_VIEWPORTS.length} viewports)`);
console.log(`below the star:        ${pct(count((r) => !r.above))}`);
console.log(`in the header row:     ${pct(count((r) => r.inHeaderBand))}`);
console.log(`over the start cell:   ${pct(count((r) => r.overStart))}`);
console.log(`over an unspent key:   ${pct(count((r) => r.overKeys > 0))}`);
console.log(`over a coin:           ${pct(count((r) => r.overCoins > 0))}`);
for (const vp of PLACEMENT_CENSUS_VIEWPORTS) {
  const mine = rows.filter((r) => r.vp === vp.name);
  console.log(`  ${vp.name.padEnd(10)} boards ${String(mine.length).padStart(4)}  below ${String(mine.filter((r) => !r.above).length).padStart(3)}  header-row ${String(mine.filter((r) => r.inHeaderBand).length).padStart(3)}  start ${String(mine.filter((r) => r.overStart).length).padStart(3)}  key ${String(mine.filter((r) => r.overKeys > 0).length).padStart(3)}  coin ${String(mine.filter((r) => r.overCoins > 0).length).padStart(3)}  min tile ${Math.min(...mine.map((r) => r.tilePx)).toFixed(1)}px`);
}
const bad = rows.filter((r) => r.flags.length > 0);
console.log(`hard flags: ${bad.length}`);
for (const r of bad.slice(0, 40)) console.log(`  ${r.vp} L${r.level} seed ${r.seed}: ${r.flags.join(',')}`);
if (process.argv.includes('--assert') && bad.length > 0) process.exit(1);
