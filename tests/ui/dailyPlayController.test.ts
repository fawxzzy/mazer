import { describe, expect, it, vi } from 'vitest';
import { buildDailyMaze, replayDailyMoves, solveDailyMaze } from '../../src/legacy-runtime/dailyMazeCore';
import { createDailyPlayState } from '../../src/legacy-runtime/dailyPlayState';
import { createDailyPlayController, type DailyPlayPainter } from '../../src/ui/daily/dailyPlayController';
import { DAILY_MOVE_MIN_GAP_MS } from '../../src/ui/daily/dailyPlayInput';
import type { DailyBoardFrame } from '../../src/ui/daily/dailyPlayBoard';

// The daily play controller: move requests become recorded steps (pace gate, walls, finish hand-off). No DOM, no canvas:
// the painter is a recorder and the clock is a variable. The scene state machine itself is tests/ui/dailyScenePhase.test.ts.
const maze = buildDailyMaze('2026-12-24', '');
const route = solveDailyMaze(maze) as string;

const setup = () => {
  let clock = 1_000;
  const frames: DailyBoardFrame[] = [];
  const painter: DailyPlayPainter = { draw: (f) => { frames.push(f); } };
  const onFinish = vi.fn();
  const onChange = vi.fn();
  const controller = createDailyPlayController({ maze, now: () => clock, onChange, onFinish, painter });
  return { advance: (ms: number) => { clock += ms; }, controller, frames, onChange, onFinish };
};

/** Plays the whole route with a legal pace (one step per gap). */
const playAll = (s: ReturnType<typeof setup>, code = route): void => {
  for (const c of code) {
    s.advance(DAILY_MOVE_MIN_GAP_MS);
    s.controller.press(c);
  }
};

describe('dailyPlayController', () => {
  it('the solver route finishes once and hands the exact move list to onFinish', () => {
    const s = setup();
    playAll(s);
    expect(s.controller.finished()).toBe(true);
    expect(s.onFinish).toHaveBeenCalledTimes(1);
    const [moves, clientMs] = s.onFinish.mock.calls[0] as [string, number];
    expect(moves).toBe(route);
    expect(clientMs).toBe(route.length * DAILY_MOVE_MIN_GAP_MS);
    // What the server replays is the same list.
    expect(replayDailyMoves(maze, moves).ok).toBe(true);
  });

  it('a step inside the pace gap is refused and not recorded (no faster than the server accepts)', () => {
    const s = setup();
    s.advance(DAILY_MOVE_MIN_GAP_MS);
    const first = route[0] as string;
    expect(s.controller.press(first)).toBe(true);
    s.advance(DAILY_MOVE_MIN_GAP_MS - 1);
    expect(s.controller.canStep()).toBe(false);
    expect(s.controller.press(route[1] as string)).toBe(false);
    expect(s.controller.snapshot().moves).toBe(first);
    s.advance(1);
    expect(s.controller.canStep()).toBe(true);
    expect(s.controller.press(route[1] as string)).toBe(true);
    expect(s.controller.snapshot().moves).toBe(route.slice(0, 2));
  });

  it('a wall bump records nothing and does not use up the pace slot of the last real step', () => {
    const s = setup();
    s.advance(DAILY_MOVE_MIN_GAP_MS);
    s.controller.press(route[0] as string);
    const after = s.controller.snapshot();
    // A code that is a wall from here (found on a probe state, so the controller under test is not touched).
    const wall = (['U', 'D', 'L', 'R'] as const).find((c) => {
      const probe = createDailyPlayState(maze);
      for (const m of after.moves) probe.step(m);
      return probe.step(c).kind === 'blocked';
    });
    expect(wall).toBeDefined();
    s.advance(DAILY_MOVE_MIN_GAP_MS);
    expect(s.controller.press(wall as string)).toBe(false);
    expect(s.controller.snapshot().moves).toBe(after.moves);
    // The next real step is still allowed at once (the bump took no slot).
    expect(s.controller.press(route[1] as string)).toBe(true);
  });

  it('unknown codes are ignored; a locked controller takes no steps; unlocking resumes', () => {
    const s = setup();
    s.advance(DAILY_MOVE_MIN_GAP_MS);
    expect(s.controller.press('X')).toBe(false);
    s.controller.setLocked(true);
    expect(s.controller.isLocked()).toBe(true);
    expect(s.controller.press(route[0] as string)).toBe(false);
    expect(s.controller.snapshot().moveCount).toBe(0);
    s.controller.setLocked(false);
    expect(s.controller.press(route[0] as string)).toBe(true);
  });

  it('after the finish no step is taken, and resend repeats the same hand-off (same moves, same time)', () => {
    const s = setup();
    playAll(s);
    expect(s.controller.press('U')).toBe(false);
    s.advance(5_000);
    expect(s.controller.resend()).toBe(true);
    expect(s.onFinish).toHaveBeenCalledTimes(2);
    expect(s.onFinish.mock.calls[1]).toEqual(s.onFinish.mock.calls[0]);
  });

  it('resend before a finish does nothing', () => {
    const s = setup();
    expect(s.controller.resend()).toBe(false);
    expect(s.onFinish).not.toHaveBeenCalled();
  });

  it('every recorded step draws the new position; onChange carries the step result (key, switch, wrap)', () => {
    const s = setup();
    playAll(s);
    const steps = s.onChange.mock.calls.map((c) => c[1]).filter((r) => r && r.kind === 'moved');
    expect(steps).toHaveLength(route.length);
    expect(steps.some((r) => r.tookKey !== null)).toBe(maze.keys.length > 0);
    expect(steps.filter((r) => r.litSwitch !== null)).toHaveLength(maze.switches.length);
    expect(steps.at(-1)).toMatchObject({ finished: true });
    const last = s.frames.at(-1)!;
    expect(last.player).toEqual({ x: maze.goal.x, y: maze.goal.y });
    expect(last.play.lit.every(Boolean)).toBe(true);
    expect(last.play.held.every(Boolean)).toBe(true);
  });

  it('destroy stops everything', () => {
    const s = setup();
    s.controller.destroy();
    s.advance(DAILY_MOVE_MIN_GAP_MS);
    expect(s.controller.press(route[0] as string)).toBe(false);
    expect(s.controller.canStep()).toBe(false);
  });

  it('with a frame scheduler the glide runs frame by frame and ends on the tile', () => {
    let clock = 1_000;
    const frames: DailyBoardFrame[] = [];
    const queue: Array<() => void> = [];
    const controller = createDailyPlayController({
      cancelFrame: () => undefined,
      maze,
      now: () => clock,
      onFinish: vi.fn(),
      painter: { draw: (f) => { frames.push(f); } },
      requestFrame: (run) => { queue.push(run); return queue.length; }
    });
    clock += DAILY_MOVE_MIN_GAP_MS;
    controller.press(route[0] as string);
    const start = maze.start;
    expect(frames[0]!.player).toEqual({ x: start.x, y: start.y });
    clock += 30;
    queue.shift()!();
    const mid = frames.at(-1)!.player;
    expect(mid.x !== start.x || mid.y !== start.y).toBe(true);
    clock += 100;
    queue.shift()!();
    const snap = controller.snapshot();
    expect(frames.at(-1)!.player).toEqual({ x: snap.x, y: snap.y });
    expect(queue).toHaveLength(0);
  });
});
