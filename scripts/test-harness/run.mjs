/**
 * Mazer test harness runner (emulation harness playthrough script). See docs/ops/MAZER-TEST-HARNESS.md.
 *
 *   node scripts/test-harness/run.mjs [--preset default|all|<id>[,<id>]] [--scenario all|<id>[,<id>]] [--out <dir>]
 *                                      [--url <dev server url>] [--list] [--no-shots]
 *
 * For every preset x scenario: opens `/?testmode=<scenario>` on the DEV server (the mock server, fake session and frozen
 * clock come from src/testHarness/), performs the scenario's drive steps, saves one screenshot per step, and checks:
 * console errors, uncaught page errors, failed requests, any call that tried to reach the real Supabase host
 * (`__MAZER_TEST__.blocked`), horizontal overflow, key elements outside the viewport, and layout shift (CLS).
 * A step the runner cannot perform is a SKIP with its reason, never a pass. Never waits for networkidle. Headless.
 * Writes report.json + report.md + PNGs under --out (default tmp/test-harness/<stamp>). Exit 1 on any FAIL.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { DEFAULT_PRESET_IDS, PRESETS, PRESET_CATEGORIES, findPreset } from './presets.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLS_BUDGET = 0.25;
/** Console noise that is not an app failure (Phaser probes WebGL and drops the probe context on purpose). */
const CONSOLE_ALLOW = [/CONTEXT_LOST_WEBGL/i, /loseContext/i, /GPU stall due to ReadPixels/i, /GL Driver Message/i, /was preloaded using link preload but not used/i];
const MS = { settle: 1200, step: 600 };

const parseArgs = (argv) => {
  const o = { preset: 'default', scenario: 'all', out: null, url: null, list: false, shots: true };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--preset') o.preset = argv[++i];
    else if (a === '--scenario') o.scenario = argv[++i];
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--url') o.url = argv[++i];
    else if (a === '--list') o.list = true;
    else if (a === '--no-shots') o.shots = false;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return o;
};

const freePort = () => new Promise((res, rej) => {
  const s = createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
  s.on('error', rej);
});

const startVite = async () => {
  const port = await freePort();
  const child = spawn(process.execPath, [join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i += 1) {
    try { const r = await fetch(url); if (r.ok) return { url, stop: () => child.kill() }; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill();
  throw new Error('vite did not start in 60 s');
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ensureDir = (d) => { mkdirSync(d, { recursive: true }); return d; };

/** In-page: layout-shift accumulator (buffered), installed before any app script. */
const CLS_INIT = `(() => { window.__clsTotal = 0; window.__clsMax = 0;
  try { new PerformanceObserver((list) => { for (const e of list.getEntries()) { if (!e.hadRecentInput) { window.__clsTotal += e.value; window.__clsMax = Math.max(window.__clsMax, e.value); } } }).observe({ type: 'layout-shift', buffered: true }); } catch (e) { window.__clsUnsupported = true; } })();`;
const STANDALONE_INIT = `(() => { Object.defineProperty(window.navigator, 'standalone', { configurable: true, get: () => true });
  const orig = window.matchMedia.bind(window);
  window.matchMedia = (q) => (q === '(display-mode: standalone)' ? new Proxy(orig(q), { get(v, k) { if (k === 'matches') return true; const e = Reflect.get(v, k, v); return typeof e === 'function' ? e.bind(v) : e; } }) : orig(q)); })();`;
const inset = (i) => `(() => { const r = document.documentElement; if (!r) return; if (!r) return; r.style.setProperty('--test-safe-top', '${i.top}px'); r.style.setProperty('--test-safe-bottom', '${i.bottom}px'); })();`;

const KEY_SELECTORS = ['[data-mode-select-play]', '[data-mode-select-back]', '.mazer-daily-lab', '[data-daily-action]', '[data-daily-move]'];

/** In-page measurement after a step: overflow and key element rectangles outside the viewport. */
const measure = (page) => page.evaluate((selectors) => {
  const vw = window.innerWidth; const vh = window.innerHeight; const out = [];
  for (const sel of selectors) {
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      const scrolls = (() => { for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) { const oy = getComputedStyle(n).overflowY; if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1) return true; } return false; })();
      // Sideways overflow is always a fault; below/above the fold is fine only inside a scrollable layer.
      const outside = r.left < -1 || r.right > vw + 1 || (!scrolls && (r.top < -1 || r.bottom > vh + 1));
      out.push({ selector: sel, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), outside });
    }
  }
  const de = document.documentElement;
  return { vw, vh, overflowX: de.scrollWidth > vw + 1, boxes: out, cls: window.__clsTotal ?? 0 };
}, KEY_SELECTORS);

