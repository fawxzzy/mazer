/**
 * The share sheet's key guard and tap isolation (review-fix 2026-12-19). Pure DOM wiring, no CSS or kit imports, so
 * it is testable without a browser.
 *
 * Keys are caught on the window in the CAPTURE phase, before Phaser's window listener and the scene's document
 * fallback, wherever focus is. A listener on the sheet's own layer is not enough: a tap on the picture moves focus to
 * the page body, the layer listener never runs, and Escape or P then resumed the run under the open sheet.
 *  - keydown / keypress never travel on to the game.
 *  - Escape closes the sheet.
 *  - Tab and Shift+Tab stay on the sheet's buttons (wrapping; disabled ones are skipped).
 *  - Enter and Space keep their default, so they press the focused button.
 *  - keyup passes on purpose: it only releases a held move key, and swallowing it would leave that key held when the
 *    run resumes.
 */
export interface ShareSheetKeyGuardOptions {
  readonly win: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> | null | undefined;
  readonly doc: Pick<Document, 'activeElement'>;
  /** The Tab stops in order (read on each Tab, so a button enabled later joins). */
  readonly stops: () => readonly HTMLElement[];
  readonly onEscape: () => void;
}

export const SHARE_SHEET_GUARDED_KEY_EVENTS = Object.freeze(['keydown', 'keypress'] as const);

/**
 * Taps stop at the share surfaces too (review-fix QA 2026-12-19). Phaser listens for mousedown / touchstart on the
 * WINDOW and hit-tests its own objects at those coordinates even when the press began on a DOM node, so a tap on the
 * sheet's picture reached the in-game menu's outside-tap scrim under it and resumed the run. Stopping `pointerdown`
 * alone was not enough: Phaser reads the mouse and touch events, not pointer events.
 *  - The sheet (modal, full screen) stops presses and releases: nothing under it may act.
 *  - The chip stops presses only: a board swipe that ends on the chip must still release in the game.
 */
export const SHARE_SURFACE_PRESS_EVENTS = Object.freeze(['pointerdown', 'mousedown', 'touchstart'] as const);
export const SHARE_SHEET_RELEASE_EVENTS = Object.freeze(['pointerup', 'mouseup', 'touchend', 'touchcancel'] as const);

/** Bubble-phase listeners on the node itself, so the sheet's own buttons still get the tap first. */
export const isolateSharePointers = (
  node: Pick<EventTarget, 'addEventListener'>,
  surface: 'sheet' | 'chip'
): void => {
  const stop = (event: Event): void => event.stopPropagation();
  const types = surface === 'sheet'
    ? [...SHARE_SURFACE_PRESS_EVENTS, ...SHARE_SHEET_RELEASE_EVENTS]
    : [...SHARE_SURFACE_PRESS_EVENTS];
  for (const type of types) node.addEventListener(type, stop);
};

type GuardedKeyEvent = Pick<KeyboardEvent, 'type' | 'key' | 'shiftKey' | 'preventDefault' | 'stopPropagation'>;

/** Installs the guard and returns its remover (idempotent). */
export const installShareSheetKeyGuard = (options: ShareSheetKeyGuardOptions): (() => void) => {
  const { doc, onEscape, stops, win } = options;
  const onKey = (raw: Event): void => {
    const event = raw as unknown as GuardedKeyEvent;
    event.stopPropagation();
    if (event.type !== 'keydown') return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onEscape();
      return;
    }
    if (event.key !== 'Tab') return;
    event.preventDefault();
    const items = stops().filter((node) => (node as HTMLButtonElement).disabled !== true);
    if (items.length === 0) return;
    const index = items.indexOf(doc.activeElement as HTMLElement);
    const nextIndex = index < 0 ? 0 : (index + (event.shiftKey ? items.length - 1 : 1)) % items.length;
    items[nextIndex]!.focus({ preventScroll: true });
  };
  for (const type of SHARE_SHEET_GUARDED_KEY_EVENTS) win?.addEventListener(type, onKey, { capture: true });
  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    for (const type of SHARE_SHEET_GUARDED_KEY_EVENTS) win?.removeEventListener(type, onKey, { capture: true });
  };
};
