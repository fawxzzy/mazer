#!/usr/bin/env node
/**
 * Tap-target audit for the dev-only options pages (follow-up of #922). Opens each page in chromium and webkit at 320x640
 * and 390x844 and prints every visible interactive control smaller than 44 px in either direction (checkbox and radio
 * inputs are measured through their label). Exit 1 when any is found. Not part of CI (needs the Playwright browsers).
 *   node scripts/visual/options-tap-audit.mjs [--base http://127.0.0.1:3216] [page ...]
 */
import { chromium, webkit } from 'playwright';

const args = process.argv.slice(2);
const baseAt = args.indexOf('--base');
const base = baseAt >= 0 ? args.splice(baseAt, 2)[1] : 'http://127.0.0.1:3216';
const PAGES = args.length > 0 ? args : [
  'feedback-options.html', 'feedback-options.html?state=sent&theme=dark', 'feedback-options.html?layout=sheet', 'feedback-options.html?layout=compact',
  'help-options.html', 'shard-options.html', 'game-mode-options.html', 'colour-blind-options.html', 'daily-options.html',
  'board-cost-options.html', 'trail-perf-options.html', 'docs/ops/MAZER-CONTROLS-OPTIONS-2026-11-19.html', 'docs/ops/MAZER-MODE-SELECT-OPTIONS-2026-11-23.html'
];
const SELECTOR = 'button,a[href],input,select,textarea,summary,[role=button],[role=tab],[role=radio],[tabindex]:not([tabindex="-1"])';

let failures = 0;
for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
  const browser = await engine.launch();
  for (const [width, height] of [[320, 640], [390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 3, hasTouch: true });
    for (const page of PAGES) {
      const tab = await context.newPage();
      await tab.goto(`${base}/${page}`, { waitUntil: 'load' });
      await tab.waitForTimeout(1500);
      const small = await tab.evaluate((selector) => {
        const found = [];
        for (const el of document.querySelectorAll(selector)) {
          const style = getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || el.classList.contains('mazer-accessibility-shortcut')) continue;
          if (el instanceof HTMLInputElement && el.type === 'hidden') continue;
          const choice = el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio');
          const target = choice ? el.closest('label') ?? (el.id ? document.querySelector(`label[for="${el.id}"]`) : null) ?? el : el;
          const box = target.getBoundingClientRect();
          if (box.width === 0 && box.height === 0) continue;
          if (box.width < 44 || box.height < 44) {
            found.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 24)}" ${box.width.toFixed(1)}x${box.height.toFixed(1)}`);
          }
        }
        return found;
      }, SELECTOR);
      for (const line of small) { failures += 1; console.log(`FAIL ${name} ${width} ${page}: ${line}`); }
      await tab.close();
    }
    await context.close();
  }
  await browser.close();
}
console.log(failures === 0 ? 'options tap audit: every control is at least 44 px' : `options tap audit: ${failures} control(s) under 44 px`);
process.exit(failures === 0 ? 0 : 1);
