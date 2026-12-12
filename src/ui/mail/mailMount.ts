import '../dom/primitives.css';
import '../feedback/feedbackPopup.css';
import './mail.css';
import { FEEDBACK_SCRIM_CLASS, installFeedbackKeyIsolation, trapTabInside } from '../feedback/feedbackKeyIsolation';
import { applyFeedbackTheme } from '../feedback/feedbackTheme';
import { createMailSheet, type MailSheetHandle } from './mailSheet';
import type { MailSource } from './mailSource';

/**
 * Mail (MAZER-MSG-003): puts the Mail sheet on the page as a modal over the game. The only module that touches the real
 * document for Mail, loaded on demand (legacyMailHook.ts), so the sheet, its CSS and the kit are not in the boot bundle.
 * Same plumbing as Help: the rating popup's scrim class (the game's window-level key handlers skip anything typed here),
 * its z-index and the dark-theme remap. Keys stop at the scrim; Escape closes; Tab stays inside the sheet; a tap on the
 * dim backdrop closes; focus goes back where it was.
 */
export interface MailMountOptions {
  readonly source: MailSource;
  readonly theme?: 'default' | 'dark';
  readonly showHelpList?: boolean;
  /** Called once, after the sheet is gone, however it closed. */
  readonly onClose: () => void;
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

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const mountMailSheet = (options: MailMountOptions): MailMountHandle => {
  const doc = options.doc ?? document;
  const host = options.host ?? doc.body;
  const previousFocus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
  let closed = false;

  const scrim = doc.createElement('div');
  scrim.className = `${FEEDBACK_SCRIM_CLASS} mazer-mail-scrim`;
  scrim.dataset.mazerComponent = 'MailScrim';
  applyFeedbackTheme(scrim, options.theme ?? 'default');

  const close = (): void => {
    if (closed) return;
    closed = true;
    sheet.destroy();
    scrim.remove();
    try {
      previousFocus?.focus({ preventScroll: true });
    } catch {
      // The element may be gone; the game keeps working without a restored focus.
    }
    options.onClose();
  };

  const sheet = createMailSheet({
    onClose: close,
    onSeenChanged: options.onSeenChanged,
    showHelpList: options.showHelpList,
    source: options.source
  }, doc);

  installFeedbackKeyIsolation(scrim, { onEscape: () => close(), onTab: (event) => trapTabInside(sheet.root, event, FOCUSABLE, doc) });
  scrim.addEventListener('click', (event) => {
    if (event.target === scrim) close();
  });

  scrim.append(sheet.root);
  host.append(scrim);
  sheet.root.focus({ preventScroll: true });

  return { close, isClosed: () => closed, scrim, sheet };
};
