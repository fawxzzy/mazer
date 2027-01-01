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
 * Also writes the emulation-receipt.v1 receipt (.playbook/emulation-receipt.json, gitignored) that the Playbook rule
 * requireEmulationHarness (requireReceipt) reads (run-receipt.mjs); skipped with --no-shots or an --out outside the repo.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { ANNOUNCER_WINDOW_MS, BUILD_IN_PIXEL_BUDGET, DOM_SIGNATURE_FN, MATCH_PIXEL_BUDGET, compareAnnouncers, compareBoardRects, compareBuildIns, compareFrontDoorBoxes, compareMazeFacts, diffDomSignatures, diffScreens, sideBySide, summariseAnnouncer, unionBox } from './dailyMatch.mjs';
import { runParityStep } from './parity/drive.mjs';
import { CLS_BUDGET, writeRunReceipt } from './run-receipt.mjs';
import { DEFAULT_PRESET_IDS, PRESETS, PRESET_CATEGORIES, findPreset } from './presets.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Console noise that is not an app failure (Phaser probes WebGL and drops the probe context on purpose). */
const CONSOLE_ALLOW = [/CONTEXT_LOST_WEBGL/i, /loseContext/i, /GPU stall due to ReadPixels/i, /GL Driver Message/i, /was preloaded using link preload but not used/i];
const MS = { settle: 1200, step: 600 };

const parseArgs = (argv) => {
  const o = { preset: 'default', scenario: 'all', out: null, url: null, list: false, shots: true, receipt: true };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--preset') o.preset = argv[++i];
    else if (a === '--scenario') o.scenario = argv[++i];
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--url') o.url = argv[++i];
    else if (a === '--list') o.list = true;
    else if (a === '--no-shots') o.shots = false;
    else if (a === '--no-receipt') o.receipt = false;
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
// The kicker title (shipped picker), or on the front-door layout (flag dailyRedo) the centred mode name, measured by its
// centre so ENDLESS and DAILY (different widths) compare as "same place".
const titleBox = (page) => page.evaluate(() => {
  const heading = document.querySelector('.mms-heading-name.is-active');
  const r = (heading ?? document.querySelector('.mms-title'))?.getBoundingClientRect();
  if (!r) return null;
  const x = heading ? r.x + (r.width / 2) : r.x;
  return { x: Math.round(x * 10) / 10, y: Math.round(r.y * 10) / 10, h: Math.round(r.height * 10) / 10 };
});
/** The main menu's MAZER title, TAP TO PLAY border and menu button (game px from __MAZER_QA__.getFrontDoorBoxes) in CSS px. */
const menuFrontDoorBoxes = (page) => page.evaluate(() => {
  const qa = window.__MAZER_QA__;
  if (!qa) return { missing: 'no window.__MAZER_QA__ (runtimeDiagnostics=1?)' };
  if (typeof qa.getFrontDoorBoxes !== 'function') return { missing: 'no __MAZER_QA__.getFrontDoorBoxes' };
  const got = qa.getFrontDoorBoxes();
  const canvas = document.querySelector('canvas');
  if (!got || !canvas) return { missing: `getFrontDoorBoxes() gave ${got === null ? 'null (menu not laid out, or no TAP TO PLAY: play access?)' : 'boxes but no canvas'}` };
  const c = canvas.getBoundingClientRect();
  const sx = c.width / got.gameW;
  const sy = c.height / got.gameH;
  const css = (b) => ({ h: b.height * sy, w: b.width * sx, x: c.x + (b.left * sx), y: c.y + (b.top * sy) });
  return { menu: css(got.boxes.menu), play: css(got.boxes.play), title: css(got.boxes.title) };
});
/** The same three on the mode select: the active heading word (its glyph canvas less the 8 px label pad), Enter, Back. */
const modeSelectFrontDoorBoxes = (page) => page.evaluate(() => {
  const box = (el, inset = 0) => { const r = el?.getBoundingClientRect(); return r ? { h: r.height - (2 * inset), w: r.width - (2 * inset), x: r.x + inset, y: r.y + inset } : null; };
  const chip = document.querySelectorAll('.mms-chips .mms-chip');
  return {
    chip: chip.length === 1 ? { ...box(chip[0].querySelector('.mms-chip-fx') ?? chip[0]), fx: chip[0].classList.contains('mms-chip--fx'), text: (chip[0].textContent ?? '').trim() } : null,
    chips: chip.length,
    kicker: document.querySelector('.mms-kicker') !== null || document.body.innerText.toLowerCase().includes('choose a maze'),
    menu: box(document.querySelector('.mms-back')),
    play: box(document.querySelector('.mms-play')),
    title: box(document.querySelector('.mms-heading-name.is-active canvas.mms-label-fx'), 8)
  };
});
/** Board rect (game px, __MAZER_QA__.getBoardRect, needs runtimeDiagnostics=1) mapped to CSS px through the canvas box. */
const boardState = (page) => page.evaluate(() => {
  const qa = window.__MAZER_QA__;
  const canvas = document.querySelector('canvas');
  if (!qa?.getBoardRect || !canvas) return null;
  let r;
  try { r = qa.getBoardRect(); } catch { return null; }
  const c = canvas.getBoundingClientRect();
  const sx = c.width / r.gameW;
  const sy = c.height / r.gameH;
  return { ...r, css: { x: c.x + (r.x * sx), y: c.y + (r.y * sy), w: r.w * sx, h: r.h * sy } };
});
const boxOf = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; }, sel);
const overlapOf = (a, b) => (a && b ? Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)) : 0);
/** Wait until the game is in play mode with input unlocked (the build-in finished). */
const waitForPlay = (page, timeout = 20000) => page.waitForFunction(() => {
  try { const r = window.__MAZER_QA__?.getBoardRect?.(); return Boolean(r && r.mode === 'play' && !r.locked); } catch { return false; }
}, null, { timeout });
const ARROW = { D: 'ArrowDown', L: 'ArrowLeft', R: 'ArrowRight', U: 'ArrowUp' };
/** One arrow key through the real keyboard path; waits for the player tile to change (a dropped key is pressed again). */
const stepArrow = async (page, letter) => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const state = await boardState(page);
    const before = state?.player ?? null;
    // A retry that finds the player ON the goal: the previous press already landed the last step (under load the poll below
    // timed out because the finish blocked the page), and a key pressed on the goal tile moves nothing. That step is done.
    if (attempt > 0 && before && state.goal && before.x === state.goal.x && before.y === state.goal.y) return true;
    if (attempt > 0 && await page.locator('#mazer-daily-results').count().catch(() => 0) > 0) return true;
    await page.keyboard.press(ARROW[letter]);
    const moved = await page.waitForFunction((b) => {
      try { const p = window.__MAZER_QA__?.getBoardRect?.().player; return Boolean(p && b && (p.x !== b.x || p.y !== b.y)); } catch { return false; }
    }, before, { timeout: 4000 }).then(() => true, () => false);
    if (moved) return true;
    // The DEV stub server verifies the finish with the real replay verifier IN THE PAGE (up to ~1 s of blocked main thread on
    // a tall phone board, Option A 2026-12-29; longer on a loaded WebKit run), so the page cannot answer the poll above and the
    // wait times out although the step landed (on the last step a second key press does nothing: the player is on the goal).
    // Wait once more, long, for the same change before pressing the key again.
    const late = await page.waitForFunction((b) => {
      try { const p = window.__MAZER_QA__?.getBoardRect?.().player; return Boolean(p && b && (p.x !== b.x || p.y !== b.y)); } catch { return false; }
    }, before, { timeout: 8000 }).then(() => true, () => false);
    if (late) return true;
  }
  return false;
};
/** First straight moves of the game's own shortest path (wrap-aware: a jump of more than one tile is the opposite edge). */
const pathLetters = (path, count) => {
  const out = [];
  for (let i = 1; i < path.length && out.length < count; i += 1) {
    const dx = path[i].x - path[i - 1].x;
    const dy = path[i].y - path[i - 1].y;
    if (dx !== 0) out.push(Math.abs(dx) > 1 ? (dx > 0 ? 'L' : 'R') : (dx > 0 ? 'R' : 'L'));
    if (dy !== 0 && out.length < count) out.push(Math.abs(dy) > 1 ? (dy > 0 ? 'U' : 'D') : (dy > 0 ? 'D' : 'U'));
  }
  return out;
};
/**
 * Plays the running level to the goal through the real keyboard path, one leg at a time with the game's own solver over
 * the grid as it stands: light every Switch it can reach, then take the next key, then walk to the goal (the lit-state
 * solver's greedy witness order, legacyLitStateSolver.ts). Stops when `done(page)` turns true. Returns the move count or
 * a problem.
 */
