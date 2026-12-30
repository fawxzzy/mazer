import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  resolveLegacyStreakAccountSync,
  setLegacyAccountSyncTransportFactoryForTests
} from '../../src/legacy-runtime/legacyAccountSync';
import * as transportModule from '../../src/legacy-runtime/legacyAccountSyncTransport';
import {
  LEGACY_STREAK_CLAIM_RPC,
  LEGACY_STREAK_LOGIN_RPC,
  LEGACY_STREAK_STATE_RPC,
  type LegacyAccountSyncRpcResult,
  type LegacyAccountSyncTransport
} from '../../src/legacy-runtime/legacyAccountSyncTransport';
import {
  STREAK_SYNC_REFRESH_MIN_MS,
  createLegacyStreakAccountSync,
  mergeStreakServerState,
  parseStreakServerState,
  resetLegacyStreakAccountSyncsForTests,
  streakCurrentOnClientDay,
  streakLoginOwed,
  streakUtcDay,
  type StreakServerState,
  type StreakSyncScheduler
} from '../../src/legacy-runtime/legacyStreakSync';

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : /\.(ts|mjs|js)$/.test(name) ? [path] : [];
  });

const USER = '11111111-2222-4333-8444-555555555555';

const answer = (patch: Partial<StreakServerState> = {}): StreakServerState => ({
  bestStreak: 4,
  claimCoins: 3,
  claimable: false,
  claimedCoinsTotal: 9,
  currentStreak: 4,
  lastClaimDay: '2026-12-18',
  lastPlayDay: '2026-12-18',
  playedToday: false,
  today: '2026-12-19',
  ...patch
});

const scheduler = () => {
  let now = 1_000_000;
  const timers: Array<{ at: number; run: () => void; id: number }> = [];
  let nextId = 0;
  const s: StreakSyncScheduler & { advance(ms: number): void; pending(): number } = {
    clearTimeout: (handle) => {
      const i = timers.findIndex((t) => t.id === handle);
      if (i >= 0) timers.splice(i, 1);
    },
    now: () => now,
    setTimeout: (run, ms) => {
      nextId += 1;
      timers.push({ at: now + ms, id: nextId, run });
      return nextId;
    },
    advance(ms) {
      now += ms;
      for (const t of [...timers].sort((a, b) => a.at - b.at)) {
        if (t.at <= now && timers.includes(t)) {
          timers.splice(timers.indexOf(t), 1);
          t.run();
        }
      }
    },
    pending: () => timers.length
  };
  return s;
};

type Reply = LegacyAccountSyncRpcResult | ((name: string) => LegacyAccountSyncRpcResult);
const fakeTransport = (replies: Reply[] = []) => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let fallback: Reply = { data: answer(), error: null };
  const t: LegacyAccountSyncTransport & { calls: typeof calls; setFallback(r: Reply): void } = {
    calls,
    rpc: async (name, args) => {
      calls.push({ args: { ...args }, name });
      const reply = replies.length > 0 ? replies.shift()! : fallback;
      return typeof reply === 'function' ? reply(name) : reply;
    },
    setFallback: (r) => { fallback = r; }
  };
  return t;
};
const LOGIN_MISSING_REPLY: LegacyAccountSyncRpcResult = { data: null, error: { code: 'PGRST202', message: 'missing' } };
const flush = async (): Promise<void> => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };

afterEach(() => {
  resetLegacyStreakAccountSyncsForTests();
  setLegacyAccountSyncTransportFactoryForTests(null);
});

