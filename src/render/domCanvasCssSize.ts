/**
 * Sets the on-screen (CSS) size of a DOM canvas so it actually renders at that size.
 *
 * base.css gives every canvas `width: 100% !important; height: 100% !important` (the Phaser game canvas fills #app).
 * An author `!important` beats a plain inline style and every class rule, so a DOM canvas sized with
 * `canvas.style.width = '34px'` or a `.x { width: 20px }` class silently renders at 100% of its box instead: the
 * notice icon filled its 44 px well (meant 34), the hint icon its 32 px well (meant 24), and the share chip icon fell
 * back to its backing size (60 px at DPR 3, meant 20). Only an inline `!important` wins, so every sized DOM canvas
 * goes through here. tests/render/dom-canvas-css-size.test.ts guards the pattern across src/.
 */
export interface DomCanvasCssStyle {
  width: string;
  height: string;
  setProperty?(name: string, value: string, priority?: string): void;
}

export const setDomCanvasCssSize = (canvas: { style: DomCanvasCssStyle }, width: string, height: string = width): void => {
  const { style } = canvas;
  if (typeof style.setProperty === 'function') {
    style.setProperty('width', width, 'important');
    style.setProperty('height', height, 'important');
    return;
  }
  // A plain test double: no cascade to win against.
  style.width = width;
  style.height = height;
};
