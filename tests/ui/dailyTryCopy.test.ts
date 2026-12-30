import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DAILY_MAX_PAID_RETRIES, DAILY_MAX_TRIES_PER_DAY, DAILY_RETRY_COST_COINS } from '../../src/legacy-runtime/dailyRetryContract';
import { DAILY_RANK_FINAL_UTC, DAILY_RANK_GATE_ON, DAILY_RANK_MIN_ACCOUNT_DAYS } from '../../src/legacy-runtime/dailyCoinRules';
import { DAILY_CAP_LINE, DAILY_TRY_COPY, DAILY_UNAVAILABLE_COPY, dailyCoinsEarnedLine, dailyHoldPlaceLine, dailyNoticeLine, dailyRankLine, dailyTimeLeftLine, dailyUnavailableKind, dailyUnrankedLine } from '../../src/ui/daily/dailyTryCopy';

// Login streak (2026-12-27, review of #951 item 6): "streak" means the login streak only. The Daily's own coins_streak
// payout is summed into one "+N coins" line (dailyRedoResults.ts) and is never labelled "streak" anywhere a player sees.
describe('Daily coins label never calls the Daily coins_streak payout "streak"', () => {
  it('the earned line is a plain coin count', () => {
    for (const n of [1, 2, 12]) expect(dailyCoinsEarnedLine(n)).not.toMatch(/streak/i);
    expect(dailyCoinsEarnedLine(12)).toMatch(/^\+12 /);
  });
  it('the screen sums finish + streak coins into that one line, and no Daily copy names coinsStreak', () => {
    const screen = readFileSync(resolve(__dirname, '../../src/ui/daily/dailyRedoResults.ts'), 'utf8');
    expect(screen).toContain('dailyCoinsEarnedLine(earned)');
    expect(screen).toMatch(/const earned = last \? \(last\.coinsFinish \?\? 0\) \+ \(last\.coinsStreak \?\? 0\) : 0;/);
    const copy = readFileSync(resolve(__dirname, '../../src/ui/daily/dailyTryCopy.ts'), 'utf8');
    expect(copy).not.toMatch(/coinsStreak|streak coins|streak bonus/i);
  });
});

