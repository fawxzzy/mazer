/**
 * Daily redo (flag `dailyRedo`, Zac 2026-12-28): the ONE results menu over the frozen finished board. `buildDailyRedoResults`
 * is pure: the session snapshot in, the lines and buttons out (the same result rules the shipped results card uses,
 * dailyTryScreen.ts). `mountDailyResultsMenu` shows them in the app's existing dialog (the kit's ConfirmDialog, the one the
 * colour-blind question and the rating popup use), never a new sheet. It sits low with a light scrim so the board stays in view.
 */
import '../dom/primitives.css';
import { createConfirmDialog } from '../dom/ConfirmDialog';
import { createMazerButton } from '../dom/MazerButton';
import { readAccountStreakDay } from '../../legacy-runtime/legacyAccountStreakDay';
import type { DailyMaze } from '../../legacy-runtime/dailyMazeCore';
import { DAILY_REDO_HOME_LABEL, DAILY_REDO_SHARE_LABEL, resolveDailyRedoPlayAction, type DailyRedoPlayAction } from '../../legacy-runtime/dailyRedo';
import type { DailyTrySession, DailyTrySnapshot } from '../../legacy-runtime/dailyTrySession';
import type { ShareSheetHandle } from '../shareCard/shareCardSheet';
import { buildDailyResultShareCard, withAccountLoginStreak } from './dailyResultShare';
import { DAILY_PLAY_COPY, DAILY_TRY_COPY, dailyCoinsEarnedLine, dailyHoldPlaceLine, dailyRankLine, dailyRunLine, dailyUnrankedLine } from './dailyTryCopy';

export interface DailyRedoResults {
  /** "New best today", "Your best try still counts", "This try ended without a finish", or null. */
  readonly headline: string | null;
  /** The day's best (time and moves), or null when nothing finished yet. */
  readonly time: string | null;
  /** This try's own time when it was not the best. */
  readonly thisTry: string | null;
  readonly place: string | null;
  readonly placeNote: string | null;
  readonly coins: string | null;
  /** Share shows once the try has a place on today's board. */
  readonly share: boolean;
  readonly retry: DailyRedoPlayAction;
  readonly home: string;
}

export const DAILY_REDO_RESULTS_TITLE = 'Daily maze';

export const buildDailyRedoResults = (s: DailyTrySnapshot): DailyRedoResults => {
  const last = s.last;
  let headline: string | null = null;
  let thisTry: string | null = null;
  if ((last && last.status === 'rejected') || (!last && s.tryStatus === 'rejected')) headline = DAILY_TRY_COPY.tryEnded;
  else if (last && last.improved && last.tryNo > 1) headline = DAILY_TRY_COPY.newBest;
  else if (last && !last.improved && last.serverMs !== null) {
    headline = DAILY_TRY_COPY.bestKept;
    thisTry = `${DAILY_TRY_COPY.thisTry}: ${dailyRunLine(last.serverMs, last.moves)}`;
  }
  const self = s.board?.self ?? null;
  const ranked = s.board !== null && self !== null && self.rank !== null;
  const place = ranked ? dailyRankLine(self!.rank as number, s.board!.finishers, s.board!.settled) : (s.board && s.best ? dailyUnrankedLine(self) : null);
  const placeNote = ranked ? dailyHoldPlaceLine({ rank: self!.rank as number, rankEligible: self!.rankEligible, settled: s.board!.settled }) : null;
  const earned = last ? (last.coinsFinish ?? 0) + (last.coinsStreak ?? 0) : 0;
  return {
    coins: earned > 0 ? dailyCoinsEarnedLine(earned) : null,
    headline,
    home: DAILY_REDO_HOME_LABEL,
    place,
    placeNote,
    retry: resolveDailyRedoPlayAction(s),
    share: s.best !== null,
    thisTry,
    time: s.best ? dailyRunLine(s.best.serverMs, s.best.moves) : null
  };
};

export interface DailyResultsMenuOptions {
  readonly session: DailyTrySession;
  /** The try this menu closes (share grid: the route only when it is the day's best); null: no route grid. */
  readonly played: { readonly maze: DailyMaze; readonly moves: string; readonly tryNo: number } | null;
  readonly onHome: () => void;
  readonly onAgain: () => void;
  /** "Send again" after a finish that did not get through. */
  readonly onResend: () => void;
  readonly readStreak?: () => number | null;
  /** Test seam. */
  readonly loadShareSheet?: () => Promise<{ mountShareSheet: (typeof import('../shareCard/shareCardSheet'))['mountShareSheet'] }>;
}