describe('parseStreakServerState: server shape only, never filled in', () => {
  test('reads the SQL answer exactly', () => {
    expect(parseStreakServerState(answer())).toEqual(answer());
    expect(parseStreakServerState({ ...answer(), status: 'claimed' })).toEqual(answer());
    expect(parseStreakServerState(answer({ lastClaimDay: null, lastPlayDay: null, bestStreak: 0, currentStreak: 0 }))).not.toBeNull();
  });

  test.each([
    ['null', null],
    ['array', []],
    ['missing today', { ...answer(), today: undefined }],
    ['bad day', answer({ today: '19/12/2026' })],
    ['string count', { ...answer(), currentStreak: '4' }],
    ['negative', answer({ currentStreak: -1 })],
    ['fraction', answer({ bestStreak: 4.5 })],
    ['current over best', answer({ currentStreak: 5, bestStreak: 4 })],
    ['claimable without a play', answer({ claimable: true, playedToday: false })],
    ['played with no streak', answer({ playedToday: true, currentStreak: 0 })],
    ['zero claim coins', answer({ claimCoins: 0 })],
    ['missing boolean', { ...answer(), claimable: undefined }]
  ])('refuses %s', (_name, value) => {
    expect(parseStreakServerState(value)).toBeNull();
  });
});

describe('mergeStreakServerState: never lowers within a day', () => {
  test('same day: a lower streak, a lost play or an un-claim keeps what was held', () => {
    const held = answer({ claimable: false, currentStreak: 5, bestStreak: 5, lastClaimDay: '2026-12-19', lastPlayDay: '2026-12-19', playedToday: true, claimedCoinsTotal: 12 });
    const stale = answer({ claimable: true, currentStreak: 4, bestStreak: 4, playedToday: true, lastPlayDay: '2026-12-19', claimedCoinsTotal: 9 });
    const merged = mergeStreakServerState(held, stale);
    expect(merged).toMatchObject({ bestStreak: 5, claimable: false, claimedCoinsTotal: 12, currentStreak: 5, lastClaimDay: '2026-12-19', playedToday: true });
  });

  test('an older day never replaces a newer one; a new day replaces it but keeps the best streak', () => {
    const held = answer({ bestStreak: 9, currentStreak: 9, today: '2026-12-19' });
    expect(mergeStreakServerState(held, answer({ today: '2026-12-18', currentStreak: 1, bestStreak: 1 }))).toBe(held);
    const next = mergeStreakServerState(held, answer({ today: '2026-12-21', currentStreak: 0, bestStreak: 9 }));
    expect(next).toMatchObject({ bestStreak: 9, currentStreak: 0, today: '2026-12-21' });
  });
});