/** Drive steps. Each returns { shots: [label...], skip?: reason }. `h` = { page, ctx }. */
const waitFor = async (page, selector, timeout = 8000) => { await page.waitForSelector(selector, { state: 'attached', timeout }); };
const clickSel = async (page, selector) => { await page.locator(selector).first().click({ timeout: 6000 }); };

const openModeSelect = async (page) => {
  if (await page.locator('[data-mode-select-play]').count() > 0) return;
  // The menu is a Phaser canvas that renders slowly at DPR 3 in headless: retry the start tap (button, then Enter) until the selector mounts.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const start = page.getByRole('button', { name: /start maze/i }).first();
    if (attempt % 2 === 0 && await start.count() > 0) await start.click({ timeout: 5000, force: true }).catch(() => undefined);
    else await page.keyboard.press('Enter');
    try { await waitFor(page, '[data-mode-select-play]', 7000); return; } catch { /* tap landed before the menu was ready: try again */ }
  }
  throw new Error('mode selector did not open after 4 start taps');
};
const titleBox = (page) => page.evaluate(() => { const r = document.querySelector('.mms-title')?.getBoundingClientRect(); return r ? { x: Math.round(r.x * 10) / 10, y: Math.round(r.y * 10) / 10, h: Math.round(r.height * 10) / 10 } : null; });
/** Daily redo: walk the solver's route with arrow keys (the app's own session and maze modules), then wait for the one popup. */
const playDailyRedoToGoal = async (page) => {
  const route = await page.evaluate(async () => {
    const url = (part) => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => n.includes(part)).pop() ?? part;
    const host = await import(url('/src/legacy-runtime/legacyDailyLabHost.ts'));
    const core = await import(url('/src/legacy-runtime/dailyMazeCore.ts'));
    const server = await host.prepareDailyRedoServer();
    const a = server?.session.snapshot().attempt;
    return a ? core.solveDailyMaze(core.buildDailyMaze(a.day, a.salt)) : null;
  });
  if (!route) return { shots: [], skip: 'daily redo has no running try to play' };
  const KEY = { D: 'ArrowDown', L: 'ArrowLeft', R: 'ArrowRight', U: 'ArrowUp' };
  for (const c of route) { await page.keyboard.press(KEY[c]); await sleep(70); }
  await waitFor(page, '[data-daily-redo-popup]', 15000);
  await sleep(MS.settle);
  // The finish popup must never cover the frozen board (Zac 2026-12-28, iPhone SE): any overlap of the two boxes is a FAIL.
  const fitBox = await popupBoardBoxes(page);
  const problems = fitBox === null ? ['finish popup or board missing'] : fitBox.overlap ? [`finish popup covers the board: ${JSON.stringify(fitBox)}`] : [];
  return { shots: ['daily-finish'], problems, notes: fitBox ? [`board ${fitBox.board.w}x${fitBox.board.h} at y ${fitBox.board.y}, popup top ${fitBox.popup.y}, gap ${fitBox.gap}`] : [] };
};
/** The frozen board's and the finish popup's boxes, whether they overlap, and the clear gap between them (CSS px). */
const popupBoardBoxes = (page) => page.evaluate(() => {
  const box = (sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), r: r.right, b: r.bottom } : null; };
  const board = box('[data-daily-board]');
  const popup = box('[data-daily-redo-popup]');
  if (!board || !popup) return null;
  const ix = Math.min(board.r, popup.r) - Math.max(board.x, popup.x);
  const iy = Math.min(board.b, popup.b) - Math.max(board.y, popup.y);
  return { board, popup, overlap: ix > 0.5 && iy > 0.5, gap: Math.round(popup.y - board.b) };
});
/** Every chip of the mode select's chip row fits inside the row (no clipped or hidden chip), as boxes. */
/** Chip row fit: every chip inside the viewport and the row band, and no chip glyph canvas cut by a clipping ancestor. */
const chipFit = (page) => page.evaluate(() => {
  const host = document.querySelector('.mms-chips');
  if (!host) return null;
  const h = host.getBoundingClientRect();
  const vw = window.innerWidth;
  const bad = [...host.querySelectorAll('.mms-chip')].map((c) => ({ c, r: c.getBoundingClientRect() }))
    .filter(({ r }) => r.left < -0.5 || r.right > vw + 0.5 || r.top < h.top - 0.5 || r.bottom > h.bottom + 0.5)
    .map(({ c }) => c.textContent);
  // The Level chip paints its glyphs on a canvas larger than the chip: an ancestor with overflow other than visible cuts them.
  const cut = [];
  for (const cv of host.querySelectorAll('canvas')) {
    const r = cv.getBoundingClientRect();
    for (let a = cv.parentElement; a && a !== document.body; a = a.parentElement) {
      if (getComputedStyle(a).overflow === 'visible') continue;
      const b = a.getBoundingClientRect();
      if (r.left < b.left - 0.5 || r.right > b.right + 0.5 || r.top < b.top - 0.5 || r.bottom > b.bottom + 0.5) { cut.push(`${cv.closest('.mms-chip')?.textContent ?? 'canvas'} cut by ${a.className || a.tagName}`); break; }
    }
  }
  return { bad: [...bad, ...cut], clipped: cut.length > 0 };
});
const activeMode = (page) => page.evaluate(() => document.querySelector('[data-mode-id].is-active')?.getAttribute('data-mode-id') ?? null);