// Lane DAILY-CLIENT (2026-12-20): one cost and one cap on every surface. The in-app copy is built from the contract,
// and the ops doc and the player-message inventory must state the same numbers (so a contract change cannot leave
// stale words), plus "never refunded".
const root = resolve(__dirname, '../..');
const doc = (path: string): string => readFileSync(resolve(root, path), 'utf8');
const section = (text: string, heading: string): string => {
  const start = text.indexOf(heading);
  expect(start, heading).toBeGreaterThanOrEqual(0);
  const rest = text.slice(start + heading.length);
  const next = rest.search(/\n#{2,3} /);
  return next < 0 ? rest : rest.slice(0, next);
};

describe('daily try copy', () => {
  it('the help lines say the contract numbers', () => {
    const help = DAILY_TRY_COPY.helpLines.join(' ');
    expect(help).toContain(`for ${DAILY_RETRY_COST_COINS} coins`);
    expect(help).toContain(`${DAILY_MAX_PAID_RETRIES} paid tries a day, so ${DAILY_MAX_TRIES_PER_DAY} tries in all`);
    expect(help).toContain('never refunded');
    expect(DAILY_CAP_LINE).toContain(`all ${DAILY_MAX_TRIES_PER_DAY} tries`);
  });

  it('the ops doc and the message inventory state the same cost, cap and refund rule', () => {
    const surfaces = [
      doc('docs/ops/MAZER-DAILY-MAZE.md').split('\n').find((line) => line.includes('Try Again') && line.includes('refunded')) ?? '',
      section(doc('docs/ops/MAZER-PLAYER-MESSAGE-INVENTORY-2026-11-05.md'), '### 4j. Daily maze Enter / Try Again')
    ];
    for (const s of surfaces) {
      expect(s).toContain(`${DAILY_RETRY_COST_COINS} coins`);
      expect(s).toContain(`${DAILY_MAX_PAID_RETRIES} paid tries`);
      expect(s).toContain(`${DAILY_MAX_TRIES_PER_DAY} tries in all`);
      expect(s).toMatch(/never refunded/);
    }
  });

  it('rank, time and notice lines', () => {
    expect(dailyRankLine(2, 1234, false)).toBe('Right now you are 2nd of 1,234');
    expect(dailyRankLine(1, 9, true)).toBe('You finished 1st of 9');
    expect(dailyTimeLeftLine(61_001)).toBe('Time left 1:02');
    expect(dailyTimeLeftLine(-5)).toBe('Time left 0:00');
    expect(dailyNoticeLine('network', null)).toContain('never charged twice');
    expect(dailyNoticeLine('not-enough-coins', 2)).toBe('Try Again costs 5 coins. You have 2 coins.');
  });

  it('no line reads as an error or a failure to the player', () => {
    const lines = [
      ...Object.values(DAILY_TRY_COPY).flat(),
      ...(['wrong-day', 'maze-version', 'no-first-try', 'retry-cap', 'not-enough-coins', 'network', 'account', 'unavailable', 'payload', 'stale', 'kept', 'bad-answer'] as const)
        .map((k) => dailyNoticeLine(k, 1))
    ];
    for (const line of lines) expect(line).not.toMatch(/\b(error|failed|invalid)\b/i);
  });
});

// Live audit 2026-12-26: a finisher with a username but no place was told the board "lists players with a username".
describe('the unranked finisher line says the true reason', () => {
  it('no username: the board lists names, choose one in Profile', () => {
    expect(dailyUnrankedLine({ hasUsername: false })).toBe(DAILY_TRY_COPY.unrankedNoName);
    expect(DAILY_TRY_COPY.unrankedNoName).toContain('username');
    expect(DAILY_TRY_COPY.unrankedNoName).toContain('Profile');
  });

  it('a username but not listed: the account rule from the applied SQL, never the username claim', () => {
    const line = dailyUnrankedLine({ hasUsername: true });
    expect(line).toBe(DAILY_TRY_COPY.unrankedNamed);
    expect(line).not.toContain('lists players with a username');
    expect(DAILY_RANK_GATE_ON).toBe(true);
    expect(line).toContain(`${DAILY_RANK_MIN_ACCOUNT_DAYS} days old`);
    expect(line).toContain('confirmed email');
    expect(line).toContain('before the try');
    expect(dailyUnrankedLine(null)).toBe(line);
  });

  it('both lines say the finish still counts or how to rank, and promise no coins', () => {
    for (const line of [DAILY_TRY_COPY.unrankedNoName, DAILY_TRY_COPY.unrankedNamed]) {
      expect(line).not.toMatch(/coin/i);
      expect(line.length).toBeLessThanOrEqual(150);
    }
  });

  it('the ops doc and the message inventory list both lines', () => {
    const inventory = doc('docs/ops/MAZER-PLAYER-MESSAGE-INVENTORY-2026-11-05.md');
    const ops = doc('docs/ops/MAZER-DAILY-MAZE.md');
    for (const line of [DAILY_TRY_COPY.unrankedNoName, DAILY_TRY_COPY.unrankedNamed]) {
      expect(inventory).toContain(line);
      expect(ops.replace(/'/g, '’')).toContain(line);
    }
  });
});

describe('dailyHoldPlaceLine', () => {
  const f = (rank: number | null, rankEligible = true, settled = false) => ({ rank, rankEligible, settled });
  const when = 'Places lock at 03:10 UTC after the day ends; the coins are yours the next time you open the Daily.';
  it('says the band coins, singular only never (the smallest band is 10)', () => {
    expect(dailyHoldPlaceLine(f(1))).toBe(`Hold this place to earn 50 coins. ${when}`);
    expect(dailyHoldPlaceLine(f(2))).toBe(`Hold this place to earn 30 coins. ${when}`);
    expect(dailyHoldPlaceLine(f(4))).toBe(`Hold this place to earn 20 coins. ${when}`);
    expect(dailyHoldPlaceLine(f(100))).toBe(`Hold this place to earn 10 coins. ${when}`);
  });
  // Live audit 2026-12-26: the line said "Hold this place at 00:00 UTC", but nothing is paid at 00:00. The time comes from ONE
  // constant (DAILY_RANK_FINAL_UTC, pinned to the SQL's c_settle_lag in dailyCoinRules.test.ts), never typed into a line.
  it('the payout time is the shared constant, and no player text or doc still says the old midnight payout', () => {
    expect(DAILY_RANK_FINAL_UTC).toBe('03:10 UTC');
    expect(dailyHoldPlaceLine(f(1))).toContain(DAILY_RANK_FINAL_UTC);
    expect(doc('src/ui/daily/dailyTryCopy.ts')).not.toMatch(/\d\d:\d\d UTC/);
    for (const file of ['docs/ops/MAZER-PLAYER-MESSAGE-INVENTORY-2026-11-05.md', 'docs/ops/MAZER-DAILY-MAZE.md', 'src/ui/daily/dailyTryCopy.ts', 'src/legacy-runtime/dailyCoinRules.ts']) {
      expect(doc(file), file).not.toMatch(/at 00:00 UTC to earn/);
    }
  });
  it('no line when not eligible, unplaced, outside the paid places or settled', () => {
    expect(dailyHoldPlaceLine(f(1, false))).toBeNull();
    expect(dailyHoldPlaceLine(f(null))).toBeNull();
    expect(dailyHoldPlaceLine(f(101))).toBeNull();
    expect(dailyHoldPlaceLine(f(3, true, true))).toBeNull();
  });
  it('the message inventory lists the line', () => {
    expect(doc('docs/ops/MAZER-PLAYER-MESSAGE-INVENTORY-2026-11-05.md')).toContain(`Hold this place to earn {} coins. ${when}`);
  });
});

// Review 2026-12-25: every reason the Daily screen cannot start has words that match the live state.
describe('daily unavailable copy by reason', () => {
  it('maps each fallback reason to the honest screen', () => {
    expect(dailyUnavailableKind('guest')).toBe('sign-in');
    expect(dailyUnavailableKind('account')).toBe('session');
    expect(dailyUnavailableKind('network')).toBe('offline');
    for (const reason of ['unavailable', 'payload', 'bad-answer', null, undefined] as const) expect(dailyUnavailableKind(reason)).toBe('closed');
  });

  it('only the closed screen says "not open yet"; sign-in reasons carry a Sign in action; nothing promises a later update or shows red', () => {
    for (const [kind, copy] of Object.entries(DAILY_UNAVAILABLE_COPY)) {
      expect(`${copy.title} ${copy.hint}`).not.toMatch(/later|soon update|comes in|error|failed|oops/i);
      if (kind !== 'closed') expect(`${copy.title} ${copy.hint}`).not.toMatch(/not open yet/i);
      expect(copy.action === 'Sign in').toBe(kind === 'sign-in' || kind === 'session');
    }
    expect(DAILY_UNAVAILABLE_COPY['sign-in'].title).toBe('Sign in to play the Daily');
  });

  it('the guest invite does not say "no try was used" (a signed-out player never had one); the other screens still reassure', () => {
    expect(DAILY_UNAVAILABLE_COPY['sign-in'].hint).not.toMatch(/no try was used|Nothing was started/);
    expect(DAILY_UNAVAILABLE_COPY['sign-in'].hint).toContain('go with your account');
    for (const kind of ['closed', 'offline', 'session'] as const) {
      expect(DAILY_UNAVAILABLE_COPY[kind].hint).toContain('no try was used');
    }
  });
});