describe('streak sync basics (login-driven: the login answer carries the whole state)', () => {
  test('state read: only once today is recorded, bound to the account, nothing held until the server answers', async () => {
    const s = scheduler();
    const t = fakeTransport([{ data: loggedIn(), error: null }, { data: loggedIn(), error: null }]);
    const sync = createLegacyStreakAccountSync({ scheduler: s, transport: t, userId: USER });
    expect(sync.state).toBeNull();
    await sync.refresh();
    s.advance(STREAK_SYNC_REFRESH_MIN_MS);
    await sync.refresh();
    expect(t.calls).toEqual([
      { args: { p_expected_user_id: USER }, name: LEGACY_STREAK_LOGIN_RPC },
      { args: { p_expected_user_id: USER }, name: LEGACY_STREAK_STATE_RPC }
    ]);
    expect(sync.state).toEqual(loggedIn());
  });

  test('refresh is throttled after a good answer once today is recorded', async () => {
    const s = scheduler();
    const t = fakeTransport();
    t.setFallback({ data: loggedIn(), error: null });
    const sync = createLegacyStreakAccountSync({ scheduler: s, transport: t, userId: USER });
    await sync.refresh();
    await sync.refresh();
    expect(t.calls).toHaveLength(1);
    s.advance(STREAK_SYNC_REFRESH_MIN_MS);
    await sync.refresh();
    expect(t.calls).toHaveLength(2);
  });

  test('claim: one call, the server answer decides; a second tap never sends a second claim', async () => {
    const ready = loggedIn({ currentStreak: 5, bestStreak: 5 });
    const t = fakeTransport([
      { data: ready, error: null },
      { data: { ...ready, claimable: false, lastClaimDay: '2026-12-19', claimedCoinsTotal: 12, status: 'claimed' }, error: null }
    ]);
    const sync = createLegacyStreakAccountSync({ scheduler: scheduler(), transport: t, userId: USER });
    await sync.refresh();
    const tap1 = sync.claim();
    const tap2 = sync.claim();
    expect(sync.claiming).toBe(true);
    expect(await tap1).toBe('claimed');
    expect(await tap2).toBe('skipped');
    expect(await sync.claim()).toBe('skipped');
    expect(t.calls.map((c) => c.name)).toEqual([LEGACY_STREAK_LOGIN_RPC, LEGACY_STREAK_CLAIM_RPC]);
    expect(sync.state).toMatchObject({ claimable: false, claimedCoinsTotal: 12 });
  });

  test('claim is never sent while nothing is claimable (no state, not logged today, already claimed)', async () => {
    const t = fakeTransport([{ data: answer(), error: null }]);
    const sync = createLegacyStreakAccountSync({ scheduler: scheduler(), transport: t, userId: USER });
    expect(await sync.claim()).toBe('skipped');
    await sync.refresh();
    expect(await sync.claim()).toBe('skipped');
    expect(t.calls.map((c) => c.name)).toEqual([LEGACY_STREAK_LOGIN_RPC]);
  });

  test('server already_claimed / not_played answers are shown as they are', async () => {
    const ready = loggedIn({ currentStreak: 2, bestStreak: 4 });
    const t = fakeTransport([
      { data: ready, error: null },
      { data: { ...ready, claimable: false, lastClaimDay: '2026-12-19', status: 'already_claimed' }, error: null }
    ]);
    const sync = createLegacyStreakAccountSync({ scheduler: scheduler(), transport: t, userId: USER });
    await sync.refresh();
    expect(await sync.claim()).toBe('already_claimed');
    expect(sync.state?.claimable).toBe(false);
  });

  test.each([
    ['PGRST202', 'unavailable'],
    ['42883', 'unavailable'],
    ['28000', 'account'],
    ['22023', 'payload']
  ])('%s on a later read stops the sync for the session and drops the state (no badge)', async (code, reason) => {
    const s = scheduler();
    const t = fakeTransport([{ data: loggedIn(), error: null }, { data: null, error: { code, message: 'x' } }]);
    const sync = createLegacyStreakAccountSync({ scheduler: s, transport: t, userId: USER });
    await sync.refresh();
    expect(sync.state).not.toBeNull();
    s.advance(STREAK_SYNC_REFRESH_MIN_MS);
    await sync.refresh();
    expect(sync.stoppedBy).toBe(reason);
    expect(sync.state).toBeNull();
    s.advance(STREAK_SYNC_REFRESH_MIN_MS * 10);
    await sync.refresh();
    expect(await sync.claim()).toBe('skipped');
    expect(t.calls).toHaveLength(2);
    expect(s.pending()).toBe(0);
  });

  test('a network error on a read backs off, keeps what is held, and reads again', async () => {
    const s = scheduler();
    const five = loggedIn({ currentStreak: 5, bestStreak: 5 });
    const t = fakeTransport([
      { data: loggedIn(), error: null },
      { data: null, error: { message: 'request-failed' } },
      { data: null, error: { code: '503', message: 'down' } },
      { data: five, error: null }
    ]);
    const sync = createLegacyStreakAccountSync({ random: () => 0.5, scheduler: s, transport: t, userId: USER });
    await sync.refresh();
    s.advance(STREAK_SYNC_REFRESH_MIN_MS);
    await sync.refresh();
    expect(sync.stoppedBy).toBeNull();
    expect(sync.state).toEqual(loggedIn());
    expect(s.pending()).toBe(1);
    s.advance(2_000);
    await flush();
    expect(t.calls.map((c) => c.name)).toEqual([LEGACY_STREAK_LOGIN_RPC, LEGACY_STREAK_STATE_RPC, LEGACY_STREAK_STATE_RPC]);
    s.advance(4_000);
    await flush();
    expect(t.calls.map((c) => c.name).at(-1)).toBe(LEGACY_STREAK_STATE_RPC);
    expect(sync.state).toMatchObject({ currentStreak: 5 });
    expect(s.pending()).toBe(0);
  });

  test('a failed claim is not retried on its own and the coin comes back', async () => {
    const s = scheduler();
    const t = fakeTransport([{ data: loggedIn({ currentStreak: 5, bestStreak: 5 }), error: null }, { data: null, error: { message: 'request-failed' } }]);
    const sync = createLegacyStreakAccountSync({ scheduler: s, transport: t, userId: USER });
    await sync.refresh();
    expect(await sync.claim()).toBe('failed');
    expect(sync.claiming).toBe(false);
    expect(sync.state?.claimable).toBe(true);
    expect(s.pending()).toBe(0);
  });

  test('an unreadable answer is never shown and backs off', async () => {
    const s = scheduler();
    const t = fakeTransport([{ data: { currentStreak: 30 }, error: null }]);
    const sync = createLegacyStreakAccountSync({ scheduler: s, transport: t, userId: USER });
    await sync.refresh();
    expect(sync.state).toBeNull();
    expect(s.pending()).toBe(1);
  });

  test('a transport that throws stops quietly', async () => {
    const t: LegacyAccountSyncTransport = { rpc: async () => { throw new Error('boom'); } };
    const sync = createLegacyStreakAccountSync({ scheduler: scheduler(), transport: t, userId: USER });
    await sync.refresh();
    expect(sync.stoppedBy).toBe('storage');
    expect(sync.state).toBeNull();
  });
});

