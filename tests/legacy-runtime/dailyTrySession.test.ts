import { describe, expect, it, vi } from 'vitest';
import { MAZER_SUBMIT_CONTRACT, mazerMazeFingerprint, type MazerPlayedMaze } from '../../src/legacy-runtime/mazerGeneratorModes';
import { DAILY_MAX_TRIES_PER_DAY, DAILY_RETRY_COST_COINS } from '../../src/legacy-runtime/dailyRetryContract';
import type { DailyServerTransport } from '../../src/legacy-runtime/dailyServerClient';
import { createDailyStubServer, DAILY_STUB_SALT, DAILY_STUB_TRY_MS, DAILY_STUB_USER_ID } from '../../src/legacy-runtime/dailyStubServer';
import { DAILY_STUB_PRESETS, type DailyStubPreset } from '../../src/legacy-runtime/dailyServerFlag';
import { createDailyTrySession } from '../../src/legacy-runtime/dailyTrySession';
import { DAILY_TRY_COPY, DAILY_UNAVAILABLE_COPY, dailyUnavailableKind, dailyUnrankedLine, type DailyUnavailableKind } from '../../src/ui/daily/dailyTryCopy';

// Lane DAILY-CLIENT (2026-12-20): the Enter / Try Again session against the fake server (same answer shapes as the
// README "Client contract"). Pins: Enter is free, Try Again costs the contract price, a request id is reused ONLY after a
// network failure (so one tap never spends twice), refusals are calm notices, guests and a missing function fall back
// to the local lab, the shown balance is always the server's, and the time left runs on the server's clock.
const T0 = Date.parse('2026-12-20T12:00:00.000Z');

const setup = (preset: DailyStubPreset = 'fresh', extra: { guest?: boolean; absent?: boolean; skewMs?: number } = {}) => {
  let clock = T0;
  const stub = createDailyStubServer({ now: () => clock, preset, ...(extra.guest ? { guest: true } : {}), ...(extra.absent ? { absent: true } : {}) });
  const onSpent = vi.fn();
  const onEarned = vi.fn();
  // The device clock may be wrong: the session must use the server's.
  const session = createDailyTrySession({ now: () => clock - (extra.skewMs ?? 0), onEarned, onSpent, transport: stub });
  return { advance: (ms: number) => { clock += ms; }, onEarned, onSpent, session, stub };
};
// The fake server does not replay a route (the real one will, with the Mazer Generator: the SQL proposal); a finish carries
// the maze that was played, as a small fixture here.
const route = (): string => 'RRDD';
const PLAYED: MazerPlayedMaze = { goal: { x: 4, y: 4 }, grid: Array.from({ length: 5 }, () => Array.from({ length: 5 }, () => true)), height: 5, seed: 7, start: { x: 0, y: 0 }, width: 5 };

