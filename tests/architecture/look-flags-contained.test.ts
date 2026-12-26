/**
 * The three look flags (lookMailGap, lookModePeek, lookDemoLevel) are read only through src/legacy-runtime/lookFlags.ts and its
 * three sanctioned consumers. No other src file may spell a flag name, so a compare-only variant cannot leak into another
 * surface; when Zac picks, the module and these consumers are deleted and this test goes with them.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, test } from 'vitest';
import { LOOK_DEMO_LEVEL_PARAM, LOOK_MAIL_GAP_PARAM, LOOK_MODE_PEEK_PARAM } from '../../src/legacy-runtime/lookFlags';

const ROOT = join(__dirname, '..', '..');
const OWNER = join('src', 'legacy-runtime', 'lookFlags.ts');
/** Files allowed to import the module (not to spell a flag name). */
const CONSUMERS = new Set([
  join('src', 'scenes', 'MenuScene.ts'),
  join('src', 'ui', 'modeSelect', 'modeSelectMount.ts')
]);

const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});
const stripComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
const srcFiles = (): { rel: string; code: string }[] => walk(join(ROOT, 'src'))
  .filter((p) => /\.(ts|tsx|js|mjs)$/.test(p))
  .map((path) => ({ rel: relative(ROOT, path), code: stripComments(readFileSync(path, 'utf8')) }));

describe('look flags are contained', () => {
  test('the flag names are the three documented ones', () => {
    expect([LOOK_MAIL_GAP_PARAM, LOOK_MODE_PEEK_PARAM, LOOK_DEMO_LEVEL_PARAM]).toEqual(['lookMailGap', 'lookModePeek', 'lookDemoLevel']);
  });

  test('no src file other than lookFlags.ts spells a flag name', () => {
    const offenders = srcFiles()
      .filter(({ rel, code }) => rel !== OWNER && /lookMailGap|lookModePeek|lookDemoLevel/.test(code.replace(/\bread\w*Flags\(\)\.(mailGap|modePeek|demoLevel)/g, '')))
      .map(({ rel }) => rel.split(sep).join('/'));
    expect(offenders).toEqual([]);
  });

  test('only the sanctioned consumers import the module', () => {
    const importers = srcFiles()
      .filter(({ rel, code }) => rel !== OWNER && /legacy-runtime\/lookFlags'|\.\/lookFlags'/.test(code))
      .map(({ rel }) => rel);
    for (const rel of importers) expect(CONSUMERS.has(rel), rel).toBe(true);
    expect(importers.length).toBe(CONSUMERS.size);
  });
});