// Login streak (Zac 2026-12-27): consecutive days signed in, nothing else. The first sight of the account each UTC day
// records the day; a finished level, a Daily finish or a coin claim adds nothing.
const DAY_MS = 86_400_000;
const loggedIn = (patch: Partial<StreakServerState> = {}): StreakServerState => answer({
  claimable: true, currentStreak: 1, bestStreak: 1, lastPlayDay: '2026-12-19', playedToday: true, ...patch
});

describe('login streak: pure day rules', () => {
  test('streakUtcDay is the UTC calendar day (the server day boundary), not the device zone', () => {
    expect(streakUtcDay(Date.UTC(2026, 11, 27, 23, 59, 59, 999))).toBe('2026-12-27');
    expect(streakUtcDay(Date.UTC(2026, 11, 28, 0, 0, 0, 0))).toBe('2026-12-28');
  });

  test('a login is owed until a login answer of this client day says played today', () => {
    expect(streakLoginOwed(null, null, '2026-12-19')).toBe(true);
    expect(streakLoginOwed(answer({ playedToday: false }), '2026-12-19', '2026-12-19')).toBe(true);
    expect(streakLoginOwed(loggedIn(), null, '2026-12-19')).toBe(true);
    expect(streakLoginOwed(loggedIn(), '2026-12-19', '2026-12-20')).toBe(true);
    expect(streakLoginOwed(loggedIn(), '2026-12-19', '2026-12-19')).toBe(false);
  });
});

