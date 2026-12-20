import { createMazerButton, createStatusBanner } from '../dom';
import type { DailyMaze } from '../../legacy-runtime/dailyMazeCore';
import { createDailyDoneImage } from './dailyDoneImage';
import { formatDailyTime } from './dailyShare';

/** Three candidate layouts for the same daily screen and results card (Zac picks one). Proposal only, not wired into the game. */
export type DailyLook = 'list' | 'card' | 'hero';

export interface DailyBoardRow { place: number; name: string; timeMs: number; moves: number; self?: boolean }

export type DailyScreenAction = 'start' | 'share' | 'done';

export interface DailyScreenModel {
  look: DailyLook;
  dateLabel: string;
  weekdayLabel: string;
  size: number;
  hasSwitch: boolean;
  /** Time until the day changes at 00:00 UTC. */
  resetsInMs: number;
  streak: number;
  view: 'start' | 'results';
  board: DailyBoardRow[];
  /** Results only. place null = outside the top 100 (own place still shown from the server). */
  result?: {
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

const clock = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 3600)}h ${String(Math.floor((total % 3600) / 60)).padStart(2, '0')}m`;
};

const chip = (label: string, value: string): HTMLElement => {
  const c = el('div', 'mazer-daily__chip');
  c.append(el('span', 'mazer-daily__chip-label', label), el('b', 'mazer-daily__chip-value', value));
  return c;
};

const boardList = (rows: DailyBoardRow[]): HTMLElement => {
  const list = el('ol', 'mazer-daily__board');
  for (const row of rows) {
    const li = el('li', row.self ? 'mazer-daily__row mazer-daily__row--self' : 'mazer-daily__row');
    li.append(
      el('span', 'mazer-daily__place', `#${row.place}`),
      el('span', 'mazer-daily__name', row.name),
      el('span', 'mazer-daily__time', formatDailyTime(row.timeMs)),
      el('span', 'mazer-daily__moves', `${row.moves} mv`)
    );
    list.append(li);
  }
  return list;
};

/** Tags a button with its action and wires the lab handler when the model has one (the options-round preview has none). */
const withAction = (button: HTMLButtonElement, action: DailyScreenAction, m: DailyScreenModel): HTMLButtonElement => {
  button.dataset.dailyAction = action;
  if (m.onAction) button.addEventListener('click', () => m.onAction?.(action));
  return button;
};

const statsBlock =(m: DailyScreenModel): HTMLElement => {
  const stats = el('div', 'mazer-daily__chips');
  stats.append(
    chip('Size', `${m.size} x ${m.size}`),
    chip('Switch', m.hasSwitch ? 'Yes' : 'No'),
    chip('Streak', `${m.streak} ${m.streak === 1 ? 'day' : 'days'}`),
    chip('New maze in', clock(m.resetsInMs))
  );
  return stats;
};

const startBlock = (m: DailyScreenModel): HTMLElement => {
  const box = el('div', 'mazer-daily__start');
  box.append(
    withAction(createMazerButton({ label: 'Start today\'s maze', tone: 'primary', className: 'mazer-daily__go' }), 'start', m),
    el('p', 'mazer-daily__fine', 'Your first try is the scored one. The clock starts when the maze appears.')
  );
  void m;
  return box;
};

const resultsBlock = (m: DailyScreenModel): HTMLElement => {
  const r = m.result!;
  const card = el('section', 'mazer-daily__results');
  card.setAttribute('aria-label', 'Your result');
  const big = el('div', 'mazer-daily__result-main');
  big.append(el('b', 'mazer-daily__result-time', formatDailyTime(r.timeMs)), el('span', 'mazer-daily__result-moves', `${r.moves} moves`));
  const place = el('p', 'mazer-daily__result-place', r.ownPlaceLabel);
  let grid: HTMLElement;
  if (m.placeRing) {
    grid = createDailyDoneImage({ ...m, result: r });
  } else {
    grid = el('pre', 'mazer-daily__share-grid', r.shareGrid.join('\n'));
    grid.setAttribute('aria-label', 'Share grid');
  }
  const actions = el('div', 'mazer-daily__actions');
  actions.append(
    withAction(createMazerButton({ label: 'Share', tone: 'primary' }), 'share', m),
    withAction(createMazerButton({ label: 'Done', tone: 'quiet' }), 'done', m)
  );
  card.append(big, place, grid, createStatusBanner({ tone: 'success', message: `+${r.coins} coins` }), actions);
  return card;
};

export const createDailyScreen = (m: DailyScreenModel): HTMLElement => {
  const root = el('div', `mazer-daily mazer-daily--${m.look}`);
  root.dataset.dailyLook = m.look;
  root.dataset.dailyView = m.view;
  const head = el('header', 'mazer-daily__head');
  head.append(el('h1', 'mazer-daily__title', 'Daily maze'), el('p', 'mazer-daily__date', `${m.weekdayLabel} · ${m.dateLabel}`));
  const top = el('section', 'mazer-daily__top');
  top.setAttribute('aria-label', 'Top 100');
  top.append(el('h2', 'mazer-daily__h2', 'Top 100'), boardList(m.board));

  if (m.view === 'results') {
    // hero puts the result first and the board below; card and list put the board under a smaller result.
    root.append(head, resultsBlock(m), top);
  } else if (m.look === 'hero') {
    root.append(head, startBlock(m), statsBlock(m), top);
  } else if (m.look === 'card') {
    root.append(head, statsBlock(m), startBlock(m), top);
  } else {
    root.append(head, statsBlock(m), top, startBlock(m));
  }
  return root;
};
