import '../dom/primitives.css';
import './shareCardSheet.css';
import { createMazerButton } from '../dom/MazerButton';
import { paintButtonIcon, resolveButtonIconColours } from '../../render/buttonIcons';
import { setDomCanvasCssSize } from '../../render/domCanvasCssSize';
import { designTokens } from '../../theme/tokens';
import { drawShareCard } from './shareCardImage';
import type { ShareCardModel } from './shareCardModel';
import { SHARE_FILE_NAME, sendShareCard, shareOutcomeMessage, type ShareSendNavigator, type ShareSendOutcome } from './shareCardSend';
import { installShareSheetKeyGuard, isolateSharePointers } from './shareSheetKeys';
import { removePolishSheet } from '../polish/polishSheetExit';

/**
 * The share sheet and the after-clear chip (lazy chunk: loaded the first time either is needed).
 *
 * Sheet: shows exactly the picture that will be sent, then Share (system share sheet with the picture and the text;
 * download + copy where there is none) and Close. It opens over the pause screen, so the run stays paused. Escape, a
 * tap outside the panel and Close all close it; a key pressed while it is open never reaches the game, wherever focus
 * is (window capture listener), and Tab stays on its two buttons.
 *
 * Chip: "Share level N" with the game's own share icon, after clearing every 10th level only (spot D). The presenter
 * decides when it shows and hides; this file only draws it.
 */
export interface ShareSheetHandle {
  readonly layer: HTMLElement;
  /** Resolves once the picture is ready to send (tests). */
  readonly ready: Promise<void>;
  close(): void;
}

export interface ShareSheetOptions {
  readonly doc?: Document;
  readonly nav?: ShareSendNavigator | null;
  readonly onClose?: () => void;
  /** Tests: observe each send. */
  readonly onSent?: (outcome: ShareSendOutcome) => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
  const n = doc.createElement(tag);
  n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

const toPngFile = (canvas: HTMLCanvasElement): Promise<File | null> => new Promise((resolve) => {
  try {
    if (typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    canvas.toBlob((blob) => {
      resolve(blob && typeof File === 'function' ? new File([blob], SHARE_FILE_NAME, { type: 'image/png' }) : null);
    }, 'image/png');
  } catch {
    resolve(null);
  }
});

const waitForFont = async (doc: Document): Promise<void> => {
  try {
    await doc.fonts?.load?.(`700 76px ${designTokens.fonts.ui}`);
  } catch {
    // The system fallback font draws the same layout.
  }
};

export const mountShareSheet = (model: ShareCardModel, options: ShareSheetOptions = {}): ShareSheetHandle => {
  const doc = options.doc ?? document;
  const nav = options.nav === undefined ? (doc.defaultView?.navigator as ShareSendNavigator | undefined) : options.nav;
  const layer = el(doc, 'div', 'mazer-share');
  layer.setAttribute('role', 'dialog');
  layer.setAttribute('aria-modal', 'true');
  layer.setAttribute('aria-label', `Share ${model.title.toLowerCase()}`);
  const panel = el(doc, 'div', 'mazer-share__panel');
  const title = el(doc, 'h2', 'mazer-share__title', `Share ${model.title.toLowerCase()}`);
  const img = el(doc, 'img', 'mazer-share__img');
  img.alt = model.alt;
  const fine = el(doc, 'p', 'mazer-share__fine', 'Sends this picture with the result text.');
  fine.setAttribute('aria-live', 'polite');
  const actions = el(doc, 'div', 'mazer-share__actions');
  const share = createMazerButton({ label: 'Share', tone: 'primary' }, doc);
  const closeButton = createMazerButton({ label: 'Close', tone: 'secondary' }, doc);
  share.disabled = true;
  actions.append(share, closeButton);
  panel.append(title, img, fine, actions);
  layer.append(panel);

  let closed = false;
  let file: File | null = null;
  // Escape or P must never resume the run under the open sheet, wherever focus is (shareSheetKeys.ts).
  const removeKeyGuard = installShareSheetKeyGuard({
    doc,
    onEscape: () => close(),
    stops: () => [share, closeButton],
    win: doc.defaultView
  });
  const close = (): void => {
    if (closed) return;
    closed = true;
    removeKeyGuard();
    removePolishSheet(layer);
    options.onClose?.();
  };

  const ready = (async (): Promise<void> => {
    await waitForFont(doc);
    if (closed) return;
    const canvas = drawShareCard(doc.createElement('canvas'), model);
    try {
      img.src = canvas.toDataURL('image/png');
    } catch {
      // A blank preview still leaves the text to share.
    }
    file = await toPngFile(canvas);
    share.disabled = false;
  })();

  share.addEventListener('click', () => {
    // Synchronous from the tap (iOS Safari needs the tap on the stack when navigator.share runs).
    void sendShareCard({ doc, file, nav, text: model.text, title: `Mazer ${model.title}` }).then((outcome) => {
      options.onSent?.(outcome);
      const message = shareOutcomeMessage(outcome);
      if (message && !closed) fine.textContent = message;
    });
  });
  closeButton.addEventListener('click', close);
  layer.addEventListener('click', (event) => {
    if (event.target === layer) close();
  });
  // Taps on the sheet never reach the game under it (Phaser reads window mouse / touch events): shareSheetKeys.ts.
  isolateSharePointers(layer, 'sheet');
  doc.body.append(layer);
  // Focus the panel's first action once the picture is ready, so Enter shares and the game keys stay out.
  closeButton.focus({ preventScroll: true });
  void ready.then(() => {
    if (!closed) share.focus({ preventScroll: true });
  });
  return { close, layer, ready };
};

export interface ShareChipHandle {
  readonly element: HTMLButtonElement;
  setVisible(visible: boolean): void;
  destroy(): void;
}

const CHIP_ICON_PX = 20;

export const mountShareChip = (clearedLevel: number, onTap: () => void, doc: Document = document): ShareChipHandle => {
  const chip = el(doc, 'button', 'mazer-share-chip');
  chip.type = 'button';
  const icon = el(doc, 'canvas', 'mazer-share-chip__icon');
  const ratio = Math.max(1, Math.min(3, doc.defaultView?.devicePixelRatio ?? 1));
  icon.width = Math.round(CHIP_ICON_PX * ratio);
  icon.height = Math.round(CHIP_ICON_PX * ratio);
  icon.setAttribute('aria-hidden', 'true');
  // Inline !important: base.css's `canvas { width/height: 100% !important }` beat the class size, so the icon drew at
  // its backing size (60 px at DPR 3) and the chip grew to 62 px tall on phones.
  setDomCanvasCssSize(icon, `${CHIP_ICON_PX}px`);
  try {
    const ctx = icon.getContext('2d');
    if (ctx) paintButtonIcon(ctx, 'share', { size: icon.width, x: 0, y: 0 }, resolveButtonIconColours('idle'));
  } catch {
    // The label alone still reads.
  }
  chip.append(icon, el(doc, 'span', 'mazer-share-chip__label', `Share level ${clearedLevel}`));
  isolateSharePointers(chip, 'chip');
  chip.addEventListener('click', (event) => {
    event.stopPropagation();
    onTap();
  });
  chip.hidden = true;
  doc.body.append(chip);
  return {
    element: chip,
    setVisible: (visible: boolean) => {
      chip.hidden = !visible;
    },
    destroy: () => chip.remove()
  };
};
