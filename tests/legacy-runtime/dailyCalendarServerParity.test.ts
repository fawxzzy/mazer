import { describe, expect, it } from 'vitest';
import * as client from '../../src/legacy-runtime/dailyCalendar';
import * as server from '../../supabase/functions/mazer-daily-submit/dailyMazeCore';

// One Mazer Generator (Zac 2026-12-29): the client holds only the calendar half of the old daily core. The deployed Edge Function
// still bundles the frozen server copy, so the two copies of the shared helpers must answer alike for every day and salt.
const DAYS = ['2026-12-28', '2026-12-29', '2027-01-03', '2027-02-28', '2028-02-29', '2030-12-31'];
const SALTS = ['', '0', 'a1b2c3d4e5f60718', 'f'.repeat(64)];

describe('daily calendar: client helpers equal the frozen server core', () => {
  it('the version and the live size ladder are the same numbers', () => {
    expect(client.DAILY_MAZE_VERSION).toBe(server.DAILY_MAZE_VERSION);
    expect([...client.DAILY_SIZE_BY_WEEKDAY]).toEqual([...server.DAILY_SIZE_BY_WEEKDAY]);
  });

  it('weekday, size, hash, salt check and key validity answer alike', () => {
    for (const day of DAYS) {
      expect(client.isValidDailyDateKey(day)).toBe(server.isValidDailyDateKey(day));
      expect(client.dailyWeekday(day)).toBe(server.dailyWeekday(day));
      expect(client.dailySizeForDate(day)).toBe(server.dailySizeForDate(day));
    }
    for (const bad of ['', '2026-13-01', '2026-02-30', 'x', '2026-1-1']) {
      expect(client.isValidDailyDateKey(bad)).toBe(server.isValidDailyDateKey(bad));
    }
    for (const salt of [...SALTS, 'XYZ', 'g'.repeat(8), 'f'.repeat(65)]) {
      expect(client.isValidDailySalt(salt)).toBe(server.isValidDailySalt(salt));
    }
    for (const text of ['', 'a', '2026-12-29', 'daily|2026-12-29|abc']) expect(client.dailyHash32(text)).toBe(server.dailyHash32(text));
  });

  it('the seed of a day (with and without a salt) is the same number', () => {
    for (const day of DAYS) for (const salt of SALTS) expect(client.dailySeedForDate(day, salt)).toBe(server.dailySeedForDate(day, salt));
  });

  it('the UTC day key of an instant is the same', () => {
    for (const ms of [0, 1_766_966_400_000, 1_766_966_399_999, 1_798_761_599_999]) {
      expect(client.dailyDateKeyForInstant(ms)).toBe(server.dailyDateKeyForInstant(ms));
    }
  });
});
