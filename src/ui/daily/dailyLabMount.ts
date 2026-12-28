import '../dom/primitives.css';
import './dailyScreen.css';
import { writeDailyLabStored, type DailyLabStorage, type DailyLabView } from '../../legacy-runtime/legacyDailyLab';
import { createMazerButton } from '../dom';
import { readAccountStreakDay } from '../../legacy-runtime/legacyAccountStreakDay';
import type { ShareSheetHandle, ShareSheetOptions } from '../shareCard/shareCardSheet';
import type { ShareCardModel } from '../shareCard/shareCardModel';
import { buildDailyMaze, dailyDateKeyForInstant, solveDailyMaze } from '../../legacy-runtime/dailyMazeCore';
import type { DailyTrySession } from '../../legacy-runtime/dailyTrySession';
import { buildDailyLabModel, dailyDateLabels } from './dailyLabModel';
import { buildDailyShareCard } from './dailyShareCard';
import { createDailyScreen, type DailyScreenAction, type DailyScreenModel } from './dailyScreen';
import { createDailyTryScreen, createDailyUnavailableScreen, type DailySamplePace } from './dailyTryScreen';
import { dailyTimeLeftLine, dailyUnavailableKind } from './dailyTryCopy';
import { createDailyPlayView, type DailyPlayView } from './dailyPlayView';
import { dailyPlayKey, resolveDailyScenePhase } from './dailyScenePhase';
import { buildDailyResultShareCard, withAccountLoginStreak, type DailyPlayedTry } from './dailyResultShare';
import { resolveDailyRedoEnterAction } from '../../legacy-runtime/dailyRedo';
import { buildDailyRedoResults } from './dailyRedoResults';
import { createDailyRedoFrame, dailyRedoBoardCap, DAILY_REDO_STARTING } from './dailyRedoScreen';
import { DAILY_PLAY_COPY, dailyNoticeLine } from './dailyTryCopy';

/**
 * The daily screen inside the real game (MAZER-CHAL-001 PR 3, look A "Card"), live since 2026-12-25 (the switch is on by
 * default; sample results and the lab bar are only for a tester with the build default off): loaded on demand by
 * src/legacy-runtime/legacyDailyLabHost.ts when the daily switch is on, straight from the Daily card's tap (D3-A: no
 * middle start screen). One fixed layer over the menu / mode selector. The screen reads the daily server (the SQL is
 * applied); when the session cannot use it, a player sees a calm reason screen (a guest is asked to sign in), never sample
 * data. Sample data is for a tester only (`allowSample`, true only with the build default off): its lab bar switches the sample place, so the
 * installed app (which cannot take a URL) can show both cases of the Place ring. The streak is the menu badge's own account streak (D1-A). Tapping the picture opens the ONE shared share
 * sheet (D4-A). Keys stop at the layer.
 */
export const DAILY_LAB_LAYER_CLASS = 'mazer-daily-lab';
const VIEW_LABELS: Readonly<Record<DailyLabView, string>> = { out: '412th', top: '7th' };
export const DAILY_LAB_SAMPLE_TAG = 'Lab preview with sample results. Players do not see this.';
export const DAILY_LAB_SERVER_TAG = 'Lab preview on the daily server. Players do not see this.';
export const DAILY_LAB_STUB_TAG = 'Lab preview on a fake server. Players do not see this.';
/** Sample finish pace (DEV only shortcut next to the play scene): ms per move of the solver's route. */
const SAMPLE_MS_PER_MOVE: Readonly<Record<DailySamplePace, number>> = { fast: 120, slow: 900 };

/** The daily server is on (flag `dailyServer`, dailyServerFlag.ts): the Enter / Try Again screen renders from it. */
export interface DailyLabServerOptions {
  readonly session: DailyTrySession;
  /** DEV build: sample-finish buttons next to the play scene (a shortcut for checking the server flow). */
  readonly dev: boolean;
  /** The fake server (dailyStubServer.ts) is answering. */
  readonly stub: boolean;
  /** Test seam for the 1 s time-left tick. */
  readonly setInterval?: (run: () => void, ms: number) => unknown;
  readonly clearInterval?: (id: unknown) => void;
}

