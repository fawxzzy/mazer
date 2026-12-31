import '../dom/primitives.css';
import '../feedback/feedbackPopup.css';
import './mail.css';
import { FEEDBACK_SCRIM_CLASS, installFeedbackKeyIsolation, trapTabInside } from '../feedback/feedbackKeyIsolation';
import { applyFeedbackTheme } from '../feedback/feedbackTheme';
import { removePolishSheet } from '../polish/polishSheetExit';
import { createHelpSheetBackSvg, resolveHelpSheetBackSpec } from '../help/helpSheetBack';
import { MAIL_COPY } from './mailCopy';
import { createMailSheet, type MailSheetHandle } from './mailSheet';
import type { MailSource } from './mailSource';

/**
 * Mail (MAZER-MSG-003): puts the Mail sheet on the page as a modal over the game. The only module that touches the real
 * document for Mail, loaded on demand (legacyMailHook.ts), so the sheet, its CSS and the kit are not in the boot bundle.
 * Same plumbing as Help: the rating popup's scrim class (the game's window-level key handlers skip anything typed here),
 * its z-index and the dark-theme remap. Keys stop at the scrim; Escape closes; Tab stays inside the sheet; a tap on the
 * dim backdrop closes; focus goes back where it was.
 *
 * Shared sheet shell (main menu, Zac 2026-12-20 "match the other dropdown menus"): with `shell` the card hangs from the
 * header row like Settings, the Guide, Help and the Leaderboard, the header Menu button's place holds the back arrow (the
 * same Beacon block as Help's, helpSheetBack.ts) and there is no Close button. Every close then reads as a Back (Escape,
 * the backdrop and the arrow), and the scene reopens the Menu dropdown it came from.
 */
/** Why the sheet closed: 'back' = the shell's back path (arrow, Escape, backdrop), 'close' = anything else. */
export type MailCloseReason = 'close' | 'back';

export interface MailMountShell {
  /** The shell frame as CSS custom properties (legacyDomSheetShell.ts), read again on resize. */
  resolveCssVars: () => Record<string, string>;
  /** The Beacon block's colour (a 0xRRGGBB number; the scene passes the theme's accent). */
  accent: number;
}

export interface MailMountOptions {
  readonly source: MailSource;
  readonly theme?: 'default' | 'dark';
  readonly showHelpList?: boolean;
  /** Called once, after the sheet is gone, however it closed. */
  readonly onClose: (reason: MailCloseReason) => void;
  /** The shared sheet shell (main menu only); absent = the centred modal with its Close button (tests). */
  readonly shell?: MailMountShell;
  readonly onSeenChanged?: () => void;
  readonly host?: HTMLElement;
  readonly doc?: Document;
}

export interface MailMountHandle {
  readonly scrim: HTMLElement;
  readonly sheet: MailSheetHandle;
  close: () => void;
  isClosed: () => boolean;
}

/** The back arrow's accessible name. */
export const MAIL_SHEET_BACK_LABEL = MAIL_COPY.backToMenu;

const readExitSizePx = (vars: Record<string, string>): number => {
  const parsed = Number.parseFloat(vars['--mazer-sheet-exit-size'] ?? '');
  return Number.isFinite(parsed) ? parsed : 44;
};

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const mountMailSheet = (options: MailMountOptions): MailMountHandle => {
  const doc = options.doc ?? document;
  const host = options.host ?? doc.body;
  const previousFocus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
  let closed = false;
  const shell = options.shell;

  const scrim = doc.createElement('div');
  scrim.className = `${FEEDBACK_SCRIM_CLASS} mazer-mail-scrim`;
  scrim.dataset.mazerComponent = 'MailScrim';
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
    scrim.classList.add('mazer-mail-scrim--shell');
    applyShellVars();
    view?.addEventListener('resize', onResize);
  }

  const close = (reason: MailCloseReason = shell ? 'back' : 'close'): void => {
    if (closed) return;
    closed = true;
    view?.removeEventListener('resize', onResize);
    if (view) view.clearTimeout(resizeTimer);
    removePolishSheet(scrim, () => sheet.destroy());
    try {
      previousFocus?.focus({ preventScroll: true });
    } catch {
      // The element may be gone; the game keeps working without a restored focus.
    }
    options.onClose(reason);
  };

  const sheet = createMailSheet({
    onClose: () => close(),
    onSeenChanged: options.onSeenChanged,
    shell: shell !== undefined,
    showHelpList: options.showHelpList,
    source: options.source
  }, doc);

  installFeedbackKeyIsolation(scrim, { onEscape: () => close(), onTab: (event) => trapTabInside(sheet.root, event, FOCUSABLE, doc) });
  scrim.addEventListener('click', (event) => {
    if (event.target === scrim) close();
  });

  if (shell) {
    // The back arrow lives inside the dialog (so Tab reaches it) and is fixed over the header Menu button's place.
    const back = doc.createElement('button');
    back.type = 'button';
    back.className = 'mazer-mail__sheet-back';
    back.setAttribute('aria-label', MAIL_SHEET_BACK_LABEL);
    back.dataset.mazerComponent = 'MailSheetBack';
    back.append(createHelpSheetBackSvg(resolveHelpSheetBackSpec(readExitSizePx(shell.resolveCssVars()), shell.accent), doc));
    back.addEventListener('click', () => close('back'));
    sheet.root.prepend(back);
  }
  scrim.append(sheet.root);
  host.append(scrim);
  sheet.root.focus({ preventScroll: true });

  return { close, isClosed: () => closed, scrim, sheet };
};
