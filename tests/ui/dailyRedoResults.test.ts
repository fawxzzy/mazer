import { describe, expect, it } from 'vitest';
import { buildDailyRedoResults } from '../../src/ui/daily/dailyRedoResults';
import { DAILY_REDO_POPUP_GAP_CSS, dailyRedoBoardCap } from '../../src/ui/daily/dailyRedoScreen';
import type { DailyTrySnapshot } from '../../src/legacy-runtime/dailyTrySession';

const snap = (over: Partial<DailyTrySnapshot> = {}): DailyTrySnapshot => ({
  attempt: null, best: { moves: 61, serverMs: 48_250 }, board: null, busy: false, day: '2026-12-28', dayStatus: 'open' as DailyTrySnapshot['dayStatus'],
  last: null, localReason: null, mode: 'server', notice: null, retriesLeft: 3, retryCost: 5, spendable: 40, streak: 0,
  triesUsed: 1, tryNo: 1, tryStatus: 'finished' as DailyTrySnapshot['tryStatus'], ...over
});

describe('daily redo finish popup model', () => {
  it('shows the best time, the place, Share, the paid retry with its cost and Return home', () => {
    const m = buildDailyRedoResults(snap({
      board: { finishers: 12, settled: false, self: { hasUsername: true, rank: 3, rankEligible: true } } as unknown as DailyTrySnapshot['board']
    }));
    expect(m.time).toMatch(/48\.2|48\.3/);
    expect(m.place).toMatch(/3/);
    expect(m.share).toBe(true);
    expect(m.retry).toEqual({ disabled: false, glyph: 'PAY 5 TO TRY AGAIN', label: 'Pay 5 to try again' });
    expect(m.home).toBe('Return home');
  });
  it('a finish that did not count says so and keeps the retry', () => {
    const m = buildDailyRedoResults(snap({ best: null, last: { status: 'rejected' } as unknown as DailyTrySnapshot['last'] }));
    expect(m.headline).toBe('This try ended without a finish');
    expect(m.time).toBeNull();
    expect(m.share).toBe(false);
  });
  it('a slower retry keeps the best and names this try', () => {
    const m = buildDailyRedoResults(snap({ last: { coinsFinish: 0, coinsStreak: 0, improved: false, moves: 70, serverMs: 60_000, status: 'finished', tryNo: 2 } as unknown as DailyTrySnapshot['last'], triesUsed: 2, tryNo: 2 }));
    expect(m.headline).toBe('Your best try still counts');
    expect(m.thisTry).toMatch(/^This try: 1:00|^This try: 60/);
  });
  it('all tries used: the retry button is off and says why', () => {
    expect(buildDailyRedoResults(snap({ retriesLeft: 0, triesUsed: 4, tryNo: 4 })).retry).toEqual({ disabled: true, glyph: 'NO TRIES LEFT TODAY', label: 'No tries left today' });
  });
  it('coins earned on the finish show once', () => {
    const m = buildDailyRedoResults(snap({ last: { coinsFinish: 3, coinsStreak: 3, improved: true, moves: 61, serverMs: 48_250, status: 'finished', tryNo: 1 } as unknown as DailyTrySnapshot['last'] }));
    expect(m.coins).toBe('+6 coins');
  });
});

describe('daily redo finish popup never covers the frozen board (iPhone SE, 2026-12-28)', () => {
  const rect = (top: number, height: number) => ({ getBoundingClientRect: () => ({ bottom: top + height, height, left: 8, right: 367, top, width: 359, x: 8, y: top }) });
  it('caps the board side to the space from its top to the popup top, less the gap', () => {
    const canvas = rect(84, 359);
    const board = { querySelector: () => canvas } as unknown as HTMLElement;
    const popup = rect(330, 325) as unknown as HTMLElement;
    expect(dailyRedoBoardCap(board, popup)).toBe(330 - DAILY_REDO_POPUP_GAP_CSS - 84);
  });
  it('is null while the board has no canvas', () => {
    expect(dailyRedoBoardCap({ querySelector: () => null } as unknown as HTMLElement, rect(330, 325) as unknown as HTMLElement)).toBeNull();
  });
});