/** The next leg of the walk, by the game's own solver over the grid as it stands: an unlit reachable Switch, else the
 *  next key, else the goal (a maze with keys has no route to the goal until they are taken). */
const nextLeg = (page) => page.evaluate(() => {
  const qa = window.__MAZER_QA__;
  const facts = qa.getMazeFacts();
  const gate = qa.getBleedGates().find((g) => !g.lit && g.pathFromPlayer.length > 1);
  if (gate) return { path: gate.pathFromPlayer, target: `Switch ${gate.x},${gate.y}` };
  const key = facts.keys.cells[facts.keys.collected];
  if (key) { const r = qa.resolveShortestPathTo(key); return { path: r.found ? r.path : [], target: `key ${facts.keys.collected + 1} at ${key.x},${key.y}` }; }
  const g = qa.resolveShortestPathToGoal();
  return { path: g.found ? g.path : [], target: 'goal' };
});
const PLAY_MAX_LEGS = 60;
/** How long the walker waits on the goal tile for the finish (the board holds first). */
const GOAL_FINISH_WAIT_MS = 5000;
/** Dismisses an open first-time notice; true when one was open. */
const dismissNotice = async (page) => {
  const action = page.locator('.mazer-inflow-notice--open .mazer-status-banner__action').first();
  if (!(await action.count() > 0 && await action.isVisible().catch(() => false))) return false;
  await action.click({ timeout: 4000 }).catch(() => undefined);
  await sleep(300);
  return true;
};
const playToGoal = async (page, done) => {
  let moves = 0;
  for (let leg = 0; leg < PLAY_MAX_LEGS; leg += 1) {
    if (await done(page)) return { moves };
    const plan = await nextLeg(page);
    if (plan.path.length === 1 && plan.target === 'goal') {
      // On the goal already: the finish opens after the board hold, so the walker waits for it instead of calling the
      // goal unreachable (2026-12-28: the results opened ~1 s after the last step and the next leg read a 1-tile route).
      const deadline = Date.now() + GOAL_FINISH_WAIT_MS;
      while (Date.now() < deadline) { if (await done(page)) return { moves }; await sleep(100); }
      return { moves, problem: `on the goal after ${moves} moves but the finish did not open within ${GOAL_FINISH_WAIT_MS} ms` };
    }
    if (plan.path.length < 2) return { moves, problem: `no route to the ${plan.target} after ${moves} moves` };
    for (const letter of pathLetters(plan.path, plan.path.length * 2)) {
      // A first-time mechanic notice (NEW WRAP, iphone-15-webkit 2026-12-29) holds input until dismissed, in Endless and
      // the Daily alike: dismiss it and retry the step once.
      if (!(await stepArrow(page, letter)) && !(await dismissNotice(page) && await stepArrow(page, letter))) return { moves, problem: `move ${moves + 1} (${letter}) toward the ${plan.target} did not move the player` };
      moves += 1;
      if (await done(page)) return { moves };
    }
  }
  return { moves, problem: `goal not reached in ${PLAY_MAX_LEGS} legs (${moves} moves)` };
};
const slideTo = async (page, mode) => {
  await openModeSelect(page);
  for (let i = 0; i < 12 && (await activeMode(page)) !== mode; i += 1) { await page.keyboard.press('ArrowLeft'); await sleep(250); if ((await activeMode(page)) === mode) break; }
  for (let i = 0; i < 12 && (await activeMode(page)) !== mode; i += 1) { await page.keyboard.press('ArrowRight'); await sleep(250); }
  return (await activeMode(page)) === mode;
};
/**
 * The level announcer, read every animation frame from the tap to ANNOUNCER_WINDOW_MS (window.__MAZER_QA__.getLevelAnnouncer:
 * the word drawLegacyLevelAnnouncer last put on screen, its alpha and bounds). The first frame at or above
 * ANNOUNCER_STILL_ALPHA also sleeps the Phaser loop so the runner can take an exact still of it (then wakes it).
 */
const ANNOUNCER_STILL_ALPHA = 0.85;
const startAnnouncerSampler = (page, extraMs = 0) => page.evaluate(({ windowMs, stillAlpha }) => {
  const samples = [];
  const t0 = performance.now();
  const w = window;
  w.__mazerAnnouncer = { done: false, frozenAt: null, lastAlpha: 0, peakAlpha: 0, samples, stillTaken: false, t0, wokeAt: null };
  const tick = () => {
    const s = w.__MAZER_QA__?.getLevelAnnouncer?.();
    const t = Math.round(performance.now() - t0);
    const a = w.__mazerAnnouncer;
    const frozen = a.frozenAt !== null && a.wokeAt === null;
    // ready = the same test waitForPlay uses (play mode, board unlocked); css = the word bounds in page px, for the pixel mask.
    let ready = false;
    try { const r = w.__MAZER_QA__?.getBoardRect?.(); ready = Boolean(r && r.mode === 'play' && !r.locked); } catch { ready = false; }
    const c = document.querySelector('canvas')?.getBoundingClientRect();
    const css = s?.bounds && c ? { h: s.bounds.h * c.height / s.gameH, w: s.bounds.w * c.width / s.gameW, x: c.x + (s.bounds.x * c.width / s.gameW), y: c.y + (s.bounds.y * c.height / s.gameH) } : null;
    if (s) samples.push({ alpha: Number(s.alpha.toFixed(3)), bounds: s.bounds, buildTiles: s.buildTileCount ?? null, css, daily: s.daily, mazeStart: s.dailyMazeStart ?? null, expectedReadyMs: s.expectedReadyMs ?? null, frozen, intro: Number.isFinite(s.introElapsedMs) ? Math.round(s.introElapsedMs) : null, armed: s.digitAlreadyVisible === true, scene: Math.round(s.sceneTimeMs), gameH: s.gameH, gameW: s.gameW, mode: s.mode, phase: s.drawPhase, ready, t, visible: s.visible, word: s.word });
    // A short reduced-motion crossfade can peak between two frames (iphone-15 2026-12-29: Endless level 1 read 0.828, then
    // 0.49): the first frame past a peak of at least half alpha is taken instead, so a side is never left without a still.
    const pastPeak = s?.visible && a.peakAlpha >= 0.5 && s.alpha < a.lastAlpha;
    if (s?.visible) { a.peakAlpha = Math.max(a.peakAlpha ?? 0, s.alpha); a.lastAlpha = s.alpha; }
    if (s?.visible && (s.alpha >= stillAlpha || pastPeak) && !w.__mazerAnnouncer.stillTaken && w.__mazerAnnouncer.frozenAt === null) {
      w.__mazerAnnouncer.frozenAt = t;
      w.__MAZER_GAME__?.loop?.sleep();
    }
    if (t < windowMs) requestAnimationFrame(tick); else w.__mazerAnnouncer.done = true;
  };
  requestAnimationFrame(tick);
}, { stillAlpha: ANNOUNCER_STILL_ALPHA, windowMs: ANNOUNCER_WINDOW_MS + extraMs });
/** If the sampler froze the loop on the announcer, take the still and wake the loop. */
const serviceAnnouncerStill = async (page, shoot, mode, store) => {
  const frozenAt = await page.evaluate(() => (window.__mazerAnnouncer?.stillTaken ? null : window.__mazerAnnouncer?.frozenAt ?? null));
  if (frozenAt === null) return;
  const state = await page.evaluate(() => window.__MAZER_QA__?.getLevelAnnouncer?.() ?? null);
  const file = await shoot(`${mode}-announcer`);
  store.announcerStills = { ...(store.announcerStills ?? {}), [mode]: { file, frozenAtMs: frozenAt, state } };
  await page.evaluate(() => {
    const a = window.__mazerAnnouncer;
    a.stillTaken = true;
    a.wokeAt = Math.round(performance.now() - a.t0);
    window.__MAZER_GAME__?.loop?.wake();
  });
};
/** Waits for the sampler window to end and returns its frames (frozen still frames dropped, later times shifted back). */
const collectAnnouncerSamples = async (page) => {
  await page.waitForFunction(() => window.__mazerAnnouncer?.done === true, null, { timeout: ANNOUNCER_WINDOW_MS + MAZE_WAIT_READ_MS + 8000 }).catch(() => undefined);
  return page.evaluate(() => {
    const a = window.__mazerAnnouncer;
    if (!a) return { frozenAt: null, frozenMs: 0, samples: [] };
    const frozenMs = a.frozenAt !== null && a.wokeAt !== null ? a.wokeAt - a.frozenAt : 0;
    // A sample that ends a frame gap overlapping a harness screenshot is flagged (harnessShot): that gap is the shot, not the game.
    const inShot = (prevT, t) => Number.isFinite(a.shotFrom) && Number.isFinite(a.shotTo) && t >= a.shotFrom && prevT <= a.shotTo;
    const samples = a.samples.filter((s) => !s.frozen).map((s, i, all) => ({ ...s, harnessShot: i > 0 && inShot(all[i - 1].t, s.t) })).map((s) => (a.wokeAt !== null && s.t >= a.wokeAt ? { ...s, t: s.t - frozenMs } : s));
    return { frozenAt: a.frozenAt, frozenMs, samples };
  });
};
/**
 * The asleep Switch's guide line is timed (switchAsleepLook.ts SWITCH_GUIDE: first showing 6 s after the Switch was fully on
 * screen, for 2 s, then every 45 s). Two legs reach their move frames at different times since that sighting, so one side
 * caught the showing and the other did not (se7/se9 move3, 2026-12-28). Before the settled frame both legs wait until every
 * asleep Switch is past its first showing, so the compared frames sit in the same quiet window and nothing is masked.
 * Returns the wait in ms (reported as a note).
 */