const DRIVE_STEPS = {
  'wait-menu': async ({ page }) => { await waitFor(page, 'canvas', 15000); await page.waitForFunction(() => document.body.innerText.includes('Mazer is ready'), null, { timeout: 30000 }).catch(() => undefined); await sleep(MS.settle * 2); return { shots: ['menu'] }; },
  'open-mode-select': async ({ page }) => { await openModeSelect(page); await sleep(MS.step); return { shots: ['mode-select'] }; },
  'slide-modes': async ({ page }) => {
    const ids = await page.evaluate(() => [...document.querySelectorAll('[data-mode-id]')].map((n) => n.getAttribute('data-mode-id')));
    const shots = [];
    const titles = [await titleBox(page)];
    const chipProblems = [];
    const checkChips = async () => { const f = await chipFit(page); if (f && (f.bad.length > 0 || f.clipped)) chipProblems.push(`chips clipped on ${await activeMode(page)}: ${JSON.stringify(f.bad)}`); };
    await checkChips();
    for (let i = 0; i < ids.length - 1; i += 1) { await page.keyboard.press('ArrowRight'); await sleep(MS.step); shots.push(`slide-${await activeMode(page)}`); titles.push(await titleBox(page)); await checkChips(); }
    // "Choose a maze" must not move between slides (Zac 2026-12-28). Gated on the steady layout (flag dailyRedo); the
    // flag-off picker still wraps its chips and moves the title, which is reported as a SKIP, never a pass.
    const steady = await page.evaluate(() => document.querySelector('.mms-steady') !== null);
    if (!steady) return { shots, problems: chipProblems, skipNote: 'title-steady check runs only on the steady picker (flag dailyRedo=on)' };
    const moved = titles.filter((t) => t && titles[0] && (Math.abs(t.x - titles[0].x) > 1 || Math.abs(t.y - titles[0].y) > 1 || Math.abs(t.h - titles[0].h) > 1));
    return { shots, problems: [...chipProblems, ...(moved.length > 0 ? [`title moved between slides: ${JSON.stringify(titles)}`] : [])] };
  },
  'open-daily': async ({ page }) => {
    await openModeSelect(page);
    for (let i = 0; i < 12 && (await activeMode(page)) !== 'daily'; i += 1) { await page.keyboard.press('ArrowRight'); await sleep(350); }
    if ((await activeMode(page)) !== 'daily') return { shots: [], skip: 'no Daily tile in the mode rail' };
    await clickSel(page, '[data-mode-select-play]');
    await waitFor(page, '.mazer-daily-lab', 8000);
    await sleep(MS.settle);
    return { shots: ['daily'] };
  },
  'daily-enter': async ({ page }) => {
    // Daily redo (flag dailyRedo): the tile's Enter already started the try; there is no second Enter screen.
    if (await page.locator('[data-daily-redo]').count() > 0) { await waitFor(page, '[data-daily-board]', 8000); await sleep(MS.step); return { shots: ['daily-playing'] }; }
    const enter = page.locator('[data-daily-action="enter"]').first();
    if (await enter.count() === 0) return { shots: [], skip: 'no Enter button on this daily state' };
    await enter.click({ timeout: 5000 });
    await waitFor(page, '[data-daily-move]', 8000);
    await sleep(MS.step);
    return { shots: ['daily-playing'] };
  },
  'daily-play-finish': async ({ page }) => {
    if (await page.locator('[data-daily-redo]').count() > 0) return playDailyRedoToGoal(page);
    const fast = page.locator('[data-daily-action="sample-fast"]').first();
    if (await fast.count() === 0) return { shots: [], skip: 'no DEV sample-finish button (not in a running try)' };
    await fast.click({ timeout: 5000 });
    await waitFor(page, '[data-daily-view="ended"]', 15000);
    await sleep(MS.settle);
    return { shots: ['daily-finish'] };
  },
  'daily-retry': async ({ page }) => {
    const retry = page.locator('[data-daily-action="retry"]').first();
    if (await retry.count() === 0) return { shots: [], skip: 'no Try Again button after the finish' };
    if (await retry.isDisabled()) return { shots: ['daily-retry-disabled'] };
    await retry.click({ timeout: 5000 });
    await sleep(MS.settle);
    return { shots: ['daily-retry'] };
  },
  'close-overlay': async ({ page }) => {
    for (let i = 0; i < 3; i += 1) {
      const open = (await page.locator('.mazer-daily-lab').count()) + (await page.locator('[data-mode-select-play]').count());
      if (open === 0) break;
      await page.keyboard.press('Escape');
      await sleep(MS.step);
      const done = page.locator('[data-daily-action="done"]').first();
      if (await page.locator('.mazer-daily-lab').count() > 0 && await done.count() > 0) { await done.click({ timeout: 4000 }).catch(() => undefined); await sleep(MS.step); }
    }
    return { shots: ['closed'] };
  },
  'start-endless': async ({ page }) => {
    await openModeSelect(page);
    for (let i = 0; i < 12 && (await activeMode(page)) !== 'endless'; i += 1) { await page.keyboard.press('ArrowLeft'); await sleep(300); }
    const mode = await activeMode(page);
    if (mode !== 'endless') {
      const ids = await page.evaluate(() => [...document.querySelectorAll('[data-mode-id]')].map((n) => n.getAttribute('data-mode-id')));
      for (let i = 0; i < 12 && (await activeMode(page)) !== ids[0]; i += 1) { await page.keyboard.press('ArrowLeft'); await sleep(300); }
    }
    await clickSel(page, '[data-mode-select-play]');
    await sleep(MS.settle * 2);
    return { shots: ['endless'] };
  }
};

