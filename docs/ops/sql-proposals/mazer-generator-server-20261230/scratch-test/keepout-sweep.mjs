// Screen-size sweep of the Daily device shape: for every screen size and every weekday of the Daily's size ladder, resolve the
// shape the REAL client would send (tests/legacy-runtime/mazerScreenShapeHelper.ts calls the scene's own resolvers) and report
// the largest HUD keep-out, plus every screen the server's bounds (MAZER_SHAPE_BOUNDS) would refuse.
// Run from the repo root: node docs/ops/sql-proposals/mazer-generator-server-20261230/scratch-test/keepout-sweep.mjs [--grid]
// Needs esbuild (a repo devDependency). `phaser` is stubbed (the HUD footprint only reads Phaser-backed layout helpers).
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const root = process.cwd().replace(/\\/g, '/');
const entry = `export { dailyShapeForScreen } from '${root}/tests/legacy-runtime/mazerScreenShapeHelper.ts';
export * from '${root}/src/legacy-runtime/mazerGeneratorReplay.ts';
export { DAILY_MODE_CONFIG, resolveMazerModeInputs } from '${root}/src/legacy-runtime/mazerGeneratorModes.ts';`;
const phaserStub = { name: 'phaser-stub', setup(b) {
  b.onResolve({ filter: /^phaser$/ }, () => ({ path: 'phaser', namespace: 'phaser-stub' }));
  b.onLoad({ filter: /.*/, namespace: 'phaser-stub' }, () => ({ contents: 'export default { Renderer: { Canvas: { SetTransform: () => true } } };', loader: 'js' }));
} };
const out = await build({ stdin: { contents: entry, resolveDir: root, loader: 'ts' }, bundle: true, write: false, platform: 'node', format: 'esm', target: 'es2022', logLevel: 'error', loader: { '.css': 'empty' }, plugins: [phaserStub] });
const file = join(mkdtempSync(join(tmpdir(), 'kosweep-')), 'b.mjs');
writeFileSync(file, out.outputFiles[0].text);
const L = await import(pathToFileURL(file).href);
const { dailyShapeForScreen, parseMazerDeviceShape, resolveMazerLevelScale, resolveMazerModeInputs, resolveMazerGeneration, mazerBoardCells, DAILY_MODE_CONFIG, MAZER_SHAPE_BOUNDS: B } = L;
const salt = 'a1b2c3d4e5f60718';
const days = ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10'];
const areaOf = (ko) => (ko ?? []).reduce((s, r) => s + r.cols * r.rows, 0);
const safeAreas = [undefined, { top: 47, bottom: 34, left: 0, right: 0 }, { top: 24, bottom: 0, left: 0, right: 0 }];
const screens = [];
const FINE = process.argv.includes('--fine');
for (let w = 200; w <= 1600; w += FINE ? 4 : 20) for (let h = 320; h <= 2400; h += FINE ? 8 : 40) screens.push({ width: w, height: h });
for (const [width, height] of [[320, 568], [320, 480], [320, 533], [240, 320], [200, 800], [360, 640], [375, 812], [390, 844], [393, 852], [412, 915], [430, 932], [280, 653], [768, 1024], [820, 1180], [1024, 1366], [1280, 720], [1366, 768], [1920, 1080], [2560, 1440], [1600, 2400]]) screens.push({ width, height });
const stats = { screens: 0, runs: 0, maxArea: 0, maxRects: 0, maxCols: 0, maxRows: 0, maxOrigin: 0, refused: 0, cellsMin: Infinity, cellsMax: 0, aspect: [9, 0], scaleShare: 9, growth: 0 };
let worst = null;
const refusedBy = {};
const refusedSizes = [];
const records = [];
const cellsAt = { min: null, max: null };
for (const base of screens) for (const safeArea of (base.width > 700 ? [undefined] : safeAreas)) {
  const screen = { ...base, safeArea };
  let refusedHere = null;
  for (const day of days) {
    const key = { day, salt, tryNo: 1 };
    const shape = dailyShapeForScreen(key, screen);
    stats.runs += 1;
    const inputs = resolveMazerModeInputs(DAILY_MODE_CONFIG, key);
    const levelScale = resolveMazerLevelScale(inputs.track);
    const ko = shape.hudKeepOut ?? [];
    const area = areaOf(ko);
    const cells = mazerBoardCells(resolveMazerGeneration(inputs, shape));
    records.push({ cells, w: screen.width, h: screen.height, safe: safeArea ? safeArea.top : 0, day, area, rects: ko.length, maxCols: Math.max(0, ...ko.map((r) => r.cols)), maxRows: Math.max(0, ...ko.map((r) => r.rows)), maxOrigin: Math.max(0, ...ko.map((r) => Math.max(r.left, r.top))) });
    if (area > stats.maxArea) { stats.maxArea = area; worst = { screen, day, ko }; }
    stats.maxRects = Math.max(stats.maxRects, ko.length);
    for (const r of ko) { stats.maxCols = Math.max(stats.maxCols, r.cols); stats.maxRows = Math.max(stats.maxRows, r.rows); stats.maxOrigin = Math.max(stats.maxOrigin, r.left, r.top); }
    stats.aspect = [Math.min(stats.aspect[0], shape.aspectRatio), Math.max(stats.aspect[1], shape.aspectRatio)];
    stats.scaleShare = Math.min(stats.scaleShare, shape.scale / levelScale);
    if (shape.gridGrowth) stats.growth = Math.max(stats.growth, shape.gridGrowth.rows, shape.gridGrowth.cols);
    const parsed = parseMazerDeviceShape(shape, levelScale);
    let why = null;
    if (cells < stats.cellsMin) cellsAt.min = { w: screen.width, h: screen.height, day, cells };
    if (cells > stats.cellsMax) cellsAt.max = { w: screen.width, h: screen.height, day, cells };
    stats.cellsMin = Math.min(stats.cellsMin, cells); stats.cellsMax = Math.max(stats.cellsMax, cells);
    if (parsed === null) why = 'shape';
    if (cells > B.cellsMax) why = (why ? why + '+' : '') + 'cellsMax'; else if (cells < B.cellsMin) why = (why ? why + '+' : '') + 'cellsMin';
    if (why) { stats.refused += 1; refusedBy[why] = (refusedBy[why] ?? 0) + 1; refusedHere ??= `${why}@${day}`; }
  }
  stats.screens += 1;
  if (refusedHere) refusedSizes.push(`${screen.width}x${screen.height}${safeArea ? '+safe' + safeArea.top : ''}:${refusedHere}`);
}
const maxOf = (rows, f) => rows.reduce((m, r) => Math.max(m, f(r)), 0);
const classes = {
  'all swept sizes': () => true,
  'real phones/tablets/desktops (w>=320, h>=480, not wider than 2x height)': (r) => r.w >= 320 && r.h >= 480 && r.w <= r.h * 2.2,
  'small real phones (w 320..400, h 480..700)': (r) => r.w >= 320 && r.w <= 400 && r.h >= 480 && r.h <= 700,
  'extreme (w<320 or h<480)': (r) => r.w < 320 || r.h < 480
};
const byClass = {};
for (const [name, pick] of Object.entries(classes)) { const rows = records.filter(pick); byClass[name] = { n: rows.length, maxArea: maxOf(rows, (r) => r.area), maxRects: maxOf(rows, (r) => r.rects), maxCols: maxOf(rows, (r) => r.maxCols), maxRows: maxOf(rows, (r) => r.maxRows), maxOrigin: maxOf(rows, (r) => r.maxOrigin), cellsMin: rows.reduce((m, r) => Math.min(m, r.cells), Infinity), cellsMax: maxOf(rows, (r) => r.cells) }; }
const top = records.slice().sort((a, b) => b.area - a.area).slice(0, 12);
console.log(JSON.stringify({ bounds: B, stats, cellsAt, byClass, top, worst, refusedBy, refusedScreens: refusedSizes.length, refusedFirst20: refusedSizes.slice(0, 20) }, null, 1));
