import { describe, expect, it } from 'vitest';
import { DAILY_MIN_MS_PER_MOVE } from '../../src/legacy-runtime/dailyMazeCore';
import {
  DAILY_MOVE_MIN_GAP_MS,
  DAILY_PACE_IS_PLAUSIBLE,
  createDailyMoveGate,
  createDailySwipeTracker,
  keyToDailyMove,
  resolveDailySwipeStepPx
} from '../../src/ui/daily/dailyPlayInput';

describe('daily play input', () => {
  it('maps arrows and WASD, nothing else', () => {
    expect(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].map(keyToDailyMove)).toEqual(['U', 'D', 'L', 'R']);
    expect(['w', 's', 'a', 'd', 'W', 'S', 'A', 'D'].map(keyToDailyMove)).toEqual(['U', 'D', 'L', 'R', 'U', 'D', 'L', 'R']);
    expect(keyToDailyMove('Enter')).toBeNull();
    expect(keyToDailyMove(' ')).toBeNull();
  });

  it('the pace gate never allows a step the server calls implausible (40 ms) or flags (60 ms)', () => {
    expect(DAILY_PACE_IS_PLAUSIBLE).toBe(true);
    expect(DAILY_MOVE_MIN_GAP_MS).toBeGreaterThan(60);
    expect(DAILY_MOVE_MIN_GAP_MS).toBeGreaterThanOrEqual(DAILY_MIN_MS_PER_MOVE);
  });

  it('the move gate takes one slot per gap and ready() does not take it', () => {
    const gate = createDailyMoveGate(70);
    expect(gate.take(1000)).toBe(true);
    expect(gate.ready(1050)).toBe(false);
    expect(gate.take(1050)).toBe(false);
    expect(gate.ready(1070)).toBe(true);
    expect(gate.take(1070)).toBe(true);
    gate.reset();
    expect(gate.take(1071)).toBe(true);
  });

  it('a held key at 30 ms repeat records at most one step per gap', () => {
    const gate = createDailyMoveGate();
    let taken = 0;
    for (let t = 0; t <= 1000; t += 30) if (gate.take(t)) taken += 1;
    expect(taken).toBeLessThanOrEqual(Math.floor(1000 / DAILY_MOVE_MIN_GAP_MS) + 1);
  });

  it('swipe: one step per stepPx along the dominant axis, rebased so a long drag keeps stepping', () => {
    const t = createDailySwipeTracker(20);
    t.begin(100, 100);
    expect(t.move(110, 102, true)).toBeNull();
    expect(t.move(122, 102, true)).toBe('R');
    // Anchor moved by one step (to x=120): the next code needs another 20 px.
    expect(t.move(130, 102, true)).toBeNull();
    expect(t.move(141, 102, true)).toBe('R');
    expect(t.move(141, 125, true)).toBe('D');
    expect(t.move(60, 125, true)).toBe('L');
  });

  it('swipe: the dominant axis wins and a vertical drag goes up', () => {
    const t = createDailySwipeTracker(20);
    t.begin(100, 100);
    expect(t.move(110, 70, true)).toBe('U');
  });

  it('swipe: while the pace gate is shut nothing is consumed, the step comes out when it opens', () => {
    const t = createDailySwipeTracker(20);
    t.begin(0, 0);
    expect(t.move(50, 0, false)).toBeNull();
    expect(t.move(50, 0, true)).toBe('R');
  });

  it('swipe: ignored before begin and after end', () => {
    const t = createDailySwipeTracker(20);
    expect(t.move(50, 0, true)).toBeNull();
    t.begin(0, 0);
    expect(t.active()).toBe(true);
    t.end();
    expect(t.active()).toBe(false);
    expect(t.move(50, 0, true)).toBeNull();
  });

  it('the step distance follows the tile size inside a sane band', () => {
    expect(resolveDailySwipeStepPx(8)).toBe(16);
    expect(resolveDailySwipeStepPx(20)).toBe(22);
    expect(resolveDailySwipeStepPx(200)).toBe(34);
  });
});
