// Real coin counts (the shipped Scarce curve) on real generated play boards (MAZER-ECON-002).
//   npx vite-node scripts/analysis/coin-count-census.ts [--boards=8] [--json]
// Same code path the browser runs: the shipped play generation job, the gated-key cut, the shard run (keys), then planLegacyCoins.
import { SHARD_SWEEP_VIEWPORTS, createShippedPlayJobInput, installShardsLikePlay, shardSweepSeed } from './lib/shardPlacementSweep';
import { coinCountForLevel, planLegacyCoins } from '../../src/legacy-runtime/legacyCoinPlan';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';

const arg = (name: string, fallback: string): string => {
  const hit = process.argv.find((v) => v.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const boards = Number(arg('boards', '8'));
const LEVELS = [2, 5, 13, 30, 60, 100, 200, 999];
const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? 0; };

const rows: Record<string, unknown>[] = [];
for (const viewport of SHARD_SWEEP_VIEWPORTS) {
  for (const level of LEVELS) {
    const eligible: number[] = [];
    const placed: number[] = [];
    const spacing: number[] = [];
    for (let k = 0; k < boards; k += 1) {
      const source = runLegacyMazeGenerationJob(createShippedPlayJobInput(level, viewport, shardSweepSeed(level, 0, k))) as LegacyMazeSnapshot;
      const maze = applyLegacyGatedKeys(source, { mode: 'play', level, hazardLayerOn: true });
      const keys = installShardsLikePlay(maze, level).run.describe().cells;
      const plan = planLegacyCoins(maze, { level, avoid: keys });
      placed.push(plan.coins.length);
      spacing.push(plan.spacing);
      eligible.push(plan.eligible);
    }
    rows.push({
      viewport: viewport.name,
      level,
      eligibleMedian: median(eligible),
      eligibleMin: Math.min(...eligible),
      asked: coinCountForLevel(level),
      placed: `${Math.min(...placed)}-${median(placed)}-${Math.max(...placed)}`,
      minSpacing: Math.min(...spacing)
    });
  }
}
if (process.argv.includes('--json')) console.log(JSON.stringify(rows, null, 1));
else console.table(rows);
