import type { DailyMaze } from '../../legacy-runtime/dailyMazeCore';
import {
  createDailyPlayState,
  isDailyMoveCode,
  type DailyMoveCode,
  type DailyPlayStateSnapshot,
  type DailyPlayStepResult
} from '../../legacy-runtime/dailyPlayState';
import { DAILY_STEP_GLIDE_MS, lerpDailyPlayer, type DailyBoardFrame } from './dailyPlayBoard';
import { createDailyMoveGate } from './dailyPlayInput';

/**
 * The daily play controller (MAZER-CHAL-001, lane DAILY-SCENE 2026-12-24): the one place that turns a move request into a
 * recorded step. No DOM: the view (dailyPlayView.ts) feeds it key / swipe / d-pad presses and gives it a painter. It owns
 * the play state (dailyPlayState.ts), the pace gate (dailyPlayInput.ts), the glide between tiles and the finish hand-off.
 *
 * The finish is sent ONCE with the whole move list and the elapsed client time (advisory: the server's own clock decides
 * the time). `resend()` repeats the same hand-off after a finish that did not go through while the try still runs.
 */
export interface DailyPlayPainter {
  draw(frame: DailyBoardFrame): void;
}

export interface DailyPlayControllerOptions {
  readonly maze: DailyMaze;
  readonly painter: DailyPlayPainter;
  readonly now: () => number;
  /** The goal was reached holding every key: the move list for the server's replay. */
  readonly onFinish: (moves: string, clientMs: number) => void;
  /** Called after every state change (HUD). */
  readonly onChange?: (snapshot: DailyPlayStateSnapshot, step: DailyPlayStepResult | null) => void;
  /** Frame scheduling for the glide. Absent (tests): no glide, every step draws its final position at once. */
  readonly requestFrame?: (run: () => void) => unknown;
  readonly cancelFrame?: (id: unknown) => void;
}

export interface DailyPlayController {
  /** One move request. True when it was recorded (the player moved). */
  press(code: string): boolean;
  /** True when a recorded step would be allowed right now (pace gate open, not locked, not finished). */
  canStep(): boolean;
  /** Input is ignored while locked (a finish is being sent, or the try's clock ran out). */
  setLocked(locked: boolean): void;
  isLocked(): boolean;
  snapshot(): DailyPlayStateSnapshot;
  finished(): boolean;
  /** Send the same finish again (the first send did not go through). No-op before a finish. */
  resend(): boolean;
  redraw(): void;
  destroy(): void;
}

export const createDailyPlayController = (o: DailyPlayControllerOptions): DailyPlayController => {
  const state = createDailyPlayState(o.maze);
  const gate = createDailyMoveGate();
  const startedAt = o.now();
  let locked = false;
  let destroyed = false;
  let finishMs: number | null = null;
  let from = { x: o.maze.start.x, y: o.maze.start.y };
  let glideStart = 0;
  let frame: unknown = null;

  const drawAt = (t: number): void => {
    const snap = state.snapshot();
    o.painter.draw({
      play: { held: snap.held, lit: snap.lit },
      player: lerpDailyPlayer(from, { x: snap.x, y: snap.y }, t, o.maze.size)
    });
  };

  const tickGlide = (): void => {
    frame = null;
    if (destroyed) return;
    const t = (o.now() - glideStart) / DAILY_STEP_GLIDE_MS;
    drawAt(t);
    if (t < 1 && o.requestFrame) frame = o.requestFrame(tickGlide);
  };

  const stopGlide = (): void => {
    if (frame !== null) o.cancelFrame?.(frame);
    frame = null;
  };

  const sendFinish = (): void => {
    const snap = state.snapshot();
    if (finishMs === null) finishMs = Math.max(0, Math.round(o.now() - startedAt));
    o.onFinish(snap.moves, finishMs);
  };

  return {
    canStep: () => !destroyed && !locked && !state.snapshot().finished && gate.ready(o.now()),
    destroy: () => { destroyed = true; stopGlide(); },
    finished: () => state.snapshot().finished,
    isLocked: () => locked,
    press: (code) => {
      if (destroyed || locked || !isDailyMoveCode(code as string)) return false;
      const t = o.now();
      if (state.snapshot().finished || !gate.ready(t)) return false;
      const before = state.snapshot();
      const step = state.step(code as DailyMoveCode);
      // A wall or a ring that is not lit takes no pace slot: the player did not move.
      if (step.kind !== 'moved') {
        o.onChange?.(state.snapshot(), step);
        return false;
      }
      gate.take(t);
      from = { x: before.x, y: before.y };
      glideStart = t;
      stopGlide();
      if (o.requestFrame) {
        drawAt(0);
        frame = o.requestFrame(tickGlide);
      } else {
        drawAt(1);
      }
      o.onChange?.(state.snapshot(), step);
      if (step.finished) sendFinish();
      return true;
    },
    redraw: () => {
      stopGlide();
      from = { x: state.snapshot().x, y: state.snapshot().y };
      drawAt(1);
    },
    resend: () => {
      if (destroyed || !state.snapshot().finished) return false;
      sendFinish();
      return true;
    },
    setLocked: (value) => { locked = value; },
    snapshot: () => state.snapshot()
  };
};
