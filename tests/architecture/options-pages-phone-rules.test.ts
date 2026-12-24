/**
 * Phone rules for the dev-only options pages (lane "phone-friendly options pages", 2026-12-24). The bar of the two
 * perf bench pages used loose 26 px buttons that covered ~40% of a 320 px screen; the game-mode dial labels were 27 px.
 * Source pins only (no browser): the real-browser check is scripts/phone-shot + the audit in the lane notes.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const read = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

const BENCH_PAGES = [
  { html: 'board-cost-options.html', bar: 'board-cost-bar', main: 'src/render/boardPerf/boardCostOptionsPage.ts' },
  { html: 'trail-perf-options.html', bar: 'trail-perf-bar', main: 'src/render/trailPerf/trailPerfOptionsMain.ts' }
] as const;

describe('perf bench option bars are phone friendly', () => {
  for (const page of BENCH_PAGES) {
    describe(page.html, () => {
      const html = read(page.html);
      const main = read(page.main);

      test('has a device-width viewport', () => {
        expect(html).toMatch(/<meta name="viewport" content="width=device-width, initial-scale=1\.0, viewport-fit=cover"/);
      });

      test('buttons are at least 44 px tall and the row is a wrapping grid, not a loose flex row', () => {
        expect(html).toMatch(new RegExp(`#${page.bar} button \\{[^}]*min-height: 44px`));
        expect(html).toMatch(new RegExp(`#${page.bar} \\.row \\{[^}]*display: grid;[^}]*repeat\\(auto-fit, minmax\\(64px, 1fr\\)\\)`));
        expect(html).not.toMatch(new RegExp(`#${page.bar} \\.row \\{[^}]*display: flex`));
      });

      test('the collapsed bar hides every long text line, so it stays short on a phone', () => {
        expect(html).toMatch(new RegExp(`#${page.bar}\\.min \\.look[^{]*\\.measured[^{]*\\.live[^{]*\\{ display: none`));
      });

      test('starts collapsed on a narrow screen and the toggle is named Info', () => {
        expect(main).toContain("window.matchMedia('(max-width: 480px)').matches");
        expect(main).toContain("collapsed ? 'Info' : 'Hide info'");
        expect(main).toContain("setAttribute('aria-expanded'");
      });
    });
  }
});

describe('game mode options dial labels are 44 px tap targets', () => {
  const css = read('src/ui/gameModeOptions/gameModeOptions.css');

  test('the dial item has min-height 44px and hands the extra height back with a negative bottom margin', () => {
    const rule = /\.gm-v-dial \.gm-item \{([^}]*)\}/.exec(css);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toContain('min-height: 44px');
    expect(rule?.[1]).toMatch(/margin-bottom: -\d/);
  });
});

describe('docs/ops controls options page sliders are 44 px', () => {
  test('range inputs have min-height 44px', () => {
    expect(read('docs/ops/MAZER-CONTROLS-OPTIONS-2026-11-19.html')).toMatch(/input\[type=range\] \{[^}]*min-height:44px/);
  });
});