// Missed-day reset (Zac 2026-12-29: "Check whether the streak counter resets to 0 when a player hasn't logged in for 24
// hours (missed a day). If it doesn't, add that."). The server read already answers 0 after a missed day; these pin the
// same rule for an answer the client still holds from an earlier day (an app left open on the menu over midnight).
describe('missed-day reset: a held answer reads 0 once a full day is missed', () => {
  // Signed in on 2026-12-19 with a 5-day run; the answer arrived on the client's 2026-12-19.
  const held = loggedIn({ bestStreak: 7, currentStreak: 5, lastPlayDay: '2026-12-19', today: '2026-12-19' });

  test('today (same client day): unchanged', () => {
    expect(streakCurrentOnClientDay(held, '2026-12-19', '2026-12-19')).toBe(5);
  });

  test('logged in yesterday: kept (the streak is still alive, today\'s login makes it 6)', () => {
    expect(streakCurrentOnClientDay(held, '2026-12-19', '2026-12-20')).toBe(5);
  });

  test('last logged in 2 days ago: 0, and stays 0 for every later day', () => {
    expect(streakCurrentOnClientDay(held, '2026-12-19', '2026-12-21')).toBe(0);
    expect(streakCurrentOnClientDay(held, '2026-12-19', '2027-01-05')).toBe(0);
  });

  test('UTC midnight boundary: 23:59:59.999 is still the old day, 00:00:00.000 is the next', () => {
    const lastMs = Date.UTC(2026, 11, 20, 23, 59, 59, 999);
    const nextMs = Date.UTC(2026, 11, 21, 0, 0, 0, 0);
    expect(streakCurrentOnClientDay(held, '2026-12-19', streakUtcDay(lastMs))).toBe(5);
    expect(streakCurrentOnClientDay(held, '2026-12-19', streakUtcDay(nextMs))).toBe(0);
  });

  test('a read answered before today\'s login (last day = yesterday): kept today, 0 the next day', () => {
    const beforeLogin = answer({ currentStreak: 4, lastPlayDay: '2026-12-18', playedToday: false, today: '2026-12-19' });
    expect(streakCurrentOnClientDay(beforeLogin, '2026-12-19', '2026-12-19')).toBe(4);
    expect(streakCurrentOnClientDay(beforeLogin, '2026-12-19', '2026-12-20')).toBe(0);
  });

  test('client day against client day: a device clock a day off the server changes nothing', () => {
    // The server said 2026-12-19, the device thought it was 2026-12-18 when the answer came: one client day later is
    // the server's yesterday-logged case (kept), two is the missed day (0).
    expect(streakCurrentOnClientDay(held, '2026-12-18', '2026-12-19')).toBe(5);
    expect(streakCurrentOnClientDay(held, '2026-12-18', '2026-12-20')).toBe(0);
  });

  test('nothing recorded and a clock that ran backwards are never made up', () => {
    expect(streakCurrentOnClientDay(answer({ currentStreak: 0, lastPlayDay: null, bestStreak: 0 }), '2026-12-19', '2026-12-25')).toBe(0);
    expect(streakCurrentOnClientDay(held, '2026-12-19', '2026-12-17')).toBe(5);
  });

  test('a session left open over two midnights: reads 0 at once, sends the owed login once, then shows the server (1)', async () => {
    const s = scheduler();
    const restarted = loggedIn({ bestStreak: 7, currentStreak: 1, lastPlayDay: '2026-12-21', today: '2026-12-21' });
    const t = fakeTransport([{ data: held, error: null }, { data: restarted, error: null }]);
    const sync = createLegacyStreakAccountSync({ scheduler: s, transport: t, userId: USER });
    sync.noteClientDay();
    await sync.refresh();
    expect(sync.currentStreakNow()).toBe(5);
    sync.noteClientDay();
    await flush();
    expect(t.calls).toHaveLength(1);

    s.advance(DAY_MS);
    expect(sync.currentStreakNow()).toBe(5);
    s.advance(DAY_MS);
    // Two client days later with nothing sent yet: yesterday's 5 is dead, never shown.
    expect(sync.currentStreakNow()).toBe(0);
    sync.noteClientDay();
    sync.noteClientDay();
    await flush();
    expect(t.calls.map((c) => c.name)).toEqual([LEGACY_STREAK_LOGIN_RPC, LEGACY_STREAK_LOGIN_RPC]);
    // The next login restarts at 1 (the server's upsert), best kept.
    expect(sync.currentStreakNow()).toBe(1);
    expect(sync.state).toMatchObject({ bestStreak: 7, currentStreak: 1, playedToday: true });
    sync.noteClientDay();
    await flush();
    expect(t.calls).toHaveLength(2);
  });

  test('login function missing (a rollback): the sync stops, no badge, and never falls back to a state read', async () => {
    const s = scheduler();
    const t = fakeTransport([{ data: held, error: null }, LOGIN_MISSING_REPLY]);
    const sync = createLegacyStreakAccountSync({ scheduler: s, transport: t, userId: USER });
    sync.noteClientDay();
    await sync.refresh();
    s.advance(2 * DAY_MS);
    sync.noteClientDay();
    await flush();
    expect(t.calls.map((c) => c.name)).toEqual([LEGACY_STREAK_LOGIN_RPC, LEGACY_STREAK_LOGIN_RPC]);
    expect(sync.stoppedBy).toBe('unavailable');
    expect(sync.currentStreakNow()).toBeNull();
  });

  test('nothing held or a stopped sync: noteClientDay sends nothing', async () => {
    const s = scheduler();
    const t = fakeTransport([{ data: null, error: { code: '28000', message: 'mismatch' } }]);
    const sync = createLegacyStreakAccountSync({ scheduler: s, transport: t, userId: USER });
    sync.noteClientDay();
    s.advance(DAY_MS);
    sync.noteClientDay();
    expect(t.calls).toHaveLength(0);
    await sync.refresh();
    expect(sync.stoppedBy).not.toBeNull();
    s.advance(DAY_MS);
    sync.noteClientDay();
    await flush();
    expect(t.calls).toHaveLength(1);
    expect(sync.currentStreakNow()).toBeNull();
  });
});

