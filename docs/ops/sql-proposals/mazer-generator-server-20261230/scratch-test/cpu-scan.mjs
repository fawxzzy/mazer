// CPU scan of the Daily verifier under Node (wall clock; build + fingerprint compare + replay of one move). Run it ALONE on an idle
// machine, from the repo root:   node docs/ops/sql-proposals/mazer-generator-server-20261230/scratch-test/cpu-scan.mjs <forged|legit> [label]
//   forged: shapes INSIDE the bounds a forger can send, with the biggest keep-outs the bounds allow (read from MAZER_SHAPE_BOUNDS, so a
//           bound change moves the scan with it). Pass 1 times each once; the 8 slowest are timed 3 more times (worst of 3 is reported).
//   legit : the shape a real screen sends (tests/legacy-runtime/mazerScreenShapeHelper.ts) for each real screen below, every day of
//           Jan 1 to Feb 14 2027, two salts. Pass 1 times each once; the 8 slowest are timed 3 more times.
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const mode = process.argv[2] ?? 'forged';
const root = process.cwd().replace(/\\/g, '/');
const entry = `export { dailyShapeForScreen } from '${root}/tests/legacy-runtime/mazerScreenShapeHelper.ts';
export * from '${root}/src/legacy-runtime/mazerGeneratorReplay.ts';
export { DAILY_MODE_CONFIG, resolveMazerModeInputs } from '${root}/src/legacy-runtime/mazerGeneratorModes.ts';`;
const phaserStub = { name: 'phaser-stub', setup(b) {
  b.onResolve({ filter: /^phaser$/ }, () => ({ path: 'phaser', namespace: 'phaser-stub' }));
  b.onLoad({ filter: /.*/, namespace: 'phaser-stub' }, () => ({ contents: 'export default { Renderer: { Canvas: { SetTransform: () => true } } };', loader: 'js' }));
} };
const out = await build({ stdin: { contents: entry, resolveDir: root, loader: 'ts' }, bundle: true, write: false, platform: 'node', format: 'esm', target: 'es2022', logLevel: 'error', loader: { '.css': 'empty' }, plugins: [phaserStub] });
const file = join(mkdtempSync(join(tmpdir(), 'cpuscan-')), 'b.mjs');
writeFileSync(file, out.outputFiles[0].text);
const L = await import(pathToFileURL(file).href);
const { verifyMazerSubmission, buildMazerPlayableMaze, resolveMazerLevelScale, resolveMazerModeInputs, DAILY_MODE_CONFIG, parseMazerDeviceShape, mazerBoardCells, resolveMazerGeneration, dailyShapeForScreen, MAZER_SHAPE_BOUNDS: B } = L;
const R = (cols, rows, left = 0, top = 0) => ({ cols, rows, left, top });
const timeOnce = (key, shape, fingerprint) => { const t0 = performance.now(); const v = verifyMazerSubmission({ config: DAILY_MODE_CONFIG, key, shape, moves: 'R', clientFingerprint: fingerprint }); return { ms: performance.now() - t0, kind: v.kind }; };
const rows = [];
const add = (label, key, shape) => {
  const parsed = parseMazerDeviceShape(shape, resolveMazerLevelScale(resolveMazerModeInputs(DAILY_MODE_CONFIG, key).track));
  if (parsed === null) { rows.push({ label, day: key.day, salt: key.salt, refused: 'shape' }); return; }
  const cells = mazerBoardCells(resolveMazerGeneration(resolveMazerModeInputs(DAILY_MODE_CONFIG, key), parsed));
  if (cells > B.cellsMax || cells < B.cellsMin) { rows.push({ label, day: key.day, salt: key.salt, refused: 'cells ' + cells }); return; }
  const fingerprint = buildMazerPlayableMaze(DAILY_MODE_CONFIG, key, parsed).fingerprint;
  const t = timeOnce(key, parsed, fingerprint);
  rows.push({ label, day: key.day, salt: key.salt, cells, ms: Math.round(t.ms), kind: t.kind, key, shape: parsed, fingerprint });
};
if (mode === 'forged') {
  const salt = 'a1b2c3d4e5f60718';
  const c = B.keepOutCellsMax;
  const bigRows = Math.floor(B.keepOutAreaMax / c);
  const many = Array.from({ length: B.keepOutRectsMax }, (_, i) => R(Math.min(c, Math.max(1, Math.floor(B.keepOutAreaMax / B.keepOutRectsMax / 3))), 3, (i % 3) * 5, Math.floor(i / 3) * 6));
  const kos = {
    none: null,
    real80: [R(9, 4), R(9, 4, 9, 0), R(8, 1, 18, 0)],
    maxAtOrigin: [R(c, bigRows, 0, 0)],
    maxInside: [R(c, bigRows, 6, 8)],
    maxLow: [R(c, bigRows, 4, 30)],
    manyRects: many
  };
  const growths = [null, { cols: 0, rows: 6 }, { cols: 2, rows: 2 }, { cols: 4, rows: 0 }];
  for (const day of ['2027-01-04', '2027-01-07', '2027-01-10']) {
    const key = { day, salt, tryNo: 1 };
    const ls = resolveMazerLevelScale(resolveMazerModeInputs(DAILY_MODE_CONFIG, key).track);
    for (const share of [0.9, 1]) for (const aspectRatio of [0.45, 0.52, 0.75, 1, 1.6, 2.2]) for (const gridGrowth of growths) for (const [name, hudKeepOut] of Object.entries(kos)) {
      add(`${name} share${share} a${aspectRatio} g${gridGrowth ? gridGrowth.cols + 'x' + gridGrowth.rows : 'none'}`, key, { aspectRatio, fraction: 0.6, gridGrowth, hudKeepOut, scale: ls * share });
    }
  }
} else {
  const screens = [[320, 568], [320, 480], [320, 533], [360, 640], [375, 812], [390, 844], [412, 915], [280, 653], [768, 1024], [1024, 1366], [1280, 720], [1920, 1080]];
  const salts = ['0123456789abcdef', 'a1b2c3d4e5f60718'];
  for (const salt of salts) for (let d = 0; d < 45; d += 1) {
    const day = new Date(Date.parse('2027-01-01T12:00:00Z') + d * 86_400_000).toISOString().slice(0, 10);
    const key = { day, salt, tryNo: 1 };
    for (const [width, height] of screens) {
      const shape = dailyShapeForScreen(key, { width, height });
      add(`${width}x${height}`, key, shape);
    }
  }
}
const done = rows.filter((r) => r.ms !== undefined);
const refused = rows.filter((r) => r.refused);
done.sort((a, b) => b.ms - a.ms);
for (const r of done.slice(0, 8)) { r.repeats = [1, 2, 3].map(() => Math.round(timeOnce(r.key, r.shape, r.fingerprint).ms)); r.worstOf3 = Math.max(...r.repeats); }
const sorted = done.map((r) => r.ms).sort((a, b) => a - b);
const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
console.log(JSON.stringify({
  mode, label: process.argv[3] ?? '', bounds: B, timed: done.length, refused: refused.length,
  refusedSample: refused.slice(0, 6).map((r) => `${r.label} ${r.day} ${r.refused}`),
  median: pct(0.5), p90: pct(0.9), p99: pct(0.99), max: sorted[sorted.length - 1],
  over1s: sorted.filter((v) => v > 1000).length, over2s: sorted.filter((v) => v > 2000).length,
  worst8: done.slice(0, 8).map((r) => ({ label: r.label, day: r.day, salt: r.salt, cells: r.cells, firstMs: r.ms, repeats: r.repeats, worstOf3: r.worstOf3 }))
}, null, 1));
