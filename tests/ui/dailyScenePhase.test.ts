import { describe, expect, it } from 'vitest';
import type { DailyTrySnapshot } from '../../src/legacy-runtime/dailyTrySession';
import { dailyPlayKey, resolveDailyScenePhase } from '../../src/ui/daily/dailyScenePhase';

// The daily scene's state machine (lane DAILY-SCENE 2026-12-24): every phase and every edge of
// loading -> enter -> playing -> sending -> results -> playing, plus resend, timed-out and unavailable.
const snap = (patch: Partial<DailyTrySnapshot> = {}): DailyTrySnapshot => ({
  attempt: null, best: null, board: null, busy: false, day: '2026-12-24', dayStatus: 'none', last: null, localReason: null,
  mode: 'server', notice: null, retriesLeft: 3, retryCost: 5, spendable: 40, streak: 0, triesUsed: 0, tryNo: null, tryStatus: null,
  ...patch
});
const attempt = (tryNo = 1, salt = '') => ({
  day: '2026-12-24', deadlineMs: 600_000, retriesLeft: 3, retryCost: 5, salt, serverNowMs: 0, startedAtMs: 0, triesUsed: tryNo, tryNo, tryStatus: 'started' as const
});
const RUNNING = snap({ attempt: attempt(), triesUsed: 1, tryNo: 1, tryStatus: 'started' });
const ENDED = snap({ best: { moves: 61, serverMs: 52_300 }, dayStatus: 'finished', triesUsed: 1, tryNo: 1, tryStatus: 'finished' });
const phase = (snapshot: DailyTrySnapshot, remainingMs: number | null = null, localFinished = false) => (
  resolveDailyScenePhase({ localFinished, remainingMs, snapshot })
);

describe('daily scene phase', () => {
  it('loading while the session reads the day', () => {
    expect(phase(snap({ mode: 'loading' }))).toBe('loading');
  });

  it('unavailable when the session fell back to local (guest or server not ready), never the sample screen', () => {
    expect(phase(snap({ localReason: 'guest', mode: 'local' }))).toBe('unavailable');
  });

  it('enter before the free try, playing once the try runs', () => {
    expect(phase(snap())).toBe('enter');
    expect(phase(RUNNING, 500_000)).toBe('playing');
  });

  it('a started try with no clock reading yet still plays', () => {
    expect(phase(RUNNING, null)).toBe('playing');
  });

  it('the finish goes out: sending while busy, then results when the answer clears the attempt', () => {
    expect(phase({ ...RUNNING, busy: true }, 400_000, true)).toBe('sending');
    expect(phase({ ...ENDED, last: null }, null, true)).toBe('results');
  });

  it('resend when the finish did not go through and the try still runs', () => {
    expect(phase({ ...RUNNING, notice: { kind: 'network', spendable: null } }, 400_000, true)).toBe('resend');
    expect(phase({ ...RUNNING, notice: { kind: 'kept', spendable: null } }, 400_000, true)).toBe('resend');
  });

  it('timed-out when the server clock ran out, unless the finish is already in flight', () => {
    expect(phase(RUNNING, 0)).toBe('timed-out');
    expect(phase(RUNNING, 0, true)).toBe('timed-out');
    expect(phase({ ...RUNNING, busy: true }, 0, true)).toBe('sending');
  });

  it('results after an ended try; Try Again (a new running try) is playing again', () => {
    expect(phase(ENDED)).toBe('results');
    expect(phase(snap({ attempt: attempt(2), triesUsed: 2, tryNo: 2, tryStatus: 'started' }), 590_000)).toBe('playing');
  });

  it('a busy session without a local finish keeps playing (an Enter or Try Again call is not a finish)', () => {
    expect(phase({ ...RUNNING, busy: true }, 400_000, false)).toBe('playing');
  });
});

describe('daily play key', () => {
  it('is null when no try runs and changes with day, try number or salt', () => {
    expect(dailyPlayKey(snap())).toBeNull();
    const base = dailyPlayKey(RUNNING);
    expect(base).toBe('2026-12-24:1:');
    expect(dailyPlayKey(snap({ attempt: attempt(2) }))).not.toBe(base);
    expect(dailyPlayKey(snap({ attempt: attempt(1, 'ab12') }))).not.toBe(base);
    expect(dailyPlayKey({ ...RUNNING, busy: true, notice: { kind: 'network', spendable: null } })).toBe(base);
  });
});
