import { describe, expect, it } from 'vitest';
import {
  classifyDailyRpcError,
  DAILY_MISSING_CLIENT,
  newDailyRequestId,
  parseDailyBoardSummary,
  parseDailyRetryAnswer,
  parseDailyStartAnswer,
  parseDailyStateAnswer,
  parseDailySubmitAnswer
} from '../../src/legacy-runtime/dailyServerClient';

// Lane DAILY-CLIENT (2026-12-20): the answer parsers of the daily server contract (README "Client contract"). A parser
// returns null for any answer without the contract's shape, so a half-read answer never reaches the screen.
const SALT = 'a'.repeat(32);
const TRY = {
  day: '2026-12-20', deadline: '2026-12-20T12:10:00.000Z', retriesLeft: 3, retryCost: 5, salt: SALT,
  serverNow: '2026-12-20T12:00:00.000Z', startedAt: '2026-12-20T12:00:00.000Z', triesUsed: 1, tryNo: 1, tryStatus: 'started'
};
const STATE = {
  retriesLeft: 3, retryCost: 5, serverNow: '2026-12-20T12:00:00.000Z', spendable: 40, streak: 2, today: '2026-12-20',
  todayStatus: 'none', triesUsed: 0
};

describe('daily server client: error classes', () => {
  it('a missing function or client falls back, an account mismatch stops, the rest is network', () => {
    expect(classifyDailyRpcError({ code: 'PGRST202', message: 'x' })).toBe('unavailable');
    expect(classifyDailyRpcError({ code: '42883', message: 'x' })).toBe('unavailable');
    expect(classifyDailyRpcError({ code: DAILY_MISSING_CLIENT, message: 'x' })).toBe('unavailable');
    expect(classifyDailyRpcError({ code: '28000', message: 'x' })).toBe('account');
    expect(classifyDailyRpcError({ code: '22023', message: 'x' })).toBe('payload');
    expect(classifyDailyRpcError({ message: 'Failed to fetch' })).toBe('network');
    expect(classifyDailyRpcError({ code: '57014', message: 'timeout' })).toBe('network');
  });
});

