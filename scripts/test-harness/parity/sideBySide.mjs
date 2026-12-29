/**
 * Mode parity: the side-by-side PNG (`parity-<variant>-vs-<baseline>.png`): baseline on the left, variant on the right,
 * with the verdict and the differing checks under each. Built with a throw-away page of the same browser (no image library).
 */
import { readFileSync } from 'node:fs';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const sideBySidePng = async ({ browser, baselinePng, variantPng, baselineLabel, variantLabel, comparison, outPath, panelWidth = 520 }) => {
  const b64 = (p) => readFileSync(p).toString('base64');
  const rows = comparison.diffs.length === 0
    ? '<li class="ok">no differences</li>'
    : comparison.diffs.map((d) => `<li class="${d.allowed ? 'allow' : 'bad'}">${d.allowed ? 'allowed' : d.status === 'unavailable' ? 'unavailable' : 'DIFF'} ${esc(d.check)}: ${esc(typeof d.baseline === "object" ? JSON.stringify(d.baseline) : d.baseline)} vs ${esc(typeof d.variant === "object" ? JSON.stringify(d.variant) : d.variant)}${d.allowed ? ` (${esc(d.reason)})` : ''}</li>`).join('');
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;background:#0b0d14;color:#e8ecf4;font:13px/1.35 system-ui,sans-serif}
    .row{display:flex;gap:16px;padding:12px;align-items:flex-start}
    .col{width:${panelWidth}px}
    h2{margin:0 0 6px;font-size:15px}
    img{width:${panelWidth}px;display:block;border:1px solid #39405a}
    ul{margin:8px 0 0;padding-left:18px}.ok{color:#7ee0a1}.bad{color:#ff8d8d}.allow{color:#f5d27a}
    .v{padding:0 12px 12px;font-size:15px}
  </style>
  <div class="v">${esc(variantLabel)} vs ${esc(baselineLabel)}: <b class="${comparison.status === 'pass' ? 'ok' : 'bad'}">${comparison.status.toUpperCase()}</b></div>
  <div class="row">
    <div class="col"><h2>baseline: ${esc(baselineLabel)}</h2><img src="data:image/png;base64,${b64(baselinePng)}"></div>
    <div class="col"><h2>variant: ${esc(variantLabel)}</h2><img src="data:image/png;base64,${b64(variantPng)}"><ul>${rows}</ul></div>
  </div>`;
  const page = await browser.newPage({ viewport: { width: panelWidth * 2 + 56, height: 900 }, deviceScaleFactor: 1 });
  try {
    await page.setContent(html, { waitUntil: 'load' });
    await page.screenshot({ path: outPath, fullPage: true });
  } finally {
    await page.close();
  }
  return outPath;
};
