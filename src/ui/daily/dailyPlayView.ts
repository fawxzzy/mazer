import type { DailyMaze } from '../../legacy-runtime/dailyMazeCore';
import type { DailyPlayStateSnapshot } from '../../legacy-runtime/dailyPlayState';
import { createMazerButton } from '../dom';
import { createDailyBoardPainter, DAILY_FROZEN_MIN_TILE_CSS } from './dailyPlayBoard';
import { createDailyPlayController, type DailyPlayController, type DailyPlayPainter } from './dailyPlayController';
import { createDailySwipeTracker, keyToDailyMove, resolveDailySwipeStepPx } from './dailyPlayInput';
import { DAILY_PLAY_COPY, dailyPlayHudLine } from './dailyTryCopy';

/**
 * The daily play view (MAZER-CHAL-001, lane DAILY-SCENE 2026-12-24): the board on a canvas, the keys / switches / moves
 * line, four move buttons and the finish status. Input: arrow keys and W A S D, a swipe on the board, or the buttons
 * (hold to repeat). Every route goes through the one controller (pace gate, replay-identical rules).
 *
 * The element is persistent: the mount (dailyLabMount.ts) re-renders the screen on every session snapshot and re-inserts
 * this same element, so a re-render never resets the try. `setPhase` mirrors the scene phase (dailyScenePhase.ts).
 */
export type DailyPlayViewPhase = 'playing' | 'sending' | 'resend' | 'timed-out';

export interface DailyPlayViewOptions {
  readonly maze: DailyMaze;
  readonly doc?: Document;
  readonly win?: Window;
  readonly now?: () => number;
  /** The goal was reached holding every key: send these moves. */
  readonly onFinish: (moves: string, clientMs: number) => void;
  /** Test seam: a painter that is not canvas-backed. */
  readonly painter?: DailyPlayPainter;
  /**
   * `endless` (flag `dailyRedo`, Zac 2026-12-28): the board fills the screen like an Endless level, no move buttons, and a
   * swipe anywhere on the view moves (Endless's own controls). Default `card`: the shipped look, unchanged.
   */
  readonly look?: 'card' | 'endless';
}

export interface DailyPlayView {
  readonly element: HTMLElement;
  readonly controller: DailyPlayController;
  setPhase(phase: DailyPlayViewPhase): void;
  /** Re-fit the board to the window (also run on resize). */
  fit(): void;
  /**
   * Endless look: an upper bound on the board side in CSS px, read on every fit (resize too), or null for none. The redo
   * frame sets it while its finish popup is up, so the frozen board shrinks to the space above the popup instead of
   * sitting under it (iPhone SE, 2026-12-28).
   */
  setFitCap(cap: (() => number | null) | null): void;
  /** Move focus to the board so the keyboard works at once. */
  focus(): void;
  destroy(): void;
}

const PAD_BUTTONS: ReadonlyArray<{ code: 'U' | 'D' | 'L' | 'R'; label: string; glyph: string }> = [
  { code: 'U', glyph: '▲', label: 'Move up' },
  { code: 'L', glyph: '◀', label: 'Move left' },
  { code: 'R', glyph: '▶', label: 'Move right' },
  { code: 'D', glyph: '▼', label: 'Move down' }
];

/** A held move button repeats at this rate; the pace gate still decides which presses count. */
const REPEAT_MS = 80;
const MAX_BOARD_CSS = 388;
/** Endless look: the height kept for the top HUD and the bottom safe area. */
const ENDLESS_RESERVED_CSS = 170;
/** Endless look: the smallest board side while a fit cap holds it (a popup on a short screen). */
const ENDLESS_CAPPED_MIN_CSS = 96;

