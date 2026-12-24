/**
 * MAZER-FB-001: keeps keys typed into the feedback popup away from the game behind it. No CSS, no kit imports, so the
 * always-loaded control-hint presenter can import the target check without pulling the popup into the boot bundle.
 *
 *  - Bubble-phase listeners (Phaser's window keyboard, the scene's document key handlers) never see a key typed in the
 *    popup: keydown / keyup / keypress stop at the scrim.
 *  - Capture-phase window listeners run BEFORE the scrim, so stopping there cannot help; they call
 *    isInsideFeedbackPopup(event.target) and skip the event themselves.
 */

export const FEEDBACK_SCRIM_CLASS = 'mazer-feedback-scrim';

/** True when the event target sits inside the feedback popup's scrim (a key typed into the note, a focused star). */
export const isInsideFeedbackPopup = (target: EventTarget | null | undefined): boolean => {
  const candidate = target as { closest?: (selector: string) => unknown } | null | undefined;
  if (candidate === null || candidate === undefined || typeof candidate.closest !== 'function') return false;
  try {
    return candidate.closest(`.${FEEDBACK_SCRIM_CLASS}`) !== null;
  } catch {
    return false;
  }
};

export interface FeedbackKeyIsolationOptions {
  /** Escape: the popup closes (default is prevented first). */
  onEscape: () => void;
  /** Tab / Shift+Tab: the caller keeps focus inside the card. */
  onTab: (event: KeyboardEvent) => void;
}

/** True when neither the node nor any ancestor is `hidden` (a button inside a hidden row is not a Tab stop). */
export const isShownInTree = (node: HTMLElement): boolean => {
  for (let current: HTMLElement | null = node; current; current = current.parentElement) {
    if (current.hidden) return false;
  }
  return true;
};

/**
 * The one Tab trap for the popups on the scrim (Help, Mail, rating card). Focus never walks out to the game page:
 *  - no stop left (a saved rating card: stars, note and Submit disabled, its actions row hidden): the root keeps focus;
 *  - focus somehow outside the root: it is pulled back to the first stop;
 *  - Shift+Tab on the first stop (or the root) wraps to the last, Tab on the last wraps to the first.
 * Visibility checks every ancestor (isShownInTree): a `!node.hidden` test alone counts a stop inside a hidden row.
 * Shared by helpMount.ts, mailMount.ts and feedbackMount.ts so the three traps cannot drift apart again.
 */
export const trapTabInside = (
  root: HTMLElement,
  event: Pick<KeyboardEvent, 'shiftKey' | 'preventDefault'>,
  focusable: string,
  doc: Pick<Document, 'activeElement'>
): void => {
  // `[tabindex]` also matches a disabled button that keeps tabindex="0" (the picked star after a saved rating), which the
  // browser will not focus, so disabled stops are dropped too.
  const items = Array.from(root.querySelectorAll<HTMLElement>(focusable))
    .filter((node) => isShownInTree(node) && (node as HTMLButtonElement).disabled !== true);
  const active = doc.activeElement;
  if (items.length === 0) {
    event.preventDefault();
    root.focus({ preventScroll: true });
    return;
  }
  const first = items[0]!;
  const last = items[items.length - 1]!;
  if (active === null || (active !== root && !root.contains(active))) {
    event.preventDefault();
    first.focus();
    return;
  }
  if (event.shiftKey && (active === first || active === root)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
};

export const installFeedbackKeyIsolation = (
  scrim: Pick<EventTarget, 'addEventListener'>,
  options: FeedbackKeyIsolationOptions
): void => {
  const stop = (event: Event): void => event.stopPropagation();
  scrim.addEventListener('keyup', stop);
  scrim.addEventListener('keypress', stop);
  scrim.addEventListener('keydown', (event) => {
    event.stopPropagation();
    const key = (event as KeyboardEvent).key;
    if (key === 'Escape') {
      event.preventDefault();
      options.onEscape();
      return;
    }
    if (key === 'Tab') options.onTab(event as KeyboardEvent);
  });
};
