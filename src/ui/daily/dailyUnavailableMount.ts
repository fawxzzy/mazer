import '../dom/primitives.css';
import './dailyScreen.css';
import { createMazerButton } from '../dom';
import { dailyDateKeyForInstant } from '../../legacy-runtime/dailyCalendar';
import type { DailyTrySession } from '../../legacy-runtime/dailyTrySession';
import { dailyUnavailableKind } from './dailyTryCopy';
import { createDailyUnavailableScreen, dailyDateLabels } from './dailyUnavailableScreen';
import { removePolishSheet } from '../polish/polishSheetExit';

/**
 * The Daily's fallback layer (loaded on demand by src/legacy-runtime/legacyDailyLabHost.ts). The Daily maze itself is played in the
 * game's own play scene, built by the Mazer Generator (mazerGeneratorModes.ts); this layer only shows when the tap could not start
 * a try: a guest or an ended session is asked to sign in (the app's own hand-off), offline says so, and a server that is not there
 * says "not open yet". Nothing here ever shows sample data or a maze. One fixed layer over the menu / mode selector; keys stop at it.
 */
export const DAILY_LAB_LAYER_CLASS = 'mazer-daily-lab';

export interface DailyUnavailableServerOptions {
  readonly session: DailyTrySession;
  /** DEV build. */
  readonly dev: boolean;
  /** The fake server (dailyStubServer.ts) is answering. */
  readonly stub: boolean;
}

export interface DailyUnavailableMountOptions {
  readonly doc?: Document;
  readonly host?: HTMLElement;
  readonly now?: () => number;
  /** Back / Escape. */
  readonly onClose: () => void;
  /** The session the reason is read from; absent = the "not open yet" reason. */
  readonly server?: DailyUnavailableServerOptions;
  /**
   * The app's own sign-in, for the "Sign in to play" screen (a guest, or a session that ended). Resolves with a calm line
   * when the hand-off could not start, or null (the page is leaving for sign-in). Absent: the screen shows Back only.
   */
  readonly signIn?: () => Promise<string | null>;
}

export interface DailyUnavailableMountHandle {
  readonly layer: HTMLElement;
  close: () => void;
  isClosed: () => boolean;
}

export const mountDailyUnavailable = (options: DailyUnavailableMountOptions): DailyUnavailableMountHandle => {
  const doc = options.doc ?? document;
  const host = options.host ?? doc.body;
  const now = options.now ?? (() => Date.now());
  const server = options.server ?? null;
  const layer = doc.createElement('div');
  layer.className = DAILY_LAB_LAYER_CLASS;
  layer.setAttribute('role', 'dialog');
  layer.setAttribute('aria-modal', 'true');
  layer.setAttribute('aria-label', 'Daily maze');
  let closed = false;
  let unsubscribe: (() => void) | null = null;
  /** The sign-in hand-off state: waiting, and the calm line when it could not start. */
  const signInState: { busy: boolean; notice: string | null } = { busy: false, notice: null };

  const close = (): void => {
    if (closed) return;
    closed = true;
    unsubscribe?.();
    removePolishSheet(layer);
  };
  const finish = (): void => {
    close();
    options.onClose();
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

  const render = (): void => {
    const snapshot = server?.session.snapshot();
    const screen = createDailyUnavailableScreen({
      ...dailyDateLabels(snapshot?.day ?? dailyDateKeyForInstant(now())),
      doc,
      kind: dailyUnavailableKind(snapshot?.localReason),
      notice: signInState.notice,
      onBack: finish,
      // The frame's own Back sits right under this screen: one Back, not two.
      showBack: false,
      ...(options.signIn ? { onSignIn: startSignIn } : {}),
      signInBusy: signInState.busy
    });
    const bar = doc.createElement('div');
    bar.className = 'mazer-daily-lab__bar';
    const exits = doc.createElement('div');
    exits.className = 'mazer-daily-lab__row';
    const back = createMazerButton({ label: 'Back', tone: 'secondary' }, doc);
    back.dataset.dailyLab = 'back';
    back.addEventListener('click', finish);
    exits.append(back);
    bar.append(exits);
    const scroll = layer.scrollTop;
    layer.replaceChildren(screen, bar);
    layer.scrollTop = scroll;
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
  }
  render();
  host.append(layer);
  return { close, isClosed: () => closed, layer };
};
