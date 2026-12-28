import { describe, expect, test } from 'vitest';
import { createShiftedDate, installShiftedClock, parseClockInstant } from '../../src/testHarness/frozenClock';

describe('seeded page clock', () => {
  test('parses ISO instants and day-only values, rejects junk', () => {
    expect(parseClockInstant('2026-12-28T15:00:00Z')).toBe(Date.parse('2026-12-28T15:00:00Z'));
    expect(parseClockInstant('2026-12-28')).toBe(Date.parse('2026-12-28T12:00:00Z'));
    expect(parseClockInstant('tomorrow')).toBeNull();
    expect(parseClockInstant(null)).toBeNull();
  });

  test('shifted Date starts at the instant and keeps ticking', () => {
    const target = { Date };
    const clock = installShiftedClock(target, '2026-12-28T15:00:00Z');
    expect(clock).not.toBeNull();
    const now = target.Date.now();
    expect(Math.abs(now - Date.parse('2026-12-28T15:00:00Z'))).toBeLessThan(5000);
    expect(new target.Date() instanceof Date).toBe(true);
    expect(new target.Date('2020-01-01T00:00:00Z').getUTCFullYear()).toBe(2020);
    expect(installShiftedClock({ Date }, 'junk')).toBeNull();
  });

  test('createShiftedDate adds the offset to now()', () => {
    const Shifted = createShiftedDate(Date, 60_000);
    expect(Shifted.now() - Date.now()).toBeGreaterThanOrEqual(59_000);
  });
});
