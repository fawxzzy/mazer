import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { CLS_BUDGET, MANIFEST, writeRunReceipt } from '../../scripts/test-harness/run-receipt.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { DEFAULT_PRESET_IDS, PRESETS, PRESET_CATEGORIES } from '../../scripts/test-harness/presets.mjs';

const SHA = 'a'.repeat(40);
const roots: string[] = [];
afterEach(() => { while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true }); });

type Preset = { id: string; category: string; engine: string };
const presets = (PRESETS as Preset[]).filter((p) => (DEFAULT_PRESET_IDS as string[]).includes(p.id));

const fakeRun = (status = 'PASS', cls = 0.01, problems: string[] = []) => {
  const root = mkdtempSync(join(tmpdir(), 'mazer-receipt-'));
  roots.push(root);
  const out = join(root, 'tmp', 'test-harness', 'run');
  const results = presets.map((p) => {
    mkdirSync(join(out, p.id), { recursive: true });
    writeFileSync(join(out, p.id, 'menu__1-landing.png'), `png-${p.id}`);
    return { preset: p.id, scenario: 'menu-offline', status, cls, problems, steps: [{ file: `${p.id}/menu__1-landing.png` }] };
  });
  return { root, out, results };
};

describe('emulation receipt written by the test-harness runner', () => {
  test('the default preset set covers all seven required categories', () => {
    expect(new Set(presets.map((p) => p.category))).toEqual(new Set(PRESET_CATEGORIES));
    expect(presets.find((p) => p.category === 'safari-webkit')?.engine).toBe('webkit');
  });

  test('a green run writes an emulation-receipt.v1 receipt Playbook verify can read', () => {
    const { root, out, results } = fakeRun();
    const r = writeRunReceipt({ root, results, presets, outDir: out, shots: true, appSha: SHA });
    expect(r.skipped).toBeUndefined();
    const receipt = JSON.parse(readFileSync(r.outPath, 'utf8'));
    expect(r.outPath.split(sep).join('/')).toMatch(/\.playbook\/emulation-receipt\.json$/);
    expect(receipt).toMatchObject({ schema: 'emulation-receipt.v1', appSha: SHA, manifest: MANIFEST, consoleErrors: 0, exitStatus: 0 });
    expect(receipt.cls).toEqual({ value: 0.01, budget: CLS_BUDGET, passed: true });
    expect(new Set(receipt.devices.map((d: { category: string }) => d.category))).toEqual(new Set(PRESET_CATEGORIES));
    expect(receipt.screenshots).toHaveLength(presets.length);
    expect(receipt.screenshots[0].path).toMatch(/^tmp\/test-harness\/run\/.+\.png$/);
    expect(receipt.screenshots[0].sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test('red results are recorded honestly (exitStatus 1), not hidden', () => {
    const failing = fakeRun('FAIL', 0.4, ['console error: boom', 'pageerror x']);
    const r = writeRunReceipt({ root: failing.root, results: failing.results, presets, outDir: failing.out, shots: true, appSha: SHA });
    expect(r.receipt.exitStatus).toBe(1);
    expect(r.receipt.consoleErrors).toBe(presets.length * 2);
    expect(r.receipt.cls.passed).toBe(false);
    expect(r.receipt.devices.every((d: { passed: boolean }) => d.passed === false)).toBe(true);
  });

  test('no receipt is written for --no-shots or an --out outside the repo', () => {
    const { root, results } = fakeRun();
    expect(writeRunReceipt({ root, results, presets, outDir: join(root, 'tmp'), shots: false, appSha: SHA }).skipped).toMatch(/no screenshots/);
    expect(writeRunReceipt({ root, results, presets, outDir: join(root, '..', 'elsewhere'), shots: true, appSha: SHA }).skipped).toMatch(/outside the repo/);
  });
});

describe('Mazer opts in to the Playbook emulation rules', () => {
  const repoFile = (rel: string) => JSON.parse(readFileSync(join(__dirname, '..', '..', rel), 'utf8').replace(/^﻿/, ''));

  test('playbook.config.json enables requireEmulationHarness with requireReceipt on the manifest the runner writes into the receipt', () => {
    const entries = repoFile('playbook.config.json').verify.rules.requireEmulationHarness;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ manifest: MANIFEST, requireReceipt: true, receipt: '.playbook/emulation-receipt.json' });
  });

  test('the manifest names what the playthrough saves and checks in the tokens the rule requires', () => {
    const { playthrough } = repoFile(MANIFEST);
    expect(playthrough.saves).toContain('screenshots');
    expect(playthrough.checks).toEqual(expect.arrayContaining(['layout-shift', 'console-errors']));
  });
});
