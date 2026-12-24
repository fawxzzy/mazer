import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { setLegacyAccountSyncTransportFactoryForTests } from '../../src/legacy-runtime/legacyAccountSync';
import { findLegacyCoinAccountSync, getLegacyCoinAccountSync, resetLegacyCoinAccountSyncsForTests } from '../../src/legacy-runtime/legacyCoinSync';
import {
  LEGACY_COIN_STATE_RPC,
  LEGACY_STREAK_CLAIM_RPC,
  LEGACY_STREAK_PLAY_RPC,
  LEGACY_STREAK_STATE_RPC,
  type LegacyAccountSyncRpcResult,
  type LegacyAccountSyncTransport
} from '../../src/legacy-runtime/legacyAccountSyncTransport';
import { createLegacyStreakAccountSync, resetLegacyStreakAccountSyncsForTests, type StreakServerState } from '../../src/legacy-runtime/legacyStreakSync';
import { StreakBadgePresenter, type StreakBadgeAccountInput } from '../../src/render/streakBadgePresenter';
import type { StreakBadgeHandle, StreakBadgeProps } from '../../src/ui/streak/streakBadge';
import { readAccountStreakDay } from '../../src/legacy-runtime/legacyAccountStreakDay';

const HEADER = { height: 844, hudHeight: 61, hudTop: 0, sizeScale: 0.78, titleReserveHeight: 46, titleX: 195, titleY: 31, width: 390 };

const fakeBadge = () => {
  const calls: string[] = [];
  const mounted: StreakBadgeProps[] = [];
  const updates: StreakBadgeProps[] = [];
  const handle: StreakBadgeHandle = {
    destroy: () => { calls.push('destroy'); },
    element: {} as HTMLElement,
    setVisible: (visible) => { calls.push(visible ? 'show' : 'hide'); },
    update: (props) => { updates.push(props); }
  };
  const loadBadge = vi.fn(async () => ({ mountStreakBadge: (props: StreakBadgeProps) => { mounted.push(props); return handle; } }));
  return { calls, loadBadge, mounted, updates };
};
const flush = async (): Promise<void> => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };

describe('StreakBadgePresenter (lab, sample data)', () => {
  test('loads the chunk only once it is asked to show, mounts with the slot and the sample', async () => {
    const f = fakeBadge();
    const presenter = new StreakBadgePresenter({ claimReady: true, day: 7 }, { loadBadge: f.loadBadge });
    expect(f.loadBadge).not.toHaveBeenCalled();
    presenter.frame({ header: HEADER, visible: false });
    expect(f.loadBadge).not.toHaveBeenCalled();
    presenter.frame({ header: HEADER, visible: true });
    presenter.frame({ header: HEADER, visible: true });
    await flush();
    expect(f.loadBadge).toHaveBeenCalledTimes(1);
    expect(f.mounted).toHaveLength(1);
    expect(f.mounted[0]).toMatchObject({ claimCoins: 3, claimReady: true, day: 7, slot: { height: 44, left: 33, top: 9 } });
  });

  test('tapping the coin only flips the screen: it is claimed once, nothing is paid or stored', async () => {
    const f = fakeBadge();
    const presenter = new StreakBadgePresenter({ claimReady: true, day: 7 }, { loadBadge: f.loadBadge });
    presenter.frame({ header: HEADER, visible: true });
    await flush();
    f.mounted[0]!.onClaim?.();
    f.mounted[0]!.onClaim?.();
    presenter.frame({ header: HEADER, visible: true });
    expect(f.updates.at(-1)?.claimReady).toBe(false);
    expect(presenter.describe()).toEqual({ claimReady: false, claims: 1, day: 7, hiddenReason: null, lastClaim: null, mode: 'sample', shown: true });
  });

  test('hides when the menu title is not showing, shows again after; a destroyed presenter is inert', async () => {
    const f = fakeBadge();
    const presenter = new StreakBadgePresenter({ claimReady: false, day: 0 }, { loadBadge: f.loadBadge });
    presenter.frame({ header: HEADER, visible: true });
    await flush();
    presenter.frame({ header: HEADER, visible: false });
    presenter.frame({ header: HEADER, visible: true });
    expect(f.calls).toEqual(['hide', 'show']);
    presenter.destroy();
    presenter.frame({ header: HEADER, visible: true });
    expect(f.calls.at(-1)).toBe('destroy');
    expect(f.updates).toHaveLength(1);
  });

  test('a chunk that will not load leaves the menu alone and tries again on a later frame', async () => {
    let fail = true;
    const f = fakeBadge();
    const presenter = new StreakBadgePresenter({ claimReady: true, day: 3 }, {
      loadBadge: async () => {
        if (fail) throw new Error('offline');
        return f.loadBadge();
      }
    });
    presenter.frame({ header: HEADER, visible: true });
    await flush();
    expect(presenter.describe().shown).toBe(false);
    fail = false;
    presenter.frame({ header: HEADER, visible: true });
    await flush();
    expect(f.mounted).toHaveLength(1);
  });
});

