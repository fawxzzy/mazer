import { describe, expect, it } from 'vitest';
import { dailyModeSizeForDate } from '../../src/legacy-runtime/mazerGeneratorModes';
import { buildDailyCardStats, formatDailyCountdown } from '../../src/legacy-runtime/legacyDailyCard';

// Picks D3-A (2026-12-20): the selector's Daily card carries size, streak and countdown, so one tap plays.
describe('daily card countdown', () => {
  it('counts down to 00:00 UTC', () => {
    expect(formatDailyCountdown(Date.UTC(2026, 11, 20, 0, 0, 0))).toBe('24h 00m');
    expect(formatDailyCountdown(Date.UTC(2026, 11, 20, 18, 30, 0))).toBe('5h 30m');
    expect(formatDailyCountdown(Date.UTC(2026, 11, 20, 23, 59, 30))).toBe('0h 00m');
    expect(formatDailyCountdown(Date.UTC(2026, 11, 20, 23, 58, 0))).toBe('0h 02m');
  });
});

describe('daily card stats', () => {
  const nowMs = Date.UTC(2026, 11, 20, 12, 0, 0);

  it("shows today's board size, the streak and the countdown, in that order", () => {
    const size = dailyModeSizeForDate('2026-12-20');
    expect(buildDailyCardStats({ nowMs, streak: 7 })).toEqual([
      { label: 'Size', value: `${size} x ${size}` },
      { label: 'Streak', value: '7 days' },
      { label: 'New maze in', value: '12h 00m' }
    ]);
  });

  it('one day is singular', () => {
    expect(buildDailyCardStats({ nowMs, streak: 1 }).find((s) => s.label === 'Streak')!.value).toBe('1 day');
  });

  it('no known streak (null, 0) leaves the chip out instead of showing 0', () => {
    for (const streak of [null, 0]) {
      expect(buildDailyCardStats({ nowMs, streak }).map((s) => s.label)).toEqual(['Size', 'New maze in']);
    }
  });

  it('user-visible words never say neon', () => {
    const text = JSON.stringify(buildDailyCardStats({ nowMs, streak: 3 })).toLowerCase();
    expect(text).not.toContain('neon');
  });
});
