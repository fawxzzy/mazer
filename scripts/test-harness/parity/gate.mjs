#!/usr/bin/env node
/**
 * Mode parity gate (CLI): fails when a variant mode's files changed (or the parity machinery changed) and
 * .playbook/parity-receipt.json is missing, for another commit, lacks a viewport, or holds an unexpected failure.
 *   node scripts/test-harness/parity/gate.mjs [--base origin/main] [--all]
 * --all: require a receipt for every manifest mode whatever changed (what CI runs right after `npm run test:parity`).
 */
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { checkParityGate, PARITY_CODE_PREFIXES } from './receipt.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const argv = process.argv.slice(2);
const baseAt = argv.indexOf('--base');
const base = baseAt >= 0 ? argv[baseAt + 1] : 'origin/main';
const all = argv.includes('--all');

const res = checkParityGate({ root: ROOT, base, changed: all ? [PARITY_CODE_PREFIXES[0] + 'gate.mjs'] : undefined });
for (const l of res.lines) console.log(l);
for (const p of res.problems) console.log(`FAIL ${p}`);
console.log(res.ok ? `parity gate: PASS${res.applicable ? '' : ' (not applicable)'}` : 'parity gate: FAIL');
process.exit(res.ok ? 0 : 1);
