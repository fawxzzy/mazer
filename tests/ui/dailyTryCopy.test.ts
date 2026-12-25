import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DAILY_MAX_PAID_RETRIES, DAILY_MAX_TRIES_PER_DAY, DAILY_RETRY_COST_COINS } from '../../src/legacy-runtime/dailyRetryContract';
import { DAILY_CAP_LINE, DAILY_TRY_COPY, dailyHoldPlaceLine, dailyNoticeLine, dailyRankLine, dailyTimeLeftLine } from '../../src/ui/daily/dailyTryCopy';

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

describe('dailyHoldPlaceLine', () => {
  const f = (rank: number | null, rankEligible = true, settled = false) => ({ rank, rankEligible, settled });
  it('says the band coins, singular only never (the smallest band is 10)', () => {
    expect(dailyHoldPlaceLine(f(1))).toBe('Hold this place at 00:00 UTC to earn 50 coins');
    expect(dailyHoldPlaceLine(f(2))).toBe('Hold this place at 00:00 UTC to earn 30 coins');
    expect(dailyHoldPlaceLine(f(4))).toBe('Hold this place at 00:00 UTC to earn 20 coins');
    expect(dailyHoldPlaceLine(f(100))).toBe('Hold this place at 00:00 UTC to earn 10 coins');
  });
  it('no line when not eligible, unplaced, outside the paid places or settled', () => {
    expect(dailyHoldPlaceLine(f(1, false))).toBeNull();
    expect(dailyHoldPlaceLine(f(null))).toBeNull();
    expect(dailyHoldPlaceLine(f(101))).toBeNull();
    expect(dailyHoldPlaceLine(f(3, true, true))).toBeNull();
  });
  it('the message inventory lists the line', () => {
    expect(doc('docs/ops/MAZER-PLAYER-MESSAGE-INVENTORY-2026-11-05.md')).toContain('Hold this place at 00:00 UTC to earn {} coins');
  });
});
