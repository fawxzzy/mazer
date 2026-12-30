// Times the server's work for one Daily finish under Node (NOT Deno): build the maze from (day, salt, shape), compare the
// fingerprint, replay the moves. Run from the repo root:  node docs/ops/sql-proposals/mazer-generator-server-20261230/scratch-test/timing.mjs
// Rows: one real finish per weekday on each device shape (Option A), then the WORST in-bounds shapes (largest board the bounds
// allow) with a one-move list; the cap is MAZER_SHAPE_BOUNDS.cellsMax (the build dominates; the replay of a real route is a few ms). Milliseconds, wall clock, one run.
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd().split('\\').join('/');
const entry = `
import { DEVICE_SHAPE_NAMES, clientFinishFor, deviceShapeFor, weekDays } from '${root}/tests/legacy-runtime/mazerFinishHelper.ts';
import { MAZER_SHAPE_BOUNDS, mazerBoardCells, resolveMazerGeneration, resolveMazerLevelScale, verifyMazerSubmission, buildMazerPlayableMaze } from '${root}/src/legacy-runtime/mazerGeneratorReplay.ts';
import { DAILY_MODE_CONFIG, resolveMazerModeInputs } from '${root}/src/legacy-runtime/mazerGeneratorModes.ts';
const salt = '0123456789abcdef';
const rows = [];
for (const name of DEVICE_SHAPE_NAMES) {
  for (const day of weekDays('2026-12-21')) {
    const key = { day, salt, tryNo: 1 };
    const f = clientFinishFor(key, deviceShapeFor(key, name));
    const t0 = performance.now();
    const v = verifyMazerSubmission({ clientFingerprint: f.body.fingerprint, config: DAILY_MODE_CONFIG, key, moves: f.moves, shape: f.body.shape });
    rows.push({ shape: name, day, size: f.body.width + 'x' + f.body.height, moves: f.moves.length, verdict: v.kind, ms: Math.round(performance.now() - t0) });
  }
}
for (const day of weekDays('2026-12-21')) {
  const key = { day, salt, tryNo: 1 };
  const inputs = resolveMazerModeInputs(DAILY_MODE_CONFIG, key);
  const levelScale = resolveMazerLevelScale(inputs.track);
  // The biggest board the server still builds: the largest growth whose cell count is within MAZER_SHAPE_BOUNDS.cellsMax.
  for (const [label, aspectRatio] of [['worst-tall', MAZER_SHAPE_BOUNDS.aspectMin], ['worst-wide', MAZER_SHAPE_BOUNDS.aspectMax], ['worst-square', 1]]) {
    const at = (growth) => ({ aspectRatio, fraction: 1, gridGrowth: { cols: growth, rows: growth }, hudKeepOut: null, scale: levelScale });
    let growth = 0;
    while (growth + 2 <= MAZER_SHAPE_BOUNDS.growthMax && mazerBoardCells(resolveMazerGeneration(inputs, at(growth + 2))) <= MAZER_SHAPE_BOUNDS.cellsMax) growth += 2;
    const shape = at(growth);
    const t0 = performance.now();
    const play = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key, shape);
    verifyMazerSubmission({ clientFingerprint: play.fingerprint, config: DAILY_MODE_CONFIG, key, moves: 'R', shape });
    rows.push({ shape: label, day, size: play.maze.width + 'x' + play.maze.height, ms: Math.round(performance.now() - t0) });
  }
}
console.log(JSON.stringify(rows));
`;
const out = await build({ stdin: { contents: entry, resolveDir: root, loader: 'ts' }, bundle: true, write: false, platform: 'node', format: 'esm', target: 'es2022', logLevel: 'error' });
const file = join(mkdtempSync(join(tmpdir(), 'daily-timing-')), 'timing-bundle.mjs');
writeFileSync(file, out.outputFiles[0].text);
await import(pathToFileURL(file).href);
