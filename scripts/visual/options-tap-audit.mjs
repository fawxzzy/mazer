#!/usr/bin/env node
/**
 * Tap-target and text-overflow audit for the dev-only options pages (follow-up of #922; overflow check 2026-12-26).
 * Opens each page in chromium and webkit at 320x640, 360x780 and 390x844 and prints every visible interactive control that is
 * smaller than 44 px in either direction (checkbox and radio inputs are measured through their label) or whose text
 * runs out of it (scrollWidth > clientWidth), with the page and a CSS selector. Exit 1 when any is found. Not part of CI
 * (needs the Playwright browsers); the check logic is in options-audit-checks.mjs and unit-tested on recorded data.
 *   node scripts/visual/options-tap-audit.mjs [--base http://127.0.0.1:3216] [--dump records.json] [page ...]
 */
import { writeFileSync } from 'node:fs';
import { chromium, webkit } from 'playwright';
import { collectControls, findingsFor } from './options-audit-checks.mjs';

const args = process.argv.slice(2);
const take = (flag, fallback) => {
  const at = args.indexOf(flag);
  return at >= 0 ? args.splice(at, 2)[1] : fallback;
};
const base = take('--base', 'http://127.0.0.1:3216');
const dump = take('--dump', null);
const PAGES = args.length > 0 ? args : [
  'feedback-options.html', 'feedback-options.html?state=sent&theme=dark', 'feedback-options.html?layout=sheet', 'feedback-options.html?layout=compact',
  'help-options.html', 'shard-options.html', 'game-mode-options.html', 'colour-blind-options.html', 'daily-options.html',
  'board-cost-options.html', 'trail-perf-options.html', 'docs/ops/MAZER-CONTROLS-OPTIONS-2026-11-19.html', 'docs/ops/MAZER-MODE-SELECT-OPTIONS-2026-11-23.html'
];
const SELECTOR = 'button,a[href],input,select,textarea,summary,[role=button],[role=tab],[role=radio],[tabindex]:not([tabindex="-1"])';

const counts = { tap: 0, overflow: 0 };
const dumped = [];
for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
  const browser = await engine.launch();
  for (const [width, height] of [[320, 640], [360, 780], [390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 3, hasTouch: true });
    for (const page of PAGES) {
      const tab = await context.newPage();
      await tab.goto(`${base}/${page}`, { waitUntil: 'load' });
      // The bench bars are built by a module after load (webkit is slower): read until the control list stops changing
      // (two equal reads 500 ms apart, at least 1.5 s in, at most 8 s), so a late bar is never skipped.
      let records = [];
      let previous = '';
      for (let waited = 0; waited < 8000; waited += 500) {
        await tab.waitForTimeout(500);
        records = await tab.evaluate(collectControls, SELECTOR);
        const key = records.map((record) => `${record.selector}|${record.label}|${record.scrollWidth}`).join('\n');
        if (waited >= 1000 && key === previous && records.length > 0) break;
        previous = key;
      }
      if (dump) dumped.push({ engine: name, width, page, records });
      for (const record of records) {
        for (const line of findingsFor(record)) {
          counts[line.startsWith('overflow') ? 'overflow' : 'tap'] += 1;
          console.log(`FAIL ${name} ${width} ${page}: ${line}`);
        }
      }
      await tab.close();
    }
    await context.close();
  }
  await browser.close();
}
if (dump) writeFileSync(dump, `${JSON.stringify(dumped, null, 2)}\n`);
const failures = counts.tap + counts.overflow;
console.log(failures === 0
  ? 'options tap audit: every control is at least 44 px and its text fits inside it'
  : `options tap audit: ${counts.tap} control(s) under 44 px, ${counts.overflow} with text overflowing`);
process.exit(failures === 0 ? 0 : 1);