const SWITCH_GUIDE_CLEAR_MS = 6000 + 2000 + 300;
const waitPastSwitchGuide = async (page) => {
  const gates = await page.evaluate(() => (window.__MAZER_QA__?.getBleedGates?.() ?? []).map((g) => ({ lit: g.lit, since: g.guideSinceSeenMs })));
  const pending = gates.filter((g) => !g.lit).map((g) => (g.since === null ? 0 : g.since));
  if (pending.length === 0) return 0;
  const wait = Math.max(0, SWITCH_GUIDE_CLEAR_MS - Math.min(...pending));
  if (wait > 0) await sleep(wait);
  return wait;
};
/** Build-in frames at fixed offsets from the tap, then the settled board, then three moves: the Endless vs Daily match frames. */
const TIMELINE_MS = [0, 250, 700, 1400, 2600];
/** Longest the Daily drive waits for the run to start after the tap (the game's own cap is 4 s). */
const MAZE_WAIT_READ_MS = 6000;
/** Longest the Daily drive rests on its card for the worker to finish the announced maze (a player's own dwell; server proposal grace ~3 s). */
const DAILY_PREFETCH_DWELL_MAX_MS = 4000;
const MATCH_MOVES = 3;
const enterTimeline = (mode) => async ({ page, preset, shoot, store }) => {
  if (!(await slideTo(page, mode))) return { shots: [], skip: `no ${mode} tile in the mode rail` };
  // Same colour clock on both sides: the rainbow backdrop stars hold at scene time 0 (not "now", which differs per load).
  await page.evaluate(() => window.__MAZER_QA__?.holdBackdropColour?.(true, 0)); await page.evaluate(() => window.__MAZER_QA__?.holdPlayerColour?.(true));
  // Same pointer path on both sides (desktop presets hover canvas buttons): park the mouse at the bottom-left corner first;
  // the Enter click then moves it to the same Play button on both sides.
  if (!preset.touch) await page.mouse.move(1, preset.height - 1);
  const frames = [];
  const grab = async (label) => {
    const file = await shoot(`${mode}-${label}`);
    frames.push({ board: await boardState(page), dom: await page.evaluate(DOM_SIGNATURE_FN), file, gatesLit: await page.evaluate(() => (window.__MAZER_QA__?.getBleedGates?.() ?? []).map((g) => g.lit)), label });
  };
  await grab('tap');
  // Salt early: a player rests on the Daily card before Enter, and the worker builds its announced maze meanwhile. The drive
  // rests the same way (until the build is ready, at most DAILY_PREFETCH_DWELL_MAX_MS) and reads what the Enter then waits for.
  let prefetch = null;
  if (mode === 'daily') {
    const dwellStart = Date.now();
    let read = null;
    while (Date.now() - dwellStart < DAILY_PREFETCH_DWELL_MAX_MS) {
      read = await page.evaluate(() => window.__MAZER_QA__?.getLevelAnnouncer?.()?.dailyPrefetch ?? null);
      if (read?.status === 'ready') break;
      await sleep(40);
    }
    prefetch = { ...(read ?? { active: false, status: null, upcoming: false }), dwellMs: Date.now() - dwellStart };
  }
  // The Daily's sample window also covers its maze wait after the tap.
  await startAnnouncerSampler(page, mode === 'daily' ? MAZE_WAIT_READ_MS : 0);
  let t0 = Date.now();
  await clickSel(page, '[data-mode-select-play]');
  // The Daily's seed comes from the server at the tap, so its maze is built (worker) after it and the run starts when it is
  // ready (QA dailyMazeStart). That wait is reported and budgeted by build-in-check / match-check; the build-in frames are
  // timed from the run start on both sides (Endless: the tap), with one still of the wait itself.
  if (mode === 'daily') {
    const waitStart = Date.now();
    let waitShot = false;
    while (Date.now() - waitStart < MAZE_WAIT_READ_MS) {
      const started = await page.evaluate(() => window.__MAZER_QA__?.getLevelAnnouncer?.()?.dailyMazeStart ?? null);
      if (started) break;
      if (!waitShot && Date.now() - waitStart >= 250) {
        // A screenshot stalls the page's frames (iphone-15 2026-12-28: one 413-540 ms gap that the Endless leg, with no shot
        // there, never had); the sampler marks the window so that gap is not read as the game freezing.
        waitShot = true;
        const mark = (key) => page.evaluate((k) => { const a = window.__mazerAnnouncer; if (a) a[k] = Math.round(performance.now() - a.t0); }, key);
        await mark('shotFrom');
        await shoot(`${mode}-maze-wait`);
        await mark('shotTo');
      }
      await serviceAnnouncerStill(page, shoot, mode, store);
      await sleep(10);
    }
    t0 = Date.now();
  }
  // Re-park the mouse as soon as the mode-select DOM is gone (the canvas starts hearing it then), so no canvas button
  // keeps a hover state from the Enter click during the build-in frames (desktop-720 2026-12-28: the HUD menu button
  // differed at t250-t2600 and matched at settled, after the later re-park).
  let parked = Boolean(preset.touch);
  const parkOnce = async () => {
    if (parked || await page.locator('[data-mode-select-play]').isVisible().catch(() => false)) return;
    parked = true;
    await page.mouse.move(3, preset.height - 3);
    await page.mouse.move(1, preset.height - 1);
  };
  for (const ms of TIMELINE_MS) {
    while (Date.now() < t0 + ms) { await serviceAnnouncerStill(page, shoot, mode, store); await parkOnce(); await sleep(10); }
    await serviceAnnouncerStill(page, shoot, mode, store);
    await parkOnce();
    await grab(`t${ms}`);
  }
  await serviceAnnouncerStill(page, shoot, mode, store);
  const announcer = await collectAnnouncerSamples(page);
  // Never leave the loop asleep (the sampler froze it but the still was not taken).
  await page.evaluate(() => window.__MAZER_GAME__?.loop?.wake());
  const verdict = summariseAnnouncer(mode, announcer.samples);
  store.announcer = { ...(store.announcer ?? {}), [mode]: { ...verdict, frozenAt: announcer.frozenAt, frozenMs: announcer.frozenMs, samples: announcer.samples } };
  await waitForPlay(page);
  // The canvas only hears the mouse once the DOM selector is gone: move it again so a canvas button under a stale
  // pointer position (hover state) is re-evaluated the same way on both sides.
  if (!preset.touch) { await page.mouse.move(3, preset.height - 3); await page.mouse.move(1, preset.height - 1); }
  await sleep(MS.settle);
  // A mechanic intro notice ("Key: take the keys in order") depends on the maze's content, not the mode: dismiss it the
  // same way on both sides (its "Got it" button) so the rest of the screen can be compared.
  const notice = page.locator('.mazer-inflow-notice--open .mazer-status-banner__action').first();
  const notes = [];
  if (await notice.count() > 0 && await notice.isVisible()) {
    notes.push(`${mode}: mechanic intro notice "${(await page.locator('.mazer-inflow-notice--open .mazer-status-banner__heading').first().textContent().catch(() => '')) ?? ''}" shown and dismissed before the settled frame`);
    await grab('notice');
    await notice.click({ timeout: 4000 }).catch(() => undefined);
    await sleep(MS.settle);
  }
  const guideWait = await waitPastSwitchGuide(page);
  if (guideWait > 0) notes.push(`${mode}: waited ${Math.round(guideWait)} ms past the Switch guide showing before the settled frame`);
  await grab('settled');
  // What the generator built (same-engine proof): read before any move.
  store.mazeFacts = { ...(store.mazeFacts ?? {}), [mode]: await page.evaluate(() => window.__MAZER_QA__?.getMazeFacts?.() ?? null) };
  // Both sides walk the game's own shortest path (a Daily try is an Endless maze, so the same solver applies).
  // The first leg of the same walk playToGoal takes (2026-12-28: on ipad-portrait the goal had no route before the keys,
  // so the old goal-only path gave no moves and the move frames were silently missing).
  const leg = await nextLeg(page);
  const letters = pathLetters(leg.path, MATCH_MOVES);
  const problems = [...verdict.problems];
  if (prefetch) {
    notes.push(`daily salt early: rested ${prefetch.dwellMs} ms on the Daily card; at the tap the worker build was ${prefetch.active ? prefetch.status : 'not started'} (try announced: ${prefetch.upcoming})`);
    if (!prefetch.active || prefetch.status !== 'ready') problems.push(`daily salt early: the maze was not ready after ${prefetch.dwellMs} ms on the Daily card (build ${prefetch.active ? prefetch.status : 'never started'}, try announced ${prefetch.upcoming})`);
  }
  if (letters.length < MATCH_MOVES) problems.push(`${mode}: only ${letters.length} moves toward the ${leg.target} (fail-fast: the match needs ${MATCH_MOVES})`);
  if (mode === 'daily' && store.mazeFacts.daily?.daily !== true) problems.push('daily: no running Daily try after Enter (getMazeFacts().daily false)');
  notes.push(`${mode} announcer: ${JSON.stringify(verdict.words)} shown ${verdict.firstMs ?? '-'}-${verdict.lastMs ?? '-'} ms after the tap in ${verdict.frames}/${verdict.read} frames, peak alpha ${verdict.peak}, bounds ${JSON.stringify(verdict.bounds)}${announcer.frozenAt !== null ? `; still at ${announcer.frozenAt} ms (loop held ${announcer.frozenMs} ms)` : '; no still (alpha never reached the still threshold)'}`);
  notes.push(...(verdict.notes ?? []));
  for (let i = 0; i < letters.length; i += 1) {
    if (!(await stepArrow(page, letters[i]))) { problems.push(`${mode} move ${i + 1} (${letters[i]}) did not move the player`); break; }
    await sleep(MS.step);
    await grab(`move${i + 1}`);
  }
  const first = frames.find((f) => f.label === 'settled')?.board;
  if (first) notes.push(`${mode} board ${Math.round(first.css.w)}x${Math.round(first.css.h)} at ${Math.round(first.css.x)},${Math.round(first.css.y)} (daily flag ${first.daily})`);
  store.timelines = { ...(store.timelines ?? {}), [mode]: frames };
  return { shots: [], problems, notes };
};
/**
 * Frames that must match: the play screen at rest (budget MATCH_PIXEL_BUDGET) and the build-in frames (t0..t2600, budget
 * BUILD_IN_PIXEL_BUDGET). Until 2026-12-28 the build-in frames were only reported and the settled frames masked a 24 %
 * centre band, so a Daily that skipped the whole build-in still matched 0.000 %; now the band mask is only the
 * announcer word's own box (both words, from the QA hook) and only on build-in frames.
 */
