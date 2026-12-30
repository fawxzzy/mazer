/**
 * Daily calendar: the UTC day key, the weekday, the day's seed and the size ladder. The ONLY Daily-specific numbers the
 * client holds; the maze itself is built by the Mazer Generator through DAILY_MODE_CONFIG (mazerGeneratorModes.ts), never
 * here. Pure: no imports, no DOM, no Date.now(), no Math.random().
 *
 * History: these helpers were the top half of dailyMazeCore.ts, whose other half was a second maze generator (buildDailyMaze).
 * That generator is gone from the client (Zac 2026-12-29: one Mazer Generator). The deployed Edge Function still bundles the
 * old core, frozen at supabase/functions/mazer-daily-submit/dailyMazeCore.ts until the server proposal in
 * docs/ops/sql-proposals/mazer-generator-submit-20261229/ ships; tests/legacy-runtime/dailyCalendarServerParity.test.ts pins
 * that the two copies of THESE helpers answer alike (same seed for the same day and salt).
 */

/** The server's `p_maze_version` for the live rules (the frozen core builds this version). */
export const DAILY_MAZE_VERSION = 2;

// Monday .. Sunday (UTC). Sizes are odd; Thursday and Friday share 21. This is the FROZEN v1 ladder, kept only because the
// deployed v1 server replay (and its parity test) still pins it. The game's Daily board size is DAILY_MODE_SIZE_BY_WEEKDAY
// (mazerGeneratorModes.ts, 31..37).
export const DAILY_SIZE_BY_WEEKDAY: readonly number[] = [15, 17, 19, 21, 21, 23, 25];

const SALT_PATTERN = /^[0-9a-f]{0,64}$/;
const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

// ---------------------------------------------------------------- date and seed

export const dailyDateKeyForInstant = (epochMs: number): string => {
  const date = new Date(Math.floor(epochMs / DAY_MS) * DAY_MS);
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  const d = date.getUTCDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

export const isValidDailyDateKey = (dateKey: string): boolean => {
  const match = DATE_KEY_PATTERN.exec(dateKey);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const ms = Date.UTC(year, Number(match[2]) - 1, Number(match[3]));
  return year >= 2000 && year <= 9999 && dailyDateKeyForInstant(ms) === dateKey;
};

const dateKeyToUtcMs = (dateKey: string): number => {
  const match = DATE_KEY_PATTERN.exec(dateKey);
  if (!match || !isValidDailyDateKey(dateKey)) {
    throw new Error(`Invalid daily date key: ${dateKey}`);
  }
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
};

// 0 = Monday .. 6 = Sunday (UTC).
export const dailyWeekday = (dateKey: string): number => (new Date(dateKeyToUtcMs(dateKey)).getUTCDay() + 6) % 7;

export const dailySizeForDate = (dateKey: string): number => DAILY_SIZE_BY_WEEKDAY[dailyWeekday(dateKey)] as number;

// FNV-1a, 32 bit, over UTF-16 code units (the input is ASCII).
export const dailyHash32 = (text: string): number => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
};

export const isValidDailySalt = (salt: string): boolean => typeof salt === 'string' && SALT_PATTERN.test(salt);

export const dailySeedForDate = (dateKey: string, salt = ''): number => {
  dateKeyToUtcMs(dateKey);
  if (!isValidDailySalt(salt)) {
    throw new Error('Invalid daily salt');
  }
  return dailyHash32(`mazer-daily-v${DAILY_MAZE_VERSION}:${dateKey}${salt === '' ? '' : `:${salt}`}`);
};
