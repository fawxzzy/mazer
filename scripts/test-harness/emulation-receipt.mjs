// Writes an `emulation-receipt.v1` file from the results of a repo's own emulation playthrough.
//
// Dependency-free on purpose (node: built-ins only, no Playwright): a repo's playthrough script drives the
// browsers, then passes what it saw to writeEmulationReceipt(). Copy this single file into the repo (or vendor
// it) and import it from the playthrough script. Contract: packages/contracts/src/emulation-receipt.schema.json;
// reader: the opt-in verify rule requireEmulationHarness (requireReceipt). Docs: docs/EMULATION_HARNESS.md.
//
//   import { writeEmulationReceipt } from './emulation-receipt.mjs';
//   const { receipt, outPath } = writeEmulationReceipt({
//     repoRoot: process.cwd(),
//     manifest: 'docs/emulation-harness.json',
//     devices: [{ name: 'iPhone SE', category: 'iphone-small', engine: 'chromium', passed: true }, ...],
//     scenarios: ['home', 'level-30'],
//     screenshots: ['test-results/emulation/home-iphone-small.png', ...],   // repo-relative, must exist
//     cls: { value: 0.02, budget: 0.1 },
//     consoleErrors: 0
//   });
//   process.exitCode = receipt.exitStatus;   // 0 only when every device passed, CLS is in budget, no console errors
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const EMULATION_RECEIPT_SCHEMA = 'emulation-receipt.v1';
export const DEFAULT_EMULATION_RECEIPT_PATH = '.playbook/emulation-receipt.json';

export class EmulationReceiptInputError extends Error {
  constructor(problems) {
    super(`Cannot write the emulation receipt:\n- ${problems.join('\n- ')}`);
    this.name = 'EmulationReceiptInputError';
    this.problems = problems;
  }
}

const nonEmpty = (value) => typeof value === 'string' && value.trim().length > 0;
const posix = (value) => value.replace(/\\/g, '/');

/** Full 40-hex HEAD commit of `cwd`. Throws when `cwd` is not a git checkout. */
export const resolveAppSha = (cwd) =>
  execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024
  })
    .trim()
    .toLowerCase();

/** Lowercase hex SHA-256 of a file's bytes. */
export const hashFile = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/**
 * Validates the playthrough's results and builds the receipt object (no file is written). Throws
 * EmulationReceiptInputError listing every problem: a receipt must never be written from results that
 * cannot be trusted (a screenshot that is not on disk, a device with no engine, a non-numeric CLS).
 * Red results are NOT an input error: they produce a receipt with exitStatus 1, so the verify rule can
 * report the real reason.
 */
export const buildEmulationReceipt = (results) => {
  const problems = [];
  const repoRoot = path.resolve(results.repoRoot ?? process.cwd());

  const appSha = (results.appSha ?? (() => {
    try {
      return resolveAppSha(repoRoot);
    } catch {
      return '';
    }
  })()).toLowerCase();
  if (!/^[0-9a-f]{40}$/.test(appSha)) problems.push('appSha must be a full 40-character commit sha (pass appSha, or run inside a git checkout).');
  if (!nonEmpty(results.manifest)) problems.push('manifest must be the repo-relative manifest path.');

  const devices = Array.isArray(results.devices) ? results.devices : [];
  if (devices.length === 0) problems.push('devices must be a non-empty array of { name, category, engine, passed }.');
  devices.forEach((device, index) => {
    for (const key of ['name', 'category', 'engine']) {
      if (!nonEmpty(device?.[key])) problems.push(`devices[${index}].${key} must be a non-empty string.`);
    }
    if (typeof device?.passed !== 'boolean') problems.push(`devices[${index}].passed must be a boolean.`);
  });

  const scenarios = Array.isArray(results.scenarios) ? results.scenarios : [];
  if (scenarios.length === 0 || !scenarios.every(nonEmpty)) problems.push('scenarios must be a non-empty array of scenario names.');

  const shotPaths = (Array.isArray(results.screenshots) ? results.screenshots : []).map((shot) => (typeof shot === 'string' ? shot : shot?.path));
  if (shotPaths.length === 0) problems.push('screenshots must be a non-empty array of repo-relative file paths.');
  const screenshots = [];
  shotPaths.forEach((rel, index) => {
    if (!nonEmpty(rel)) return problems.push(`screenshots[${index}] must be a repo-relative file path.`);
    const absolute = path.resolve(repoRoot, rel);
    const inside = path.relative(repoRoot, absolute);
    if (inside.startsWith('..') || path.isAbsolute(inside)) return problems.push(`screenshots[${index}] is outside the repo: ${rel}`);
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) return problems.push(`screenshots[${index}] does not exist: ${rel}`);
    screenshots.push({ path: posix(inside), sha256: hashFile(absolute) });
  });

  const clsValue = results.cls?.value;
  const clsBudget = results.cls?.budget;
  const okNumber = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  if (!okNumber(clsValue)) problems.push('cls.value must be a finite number >= 0.');
  if (!okNumber(clsBudget)) problems.push('cls.budget must be a finite number >= 0.');
  if (!Number.isInteger(results.consoleErrors) || results.consoleErrors < 0) problems.push('consoleErrors must be an integer >= 0.');

  if (problems.length > 0) throw new EmulationReceiptInputError(problems);

  const clsPassed = clsValue <= clsBudget;
  const green = devices.every((device) => device.passed) && clsPassed && results.consoleErrors === 0;
  return {
    schema: EMULATION_RECEIPT_SCHEMA,
    appSha,
    createdAt: (results.now ? new Date(results.now) : new Date()).toISOString(),
    manifest: posix(results.manifest),
    devices: devices.map(({ name, category, engine, passed }) => ({ name, category, engine, passed })),
    scenarios: [...scenarios],
    screenshots,
    cls: { value: clsValue, budget: clsBudget, passed: clsPassed },
    consoleErrors: results.consoleErrors,
    exitStatus: green ? 0 : 1
  };
};

/**
 * Builds the receipt and writes it (LF, trailing newline) to `outPath` (default `.playbook/emulation-receipt.json`
 * under repoRoot). Returns { receipt, outPath }. Set `process.exitCode = receipt.exitStatus` in the caller.
 */
export const writeEmulationReceipt = (results) => {
  const repoRoot = path.resolve(results.repoRoot ?? process.cwd());
  const receipt = buildEmulationReceipt({ ...results, repoRoot });
  const outPath = path.resolve(repoRoot, results.outPath ?? DEFAULT_EMULATION_RECEIPT_PATH);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(receipt, null, 2)}\n`);
  return { receipt, outPath };
};
