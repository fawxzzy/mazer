/**
 * Streak claim payout, client half (Zac's pick 2026-12-19 "Pay out on tap"; replaces SQL README decision 3, "the claim pays
 * no spendable coins"). The SERVER pays: once the payout SQL is applied, mazer_coin_state_v1 and mazer_coin_sync_v1 answer
 * `balance` = coin ledger sum + the streak row's claimed_coins_total. So the client never adds the claimed coins itself;
 * right after a claim answers it asks the account coin sync (legacyCoinSync.ts, the same LegacyCoinStore seam the coin pill
 * reads every frame) to push its queue and pull the server balance, so the new balance is there without a reload.
 *
 *  - `claimed` and `already_claimed` pull (the second heals a display that missed a claim, e.g. one made on another device).
 *  - `not_played`, `skipped` and `failed` pull nothing: nothing was paid.
 *  - No coin sync on this page yet (no maze installed since the page loaded): nothing to do. The first maze install builds
 *    one whose first refresh always syncs (it has never run), so the balance is fresh by the time the pill shows.
 *  - Before the payout SQL is applied the pulled balance simply does not include claims. The pull is the same ordinary
 *    push-then-pull a maze install runs, so nothing new can fail, show, log or lower a balance; failures stay the coin
 *    sync's quiet backoff.
 *
 * No optimistic "+N" on the balance: the client cannot tell a server balance that already includes the claim from one that
 * does not (no answer field says so, and before the SQL none ever will), so a local +N is a double count once the server
 * answers after the SQL, or a number the server never confirms before it. The coin pill only shows during play anyway (the
 * claim is on the menu), so the pull normally lands before the player can see the balance.
 *
 * Pure-ish: no Phaser, no DOM, no storage. Never throws, never rejects.
 */
import { findLegacyCoinAccountSync, type LegacyCoinAccountSync } from './legacyCoinSync';
import type { StreakClaimOutcome } from './legacyStreakSync';

/** Pure: does this claim answer change (or confirm) the account's coin balance on the server? */
export const shouldPullCoinsAfterStreakClaim = (outcome: StreakClaimOutcome): boolean =>
  outcome === 'claimed' || outcome === 'already_claimed';

/**
 * A claim answered: pull the account coin balance now when it may have changed. Resolves true when a pull was asked of a live
 * coin sync (the coin sync itself decides whether it can run: a stopped sync is a quiet no-op), false otherwise.
 */
export const pullCoinsAfterStreakClaim = async (
  userId: string,
  outcome: StreakClaimOutcome,
  find: (userId: string) => LegacyCoinAccountSync | null = findLegacyCoinAccountSync
): Promise<boolean> => {
  if (!shouldPullCoinsAfterStreakClaim(outcome)) return false;
  try {
    const sync = find(userId);
    if (sync === null) return false;
    // sync() never rejects by contract; the catch keeps a bug there away from the claim tap.
    await sync.sync();
    return true;
  } catch {
    return false;
  }
};