export interface DailyResultsMenuHandle {
  readonly root: HTMLElement;
  refresh(): void;
  close(): void;
}

/** The class that keeps the frozen board in view (primitives.css): a light scrim, the dialog at the bottom. */
export const DAILY_RESULTS_MENU_LAYER_CLASS = 'mazer-dialog-layer--peek';
export const DAILY_RESULTS_MENU_ID = 'mazer-daily-results';

export const mountDailyResultsMenu = (doc: Document, options: DailyResultsMenuOptions): DailyResultsMenuHandle => {
  let closed = false;
  let sheet: ShareSheetHandle | null = null;
  let opening = false;
  const readStreak = options.readStreak ?? readAccountStreakDay;
  const leave = (go: () => void): void => {
    if (closed) return;
    close();
    go();
  };
  const dialog = createConfirmDialog({
    cancelLabel: DAILY_REDO_HOME_LABEL,
    className: DAILY_RESULTS_MENU_LAYER_CLASS,
    confirmLabel: DAILY_REDO_HOME_LABEL,
    description: '',
    id: DAILY_RESULTS_MENU_ID,
    onCancel: () => leave(options.onHome),
    onConfirm: () => {
      const s = options.session.snapshot();
      if (s.attempt !== null && !s.busy) {
        options.onResend();
        return;
      }
      if (!resolveDailyRedoPlayAction(s).disabled) leave(options.onAgain);
    },
    title: DAILY_REDO_RESULTS_TITLE
  }, doc);
  // Keys typed in the menu never reach the game behind it (the colour-blind question does the same).
  for (const type of ['keydown', 'keyup', 'keypress'] as const) dialog.root.addEventListener(type, (event) => event.stopPropagation());
  const title = dialog.dialog.querySelector('h2');
  title?.classList.add('mazer-sheet-title');
  const description = dialog.dialog.querySelector('p')!;
  const lines = doc.createElement('div');
  lines.className = 'mazer-confirm-dialog__description';
  description.after(lines);
  const share = createMazerButton({
    label: DAILY_REDO_SHARE_LABEL,
    onPress: () => {
      const card = buildDailyResultShareCard(withAccountLoginStreak(options.session.snapshot(), readStreak()), options.played);
      if (card === null || sheet !== null || opening) return;
      opening = true;
      void (options.loadShareSheet ?? (() => import('../shareCard/shareCardSheet')))().then(({ mountShareSheet }) => {
        opening = false;
        if (closed || sheet !== null) return;
        sheet = mountShareSheet(card, { doc, onClose: () => { sheet = null; } });
      }).catch(() => { opening = false; });
    },
    tone: 'secondary'
  }, doc);
  share.classList.add('mazer-daily-results__share');
  dialog.cancelButton.before(share);

  const refresh = (): void => {
    if (closed) return;
    const s = options.session.snapshot();
    const r = buildDailyRedoResults(s);
    const sending = s.busy;
    const unsent = !sending && s.attempt !== null;
    description.textContent = sending ? DAILY_PLAY_COPY.sending : unsent ? DAILY_PLAY_COPY.resendHint : (r.headline ?? r.time ?? '');
    const rows = sending || unsent ? [] : [r.headline !== null ? r.time : null, r.thisTry, r.place, r.placeNote, r.coins];
    lines.replaceChildren(...rows.filter((t): t is string => t !== null && t !== '').map((t) => {
      const line = doc.createElement('span');
      line.textContent = t;
      line.style.display = 'block';
      return line;
    }));
    lines.hidden = lines.childElementCount === 0;
    share.hidden = sending || unsent || !r.share;
    const label = unsent ? DAILY_PLAY_COPY.resend : r.retry.label;
    dialog.confirmButton.textContent = label;
    dialog.confirmButton.disabled = sending || (!unsent && r.retry.disabled);
    dialog.confirmButton.hidden = !unsent && r.retry.label === 'Enter';
  };

  const close = (): void => {
    if (closed) return;
    closed = true;
    sheet?.close();
    sheet = null;
    dialog.destroy();
    dialog.root.remove();
  };

  doc.body.append(dialog.root);
  refresh();
  dialog.open();
  return { close, refresh, root: dialog.root };
};