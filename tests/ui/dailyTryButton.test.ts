import { describe, expect, it } from 'vitest';
import type { DailyTrySnapshot } from '../../src/legacy-runtime/dailyTrySession';
import { resolveDailyTryButton } from '../../src/ui/daily/dailyTryButton';
import { DAILY_ALREADY_BEST_LINE, DAILY_CAP_LINE, dailyNotEnoughLine } from '../../src/ui/daily/dailyTryCopy';

// Lane DAILY-CLIENT (2026-12-20): "Enter" first, then "Try Again -5". Off with a calm line when coins are short or the
// tries are used up; ON with a note when the player's best is already 1st (a paid try stays the player's call).
const snap = (patch: Partial<DailyTrySnapshot> = {}): DailyTrySnapshot => ({
  attempt: null, best: null, board: null, busy: false, day: '2026-12-20', dayStatus: 'none', last: null, localReason: null,
  mode: 'server', notice: null, retriesLeft: 3, retryCost: 5, spendable: 40, streak: 0, triesUsed: 0, tryNo: null, tryStatus: null,
  ...patch
});
const ended = (patch: Partial<DailyTrySnapshot> = {}): DailyTrySnapshot => snap({ dayStatus: 'finished', triesUsed: 1, tryNo: 1, tryStatus: 'finished', ...patch });

describe('daily try button', () => {
  it('before the first try: Enter, free, no cost tag', () => {
    expect(resolveDailyTryButton(snap())).toMatchObject({ costTag: null, disabled: false, kind: 'enter', label: 'Enter', note: null });
  });

  it('after a try: Try Again with -5 and an aria label that says the cost', () => {
    expect(resolveDailyTryButton(ended())).toMatchObject({ ariaLabel: 'Try Again for 5 coins', costTag: '-5', disabled: false, kind: 'try-again', label: 'Try Again', reason: null });
  });

  it('not enough coins: off, the line says the cost and the server balance', () => {
    expect(resolveDailyTryButton(ended({ spendable: 3 }))).toMatchObject({ disabled: true, note: dailyNotEnoughLine(3), reason: 'not-enough-coins' });
    expect(dailyNotEnoughLine(3)).toBe('Try Again costs 5 coins. You have 3 coins.');
  });

  it('cap reached: off with the cap line', () => {
    expect(resolveDailyTryButton(ended({ retriesLeft: 0, triesUsed: 4, tryNo: 4 }))).toMatchObject({ disabled: true, note: DAILY_CAP_LINE, reason: 'cap' });
  });

  it('already 1st: stays on, with the note', () => {
    const board = { day: '2026-12-20', finishers: 9, self: { moves: 50, rank: 1, rankEligible: true, serverMs: 20_000 }, settled: false };
    expect(resolveDailyTryButton(ended({ board }))).toMatchObject({ disabled: false, note: DAILY_ALREADY_BEST_LINE, reason: 'already-best' });
  });

  it('no button while a try runs, while loading, or in the local fallback; busy disables it', () => {
    const attempt = { day: '2026-12-20', deadlineMs: 1, retriesLeft: 3, retryCost: 5, salt: '', serverNowMs: 0, startedAtMs: 0, triesUsed: 1, tryNo: 1, tryStatus: 'started' as const };
    expect(resolveDailyTryButton(snap({ attempt, tryNo: 1, tryStatus: 'started', triesUsed: 1 })).kind).toBe('none');
    expect(resolveDailyTryButton(snap({ mode: 'loading' })).kind).toBe('none');
    expect(resolveDailyTryButton(snap({ mode: 'local' })).kind).toBe('none');
    expect(resolveDailyTryButton(ended({ busy: true })).disabled).toBe(true);
  });
});
