import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  LEGACY_COIN_STATE_RPC,
  type LegacyAccountSyncRpcName,
  type LegacyAccountSyncRpcResult,
  type LegacyAccountSyncTransport
} from '../../src/legacy-runtime/legacyAccountSyncTransport';
import {
  createLegacyAccountCoinStore,
  createLegacyCoinAccountSync,
  findLegacyCoinAccountSync,
  getLegacyCoinAccountSync,
  resetLegacyCoinAccountSyncsForTests,
  type CoinSyncScheduler,
  type LegacyCoinAccountSync
} from '../../src/legacy-runtime/legacyCoinSync';
import { pullCoinsAfterStreakClaim, shouldPullCoinsAfterStreakClaim } from '../../src/legacy-runtime/legacyStreakCoinPayout';
import type { StreakClaimOutcome } from '../../src/legacy-runtime/legacyStreakSync';

const USER = '00000000-0000-4000-8000-0000000000b7';
const LEDGER = 10;

/**
 * A fake of mazer_coin_state_v1. `paysClaims` = the payout SQL is applied (balance = ledger sum + claimed_coins_total);
 * false = today's live function (ledger sum only). `claimed` is the streak row's claimed_coins_total.
 */
const fakeCoinServer = (options: { paysClaims: boolean; claimed?: number; failWith?: { code?: string; message: string } | null }) => {
  const calls: LegacyAccountSyncRpcName[] = [];
  const server = { claimed: options.claimed ?? 0, failWith: options.failWith ?? null, paysClaims: options.paysClaims };
  let gate: Promise<void> | null = null;
  const transport: LegacyAccountSyncTransport = {
    rpc: async (name): Promise<LegacyAccountSyncRpcResult> => {
      calls.push(name);
      if (gate) await gate;
      if (server.failWith) return { data: null, error: server.failWith };
      return { data: { balance: LEDGER + (server.paysClaims ? server.claimed : 0), levels: { 2: LEDGER } }, error: null };
    }
  };
  const hold = (): (() => void) => {
    let release: () => void = () => undefined;
    gate = new Promise<void>((done) => { release = () => { gate = null; done(); }; });
    return release;
  };
  return { calls, hold, server, transport };
};

const idleScheduler: CoinSyncScheduler = { clearTimeout: () => undefined, setTimeout: () => 1 };
const flush = async (): Promise<void> => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
const statePulls = (calls: readonly string[]): number => calls.filter((name) => name === LEGACY_COIN_STATE_RPC).length;

const coinSync = (transport: LegacyAccountSyncTransport): LegacyCoinAccountSync =>
  createLegacyCoinAccountSync({ scheduler: idleScheduler, storage: null, transport, userId: USER });

afterEach(() => {
  resetLegacyCoinAccountSyncsForTests();
  vi.restoreAllMocks();
});

describe('pay out on tap: which claim answers pull the coin balance', () => {
  test('claimed and already_claimed pull; not_played, skipped and failed do not', () => {
    const table: Record<StreakClaimOutcome, boolean> = { already_claimed: true, claimed: true, failed: false, not_played: false, skipped: false };
    for (const [outcome, pulls] of Object.entries(table)) expect([outcome, shouldPullCoinsAfterStreakClaim(outcome as StreakClaimOutcome)]).toEqual([outcome, pulls]);
  });
});

