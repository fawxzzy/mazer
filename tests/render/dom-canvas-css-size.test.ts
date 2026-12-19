import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { setDomCanvasCssSize } from '../../src/render/domCanvasCssSize';
import { paintMechanicIconCanvas } from '../../src/render/mechanicIcons';

// base.css gives every canvas `width/height: 100% !important`. An author !important beats a plain inline style and any
// class rule, so a DOM canvas sized that way renders at 100% of its box (2026-12-19: notice icon 44 px instead of 34,
// hint icon 32 instead of 24, share chip icon 60 px at DPR 3 instead of 20). Sizes must be inline !important.

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const walk = (dir: string, ext: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const full = join(dir, entry.name);
  if (entry.isDirectory()) return walk(full, ext);
  return entry.name.endsWith(ext) ? [full] : [];
});
const rel = (file: string): string => relative(ROOT, file).replace(/\\/g, '/');

const BASE_VALUE = /^100%$/;
/** Inline sizes the scan allows, each with why the base rule winning is harmless. */
const ALLOWED_INLINE: Readonly<Record<string, string>> = {
  // The Phaser game canvas: the base 100% of #app IS its intended size (the rule exists for it); the inline px mirrors it.
  'src/boot/canvasResolution.ts#canvas': 'game canvas; base 100% of #app is the intended size',
  // A fixed full-window layer: the base 100% of the window equals its innerWidth x innerHeight backing store.
  'src/render/browserTutorialOverlay.ts#layer': 'full-window fixed layer; base 100% matches its backing size',
};

const tsFiles = walk(join(ROOT, 'src'), '.ts');
const cssFiles = walk(join(ROOT, 'src'), '.css');

describe('setDomCanvasCssSize', () => {
  test('sets width and height with !important when the style supports priorities', () => {
    const calls: Array<[string, string, string | undefined]> = [];
    const style = { width: '', height: '', setProperty: (name: string, value: string, priority?: string) => { calls.push([name, value, priority]); } };
    setDomCanvasCssSize({ style }, '34px');
    setDomCanvasCssSize({ style }, '120px', '80px');
    expect(calls).toEqual([['width', '34px', 'important'], ['height', '34px', 'important'], ['width', '120px', 'important'], ['height', '80px', 'important']]);
  });

  test('falls back to plain assignment on a test double with no setProperty', () => {
    const style = { width: '', height: '' };
    setDomCanvasCssSize({ style }, '20px');
    expect(style).toEqual({ width: '20px', height: '20px' });
  });

  test('paintMechanicIconCanvas (notice and hint icons) sizes its canvas with !important', () => {
    const calls: Array<[string, string, string | undefined]> = [];
    const canvas = {
      width: 0,
      height: 0,
      style: { width: '', height: '', setProperty: (name: string, value: string, priority?: string) => { calls.push([name, value, priority]); } },
      getContext: () => null,
    };
    paintMechanicIconCanvas(canvas as never, 'player', 24, 3);
    expect([canvas.width, canvas.height]).toEqual([72, 72]);
    expect(calls).toEqual([['width', '24px', 'important'], ['height', '24px', 'important']]);
  });
});

describe('DOM canvases are never sized by a rule the base canvas !important beats', () => {
  test('no plain inline width/height on a DOM canvas (use setDomCanvasCssSize)', () => {
    const offenders: string[] = [];
    for (const file of tsFiles) {
      const text = readFileSync(file, 'utf8');
      const name = rel(file);
      // Canvas variables: made here (`x = doc.createElement('canvas')`, `el(doc, 'canvas', ...)`), or any variable named
      // *canvas* (painters handed one, like paintMechanicIconCanvas).
      const made = new Set([...text.matchAll(/\b(\w+)\s*=\s*(?:\w+\.createElement\(\s*'canvas'\s*\)|el\(\s*(?:\w+\s*,\s*)?'canvas')/g)].map((m) => m[1]));
      const isCanvasVar = (v: string): boolean => made.has(v) || /canvas/i.test(v);
      // \r?\n: a CRLF checkout (Windows autocrlf) would leave a \r that `.+$` never matches past.
      text.split(/\r?\n/).forEach((line, i) => {
        const assign = /\b(\w+)\.style\.(width|height)\s*=(?!=)\s*([^;]+);/.exec(line);
        if (assign && isCanvasVar(assign[1])) {
          const value = assign[3].trim().replace(/^['"`]|['"`]$/g, '');
          if (!BASE_VALUE.test(value) && !ALLOWED_INLINE[`${name}#${assign[1]}`]) offenders.push(`${name}:${i + 1}: ${line.trim()}`);
        }
        const css = /\b(\w+)\.style\.cssText\s*=\s*(.+)$/.exec(line);
        if (css && isCanvasVar(css[1])) {
          const sizes = css[2].match(/(?:^|[;'"`\s])(?:width|height)\s*:[^;'"`]*/g) ?? [];
          const bad = sizes.filter((decl) => !/!important/.test(decl) && !/:\s*100%\s*$/.test(decl));
          if (bad.length > 0 && !ALLOWED_INLINE[`${name}#${css[1]}`]) offenders.push(`${name}:${i + 1}: ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  test('no stylesheet sizes a DOM canvas class (or canvas element) without !important', () => {
    // Classes put on DOM canvases: el(doc, 'canvas', 'x'), and `<canvasVar>.className = 'x'` / `.canvas.className = 'x'`.
    const classes = new Set<string>();
    for (const file of tsFiles) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/\bel\(\s*(?:\w+\s*,\s*)?'canvas'\s*,\s*'([^']+)'/g)) classes.add(m[1]);
      for (const m of text.matchAll(/\.canvas\.className\s*=\s*'([^']+)'/g)) classes.add(m[1]);
      for (const v of text.matchAll(/\b(\w+)\s*=\s*\w+\.createElement\(\s*'canvas'\s*\)/g)) {
        for (const m of text.matchAll(new RegExp(`\\b${v[1]}\\.className\\s*=\\s*'([^']+)'`, 'g'))) classes.add(m[1]);
      }
    }
    expect(classes.has('mazer-share-chip__icon')).toBe(true);
    const offenders: string[] = [];
    for (const file of cssFiles) {
      const name = rel(file);
      if (name === 'src/styles/base.css') continue;
      const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const rule of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selectors = rule[1].split(',').map((s) => s.trim());
        const targetsCanvas = selectors.some((sel) => {
          const last = sel.split(/[\s>+~]+/).pop() ?? '';
          return /^canvas\b/.test(last) || [...classes].some((cls) => new RegExp(`\\.${cls}(?![\\w-])`).test(last));
        });
        if (!targetsCanvas) continue;
        for (const decl of rule[2].matchAll(/(?:^|;)\s*(width|height)\s*:\s*([^;]+)/g)) {
          const value = decl[2].trim();
          if (!/!important/.test(value) && !BASE_VALUE.test(value)) offenders.push(`${name}: ${rule[1].trim()} { ${decl[1]}: ${value} }`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
