import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { PARITY_RECEIPT_PATH, PARITY_RECEIPT_SCHEMA, checkParityGate, judgeReceipt, loadParityModes, mergeParityResult, resultFrom } from '../../scripts/test-harness/parity/receipt.mjs';

const roots: string[] = [];
afterEach(() => { while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true }); });

const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);

const mode = (over: Record<string, unknown> = {}) => ({
  id: 'daily-vs-endless',
  variant: 'daily',
  baseline: 'endless',
  viewports: ['iphone-15', 'iphone-15-webkit'],
  variantPaths: ['src/ui/daily/'],
  allowedDiffs: [{ check: 'seed-source', reason: 'Daily seeds from the date' }],
  generator: { baseline: { file: 'a.ts', symbol: 's' }, launchFiles: ['b.ts'] },
  ...over
});

const repo = (modes: unknown[]) => {
  const root = mkdtempSync(join(tmpdir(), 'mazer-parity-receipt-'));
  roots.push(root);
  mkdirSync(join(root, 'docs'), { recursive: true });
  writeFileSync(join(root, 'docs/emulation-harness.json'), `﻿${JSON.stringify({ parityModes: modes })}`);
  return root;
};

const comparison = (status: 'pass' | 'fail') => ({
  status,
  checks: [],
  diffs: status === 'pass' ? [] : [{ check: 'tile-id', status: 'diff', baseline: 'a', variant: 'b', detail: 'x', allowed: false, reason: null }]
});
const row = (m: ReturnType<typeof mode>, viewport: string, status: 'pass' | 'fail', sha = SHA, knownFailing = false) =>
  resultFrom({ mode: { ...m, knownFailing: knownFailing ? { reason: 'long enough reason', clearWhen: 'x' } : undefined }, viewport, engine: 'chromium', comparison: comparison(status), screenshots: [], sha });
const write = (root: string, sha: string, results: unknown[]) => {
  mkdirSync(join(root, '.playbook'), { recursive: true });
  writeFileSync(join(root, PARITY_RECEIPT_PATH), JSON.stringify({ schema: PARITY_RECEIPT_SCHEMA, sha, createdAt: 'x', status: 'pass', results }));
};

describe('parityModes manifest validation', () => {
  test('a valid manifest loads; the BOM is stripped', () => {
    expect(loadParityModes(repo([mode()]))).toHaveLength(1);
  });

  test('every problem is named: missing viewports, bad allowedDiffs, no generator, duplicate id, knownFailing without clearWhen', () => {
    const root = repo([
      mode({ viewports: [] }),
      mode({ allowedDiffs: [{ check: 'nope', reason: 'a good long reason' }, { check: 'label', reason: '' }] }),
      mode({ id: 'other', generator: undefined }),
      mode({ id: 'kf', knownFailing: { reason: 'short' } })
    ]);
    let msg = '';
    try { loadParityModes(root); } catch (e) { msg = (e as Error).message; }
    for (const part of ['viewports must list', 'unknown check "nope"', 'needs a reason', 'generator is required', 'duplicate id', 'knownFailing needs reason and clearWhen']) expect(msg).toContain(part);
  });

  test('a control entry needs no generator', () => {
    expect(loadParityModes(repo([mode({ control: true, generator: undefined })]))).toHaveLength(1);
  });

  test('the real manifest in this repo is valid', () => {
    const modes = loadParityModes(resolve(__dirname, '../..')) as { id: string }[];
    expect(modes.map((m) => m.id)).toEqual(expect.arrayContaining(['daily-vs-endless', 'endless-control']));
  });
});