describe('pullCoinsAfterStreakClaim (against a real account coin sync)', () => {
  test('claimed: exactly one coin state pull, and the shown balance is the server balance (no double count)', async () => {
    const fake = fakeCoinServer({ claimed: 3, paysClaims: true });
    const sync = coinSync(fake.transport);
    const store = createLegacyAccountCoinStore(sync, null);
    expect(await pullCoinsAfterStreakClaim(USER, 'claimed', () => sync)).toBe(true);
    expect(statePulls(fake.calls)).toBe(1);
    // The server already counts the 3 claimed coins: the client shows 13, never 16.
    expect(store.balance()).toBe(LEDGER + 3);
    // A second answer for the same day (a double tap healed by already_claimed) does not add again.
    expect(await pullCoinsAfterStreakClaim(USER, 'already_claimed', () => sync)).toBe(true);
    expect(statePulls(fake.calls)).toBe(2);
    expect(store.balance()).toBe(LEDGER + 3);
  });

  test('already_claimed heals a stale display (a claim made elsewhere)', async () => {
    const fake = fakeCoinServer({ claimed: 0, paysClaims: true });
    const sync = coinSync(fake.transport);
    const store = createLegacyAccountCoinStore(sync, null);
    await sync.sync();
    expect(store.balance()).toBe(LEDGER);
    fake.server.claimed = 6;
    expect(await pullCoinsAfterStreakClaim(USER, 'already_claimed', () => sync)).toBe(true);
    expect(store.balance()).toBe(LEDGER + 6);
  });

  test.each(['not_played', 'skipped', 'failed'] as const)('%s: no pull, no call, balance untouched', async (outcome) => {
    const fake = fakeCoinServer({ claimed: 3, paysClaims: true });
    const sync = coinSync(fake.transport);
    const find = vi.fn(() => sync);
    expect(await pullCoinsAfterStreakClaim(USER, outcome, find)).toBe(false);
    expect(find).not.toHaveBeenCalled();
    expect(fake.calls).toEqual([]);
  });

  test('before the payout SQL: the pull shows the ledger balance only (no +3, never lower than before)', async () => {
    const fake = fakeCoinServer({ claimed: 3, paysClaims: false });
    const sync = coinSync(fake.transport);
    const store = createLegacyAccountCoinStore(sync, null);
    await sync.sync();
    const before = store.balance();
    expect(await pullCoinsAfterStreakClaim(USER, 'claimed', () => sync)).toBe(true);
    expect(store.balance()).toBe(before);
    expect(store.balance()).toBe(LEDGER);
  });

  test('offline: quiet (no throw, no console), the balance stays, the coin sync backs off', async () => {
    const consoleSpies = (['error', 'warn', 'log', 'info'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
    const fake = fakeCoinServer({ claimed: 3, paysClaims: true });
    const sync = coinSync(fake.transport);
    const store = createLegacyAccountCoinStore(sync, null);
    await sync.sync();
    fake.server.failWith = { message: 'Failed to fetch' };
    await expect(pullCoinsAfterStreakClaim(USER, 'claimed', () => sync)).resolves.toBe(true);
    expect(store.balance()).toBe(LEDGER + 3);
    expect(sync.phase).toBe('backoff');
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });

  test('a claim answer during a running sync still ends with a pull after the claim', async () => {
    const fake = fakeCoinServer({ claimed: 0, paysClaims: true });
    const sync = coinSync(fake.transport);
    const store = createLegacyAccountCoinStore(sync, null);
    const release = fake.hold();
    const running = sync.sync();
    await flush();
    // The claim lands on the server while that pull is in flight.
    fake.server.claimed = 3;
    const pulled = pullCoinsAfterStreakClaim(USER, 'claimed', () => sync);
    release();
    await running;
    expect(await pulled).toBe(true);
    expect(statePulls(fake.calls)).toBe(2);
    expect(store.balance()).toBe(LEDGER + 3);
  });

  test('no coin sync on this page yet: nothing to do (the first maze install pulls), never creates one', async () => {
    expect(findLegacyCoinAccountSync(USER)).toBeNull();
    expect(await pullCoinsAfterStreakClaim(USER, 'claimed')).toBe(false);
    expect(findLegacyCoinAccountSync(USER)).toBeNull();
  });

  test('the default lookup finds the page coin sync for that account only', async () => {
    const fake = fakeCoinServer({ claimed: 3, paysClaims: true });
    const sync = getLegacyCoinAccountSync(USER, null, () => fake.transport);
    expect(findLegacyCoinAccountSync(USER)).toBe(sync);
    expect(await pullCoinsAfterStreakClaim('00000000-0000-4000-8000-0000000000c8', 'claimed')).toBe(false);
    expect(fake.calls).toEqual([]);
    expect(await pullCoinsAfterStreakClaim(USER, 'claimed')).toBe(true);
    expect(statePulls(fake.calls)).toBe(1);
  });

  test('a lookup that throws stays quiet', async () => {
    await expect(pullCoinsAfterStreakClaim(USER, 'claimed', () => { throw new Error('bug'); })).resolves.toBe(false);
  });
});
