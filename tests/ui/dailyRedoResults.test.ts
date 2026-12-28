import { describe, expect, it } from 'vitest';
import { buildDailyRedoResults } from '../../src/ui/daily/dailyRedoResults';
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
