import '../dom/primitives.css';
import '../feedback/feedbackPopup.css';
import './help.css';
import { FEEDBACK_SCRIM_CLASS, installFeedbackKeyIsolation, trapTabInside } from '../feedback/feedbackKeyIsolation';
import { applyFeedbackTheme } from '../feedback/feedbackTheme';
import { removePolishSheet } from '../polish/polishSheetExit';
import { createHelpPopup, type HelpPopupHandle } from './helpPopup';
import { createHelpSheetBackSvg, resolveHelpSheetBackSpec } from './helpSheetBack';
import type { HelpDraft, HelpSubmitResult } from './helpState';

/**
 * Help screen (MAZER-ONB-001 family): puts the Help sheet on the page as a modal over the game. The only module that
 * touches the real document for Help, loaded on demand (legacyHelpLauncher.ts), so the sheet, its CSS and the kit are
 * not in the boot bundle.
 *
 * It reuses the rating popup's modal plumbing on purpose: the same scrim class (so the game's window-level key handlers
 * skip anything typed here, feedbackKeyIsolation.ts), the same z-index, the same dark-theme remap (feedbackTheme.ts).
 *
 *  - Keyboard: keys stop at the scrim; Escape closes; Tab stays inside the sheet.
 *  - Close: the Close button, Done on the receipt, Escape, or a tap on the dim backdrop while nothing is typed (an
 *    accidental tap must never throw away a message). Focus goes back to where it was.
 *  - Shared sheet shell (main menu, design batch A part 2, Zac 2026-12-19): with `shell` the card hangs from the header
 *    row like Settings and the Guide, the header Menu button's place holds the back arrow (an SVG of the same Beacon
 *    block, helpSheetBack.ts) and there is no Close button. Every close then reads as a Back (the scene reopens the Menu
 *    dropdown); only "All tips" leaves another way.
 */
/** Why the sheet closed: 'back' = the shell's back path (arrow, Escape, backdrop, Done), 'all-tips' = handed to the Guide. */
export type HelpCloseReason = 'close' | 'back' | 'all-tips';

export interface HelpMountShell {
  /** The shell frame as CSS custom properties (legacySheetShell.ts resolveLegacySheetShellCssVars), read again on resize. */
  resolveCssVars: () => Record<string, string>;
  /** The Beacon block's colour (a 0xRRGGBB number; the scene passes the theme's accent). */
  accent: number;
}

export interface HelpMountOptions {
  /** Sends the draft. Resolves to the outcome; must not throw (a throw is treated as a generic failure). */
  submit: (draft: HelpDraft) => Promise<HelpSubmitResult>;
  /** Called once, after the sheet is gone, however it closed. */
  onClose: (reason: HelpCloseReason) => void;
  /** The shared sheet shell (main menu only); absent = the centred modal with its Close button (pause, tests). */
  shell?: HelpMountShell;
  /** "All tips": the sheet closes first, then the scene opens the Guide with every tip. */
  onAllTips?: () => void;
  includeShards?: boolean;
  boards?: readonly string[];
  allTipsLabel?: string | null;
  /** From the scene's real session state. */
  signedIn?: boolean;
  theme?: 'default' | 'dark';
  host?: HTMLElement;
  doc?: Document;
}

export interface HelpMountHandle {
  readonly scrim: HTMLElement;
  readonly popup: HelpPopupHandle;
  close: () => void;
  isClosed: () => boolean;
}

/** The back arrow's accessible name (the form's own Back to topics keeps "Back"). */
export const HELP_SHEET_BACK_LABEL = 'Back to menu';

const readExitSizePx = (vars: Record<string, string>): number => {
  const parsed = Number.parseFloat(vars['--mazer-sheet-exit-size'] ?? '');
  return Number.isFinite(parsed) ? parsed : 44;
};

const FOCUSABLE = 'button:not([disabled]), textarea:not([disabled]), [href], input:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

