/**
 * UI polish pass (ui-polish-20261230, motion M1): the exit half of a DOM sheet's fade.
 *
 * The enter half is CSS only (src/styles/uiPolish.css). A sheet's close calls `removePolishSheet(root, beforeRemove)`:
 *   - polish off, or reduced motion: `beforeRemove()` then `root.remove()`, synchronously, exactly today's order;
 *   - polish on: the root is marked `data-polish-leaving` (CSS fades it out and drops its pointer events), made inert,
 *     and removed after the `fast` step (120 ms); `beforeRemove()` runs right before the removal.
 * The flag is read through uiPolishFlag.ts and reduced motion through reducedMotionDom.ts; nothing else is decided here.
 */
import { isUiPolishEnabled } from '../../legacy-runtime/uiPolishFlag';
import { readMazerReducedMotion } from '../../render/reducedMotionDom';
import { resolvePolishSheetExitMs } from './uiPolishPlan';

export const POLISH_LEAVING_ATTRIBUTE = 'data-polish-leaving';

export const removePolishSheet = (root: HTMLElement, beforeRemove?: () => void): void => {
  const doc = root.ownerDocument;
  const view = doc?.defaultView ?? null;
  const exitMs = resolvePolishSheetExitMs(isUiPolishEnabled(doc), readMazerReducedMotion(view));
  if (exitMs <= 0 || !view || !root.isConnected) {
    beforeRemove?.();
    root.remove();
    return;
  }
  root.setAttribute(POLISH_LEAVING_ATTRIBUTE, 'true');
  root.setAttribute('aria-hidden', 'true');
  (root as HTMLElement & { inert?: boolean }).inert = true;
  view.setTimeout(() => {
    beforeRemove?.();
    root.remove();
  }, exitMs);
};
