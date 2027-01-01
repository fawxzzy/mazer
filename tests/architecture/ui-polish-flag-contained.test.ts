/**
 * UI polish pass (ui-polish-20261230): ONE flag, `?polish=on|off`, build default ON (Zac OK 2026-12-31), `?polish=off` the escape hatch. It is read only in
 * src/legacy-runtime/uiPolishFlag.ts (query param and root attribute); every DOM snap lives in src/styles/uiPolish.css
 * under `:root[data-mazer-polish='on']`; canvas / JS snaps get a boolean through src/ui/polish/uiPolishPlan.ts. This test
 * keeps it that way so the pass can be flipped or removed in one place and the flag-off game stays the pre-polish game.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  UI_POLISH_BUILD_DEFAULT,
  UI_POLISH_QUERY_PARAM,
  UI_POLISH_ROOT_ATTRIBUTE,
  installUiPolishRootFlag,
  isUiPolishEnabled,
  resolveUiPolishEnabled
} from '../../src/legacy-runtime/uiPolishFlag';
import { FLAG_OVERRIDES } from '../../src/testHarness/flagOverrides';

const ROOT = join(__dirname, '..', '..');
const FLAG_MODULE = join('src', 'legacy-runtime', 'uiPolishFlag.ts');
const CSS_FILE = join('src', 'styles', 'uiPolish.css');
const SCOPE = ":root[data-mazer-polish='on']";

const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});

const stripComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const srcFiles = (pattern: RegExp): { rel: string; code: string }[] => walk(join(ROOT, 'src'))
  .filter((p) => pattern.test(p))
  .map((path) => ({ rel: relative(ROOT, path), code: stripComments(readFileSync(path, 'utf8')) }));

const toPosix = (rel: string): string => rel.split(sep).join('/');

/** Top-level rule selectors of a stylesheet (keyframe bodies skipped). */
const ruleSelectors = (css: string): string[] => {
  const out: string[] = [];
  let depth = 0;
  let buffer = '';
  let inKeyframes = false;
  for (const ch of stripComments(css)) {
    if (ch === '{') {
      const head = buffer.trim();
      if (depth === 0) {
        if (head.startsWith('@keyframes')) inKeyframes = true;
        else out.push(...head.split(',').map((s) => s.trim()).filter(Boolean));
      }
      depth += 1;
      buffer = '';
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) inKeyframes = false;
      buffer = '';
    } else if (!inKeyframes || depth === 0) {
      buffer += ch;
    }
  }
  return out;
};

describe('UI polish: one flag, read in one module, default on, ?polish=off escapes', () => {
  test('the flag is polish=on|off and the build default is on', () => {
    expect(UI_POLISH_QUERY_PARAM).toBe('polish');
    expect(UI_POLISH_ROOT_ATTRIBUTE).toBe('data-mazer-polish');
    expect(UI_POLISH_BUILD_DEFAULT).toBe(true);
    expect(resolveUiPolishEnabled('')).toBe(true);
    expect(resolveUiPolishEnabled('?polish=on')).toBe(true);
    expect(resolveUiPolishEnabled('?polish=off')).toBe(false);
    expect(resolveUiPolishEnabled('?polish=1')).toBe(true);
    expect(resolveUiPolishEnabled('?previewLevel=30')).toBe(true);
    expect(resolveUiPolishEnabled('?previewLevel=30&polish=on')).toBe(true);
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
    // A fresh visit (no ?polish) publishes the attribute: the polished game is the default.
    expect(installUiPolishRootFlag({ location: { search: '' } }, doc)).toBe(true);
    expect(attrs.get(UI_POLISH_ROOT_ATTRIBUTE)).toBe('on');
    expect(isUiPolishEnabled(doc)).toBe(true);
    expect(installUiPolishRootFlag({ location: { search: '?polish=on' } }, doc)).toBe(true);
    expect(attrs.get(UI_POLISH_ROOT_ATTRIBUTE)).toBe('on');
    // The escape hatch: ?polish=off removes the attribute and every runtime read sees the pre-polish game.
    expect(installUiPolishRootFlag({ location: { search: '?polish=off' } }, doc)).toBe(false);
    expect(attrs.has(UI_POLISH_ROOT_ATTRIBUTE)).toBe(false);
    expect(isUiPolishEnabled(doc)).toBe(false);
    expect(installUiPolishRootFlag(null, null)).toBe(true);
  });

  test('no src script outside uiPolishFlag.ts reads the query param or the root attribute', () => {
    const reads = /['"`]polish['"`]|\bpolish=|data-mazer-polish|mazerPolish/;
    const offenders = srcFiles(/\.(ts|tsx|js|mjs)$/)
      .filter(({ rel, code }) => rel !== FLAG_MODULE && reads.test(code))
      .map(({ rel }) => toPosix(rel));
    expect(offenders).toEqual([]);
  });

  test('every rule in the one polish stylesheet is scoped to the flag, and no other stylesheet names it', () => {
    const css = readFileSync(join(ROOT, CSS_FILE), 'utf8');
    const selectors = ruleSelectors(css);
    expect(selectors.length).toBeGreaterThan(10);
    expect(selectors.filter((selector) => !selector.startsWith(SCOPE))).toEqual([]);
    const others = srcFiles(/\.css$/)
      .filter(({ rel, code }) => rel !== CSS_FILE && /data-mazer-polish/.test(code))
      .map(({ rel }) => toPosix(rel));
    expect(others).toEqual([]);
  });

  test('the harness can set it by name', () => {
    const row = FLAG_OVERRIDES.find((entry) => entry.name === UI_POLISH_QUERY_PARAM);
    expect(row?.param).toBe('polish');
    expect(row?.values).toEqual(['on', 'off']);
    expect(row?.source).toBe('src/legacy-runtime/uiPolishFlag.ts');
  });
});