describe('daily server client: parsers', () => {
  it('start: a running try, the two refusals, and nothing else', () => {
    const ok = parseDailyStartAnswer({ ...TRY, firstTry: true, ok: true, status: 'started' });
    expect(ok).toMatchObject({ firstTry: true, ok: true, attempt: { salt: SALT, tryNo: 1, deadlineMs: Date.parse(TRY.deadline) } });
    expect(parseDailyStartAnswer({ ok: false, reason: 'wrong-day', today: '2026-12-21' })).toEqual({ ok: false, reason: 'wrong-day', today: '2026-12-21' });
    expect(parseDailyStartAnswer({ ok: false, reason: 'retry-cap' })).toBeNull();
    expect(parseDailyStartAnswer({ ...TRY, ok: true, salt: 'short', status: 'started' })).toBeNull();
    expect(parseDailyStartAnswer(null)).toBeNull();
  });

  it('retry: the new try with the server balance, or a known refusal', () => {
    const ok = parseDailyRetryAnswer({ ...TRY, ok: true, replayed: false, spendable: 35, spent: 5, triesUsed: 2, tryNo: 2 });
    expect(ok).toMatchObject({ ok: true, replayed: false, spendable: 35, spent: 5, attempt: { tryNo: 2 } });
    expect(parseDailyRetryAnswer({ ok: false, reason: 'not-enough-coins', retryCost: 5, spendable: 3 }))
      .toEqual({ ok: false, reason: 'not-enough-coins', retriesLeft: null, retryCost: 5, spendable: 3 });
    expect(parseDailyRetryAnswer({ ok: false, reason: 'free-coins' })).toBeNull();
    expect(parseDailyRetryAnswer({ ...TRY, ok: true, spent: 5 })).toBeNull();
  });

  it('state: every required field, or null', () => {
    expect(parseDailyStateAnswer(STATE)).toMatchObject({ spendable: 40, today: '2026-12-20', todayStatus: 'none', todayTryNo: null });
    expect(parseDailyStateAnswer({ ...STATE, spendable: -1 })).toBeNull();
    expect(parseDailyStateAnswer({ ...STATE, todayStatus: 'won' })).toBeNull();
    expect(parseDailyStateAnswer({ ...STATE, serverNow: 'later' })).toBeNull();
  });

  it('state: the optional nextTry (salt early) is read when valid and is null otherwise, never failing the state', () => {
    expect(parseDailyStateAnswer(STATE)?.upcoming).toBeNull();
    expect(parseDailyStateAnswer({ ...STATE, nextTry: { salt: SALT, tryNo: 2 } })?.upcoming).toEqual({ salt: SALT, tryNo: 2 });
    expect(parseDailyStateAnswer({ ...STATE, nextTry: { salt: 'short', tryNo: 2 } })).toMatchObject({ today: '2026-12-20', upcoming: null });
    expect(parseDailyStateAnswer({ ...STATE, nextTry: { salt: SALT, tryNo: 0 } })?.upcoming).toBeNull();
    expect(parseDailyStateAnswer({ ...STATE, nextTry: 'soon' })?.upcoming).toBeNull();
  });

  it('submit: 200 recorded, 422 kept, 409 stale, then the failure classes by status', () => {
    const recorded = parseDailySubmitAnswer({ data: { coinsFinish: 10, dayStatus: 'finished', improved: true, ok: true, serverMs: 40_000, status: 'finished', tryNo: 1 }, status: 200 });
    expect(recorded).toMatchObject({ kind: 'recorded', outcome: { coinsFinish: 10, coinsStreak: 0, improved: true, serverMs: 40_000 } });
    expect(parseDailySubmitAnswer({ data: { ok: false, reason: 'empty', tryKept: true }, status: 422 })).toEqual({ kind: 'kept', reason: 'empty' });
    expect(parseDailySubmitAnswer({ data: { ok: false, reason: 'stale-try', tryNo: 2 }, status: 409 })).toEqual({ kind: 'stale', reason: 'stale-try' });
    expect(parseDailySubmitAnswer({ data: { ok: false, reason: 'auth' }, status: 401 })).toEqual({ failure: 'account', kind: 'failed' });
    expect(parseDailySubmitAnswer({ data: null, status: 404 })).toEqual({ failure: 'unavailable', kind: 'failed' });
    expect(parseDailySubmitAnswer({ data: { ok: false, reason: 'bad-body' }, status: 400 })).toEqual({ failure: 'payload', kind: 'failed' });
    expect(parseDailySubmitAnswer({ data: { ok: false, reason: 'too-large' }, status: 413 })).toEqual({ failure: 'payload', kind: 'failed' });
    expect(parseDailySubmitAnswer({ data: { ok: false, reason: 'record' }, status: 502 })).toEqual({ failure: 'network', kind: 'failed' });
    expect(parseDailySubmitAnswer({ data: null, status: null })).toEqual({ failure: 'network', kind: 'failed' });
    // A 200 without the outcome shape is never shown as a finish.
    expect(parseDailySubmitAnswer({ data: { ok: true }, status: 200 })).toEqual({ failure: 'network', kind: 'failed' });
  });

  it('board summary: the day, the finisher count and the own row', () => {
    expect(parseDailyBoardSummary({ day: '2026-12-20', finishers: 11, self: { rank: 3, rankEligible: true, serverMs: 40_000 }, settled: false }))
      .toEqual({ day: '2026-12-20', finishers: 11, self: { hasUsername: false, moves: null, rank: 3, rankEligible: true, serverMs: 40_000 }, settled: false });
    // The account's username flag is kept (live audit 2026-12-26): the result card says why an unplaced finish is not listed.
    expect(parseDailyBoardSummary({ day: '2026-12-20', finishers: 11, self: { hasUsername: true, rank: null, rankEligible: false, serverMs: 40_000 } })?.self)
      .toMatchObject({ hasUsername: true, rank: null, rankEligible: false });
    expect(parseDailyBoardSummary({ day: '2026-12-20', finishers: 11, self: { hasUsername: 'yes', rank: null } })?.self?.hasUsername).toBe(false);
    expect(parseDailyBoardSummary({ day: '2026-12-20', finishers: 11, self: null })).toMatchObject({ self: null, settled: false });
    expect(parseDailyBoardSummary({ day: 'today', finishers: 1 })).toBeNull();
  });

  it('request ids are uuid-shaped and new each time', () => {
    const a = newDailyRequestId();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(newDailyRequestId()).not.toBe(a);
  });
});
