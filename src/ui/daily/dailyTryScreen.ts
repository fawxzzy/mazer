import { createMazerButton, createStatusBanner } from '../dom';
import { createDailyDoneImage } from './dailyDoneImage';
import { buildClaimCoinSvg } from '../streak/streakArt';
import type { DailyTrySnapshot } from '../../legacy-runtime/dailyTrySession';
import { resolveDailyTryButton, type DailyTryButtonModel } from './dailyTryButton';
import {
  DAILY_PLAY_COPY,
  DAILY_TRY_COPY,
  DAILY_UNAVAILABLE_COPY,
  dailyBalanceLine,
  dailyCoinsEarnedLine,
  dailyHoldPlaceLine,
  dailyNoticeLine,
  dailyRankLine,
  dailyRetriesLeftLine,
  dailyRunLine,
  dailyTimeLeftLine,
  dailyTryOfLine,
  dailyUnrankedLine,
  type DailyUnavailableKind
} from './dailyTryCopy';

/**
 * The daily maze screen when the server is on (MAZER-CHAL-001, lane DAILY-CLIENT 2026-12-20, flag `dailyServer`):
 * "Enter" before the first try, the running try (try number and the time left on the SERVER's clock), then the day's
 * result with "Try Again -5" (the shared claim coin, src/ui/streak/streakArt.ts). Every line comes from dailyTryCopy.ts;
 * every notice is a calm in-flow banner (info / success), never red text. Pure DOM from the session snapshot: the mount
 * (dailyLabMount.ts) re-renders on each snapshot and ticks `[data-daily-time-left]` once a second.
 *
 * The running view holds the play scene: the mount passes its persistent play element as `playSlot` (dailyPlayView.ts).
 * DEV builds also get two sample-finish buttons (they send the solver's route) so the server flow can be checked fast.
 * The ended view shows the Place ring (dailyDoneImage.ts, Zac's pick B 2026-12-18); tapping it opens the shared share sheet.
 */

export type DailyTryScreenView = 'loading' | 'enter' | 'running' | 'ended';
export type DailySamplePace = 'fast' | 'slow';

export interface DailyTryScreenHandlers {
  readonly onEnter: () => void;
  readonly onRetry: () => void;
  readonly onSample: (pace: DailySamplePace) => void;
  readonly onDone: () => void;
  /** The Place ring was tapped (the shared share sheet). Absent: the picture is not a button. */
  readonly onShare?: () => void;
}

export interface DailyTryScreenOptions {
  readonly snapshot: DailyTrySnapshot;
  /** Time left on the running try (ms, server clock), or null. */
  readonly remainingMs: number | null;
  /** DEV build: extra sample-finish buttons next to the play scene. */
  readonly dev: boolean;
  /** The persistent play scene element for the running view (dailyPlayView.ts). */
  readonly playSlot?: HTMLElement | null;
  readonly dateLabel: string;
  readonly weekdayLabel: string;
  readonly handlers: DailyTryScreenHandlers;
  readonly doc?: Document;
}

/**
 * A running try whose time ran out (server clock) is shown as ended: the paid retry call closes it on the server
 * (`abandoned`), so the screen offers Try Again instead of a clock stuck at 0:00.
 */
export const dailyTimedOutView = (s: DailyTrySnapshot, remainingMs: number | null): DailyTrySnapshot => (
  s.attempt !== null && remainingMs !== null && remainingMs <= 0 ? { ...s, attempt: null, tryStatus: 'rejected' } : s
);

export const resolveDailyTryScreenView = (s: DailyTrySnapshot): DailyTryScreenView => {
  if (s.mode !== 'server') return 'loading';
  if (s.attempt !== null) return 'running';
  if (s.triesUsed === 0 || s.tryNo === null) return 'enter';
  return 'ended';
};

