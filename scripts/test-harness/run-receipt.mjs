/**
 * Turns a finished test-harness run into the `emulation-receipt.v1` receipt the Playbook rule requireEmulationHarness
 * (requireReceipt) reads. Pure input -> receipt call (plus the file write in emulation-receipt.mjs); no browsers here, so
 * tests/test-harness/emulationReceipt.test.ts can drive it. The receipt lives at .playbook/emulation-receipt.json, which
 * is gitignored on purpose: it names the commit it ran on, so verify reads it in the same job (or workspace) as the run.
 */
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { writeEmulationReceipt } from './emulation-receipt.mjs';

export const MANIFEST = 'docs/emulation-harness.json';
export const CLS_BUDGET = 0.25;

/**
 * results: runCase results ({ preset, scenario, status, problems, steps: [{ file }], cls }); presets: the preset rows driven.
 * Returns { receipt, outPath } or { skipped: reason }. Never throws: a run without a receipt makes verify say receipt-missing.
 */
export const writeRunReceipt = ({ root, results, presets, outDir, shots, now, appSha }) => {
  if (!shots) return { skipped: 'no screenshots (--no-shots), so there is nothing to hash' };
  const rel = relative(root, resolve(outDir));
  if (rel.startsWith('..') || isAbsolute(rel)) return { skipped: `--out is outside the repo (${outDir}); screenshot paths must be repo-relative` };
  const prefix = rel.split(sep).join('/');
  const screenshots = results.flatMap((r) => r.steps.filter((st) => st.file).map((st) => `${prefix}/${st.file}`));
  const devices = presets
    .filter((p) => results.some((r) => r.preset === p.id))
    .map((p) => ({ name: p.id, category: p.category, engine: p.engine, passed: results.filter((r) => r.preset === p.id).every((r) => r.status !== 'FAIL') }));
  try {
    return writeEmulationReceipt({
      repoRoot: root,
      manifest: MANIFEST,
      devices,
      scenarios: [...new Set(results.map((r) => r.scenario))],
      screenshots,
      cls: { value: Number(Math.max(0, ...results.map((r) => r.cls)).toFixed(4)), budget: CLS_BUDGET },
      consoleErrors: results.flatMap((r) => r.problems).filter((p) => /^(console|pageerror) /.test(p)).length,
      now,
      appSha
    });
  } catch (e) {
    return { skipped: String(e.message).split('\n').slice(0, 4).join(' ') };
  }
};
