import { describe, expect, it } from 'vitest';
import {
  DAILY_REDO_BUILD_DEFAULT,
  DAILY_REDO_PAY_LABEL,
  DAILY_REDO_STORAGE_KEY,
  DAILY_SIZE_PREVIEW_DATES,
  resolveDailyRedoEnterAction,
  resolveDailyRedoFlag,
  resolveDailyRedoPlayAction,
  keepDailyRedoSnapshot,
  resolveDailySizePreviewDay
} from '../../src/legacy-runtime/dailyRedo';
import { buildDailyRedoCardStats } from '../../src/legacy-runtime/legacyDailyCard';
import { buildDailyMaze, dailySizeForDate } from '../../src/legacy-runtime/dailyMazeCore';
import { DAILY_RETRY_COST_COINS } from '../../src/legacy-runtime/dailyRetryContract';
import type { DailyTrySnapshot } from '../../src/legacy-runtime/dailyTrySession';

const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, removeItem: (k: string) => void map.delete(k), setItem: (k: string, v: string) => void map.set(k, v), map };
};

const snap = (over: Partial<DailyTrySnapshot> = {}): DailyTrySnapshot => ({
  attempt: null, best: null, board: null, busy: false, day: '2026-12-28', dayStatus: 'open' as DailyTrySnapshot['dayStatus'],
  last: null, localReason: null, mode: 'server', notice: null, retriesLeft: 3, retryCost: 5, spendable: 40, streak: 0,
  triesUsed: 0, tryNo: null, tryStatus: null, ...over
});

describe('daily redo flag (Zac playtest 2026-12-28)', () => {
  it('ships off and changes nothing without the query or the stored switch', () => {
    expect(DAILY_REDO_BUILD_DEFAULT).toBe(false);
    expect(resolveDailyRedoFlag({ search: '' })).toBe(false);
    expect(resolveDailyRedoFlag({ search: '?lab=daily' })).toBe(false);
  });
  it('?dailyRedo=on turns it on and remembers it; ?dailyRedo=off clears it', () => {
    const storage = memory();
    expect(resolveDailyRedoFlag({ search: '?dailyRedo=on', storage })).toBe(true);
    expect(storage.map.get(DAILY_REDO_STORAGE_KEY)).toBe('on');
    expect(resolveDailyRedoFlag({ search: '', storage })).toBe(true);
    expect(resolveDailyRedoFlag({ search: '?dailyRedo=off', storage })).toBe(false);
    expect(storage.map.has(DAILY_REDO_STORAGE_KEY)).toBe(false);
  });
  it('a build default of on is honoured and ?dailyRedo=off still wins for a load', () => {
    expect(resolveDailyRedoFlag({ buildDefault: true, search: '' })).toBe(true);
    expect(resolveDailyRedoFlag({ buildDefault: true, search: '?dailyRedo=off' })).toBe(false);
  });
});

describe('daily redo mode-select card', () => {
  it('drops the size and the streak; keeps only the countdown', () => {
    const stats = buildDailyRedoCardStats({ nowMs: Date.UTC(2026, 11, 28, 14, 0), streak: 7 });
    expect(stats.map((s) => s.label)).toEqual(['New maze in']);
    expect(JSON.stringify(stats)).not.toMatch(/x 15|Streak|days/);
  });
});

