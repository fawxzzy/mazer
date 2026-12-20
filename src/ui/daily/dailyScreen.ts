import { createMazerButton, createStatusBanner } from '../dom';
import type { DailyMaze } from '../../legacy-runtime/dailyMazeCore';
import { createDailyDoneImage } from './dailyDoneImage';
import { formatDailyTime } from './dailyShare';

/**
 * The daily RESULTS screen (MAZER-CHAL-001 PR 3, look A "Card"). Since the 2026-12-20 duplicate picks it shows results
 * only: the mode selector's Daily card starts today's maze directly (D3-A), so there is no middle start screen; the Top
 * 100 board moved to the Daily tab of the leaderboard sheet (D2-A); the picture opens the ONE shared share sheet (D4-A,
 * src/ui/shareCard), so there is no daily-only Share button; and the streak is the account streak the menu badge shows
 * (D1-A, legacyAccountStreakDay.ts), hidden when there is none.
 */

/** Candidate layouts of the options round; only the class suffix survives (the CSS keeps the card layout). */
export type DailyLook = 'list' | 'card' | 'hero';

/** `share` = the picture was tapped (open the shared share sheet); `done` = leave. */
export type DailyScreenAction = 'share' | 'done';

export interface DailyScreenModel {
  look: DailyLook;
  dateLabel: string;
  weekdayLabel: string;
  /** The account streak after today's finish (the menu badge's own number), or null when none is known (no row, no chip). */
  streak: number | null;
  result: {
    timeMs: number; moves: number; place: number | null; ownPlaceLabel: string; coins: number; shareText: string; shareGrid: string[];
    /** Place ring (dailyDoneImage.ts): own place even outside the top 100 and finishers today; the sample maze and route the share text comes from. */
    rank?: number; field?: number; maze?: DailyMaze; routeMoves?: string;
  };
  /** Button handler (the in-game lab); absent on the static preview page. */
  onAction?: (action: DailyScreenAction) => void;
  /**
   * The finished state's picture. true = the Place ring (Zac's pick 2026-12-18; the in-game lab). Absent = the emoji
   * share grid, kept only on the dev-only options-round preview (daily-preview.html).
   */
  placeRing?: boolean;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

/** Tags a button with its action and wires the lab handler when the model has one (the options-round preview has none). */
const withAction = <T extends HTMLElement>(node: T, action: DailyScreenAction, m: DailyScreenModel): T => {
  node.dataset.dailyAction = action;
  if (m.onAction) node.addEventListener('click', () => m.onAction?.(action));
  return node;
};

const resultsBlock = (m: DailyScreenModel): HTMLElement => {
  const r = m.result;
  const card = el('section', 'mazer-daily__results');
  card.setAttribute('aria-label', 'Your result');
  const big = el('div', 'mazer-daily__result-main');
  big.append(el('b', 'mazer-daily__result-time', formatDailyTime(r.timeMs)), el('span', 'mazer-daily__result-moves', `${r.moves} moves`));
  const place = el('p', 'mazer-daily__result-place', r.ownPlaceLabel);
  card.append(big, place);
  if (m.placeRing) {
    // The picture is the way into the shared share sheet: one tap target, no separate Share button.
    const pic = el('button', 'mazer-daily__picture');
    pic.type = 'button';
    pic.setAttribute('aria-label', 'Share your result');
    pic.append(createDailyDoneImage(m));
    card.append(withAction(pic, 'share', m), el('p', 'mazer-daily__fine mazer-daily__share-hint', 'Tap the picture to share'));
  } else {
    const grid = el('pre', 'mazer-daily__share-grid', r.shareGrid.join('\n'));
    grid.setAttribute('aria-label', 'Share grid');
    card.append(grid);
  }
  const actions = el('div', 'mazer-daily__actions');
  actions.append(withAction(createMazerButton({ label: 'Done', tone: 'primary' }), 'done', m));
  card.append(createStatusBanner({ tone: 'success', message: `+${r.coins} coins` }), actions);
  return card;
};

export const createDailyScreen = (m: DailyScreenModel): HTMLElement => {
  const root = el('div', `mazer-daily mazer-daily--${m.look}`);
  root.dataset.dailyLook = m.look;
  root.dataset.dailyView = 'results';
  const head = el('header', 'mazer-daily__head');
  head.append(el('h1', 'mazer-daily__title', 'Daily maze'), el('p', 'mazer-daily__date', `${m.weekdayLabel} · ${m.dateLabel}`));
  root.append(head, resultsBlock(m));
  return root;
};
