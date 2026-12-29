#!/usr/bin/env node
/**
 * `npm run test:parity`: runs the mode-parity scenario for every viewport named in docs/emulation-harness.json parityModes
 * (phone emulation, chromium + webkit), writes .playbook/parity-receipt.json and the side-by-side PNGs under
 * tmp/test-harness/<run>/, then runs the gate. Exit 0 only when every parity mode matched (a manifest-marked known
 * failure is reported, not hidden) and the gate passes. Extra args go to run.mjs (for example --out <dir>).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadParityModes, PARITY_RECEIPT_PATH } from './parity/receipt.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const modes = loadParityModes(ROOT);
const viewports = [...new Set(modes.flatMap((m) => m.viewports))];

// A fresh receipt per run: stale rows from an earlier run must not satisfy the gate.
const receipt = join(ROOT, PARITY_RECEIPT_PATH);
if (existsSync(receipt)) rmSync(receipt);

const run = spawnSync(process.execPath, [join(ROOT, 'scripts', 'test-harness', 'run.mjs'), '--preset', viewports.join(','), '--scenario', 'mode-parity', '--no-receipt', ...process.argv.slice(2)], { cwd: ROOT, stdio: 'inherit' });
const gate = spawnSync(process.execPath, [join(ROOT, 'scripts', 'test-harness', 'parity', 'gate.mjs'), '--all'], { cwd: ROOT, stdio: 'inherit' });
process.exit(run.status === 0 && gate.status === 0 ? 0 : 1);
