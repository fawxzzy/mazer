import { describe, expect, it } from 'vitest';
import { buildDailyMaze, replayDailyMoves } from '../../src/legacy-runtime/dailyMazeCore';
import {
  buildDailyLabModel,
  dailyBestMoves,
  dailyDetourMoves,
  dailyShortestMoves,
  DAILY_LAB_OUT_EXTRA_STEPS,
  ordinal
} from '../../src/ui/daily/dailyLabModel';

// MAZER-CHAL-001 PR 3: the lab's sample runs must be real runs on today's maze, so the done images draw routes that
// really fit the board (a route through a wall would show Zac a picture the real game can never produce).
const DAYS = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'];

describe('daily lab sample runs', () => {
  for (const day of DAYS) {
    const maze = buildDailyMaze(day);
    it(`replays every sample route on ${day} (${maze.size}x${maze.size}, ${maze.switches.length} Switch, ${maze.keys.length} key)`, () => {
      // Rules v2: there is no plain route; the shortest finish is the par route through the Switch wraps.
      const best = dailyBestMoves(maze);
      expect(dailyShortestMoves(maze)).toBe(best);
      const bestReplay = replayDailyMoves(maze, best);
      expect(bestReplay).toMatchObject({ ok: true, switchLit: true });
      expect(best.length).toBe(maze.parMoves);

      const slow = dailyDetourMoves(maze, DAILY_LAB_OUT_EXTRA_STEPS);
      expect(replayDailyMoves(maze, slow)).toMatchObject({ ok: true, switchLit: true });
      expect(slow.length).toBeGreaterThan(best.length);
      expect(slow.length).toBeLessThanOrEqual(best.length + DAILY_LAB_OUT_EXTRA_STEPS + 2);
    });
  }
});

describe('daily lab model', () => {
  const nowMs = Date.UTC(2026, 11, 18, 15, 0, 0);

  it('7th: in the top 100, the par route', () => {
    const m = buildDailyLabModel({ nowMs, streak: 3, view: 'top' });
    expect(m.result).toMatchObject({ field: 1_310, place: 7, rank: 7 });
    expect(m.result!.moves).toBe(m.result!.routeMoves!.length);
    expect(m.result!.moves).toBe(m.result!.maze!.parMoves);
    expect(m.placeRing).toBe(true);
    expect(m.streak).toBe(3);
  });

  it('412th: outside the top 100 (no place line number), a slower real route', () => {
    const m = buildDailyLabModel({ nowMs, streak: 0, view: 'out' });
    expect(m.result).toMatchObject({ place: null, rank: 412 });
    expect(m.result!.ownPlaceLabel).toContain('412th');
    expect(m.result!.moves).toBe(m.result!.routeMoves!.length);
    expect(m.result!.moves).toBeGreaterThan(m.result!.maze!.parMoves);
    // Regression: a finished day counts, so "no streak" on a results screen is a first day, never 0.
    expect(m.streak).toBe(1);
  });

  it('an unknown account streak stays unknown (no made-up number, no streak row)', () => {
    expect(buildDailyLabModel({ nowMs, streak: null, view: 'top' }).streak).toBeNull();
    expect(buildDailyLabModel({ nowMs, streak: 0, view: 'top' }).streak).toBe(1);
  });

  it('the screen model is results only: no board, no start view, no own-size switch', () => {
    const m = buildDailyLabModel({ nowMs, streak: 3, view: 'top' }) as unknown as Record<string, unknown>;
    for (const key of ['board', 'view', 'size', 'hasSwitch', 'resetsInMs']) expect(m[key]).toBeUndefined();
  });

  it('ordinal handles the teens', () => {
    expect([1, 2, 3, 4, 7, 11, 12, 13, 21, 22, 23, 111, 112, 412].map(ordinal)).toEqual(
      ['1st', '2nd', '3rd', '4th', '7th', '11th', '12th', '13th', '21st', '22nd', '23rd', '111th', '112th', '412th']
    );
  });
});
