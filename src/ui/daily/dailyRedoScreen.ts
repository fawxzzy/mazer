/**
 * Daily redo (flag `dailyRedo`, Zac 2026-12-28): the full-screen frame the Daily try plays in, in the Endless look. The
 * board (dailyPlayView.ts, look `endless`) fills the screen under a thin top row (time left, Return home), like an Endless
 * level's HUD. When the try is over the board stays where it stopped (the player on the goal tile, input locked) and ONE
 * popup sits over it: the result, Share, the paid retry with its cost, and Return home. No second Enter screen.
 */
import { createMazerButton } from '../dom';
import { DAILY_REDO_SHARE_LABEL } from '../../legacy-runtime/dailyRedo';
import type { DailyRedoResults } from './dailyRedoResults';
import { DAILY_REDO_RESULTS_TITLE } from './dailyRedoResults';

export interface DailyRedoPopup {
  readonly results: DailyRedoResults;
  /** A calm line (a server notice, "Time ran out on this try.") shown above the buttons. */
  readonly note: string | null;
}

export interface DailyRedoFrameOptions {
  readonly doc: Document;
  /** The persistent play view's element, or null (no board on screen: a reload after the finish, or the start call in flight). */
  readonly board: HTMLElement | null;
  /** "Time left 4:12", or null when no try runs. */
  readonly timeLeft: string | null;
  /** A line under the top row while there is no popup ("Starting…"), or null. */
  readonly status: string | null;
  readonly popup: DailyRedoPopup | null;
  readonly busy: boolean;
  readonly onHome: () => void;
  readonly onRetry: () => void;
  readonly onShare: () => void;
}

export const DAILY_REDO_STARTING = 'Starting today’s maze…';

/** The clear gap kept between the frozen board and the finish popup, in CSS px. */
export const DAILY_REDO_POPUP_GAP_CSS = 8;

/**
 * The largest board side (CSS px) that keeps the board above the finish popup: from the board's top edge to the popup's
 * top edge less the gap. The popup sits at the bottom of the frame and the board at the top while the popup is up, so the
 * board's top does not move when it shrinks. Null when the board has no canvas yet.
 */
export const dailyRedoBoardCap = (board: HTMLElement, popup: HTMLElement): number | null => {
  const canvas = board.querySelector<HTMLElement>('[data-daily-board]');
  if (canvas === null) return null;
  return popup.getBoundingClientRect().top - DAILY_REDO_POPUP_GAP_CSS - canvas.getBoundingClientRect().top;
};

export const createDailyRedoFrame = (o: DailyRedoFrameOptions): HTMLElement => {
  const { doc } = o;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const root = el('div', o.popup ? 'mazer-daily-redo has-popup' : 'mazer-daily-redo');
  root.dataset.dailyRedo = '';
  const top = el('div', 'mazer-daily-redo__top');
  const time = el('p', 'mazer-daily-redo__time', o.timeLeft ?? '');
  time.dataset.dailyTimeLeft = '';
  const home = createMazerButton({ label: 'Menu', tone: 'secondary' }, doc);
  home.classList.add('mazer-daily-redo__home');
  home.setAttribute('aria-label', 'Return home');
  home.dataset.dailyAction = 'home';
  home.addEventListener('click', o.onHome);
  top.append(time, home);
  root.append(top);
  if (o.board) root.append(o.board);
  if (o.status && !o.popup) root.append(el('p', 'mazer-daily-redo__status', o.status));
  if (o.popup) {
    const r = o.popup.results;
    const scrim = el('div', 'mazer-daily-redo__scrim');
    const card = el('section', 'mazer-daily-redo__popup');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', DAILY_REDO_RESULTS_TITLE);
    card.dataset.dailyRedoPopup = '';
    card.append(el('h2', 'mazer-daily-redo__title', DAILY_REDO_RESULTS_TITLE));
    if (r.headline) card.append(el('p', 'mazer-daily-redo__headline', r.headline));
    if (r.time) card.append(el('p', 'mazer-daily-redo__result', r.time));
    if (r.thisTry) card.append(el('p', 'mazer-daily-redo__fine', r.thisTry));
    if (r.place) card.append(el('p', 'mazer-daily-redo__place', r.place));
    if (r.placeNote) card.append(el('p', 'mazer-daily-redo__fine', r.placeNote));
    if (r.coins) card.append(el('p', 'mazer-daily-redo__coins', r.coins));
    if (o.popup.note) card.append(el('p', 'mazer-daily-redo__fine', o.popup.note));
    const actions = el('div', 'mazer-daily-redo__actions');
    if (r.share) {
      const share = createMazerButton({ label: DAILY_REDO_SHARE_LABEL, tone: 'secondary' }, doc);
      share.dataset.dailyAction = 'share';
      share.addEventListener('click', o.onShare);
      actions.append(share);
    }
    const retry = createMazerButton({ disabled: r.retry.disabled || o.busy, label: r.retry.label, tone: 'primary' }, doc);
    retry.dataset.dailyAction = 'retry';
    retry.addEventListener('click', o.onRetry);
    const back = createMazerButton({ label: r.home, tone: 'quiet' }, doc);
    back.dataset.dailyAction = 'return-home';
    back.addEventListener('click', o.onHome);
    actions.append(retry, back);
    card.append(actions);
    scrim.append(card);
    root.append(scrim);
  }
  return root;
};