describe('login streak sync', () => {
  test('day 1: the first refresh sends the login call (bound to the account), never the state read', async () => {
    const t = fakeTransport([{ data: loggedIn(), error: null }]);
    const sync = createLegacyStreakAccountSync({ scheduler: scheduler(), transport: t, userId: USER });
    await sync.refresh();
    expect(t.calls).toEqual([{ args: { p_expected_user_id: USER }, name: LEGACY_STREAK_LOGIN_RPC }]);
    expect(sync.state).toMatchObject({ currentStreak: 1, bestStreak: 1, playedToday: true });
  });

  test('consecutive day: the server answer (yesterday + 1) is what is held', async () => {
    const t = fakeTransport([{ data: loggedIn({ currentStreak: 5, bestStreak: 5 }), error: null }]);
    const sync = createLegacyStreakAccountSync({ scheduler: scheduler(), transport: t, userId: USER });
    await sync.refresh();
    expect(sync.state?.currentStreak).toBe(5);
  });

  test('a gap: the server restarts at 1 (never 0) and the best streak stays', async () => {
    const t = fakeTransport([{ data: loggedIn({ currentStreak: 1, bestStreak: 9 }), error: null }]);
    const sync = createLegacyStreakAccountSync({ scheduler: scheduler(), transport: t, userId: USER });
    await sync.refresh();
    expect(sync.state).toMatchObject({ currentStreak: 1, bestStreak: 9 });
  });

  // Zac 2026-12-29: "The streak should only be based on logins. Nothing to do with finishing a maze."
  test('a maze finish never moves the streak: the sync has no play entry point and the client cannot send the play call', () => {
    const t = fakeTransport();
    const sync = createLegacyStreakAccountSync({ scheduler: scheduler(), transport: t, userId: USER });
    expect('recordPlay' in sync).toBe(false);
    expect(Object.values(transportModule)).not.toContain('mazer_streak_play_v1');
    // Source sweep: no file under src/ calls the play function or a finish hook on the streak (comments may name it).
    const offenders: string[] = [];
    for (const file of sourceFiles(join(process.cwd(), 'src'))) {
      const code = readFileSync(file, 'utf8').split(/\r?\n/).filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line)).join('\n');
      for (const pattern of [/mazer_streak_play_v1/, /\brecordPlay\b/, /\bnotePlayCompleted\b/, /legacyStreakLoginLive/]) {
        if (pattern.test(code)) offenders.push(`${file}: ${pattern}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test.each([['PGRST202'], ['42883']])('login function missing (%s): stopped as unavailable, no badge, no state read, no play call', async (code) => {
    const s = scheduler();
    const t = fakeTransport([{ data: null, error: { code, message: 'missing' } }]);
    t.setFallback({ data: answer(), error: null });
    const sync = createLegacyStreakAccountSync({ scheduler: s, transport: t, userId: USER });
    await sync.refresh();
    expect(sync.stoppedBy).toBe('unavailable');
    expect(sync.state).toBeNull();
    s.advance(STREAK_SYNC_REFRESH_MIN_MS * 10);
    await sync.refresh();
    await flush();
    expect(t.calls.map((c) => c.name)).toEqual([LEGACY_STREAK_LOGIN_RPC]);
  });

  test('a login answered for another account (28000) stops the sync (no badge)', async () => {
    const t = fakeTransport([{ data: null, error: { code: '28000', message: 'x' } }]);
    const sync = createLegacyStreakAccountSync({ scheduler: scheduler(), transport: t, userId: USER });
    await sync.refresh();
    expect(sync.stoppedBy).toBe('account');
    expect(sync.state).toBeNull();
  });

  test('a network error on the login backs off and sends the login again (not a play, not a state read)', async () => {
    const s = scheduler();
    const t = fakeTransport([{ data: null, error: { message: 'request-failed' } }, { data: loggedIn(), error: null }]);
    const sync = createLegacyStreakAccountSync({ random: () => 0.5, scheduler: s, transport: t, userId: USER });
    await sync.refresh();
    expect(s.pending()).toBe(1);
    s.advance(2_000);
    await flush();
    expect(t.calls.map((c) => c.name)).toEqual([LEGACY_STREAK_LOGIN_RPC, LEGACY_STREAK_LOGIN_RPC]);
    expect(sync.state?.currentStreak).toBe(1);
  });

  test('the claim is unchanged: it opens on the login answer and is one call', async () => {
    const t = fakeTransport([
      { data: loggedIn(), error: null },
      { data: { ...loggedIn(), claimable: false, lastClaimDay: '2026-12-19', claimedCoinsTotal: 12, status: 'claimed' }, error: null }
    ]);
    const sync = createLegacyStreakAccountSync({ scheduler: scheduler(), transport: t, userId: USER });
    await sync.refresh();
    expect(await sync.claim()).toBe('claimed');
    expect(t.calls.map((c) => c.name)).toEqual([LEGACY_STREAK_LOGIN_RPC, LEGACY_STREAK_CLAIM_RPC]);
  });
});

describe('streak sync gate: signed-in accounts only', () => {
  const signedIn = { status: 'authenticated' as const, userId: USER };
  test('guests, preview and ?accountSync=off get no sync and make no call', () => {
    let built = 0;
    setLegacyAccountSyncTransportFactoryForTests(() => { built += 1; return fakeTransport(); });
    expect(resolveLegacyStreakAccountSync({ preview: false, remoteProgressionEnabled: true, search: '', snapshot: { status: 'guest', userId: null } })).toBeNull();
    expect(resolveLegacyStreakAccountSync({ preview: false, remoteProgressionEnabled: true, search: '', snapshot: null })).toBeNull();
    expect(resolveLegacyStreakAccountSync({ preview: true, remoteProgressionEnabled: true, search: '', snapshot: signedIn })).toBeNull();
    expect(resolveLegacyStreakAccountSync({ preview: false, remoteProgressionEnabled: true, search: '?accountSync=off', snapshot: signedIn })).toBeNull();
    expect(built).toBe(0);
  });

  test('a signed-in account gets one shared sync per page', () => {
    setLegacyAccountSyncTransportFactoryForTests(() => fakeTransport());
    const a = resolveLegacyStreakAccountSync({ preview: false, remoteProgressionEnabled: true, search: '', snapshot: signedIn });
    const b = resolveLegacyStreakAccountSync({ preview: false, remoteProgressionEnabled: true, search: '', snapshot: signedIn });
    expect(a).not.toBeNull();
    expect(a).toBe(b);
    expect(a?.userId).toBe(USER);
  });
});
