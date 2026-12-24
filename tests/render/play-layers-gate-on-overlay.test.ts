import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

/**
 * Class guard (2026-12-24, ghost tutorial hand drawn over Settings/Guide): a layer in src/render that decides "the game is
 * being played" from `mode === 'play'` must also look at the overlay, or it draws above an open sheet. Every file that
 * tests the play mode must mention `overlay`, unless it is a pure helper listed here with its reason.
 */
const PURE_HELPERS: Readonly<Record<string, string>> = {
  'textCardPlacement.ts': 'pure cell mapper; its caller legacyLevelOneGuide gates on overlay',
  'trailPerf/trailPerfOptionsHarness.ts': 'dev harness (lifecycle-lock gated), draws nothing over sheets'
};

const root = resolve(process.cwd(), 'src/render');
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []);

describe('render layers that test mode play also gate on the overlay', () => {
  const files = walk(root).map((p) => ({ rel: p.slice(root.length + 1).split(String.fromCharCode(92)).join('/'), src: readFileSync(p, 'utf8') }));
  const playGated = files.filter((f) => /mode\s*[!=]==?\s*['"]play['"]/.test(f.src));

  test('the scan finds the known layer', () => {
    expect(playGated.map((f) => f.rel)).toContain('browserTutorialOverlay.ts');
  });

  test.each(playGated.map((f) => [f.rel, f.src] as const))('%s', (rel, src) => {
    if (PURE_HELPERS[rel]) return;
    expect(/overlay/i.test(src), `${rel} tests mode 'play' with no overlay check`).toBe(true);
  });
});