export const createDailyPlayView = (o: DailyPlayViewOptions): DailyPlayView => {
  const doc = o.doc ?? document;
  const win = o.win ?? doc.defaultView ?? window;
  const now = o.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const endless = o.look === 'endless';
  const root = el('div', endless ? 'mazer-daily-play is-endless' : 'mazer-daily-play');
  root.dataset.dailyPlay = '';
  const hud = el('p', 'mazer-daily-play__hud');
  hud.dataset.dailyHud = '';
  hud.setAttribute('aria-live', 'polite');
  const stage = el('div', 'mazer-daily-play__stage');
  stage.tabIndex = 0;
  stage.setAttribute('role', 'application');
  stage.setAttribute('aria-label', DAILY_PLAY_COPY.boardLabel);
  const canvas = el('canvas', 'mazer-daily-play__canvas');
  canvas.dataset.dailyBoard = '';
  stage.append(canvas);
  const status = el('div', 'mazer-daily-play__status');
  status.dataset.dailyPlayStatus = '';
  const pad = el('div', 'mazer-daily-play__pad');
  pad.setAttribute('role', 'group');
  pad.setAttribute('aria-label', DAILY_PLAY_COPY.padLabel);
  root.append(hud, stage, status, pad);

  const boardPainter = o.painter ? null : createDailyBoardPainter({ canvas, doc, maze: o.maze });
  const painter: DailyPlayPainter = o.painter ?? boardPainter!;
  let raf: number | null = null;
  const controller = createDailyPlayController({
    cancelFrame: (id) => { win.cancelAnimationFrame(id as number); },
    maze: o.maze,
    now,
    onChange: (snap) => { renderHud(snap); },
    onFinish: o.onFinish,
    painter,
    requestFrame: (run) => win.requestAnimationFrame(run)
  });

  const renderHud = (snap: DailyPlayStateSnapshot): void => {
    hud.textContent = dailyPlayHudLine({
      keysHeld: snap.keysHeld,
      keysTotal: snap.keysTotal,
      litCount: snap.lit.filter(Boolean).length,
      moves: snap.moveCount,
      switchesTotal: snap.lit.length
    });
  };

  let fitCap: (() => number | null) | null = null;
  const fit = (): void => {
    if (!boardPainter) return;
    const dpr = win.devicePixelRatio || 1;
    if (endless) {
      // Endless fit: the whole width (8 px each side), held under the screen height less the HUD rows.
      const side = Math.max(220, Math.min((win.innerWidth || 390) - 16, (win.innerHeight || 800) - ENDLESS_RESERVED_CSS));
      const cap = fitCap?.() ?? null;
      // Under a cap the board is frozen (the finish popup is up), so its tiles may go below the play floor.
      if (cap === null) boardPainter.fit(side, dpr);
      else boardPainter.fit(Math.max(ENDLESS_CAPPED_MIN_CSS, Math.min(side, Math.floor(cap))), dpr, DAILY_FROZEN_MIN_TILE_CSS);
      controller.redraw();
      return;
    }
    const wide = Math.min(MAX_BOARD_CSS, (win.innerWidth || 390) - 32);
    const tall = (win.innerHeight || 800) - 380;
    boardPainter.fit(Math.max(220, Math.min(wide, Math.max(260, tall))), dpr);
    controller.redraw();
  };

  // Keyboard: arrows and W A S D while the view is on screen (the layer under it stops keys from reaching the game).
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const code = keyToDailyMove(event.key);
    if (code === null) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    event.preventDefault();
    controller.press(code);
  };
  doc.addEventListener('keydown', onKeyDown, true);

  // Swipe on the board.
  let swipe = createDailySwipeTracker(resolveDailySwipeStepPx(boardPainter?.tileCss() ?? 24));
  const swipeArea: HTMLElement = endless ? root : stage;
  swipeArea.style.touchAction = 'none';
  swipeArea.addEventListener('pointerdown', (event) => {
    swipe = createDailySwipeTracker(resolveDailySwipeStepPx(boardPainter?.tileCss() ?? 24));
    swipe.begin(event.clientX, event.clientY);
    try { swipeArea.setPointerCapture(event.pointerId); } catch { /* not every pointer can be captured */ }
    stage.focus({ preventScroll: true });
  });
  swipeArea.addEventListener('pointermove', (event) => {
    // A long drag can owe more than one step: take them while the pace gate allows.
    for (let i = 0; i < 3; i += 1) {
      const code = swipe.move(event.clientX, event.clientY, controller.canStep());
      if (code === null) break;
      controller.press(code);
    }
  });
  const endSwipe = (): void => swipe.end();
  swipeArea.addEventListener('pointerup', endSwipe);
  swipeArea.addEventListener('pointercancel', endSwipe);

  // The four buttons: a press moves at once, holding repeats.
  let repeat: number | null = null;
  const stopRepeat = (): void => {
    if (repeat !== null) win.clearInterval(repeat);
    repeat = null;
  };
  for (const b of endless ? [] : PAD_BUTTONS) {
    const button = createMazerButton({ label: b.glyph, tone: 'secondary' }, doc);
    button.classList.add('mazer-daily-play__pad-btn', `is-${b.code.toLowerCase()}`);
    button.setAttribute('aria-label', b.label);
    button.dataset.dailyMove = b.code;
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      controller.press(b.code);
      stopRepeat();
      repeat = win.setInterval(() => { controller.press(b.code); }, REPEAT_MS);
    });
    for (const type of ['pointerup', 'pointerleave', 'pointercancel']) button.addEventListener(type, stopRepeat);
    // Keyboard activation (Enter / Space) arrives as a click with no pointer.
    button.addEventListener('click', (event) => { if (event.detail === 0) controller.press(b.code); });
    pad.append(button);
  }

  const setPhase = (phase: DailyPlayViewPhase): void => {
    controller.setLocked(phase !== 'playing');
    root.dataset.dailyPlayPhase = phase;
    status.replaceChildren();
    if (phase === 'sending') {
      status.append(el('p', 'mazer-daily__fine', DAILY_PLAY_COPY.sending));
    } else if (phase === 'resend') {
      status.append(el('p', 'mazer-daily__fine', DAILY_PLAY_COPY.resendHint));
      const again = createMazerButton({ label: DAILY_PLAY_COPY.resend, tone: 'primary' }, doc);
      again.dataset.dailyAction = 'resend';
      again.addEventListener('click', () => { controller.resend(); });
      status.append(again);
    } else if (phase === 'timed-out') {
      status.append(el('p', 'mazer-daily__fine', DAILY_PLAY_COPY.timedOut));
    }
    pad.hidden = endless || phase !== 'playing';
  };

  const onResize = (): void => {
    if (raf !== null) win.cancelAnimationFrame(raf);
    raf = win.requestAnimationFrame(() => { raf = null; fit(); });
  };
  win.addEventListener('resize', onResize);

  renderHud(controller.snapshot());
  setPhase('playing');
  fit();

  return {
    controller,
    destroy: () => {
      controller.destroy();
      stopRepeat();
      if (raf !== null) win.cancelAnimationFrame(raf);
      doc.removeEventListener('keydown', onKeyDown, true);
      win.removeEventListener('resize', onResize);
      root.remove();
    },
    element: root,
    fit,
    setFitCap: (cap) => {
      fitCap = cap;
      fit();
    },
    focus: () => { stage.focus({ preventScroll: true }); },
    setPhase
  };
};
