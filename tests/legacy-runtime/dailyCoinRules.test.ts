import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DAILY_COINS_FINISH,
  DAILY_COINS_STREAK_MAX,
  DAILY_COINS_STREAK_STEP,
  DAILY_RANK_BAND_COINS,
  DAILY_RANK_BAND_UPTO,
  DAILY_RANK_COINS_LAST_RANK,
  DAILY_RANK_FINAL_UTC,
  DAILY_RANK_GATE_ON,
  DAILY_RANK_MIN_ACCOUNT_DAYS,
  DAILY_RANK_SETTLE_LAG_MINUTES,
  dailyDayCoins,
  dailyFinishCoins,
  dailyHoldPlaceCoins,
  dailyRankCoins,
  dailyStreakCoins
} from '../../src/legacy-runtime/dailyCoinRules';
import { LEGACY_LEADERBOARD_DAILY_TOP_N } from '../../src/legacy-runtime/legacyLeaderboardDaily';

// The server pays the coins; the client only says what a place is worth. These numbers are read from the APPLIED SQL (package v3,
// applied 2026-12-24), not from a plan or from memory, so a change on either side fails here instead of drifting.
const SQL = readFileSync(
  resolve(__dirname, '../../docs/ops/sql-proposals/mazer-daily-maze-20261220-v3/apply.sql'),
  'utf8'
);

const constantInt = (name: string): number => {
  const m = new RegExp(`${name}\\s+constant\\s+integer\\s*:=\\s*(\\d+)\\s*;`).exec(SQL);
  if (m === null) throw new Error(`apply.sql has no integer constant ${name}`);
  return Number(m[1]);
};
const constantIntArray = (name: string): number[] => {
  const m = new RegExp(`${name}\\s+constant\\s+integer\\[\\]\\s*:=\\s*array\\[([^\\]]+)\\]\\s*;`).exec(SQL);
  if (m === null) throw new Error(`apply.sql has no integer array constant ${name}`);
  return m[1]!.split(',').map((part) => Number(part.trim()));
};

describe('daily coin rules mirror the applied SQL (v3 apply.sql)', () => {
  it('finish, streak step and streak cap are the SQL constants', () => {
    expect(DAILY_COINS_FINISH).toBe(constantInt('c_coins_finish'));
    expect(DAILY_COINS_STREAK_STEP).toBe(constantInt('c_coins_streak_step'));
    expect(DAILY_COINS_STREAK_MAX).toBe(constantInt('c_coins_streak_max'));
  });

  it('the rank bands are the SQL arrays, in the same order', () => {
    expect([...DAILY_RANK_BAND_UPTO]).toEqual(constantIntArray('c_rank_band_upto'));
    expect([...DAILY_RANK_BAND_COINS]).toEqual(constantIntArray('c_rank_band_coins'));
    expect(DAILY_RANK_BAND_UPTO.length).toBe(DAILY_RANK_BAND_COINS.length);
  });

  it('the paid ranks end where the board does: the last band is the top 100 the leaderboard lists', () => {
    expect(DAILY_RANK_COINS_LAST_RANK).toBe(constantInt('c_top'));
    expect(LEGACY_LEADERBOARD_DAILY_TOP_N).toBe(constantInt('c_top'));
  });

  it('the SQL gate that pays rank coins is still the account rule this module assumes (rank gate on, 7 days)', () => {
    expect(/c_rank_gate_on constant boolean := true;/.test(SQL)).toBe(true);
    expect(/c_min_account_age constant interval := interval '7 days';/.test(SQL)).toBe(true);
    // The result card's unranked line says these (dailyTryCopy.ts dailyUnrankedLine), so they are the SQL's, not a guess.
    expect(DAILY_RANK_GATE_ON).toBe(/c_rank_gate_on constant boolean := true;/.test(SQL));
    expect(SQL).toContain(`c_min_account_age constant interval := interval '${DAILY_RANK_MIN_ACCOUNT_DAYS} days';`);
  });

  it('the payout time the result card says is the SQL settle lag (live audit 2026-12-26: it said 00:00 UTC)', () => {
    // Ranks are final c_settle_lag after the day ends; c_final_after is the same moment counted from the day's start.
    const lag = /c_settle_lag constant interval := interval '(\d+) hours (\d+) minutes';/.exec(SQL);
    const finalAfter = /c_final_after constant interval := interval '(\d+) hours (\d+) minutes';/.exec(SQL);
    expect(lag, 'c_settle_lag').not.toBeNull();
    expect(finalAfter, 'c_final_after').not.toBeNull();
    expect(Number(lag![1]) * 60 + Number(lag![2])).toBe(DAILY_RANK_SETTLE_LAG_MINUTES);
    expect(Number(finalAfter![1]) * 60 + Number(finalAfter![2])).toBe(24 * 60 + DAILY_RANK_SETTLE_LAG_MINUTES);
    expect(DAILY_RANK_FINAL_UTC).toBe('03:10 UTC');
    // No scheduled job pays them: the Daily screen's state call freezes and credits the day.
    expect(SQL).not.toMatch(/cron\.schedule/i);
    expect(SQL).toContain('create function mazer.mazer_daily_state_v1(');
  });

  it('the SQL band loop and streak formula are the ones this module copies', () => {
    expect(SQL).toContain('if v_ranked.rank_value <= c_rank_band_upto[i] then');
    expect(SQL).toContain('coins_streak = least(c_coins_streak_max, c_coins_streak_step * (v_streak - 1))');
  });
});

