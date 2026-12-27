/**
 * Checks for scripts/visual/options-tap-audit.mjs, split out so they run in CI without a browser
 * (tests/architecture/options-tap-audit-checks.test.ts feeds them recorded measurements).
 *
 * - collectControls runs IN the page (Playwright serialises it, so it must stay self-contained: no imports, no outer
 *   names). It returns one plain record per visible interactive control.
 * - findingsFor is pure: record in, list of problem lines out.
 *
 * Text overflow (2026-12-26 live audit): the trail-cost bench button "C + A (withdrawn)" was 70 px wide with a 58 px
 * content box, and its unbreakable word "(withdrawn)" ran 3-6 px past the button edge in chromium and webkit at 320 and
 * 390 px. The 44 px tap check could not see it (the box was big enough; the text was not inside it). The overflow check
 * flags scrollWidth > clientWidth on a control whose text is meant to sit inside it.
 */

export const TAP_MIN_PX = 44;
/** scrollWidth and clientWidth are whole pixels; a strict > already ignores sub-pixel text that still fits. */
export const OVERFLOW_TOLERANCE_PX = 0;

/**
 * In-page collector. `selector` is the interactive-control selector. Self-contained by design (see file header).
 * @param {string} selector
 */
export function collectControls(selector) {
  const cssPath = (el) => {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && node !== document.body && parts.length < 6) {
      if (node.id) { parts.unshift(`#${CSS.escape(node.id)}`); break; }
      let part = node.tagName.toLowerCase();
      const cls = [...node.classList].filter((c) => !c.startsWith('is-')).slice(0, 2);
      if (cls.length > 0) part += cls.map((c) => `.${CSS.escape(c)}`).join('');
      const parent = node.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.tagName === node.tagName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      node = node.parentElement;
    }
    return parts.join(' > ');
  };
  const records = [];
  for (const el of document.querySelectorAll(selector)) {
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || el.classList.contains('mazer-accessibility-shortcut')) continue;
    if (el instanceof HTMLInputElement && el.type === 'hidden') continue;
    const choice = el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio');
    const target = choice ? el.closest('label') ?? (el.id ? document.querySelector(`label[for="${el.id}"]`) : null) ?? el : el;
    const box = target.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) continue;
    const field = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
    records.push({
      tag: el.tagName.toLowerCase(),
      label: (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 32),
      selector: cssPath(el),
      width: Math.round(box.width * 10) / 10,
      height: Math.round(box.height * 10) / 10,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      // A form field scrolls its own value and a scroll strip scrolls on purpose: neither is text spilling out.
      textInside: !field && style.overflowX !== 'auto' && style.overflowX !== 'scroll' && (el.textContent ?? '').trim().length > 0
    });
  }
  return records;
}

/**
 * Pure: the problem lines for one collected record (empty when it passes).
 * @param {{tag:string,label:string,selector:string,width:number,height:number,scrollWidth:number,clientWidth:number,textInside:boolean}} record
 * @param {{tap?: boolean, overflow?: boolean}} [checks]
 * @returns {string[]}
 */
export function findingsFor(record, checks = {}) {
  const found = [];
  const name = `${record.tag} "${record.label.slice(0, 24)}" (${record.selector})`;
  if (checks.tap !== false && (record.width < TAP_MIN_PX || record.height < TAP_MIN_PX)) {
    found.push(`tap ${name} ${record.width.toFixed(1)}x${record.height.toFixed(1)}`);
  }
  if (checks.overflow !== false && record.textInside && record.clientWidth > 0
    && record.scrollWidth > record.clientWidth + OVERFLOW_TOLERANCE_PX) {
    found.push(`overflow ${name} text ${record.scrollWidth} px in a ${record.clientWidth} px box (+${record.scrollWidth - record.clientWidth})`);
  }
  return found;
}
