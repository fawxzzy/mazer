/**
 * The options-page audit checks (scripts/visual/options-audit-checks.mjs) on real browser measurements, so CI proves
 * the overflow check without Playwright browsers. The fixture holds the trail-cost bench bar records from
 * `options-tap-audit.mjs --dump` in chromium and webkit at 320, 360 and 390 px: `before` is origin/main ba383e1f, where
 * "C + A (withdrawn)" ran 3-12 px out of its button; `after` is the fix (the "(withdrawn)" note on its own 11 px line).
 * Red then green: the check fires on every `before` capture and on none of the `after` captures.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { findingsFor, TAP_MIN_PX } from '../../scripts/visual/options-audit-checks.mjs';

type AuditRecord = Parameters<typeof findingsFor>[0];
interface Capture { engine: string; width: number; records: AuditRecord[] }

const ROOT = join(__dirname, '..', '..');
const fixture = JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/options-tap-audit/trail-perf-bar-records.v1.json'), 'utf8')) as {
  before: Capture[];
  after: Capture[];
};
const overflowLines = (capture: Capture): string[] => capture.records.flatMap((record) => findingsFor(record, { tap: false }));

const record = (over: Partial<AuditRecord>): AuditRecord => ({
  tag: 'button', label: 'Walk', selector: '#bar > button', width: 70, height: 44, scrollWidth: 68, clientWidth: 68, textInside: true, ...over
});

describe('options audit: text overflow check', () => {
  test('the fixture covers both engines at 320, 360 and 390 px, before and after', () => {
    for (const side of [fixture.before, fixture.after]) {
      expect(side.map((c) => `${c.engine}@${c.width}`).sort()).toEqual(
        ['chromium@320', 'chromium@360', 'chromium@390', 'webkit@320', 'webkit@360', 'webkit@390']
      );
    }
  });

  test('fires on the withdrawn label before the fix, in every capture, naming the selector', () => {
    for (const capture of fixture.before) {
      const lines = overflowLines(capture);
      expect(lines, `${capture.engine}@${capture.width}`).toHaveLength(1);
      expect(lines[0]).toContain('"C + A (withdrawn)"');
      expect(lines[0]).toContain('#trail-perf-bar');
      expect(lines[0]).toMatch(/^overflow button .* text \d+ px in a \d+ px box \(\+\d+\)$/);
    }
  });

  test('is clean after the fix, and the fixed bar still meets the 44 px tap rule', () => {
    for (const capture of fixture.after) {
      expect(overflowLines(capture), `${capture.engine}@${capture.width}`).toEqual([]);
      expect(capture.records.flatMap((r) => findingsFor(r, { overflow: false })), `${capture.engine}@${capture.width}`).toEqual([]);
      expect(capture.records.some((r) => r.label === 'C + A (withdrawn)')).toBe(true);
    }
  });

  test('scrollWidth equal to clientWidth passes; one pixel over fails', () => {
    expect(findingsFor(record({}))).toEqual([]);
    expect(findingsFor(record({ scrollWidth: 69 }))).toHaveLength(1);
  });

  test('form fields, scroll strips and empty controls are not text overflow', () => {
    expect(findingsFor(record({ tag: 'input', scrollWidth: 300, textInside: false }))).toEqual([]);
    expect(findingsFor(record({ clientWidth: 0, scrollWidth: 20 }))).toEqual([]);
  });

  test('the tap check still reports controls under 44 px', () => {
    expect(TAP_MIN_PX).toBe(44);
    expect(findingsFor(record({ height: 43.9 }))[0]).toMatch(/^tap button "Walk"/);
  });
});