export const mountHelpPopup = (options: HelpMountOptions): HelpMountHandle => {
  const doc = options.doc ?? document;
  const host = options.host ?? doc.body;
  const previousFocus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
  let closed = false;
  const shell = options.shell;

  const scrim = doc.createElement('div');
  scrim.className = `${FEEDBACK_SCRIM_CLASS} mazer-help-scrim`;
  scrim.dataset.mazerComponent = 'HelpScrim';
  applyFeedbackTheme(scrim, options.theme ?? 'default');
  const applyShellVars = (): void => {
    if (!shell) return;
    for (const [name, value] of Object.entries(shell.resolveCssVars())) scrim.style.setProperty(name, value);
  };
  const view = doc.defaultView;
  let resizeTimer: number | undefined;
  const onResize = (): void => {
    // The scene re-lays out on its own resize; read the frame again once it has.
    applyShellVars();
    if (view) {
      view.clearTimeout(resizeTimer);
      resizeTimer = view.setTimeout(applyShellVars, 250);
    }
  };
  if (shell) {
    scrim.classList.add('mazer-help-scrim--shell');
    applyShellVars();
    view?.addEventListener('resize', onResize);
  }

  const close = (reason: HelpCloseReason = shell ? 'back' : 'close'): void => {
    if (closed) return;
    closed = true;
    view?.removeEventListener('resize', onResize);
    if (view) view.clearTimeout(resizeTimer);
    removePolishSheet(scrim);
    try {
      previousFocus?.focus({ preventScroll: true });
    } catch {
      // The element may be gone; the game keeps working without a restored focus.
    }
    options.onClose(reason);
  };

  const popup = createHelpPopup({
    allTipsLabel: options.allTipsLabel ?? null,
    clipboard: doc.defaultView?.navigator?.clipboard ?? null,
    boards: options.boards ?? [],
    includeShards: options.includeShards === true,
    signedIn: options.signedIn === true,
    shell: shell !== undefined,
    onAllTips: () => {
      close('all-tips');
      options.onAllTips?.();
    },
    // Close (and Done on the receipt) is ignored while a send is in flight, so a player never reopens and sends the same
    // message twice.
    onClose: () => {
      if (popup.getDraft().phase !== 'sending') close();
    },
    onSubmit: (draft) => {
      void options.submit(draft).then(
        (result) => result,
        (): HelpSubmitResult => ({ status: 'failed' })
      ).then((result) => {
        if (closed) return;
        popup.dispatch({ type: 'result', result });
      });
    }
  }, doc);

  // Escape never throws away a typed draft or a send in flight (same rule as a backdrop tap); the Close button still works.
  installFeedbackKeyIsolation(scrim, { onEscape: () => {
    const draft = popup.getDraft();
    if (draft.phase !== 'sending' && draft.message.trim().length === 0) close();
  }, onTab: (event) => trapTabInside(popup.root, event, FOCUSABLE, doc) });
  scrim.addEventListener('click', (event) => {
    if (event.target !== scrim) return;
    const draft = popup.getDraft();
    if (draft.phase !== 'sending' && draft.message.trim().length === 0) close();
  });

  if (shell) {
    // The back arrow lives inside the dialog (so Tab reaches it) and is fixed over the header Menu button's place.
    const back = doc.createElement('button');
    back.type = 'button';
    back.className = 'mazer-help__sheet-back';
    back.setAttribute('aria-label', HELP_SHEET_BACK_LABEL);
    back.dataset.mazerComponent = 'HelpSheetBack';
    back.append(createHelpSheetBackSvg(resolveHelpSheetBackSpec(readExitSizePx(shell.resolveCssVars()), shell.accent), doc));
    back.addEventListener('click', () => {
      if (popup.getDraft().phase !== 'sending') close('back');
    });
    popup.root.prepend(back);
  }
  scrim.append(popup.root);
  host.append(scrim);
  popup.root.tabIndex = -1;
  popup.root.focus({ preventScroll: true });

  return { close, isClosed: () => closed, popup, scrim };
};