const STRICT_FRAMES = /^(settled|move\d)$/;
const BUILD_IN_FRAMES = /^t\d+$/;
/** Board mask padding (css px): the start/goal glow is maze content and, on a tile at the board edge, spills up to ~8 css px
 *  past the board rect (2026-12-28: the Daily start sits on the left edge; iphone-se 0.36 % / iphone-15 0.18 % strips). */
const BOARD_EFFECT_PAD_CSS = 10;
/** Edge-stub reach (tiles): where a maze path crosses a board edge (the wrap tunnels, the entrance and exit) the renderer
 *  draws a stub outside the board rect, up to ~2.6 tiles (iphone-se, level 100, 2026-12-28, after the Daily moved onto the
 *  Mazer Generator; first taken for start/goal stubs, but the 0.6 % strip was a wrap row). That stub is maze content, so
 *  each board's mask is padded by this many of ITS OWN tiles (at least BOARD_EFFECT_PAD_CSS). */
const EDGE_STUB_TILES = 3;
const boardPadCss = (board) => {
  const b = board?.css;
  const tile = b && board.cols ? b.w / board.cols : 0;
  return Math.max(BOARD_EFFECT_PAD_CSS, EDGE_STUB_TILES * tile);
};
/** Both sides' build-in, from the QA hook: draw phases, build length, time to play-ready, announcer word + fade. */
const compareEnterTimelines = (store) => {
  const ann = compareAnnouncers(store.announcer?.endless, store.announcer?.daily);
  const build = compareBuildIns(store.announcer?.endless, store.announcer?.daily);
  return { notes: [...build.notes, ...ann.notes], problems: [...build.problems, ...ann.problems] };
};
const buildInCheck = async ({ store }) => {
  if (!store.announcer?.endless || !store.announcer?.daily) return { shots: [], skip: 'build-in-check needs both enter-timeline-endless and enter-timeline-daily' };
  return { shots: [], ...compareEnterTimelines(store) };
};
const matchCheck = async ({ page, store, preset }) => {
  const e = store.timelines?.endless;
  const d = store.timelines?.daily;
  if (!e || !d) return { shots: [], skip: 'match-check needs both enter-timeline-endless and enter-timeline-daily' };
  const problems = [];
  const notes = [];
  // The build-in and the level announcer: Daily builds in the same way and shows DAILY LEVEL in the same spot and window
  // where Endless shows its number. Read from the QA hook every frame.
  const timeline = compareEnterTimelines(store);
  problems.push(...timeline.problems);
  notes.push(...timeline.notes);
  const wordBoxes = [store.announcer?.endless?.cssBox, store.announcer?.daily?.cssBox].filter(Boolean);
  const wordMask = wordBoxes.length > 0 ? (({ h, w, x, y }) => ({ h: h + 8, w: w + 8, x: x - 4, y: y - 4 }))(unionBox(wordBoxes)) : null;
  const se = store.announcerStills?.endless;
  const sd = store.announcerStills?.daily;
  if (se?.file && sd?.file) {
    const pairOut = se.file.replace(/__\d+-endless-announcer\.png$/, '__announcer-pair.png');
    await sideBySide(se.file, sd.file, [], preset.dpr, pairOut);
    notes.push(`announcer stills side by side: ${pairOut} (endless ${JSON.stringify(se.state?.word)} at ${se.frozenAtMs} ms, daily ${JSON.stringify(sd.state?.word)} at ${sd.frozenAtMs} ms)`);
  } else if (store.announcer?.endless?.unsampled || store.announcer?.daily?.unsampled) {
    // One frame longer than the whole reduced-motion build (noted by build-in-check): no frame showed the word, so no still
    // can exist on that side; the full-motion scenario carries the stills.
    notes.push(`announcer stills not paired: the ${store.announcer?.endless?.unsampled ? 'endless' : 'daily'} build-in was not sampled (one frame longer than the build)`);
  } else problems.push(`announcer stills missing (endless ${se?.file ? 'taken' : 'none'}, daily ${sd?.file ? 'taken' : 'none'})`);
  for (const fe of e) {
    const fd = d.find((f) => f.label === fe.label);
    if (!fd || !fe.file || !fd.file) { if (STRICT_FRAMES.test(fe.label)) problems.push(`${fe.label}: no Daily frame to compare`); continue; }
    const boards = [fe.board, fd.board].filter((bd) => bd?.css).map((bd) => {
      const b = bd.css;
      const pad = boardPadCss(bd);
      return { h: b.h + (2 * pad), w: b.w + (2 * pad), x: b.x - pad, y: b.y - pad };
    });
    const masks = BUILD_IN_FRAMES.test(fe.label) && wordMask ? [...boards, wordMask] : boards;
    const px = await diffScreens(fe.file, fd.file, masks, preset.dpr);
    // DOM inside the board (the route chevrons over the maze) is maze content: only the chrome outside the boards compares.
    const outsideBoards = (line) => {
      const m = /\|(-?\d+),(-?\d+),(\d+)x(\d+)\|/.exec(line);
      if (!m) return true;
      const [x, y, w, h] = m.slice(1).map(Number);
      return !boards.some((b) => x >= b.x && y >= b.y && x + w <= b.x + b.w && y + h <= b.y + b.h);
    };
    const dom = diffDomSignatures(fe.dom.filter(outsideBoards), fd.dom.filter(outsideBoards));
    const pairOut = fe.file.replace(/__\d+-endless-/, '__match-');
    await sideBySide(fe.file, fd.file, masks, preset.dpr, pairOut);
    writeFileSync(pairOut.replace(/\.png$/, '.json'), JSON.stringify({ dom, masks, px }, null, 1));
    const domCount = dom.onlyEndless.length + dom.onlyDaily.length;
    notes.push(`${fe.label}: ${(px.realShare * 100).toFixed(3)}% px differ${px.realBox ? ` in ${JSON.stringify(px.realBox)}` : ''} (plus ${px.speckPatches ?? 0} recoloured backdrop star specks, ${(px.share * 100).toFixed(3)}% raw), DOM lines only-endless ${dom.onlyEndless.length} only-daily ${dom.onlyDaily.length}`);
    const pxBudget = STRICT_FRAMES.test(fe.label) ? MATCH_PIXEL_BUDGET : BUILD_IN_FRAMES.test(fe.label) ? BUILD_IN_PIXEL_BUDGET : null;
    if (pxBudget === null) continue;
    if (px.sizeMismatch) problems.push(`${fe.label}: screenshot sizes differ`);
    else if (px.realShare > pxBudget) problems.push(`${fe.label}: ${(px.realShare * 100).toFixed(3)}% of unmasked pixels differ outside star specks (budget ${(pxBudget * 100).toFixed(1)}%) in ${JSON.stringify(px.realBox)}`);
    if (domCount > 0) problems.push(`${fe.label}: DOM differs: endless ${JSON.stringify(dom.onlyEndless.slice(0, 2))} daily ${JSON.stringify(dom.onlyDaily.slice(0, 2))}`);
  }
  return { shots: [], problems, notes };
};
/**
 * Same-engine proof (Zac 2026-12-28): the Daily try at ladder size 31 vs Endless (level-preview load) at the SAME seed and
 * the SAME level. Fail-fast: the maze facts must be identical (tiles digest, size, start, goal, keys, Switches) and the
 * board must sit in the same rect (so it reaches the screen edges the same way). Pixels: the BOARD region (maze tiles,
 * keys, Switches, wraps, player) must match with no mask except the Endless coins' own tiles (a Daily try has no level
 * coins: the server pays it); the whole screen is also diffed with no mask at all and reported (the Endless side carries
 * the coin counter and the dev-only "PREVIEW L100" tag; the chrome match is daily-game-match's job).
 * Option A (Zac 2026-12-29/30): Daily uses each device's OWN board shape, the same on every try on that device, so on one
 * device the Daily size-31 board and the Endless level-100 board come from the same sizing rule and must match exactly;
 * nothing here may force a 31x31 square. (The shape the server verifies against is the one the client sent, within bounds.)
 */
