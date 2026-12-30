// Timing scan of the Daily verifier over in-bounds device shapes (the CPU a forged shape can ask for).
// Run alone, from the repo root: node docs/ops/sql-proposals/mazer-generator-server-20261230/scratch-test/scan.mjs <label>
// Needs esbuild (a repo devDependency). Prints, per keep-out size and board-cell bucket, n / worst / median ms (min of 2 runs).
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const root = process.cwd().replace(/[^/a-zA-Z0-9:_ .-]/g, '/');
const entry = `export * from '${root}/src/legacy-runtime/mazerGeneratorReplay.ts';
export { DAILY_MODE_CONFIG, resolveMazerModeInputs } from '${root}/src/legacy-runtime/mazerGeneratorModes.ts';`;
const out = await build({ stdin: { contents: entry, resolveDir: root, loader: 'ts' }, bundle: true, write: false, platform: 'node', format: 'esm', target: 'es2022', logLevel: 'error' });
const file = join(mkdtempSync(join(tmpdir(), 'scan3-')), 'b.mjs');
writeFileSync(file, out.outputFiles[0].text);
const L = await import(pathToFileURL(file).href);
const { verifyMazerSubmission, resolveMazerLevelScale, resolveMazerModeInputs, DAILY_MODE_CONFIG, parseMazerDeviceShape, mazerBoardCells, resolveMazerGeneration } = L;
const salt = 'a1b2c3d4e5f60718';
const days = ['2027-01-04','2027-01-07','2027-01-10'];
const R = (c, r, l = 0, t = 0) => ({ cols: c, rows: r, left: l, top: t });
const kos = { none: null, real22: [R(5,2), R(6,2,14)], a100: [R(10,4), R(10,4,0,4), R(4,5,0,8)] };
const growths = [null, { cols: 0, rows: 6 }, { cols: 2, rows: 2 }];
const res = {};
for (const day of days) {
  const key = { day, salt, tryNo: 1 };
  const inputs = resolveMazerModeInputs(DAILY_MODE_CONFIG, key);
  const ls = resolveMazerLevelScale(inputs.track);
  for (const share of [0.9, 0.95, 1]) for (const a of [0.45, 0.52, 0.75, 1, 1.6, 2.2]) for (const g of growths) for (const [name, k] of Object.entries(kos)) {
    const shape = { aspectRatio: a, fraction: 0.6, gridGrowth: g, hudKeepOut: k, scale: ls * share };
    if (parseMazerDeviceShape(shape, ls) === null) continue;
    const cells = mazerBoardCells(resolveMazerGeneration(inputs, parseMazerDeviceShape(shape, ls)));
    if (cells > L.MAZER_SHAPE_BOUNDS.cellsMax || cells < L.MAZER_SHAPE_BOUNDS.cellsMin) continue;
    let best = Infinity;
    for (let i = 0; i < 2; i++) { const t0 = performance.now(); verifyMazerSubmission({ config: DAILY_MODE_CONFIG, key, shape, moves: 'R', clientFingerprint: '0'.repeat(32) }); best = Math.min(best, performance.now() - t0); }
    (res[name] ??= []).push({ ms: Math.round(best), cells, share, a, g: g ? g.cols + 'x' + g.rows : null, day });
  }
}
for (const [n, arr] of Object.entries(res)) { for (const [lo,hi] of [[0,800],[800,900],[900,1000],[1000,1100],[1100,1300],[1300,9999]]) { const b=arr.filter(r=>r.cells>=lo&&r.cells<hi); if(b.length) console.log(n,lo+"-"+hi,"n",b.length,"worst",Math.max(...b.map(r=>r.ms)),"median",b.map(r=>r.ms).sort((x,y)=>x-y)[Math.floor(b.length/2)]); } arr.sort((x, y) => y.ms - x.ms); const med = arr[Math.floor(arr.length / 2)].ms; console.log(n, 'n', arr.length, 'median', med, 'worst', JSON.stringify(arr[0]), '>1000', arr.filter(r => r.ms > 1000).length); }
