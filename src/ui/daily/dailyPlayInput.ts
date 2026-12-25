import { DAILY_MIN_MS_PER_MOVE } from '../../legacy-runtime/dailyMazeCore';
import type { DailyMoveCode } from '../../legacy-runtime/dailyPlayState';

/**
 * Input rules of the daily play scene (MAZER-CHAL-001, lane DAILY-SCENE 2026-12-24). Pure: points and times in, move codes
 * out; the DOM wiring lives in dailyPlayView.ts.
 *
 * Pace: the server rejects a finish faster than `moves * DAILY_MIN_MS_PER_MOVE` (40 ms) and flags one faster than
 * 60 ms a move, so a legitimate player must never be able to step faster than that. The gate allows one recorded step per
 * `DAILY_MOVE_MIN_GAP_MS`; held keys and fast drags simply wait for the next slot.
 */
export const DAILY_MOVE_MIN_GAP_MS = 70;

export const keyToDailyMove = (key: string): DailyMoveCode | null => {
  switch (key) {
    case 'ArrowUp': case 'w': case 'W': return 'U';
    case 'ArrowDown': case 's': case 'S': return 'D';
    case 'ArrowLeft': case 'a': case 'A': return 'L';
    case 'ArrowRight': case 'd': case 'D': return 'R';
    default: return null;
  }
};

export interface DailyMoveGate {
  /** True (and the slot is taken) when a step is allowed at `nowMs`. */
  take(nowMs: number): boolean;
  /** True when a step would be allowed at `nowMs` (the slot is not taken). */
  ready(nowMs: number): boolean;
  reset(): void;
}

export const createDailyMoveGate = (minGapMs: number = DAILY_MOVE_MIN_GAP_MS): DailyMoveGate => {
  let last = Number.NEGATIVE_INFINITY;
  const ready = (nowMs: number): boolean => nowMs - last >= minGapMs;
  return {
    ready,
    reset: () => { last = Number.NEGATIVE_INFINITY; },
    take: (nowMs) => {
      if (!ready(nowMs)) return false;
      last = nowMs;
      return true;
    }
  };
};

export interface DailySwipeTracker {
  begin(x: number, y: number): void;
  /**
   * The pointer moved. Returns one move code once the drag from the anchor passes `stepPx` along its dominant axis, and
   * moves the anchor by one step so a long drag keeps stepping. While `allowed` is false nothing is consumed (the drag
   * keeps building up and the step comes out as soon as the pace gate opens).
   */
  move(x: number, y: number, allowed: boolean): DailyMoveCode | null;
  end(): void;
  active(): boolean;
}

export const createDailySwipeTracker = (stepPx: number): DailySwipeTracker => {
  let anchorX = 0;
  let anchorY = 0;
  let on = false;
  return {
    active: () => on,
    begin: (x, y) => { anchorX = x; anchorY = y; on = true; },
    end: () => { on = false; },
    move: (x, y, allowed) => {
      if (!on || !allowed) return null;
      const dx = x - anchorX;
      const dy = y - anchorY;
      const ax = Math.abs(dx);
      const ay = Math.abs(dy);
      if (Math.max(ax, ay) < stepPx) return null;
      if (ax >= ay) {
        anchorX += dx > 0 ? stepPx : -stepPx;
        // A new direction starts from where the finger is on the other axis, so a bend in the drag is not a diagonal.
        anchorY = y;
        return dx > 0 ? 'R' : 'L';
      }
      anchorY += dy > 0 ? stepPx : -stepPx;
      anchorX = x;
      return dy > 0 ? 'D' : 'U';
    }
  };
};

/** The drag distance that makes one step: a bit under a tile, never so small that a tap jitters or so large it drags. */
export const resolveDailySwipeStepPx = (tileCss: number): number => Math.max(16, Math.min(34, Math.round(tileCss * 1.1)));

/** The gate never allows a pace the server calls implausible. */
export const DAILY_PACE_IS_PLAUSIBLE = DAILY_MOVE_MIN_GAP_MS >= DAILY_MIN_MS_PER_MOVE;