describe('daily redo Enter button', () => {
  it('reads "Enter" before the first try and while the state is still loading', () => {
    expect(resolveDailyRedoPlayAction(null)).toEqual({ disabled: false, glyph: 'ENTER', label: 'Enter' });
    expect(resolveDailyRedoPlayAction(snap({ mode: 'loading' }))).toEqual({ disabled: false, glyph: 'ENTER', label: 'Enter' });
    expect(resolveDailyRedoPlayAction(snap())).toEqual({ disabled: false, glyph: 'ENTER', label: 'Enter' });
  });
  it(`reads "Pay ${DAILY_RETRY_COST_COINS} to try again" once today's free run is used`, () => {
    expect(DAILY_REDO_PAY_LABEL).toBe(`Pay ${DAILY_RETRY_COST_COINS} to try again`);
    expect(resolveDailyRedoPlayAction(snap({ triesUsed: 1, tryNo: 1, tryStatus: 'finished' as DailyTrySnapshot['tryStatus'] }))).toEqual({ disabled: false, glyph: 'PAY 5 TO TRY AGAIN', label: 'Pay 5 to try again' });
  });
  it('uses the server cost when it differs from the client copy', () => {
    expect(resolveDailyRedoPlayAction(snap({ retryCost: 7, triesUsed: 1, tryNo: 1 })).label).toBe('Pay 7 to try again');
  });
  it('a running try resumes with Enter; a used-up day or too few coins disables the paid button', () => {
    expect(resolveDailyRedoPlayAction(snap({ attempt: { deadlineMs: 1, day: '2026-12-28', salt: 'ab', tryNo: 1 } as unknown as DailyTrySnapshot['attempt'], triesUsed: 1, tryNo: 1 })).label).toBe('Enter');
    expect(resolveDailyRedoPlayAction(snap({ retriesLeft: 0, triesUsed: 4, tryNo: 4 }))).toEqual({ disabled: true, glyph: 'NO TRIES LEFT TODAY', label: 'No tries left today' });
    expect(resolveDailyRedoPlayAction(snap({ spendable: 2, triesUsed: 1, tryNo: 1 }))).toEqual({ disabled: true, glyph: 'PAY 5 TO TRY AGAIN', label: 'Pay 5 to try again' });
  });
  it('a re-load keeps the last server state, so a used free run never flashes "Enter"', () => {
    const used = snap({ triesUsed: 1, tryNo: 1 });
    const loading = snap({ mode: 'loading', triesUsed: 0 });
    expect(resolveDailyRedoPlayAction(keepDailyRedoSnapshot(used, loading)).label).toBe('Pay 5 to try again');
    expect(keepDailyRedoSnapshot(null, loading)).toBe(loading);
    const fresh = snap({ triesUsed: 0 });
    expect(keepDailyRedoSnapshot(used, fresh)).toBe(fresh);
  });
  it('one tap maps to the right server call', () => {
    expect(resolveDailyRedoEnterAction(snap())).toBe('enter');
    expect(resolveDailyRedoEnterAction(snap({ triesUsed: 1, tryNo: 1 }))).toBe('retry');
    expect(resolveDailyRedoEnterAction(snap({ attempt: { deadlineMs: 1 } as unknown as DailyTrySnapshot['attempt'], triesUsed: 1, tryNo: 1 }))).toBe('resume');
    expect(resolveDailyRedoEnterAction(snap({ mode: 'loading' }))).toBe('wait');
    expect(resolveDailyRedoEnterAction(snap({ mode: 'local' }))).toBe('none');
    expect(resolveDailyRedoEnterAction(snap({ retriesLeft: 0, triesUsed: 4, tryNo: 4 }))).toBe('none');
  });
});

describe('daily size preview (item 7, client + fake server only)', () => {
  it('each candidate size maps to a real weekday of the shipped core, so the preview maze is the real generator', () => {
    for (const [size, day] of Object.entries(DAILY_SIZE_PREVIEW_DATES)) {
      expect(dailySizeForDate(day)).toBe(Number(size));
      expect(buildDailyMaze(day).size).toBe(Number(size));
    }
  });
  it('is read only in a DEV build on the fake server; anything else is null', () => {
    expect(resolveDailySizePreviewDay({ dev: true, search: '?dailyServer=stub&dailySize=21' })).toBe(DAILY_SIZE_PREVIEW_DATES[21]);
    expect(resolveDailySizePreviewDay({ dev: false, search: '?dailyServer=stub&dailySize=21' })).toBeNull();
    expect(resolveDailySizePreviewDay({ dev: true, search: '?dailySize=21' })).toBeNull();
    expect(resolveDailySizePreviewDay({ dev: true, search: '?dailyServer=stub&dailySize=16' })).toBeNull();
  });
});