describe('the Daily screens read the badge streak (picks D1-A: one streak, no second counter)', () => {
  test('the sample day is readable while the presenter lives, and gone after destroy', () => {
    const f = fakeBadge();
    const presenter = new StreakBadgePresenter({ claimReady: false, day: 6 }, { loadBadge: f.loadBadge });
    expect(readAccountStreakDay()).toBe(6);
    presenter.destroy();
    expect(readAccountStreakDay()).toBeNull();
  });

  test('a sample day of 0 (nothing to show) reads as no streak, never 0', () => {
    const presenter = new StreakBadgePresenter({ claimReady: false, day: 0 }, { loadBadge: fakeBadge().loadBadge });
    expect(readAccountStreakDay()).toBeNull();
    presenter.destroy();
  });
});

describe('StreakBadgePresenter (live, server state only)', () => {
  const USER = '11111111-2222-4333-8444-555555555555';
  const signedIn: StreakBadgeAccountInput = { preview: false, snapshot: { status: 'authenticated', userId: USER } };
  const guest: StreakBadgeAccountInput = { preview: false, snapshot: { status: 'guest', userId: null } };
  const LIVE = { claimReady: false, day: 7, mode: 'live' as const };
  const state = (patch: Partial<StreakServerState> = {}): StreakServerState => ({
    bestStreak: 6, claimCoins: 3, claimable: true, claimedCoinsTotal: 0, currentStreak: 6, lastClaimDay: null,
    lastPlayDay: '2026-12-19', playedToday: true, today: '2026-12-19', ...patch
  });
  const scheduler = { clearTimeout: () => undefined, now: () => 5_000_000, setTimeout: () => 1 };
  const liveSync = (replies: Array<LegacyAccountSyncRpcResult>) => {
    const names: string[] = [];
    const transport: LegacyAccountSyncTransport = {
      rpc: async (name) => { names.push(name); return replies.shift() ?? { data: null, error: { code: 'PGRST202', message: 'missing' } }; }
    };
    return { names, sync: createLegacyStreakAccountSync({ scheduler, transport, userId: USER }) };
  };

  test('signed in: shows the server day and claim, never the sample', async () => {
    const f = fakeBadge();
    const { names, sync } = liveSync([{ data: state(), error: null }]);
    const presenter = new StreakBadgePresenter(LIVE, { loadBadge: f.loadBadge, resolveSync: () => sync });
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    expect(f.loadBadge).not.toHaveBeenCalled();
    await flush();
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    expect(names).toEqual([LEGACY_STREAK_STATE_RPC]);
    expect(f.mounted[0]).toMatchObject({ claimCoins: 3, claimReady: true, day: 6 });
  });

  test('claim tap calls the server once and shows its answer (claimed, the badge coin goes)', async () => {
    const f = fakeBadge();
    const { names, sync } = liveSync([
      { data: state(), error: null },
      { data: { ...state(), claimable: false, claimedCoinsTotal: 3, lastClaimDay: '2026-12-19', status: 'claimed' }, error: null }
    ]);
    const presenter = new StreakBadgePresenter(LIVE, { loadBadge: f.loadBadge, resolveSync: () => sync });
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    f.mounted[0]!.onClaim?.();
    f.mounted[0]!.onClaim?.();
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    expect(f.updates.at(-1)?.claimReady).toBe(false);
    await flush();
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    expect(names).toEqual([LEGACY_STREAK_STATE_RPC, LEGACY_STREAK_CLAIM_RPC]);
    expect(presenter.describe()).toMatchObject({ claimReady: false, claims: 1, day: 6, lastClaim: 'claimed', mode: 'live' });
  });

  test('pay out on tap: every claim answer goes to pullCoins once, for the account that tapped', async () => {
    const f = fakeBadge();
    const { sync } = liveSync([
      { data: state(), error: null },
      { data: { ...state(), claimable: false, claimedCoinsTotal: 3, lastClaimDay: '2026-12-19', status: 'claimed' }, error: null }
    ]);
    const pullCoins = vi.fn(async () => true);
    const presenter = new StreakBadgePresenter(LIVE, { loadBadge: f.loadBadge, pullCoins, resolveSync: () => sync });
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    expect(pullCoins).not.toHaveBeenCalled();
    f.mounted[0]!.onClaim?.();
    f.mounted[0]!.onClaim?.();
    await flush();
    expect(pullCoins).toHaveBeenCalledTimes(1);
    expect(pullCoins).toHaveBeenCalledWith(USER, 'claimed');
  });

  test('pay out on tap, real wiring: claimed pulls the page coin sync once; a failed claim pulls nothing', async () => {
    const coinCalls: string[] = [];
    const coinTransport: LegacyAccountSyncTransport = {
      rpc: async (name) => { coinCalls.push(name); return { data: { balance: 13, levels: {} }, error: null }; }
    };
    getLegacyCoinAccountSync(USER, null, () => coinTransport);
    try {
      const claimed = liveSync([
        { data: state(), error: null },
        { data: { ...state(), claimable: false, claimedCoinsTotal: 3, lastClaimDay: '2026-12-19', status: 'claimed' }, error: null }
      ]);
      const f = fakeBadge();
      const presenter = new StreakBadgePresenter(LIVE, { loadBadge: f.loadBadge, resolveSync: () => claimed.sync });
      presenter.frame({ account: signedIn, header: HEADER, visible: true });
      await flush();
      presenter.frame({ account: signedIn, header: HEADER, visible: true });
      await flush();
      f.mounted[0]!.onClaim?.();
      await flush();
      expect(coinCalls).toEqual([LEGACY_COIN_STATE_RPC]);
      expect(findLegacyCoinAccountSync(USER)?.record().server?.balance).toBe(13);

      coinCalls.length = 0;
      const failed = liveSync([{ data: state(), error: null }, { data: null, error: { code: '500', message: 'Failed to fetch' } }]);
      const g = fakeBadge();
      const second = new StreakBadgePresenter(LIVE, { loadBadge: g.loadBadge, resolveSync: () => failed.sync });
      second.frame({ account: signedIn, header: HEADER, visible: true });
      await flush();
      second.frame({ account: signedIn, header: HEADER, visible: true });
      await flush();
      g.mounted[0]!.onClaim?.();
      await flush();
      expect(second.describe().lastClaim).toBe('failed');
      expect(coinCalls).toEqual([]);
    } finally {
      resetLegacyCoinAccountSyncsForTests();
    }
  });

  test('sample mode never pulls coins', async () => {
    const f = fakeBadge();
    const pullCoins = vi.fn(async () => true);
    const presenter = new StreakBadgePresenter({ claimReady: true, day: 7, mode: 'sample' }, { loadBadge: f.loadBadge, pullCoins });
    presenter.frame({ header: HEADER, visible: true });
    await flush();
    f.mounted[0]!.onClaim?.();
    await flush();
    expect(pullCoins).not.toHaveBeenCalled();
  });

  test('already claimed today: the badge shows the day with no coin', async () => {
    const f = fakeBadge();
    const { sync } = liveSync([{ data: state({ claimable: false, lastClaimDay: '2026-12-19' }), error: null }]);
    const presenter = new StreakBadgePresenter(LIVE, { loadBadge: f.loadBadge, resolveSync: () => sync });
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    expect(f.mounted[0]).toMatchObject({ claimReady: false, day: 6 });
  });

  test('missing function (SQL not applied): no badge, no chunk, no retry', async () => {
    const f = fakeBadge();
    const { names, sync } = liveSync([]);
    const presenter = new StreakBadgePresenter(LIVE, { loadBadge: f.loadBadge, resolveSync: () => sync });
    for (let i = 0; i < 3; i += 1) {
      presenter.frame({ account: signedIn, header: HEADER, visible: true });
      await flush();
    }
    expect(sync.stoppedBy).toBe('unavailable');
    expect(f.loadBadge).not.toHaveBeenCalled();
    expect(names).toEqual([LEGACY_STREAK_STATE_RPC]);
    presenter.notePlayCompleted(signedIn);
    await flush();
    expect(names).toHaveLength(1);
  });

  test('guest: the real gate gives no sync, so no call and no badge', async () => {
    const f = fakeBadge();
    let built = 0;
    setLegacyAccountSyncTransportFactoryForTests(() => { built += 1; return { rpc: async () => ({ data: state(), error: null }) }; });
    try {
      const presenter = new StreakBadgePresenter(LIVE, { loadBadge: f.loadBadge });
      presenter.frame({ account: guest, header: HEADER, visible: true });
      presenter.notePlayCompleted(guest);
      await flush();
      expect(built).toBe(0);
      expect(f.loadBadge).not.toHaveBeenCalled();
      expect(presenter.describe()).toMatchObject({ day: null, shown: false });
    } finally {
      setLegacyAccountSyncTransportFactoryForTests(null);
      resetLegacyStreakAccountSyncsForTests();
    }
  });

  test('an account that never finished a level shows the grey day-0 badge (R20 A; owner bug 2026-12-20)', async () => {
    const f = fakeBadge();
    const { sync } = liveSync([{ data: state({ bestStreak: 0, claimable: false, currentStreak: 0, lastPlayDay: null, playedToday: false }), error: null }]);
    const presenter = new StreakBadgePresenter(LIVE, { loadBadge: f.loadBadge, resolveSync: () => sync });
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    expect(f.loadBadge).toHaveBeenCalled();
    expect(f.mounted[0]).toMatchObject({ claimReady: false, day: 0, neverStarted: true });
  });

  test('regression for the pattern: an empty-but-valid server answer (0 / 0) is shown; only no answer or a stopped sync hides', async () => {
    // Before the answer arrives: nothing (never a made-up streak).
    const early = fakeBadge();
    const pending = liveSync([{ data: state({ bestStreak: 0, claimable: false, currentStreak: 0, lastPlayDay: null, playedToday: false }), error: null }]);
    const first = new StreakBadgePresenter(LIVE, { loadBadge: early.loadBadge, resolveSync: () => pending.sync });
    first.frame({ account: signedIn, header: HEADER, visible: true });
    expect(early.loadBadge).not.toHaveBeenCalled();
    expect(first.describe().shown).toBe(false);

    // A stopped sync (missing function) stays hidden, with or without a best streak.
    const stopped = fakeBadge();
    const gone = liveSync([]);
    const second = new StreakBadgePresenter(LIVE, { loadBadge: stopped.loadBadge, resolveSync: () => gone.sync });
    for (let i = 0; i < 3; i += 1) {
      second.frame({ account: signedIn, header: HEADER, visible: true });
      await flush();
    }
    expect(stopped.loadBadge).not.toHaveBeenCalled();

    // A server error that is retried (not a real answer) shows nothing.
    const errored = fakeBadge();
    const bad = liveSync([{ data: null, error: { code: '500', message: 'Failed to fetch' } }]);
    const third = new StreakBadgePresenter(LIVE, { loadBadge: errored.loadBadge, resolveSync: () => bad.sync });
    third.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    third.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    expect(errored.loadBadge).not.toHaveBeenCalled();
  });

  test('a broken streak (best above 0, current 0) is day 0 but not "never started"', async () => {
    const f = fakeBadge();
    const { sync } = liveSync([{ data: state({ bestStreak: 5, claimable: false, currentStreak: 0, lastPlayDay: '2026-12-10', playedToday: false }), error: null }]);
    const presenter = new StreakBadgePresenter(LIVE, { loadBadge: f.loadBadge, resolveSync: () => sync });
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    expect(f.mounted[0]).toMatchObject({ day: 0, neverStarted: false });
  });

  test('a finished level records the play; sample mode never calls anything', async () => {
    const { names, sync } = liveSync([{ data: state(), error: null }, { data: state(), error: null }]);
    const presenter = new StreakBadgePresenter(LIVE, { loadBadge: fakeBadge().loadBadge, resolveSync: () => sync });
    presenter.notePlayCompleted(signedIn);
    await flush();
    // The first sight of the account would read its state, but the queued play answers it: one call.
    expect(names).toEqual([LEGACY_STREAK_PLAY_RPC]);
    const resolveSync = vi.fn(() => sync);
    const sample = new StreakBadgePresenter({ claimReady: true, day: 7, mode: 'sample' }, { loadBadge: fakeBadge().loadBadge, resolveSync });
    sample.notePlayCompleted(signedIn);
    sample.frame({ account: signedIn, header: HEADER, visible: true });
    sample.claim();
    expect(resolveSync).not.toHaveBeenCalled();
  });

  test('hiddenReason answers "why no badge": no account, no answer yet, stopped sync; an answer (even 0 / 0) has none', async () => {
    const f = fakeBadge();
    const zero = state({ bestStreak: 0, claimable: false, currentStreak: 0, lastPlayDay: null, playedToday: false });
    const { sync } = liveSync([{ data: zero, error: null }]);
    const presenter = new StreakBadgePresenter(LIVE, { loadBadge: f.loadBadge, resolveSync: (a) => (a.snapshot?.status === 'authenticated' ? sync : null) });
    presenter.frame({ account: guest, header: HEADER, visible: true });
    expect(presenter.describe().hiddenReason).toBe('no-account');
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    expect(presenter.describe().hiddenReason).toBe('no-answer');
    await flush();
    expect(presenter.describe()).toMatchObject({ day: 0, hiddenReason: null });

    const gone = liveSync([]);
    const stopped = new StreakBadgePresenter(LIVE, { loadBadge: f.loadBadge, resolveSync: () => gone.sync });
    stopped.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    expect(stopped.describe().hiddenReason).toBe('stopped:unavailable');

    expect(new StreakBadgePresenter({ claimReady: true, day: 7, mode: 'sample' }, { loadBadge: f.loadBadge }).describe().hiddenReason).toBeNull();
  });

  test('whole pipeline, real sync: a fresh account (0 / 0) sees the day-0 badge, finishing a level records the play and lights day 1 with the claim', async () => {
    const f = fakeBadge();
    const calls: Array<{ name: string; args: unknown }> = [];
    const zero = state({ bestStreak: 0, claimable: false, currentStreak: 0, lastPlayDay: null, playedToday: false });
    const played = state({ bestStreak: 1, claimable: true, currentStreak: 1, lastPlayDay: '2026-12-20', playedToday: true, today: '2026-12-20' });
    const transport: LegacyAccountSyncTransport = {
      rpc: async (name, args) => {
        calls.push({ name, args });
        return { data: name === LEGACY_STREAK_PLAY_RPC ? played : zero, error: null };
      }
    };
    const sync = createLegacyStreakAccountSync({ scheduler, transport, userId: USER });
    const presenter = new StreakBadgePresenter(LIVE, { loadBadge: f.loadBadge, resolveSync: () => sync });
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    // The read wrote nothing and the badge is already on screen as the grey day 0.
    expect(calls.map((c) => c.name)).toEqual([LEGACY_STREAK_STATE_RPC]);
    expect(f.mounted[0]).toMatchObject({ claimReady: false, day: 0, neverStarted: true });

    presenter.notePlayCompleted(signedIn);
    await flush();
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    expect(calls.map((c) => c.name)).toEqual([LEGACY_STREAK_STATE_RPC, LEGACY_STREAK_PLAY_RPC]);
    expect(calls[1]!.args).toEqual({ p_expected_user_id: USER });
    expect(f.updates.at(-1)).toMatchObject({ claimReady: true, day: 1, neverStarted: false });
  });

  test('signing out drops the badge', async () => {
    const f = fakeBadge();
    const { sync } = liveSync([{ data: state(), error: null }]);
    const presenter = new StreakBadgePresenter(LIVE, { loadBadge: f.loadBadge, resolveSync: (a) => (a.snapshot?.status === 'authenticated' ? sync : null) });
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    presenter.frame({ account: signedIn, header: HEADER, visible: true });
    await flush();
    expect(f.mounted).toHaveLength(1);
    presenter.frame({ account: guest, header: HEADER, visible: true });
    expect(f.calls.at(-1)).toBe('hide');
    expect(presenter.describe().shown).toBe(false);
  });
});