/** The ladder-size-31 Daily level (the Endless level-100 board); the same-engine scenario pins dailySize=31. */
const SAME_ENGINE_DAILY_LEVEL = 100;
const sameEngineCheck = async ({ store, preset }) => {
  const e = store.timelines?.endless;
  const d = store.timelines?.daily;
  if (!e || !d) return { shots: [], problems: ['same-engine-check needs the Daily timeline and the Endless preview frames'] };
  const facts = compareMazeFacts(store.mazeFacts?.endless, store.mazeFacts?.daily);
  const problems = [...facts.problems];
  if (String(store.mazeFacts?.daily?.level) !== String(SAME_ENGINE_DAILY_LEVEL)) problems.push(`Daily level ${store.mazeFacts?.daily?.level} is not ${SAME_ENGINE_DAILY_LEVEL} (the onboarding record was written for ${SAME_ENGINE_DAILY_LEVEL})`);
  const notes = [...facts.notes];
  const boardE = e.find((f) => f.label === 'settled')?.board?.css;
  const rect = compareBoardRects(boardE, d.find((f) => f.label === 'settled')?.board?.css, preset);
  problems.push(...rect.problems);
  notes.push(...rect.notes);
  if (!boardE || !store.mazeFacts?.endless) return { shots: [], problems, notes };
  const tile = boardE.w / store.mazeFacts.endless.width;
  const big = 4000;
  const outside = [
    { h: Math.max(0, boardE.y), w: big, x: 0, y: 0 },
    { h: big, w: big, x: 0, y: boardE.y + boardE.h },
    { h: boardE.h, w: Math.max(0, boardE.x), x: 0, y: boardE.y },
    { h: boardE.h, w: big, x: boardE.x + boardE.w, y: boardE.y }
  ].filter((m) => m.w > 0 && m.h > 0);
  const coinMasks = (store.endlessCoinCells ?? []).map((c) => ({ h: tile + 4, w: tile + 4, x: boardE.x + (c.x * tile) - 2, y: boardE.y + (c.y * tile) - 2 }));
  // The Level Preview's "PREVIEW L100" footer tag is Endless preview chrome, not maze: on a short phone (iphone-se) it sits
  // over the board's bottom rows. Masked on its own QA box, padded 3 css px; a missing box on a preview leg is a problem.
  const badge = store.endlessPreviewBadge?.css;
  if (!badge) problems.push('the Endless preview leg reported no "PREVIEW L" tag box (QA getPreviewBadge)');
  const badgeMasks = badge ? [{ h: badge.h + 6, w: badge.w + 6, x: badge.x - 3, y: badge.y - 3 }] : [];
  const overBoard = badge ? overlapOf(badge, boardE) > 0 : false;
  notes.push(`board region compared with ${coinMasks.length} Endless coin tile(s) masked (tile ${tile.toFixed(1)} css px)${overBoard ? ` and the "${store.endlessPreviewBadge.text}" tag, which overlaps the board here` : ''}`);
  coinMasks.push(...(overBoard ? badgeMasks : []));
  let compared = 0;
  for (const fe of e) {
    const fd = d.find((f) => f.label === fe.label);
    if (!STRICT_FRAMES.test(fe.label)) continue;
    if (!fd || !fe.file || !fd.file) { problems.push(`${fe.label}: no Daily frame to compare`); continue; }
    const masks = [...outside, ...coinMasks];
    const px = await diffScreens(fe.file, fd.file, masks, preset.dpr, { strict: true });
    const whole = await diffScreens(fe.file, fd.file, [], preset.dpr, { strict: true });
    const pairOut = fe.file.replace(/__\d+-endless-/, '__same-');
    await sideBySide(fe.file, fd.file, coinMasks, preset.dpr, pairOut);
    writeFileSync(pairOut.replace(/\.png$/, '.json'), JSON.stringify({ coinMasks, px, whole }, null, 1));
    compared += 1;
    if (JSON.stringify(fe.gatesLit) !== JSON.stringify(fd.gatesLit)) problems.push(`${fe.label}: Switch lit state differs: endless ${JSON.stringify(fe.gatesLit)}, daily ${JSON.stringify(fd.gatesLit)}`);
    notes.push(`${fe.label}: board region ${(px.realShare * 100).toFixed(3)}% px differ${px.realBox ? ` in ${JSON.stringify(px.realBox)}` : ''}; whole screen, no mask: ${(whole.realShare * 100).toFixed(3)}%${whole.realBox ? ` in ${JSON.stringify(whole.realBox)}` : ''}`);
    if (px.sizeMismatch) problems.push(`${fe.label}: screenshot sizes differ`);
    else if (px.compared === 0) problems.push(`${fe.label}: no board pixels compared (fail-fast: masks cover the whole board)`);
    else if (px.realShare > MATCH_PIXEL_BUDGET) problems.push(`${fe.label}: ${(px.realShare * 100).toFixed(3)}% of the board region differs (budget ${(MATCH_PIXEL_BUDGET * 100).toFixed(1)}%) in ${JSON.stringify(px.realBox)}`);
  }
  if (compared < 1 + MATCH_MOVES) problems.push(`only ${compared} frames compared (fail-fast: the proof needs the settled frame and ${MATCH_MOVES} move frames)`);
  return { shots: [], problems, notes };
};
const dailyGameFinish = async ({ page, shoot, store }) => {
  await waitForPlay(page).catch(() => undefined);
  const facts = await page.evaluate(() => window.__MAZER_QA__?.getMazeFacts?.() ?? null);
  if (facts?.daily !== true) return { shots: [], skip: 'no running Daily try to play' };
  const resultsOpen = (p) => p.locator('#mazer-daily-results').count().then((n) => n > 0);
  const played = await playToGoal(page, resultsOpen);
  if (played.problem) {
    // Where it stuck, so a failed walk says whether the maze or the walker is at fault.
    const stuck = await page.evaluate(() => {
      const qa = window.__MAZER_QA__;
      const f = qa.getMazeFacts();
      const r = qa.getBoardRect();
      const gates = qa.getBleedGates().map((g) => `${g.x},${g.y}:${g.lit ? 'lit' : 'unlit'}/${g.pathFromPlayer.length > 1 ? 'reach' : 'noreach'}`);
      return `player ${r?.player?.x},${r?.player?.y} goal ${r?.goal?.x},${r?.goal?.y}; keys ${f.keys.collected}/${f.keys.cells.length}; switches [${gates.join(' ')}]; seed ${f.dailySeed}`;
    }).catch((e) => `state unread: ${e.message}`);
    await shoot('daily-stuck');
    return { shots: [], problems: [`${played.problem} (${stuck})`] };
  }
  const route = { length: played.moves };
  await waitFor(page, '#mazer-daily-results', 15000);
  await sleep(MS.settle);
  const b = await boardState(page);
  const problems = [];
  if (!b) problems.push('board state unavailable (runtimeDiagnostics=1 missing?)');
  else if (b.player.x !== b.goal.x || b.player.y !== b.goal.y) problems.push(`player ${JSON.stringify(b.player)} is not on the goal ${JSON.stringify(b.goal)}`);
  const panel = await boxOf(page, '#mazer-daily-results .mazer-confirm-dialog');
  // Zac 2026-12-29 pick B: when the menu covers over half the board the board moves up (camera scroll, shiftY). Before = the
  // same board with the shift added back; after = as drawn.
  const shift = b?.shiftY ?? 0;
  const boardAfter = b?.css ?? null;
  const boardBefore = b ? { ...b.css, y: b.css.y + shift } : null;
  const pct = (box) => (box && panel ? (overlapOf(panel, box) / (box.w * box.h)) * 100 : 0);
  const coveredBefore = pct(boardBefore);
  const coveredAfter = pct(boardAfter);
  store.resultsShot = await shoot('daily-results');
  const goalBottom = b ? b.css.y + (((b.goal.y + 1) / b.rows) * b.css.h) : null;
  const notes = [`${route.length} route moves; results panel ${panel ? `${Math.round(panel.w)}x${Math.round(panel.h)} at y ${Math.round(panel.y)}` : 'missing'}; board ${b ? `y ${Math.round(b.css.y)}-${Math.round(b.css.y + b.css.h)}` : 'missing'}; results menu covers ${coveredBefore.toFixed(1)}% of the board before the shift, ${coveredAfter.toFixed(1)}% after (board moved up ${shift} px)`];
  if (panel && b) {
    if (coveredBefore > 50 && !(shift > 0 && coveredAfter < coveredBefore)) problems.push(`results menu covers ${coveredBefore.toFixed(1)}% of the board but the board did not move up (shift ${shift} px, ${coveredAfter.toFixed(1)}% after)`);
    if (coveredBefore <= 50 && shift !== 0 && !(goalBottom + shift > panel.y + 1)) problems.push(`results menu covers only ${coveredBefore.toFixed(1)}% of the board but the board moved up ${shift} px`);
    if (goalBottom > panel.y + 1) problems.push(`the goal tile (bottom y ${Math.round(goalBottom)}) is under the results menu (top y ${Math.round(panel.y)})`);
    if (b.css.y < -1 && shift > 0 && coveredAfter < 100) notes.push(`board top cropped ${Math.round(-b.css.y)} px so the goal stays in view`);
  }
  if (!panel) problems.push('results menu panel missing');
  return { shots: [], problems, notes };
};
/** The results menu next to an existing menu built from the same kit dialog (the colour-blind prompt). */
const resultsVsMenu = async ({ page, shoot, store, preset }) => {
  if (!store.resultsShot) return { shots: [], skip: 'no results shot to compare' };
  await page.evaluate(async () => {
    const url = (part) => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => n.includes(part)).pop() ?? part;
    const m = await import(url('/src/ui/colourBlind/colourBlindPrompt.ts'));
    const r = document.getElementById('mazer-daily-results');
    if (r) r.style.visibility = 'hidden';
    window.__harnessPrompt = m.mountColourBlindPrompt({ onAnswer: () => undefined });
  });
  await sleep(MS.step);
  const prompt = await shoot('existing-menu');
  if (prompt) await sideBySide(store.resultsShot, prompt, [], preset.dpr, prompt.replace(/__\d+-existing-menu/, '__results-vs-menu'));
  await page.evaluate(() => { window.__harnessPrompt?.close(); const r = document.getElementById('mazer-daily-results'); if (r) r.style.visibility = ''; });
  return { shots: [] };
};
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
  // Zac 2026-12-29: the mode select lines up with the main menu (mode name on MAZER, Enter on TAP TO PLAY, Back X on the
  // menu button), Endless and Daily alike; no "Choose a maze"; the Daily time left is the same lone rainbow chip as
  // Endless's LEVEL N. Box diffs within 1 CSS px, side-by-sides saved for the eye.
  'frontdoor-box-check': async ({ page, preset, shoot }) => {
    const problems = [];
    const notes = [];
    // The mock sign-in resolves after "Mazer is ready" on slow presets (the menu shows LOGIN until then): wait for the
    // TAP TO PLAY label, i.e. for the QA hook to report boxes, then let the redraw settle.
    await page.waitForFunction(() => window.__MAZER_QA__?.getFrontDoorBoxes?.() != null, null, { timeout: 20000 }).catch(() => undefined);
    await sleep(MS.settle);
    const menu = await menuFrontDoorBoxes(page);
    if (menu.missing) return { problems: [`main menu front-door boxes unavailable: ${menu.missing}`], shots: [] };
    const menuFile = await shoot('frontdoor-menu');
    await openModeSelect(page);
    await sleep(MS.step);
    const slides = {};
    for (const id of ['endless', 'daily']) {
      for (let i = 0; i < 12 && (await activeMode(page)) !== id; i += 1) { await page.keyboard.press('ArrowRight'); await sleep(350); }
      if ((await activeMode(page)) !== id) { problems.push(`no ${id} slide in the mode rail`); continue; }
      await sleep(MS.step);
      slides[id] = { boxes: await modeSelectFrontDoorBoxes(page), file: await shoot(`frontdoor-${id}`) };
    }
    const kinds = { menu: 'box', play: 'box', title: 'word' };
    for (const [id, slide] of Object.entries(slides)) {
      const b = slide.boxes;
      if (b.kicker) problems.push(`${id}: "Choose a maze" (the kicker) is still on screen`);
      const vsMenu = compareFrontDoorBoxes(menu, b, kinds, { candidate: `${id} mode select`, reference: 'main menu' });
      problems.push(...vsMenu.problems.map((p) => `${id} vs main menu: ${p}`));
      notes.push(...vsMenu.notes.map((n) => `${id} vs main menu: ${n}`));
      if (!b.chip?.fx) problems.push(`${id}: the stat is not one rainbow glyph chip (${b.chips} chip(s), ${JSON.stringify(b.chip?.text ?? null)})`);
    }
    if (slides.endless && slides.daily) {
      const ed = compareFrontDoorBoxes(slides.endless.boxes, slides.daily.boxes, { ...kinds, chip: 'word' }, { candidate: 'daily', reference: 'endless' });
      problems.push(...ed.problems.map((p) => `endless vs daily: ${p}`));
      notes.push(...ed.notes.map((n) => `endless vs daily: ${n}`));
      if (!/^ENDS \d{2}:\d{2}$/i.test(slides.daily.boxes.chip?.text ?? '')) problems.push(`daily time left is not "ENDS HH:MM": ${JSON.stringify(slides.daily.boxes.chip?.text ?? null)}`);
      else notes.push(`daily time left reads ${JSON.stringify(slides.daily.boxes.chip.text)}; endless reads ${JSON.stringify(slides.endless.boxes.chip?.text ?? null)}`);
    }
    if (menuFile && slides.endless?.file && slides.daily?.file) {
      const pairMenu = menuFile.replace(/__\d+-frontdoor-menu\.png$/, '__frontdoor-menu-vs-endless.png');
      const pairModes = menuFile.replace(/__\d+-frontdoor-menu\.png$/, '__frontdoor-endless-vs-daily.png');
      await sideBySide(menuFile, slides.endless.file, [], preset.dpr, pairMenu);
      await sideBySide(slides.endless.file, slides.daily.file, [], preset.dpr, pairModes);
      notes.push(`side by side: ${pairMenu}, ${pairModes}`);
    }
    return { notes, problems, shots: [] };
  },
  // Coin shop (on by default; ?shop=preview for the in-memory wallet): the dropdown rows are canvas-drawn, so the tap is a position (the Menu button at the top right, then the Shop row, css px of the 390-wide layout), verified by the sheet mounting.
  'open-shop': async ({ page, preset }) => {
    const w = preset.width;
    // The harness safe-area inset moves the canvas header on most presets but not on WebKit: try the inset first, then none.
    const tops = preset.engine === 'webkit' ? [0, preset.insets?.top ?? 0] : [preset.insets?.top ?? 0, 0];
    // DPR 3 presets draw the dropdown late: retry the two taps (menu button, then the Shop row) before giving up.
    let opened = false;
    for (let attempt = 0; attempt < 4 && !opened; attempt += 1) {
      const top = tops[attempt % 2];
      await page.mouse.click(w - 55, 30 + top);
      await sleep(MS.settle * (Math.floor(attempt / 2) + 1));
      await page.mouse.click(w - 190, 218 + top);
      try { await waitFor(page, '.mazer-shop', 9000); opened = true; } catch { await page.keyboard.press('Escape'); await sleep(MS.step); }
    }
    if (!opened) return { shots: [], skip: 'Shop row not reachable at the assumed dropdown position (shop off or another layout)' };
    await sleep(MS.step);
    const items = page.locator('.mazer-shop__item');
    if (await items.count() > 1) await items.nth(1).click({ timeout: 5000 });
    await sleep(MS.step);
    return { shots: ['shop-open'] };
  },
  // Buy (arm, confirm) and wear the selected shop item, then report the accent the page now carries. Mock server only.
  'shop-equip': async ({ page }) => {
    const notes = [];
    const problems = [];
    const selected = page.locator('.mazer-shop__item[aria-pressed="true"]').first();
    const id = await selected.getAttribute('data-item-id').catch(() => null);
    if (!id) return { notes, problems: ['shop-equip: no item is selected'], shots: [] };
    for (let i = 0; i < 4; i += 1) {
      if ((await page.locator(`.mazer-shop__item[data-item-id="${id}"]`).first().getAttribute('data-state')) === 'wearing') break;
      await page.locator('.mazer-shop__action').first().click({ timeout: 5000 }).catch(() => undefined);
      await sleep(MS.step);
    }
    const state = await page.locator(`.mazer-shop__item[data-item-id="${id}"]`).first().getAttribute('data-state');
    if (state !== 'wearing') problems.push(`shop-equip: ${id} is "${state}" after buy + equip, expected "wearing"`);
    const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--mazer-token-color-semantic-info').trim());
    notes.push(`shop-equip: ${id} ${state}; page accent var = ${accent || '(default token)'}`);
    return { notes, problems, shots: ['shop-equipped'] };
  },
  'close-shop': async ({ page }) => {
    // The full-height shell has a back arrow, the plain sheet a Close button; Escape is the last resort. The sheet animates out, so wait for it to leave.
    const closer = page.locator('.mazer-shop .mazer-mail__sheet-back, .mazer-shop .mazer-mail__close').first();
    if (await closer.count()) await closer.click({ timeout: 5000 }).catch(() => page.keyboard.press('Escape')); else await page.keyboard.press('Escape');
    for (let i = 0; i < 12 && (await page.locator('.mazer-shop').count()) > 0; i += 1) await sleep(MS.step);
    const left = await page.locator('.mazer-shop').count();
    return { notes: [`close-shop: sheet ${left === 0 ? 'closed' : 'STILL OPEN'}`], problems: left === 0 ? [] : ['close-shop: the shop sheet did not close'], shots: ['menu-after-shop'] };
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
    const enter = page.locator('[data-daily-action="enter"]').first();
    if (await enter.count() === 0) return { shots: [], skip: 'no Enter button on this daily state' };
    await enter.click({ timeout: 5000 });
    await waitFor(page, '[data-daily-move]', 8000);
    await sleep(MS.step);
    return { shots: ['daily-playing'] };
  },
  'daily-play-finish': async ({ page }) => {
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
  'enter-timeline-endless': enterTimeline('endless'),
  'enter-timeline-daily': enterTimeline('daily'),
  reload: async ({ page }) => {
    await page.goto(page.url(), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__MAZER_TEST__ !== undefined, null, { timeout: 15000 });
    await waitFor(page, 'canvas', 20000);
    return { shots: [] };
  },
  // Same-engine proof: the next load plays Endless at the Daily try's own seed and level (?mazeSeed, ?previewLevel).
  // Same-engine proof: both loads share one onboarding state. The level-preview load reads a player who reached the level
  // by the schedule (every hazard met and introduced); this writes that same record for the signed-in test account before
  // the Daily try, so neither side shows a first-time Key notice or hint the other lacks. same-engine-check fails if the
  // Daily level is not SAME_ENGINE_DAILY_LEVEL.
  'seed-exposure-daily-level': async ({ page }) => {
    const ok = await page.evaluate((level) => window.__MAZER_QA__?.seedHazardExposureAtLevel?.(level) ?? false, SAME_ENGINE_DAILY_LEVEL);
    return ok
      ? { notes: [`key-onboarding record written as a player who reached level ${SAME_ENGINE_DAILY_LEVEL}`], shots: [] }
      : { problems: ['seed-exposure-daily-level: the onboarding record could not be written'], shots: [] };
  },
  'reload-as-endless': async ({ page, store }) => {
    const f = store.mazeFacts?.daily;
    if (f?.daily !== true || f.level === null || typeof f.dailySeed !== 'number') return { shots: [], problems: ['reload-as-endless: no Daily maze facts to copy the seed and level from'] };
    const u = new URL(page.url());
    // The seed the Daily try handed the generator (not the built maze's own seed, which the generator picked from it).
    u.searchParams.set('mazeSeed', String(f.dailySeed));
    u.searchParams.set('previewLevel', String(f.level));
    await page.goto(u.toString(), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__MAZER_TEST__ !== undefined, null, { timeout: 15000 });
    await waitFor(page, 'canvas', 20000);
    return { notes: [`reloaded as Endless with mazeSeed=${f.dailySeed} previewLevel=${f.level}`], shots: [] };
  },
  // The level-preview load boots straight into play (no menu, no Enter): settle it like enterTimeline does, then the
  // settled frame, the maze facts and the same first moves of the game's own shortest path.
  'endless-preview-settled': async ({ page, preset, shoot, store }) => {
    await waitForPlay(page);
    await page.evaluate(() => window.__MAZER_QA__?.holdBackdropColour?.(true, 0)); await page.evaluate(() => window.__MAZER_QA__?.holdPlayerColour?.(true));
    if (!preset.touch) { await page.mouse.move(3, preset.height - 3); await page.mouse.move(1, preset.height - 1); }
    await sleep(MS.settle);
    const notes = [];
    for (let i = 0; i < 3; i += 1) {
      const notice = page.locator('.mazer-inflow-notice--open .mazer-status-banner__action').first();
      if (!(await notice.count() > 0 && await notice.isVisible())) break;
      notes.push(`endless: intro notice "${(await page.locator('.mazer-inflow-notice--open .mazer-status-banner__heading').first().textContent().catch(() => '')) ?? ''}" dismissed`);
      await notice.click({ timeout: 4000 }).catch(() => undefined);
      await sleep(MS.settle);
    }
    const frames = [];
    const grab = async (label) => {
      const file = await shoot(`endless-${label}`);
      frames.push({ board: await boardState(page), dom: await page.evaluate(DOM_SIGNATURE_FN), file, gatesLit: await page.evaluate(() => (window.__MAZER_QA__?.getBleedGates?.() ?? []).map((g) => g.lit)), label });
    };
    const guideWait = await waitPastSwitchGuide(page);
    if (guideWait > 0) notes.push(`endless: waited ${Math.round(guideWait)} ms past the Switch guide showing before the settled frame`);
    await grab('settled');
    store.mazeFacts = { ...(store.mazeFacts ?? {}), endless: await page.evaluate(() => window.__MAZER_QA__?.getMazeFacts?.() ?? null) };
    notes.push(`endless: page query ${await page.evaluate(() => window.location.search)}`);
    store.endlessCoinCells = await page.evaluate(() => window.__MAZER_QA__?.getCoinDiagnostics?.()?.cells ?? []);
    store.endlessPreviewBadge = await page.evaluate(() => {
      const b = window.__MAZER_QA__?.getPreviewBadge?.();
      const r = window.__MAZER_QA__?.getBoardRect?.();
      const c = document.querySelector('canvas')?.getBoundingClientRect();
      if (!b || !r || !c) return null;
      const sx = c.width / r.gameW;
      const sy = c.height / r.gameH;
      return { text: b.text, css: { h: b.h * sy, w: b.w * sx, x: c.x + (b.x * sx), y: c.y + (b.y * sy) } };
    });
    const leg = await nextLeg(page);
    const letters = pathLetters(leg.path, MATCH_MOVES);
    const problems = letters.length < MATCH_MOVES ? [`endless: only ${letters.length} moves toward the ${leg.target} (fail-fast: the match needs ${MATCH_MOVES})`] : [];
    for (let i = 0; i < letters.length; i += 1) {
      if (!(await stepArrow(page, letters[i]))) { problems.push(`endless move ${i + 1} (${letters[i]}) did not move the player`); break; }
      await sleep(MS.step);
      await grab(`move${i + 1}`);
    }
    store.timelines = { ...(store.timelines ?? {}), endless: frames };
    return { notes, problems, shots: [] };
  },
  'same-engine-check': sameEngineCheck,
  'match-check': matchCheck,
  'build-in-check': buildInCheck,
  'daily-game-finish': dailyGameFinish,
  'results-vs-menu': resultsVsMenu,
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

// Mode parity (scripts/test-harness/parity/): loads two modes in this same emulation and compares measured facts.
DRIVE_STEPS.parity = (h) => runParityStep(h);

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
  // The match proof compares two page loads: reduced motion keeps the seeded star field still, so the stars line up.
  if (scenario.drive?.some((step) => step === 'match-check' || step === 'same-engine-check')) await page.emulateMedia({ reducedMotion: 'reduce' });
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
  const store = {};
  const shoot = async (label) => {
    const m = await measure(page);
    const file = `${scenario.id}__${result.steps.length + 1}-${label}.png`.replace(/[^\w.-]/g, '_');
    if (shots) await page.screenshot({ path: join(dir, file), fullPage: false }).catch((e) => result.problems.push(`screenshot ${label}: ${e.message}`));
    const bad = m.boxes.filter((b) => b.outside);
    if (m.overflowX) result.problems.push(`${label}: horizontal overflow`);
    if (bad.length > 0) result.problems.push(`${label}: outside viewport ${bad.map((b) => b.selector).join(', ')}`);
    result.steps.push({ label, file: shots ? `${preset.id}/${file}` : null, cls: Number(m.cls.toFixed(4)), boxes: m.boxes });
    result.cls = Math.max(result.cls, m.cls);
    return shots ? join(dir, file) : null;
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
      try { out = await step({ page, ctx, preset, scenario, result, dir, baseUrl, root: ROOT, drive: DRIVE_STEPS, store, shoot, helpers: { openModeSelect, activeMode, clickSel } }); } catch (e) { result.problems.push(`step ${stepId} failed: ${String(e.message).split('\n')[0]}`); break; }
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
    const rc = args.receipt ? writeRunReceipt({ root: ROOT, results, presets, outDir, shots: args.shots }) : { skipped: '--no-receipt (a partial run must not overwrite the emulation receipt)' };
    console.log(rc.receipt ? `receipt: ${rc.outPath} (exitStatus ${rc.receipt.exitStatus})` : `receipt NOT written: ${rc.skipped}`);
    process.exitCode = counts.fail > 0 || (rc.receipt?.exitStatus ?? 0) !== 0 ? 1 : 0;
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