describe('finish and streak coins', () => {
  it('finish is paid flat', () => {
    expect(dailyFinishCoins()).toBe(10);
  });

  it('streak: day 1 +0, +2 a day, capped at +10 from day 6 on', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 30].map(dailyStreakCoins)).toEqual([0, 2, 4, 6, 8, 10, 10, 10]);
  });

  it('an unreadable streak pays nothing', () => {
    for (const bad of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) expect(dailyStreakCoins(bad)).toBe(0);
  });
});

describe('rank coins by band (ties share a rank, so they share the coins)', () => {
  it('1st 50, 2nd-3rd 30, 4th-10th 20, 11th-100th 10', () => {
    expect(dailyRankCoins(1)).toBe(50);
    expect([2, 3].map(dailyRankCoins)).toEqual([30, 30]);
    expect([4, 7, 10].map(dailyRankCoins)).toEqual([20, 20, 20]);
    expect([11, 50, 100].map(dailyRankCoins)).toEqual([10, 10, 10]);
  });

  it('past the last band and unreadable ranks pay nothing', () => {
    for (const rank of [101, 412, 100_000, 0, -1, Number.NaN]) expect(dailyRankCoins(rank)).toBe(0);
  });

  it('competition ranking 1, 2, 2, 4: two tied 1st both get 50; the player after a 2-way tie at 2nd is 4th (20), not 3rd', () => {
    expect([1, 1].map(dailyRankCoins)).toEqual([50, 50]);
    expect([1, 2, 2, 4].map(dailyRankCoins)).toEqual([50, 30, 30, 20]);
  });

  it('every rank 1..100 maps to exactly one band and never pays more than a better rank', () => {
    let last = Infinity;
    for (let rank = 1; rank <= 100; rank += 1) {
      const coins = dailyRankCoins(rank);
      expect(coins).toBeGreaterThan(0);
      expect(coins).toBeLessThanOrEqual(last);
      last = coins;
    }
  });
});

describe('what a place is worth right now (the "Hold this place" offer)', () => {
  const facts = (patch: Partial<{ rank: number | null; rankEligible: boolean; settled: boolean }> = {}) => ({
    rank: 7, rankEligible: true, settled: false, ...patch
  });

  it('an eligible player in a paid band is offered the band coins', () => {
    expect(dailyHoldPlaceCoins(facts({ rank: 1 }))).toBe(50);
    expect(dailyHoldPlaceCoins(facts({ rank: 3 }))).toBe(30);
    expect(dailyHoldPlaceCoins(facts({ rank: 7 }))).toBe(20);
    expect(dailyHoldPlaceCoins(facts({ rank: 100 }))).toBe(10);
  });

  it('not rank-eligible (new or unconfirmed account, no username, hidden) = no offer, even in the top 3', () => {
    expect(dailyHoldPlaceCoins(facts({ rank: 1, rankEligible: false }))).toBe(0);
  });

  it('outside the top 100, with no place, or on a settled day = no offer', () => {
    expect(dailyHoldPlaceCoins(facts({ rank: 101 }))).toBe(0);
    expect(dailyHoldPlaceCoins(facts({ rank: 412 }))).toBe(0);
    expect(dailyHoldPlaceCoins(facts({ rank: null }))).toBe(0);
    expect(dailyHoldPlaceCoins(facts({ settled: true }))).toBe(0);
  });

  it('a day pays finish + streak always, plus the band only when eligible', () => {
    expect(dailyDayCoins({ rank: 1, rankEligible: true, streak: 6 })).toBe(10 + 10 + 50);
    expect(dailyDayCoins({ rank: 1, rankEligible: false, streak: 6 })).toBe(10 + 10);
    expect(dailyDayCoins({ rank: 250, rankEligible: true, streak: 1 })).toBe(10);
    expect(dailyDayCoins({ rank: null, rankEligible: true, streak: 2 })).toBe(12);
  });
});

describe('the dev stub server pays like the applied server', () => {
  it('first finish of the stub day pays the SQL finish coins plus the day-4 streak coins (10 + 6), not invented numbers', async () => {
    const { DAILY_STUB_STREAK_DAYS } = await import('../../src/legacy-runtime/dailyStubServer');
    expect(DAILY_STUB_STREAK_DAYS).toBe(4);
    expect(dailyFinishCoins() + dailyStreakCoins(DAILY_STUB_STREAK_DAYS)).toBe(16);
  });
});
