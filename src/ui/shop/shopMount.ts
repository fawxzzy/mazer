import '../dom/primitives.css';
import '../feedback/feedbackPopup.css';
import '../mail/mail.css';
import './shop.css';
import { FEEDBACK_SCRIM_CLASS, installFeedbackKeyIsolation, trapTabInside } from '../feedback/feedbackKeyIsolation';
import { applyFeedbackTheme } from '../feedback/feedbackTheme';
import { removePolishSheet } from '../polish/polishSheetExit';
import { createHelpSheetBackSvg, resolveHelpSheetBackSpec } from '../help/helpSheetBack';
import { createShopSheet, type ShopSheetHandle, type ShopSheetOptions } from './shopSheet';
import { SHOP_COPY } from './shopCopy';

/**
 * Coin shop (coinshop-20270101): puts the Shop sheet on the page as a modal over the game. Same plumbing as the Mail mount
 * (mailMount.ts): the rating popup's scrim class, the shared sheet shell with a back arrow, Escape / backdrop = Back, Tab
 * stays inside, focus returns. The only module that touches the real document for the shop; loaded on demand by
 * legacyShopHook.ts so the sheet, its CSS and the kit stay out of the boot bundle (and out of flag-off players entirely).
 */
export type ShopCloseReason = 'close' | 'back';

export interface ShopMountShell {
  resolveCssVars: () => Record<string, string>;
  /** The Beacon block's colour (a 0xRRGGBB number). */
  accent: number;
}

export interface ShopMountOptions extends Omit<ShopSheetOptions, 'shell' | 'onClose'> {
  readonly theme?: 'default' | 'dark';
  readonly onClose: (reason: ShopCloseReason) => void;
  readonly shell?: ShopMountShell;
  readonly host?: HTMLElement;
  readonly doc?: Document;
}

export interface ShopMountHandle {
  readonly scrim: HTMLElement;
  readonly sheet: ShopSheetHandle;
  close: () => void;
  isClosed: () => boolean;
}

export const SHOP_SHEET_BACK_LABEL = SHOP_COPY.backToMenu;

const readExitSizePx = (vars: Record<string, string>): number => {
  const parsed = Number.parseFloat(vars['--mazer-sheet-exit-size'] ?? '');
  return Number.isFinite(parsed) ? parsed : 44;
};

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const mountShopSheet = (options: ShopMountOptions): ShopMountHandle => {
  const doc = options.doc ?? document;
  const host = options.host ?? doc.body;
  const previousFocus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
  let closed = false;
  const shell = options.shell;

  const scrim = doc.createElement('div');
  scrim.className = `${FEEDBACK_SCRIM_CLASS} mazer-mail-scrim`;
  scrim.dataset.mazerComponent = 'ShopScrim';
  applyFeedbackTheme(scrim, options.theme ?? 'default');
  const applyShellVars = (): void => {
    if (!shell) return;
    for (const [name, value] of Object.entries(shell.resolveCssVars())) scrim.style.setProperty(name, value);
  };
  const view = doc.defaultView;
  let resizeTimer: number | undefined;
  const onResize = (): void => {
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

  const close = (reason: ShopCloseReason = shell ? 'back' : 'close'): void => {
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

  const sheet = createShopSheet({
    adapter: options.adapter,
    categories: options.categories,
    layout: options.layout,
    onClose: () => close(),
    onLooks: options.onLooks,
    onState: options.onState,
    prices: options.prices,
    shell: shell !== undefined
  }, doc);

  installFeedbackKeyIsolation(scrim, { onEscape: () => close(), onTab: (event) => trapTabInside(sheet.root, event, FOCUSABLE, doc) });
  scrim.addEventListener('click', (event) => {
    if (event.target === scrim) close();
  });

  if (shell) {
    const back = doc.createElement('button');
    back.type = 'button';
    back.className = 'mazer-mail__sheet-back';
    back.setAttribute('aria-label', SHOP_SHEET_BACK_LABEL);
    back.dataset.mazerComponent = 'ShopSheetBack';
    back.append(createHelpSheetBackSvg(resolveHelpSheetBackSpec(readExitSizePx(shell.resolveCssVars()), shell.accent), doc));
    back.addEventListener('click', () => close('back'));
    sheet.root.prepend(back);
  }
  scrim.append(sheet.root);
  host.append(scrim);
  sheet.root.focus({ preventScroll: true });

  return { close, isClosed: () => closed, scrim, sheet };
};