export interface DailyLabMountOptions {
  readonly doc?: Document;
  readonly host?: HTMLElement;
  readonly view: DailyLabView;
  /** The account streak the menu badge shows, or null. Default: the badge's own reader (legacyAccountStreakDay.ts). */
  readonly readStreak?: () => number | null;
  /** Test seam: the shared share sheet's chunk. */
  readonly loadShareSheet?: () => Promise<{ mountShareSheet: (model: ShareCardModel, options?: ShareSheetOptions) => ShareSheetHandle }>;
  readonly storage?: DailyLabStorage | null;
  readonly now?: () => number;
  /** Back / Done / Escape. */
  readonly onClose: () => void;
  /** "Lab off": the switch is cleared, then onClose. */
  readonly onLabOff?: () => void;
  /** Absent (or the session fell back to `local`): today's sample results screen, unchanged (only while `allowSample`). */
  readonly server?: DailyLabServerOptions;
  /**
   * The lab tools: the sample results screen, the lab tag and "Lab off". True only for a tester while the lab is a switch
   * only testers flip (DAILY_LAB_BUILD_DEFAULT off); false once the daily is live, when a session that could not use the
   * server shows a calm reason screen (sign in, offline, not open yet) instead of sample data. Default false: a caller that
   * forgets the option never shows a player sample results.
   */
  readonly allowSample?: boolean;
  /**
   * The app's own sign-in, for the "Sign in to play" screen (a guest, or a session that ended). Resolves with a calm line
   * when the hand-off could not start, or null (the page is leaving for sign-in). Absent: the screen shows Back only.
   */
  readonly signIn?: () => Promise<string | null>;
  /** Test seam: the play view (default: the canvas one, dailyPlayView.ts). */
  readonly createPlayView?: typeof createDailyPlayView;
  /**
   * Flag `dailyRedo` (dailyRedo.ts, build default off): one tap starts the try (no Enter screen), the try plays full screen
   * in the Endless look, and the finish keeps the board frozen under ONE popup. Only with a server session that is not local.
   */
  readonly redo?: boolean;
}

export interface DailyLabMountHandle {
  readonly layer: HTMLElement;
  close: () => void;
  isClosed: () => boolean;
}

