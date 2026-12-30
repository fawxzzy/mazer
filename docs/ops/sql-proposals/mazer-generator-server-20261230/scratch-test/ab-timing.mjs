// Paired timing: the same fixed cases timed round-robin in ONE process (so machine load hits every case alike), min and median of N.
// Run from the repo root:  node docs/ops/sql-proposals/mazer-generator-server-20261230/scratch-test/ab-timing.mjs [reps=7]
// Cases: legit finishes (real screens) and the slowest forged shapes found by cpu-scan.mjs under the OLD (area 60) and NEW (area 256) keep-out caps.
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const reps = Number(process.argv[2] ?? 7);
const root = process.cwd().replaceAll(String.fromCharCode(92), '/');
const entry = `export { dailyShapeForScreen } from '${root}/tests/legacy-runtime/mazerScreenShapeHelper.ts';
export * from '${root}/src/legacy-runtime/mazerGeneratorReplay.ts';
export { DAILY_MODE_CONFIG, resolveMazerModeInputs } from '${root}/src/legacy-runtime/mazerGeneratorModes.ts';`;
const phaserStub = { name: 'phaser-stub', setup(b) {
  b.onResolve({ filter: /^phaser$/ }, () => ({ path: 'phaser', namespace: 'phaser-stub' }));
  b.onLoad({ filter: /.*/, namespace: 'phaser-stub' }, () => ({ contents: 'export default { Renderer: { Canvas: { SetTransform: () => true } } };', loader: 'js' }));
} };
const out = await build({ stdin: { contents: entry, resolveDir: root, loader: 'ts' }, bundle: true, write: false, platform: 'node', format: 'esm', target: 'es2022', logLevel: 'error', loader: { '.css': 'empty' }, plugins: [phaserStub] });
const file = join(mkdtempSync(join(tmpdir(), 'abt-')), 'b.mjs');
writeFileSync(file, out.outputFiles[0].text);
const L = await import(pathToFileURL(file).href);
const { verifyMazerSubmission, buildMazerPlayableMaze, resolveMazerLevelScale, resolveMazerModeInputs, DAILY_MODE_CONFIG, parseMazerDeviceShape, dailyShapeForScreen } = L;
const R = (cols, rows, left = 0, top = 0) => ({ cols, rows, left, top });
const cases = [];
const S1 = '0123456789abcdef', S2 = 'a1b2c3d4e5f60718';
const legit = (w, h, day, salt) => { const key = { day, salt, tryNo: 1 }; cases.push({ name: `legit ${w}x${h} ${day} ${salt.slice(0, 4)}`, key, shape: dailyShapeForScreen(key, { width: w, height: h }) }); };
legit(320, 568, '2027-02-04', S1); legit(280, 653, '2027-02-11', S1); legit(412, 915, '2027-01-16', S2); legit(390, 844, '2027-01-16', S2); legit(320, 568, '2027-01-03', S1); legit(320, 480, '2027-01-18', S2);
const forged = (name, day, share, aspectRatio, gridGrowth, hudKeepOut) => { const key = { day, salt: S2, tryNo: 1 }; const ls = resolveMazerLevelScale(resolveMazerModeInputs(DAILY_MODE_CONFIG, key).track); cases.push({ name, key, shape: { aspectRatio, fraction: 0.6, gridGrowth, hudKeepOut, scale: ls * share } }); };
forged('forged OLD-cap worst: 12x5 at origin, a0.75 g2x2 01-10', '2027-01-10', 0.9, 0.75, { cols: 2, rows: 2 }, [R(12, 5)]);
forged('forged OLD-cap: 12x5 at origin, a0.45 g4x0 01-04', '2027-01-04', 0.9, 0.45, { cols: 4, rows: 0 }, [R(12, 5)]);
forged('forged NEW-cap worst: 6 rects 14x3, a1.6 g4x0 01-07', '2027-01-07', 0.9, 1.6, { cols: 4, rows: 0 }, Array.from({ length: 6 }, (_, i) => R(14, 3, (i % 3) * 5, Math.floor(i / 3) * 6)));
forged('forged NEW-cap: 18x14 low, a0.45 none 01-10', '2027-01-10', 0.9, 0.45, null, [R(18, 14, 4, 30)]);
forged('forged NEW-cap: 18x14 inside, a1.6 g4x0 01-07', '2027-01-07', 0.9, 1.6, { cols: 4, rows: 0 }, [R(18, 14, 6, 8)]);
for (const c of cases) {
  c.parsed = parseMazerDeviceShape(c.shape, resolveMazerLevelScale(resolveMazerModeInputs(DAILY_MODE_CONFIG, c.key).track));
  c.fp = c.parsed ? buildMazerPlayableMaze(DAILY_MODE_CONFIG, c.key, c.parsed).fingerprint : null; c.ms = [];
}
for (let r = 0; r < reps; r += 1) for (const c of cases) { if (!c.parsed) continue; const t0 = performance.now(); verifyMazerSubmission({ config: DAILY_MODE_CONFIG, key: c.key, shape: c.parsed, moves: 'R', clientFingerprint: c.fp }); c.ms.push(Math.round(performance.now() - t0)); }
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
for (const c of cases) console.log(`${c.name.padEnd(62)} ${c.parsed ? `min ${Math.min(...c.ms)}  median ${med(c.ms)}  max ${Math.max(...c.ms)} ms` : 'REFUSED by parseMazerDeviceShape'}`);
const dumpAt = process.argv.indexOf('--dump');
if (dumpAt > 0) writeFileSync(process.argv[dumpAt + 1], JSON.stringify(cases.filter((c) => c.parsed).map((c) => ({ name: c.name, key: c.key, shape: c.parsed, fp: c.fp }))));