const browserFor = { chromium, webkit };

const runCase = async (browser, preset, scenario, baseUrl, outDir, shots) => {
  const result = { preset: preset.id, category: preset.category, engine: preset.engine, scenario: scenario.id, steps: [], problems: [], skips: [], notes: [], cls: 0, status: 'PASS' };
  const ctx = await browser.newContext({
    viewport: { width: preset.width, height: preset.height },
    deviceScaleFactor: preset.dpr,
    hasTouch: preset.touch,
    isMobile: preset.mobile,
    reducedMotion: 'no-preference',
    userAgent: preset.mobile && preset.engine === 'chromium' ? 'Mozilla/5.0 (Linux; Android 13; SM-G991B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36' : undefined
  });
  const page = await ctx.newPage();
  await page.addInitScript(CLS_INIT);
  if (preset.standalone) await page.addInitScript(STANDALONE_INIT);
  await page.addInitScript(inset(preset.insets));
  if (preset.engine === 'chromium') {
    try {
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: preset.insets.top, bottom: preset.insets.bottom, left: preset.insets.left, right: preset.insets.right } });
    } catch { result.skips.push('safe-area CDP override unavailable (CSS variable only)'); }
  }
  const consoleErrors = []; const pageErrors = []; const failedRequests = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') { const t = m.text(); if (!CONSOLE_ALLOW.some((re) => re.test(t))) consoleErrors.push(`${m.type()}: ${t.slice(0, 200)}`); } });
  page.on('pageerror', (e) => pageErrors.push(String(e.message ?? e).slice(0, 200)));
  page.on('requestfailed', (r) => { const u = r.url(); if (!/favicon|\.mp3|\.ogg/.test(u)) failedRequests.push(`${r.failure()?.errorText ?? 'failed'} ${u.slice(0, 120)}`); });
  const dir = ensureDir(join(outDir, preset.id));
  const shoot = async (label) => {
    const m = await measure(page);
    const file = `${scenario.id}__${result.steps.length + 1}-${label}.png`.replace(/[^\w.-]/g, '_');
    if (shots) await page.screenshot({ path: join(dir, file), fullPage: false }).catch((e) => result.problems.push(`screenshot ${label}: ${e.message}`));
    const bad = m.boxes.filter((b) => b.outside);
    if (m.overflowX) result.problems.push(`${label}: horizontal overflow`);
    if (bad.length > 0) result.problems.push(`${label}: outside viewport ${bad.map((b) => b.selector).join(', ')}`);
    result.steps.push({ label, file: shots ? `${preset.id}/${file}` : null, cls: Number(m.cls.toFixed(4)), boxes: m.boxes });
    result.cls = Math.max(result.cls, m.cls);
  };
  try {
    await page.goto(`${baseUrl}/?testmode=${encodeURIComponent(scenario.id)}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__MAZER_TEST__ !== undefined, null, { timeout: 15000 });
    await waitFor(page, 'canvas, [role="dialog"], button', 20000);
    await sleep(MS.settle);
    await shoot('landing');
    if (scenario.expectText) {
      for (const t of scenario.expectText) {
        const seen = await page.waitForFunction((needle) => { const n = needle.toLowerCase(); return [...document.querySelectorAll('*')].some((e) => ((e.getAttribute('aria-label') ?? '') + ' ' + (e.children.length === 0 ? e.textContent ?? '' : '')).toLowerCase().includes(n)); }, t, { timeout: 5000 }).then(() => true, () => false);
        if (!seen) result.problems.push(`landing text missing: "${t}"`);
      }
    }
    for (const stepId of scenario.drive ?? []) {
      const step = DRIVE_STEPS[stepId];
      if (!step) { result.problems.push(`unknown drive step ${stepId}`); continue; }
      let out;
      try { out = await step({ page }); } catch (e) { result.problems.push(`step ${stepId} failed: ${String(e.message).split('\n')[0]}`); break; }
      if (out.skip) { result.skips.push(`${stepId}: ${out.skip}`); continue; }
      for (const p of out.problems ?? []) result.problems.push(`${stepId}: ${p}`);
      if (out.skipNote) result.skips.push(`${stepId}: ${out.skipNote}`);
      for (const n of out.notes ?? []) result.notes.push(`${stepId}: ${n}`);
      for (const label of out.shots) await shoot(label);
    }
    const state = await page.evaluate(() => ({ blocked: window.__MAZER_TEST__?.blocked ?? [], calls: window.__MAZER_TEST__?.mock?.calls ?? [], cls: window.__clsTotal ?? 0, clsUnsupported: window.__clsUnsupported === true }));
    result.mockCalls = state.calls.length;
    if (state.blocked.length > 0) result.problems.push(`real network attempted: ${state.blocked.map((b) => (typeof b === 'string' ? b : b.url ?? JSON.stringify(b))).join(', ').slice(0, 300)}`);
    result.cls = Math.max(result.cls, state.cls);
    if (state.clsUnsupported) result.skips.push('layout-shift observer unsupported in this engine (CLS not measured)');
    else if (result.cls > CLS_BUDGET) result.problems.push(`layout shift ${result.cls.toFixed(3)} over budget ${CLS_BUDGET}`);
  } catch (e) {
    result.problems.push(`run failed: ${String(e.message).split('\n')[0]}`);
  }
  for (const c of consoleErrors) result.problems.push(`console ${c}`);
  for (const c of pageErrors) result.problems.push(`pageerror ${c}`);
  for (const c of failedRequests) result.problems.push(`requestfailed ${c}`);
  result.status = result.problems.length > 0 ? 'FAIL' : result.skips.length > 0 ? 'PASS-with-skips' : 'PASS';
  await ctx.close();
  return result;
};

const renderMd = (report) => {
  const L = [`# Mazer test harness report`, '', `Run ${report.stamp}. URL ${report.url}. ${report.counts.pass} pass, ${report.counts.skips} with skips, ${report.counts.fail} fail of ${report.results.length}.`, '', '| Preset | Scenario | Status | CLS | Steps | Notes |', '|---|---|---|---|---|---|'];
  for (const r of report.results) L.push(`| ${r.preset} | ${r.scenario} | ${r.status} | ${r.cls.toFixed(3)} | ${r.steps.length} | ${[...r.problems, ...r.skips.map((s) => `SKIP ${s}`)].join('; ').replace(/\|/g, '/').slice(0, 300)} |`);
  L.push('', 'A SKIP means the runner could not perform a step: that part was NOT checked. Nothing here was checked on a real phone.');
  return L.join('\n');
};

const main = async () => {
  const args = parseArgs(process.argv.slice(2));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = ensureDir(resolve(args.out ?? join(ROOT, 'tmp', 'test-harness', stamp)));
  let server = null; let baseUrl = args.url;
  if (!baseUrl) { server = await startVite(); baseUrl = server.url; }
  try {
    await page0Check(baseUrl);
    const probe = await (await fetch(`${baseUrl}/`)).text();
    if (!probe) throw new Error('empty page');
    const presetIds = args.preset === 'all' ? PRESETS.map((p) => p.id) : args.preset === 'default' ? DEFAULT_PRESET_IDS : args.preset.split(',');
    const presets = presetIds.map((id) => findPreset(id) ?? (() => { throw new Error(`Unknown preset ${id}. Known: ${PRESETS.map((p) => p.id).join(', ')}`); })());
    // Scenario list comes from the app itself (single source of truth).
    const scenarios = await listScenarios(baseUrl);
    if (args.list) { for (const s of scenarios) console.log(`${s.id}\t${s.screen}`); return; }
    const picked = args.scenario === 'all' ? scenarios : args.scenario.split(',').map((id) => scenarios.find((s) => s.id === id) ?? (() => { throw new Error(`Unknown scenario ${id}`); })());
    const covered = new Set(presets.map((p) => p.category));
    const missing = PRESET_CATEGORIES.filter((c) => !covered.has(c));
    const results = [];
    for (const engine of ['chromium', 'webkit']) {
      const group = presets.filter((p) => p.engine === engine);
      if (group.length === 0) continue;
      let browser;
      try { browser = await browserFor[engine].launch({ headless: true }); } catch (e) {
        for (const p of group) for (const s of picked) results.push({ preset: p.id, category: p.category, engine, scenario: s.id, steps: [], problems: [`engine ${engine} not launchable: ${String(e.message).split('\n')[0]}`], skips: [], cls: 0, status: 'FAIL' });
        continue;
      }
      for (const p of group) for (const s of picked) {
        const r = await runCase(browser, p, s, baseUrl, outDir, args.shots);
        console.log(`${r.status.padEnd(15)} ${p.id} / ${s.id}${r.problems.length ? `  ${r.problems[0]}` : ''}${r.notes?.length ? `  [${r.notes.join('; ')}]` : ''}`);
        results.push(r);
      }
      await browser.close();
    }
    const counts = { pass: results.filter((r) => r.status === 'PASS').length, skips: results.filter((r) => r.status === 'PASS-with-skips').length, fail: results.filter((r) => r.status === 'FAIL').length };
    const report = { stamp, url: baseUrl, categoriesNotCovered: missing, counts, results };
    writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2));
    writeFileSync(join(outDir, 'report.md'), renderMd(report));
    console.log(`\nreport: ${join(outDir, 'report.md')}\n${counts.pass} pass, ${counts.skips} pass-with-skips, ${counts.fail} fail${missing.length ? `; categories not covered by this run: ${missing.join(', ')}` : ''}`);
    process.exitCode = counts.fail > 0 ? 1 : 0;
  } finally {
    server?.stop();
  }
};

const page0Check = async (baseUrl) => { const r = await fetch(baseUrl); if (!r.ok) throw new Error(`${baseUrl} answered ${r.status}`); };

/** Reads the scenario registry out of the running app (so the list can never drift from src/testHarness/scenarios.ts). */
const listScenarios = async (baseUrl) => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(`${baseUrl}/?testmode=menu`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__MAZER_TEST__ !== undefined, null, { timeout: 20000 });
    return await page.evaluate(() => window.__MAZER_TEST__.scenarios);
  } finally { await browser.close(); }
};

main().catch((e) => { console.error(e.stack ?? e); process.exit(2); });