describe('daily try session (fake server)', () => {
  it('a fresh day: Enter starts the free first try with the server salt and clock', async () => {
    const { session, stub } = setup();
    await session.load();
    expect(session.snapshot()).toMatchObject({ mode: 'server', triesUsed: 0, tryNo: null, spendable: 40, attempt: null });
    await session.enter();
    const s = session.snapshot();
    expect(s.attempt).toMatchObject({ day: '2026-12-20', salt: DAILY_STUB_SALT, tryNo: 1 });
    expect(s.triesUsed).toBe(1);
    expect(s.retriesLeft).toBe(DAILY_MAX_TRIES_PER_DAY - 1);
    expect(stub.spentTotal()).toBe(0);
    expect(session.remainingMs()).toBe(DAILY_STUB_TRY_MS);
  });

  it('salt early: the state announces the next try (free first, then a paid retry); reading it starts and spends nothing', async () => {
    const { session, stub } = setup();
    await session.load();
    expect(session.snapshot().upcoming).toEqual({ salt: DAILY_STUB_SALT, tryNo: 1 });
    expect(session.snapshot()).toMatchObject({ attempt: null, triesUsed: 0 });
    await session.refresh();
    expect(session.snapshot()).toMatchObject({ attempt: null, triesUsed: 0, upcoming: { tryNo: 1 } });
    expect(stub.spentTotal()).toBe(0);
    await session.enter();
    // The announced try is the one Enter then plays: same salt and number.
    expect(session.snapshot().attempt).toMatchObject({ salt: DAILY_STUB_SALT, tryNo: 1 });
    expect(session.snapshot().upcoming).toBeNull();
    await session.submit(route(), 31_000, PLAYED);
    expect(session.snapshot().upcoming).toEqual({ salt: DAILY_STUB_SALT, tryNo: 2 });
    expect(stub.spentTotal()).toBe(0);
    await session.retry();
    expect(session.snapshot().attempt?.tryNo).toBe(2);
  });

  it('salt early: nothing is announced when no retry can be bought (not enough coins)', async () => {
    const { session } = setup('poor');
    await session.load();
    expect(session.snapshot().triesUsed).toBe(1);
    expect(session.snapshot().upcoming).toBeNull();
  });

  it('time left follows the server clock even when the device clock is 10 minutes off', async () => {
    const { advance, session } = setup('fresh', { skewMs: 10 * 60_000 });
    await session.load();
    await session.enter();
    expect(session.remainingMs()).toBe(DAILY_STUB_TRY_MS);
    advance(60_000);
    expect(session.remainingMs()).toBe(DAILY_STUB_TRY_MS - 60_000);
    advance(DAILY_STUB_TRY_MS);
    expect(session.remainingMs()).toBe(0);
  });

  it('a second Enter returns the running try and never resets its clock', async () => {
    const { advance, session } = setup();
    await session.load();
    await session.enter();
    advance(30_000);
    await session.enter();
    expect(session.snapshot().attempt?.tryNo).toBe(1);
    expect(session.remainingMs()).toBe(DAILY_STUB_TRY_MS - 30_000);
  });

  it('a finish records the best try, pays coins once, then reads the board', async () => {
    const { session } = setup();
    await session.load();
    await session.enter();
    await session.submit(route(), 40_000, PLAYED);
    const s = session.snapshot();
    expect(s.attempt).toBeNull();
    expect(s.best?.serverMs).toBe(40_000);
    expect(s.last?.coinsFinish).toBeGreaterThan(0);
    expect(s.spendable).toBe(40 + (s.last!.coinsFinish + s.last!.coinsStreak));
    // 40 s: only Ava (31.2 s) and Kai (38.9 s) are faster on the stub board.
    expect(s.board?.self?.rank).toBe(3);
    expect(s.board?.settled).toBe(false);
  });

  it('Try Again spends the contract price once, pulls the coin sync and starts a new try', async () => {
    const { onSpent, session, stub } = setup('ended');
    await session.load();
    expect(session.snapshot()).toMatchObject({ tryNo: 1, tryStatus: 'finished', spendable: 40 });
    await session.retry();
    const s = session.snapshot();
    expect(s.attempt?.tryNo).toBe(2);
    expect(s.spendable).toBe(40 - DAILY_RETRY_COST_COINS);
    expect(stub.spentTotal()).toBe(DAILY_RETRY_COST_COINS);
    expect(onSpent).toHaveBeenCalledWith(DAILY_STUB_USER_ID);
    expect(new Set(stub.retryIds).size).toBe(1);
  });

  it('a slower retry keeps the best try and pays no second finish reward', async () => {
    const { session } = setup('ended');
    await session.load();
    await session.retry();
    await session.submit(route(), 90_000, PLAYED);
    const s = session.snapshot();
    expect(s.last).toMatchObject({ improved: false, coinsFinish: 0, coinsStreak: 0, serverMs: 90_000 });
    expect(s.best?.serverMs).toBe(52_300);
  });

  // Live 2026-12-26 (QA account, build 6771d056c9d7): a paid retry of a finished day showed "+10 coins" while the balance
  // only fell by 5, because the record answer repeats the DAY's coins on every finish. The stub now answers like the live
  // SQL (day-row coins on every finish), so this pins the session: only the day's first finish shows or pulls coins.
  it('a faster retry of a finished day shows no coins and pulls no coin sync, though the answer repeats the day coins', async () => {
    const { onEarned, session } = setup('ended');
    await session.load();
    const before = session.snapshot().spendable!;
    await session.retry();
    await session.submit(route(), 30_000, PLAYED);
    const s = session.snapshot();
    expect(s.last).toMatchObject({ improved: true, coinsFinish: 0, coinsStreak: 0, serverMs: 30_000 });
    expect(s.spendable).toBe(before - DAILY_RETRY_COST_COINS);
    expect(onEarned).not.toHaveBeenCalled();
  });

  it('the first finish of the day keeps the coins it paid and pulls the coin sync once', async () => {
    const { onEarned, session } = setup();
    await session.load();
    await session.enter();
    await session.submit(route(), 40_000, PLAYED);
    expect(session.snapshot().last!.coinsFinish).toBeGreaterThan(0);
    expect(onEarned).toHaveBeenCalledTimes(1);
  });

  it('a network drop reuses the SAME request id on the next tap, so the retry is bought once', async () => {
    const { session, stub } = setup('ended');
    await session.load();
    stub.dropNext(1);
    await session.retry();
    expect(session.snapshot().notice?.kind).toBe('network');
    const pending = session.pendingRequestId();
    expect(pending).not.toBeNull();
    await session.retry();
    // The dropped call never reached the server; the second tap re-sent the same id.
    expect(stub.retryIds).toEqual([pending]);
    expect(stub.spentTotal()).toBe(DAILY_RETRY_COST_COINS);
    expect(session.pendingRequestId()).toBeNull();
  });

  it('an answered tap never reuses its id: the next tap is a new purchase', async () => {
    const { session, stub } = setup('ended');
    await session.load();
    await session.retry();
    await session.submit(route(), 70_000, PLAYED);
    await session.retry();
    expect(stub.retryIds).toHaveLength(2);
    expect(stub.retryIds[0]).not.toBe(stub.retryIds[1]);
    expect(stub.spentTotal()).toBe(2 * DAILY_RETRY_COST_COINS);
  });

  it('not enough coins: a calm notice with the server balance, nothing spent', async () => {
    const { session, stub } = setup('poor');
    await session.load();
    await session.retry();
    expect(session.snapshot().notice).toEqual({ kind: 'not-enough-coins', spendable: 3 });
    expect(session.snapshot().spendable).toBe(3);
    expect(stub.spentTotal()).toBe(0);
  });

  it('cap: all tries used is refused, nothing spent', async () => {
    const { session, stub } = setup('cap');
    await session.load();
    expect(session.snapshot().retriesLeft).toBe(0);
    const before = stub.spentTotal();
    await session.retry();
    expect(session.snapshot().notice?.kind).toBe('retry-cap');
    expect(stub.spentTotal()).toBe(before);
  });

  it('no first try: Try Again before Enter is refused', async () => {
    const { session } = setup();
    await session.load();
    await session.retry();
    expect(session.snapshot().notice?.kind).toBe('no-first-try');
  });

  it('a stale finish (try already replaced) re-reads the day', async () => {
    const { session, stub } = setup();
    await session.load();
    await session.enter();
    const transport: DailyServerTransport = { ...stub, submit: async () => ({ data: { ok: false, reason: 'stale-try' }, status: 409 }) };
    const s2 = createDailyTrySession({ now: () => T0, transport });
    await s2.load();
    await s2.submit(route(), 40_000, PLAYED);
    expect(s2.snapshot().notice?.kind).toBe('stale');
    expect(s2.snapshot().attempt?.tryNo).toBe(1);
  });

  // Review 2026-12-25: a finish paid coins on the server, but the device balance (the menu, the shop) was only refreshed
  // after a paid retry. onEarned is the pull for the finish payout.
  it('a finish that pays coins pulls the account coin balance once; one that pays nothing does not', async () => {
    const paid = setup();
    await paid.session.load();
    await paid.session.enter();
    expect(paid.onEarned).not.toHaveBeenCalled();
    await paid.session.submit(route(), 40_000, PLAYED);
    expect(paid.session.snapshot().last!.coinsFinish + paid.session.snapshot().last!.coinsStreak).toBeGreaterThan(0);
    expect(paid.onEarned).toHaveBeenCalledTimes(1);
    expect(paid.onEarned).toHaveBeenCalledWith(DAILY_STUB_USER_ID);
    const slower = setup('ended');
    await slower.session.load();
    await slower.session.retry();
    await slower.session.submit(route(), 90_000, PLAYED);
    expect(slower.session.snapshot().last).toMatchObject({ coinsFinish: 0, coinsStreak: 0 });
    expect(slower.onEarned).not.toHaveBeenCalled();
  });

  it('a kept (empty) finish and a failed pull never pull or break the finish', async () => {
    const kept = setup();
    await kept.session.load();
    await kept.session.enter();
    await kept.session.submit('', 40_000, PLAYED);
    expect(kept.onEarned).not.toHaveBeenCalled();
    const stub = createDailyStubServer({ now: () => T0, preset: 'fresh' });
    const throwing = createDailyTrySession({ now: () => T0, onEarned: () => { throw new Error('pull'); }, transport: stub });
    await throwing.load();
    await throwing.enter();
    await throwing.submit(route(), 40_000, PLAYED);
    expect(throwing.snapshot().attempt).toBeNull();
    expect(throwing.snapshot().best?.serverMs).toBe(40_000);
  });

  it('an empty finish is kept (422): the try still runs', async () => {
    const { session } = setup();
    await session.load();
    await session.enter();
    await session.submit('', 40_000, PLAYED);
    expect(session.snapshot().notice?.kind).toBe('kept');
    expect(session.snapshot().attempt?.tryNo).toBe(1);
  });

  it('a guest or a missing function (SQL not applied) falls back to the local lab', async () => {
    const guest = setup('fresh', { guest: true });
    await guest.session.load();
    expect(guest.session.snapshot()).toMatchObject({ localReason: 'guest', mode: 'local' });
    const absent = setup('fresh', { absent: true });
    await absent.session.load();
    expect(absent.session.snapshot()).toMatchObject({ localReason: 'unavailable', mode: 'local' });
    await absent.session.enter();
    expect(absent.session.snapshot().mode).toBe('local');
  });

  it('the DEV failing presets (dailyStub=absent|guest|resend) reach the screens they stand for', async () => {
    const absent = setup('absent');
    await absent.session.load();
    expect(absent.session.snapshot()).toMatchObject({ localReason: 'unavailable', mode: 'local' });
    const guest = setup('guest');
    await guest.session.load();
    expect(guest.session.snapshot()).toMatchObject({ localReason: 'guest', mode: 'local' });
    // resend: the first finish gets no answer (the "Send again" screen), the second send of the same list is accepted.
    const { session } = setup('resend');
    await session.load();
    await session.enter();
    await session.submit(route(), 40_000, PLAYED);
    expect(session.snapshot().attempt).not.toBeNull();
    expect(session.snapshot().notice?.kind).toBe('network');
    await session.submit(route(), 40_000, PLAYED);
    expect(session.snapshot().attempt).toBeNull();
  });

  it('the DEV presets session and offline reach the ended-session and offline screens', async () => {
    const ended = setup('session');
    await ended.session.load();
    expect(ended.session.snapshot()).toMatchObject({ localReason: 'account', mode: 'local' });
    const offline = setup('offline');
    await offline.session.load();
    expect(offline.session.snapshot()).toMatchObject({ localReason: 'network', mode: 'local' });
    // Only the first read is dropped: a reopen (a new session on the same stub) reaches the server.
    const again = createDailyTrySession({ now: () => T0, transport: offline.stub });
    await again.load();
    expect(again.snapshot().mode).toBe('server');
  });

  it('every reason screen of the daily (dailyUnavailableKind) has a DEV stub preset that reaches it', async () => {
    // Pattern guard (2026-12-25): #929 added the session-ended and offline screens with no preset, so only unit tests saw them.
    const reached = new Set<DailyUnavailableKind>();
    for (const preset of DAILY_STUB_PRESETS) {
      const { session } = setup(preset);
      await session.load();
      const s = session.snapshot();
      if (s.mode === 'local') reached.add(dailyUnavailableKind(s.localReason ?? undefined));
    }
    expect([...reached].sort()).toEqual((Object.keys(DAILY_UNAVAILABLE_COPY) as DailyUnavailableKind[]).sort());
  });

  it('the DEV presets unranked and nameless end a finished day with no place, and say which line applies', async () => {
    // Same pattern guard for the unranked result lines (live audit 2026-12-26): each has a preset a real browser can open.
    const lines = new Set<string>();
    for (const preset of ['unranked', 'nameless'] as const) {
      const { session } = setup(preset);
      await session.load();
      const s = session.snapshot();
      expect(s.mode).toBe('server');
      expect(s.best).not.toBeNull();
      expect(s.board?.self).toMatchObject({ hasUsername: preset === 'unranked', rank: null, rankEligible: false });
      lines.add(dailyUnrankedLine(s.board?.self ?? null));
    }
    expect([...lines].sort()).toEqual([DAILY_TRY_COPY.unrankedNamed, DAILY_TRY_COPY.unrankedNoName].sort());
    const ranked = setup('ended');
    await ranked.session.load();
    expect(ranked.session.snapshot().board?.self).toMatchObject({ hasUsername: true, rankEligible: true });
    expect(ranked.session.snapshot().board?.self?.rank).not.toBeNull();
  });

  it('load resumes a running try (the clock keeps going)', async () => {
    const { advance, session, stub } = setup();
    await session.load();
    await session.enter();
    advance(120_000);
    const again = createDailyTrySession({ now: () => T0 + 120_000, transport: stub });
    await again.load();
    expect(again.snapshot().attempt?.tryNo).toBe(1);
    expect(again.remainingMs()).toBe(DAILY_STUB_TRY_MS - 120_000);
  });

  it('an account mismatch (28000) on the first read falls back; never retried under another account', async () => {
    const stub = createDailyStubServer({ now: () => T0 });
    const transport: DailyServerTransport = { ...stub, userId: async () => '00000000-0000-4000-8000-00000000beef' };
    const session = createDailyTrySession({ now: () => T0, transport });
    await session.load();
    expect(session.snapshot()).toMatchObject({ localReason: 'account', mode: 'local' });
  });

  it('a finish carries the Mazer Generator contract and the fingerprint of the maze that was played', async () => {
    const stub = createDailyStubServer({ now: () => T0 });
    const submit = vi.fn(stub.submit);
    const session = createDailyTrySession({ now: () => T0, transport: { ...stub, submit } });
    await session.load();
    await session.enter();
    await session.submit(route(), 31_000, PLAYED);
    expect(submit).toHaveBeenCalledTimes(1);
    const body = submit.mock.calls[0]![0];
    expect(body).toMatchObject({ contract: MAZER_SUBMIT_CONTRACT, height: 5, tryNo: 1, width: 5 });
    expect(body.fingerprint).toBe(mazerMazeFingerprint(PLAYED));
    expect(body.fingerprint).toMatch(/^[0-9a-f]{32}$/);
    // A different maze is a different fingerprint (the server re-derives and compares).
    expect(mazerMazeFingerprint({ ...PLAYED, seed: 8 })).not.toBe(body.fingerprint);
  });
});