describe('streak badge wiring stays behind the lab switch', () => {
  const scene = readFileSync(resolve(__dirname, '../../src/scenes/MenuScene.ts'), 'utf8').replace(/\r\n/g, '\n');
  test('MenuScene builds the presenter only when the lab is on, and destroys it with the scene', () => {
    expect(scene).toMatch(/this\.streakBadge = streakLab\.enabled \? new StreakBadgePresenter\(streakLab\) : null;/);
    expect(scene).toContain('this.streakBadge?.destroy();');
    expect(scene).toMatch(/if \(this\.streakBadge\) \{\s*this\.drawLegacyStreakBadge\(\);/);
    // Menu only: never over play, an overlay or the sign-in gate.
    expect(scene).toContain("visible: this.mode === 'menu' && this.overlay === 'none' && !this.authGateLocked");
  });

  test('the presenter imports the dom chunk lazily only (never in the boot bundle)', () => {
    const source = readFileSync(resolve(__dirname, '../../src/render/streakBadgePresenter.ts'), 'utf8');
    expect(source).toContain("import('../ui/streak/streakBadge')");
    expect(source).not.toMatch(/^import [^t].*ui\/streak\/streakBadge'/m);
    expect(source).not.toMatch(/localStorage|sessionStorage|fetch\(|supabase/i);
  });
});
