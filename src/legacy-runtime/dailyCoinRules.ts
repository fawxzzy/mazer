// Daily maze coin rules, client side (MAZER-CHAL-001, lane daily-maze-a PR 2, 2026-12-24).
//
// The SERVER owns every coin: it pays them and the shown balance is always the server's `spendable`. This module only lets the
// screens say what a place is worth ("Hold this place at 00:00 UTC to earn 30 coins") and lets the stub server pay like the
// real one. Every number mirrors the APPLIED SQL (docs/ops/sql-proposals/mazer-daily-maze-20261220-v3/apply.sql, package v3) and
// tests/legacy-runtime/dailyCoinRules.test.ts parses that file, so a change on either side fails a test instead of drifting:
//   finish   c_coins_finish       10, paid once a day on the day's first finish
//   streak   c_coins_streak_*     min(max, step * (streak - 1)): day 1 +0, day 2 +2 ... day 6 and later +10
//   rank     c_rank_band_upto/_coins   first band whose upper rank fits: 1st 50, 2nd-3rd 30, 4th-10th 20, 11th-100th 10, else 0
// Ties share one rank (competition ranking 1, 2, 2, 4), so a band is read from the shared rank and every tied player gets the
// same coins. A rank coin is paid only to a rank-eligible account (server flag `rankEligible`: username, not hidden, confirmed
// address and 7 days old while the rank gate is on); everyone else still earns the finish and streak coins.
//
// Account based, never device based. Pure: no clock, no DOM, no network.

export const DAILY_COINS_FINISH = 10;
export const DAILY_COINS_STREAK_STEP = 2;
export const DAILY_COINS_STREAK_MAX = 10;
/** Upper rank of each band (inclusive), best band first. */
export const DAILY_RANK_BAND_UPTO: readonly number[] = Object.freeze([1, 3, 10, 100]);
/** Coins of each band, the same order. */
export const DAILY_RANK_BAND_COINS: readonly number[] = Object.freeze([50, 30, 20, 10]);
/** Past this rank a place earns no rank coins (and the board lists no row): the last band's upper rank. */
export const DAILY_RANK_COINS_LAST_RANK = DAILY_RANK_BAND_UPTO[DAILY_RANK_BAND_UPTO.length - 1]!;

const wholeAtLeast = (value: number, min: number): number | null => (
  typeof value === 'number' && Number.isFinite(value) && Math.floor(value) >= min ? Math.floor(value) : null
);

/** Finish coins for the day's first verified finish. */
export const dailyFinishCoins = (): number => DAILY_COINS_FINISH;

/** Streak coins for a day that makes the streak `streak` days long (1 = a streak of one: +0). An unreadable streak pays 0. */
export const dailyStreakCoins = (streak: number): number => {
  const days = wholeAtLeast(streak, 1);
  return days === null ? 0 : Math.min(DAILY_COINS_STREAK_MAX, DAILY_COINS_STREAK_STEP * (days - 1));
};

/** Rank coins for a final rank (ties already share it). Past the last band, or an unreadable rank, pays 0. */
export const dailyRankCoins = (rank: number): number => {
  const place = wholeAtLeast(rank, 1);
  if (place === null) return 0;
  for (let i = 0; i < DAILY_RANK_BAND_UPTO.length; i += 1) {
    if (place <= DAILY_RANK_BAND_UPTO[i]!) return DAILY_RANK_BAND_COINS[i]!;
  }
  return 0;
};

export interface DailyPlaceFacts {
  /** The player's rank today as the server sent it (ties share it); null when the player has no listed place. */
  readonly rank: number | null;
  /** The server's flag: this account earns rank coins and is listed. */
  readonly rankEligible: boolean;
  /** True once the day's ranks are final and paid (a settled day shows what was paid, not an offer). */
  readonly settled: boolean;
}

/**
 * What the player's CURRENT place is worth if it holds until the day's ranks are frozen. 0 = no offer: not rank-eligible, no
 * place, outside the paid bands, or the day is already settled. The line "Hold this place ..." shows only when this is > 0.
 */
export const dailyHoldPlaceCoins = (facts: DailyPlaceFacts): number => (
  facts.rankEligible && !facts.settled && facts.rank !== null ? dailyRankCoins(facts.rank) : 0
);

/** Total a day pays one account: finish + streak (first finish) + rank coins when rank-eligible. */
export const dailyDayCoins = (o: { readonly streak: number; readonly rank: number | null; readonly rankEligible: boolean }): number => (
  dailyFinishCoins() + dailyStreakCoins(o.streak) + (o.rankEligible && o.rank !== null ? dailyRankCoins(o.rank) : 0)
);
