import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { checkGeneratorPath, parseImports, resolveImport } from '../../scripts/test-harness/parity/importGraph.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { loadParityModes } from '../../scripts/test-harness/parity/receipt.mjs';

const roots: string[] = [];
afterEach(() => { while (roots.length > 0) rmSync(roots.pop()!, { recursive: true, force: true }); });

const repo = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), 'mazer-parity-graph-'));
  roots.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
};

const generator = {
  baseline: { file: 'src/endless.ts', symbol: 'createEndlessMaze' },
  launchFiles: ['src/launch.ts'],
  scope: ['^src/'],
  forbidden: [{ file: 'src/dailyCore.ts', symbol: 'buildDailyMaze', reason: 'second generator' }]
};
const base = { 'src/endless.ts': 'export const createEndlessMaze = () => 1;\n', 'src/dailyCore.ts': 'export const buildDailyMaze = () => 2;\n' };

describe('parity import graph (no second maze generator)', () => {
  test('a launch path that only uses the baseline generator PASSES', () => {
    const root = repo({ ...base, 'src/launch.ts': "import { createEndlessMaze } from './endless';\nexport const go = () => createEndlessMaze();\n" });
    const r = checkGeneratorPath({ root, generator });
    expect(r.ok).toBe(true);
    expect(r.visited).toContain('src/launch.ts');
  });

  test('a direct import of the forbidden generator FAILS', () => {
    const root = repo({ ...base, 'src/launch.ts': "import { buildDailyMaze } from './dailyCore';\nexport const go = () => buildDailyMaze();\n" });
    const r = checkGeneratorPath({ root, generator });
    expect(r.ok).toBe(false);
    expect(r.violations[0]).toMatchObject({ kind: 'second-generator', file: 'src/launch.ts' });
  });

  test('a transitive import through another in-scope file FAILS', () => {
    const root = repo({ ...base, 'src/launch.ts': "import { host } from './host';\nexport const go = host;\n", 'src/host.ts': "import { buildDailyMaze as b } from './dailyCore';\nexport const host = () => b();\n" });
    const r = checkGeneratorPath({ root, generator });
    expect(r.ok).toBe(false);
    expect(r.violations[0].file).toBe('src/host.ts');
  });

  test('type-only imports and an unrelated symbol from the same file do not count', () => {
    const root = repo({
      ...base,
      'src/dailyCore.ts': 'export const buildDailyMaze = () => 2;\nexport const DAILY_LABEL = "x";\nexport type DailyMaze = number;\n',
      'src/launch.ts': "import type { DailyMaze } from './dailyCore';\nimport { DAILY_LABEL } from './dailyCore';\nexport const go = (m: DailyMaze) => DAILY_LABEL + m;\n"
    });
    expect(checkGeneratorPath({ root, generator }).ok).toBe(true);
  });

  test('namespace, re-export and dynamic imports of the forbidden file FAIL', () => {
    for (const line of ["import * as d from './dailyCore';", "export { buildDailyMaze } from './dailyCore';", "const m = import('./dailyCore');"]) {
      const root = repo({ ...base, 'src/launch.ts': `${line}\n` });
      expect(checkGeneratorPath({ root, generator }).ok, line).toBe(false);
    }
  });

  test('a stale manifest FAILS: baseline symbol gone, launch file missing', () => {
    const noSym = repo({ 'src/endless.ts': 'export const other = 1;\n', 'src/launch.ts': '\n' });
    expect(checkGeneratorPath({ root: noSym, generator }).violations.map((v: { kind: string }) => v.kind)).toContain('baseline-missing');
    const noLaunch = repo(base);
    expect(checkGeneratorPath({ root: noLaunch, generator }).violations.map((v: { kind: string }) => v.kind)).toContain('launch-missing');
  });

  test('optional launch files are only walked when they exist', () => {
    const root = repo({ ...base, 'src/launch.ts': '\n' });
    expect(checkGeneratorPath({ root, generator: { ...generator, optionalLaunchFiles: ['src/later.ts'] } }).ok).toBe(true);
    const bad = repo({ ...base, 'src/launch.ts': '\n', 'src/later.ts': "import { buildDailyMaze } from './dailyCore';\n" });
    expect(checkGeneratorPath({ root: bad, generator: { ...generator, optionalLaunchFiles: ['src/later.ts'] } }).ok).toBe(false);
  });

  test('parseImports handles default, named, aliased, side-effect and comment cases', () => {
    const src = "import a, { b as c, type D } from './x';\n// import { z } from './no';\nimport './side';\nexport * from './y';\n";
    const imps = parseImports(src);
    expect(imps.find((i: { spec: string }) => i.spec === './x').names).toEqual(['default', 'b']);
    expect(imps.map((i: { spec: string }) => i.spec)).toEqual(expect.arrayContaining(['./side', './y']));
    expect(imps.map((i: { spec: string }) => i.spec)).not.toContain('./no');
    expect(resolveImport(repo({ 'src/x/index.ts': '' }), 'src/a.ts', './x')).toBe('src/x/index.ts');
    expect(resolveImport('/', 'src/a.ts', 'vitest')).toBeNull();
  });
});

describe('parity import graph against the real repo manifest', () => {
  const root = resolve(__dirname, '../..');
  const modes = loadParityModes(root) as { id: string; control?: boolean; generator?: unknown; knownFailing?: unknown }[];

  test('main plays Daily through a second generator, so daily-vs-endless is flagged (and marked knownFailing)', () => {
    const m = modes.find((x) => x.id === 'daily-vs-endless')!;
    const r = checkGeneratorPath({ root, generator: m.generator });
    expect(r.violations.filter((v: { kind: string }) => v.kind === 'second-generator').length).toBeGreaterThan(0);
    expect(r.violations.filter((v: { kind: string }) => v.kind !== 'second-generator')).toEqual([]);
    expect(m.knownFailing).toBeTruthy();
  });

  test('the Endless-vs-Endless control is a control: no generator walk, same mode on both legs', () => {
    const m = modes.find((x) => x.control) as { variant: string; baseline: string; generator?: unknown };
    expect(m.variant).toBe(m.baseline);
    expect(m.generator).toBeUndefined();
  });
});
