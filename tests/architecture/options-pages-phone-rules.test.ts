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

/**
 * Follow-up (lane options-tap44, 2026-12-24): the feedback stars measured 43.2 px wide at 320 px because the star had
 * `flex: 0 1 52px; min-width: 0`, so the row shrank it below its own width. Every interactive control on the options
 * pages must be >= 44 px. Real measurement: `node scripts/visual/options-tap-audit.mjs` (chromium + webkit, 320 and 390).
 */
describe('every options page control is a 44 px tap target', () => {
  const rule = (css: string, selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(css);
    expect(match, `rule ${selector}`).not.toBeNull();
    return match?.[1] ?? '';
  };

  test('feedback stars cannot shrink under 44 px (no min-width 0, floor 44px, sheet gap fits 320 px)', () => {
    const css = read('src/ui/feedback/feedbackPopup.css');
    const star = rule(css, '.mazer-feedback__star');
    expect(star).toContain('min-width: 44px');
    expect(star).not.toMatch(/min-width:\s*0\b/);
    expect(rule(css, '.mazer-feedback--sheet .mazer-feedback__stars')).not.toMatch(/spacing-8/);
    for (const variant of ['.mazer-feedback--sheet', '.mazer-feedback--compact']) {
      const sized = rule(css, `${variant} .mazer-feedback__star`);
      expect(Number(/height: (\d+)px/.exec(sized)?.[1])).toBeGreaterThanOrEqual(44);
      expect(Number(/width: (\d+)px/.exec(sized)?.[1])).toBeGreaterThanOrEqual(44);
    }
  });

  test('theme links and the help attach row are 44 px tall', () => {
    expect(rule(read('src/ui/optionsPages/optionsKit.css'), '.oo-intro a')).toContain('min-height: 44px');
    expect(rule(read('src/ui/gameModeOptions/gameModeOptions.css'), '.gm-intro a')).toContain('min-height: 44px');
    expect(rule(read('src/ui/helpOptions/helpOptions.css'), '.hp-attach')).toContain('min-height: 44px');
    expect(read('src/ui/feedback/feedbackOptionsMain.ts')).toMatch(/link\.style\.cssText = '[^']*min-height:44px/);
  });

  test('the real-browser audit script exists and measures both engines at three phone widths', () => {
    const script = read('scripts/visual/options-tap-audit.mjs');
    expect(script).toContain('[320, 640], [360, 780], [390, 844]');
    expect(script).toContain("['chromium', chromium], ['webkit', webkit]");
    expect(script).toContain("import { collectControls, findingsFor } from './options-audit-checks.mjs'");
    // The check logic (tap size and text overflow) lives in the module; options-tap-audit-checks.test.ts runs it.
    const checks = read('scripts/visual/options-audit-checks.mjs');
    expect(checks).toContain('record.width < TAP_MIN_PX || record.height < TAP_MIN_PX');
    expect(checks).toContain('record.scrollWidth > record.clientWidth + OVERFLOW_TOLERANCE_PX');
  });

  test('trail-cost bench: a "(note)" in a pick label goes on its own small line so it fits a 64 px cell', () => {
    expect(read('trail-perf-options.html')).toMatch(/#trail-perf-bar button \.sub \{ display: block; font-size: 11px;/);
    expect(read('src/render/trailPerf/trailPerfOptionsMain.ts')).toContain("sub.className = 'sub';");
  });
});
