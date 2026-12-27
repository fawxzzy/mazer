import { describe, expect, it } from 'vitest';
import { buildDailyMaze, solveDailyMaze } from '../../src/legacy-runtime/dailyMazeCore';
import type { DailyTrySnapshot } from '../../src/legacy-runtime/dailyTrySession';
import { buildDailyResultShareCard, buildDailyResultShareText, withAccountLoginStreak } from '../../src/ui/daily/dailyResultShare';

// The server screen's share card: the best finish with the player's own rank; the route grid only when the played route IS the best.
const maze = buildDailyMaze('2026-12-20', '');
const moves = solveDailyMaze(maze) as string;
const lastOutcome = (patch: Record<string, unknown> = {}) => ({
  bestMoves: moves.length, bestServerMs: 52_300, bestTryNo: 1, coinsFinish: 10, coinsStreak: 0, dayStatus: 'finished', improved: true,
  moves: moves.length, rankEligible: true, rejectReason: null, serverMs: 52_300, status: 'finished', streak: 3, tryNo: 1, ...patch
});
const snap = (patch: Partial<DailyTrySnapshot> = {}): DailyTrySnapshot => ({
  attempt: null, best: { moves: moves.length, serverMs: 52_300 },
  board: { day: '2026-12-20', finishers: 1310, self: { moves: moves.length, rank: 7, rankEligible: true, serverMs: 52_300 }, settled: false },
  busy: false, day: '2026-12-20', dayStatus: 'finished', last: lastOutcome() as never, localReason: null, mode: 'server', notice: null,
  retriesLeft: 3, retryCost: 5, spendable: 40, streak: 3, triesUsed: 1, tryNo: 1, tryStatus: 'finished', ...patch
});

describe('daily result share', () => {
  it('the played route is the best: the text carries the grid and the rank', () => {
    const text = buildDailyResultShareText(snap(), { maze, moves, tryNo: 1 })!;
    expect(text).toContain('Mazer Daily 2026-12-20');
    expect(text).toContain('#7');
    expect(text).toContain('3-day streak');
    expect(text.split('\n').length).toBeGreaterThan(4);
  });
  it('a try that did not beat the best never shows its route as the best (no grid)', () => {
    const s = snap({ last: lastOutcome({ bestTryNo: 1, improved: false, tryNo: 2 }) as never });
    const text = buildDailyResultShareText(s, { maze, moves, tryNo: 2 })!;
    expect(text.split('\n')).toHaveLength(3);
    expect(text).not.toMatch(/[🟩⬛]/u);
  });
  it('after a reload (no played route) the text is the head and the stats, never a made-up grid', () => {
    const text = buildDailyResultShareText(snap({ last: null }), null)!;
    expect(text).toMatch(/^Mazer Daily 2026-12-20\n/);
    expect(text).toContain('#7');
    expect(text).not.toMatch(/[🟩⬛🟨]/u);
  });
  it('the card is the shared Place ring card: gold in the top 100, field = finishers, streak row from the server streak', () => {
    const card = buildDailyResultShareCard(snap(), { maze, moves, tryNo: 1 })!;
    expect(card).toMatchObject({ gold: true, ringBig: '#7', title: 'Daily maze' });
    expect(card.ringSmall).toBe('of 1,310');
    expect(card.dots).toEqual({ label: '3-day streak', lit: 3, total: 7 });
  });
  it('outside the top 100 the ring reads Top N% and the rank below it; ties keep the rank the server sent', () => {
    const s = snap({ board: { day: '2026-12-20', finishers: 1310, self: { moves: 60, rank: 412, rankEligible: true, serverMs: 52_300 }, settled: false } });
    const card = buildDailyResultShareCard(s, null)!;
    expect(card).toMatchObject({ gold: false, ringBig: 'Top 32%', ringSmall: '#412' });
  });
  it('nothing to share without a best, a day, or an own rank', () => {
    expect(buildDailyResultShareCard(snap({ best: null }), null)).toBeNull();
    expect(buildDailyResultShareCard(snap({ board: null }), null)).toBeNull();
    expect(buildDailyResultShareCard(snap({ board: { day: '2026-12-20', finishers: 5, self: null, settled: false } }), null)).toBeNull();
    expect(buildDailyResultShareText(snap({ day: null }), null)).toBeNull();
  });
  it('no streak known (0) means no streak row on the card', () => {
    expect(buildDailyResultShareCard(snap({ streak: 0 }), null)!.dots).toBeNull();
  });
  it('the streak shown is the account LOGIN streak (the badge number), never the Daily finishes count (Zac 2026-12-27)', () => {
    // The Daily server says 3 back-to-back finishes; the account has signed in 9 days in a row: the card says 9.
    const login = withAccountLoginStreak(snap({ streak: 3 }), 9);
    expect(buildDailyResultShareCard(login, null)!.dots).toEqual({ label: '9-day streak', lit: 7, total: 7 });
    expect(buildDailyResultShareText(login, null)).toContain('9-day streak');
    expect(buildDailyResultShareText(login, null)).not.toContain('3-day streak');
    // A signed-in day 1 is a real streak of 1 (a row on the card); no answer yet (null) is no row, never a fake 0.
    expect(withAccountLoginStreak(snap(), 1).streak).toBe(1);
    expect(withAccountLoginStreak(snap(), 2.7).streak).toBe(2);
    expect(withAccountLoginStreak(snap({ streak: 3 }), null).streak).toBe(0);
    expect(buildDailyResultShareCard(withAccountLoginStreak(snap({ streak: 3 }), null), null)!.dots).toBeNull();
  });
});
