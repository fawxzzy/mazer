/**
 * The colour-blind options page (colour-blind-options.html) must not change the game: it is a root HTML file that is not a
 * build input, it frames the real app by URL only, and nothing the game ships imports it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = join(__dirname, '..', '..');

const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});

describe('colour-blind options page stays out of the game', () => {
  test('the page is not a vite build input and frames the app by URL only', () => {
    const vite = readFileSync(join(ROOT, 'vite.config.ts'), 'utf8');
    expect(vite).not.toMatch(/colour-blind-options/);
    const html = readFileSync(join(ROOT, 'colour-blind-options.html'), 'utf8');
    expect(html).toContain('lab=colourblind&cbvariant=a');
    expect(html).not.toMatch(/<script[^>]+src=/);
  });

  test('no game source names the page', () => {
    const offenders = walk(join(ROOT, 'src'))
      .filter((path) => /\.(ts|tsx|js|mjs)$/.test(path))
      .map((path) => relative(ROOT, path))
      .filter((rel) => /colour-blind-options/.test(readFileSync(join(ROOT, rel), 'utf8')));
    expect(offenders).toEqual([]);
  });

  test('every option variant on the page is a real palette id', async () => {
    const { COLOUR_BLIND_VARIANTS } = await import('../../src/theme/colourBlind/colourBlindPalettes');
    const html = readFileSync(join(ROOT, 'colour-blind-options.html'), 'utf8');
    const used = [...html.matchAll(/cbvariant=([a-z])/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThanOrEqual(3);
    for (const id of used) expect(Object.keys(COLOUR_BLIND_VARIANTS)).toContain(id);
  });
});
