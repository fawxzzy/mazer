/**
 * Mode parity: manifest loading, the parity-receipt.v1 receipt and the changed-variant gate. No browser here.
 *
 * Receipt (.playbook/parity-receipt.json, gitignored like the emulation receipt; it names the commit it ran on):
 *   { schema: 'parity-receipt.v1', sha, createdAt, status: 'pass' | 'fail',
 *     results: [{ id, variant, baseline, viewport, engine, sha, createdAt, status: 'pass' | 'fail', knownFailing, checks[], diffs[], screenshots[] }] }
 * Top-level `status` is 'fail' when any result failed and is not marked knownFailing. A knownFailing result keeps
 * status 'fail' (the truth) and `knownFailing: true`; it never turns the receipt red, and a knownFailing result that PASSES is
 * itself a failure (the mark must be removed: the ratchet only moves one way).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PARITY_CHECK_IDS } from './compare.mjs';

export const PARITY_RECEIPT_SCHEMA = 'parity-receipt.v1';
export const PARITY_RECEIPT_PATH = '.playbook/parity-receipt.json';
export const MANIFEST_PATH = 'docs/emulation-harness.json';

export const readManifest = (root) => JSON.parse(readFileSync(join(root, MANIFEST_PATH), 'utf8').replace(/^﻿/, ''));

/** Validates parityModes; returns the list or throws one error naming every problem. */
export const loadParityModes = (root, manifest = readManifest(root)) => {
  const modes = manifest.parityModes;
  const problems = [];
  if (!Array.isArray(modes) || modes.length === 0) throw new Error(`${MANIFEST_PATH}: parityModes must be a non-empty array`);
  const ids = new Set();
  for (const m of modes) {
    const tag = m?.id ?? '(no id)';
    if (typeof m?.id !== 'string' || !/^[a-z0-9-]+$/.test(m.id)) problems.push(`${tag}: id must be lower-case words`);
    if (ids.has(m?.id)) problems.push(`${tag}: duplicate id`);
    ids.add(m?.id);
    for (const k of ['variant', 'baseline']) if (typeof m?.[k] !== 'string' || m[k].length === 0) problems.push(`${tag}: ${k} (a mode id from the mode rail) is required`);
    if (!Array.isArray(m?.viewports) || m.viewports.length === 0) problems.push(`${tag}: viewports must list preset ids`);
    if (!Array.isArray(m?.variantPaths) || m.variantPaths.length === 0) problems.push(`${tag}: variantPaths must list the repo path prefixes that make up the variant`);
    for (const a of m?.allowedDiffs ?? []) {
      if (!PARITY_CHECK_IDS.includes(a?.check)) problems.push(`${tag}: allowedDiffs names unknown check "${a?.check}"`);
      if (typeof a?.reason !== 'string' || a.reason.trim().length < 10) problems.push(`${tag}: allowedDiffs "${a?.check}" needs a reason`);
    }
    if (m?.knownFailing && (typeof m.knownFailing.reason !== 'string' || m.knownFailing.reason.length < 10 || typeof m.knownFailing.clearWhen !== 'string')) problems.push(`${tag}: knownFailing needs reason and clearWhen`);
    if (!m?.control && !m?.generator) problems.push(`${tag}: generator is required unless control: true`);
  }
  if (problems.length > 0) throw new Error(`${MANIFEST_PATH} parityModes:\n- ${problems.join('\n- ')}`);
  return modes;
};

const gitHead = (root) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim().toLowerCase();

/** One receipt row. `status` is the measured truth (a known failure stays 'fail'); `knownFailing` is the manifest mark that says a fail is expected. */
export const resultFrom = ({ mode, viewport, engine, comparison, screenshots, sha, now = new Date() }) => ({
  id: mode.id,
  variant: mode.variant,
  baseline: mode.baseline,
  viewport,
  engine,
  sha,
  createdAt: now.toISOString(),
  status: comparison.status,
  knownFailing: Boolean(mode.knownFailing),
  checks: comparison.checks,
  diffs: comparison.diffs,
  screenshots
});

/** Receipt-level verdict from its results. `problems` lists every reason it is red (a known failure is not one). */
export const judgeReceipt = (receipt) => {
  const problems = [];
  for (const r of receipt.results) {
    if (r.status === 'fail' && !r.knownFailing) problems.push(`${r.id} @ ${r.viewport}: ${r.diffs.filter((d) => !d.allowed).map((d) => d.check).join(', ') || 'failed'}`);
    if (r.status === 'pass' && r.knownFailing) problems.push(`${r.id} @ ${r.viewport}: marked knownFailing but now passes: remove knownFailing from the manifest`);
  }
  return { status: problems.length === 0 ? 'pass' : 'fail', problems };
};