export const mountDailyLab = (options: DailyLabMountOptions): DailyLabMountHandle => {
  const doc = options.doc ?? document;
  const host = options.host ?? doc.body;
  const now = options.now ?? (() => Date.now());
  const readStreak = options.readStreak ?? readAccountStreakDay;
  const state = { view: options.view };
  let sheet: ShareSheetHandle | null = null;
  let opening = false;
  const layer = doc.createElement('div');
  layer.className = DAILY_LAB_LAYER_CLASS;
  layer.setAttribute('role', 'dialog');
  layer.setAttribute('aria-modal', 'true');
  layer.setAttribute('aria-label', 'Daily maze');
  let closed = false;
  const server = options.server ?? null;
  const allowSample = options.allowSample ?? false;
  /** The sign-in hand-off state of the reason screen: waiting, and the calm line when it could not start. */
  const signInState: { busy: boolean; notice: string | null } = { busy: false, notice: null };
  /** The play scene of the running try: persistent across re-renders, keyed by the try (dailyPlayKey). */
  let play: { readonly key: string; readonly view: DailyPlayView; readonly maze: ReturnType<typeof buildDailyMaze>; readonly tryNo: number } | null = null;
  /** The route this session played last (share grid); null after a reload. */
  let lastPlayed: DailyPlayedTry | null = null;
  let unsubscribe: (() => void) | null = null;
  let tick: unknown = null;
  /** The running try whose clock ran out and was already re-read (one re-read per try, never a loop). */
  let expiredTry: number | null = null;

  const close = (): void => {
    if (closed) return;
    closed = true;
    unsubscribe?.();
    if (tick !== null) (server?.clearInterval ?? ((id: unknown) => clearInterval(id as ReturnType<typeof setInterval>)))(tick);
    sheet?.close();
    play?.view.destroy();
    play = null;
    layer.remove();
  };
  const finish = (): void => {
    close();
    options.onClose();
  };

  /** The picture was tapped: the shared share sheet (the same one the level share uses) with the daily card in it. */
  const openShareCard = (card: ShareCardModel): void => {
    if (sheet !== null || opening) return;
    opening = true;
    void (options.loadShareSheet ?? (() => import('../shareCard/shareCardSheet')))().then(({ mountShareSheet }) => {
      opening = false;
      if (closed || sheet !== null) return;
      sheet = mountShareSheet(card, { doc, onClose: () => { sheet = null; } });
    }).catch(() => { opening = false; });
  };

  const openShare = (model: DailyScreenModel): void => {
    const r = model.result;
    openShareCard(buildDailyShareCard({
      field: r.field ?? Math.max(1, r.rank ?? r.place ?? 1),
      moves: r.moves,
      rank: r.rank ?? r.place ?? 1,
      shareText: r.shareText,
      streak: model.streak,
      timeMs: r.timeMs
    }));
  };

  const segRow = <T extends string>(label: string, values: readonly T[], names: Readonly<Record<T, string>>, current: T, pick: (value: T) => void): HTMLElement => {
    const row = doc.createElement('div');
    row.className = 'mazer-daily-lab__row';
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', label);
    for (const value of values) {
      const button = createMazerButton({ label: names[value], tone: 'secondary' }, doc);
      button.setAttribute('aria-pressed', String(value === current));
      button.dataset.dailyLab = `${label.toLowerCase().replace(/\s+/g, '-')}:${value}`;
      button.addEventListener('click', () => pick(value));
      row.append(button);
    }
    return row;
  };

  /** DEV only shortcut: finish the running try with the solver's route at a sample pace. */
  const sampleFinish = (pace: DailySamplePace): void => {
    const attempt = server?.session.snapshot().attempt ?? null;
    if (server === null || attempt === null) return;
    const route = solveDailyMaze(buildDailyMaze(attempt.day, attempt.salt)) ?? '';
    void server.session.submit(route, route.length * SAMPLE_MS_PER_MOVE[pace]);
  };

  /** The server screen, or null when the session fell back to the local sample screen. */
  const dropPlay = (): void => {
    play?.view.destroy();
    play = null;
  };

  /** Keeps the one play view of the running try (created on first sight of the try, dropped when the try is gone). */
  const syncPlay = (server: DailyLabServerOptions): { slot: HTMLElement | null; fresh: boolean } => {
    const snapshot = server.session.snapshot();
    const key = dailyPlayKey(snapshot);
    if (key === null || snapshot.attempt === null) {
      dropPlay();
      return { fresh: false, slot: null };
    }
    let fresh = false;
    if (play !== null && play.key !== key) dropPlay();
    if (play === null) {
      const { day, salt, tryNo } = snapshot.attempt;
      const maze = buildDailyMaze(day, salt);
      const view = (options.createPlayView ?? createDailyPlayView)({
        doc,
        ...(options.redo ? { look: 'endless' as const } : {}),
        maze,
        onFinish: (moves, clientMs) => {
          lastPlayed = { maze, moves, tryNo };
          void server.session.submit(moves, clientMs);
        }
      });
      play = { key, maze, tryNo, view };
      fresh = true;
    }
    const phase = resolveDailyScenePhase({ localFinished: play.view.controller.finished(), remainingMs: server.session.remainingMs(), snapshot });
    if (phase === 'playing' || phase === 'sending' || phase === 'resend' || phase === 'timed-out') {
      play.view.setPhase(phase);
      return { fresh, slot: play.view.element };
    }
    dropPlay();
    return { fresh: false, slot: null };
  };

  /** The server screen, or null when the session fell back to the local sample screen. */
  const serverScreen = (): { screen: HTMLElement; focusPlay: (() => void) | null } | null => {
    if (server === null) return null;
    const snapshot = server.session.snapshot();
    if (snapshot.mode === 'local') return null;
    const labels = dailyDateLabels(snapshot.day ?? dailyDateKeyForInstant(now()));
    const remainingMs = server.session.remainingMs();
    // A try whose clock ran out shows as ended (Try Again): no board under it.
    const timedOut = snapshot.attempt !== null && remainingMs !== null && remainingMs <= 0;
    const { fresh, slot } = timedOut ? (dropPlay(), { fresh: false, slot: null }) : syncPlay(server);
    const view = play?.view ?? null;
    return {
      focusPlay: fresh && view !== null ? () => view.focus() : null,
      screen: createDailyTryScreen({
        ...labels,
        dev: server.dev,
        doc,
        handlers: {
          onDone: finish,
          onEnter: () => { void server.session.enter(); },
          onRetry: () => { void server.session.retry(); },
          onSample: sampleFinish,
          onShare: () => {
            const card = buildDailyResultShareCard(withAccountLoginStreak(server.session.snapshot(), readStreak()), lastPlayed);
            if (card !== null) openShareCard(card);
          }
        },
        playSlot: slot,
        remainingMs,
        snapshot: withAccountLoginStreak(snapshot, readStreak())
      })
    };
  };

  const startSignIn = (): void => {
    const run = options.signIn;
    if (!run || signInState.busy || closed) return;
    signInState.busy = true;
    signInState.notice = null;
    render();
    void run().catch(() => 'Sign-in could not start. Try again in a minute.').then((notice) => {
      signInState.busy = false;
      signInState.notice = notice;
      if (!closed) render();
    });
  };

  /** No sample data for players: the calm reason screen (sign in for a guest, offline, or "not open yet"). */
  const unavailableScreen = (): HTMLElement => createDailyUnavailableScreen({
    ...dailyDateLabels(server?.session.snapshot().day ?? dailyDateKeyForInstant(now())),
    doc,
    kind: dailyUnavailableKind(server?.session.snapshot().localReason),
    notice: signInState.notice,
    onBack: finish,
    // The frame's own Back sits right under this screen: one Back, not two.
    showBack: false,
    ...(options.signIn ? { onSignIn: startSignIn } : {}),
    signInBusy: signInState.busy
  });

  /** Redo: the start call was made for this load (one tap = one call; a failed call shows its notice and the button). */
  let redoStarted = false;
  const redoAct = (): void => {
    if (server === null) return;
    const act = resolveDailyRedoEnterAction(server.session.snapshot());
    if (act === 'enter') void server.session.enter();
    else if (act === 'retry') void server.session.retry();
  };
  /** The redo frame, or null when the shipped screens must handle it (sign in, offline, not open). */
  const redoScreen = (): { screen: HTMLElement; focusPlay: (() => void) | null } | null => {
    if (!options.redo || server === null) return null;
    const snapshot = server.session.snapshot();
    if (snapshot.mode === 'local') return null;
    const act = resolveDailyRedoEnterAction(snapshot);
    if (!redoStarted && act !== 'wait') {
      redoStarted = true;
      if (act === 'enter' || act === 'retry') {
        redoAct();
        return { focusPlay: null, screen: redoFrame(null, DAILY_REDO_STARTING, null) };
      }
    }
    const remainingMs = server.session.remainingMs();
    const timedOut = snapshot.attempt !== null && remainingMs !== null && remainingMs <= 0;
    if (snapshot.attempt !== null && !timedOut) {
      const { fresh, slot } = syncPlay(server);
      const view = play?.view ?? null;
      return { focusPlay: fresh && view !== null ? () => view.focus() : null, screen: redoFrame(slot, null, null) };
    }
    if (snapshot.mode === 'loading' || (snapshot.busy && snapshot.attempt === null && snapshot.triesUsed === 0)) {
      return { focusPlay: null, screen: redoFrame(null, DAILY_REDO_STARTING, null) };
    }
    // Over (finished, refused, timed out) or a start that failed: the board stays frozen where it stopped, one popup on top.
    play?.view.controller.setLocked(true);
    const note = timedOut ? DAILY_PLAY_COPY.timedOut : snapshot.notice ? dailyNoticeLine(snapshot.notice.kind, snapshot.spendable) : null;
    return { focusPlay: null, screen: redoFrame(play?.view.element ?? null, null, note) };
  };
  const redoFrame = (board: HTMLElement | null, status: string | null, note: string | null | undefined): HTMLElement => {
    const snapshot = server!.session.snapshot();
    const left = server!.session.remainingMs();
    const showPopup = status === null && (snapshot.attempt === null || (left !== null && left <= 0));
    return createDailyRedoFrame({
      board,
      busy: snapshot.busy,
      doc,
      onHome: finish,
      onRetry: redoAct,
      onShare: () => {
        const card = buildDailyResultShareCard(withAccountLoginStreak(server!.session.snapshot(), readStreak()), lastPlayed);
        if (card !== null) openShareCard(card);
      },
      popup: showPopup ? { note: note ?? null, results: buildDailyRedoResults(withAccountLoginStreak(snapshot, readStreak())) } : null,
      status,
      timeLeft: left !== null && snapshot.attempt !== null ? dailyTimeLeftLine(left) : null
    });
  };

  const render = (): void => {
    const redo = redoScreen();
    if (redo !== null) {
      layer.className = `${DAILY_LAB_LAYER_CLASS} is-redo`;
      layer.replaceChildren(redo.screen);
      // The finish popup must never cover the frozen board (iPhone SE, Zac 2026-12-28): while it is up, the board's side
      // is capped to the space between the board's top and the popup's top (re-read on every fit, so a resize keeps it).
      const popup = redo.screen.querySelector<HTMLElement>('[data-daily-redo-popup]');
      const view = play?.view ?? null;
      view?.setFitCap(popup === null ? null : () => dailyRedoBoardCap(view.element, popup));
      redo.focusPlay?.();
      return;
    }
    if (options.redo) layer.className = DAILY_LAB_LAYER_CLASS;
    const live = serverScreen();
    let screen: HTMLElement;
    if (live !== null) {
      screen = live.screen;
    } else if (allowSample) {
      const model = buildDailyLabModel({ nowMs: now(), streak: readStreak(), view: state.view });
      model.onAction = (action: DailyScreenAction) => {
        if (action === 'share') openShare(model);
        else finish();
      };
      screen = createDailyScreen(model);
    } else {
      screen = unavailableScreen();
    }
    const bar = doc.createElement('div');
    bar.className = 'mazer-daily-lab__bar';
    const tag = doc.createElement('p');
    tag.className = 'mazer-daily-lab__tag';
    tag.textContent = live === null ? DAILY_LAB_SAMPLE_TAG : server?.stub ? DAILY_LAB_STUB_TAG : DAILY_LAB_SERVER_TAG;
    const exits = doc.createElement('div');
    exits.className = 'mazer-daily-lab__row';
    const back = createMazerButton({ label: 'Back', tone: 'secondary' }, doc);
    back.dataset.dailyLab = 'back';
    back.addEventListener('click', finish);
    const off = createMazerButton({ label: 'Lab off', tone: 'quiet' }, doc);
    off.dataset.dailyLab = 'off';
    off.addEventListener('click', () => {
      writeDailyLabStored(options.storage, false);
      close();
      (options.onLabOff ?? options.onClose)();
    });
    exits.append(back);
    if (allowSample) {
      exits.append(off);
      bar.append(tag);
    }
    // The sample place switch belongs to the sample screen only; the server screen shows the server's own rank.
    if (live === null && allowSample) {
      bar.append(segRow('State', ['top', 'out'] as const, VIEW_LABELS, state.view, (view) => {
        state.view = view;
        render();
      }));
    }
    bar.append(exits);
    const scroll = layer.scrollTop;
    layer.replaceChildren(screen, bar);
    layer.scrollTop = scroll;
    live?.focusPlay?.();
  };

  const stop = (event: Event): void => event.stopPropagation();
  layer.addEventListener('keyup', stop);
  layer.addEventListener('keypress', stop);
  layer.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') finish();
  });
  if (server !== null) {
    unsubscribe = server.session.subscribe(() => {
      if (!closed) render();
    });
    // The time left on the running try, on the server's clock. When it runs out, render once more so the screen shows
    // the try as ended with Try Again (the retry call closes the timed-out try on the server).
    tick = (server.setInterval ?? ((run: () => void, ms: number) => setInterval(run, ms)))(() => {
      if (closed) return;
      const left = server.session.remainingMs();
      const node = layer.querySelector<HTMLElement>('[data-daily-time-left]');
      if (left === null) return;
      if (node) node.textContent = dailyTimeLeftLine(left);
      const tryNo = server.session.snapshot().attempt?.tryNo ?? null;
      if (left <= 0 && tryNo !== null && expiredTry !== tryNo) {
        expiredTry = tryNo;
        render();
      }
    }, 1000);
  }
  render();
  host.append(layer);
  return { close, isClosed: () => closed, layer };
};
