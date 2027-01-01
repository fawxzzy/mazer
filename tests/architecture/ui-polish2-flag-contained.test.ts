/**
 * UI polish pass 2 (polish-pass2-20270101): ONE flag, `?polish2=on|off`, build default OFF. It is read only in
 * src/legacy-runtime/uiPolish2Flag.ts (query param and root attribute); JS smoothing gets a boolean through
 * src/ui/polish/uiPolish2Plan.ts. Same shape as ui-polish-flag-contained.test.ts (pass 1), so the pass can be flipped or
 * removed in one place and the flag-off game stays the pass-1 game.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  UI_POLISH2_BUILD_DEFAULT,
  UI_POLISH2_QUERY_PARAM,
  UI_POLISH2_ROOT_ATTRIBUTE,
  installUiPolish2RootFlag,
  isUiPolish2Enabled,
  resolveUiPolish2Enabled
} from '../../src/legacy-runtime/uiPolish2Flag';
import { FLAG_OVERRIDES } from '../../src/testHarness/flagOverrides';

const ROOT = join(__dirname, '..', '..');
const FLAG_MODULE = join('src', 'legacy-runtime', 'uiPolish2Flag.ts');

const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});

const stripComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const srcFiles = (pattern: RegExp): { rel: string; code: string }[] => walk(join(ROOT, 'src'))
  .filter((p) => pattern.test(p))
  .map((path) => ({ rel: relative(ROOT, path), code: stripComments(readFileSync(path, 'utf8')) }));

const toPosix = (rel: string): string => rel.split(sep).join('/');

describe('UI polish pass 2: one flag, read in one module, default off, ?polish2=on opts in', () => {
  test('the flag is polish2=on|off and the build default is off', () => {
    expect(UI_POLISH2_QUERY_PARAM).toBe('polish2');
    expect(UI_POLISH2_ROOT_ATTRIBUTE).toBe('data-mazer-pass2');
    expect(UI_POLISH2_BUILD_DEFAULT).toBe(false);
    expect(resolveUiPolish2Enabled('')).toBe(false);
    expect(resolveUiPolish2Enabled('?polish2=on')).toBe(true);
    expect(resolveUiPolish2Enabled('?polish2=off')).toBe(false);
    expect(resolveUiPolish2Enabled('?polish2=1')).toBe(false);
    expect(resolveUiPolish2Enabled('?polish=on')).toBe(false);
    expect(resolveUiPolish2Enabled('?previewLevel=30&polish2=on')).toBe(true);
  });

  test('boot publishes the attribute only when on, and the runtime read follows it', () => {
    const attrs = new Map<string, string>();
    const doc = {
      documentElement: {
        getAttribute: (name: string) => attrs.get(name) ?? null,
        removeAttribute: (name: string) => { attrs.delete(name); },
        setAttribute: (name: string, value: string) => { attrs.set(name, value); }
      }
    };
    expect(installUiPolish2RootFlag({ location: { search: '' } }, doc)).toBe(false);
    expect(attrs.has(UI_POLISH2_ROOT_ATTRIBUTE)).toBe(false);
    expect(isUiPolish2Enabled(doc)).toBe(false);
    expect(installUiPolish2RootFlag({ location: { search: '?polish2=on' } }, doc)).toBe(true);
    expect(attrs.get(UI_POLISH2_ROOT_ATTRIBUTE)).toBe('on');
    expect(isUiPolish2Enabled(doc)).toBe(true);
    expect(installUiPolish2RootFlag({ location: { search: '?polish2=off' } }, doc)).toBe(false);
    expect(attrs.has(UI_POLISH2_ROOT_ATTRIBUTE)).toBe(false);
    expect(installUiPolish2RootFlag(null, null)).toBe(false);
  });

  test('no src script outside uiPolish2Flag.ts reads the query param or the root attribute', () => {
    const reads = /['"`]polish2['"`]|\bpolish2=|data-mazer-pass2|mazerPass2/;
    const offenders = srcFiles(/\.(ts|tsx|js|mjs)$/)
      .filter(({ rel, code }) => rel !== FLAG_MODULE && reads.test(code))
      .map(({ rel }) => toPosix(rel));
    // The harness row names the param through the exported constant, never as a literal.
    expect(offenders).toEqual([]);
  });

  test('no stylesheet names the pass-2 attribute yet (pass 2 is JS-only; a CSS snap needs its own scoped sheet and a test row here)', () => {
    const others = srcFiles(/\.css$/).filter(({ code }) => /data-mazer-pass2/.test(code)).map(({ rel }) => toPosix(rel));
    expect(others).toEqual([]);
  });

  test('the harness can set it by name', () => {
    const row = FLAG_OVERRIDES.find((entry) => entry.name === UI_POLISH2_QUERY_PARAM);
    expect(row?.param).toBe('polish2');
    expect(row?.values).toEqual(['on', 'off']);
    expect(row?.source).toBe('src/legacy-runtime/uiPolish2Flag.ts');
  });
});
