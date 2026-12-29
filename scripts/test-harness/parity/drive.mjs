/**
 * Mode parity: the `parity` drive step of scripts/test-harness/run.mjs (scenario `mode-parity`).
 *
 * For every manifest entry (docs/emulation-harness.json parityModes) that lists this preset as a viewport it loads the
 * SAME test-mode state twice in the same emulated device (same clock, same mock server, same preset), once per mode,
 * starts each mode the way a player does (mode rail -> Play -> any Enter button), measures facts (probe.mjs), runs the
 * match check (compare.mjs + importGraph.mjs), writes parity-<variant>-vs-<baseline>.png next to the preset's screenshots
 * and merges the result into .playbook/parity-receipt.json (receipt.mjs). A mismatch is a problem on the case (FAIL)
 * unless the entry is marked knownFailing, in which case it is a SKIP line that says so (never a quiet pass).
 */
import { join } from 'node:path';
import { compareFacts, unallowedDiffs } from './compare.mjs';
import { checkGeneratorPath } from './importGraph.mjs';
import { foldTrace, installTrace, probeFacts, stopTrace } from './probe.mjs';
import { loadParityModes, mergeParityResult, resultFrom } from './receipt.mjs';
import { sideBySidePng } from './sideBySide.mjs';
import { execFileSync } from 'node:child_process';

const SETTLE_TIMEOUT_MS = 9000;
const AFTER_SETTLE_MS = 700;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** URL of one leg: the mode-parity scenario state plus the flags of this leg. */
export const legUrl = (baseUrl, mode, flags) => {
  const p = new URLSearchParams();
  p.set('testmode', 'mode-parity');
  if (mode.clock) p.set('clock', mode.clock);
  for (const [k, v] of Object.entries({ ...(mode.commonFlags ?? {}), ...(flags ?? {}) })) p.set(`flag.${k}`, v);
  return `${baseUrl}/?${p.toString()}`;
};

const gotoMode = async (h, modeId) => {
  const { page, helpers } = h;
  await helpers.openModeSelect(page);
  for (const key of ['ArrowRight', 'ArrowLeft']) {
    for (let i = 0; i < 12 && (await helpers.activeMode(page)) !== modeId; i += 1) { await page.keyboard.press(key); await sleep(350); }
    if ((await helpers.activeMode(page)) === modeId) return true;
  }
  return false;
};

/** Starts one mode and returns { facts, png, notes }. */
const runLeg = async (h, mode, modeId, flags, enterSelectors, label) => {
  const { page, helpers, dir, preset } = h;
  const notes = [];
  await page.goto(legUrl(h.baseUrl, mode, flags), { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__MAZER_TEST__ !== undefined, null, { timeout: 15000 });
  await h.drive['wait-menu']({ page });
  await page.evaluate(installTrace);
  if (!(await gotoMode(h, modeId))) { notes.push(`mode "${modeId}" is not in the mode rail`); }
  else {
    await helpers.clickSel(page, '[data-mode-select-play]');
    for (const sel of enterSelectors ?? []) {
      try { await page.locator(sel).first().click({ timeout: 8000 }); } catch { notes.push(`enter control ${sel} not found`); }
    }
  }
  const t0 = Date.now();
  // Settled: the play scene finished its build-in, or the mode's own DOM screen is up and has stopped changing.
  while (Date.now() - t0 < SETTLE_TIMEOUT_MS) {
    const last = await page.evaluate(() => window.__parityTrace?.samples.at(-1) ?? null);
    if (last && ((last.mode === 'play' && last.phase === 'settled') || last.dom)) break;
    await sleep(150);
  }
  await sleep(AFTER_SETTLE_MS);
  const samples = await page.evaluate(stopTrace);
  const facts = await page.evaluate(probeFacts);
  const folded = foldTrace(samples);
  facts.buildIn = folded.buildIn;
  facts.label = folded.label;
  facts.roles = [...new Set([...facts.roles, ...folded.extraRoles])].sort();
  const png = join(dir, `parity-leg-${label}-${modeId}.png`);
  await page.screenshot({ path: png, fullPage: false });
  return { facts, png, notes, samples: samples.length };
};

const gitHead = (root) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim().toLowerCase();

/** The drive step. h = { page, ctx, preset, scenario, result, dir, baseUrl, root, drive, helpers }. */
export const runParityStep = async (h) => {
  const modes = loadParityModes(h.root).filter((m) => m.viewports.includes(h.preset.id));
  if (modes.length === 0) return { shots: [], skip: `no parity mode lists viewport ${h.preset.id}` };
  const sha = gitHead(h.root);
  for (const mode of modes) {
    const base = await runLeg(h, mode, mode.baseline, mode.baselineFlags, mode.baselineEnterSelectors, 'baseline');
    const variant = await runLeg(h, mode, mode.variant, mode.variantFlags, mode.variantEnterSelectors, 'variant');
    const generatorGraph = mode.control
      ? { ok: true, baseline: 'same mode', variant: 'same mode', violations: [] }
      : checkGeneratorPath({ root: h.root, generator: mode.generator });
    const comparison = compareFacts(base.facts, variant.facts, { allowedDiffs: mode.allowedDiffs, generatorGraph });
    const name = `parity-${mode.variant}-vs-${mode.baseline}${mode.control ? '-control' : ''}.png`;
    const out = join(h.dir, name);
    await sideBySidePng({ browser: h.ctx.browser(), baselinePng: base.png, variantPng: variant.png, baselineLabel: mode.baseline, variantLabel: mode.variant, comparison, outPath: out });
    h.result.steps.push({ label: `parity-${mode.id}`, file: `${h.preset.id}/${name}`, cls: 0, boxes: [] });
    const row = resultFrom({ mode, viewport: h.preset.id, engine: h.preset.engine, comparison, screenshots: [`${h.preset.id}/${name}`], sha });
    row.facts = { baseline: base.facts, variant: variant.facts };
    row.notes = [...base.notes.map((n) => `baseline: ${n}`), ...variant.notes.map((n) => `variant: ${n}`)];
    mergeParityResult(h.root, row);
    const bad = unallowedDiffs(comparison);
    const summary = bad.map((d) => `${d.check} (${d.baseline} vs ${d.variant})`).join('; ');
    if (comparison.status === 'fail' && mode.knownFailing) h.result.skips.push(`KNOWN-FAILING parity ${mode.id}: ${bad.length} unallowed diff(s): ${summary} [${mode.knownFailing.reason}]`);
    else if (comparison.status === 'fail') h.result.problems.push(`parity ${mode.id} FAILED: ${summary}`);
    else if (mode.knownFailing) h.result.problems.push(`parity ${mode.id} passes but is marked knownFailing: remove the mark (${mode.knownFailing.clearWhen})`);
    for (const n of row.notes) h.result.skips.push(`parity ${mode.id}: ${n}`);
  }
  return { shots: [] };
};
