import { afterEach, describe, expect, test } from 'vitest';
import {
  resolveLegacyStreakAccountSync,
  setLegacyAccountSyncTransportFactoryForTests
} from '../../src/legacy-runtime/legacyAccountSync';
import {
  LEGACY_STREAK_CLAIM_RPC,
  LEGACY_STREAK_PLAY_RPC,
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
  type StreakServerState,
  type StreakSyncScheduler
} from '../../src/legacy-runtime/legacyStreakSync';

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
const transport = (replies: Reply[] = []) => {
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

describe('legacy streak account sync', () => {
  test('state read: bound to the account, nothing held until the server answers', async () => {
    const t = transport();
    const sync = createLegacyStreakAccountSync({ scheduler: scheduler(), transport: t, userId: USER });
    expect(sync.state).toBeNull();
    await sync.refresh();
    expect(t.calls).toEqual([{ args: { p_expected_user_id: USER }, name: LEGACY_STREAK_STATE_RPC }]);
    expect(sync.state).toEqual(answer());
  });

  test('refresh is throttled after a good answer', async () => {
    const s = scheduler();
    const t = transport();
    const sync = createLegacyStreakAccountSync({ scheduler: s, transport: t, userId: USER });
    await sync.refresh();
    await sync.refresh();
    expect(t.calls).toHaveLength(1);
    s.advance(STREAK_SYNC_REFRESH_MIN_MS);
    await sync.refresh();
    expect(t.calls).toHaveLength(2);
  });

  test('play: one call per finish, finishes during a call collapse into one more, the answer is the new state', async () => {
    const played = { data: answer({ currentStreak: 5, bestStreak: 5, playedToday: true, claimable: true, lastPlayDay: '2026-12-19' }), error: null };
    const calls: string[] = [];
    let release: (() => void) | null = null;
    const t: LegacyAccountSyncTransport = {
      rpc: (name) => {
        calls.push(name);
        return new Promise((resolve) => { release = () => resolve(played); });
      }
    };
    const sync = createLegacyStreakAccountSync({ scheduler: scheduler(), transport: t, userId: USER });
    // Two finishes before anything is sent: one call.
    void sync.recordPlay();
    void sync.recordPlay();
    await flush();
    expect(calls).toEqual([LEGACY_STREAK_PLAY_RPC]);
    // Two more while that call is out: exactly one more after it.
    void sync.recordPlay();
    void sync.recordPlay();
    release!();
    await flush();
    expect(calls).toEqual([LEGACY_STREAK_PLAY_RPC, LEGACY_STREAK_PLAY_RPC]);
    release!();
    await flush();
    expect(calls).toHaveLength(2);
    expect(sync.state).toMatchObject({ claimable: true, currentStreak: 5, playedToday: true });
    const next = sync.recordPlay();
    await flush();
    release!();
    await next;
    expect(calls).toHaveLength(3);
  });

  test('play then state read run in order: an older read never lands after a newer play', async () => {
    const t = transport([
      { data: answer({ currentStreak: 5, bestStreak: 5, playedToday: true, lastPlayDay: '2026-12-19', claimable: true }), error: null },
      { data: answer({ currentStreak: 5, bestStreak: 5, playedToday: true, lastPlayDay: '2026-12-19', claimable: true }), error: null }
    ]);
    const sync = createLegacyStreakAccountSync({ scheduler: scheduler(), transport: t, userId: USER });
    void sync.recordPlay();
    await sync.refresh();
    await flush();
    expect(t.calls.map((c) => c.name)).toEqual([LEGACY_STREAK_PLAY_RPC]);
    expect(sync.state?.playedToday).toBe(true);
  });

  test('a second recordPlay after the answer sends again (the server is idempotent per day)', async () => {
    const t = transport();
    t.setFallback({ data: answer({ currentStreak: 5, bestStreak: 5, playedToday: true, claimable: true, lastPlayDay: '2026-12-19' }), error: null });
    const sync = createLegacyStreakAccountSync({ scheduler: scheduler(), transport: t, userId: USER });
    await sync.recordPlay();
    expect(t.calls.map((c) => c.name)).toEqual([LEGACY_STREAK_PLAY_RPC]);
    await sync.recordPlay();
    expect(t.calls).toHaveLength(2);
  });

  test('claim: one call, the server answer decides; a second tap never sends a second claim', async () => {
    const ready = answer({ claimable: true, currentStreak: 5, bestStreak: 5, playedToday: true, lastPlayDay: '2026-12-19' });
    const t = transport([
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
    expect(t.calls.map((c) => c.name)).toEqual([LEGACY_STREAK_STATE_RPC, LEGACY_STREAK_CLAIM_RPC]);
    expect(sync.state).toMatchObject({ claimable: false, claimedCoinsTotal: 12 });
  });

  test('claim is never sent while nothing is claimable (no state, not played, already claimed)', async () => {
    const t = transport();
    const sync = createLegacyStreakAccountSync({ scheduler: scheduler(), transport: t, userId: USER });
    expect(await sync.claim()).toBe('skipped');
    await sync.refresh();
    expect(await sync.claim()).toBe('skipped');
    expect(t.calls.map((c) => c.name)).toEqual([LEGACY_STREAK_STATE_RPC]);
  });

  test('server already_claimed / not_played answers are shown as they are', async () => {
    const ready = answer({ claimable: true, currentStreak: 2, bestStreak: 4, playedToday: true, lastPlayDay: '2026-12-19' });
    const t = transport([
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
  ])('%s stops the sync for the session and drops the state (no badge)', async (code, reason) => {
    const s = scheduler();
    const t = transport([{ data: answer(), error: null }, { data: null, error: { code, message: 'x' } }]);
    const sync = createLegacyStreakAccountSync({ scheduler: s, transport: t, userId: USER });
    await sync.refresh();
    expect(sync.state).not.toBeNull();
    await sync.recordPlay();
    expect(sync.stoppedBy).toBe(reason);
    expect(sync.state).toBeNull();
    s.advance(STREAK_SYNC_REFRESH_MIN_MS * 10);
    await sync.refresh();
    await sync.recordPlay();
    expect(await sync.claim()).toBe('skipped');
    expect(t.calls).toHaveLength(2);
    expect(s.pending()).toBe(0);
  });

  test('a network error backs off, keeps what is held, and re-sends an owed play', async () => {
    const s = scheduler();
    const played = answer({ currentStreak: 5, bestStreak: 5, playedToday: true, lastPlayDay: '2026-12-19' });
    const t = transport([
      { data: answer(), error: null },
      { data: null, error: { message: 'request-failed' } },
      { data: null, error: { code: '503', message: 'down' } },
      { data: played, error: null }
    ]);
    const sync = createLegacyStreakAccountSync({ random: () => 0.5, scheduler: s, transport: t, userId: USER });
    await sync.refresh();
    await sync.recordPlay();
    expect(sync.stoppedBy).toBeNull();
    expect(sync.state).toEqual(answer());
    expect(s.pending()).toBe(1);
    s.advance(2_000);
    await flush();
    expect(t.calls.map((c) => c.name)).toEqual([LEGACY_STREAK_STATE_RPC, LEGACY_STREAK_PLAY_RPC, LEGACY_STREAK_PLAY_RPC]);
    s.advance(4_000);
    await flush();
    expect(t.calls.map((c) => c.name).at(-1)).toBe(LEGACY_STREAK_PLAY_RPC);
    expect(sync.state).toMatchObject({ currentStreak: 5, playedToday: true });
    expect(s.pending()).toBe(0);
  });

  test('a failed claim is not retried on its own and the coin comes back', async () => {
    const s = scheduler();
    const ready = answer({ claimable: true, currentStreak: 5, bestStreak: 5, playedToday: true, lastPlayDay: '2026-12-19' });
    const t = transport([{ data: ready, error: null }, { data: null, error: { message: 'request-failed' } }]);
    const sync = createLegacyStreakAccountSync({ scheduler: s, transport: t, userId: USER });
    await sync.refresh();
    expect(await sync.claim()).toBe('failed');
    expect(sync.claiming).toBe(false);
    expect(sync.state?.claimable).toBe(true);
    expect(s.pending()).toBe(0);
  });

  test('an unreadable answer is never shown and backs off', async () => {
    const s = scheduler();
    const t = transport([{ data: { currentStreak: 30 }, error: null }]);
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

describe('streak sync gate: signed-in accounts only', () => {
  const signedIn = { status: 'authenticated' as const, userId: USER };
  test('guests, preview and ?accountSync=off get no sync and make no call', () => {
    let built = 0;
    setLegacyAccountSyncTransportFactoryForTests(() => { built += 1; return transport(); });
    expect(resolveLegacyStreakAccountSync({ preview: false, remoteProgressionEnabled: true, search: '', snapshot: { status: 'guest', userId: null } })).toBeNull();
    expect(resolveLegacyStreakAccountSync({ preview: false, remoteProgressionEnabled: true, search: '', snapshot: null })).toBeNull();
    expect(resolveLegacyStreakAccountSync({ preview: true, remoteProgressionEnabled: true, search: '', snapshot: signedIn })).toBeNull();
    expect(resolveLegacyStreakAccountSync({ preview: false, remoteProgressionEnabled: true, search: '?accountSync=off', snapshot: signedIn })).toBeNull();
    expect(built).toBe(0);
  });

  test('a signed-in account gets one shared sync per page', () => {
    setLegacyAccountSyncTransportFactoryForTests(() => transport());
    const a = resolveLegacyStreakAccountSync({ preview: false, remoteProgressionEnabled: true, search: '', snapshot: signedIn });
    const b = resolveLegacyStreakAccountSync({ preview: false, remoteProgressionEnabled: true, search: '', snapshot: signedIn });
    expect(a).not.toBeNull();
    expect(a).toBe(b);
    expect(a?.userId).toBe(USER);
  });
});