describe('parity receipt', () => {
  test('a failing result is red, a known failure is not, and a known failure that passes is red', () => {
    const m = mode();
    const failing = { results: [row(m, 'iphone-15', 'fail')] };
    expect(judgeReceipt(failing).status).toBe('fail');
    expect(judgeReceipt({ results: [row(m, 'iphone-15', 'fail', SHA, true)] }).status).toBe('pass');
    const now = judgeReceipt({ results: [row(m, 'iphone-15', 'pass', SHA, true)] });
    expect(now.status).toBe('fail');
    expect(now.problems[0]).toContain('remove knownFailing');
  });

  test('merge replaces the same id + viewport and resets when the sha changes', () => {
    const root = repo([mode()]);
    const m = mode();
    mergeParityResult(root, row(m, 'iphone-15', 'fail'));
    mergeParityResult(root, row(m, 'iphone-15-webkit', 'pass'));
    let r = mergeParityResult(root, row(m, 'iphone-15', 'pass'));
    expect(r.results).toHaveLength(2);
    expect(r.status).toBe('pass');
    r = mergeParityResult(root, row(m, 'iphone-15', 'fail', OTHER));
    expect(r.sha).toBe(OTHER);
    expect(r.results).toHaveLength(1);
    expect(r.status).toBe('fail');
    expect(JSON.parse(readFileSync(join(root, PARITY_RECEIPT_PATH), 'utf8')).schema).toBe('parity-receipt.v1');
  });
});

describe('parity gate (a preview gate can read the receipt)', () => {
  const gate = (root: string, changed: string[], head = SHA) => checkParityGate({ root, changed, head });

  test('not applicable when no variant file and no parity code changed', () => {
    const r = gate(repo([mode()]), ['src/other.ts']);
    expect(r).toMatchObject({ ok: true, applicable: false });
  });

  test('a changed variant file with no receipt FAILS', () => {
    const r = gate(repo([mode()]), ['src/ui/daily/dailyScreen.ts']);
    expect(r.ok).toBe(false);
    expect(r.problems[0]).toContain('parity receipt missing');
  });

  test('a receipt for another commit FAILS', () => {
    const root = repo([mode()]);
    const m = mode();
    write(root, OTHER, [row(m, 'iphone-15', 'pass', OTHER), row(m, 'iphone-15-webkit', 'pass', OTHER)]);
    const r = gate(root, ['src/ui/daily/x.ts']);
    expect(r.ok).toBe(false);
    expect(r.problems.join('\n')).toContain('rerun npm run test:parity');
  });

  test('a missing viewport result FAILS', () => {
    const root = repo([mode()]);
    write(root, SHA, [row(mode(), 'iphone-15', 'pass')]);
    expect(gate(root, ['src/ui/daily/x.ts']).problems.join('\n')).toContain('no result for daily-vs-endless @ iphone-15-webkit');
  });

  test('an unexpected failure FAILS; a passing receipt PASSES', () => {
    const m = mode();
    const bad = repo([m]);
    write(bad, SHA, [row(m, 'iphone-15', 'fail'), row(m, 'iphone-15-webkit', 'pass')]);
    const r = gate(bad, ['src/ui/daily/x.ts']);
    expect(r.ok).toBe(false);
    expect(r.problems.join('\n')).toContain('parity FAILED (tile-id)');
    const good = repo([m]);
    write(good, SHA, [row(m, 'iphone-15', 'pass'), row(m, 'iphone-15-webkit', 'pass')]);
    expect(gate(good, ['src/ui/daily/x.ts']).ok).toBe(true);
  });

  test('a known failure passes with a WARN line; a known failure that passes FAILS', () => {
    const m = mode({ knownFailing: { reason: 'main still plays Daily on its own screen', clearWhen: 'x' } });
    const root = repo([m]);
    write(root, SHA, [row(m, 'iphone-15', 'fail', SHA, true), row(m, 'iphone-15-webkit', 'fail', SHA, true)]);
    const r = gate(root, ['src/ui/daily/x.ts']);
    expect(r.ok).toBe(true);
    expect(r.lines.some((l: string) => l.startsWith('WARN'))).toBe(true);
    write(root, SHA, [row(m, 'iphone-15', 'pass', SHA, true), row(m, 'iphone-15-webkit', 'fail', SHA, true)]);
    expect(gate(root, ['src/ui/daily/x.ts']).ok).toBe(false);
  });

  test('changing the parity code or the manifest requires a receipt for every mode', () => {
    const root = repo([mode()]);
    expect(gate(root, ['scripts/test-harness/parity/compare.mjs']).ok).toBe(false);
    expect(gate(root, ['docs/emulation-harness.json']).applicable).toBe(true);
  });
});