/**
 * Adds one result to .playbook/parity-receipt.json (replacing the same id + viewport); a receipt from another commit is
 * dropped first, so the file never mixes shas. Returns the receipt written.
 */
export const mergeParityResult = (root, result, now = new Date()) => {
  const path = join(root, PARITY_RECEIPT_PATH);
  let receipt = null;
  if (existsSync(path)) {
    try { receipt = JSON.parse(readFileSync(path, 'utf8')); } catch { receipt = null; }
  }
  if (!receipt || receipt.schema !== PARITY_RECEIPT_SCHEMA || receipt.sha !== result.sha) receipt = { schema: PARITY_RECEIPT_SCHEMA, sha: result.sha, createdAt: now.toISOString(), status: 'pass', results: [] };
  receipt.results = receipt.results.filter((r) => !(r.id === result.id && r.viewport === result.viewport));
  receipt.results.push(result);
  receipt.createdAt = now.toISOString();
  const verdict = judgeReceipt(receipt);
  receipt.status = verdict.status;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(receipt, null, 2)}\n`);
  return receipt;
};

const matchesPrefix = (file, prefixes) => prefixes.some((p) => file === p || file.startsWith(p));

/** Repo files changed against `base` (committed + working tree), posix paths. */
export const changedFiles = (root, base) => {
  const run = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').map((s) => s.trim()).filter(Boolean);
  const committed = run(['diff', '--name-only', `${base}...HEAD`]);
  const dirty = run(['diff', '--name-only', 'HEAD']);
  const untracked = run(['ls-files', '--others', '--exclude-standard']);
  return [...new Set([...committed, ...dirty, ...untracked])];
};

/** Files that count as "the parity machinery itself changed": every mode must then have a fresh receipt. */
export const PARITY_CODE_PREFIXES = ['scripts/test-harness/parity/', 'scripts/test-harness/parity-run.mjs', 'docs/emulation-harness.json'];

/**
 * The gate: for every parity mode whose variant files changed (or when the parity code changed), `.playbook/parity-receipt.json`
 * must exist, be for the current HEAD, hold a result for every manifest viewport, and have no unexpected failure.
 * Returns { ok, applicable, lines[], problems[] }. A known failure passes with a warning line.
 */
export const checkParityGate = ({ root, base = 'origin/main', changed, head }) => {
  const modes = loadParityModes(root);
  const files = changed ?? changedFiles(root, base);
  const sha = head ?? gitHead(root);
  const touchedCode = files.some((f) => matchesPrefix(f, PARITY_CODE_PREFIXES));
  const affected = modes.filter((m) => touchedCode || files.some((f) => matchesPrefix(f, m.variantPaths)));
  const lines = [];
  const problems = [];
  if (affected.length === 0) return { ok: true, applicable: false, lines: ['parity gate: no variant-mode file changed, nothing required'], problems };
  const path = join(root, PARITY_RECEIPT_PATH);
  if (!existsSync(path)) {
    problems.push(`parity receipt missing (${PARITY_RECEIPT_PATH}); run: npm run test:parity`);
    return { ok: false, applicable: true, lines, problems };
  }
  let receipt;
  try { receipt = JSON.parse(readFileSync(path, 'utf8')); } catch { problems.push(`parity receipt is not valid JSON (${PARITY_RECEIPT_PATH})`); return { ok: false, applicable: true, lines, problems }; }
  if (receipt.schema !== PARITY_RECEIPT_SCHEMA) problems.push(`parity receipt schema is ${receipt.schema}, expected ${PARITY_RECEIPT_SCHEMA}`);
  if (receipt.sha !== sha) problems.push(`parity receipt is for ${String(receipt.sha).slice(0, 8)}, HEAD is ${sha.slice(0, 8)}: rerun npm run test:parity on this commit`);
  for (const m of affected) {
    for (const vp of m.viewports) {
      const r = receipt.results?.find((x) => x.id === m.id && x.viewport === vp);
      if (!r) { problems.push(`parity receipt has no result for ${m.id} @ ${vp}`); continue; }
      if (r.status === 'fail' && !r.knownFailing) problems.push(`${m.id} @ ${vp}: parity FAILED (${r.diffs.filter((d) => !d.allowed).map((d) => d.check).join(', ')})`);
      else if (r.status === 'fail') lines.push(`WARN ${m.id} @ ${vp}: known-failing parity (${m.knownFailing?.reason ?? 'see manifest'})`);
      else if (r.knownFailing) problems.push(`${m.id} @ ${vp}: marked knownFailing but passes: remove the mark`);
      else lines.push(`ok   ${m.id} @ ${vp}: parity pass`);
    }
  }
  return { ok: problems.length === 0, applicable: true, lines, problems };
};