export const createDailyTryScreen = (o: DailyTryScreenOptions): HTMLElement => {
  const doc = o.doc ?? document;
  const s = dailyTimedOutView(o.snapshot, o.remainingMs);
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const fine = (text: string, extra = ''): HTMLParagraphElement => el('p', `mazer-daily__fine${extra ? ` ${extra}` : ''}`, text);
  const banner = (tone: 'info' | 'success', message: string, kind: string): HTMLElement => {
    const node = createStatusBanner({ message, tone }, doc);
    node.dataset.dailyNote = kind;
    return node;
  };
  const action = <T extends HTMLElement>(node: T, name: string, run: () => void): T => {
    node.dataset.dailyAction = name;
    node.addEventListener('click', run);
    return node;
  };

  const view = resolveDailyTryScreenView(s);
  const root = el('div', 'mazer-daily mazer-daily--card mazer-daily--server');
  root.dataset.dailyLook = 'card';
  root.dataset.dailyView = view;
  const head = el('header', 'mazer-daily__head');
  head.append(el('h1', 'mazer-daily__title', 'Daily maze'), el('p', 'mazer-daily__date', `${o.weekdayLabel} · ${o.dateLabel}`));
  root.append(head);

  const card = el('section', 'mazer-daily__results');
  card.setAttribute('aria-label', view === 'ended' ? 'Your result' : 'Today’s maze');
  root.append(card);

  if (view === 'loading') {
    card.setAttribute('aria-busy', 'true');
    card.append(fine(DAILY_TRY_COPY.loading));
    return root;
  }

  const notice = s.notice ? banner('info', dailyNoticeLine(s.notice.kind, s.notice.spendable), s.notice.kind) : null;
  const tryButton = (m: DailyTryButtonModel): HTMLElement => {
    const actions = el('div', 'mazer-daily__actions');
    const button = createMazerButton({ disabled: m.disabled, label: m.label, tone: 'primary' }, doc);
    button.classList.add('mazer-daily__try');
    button.setAttribute('aria-label', m.ariaLabel);
    if (m.reason) button.dataset.dailyReason = m.reason;
    if (m.costTag) {
      const cost = el('span', 'mazer-daily__cost');
      cost.setAttribute('aria-hidden', 'true');
      // A fixed, trusted SVG string from the shared streak art (no player data in it).
      cost.innerHTML = buildClaimCoinSvg();
      cost.append(el('span', 'mazer-daily__cost-num', m.costTag));
      button.append(cost);
    }
    actions.append(action(button, m.kind === 'enter' ? 'enter' : 'retry', m.kind === 'enter' ? o.handlers.onEnter : o.handlers.onRetry));
    if (m.note) actions.append(banner('info', m.note, m.reason ?? 'note'));
    return actions;
  };

  if (view === 'enter') {
    card.append(fine(DAILY_TRY_COPY.enterHint));
    if (s.spendable !== null) card.append(fine(dailyBalanceLine(s.spendable), 'mazer-daily__balance'));
    if (notice) card.append(notice);
    card.append(tryButton(resolveDailyTryButton(s)));
  } else if (view === 'running') {
    const tryNo = s.attempt?.tryNo ?? s.tryNo ?? 1;
    card.append(el('p', 'mazer-daily__result-place mazer-daily__try-no', dailyTryOfLine(tryNo)));
    const left = el('b', 'mazer-daily__result-time mazer-daily__time-left', dailyTimeLeftLine(o.remainingMs ?? 0));
    left.dataset.dailyTimeLeft = '';
    left.setAttribute('role', 'timer');
    card.append(left);
    if (notice) card.append(notice);
    if (o.playSlot) card.append(o.playSlot);
    if (o.dev) {
      const samples = el('div', 'mazer-daily__actions');
      samples.append(
        action(createMazerButton({ disabled: s.busy, label: DAILY_TRY_COPY.sampleFinish, tone: 'primary' }, doc), 'sample-fast', () => o.handlers.onSample('fast')),
        action(createMazerButton({ disabled: s.busy, label: DAILY_TRY_COPY.sampleSlow, tone: 'secondary' }, doc), 'sample-slow', () => o.handlers.onSample('slow'))
      );
      card.append(samples);
    }
  } else {
    const last = s.last;
    if (s.best) {
      const best = el('div', 'mazer-daily__result-main');
      best.append(el('b', 'mazer-daily__result-time', dailyRunLine(s.best.serverMs, s.best.moves)));
      card.append(fine(DAILY_TRY_COPY.bestToday), best);
    }
    if (last && last.status === 'rejected') card.append(banner('info', DAILY_TRY_COPY.tryEnded, 'try-ended'));
    else if (last && last.improved && (last.tryNo > 1)) card.append(banner('success', DAILY_TRY_COPY.newBest, 'new-best'));
    else if (last && !last.improved && last.serverMs !== null) {
      card.append(fine(`${DAILY_TRY_COPY.thisTry}: ${dailyRunLine(last.serverMs, last.moves)}`), banner('info', DAILY_TRY_COPY.bestKept, 'best-kept'));
    } else if (!last && s.tryStatus === 'rejected') card.append(banner('info', DAILY_TRY_COPY.tryEnded, 'try-ended'));
    const self = s.board?.self ?? null;
    if (s.board && self && self.rank !== null) {
      card.append(el('p', 'mazer-daily__result-place mazer-daily__place', dailyRankLine(self.rank, s.board.finishers, s.board.settled)));
      const hold = dailyHoldPlaceLine({ rank: self.rank, rankEligible: self.rankEligible, settled: s.board.settled });
      if (hold !== null) card.append(fine(hold, 'mazer-daily__hold'));
      // Done image B "Place ring": the way into the shared share sheet when the mount can open it.
      const ring = createDailyDoneImage({ result: { field: Math.max(1, s.board.finishers), rank: self.rank }, streak: s.streak >= 1 ? s.streak : null }, doc);
      if (o.handlers.onShare) {
        const pic = el('button', 'mazer-daily__picture');
        pic.type = 'button';
        pic.setAttribute('aria-label', DAILY_TRY_COPY.shareLabel);
        pic.append(ring);
        card.append(action(pic, 'share', o.handlers.onShare), fine(DAILY_TRY_COPY.shareHint, 'mazer-daily__share-hint'));
      } else {
        card.append(ring);
      }
    } else if (s.board && s.best) card.append(fine(dailyUnrankedLine(self), 'mazer-daily__unranked'));
    const earned = last ? last.coinsFinish + last.coinsStreak : 0;
    if (earned > 0) card.append(banner('success', dailyCoinsEarnedLine(earned), 'coins'));
    if (notice) card.append(notice);
    const button = resolveDailyTryButton(s);
    if (button.kind !== 'none') {
      const facts = el('p', 'mazer-daily__fine mazer-daily__balance');
      facts.textContent = [s.spendable !== null ? dailyBalanceLine(s.spendable) : null, s.retriesLeft > 0 ? dailyRetriesLeftLine(s.retriesLeft) : null]
        .filter((line): line is string => line !== null).join(' · ');
      if (facts.textContent) card.append(facts);
      card.append(tryButton(button));
    }
    const done = el('div', 'mazer-daily__actions');
    done.append(action(createMazerButton({ label: DAILY_TRY_COPY.done, tone: 'secondary' }, doc), 'done', o.handlers.onDone));
    card.append(done);
  }

  const help = el('details', 'mazer-daily__help');
  help.append(el('summary', 'mazer-daily__help-title', DAILY_TRY_COPY.helpTitle));
  const list = el('ul', 'mazer-daily__help-list');
  for (const line of DAILY_TRY_COPY.helpLines) list.append(el('li', undefined, line));
  help.append(list);
  root.append(help);
  return root;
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
