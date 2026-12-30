import './dailyScreen.css';
import { createMazerButton, createStatusBanner } from '../dom';
import { dailyWeekday } from '../../legacy-runtime/dailyCalendar';
import { DAILY_PLAY_COPY, DAILY_UNAVAILABLE_COPY, type DailyUnavailableKind } from './dailyTryCopy';

/**
 * The screen the Daily's Enter tap falls back to when the server cannot start a try (signed out, a session that ended, offline,
 * not open yet, no tries left). It is the only Daily screen of its own: the maze itself is played in the game's own play
 * scene, built by the Mazer Generator (mazerGeneratorModes.ts). Pure DOM, calm in-flow banners, never red text.
 */
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The screen's date lines for a day key (YYYY-MM-DD): `20 Dec 2026` and the weekday. */
export const dailyDateLabels = (dateKey: string): { readonly dateLabel: string; readonly weekdayLabel: string } => {
  const [year, month, day] = dateKey.split('-').map(Number) as [number, number, number];
  return { dateLabel: `${day} ${MONTHS[month - 1]} ${year}`, weekdayLabel: WEEKDAYS[dailyWeekday(dateKey)] as string };
};

export interface DailyUnavailableScreenOptions {
  readonly dateLabel: string;
  readonly weekdayLabel: string;
  readonly onBack: () => void;
  /** Show this screen's own Back (default true). The lab frame under the screen already has one, so the mount turns it off. */
  readonly showBack?: boolean;
  readonly doc?: Document;
  /** Why the server could not be used (default `closed`): picks the words (dailyTryCopy.ts) and whether Sign in shows. */
  readonly kind?: DailyUnavailableKind;
  /** The app's own sign-in. Without it the sign-in kinds show Back only. */
  readonly onSignIn?: () => void;
  /** The sign-in hand-off is starting: the button waits (one tap, no double start). */
  readonly signInBusy?: boolean;
  /** A calm in-flow line when the sign-in could not start (info tone, never red). */
  readonly notice?: string | null;
}

/**
 * The calm screen for "the daily server could not be used": a guest or an ended session is asked to sign in (the app's own
 * sign-in button), offline says so, and only a server that is not there says "not open yet". A player never sees sample
 * results in place of it: nothing was started and no try was used.
 */
export const createDailyUnavailableScreen = (o: DailyUnavailableScreenOptions): HTMLElement => {
  const doc = o.doc ?? document;
  const kind = o.kind ?? 'closed';
  const copy = DAILY_UNAVAILABLE_COPY[kind];
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };
  const root = el('div', 'mazer-daily mazer-daily--card mazer-daily--server', '');
  root.dataset.dailyLook = 'card';
  root.dataset.dailyView = 'unavailable';
  root.dataset.dailyReason = kind;
  const head = el('header', 'mazer-daily__head', '');
  head.append(el('h1', 'mazer-daily__title', 'Daily maze'), el('p', 'mazer-daily__date', `${o.weekdayLabel} · ${o.dateLabel}`));
  const card = el('section', 'mazer-daily__results', '');
  card.setAttribute('aria-label', copy.title);
  const note = createStatusBanner({ message: copy.title, tone: 'info' }, doc);
  note.dataset.dailyNote = 'unavailable';
  const actions = el('div', 'mazer-daily__actions', '');
  if (copy.action !== null && o.onSignIn) {
    const busy = o.signInBusy === true;
    const signIn = createMazerButton({ disabled: busy, label: busy ? DAILY_PLAY_COPY.signInOpening : copy.action, tone: 'primary' }, doc);
    signIn.dataset.dailyAction = 'sign-in';
    signIn.addEventListener('click', o.onSignIn);
    actions.append(signIn);
  }
  if (o.showBack !== false) {
    const back = createMazerButton({ label: DAILY_PLAY_COPY.back, tone: 'secondary' }, doc);
    back.dataset.dailyAction = 'done';
    back.addEventListener('click', o.onBack);
    actions.append(back);
  }
  card.append(note, el('p', 'mazer-daily__fine', copy.hint));
  if (o.notice) {
    const failure = createStatusBanner({ message: o.notice, tone: 'info' }, doc);
    failure.dataset.dailyNote = 'sign-in-failed';
    card.append(failure);
  }
  card.append(actions);
  root.append(head, card);
  return root;
};
