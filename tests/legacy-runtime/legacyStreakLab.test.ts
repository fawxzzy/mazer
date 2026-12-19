import { describe, expect, test } from 'vitest';
import {
  STREAK_LAB_DEFAULT_DAY,
  STREAK_LAB_MAX_DAY,
  STREAK_LAB_STORAGE_KEY,
  readStreakLabStored,
  resolveStreakLabState,
  resolveStreakLabStateFromWindow,
  type StreakLabStorage
} from '../../src/legacy-runtime/legacyStreakLab';

const memory = (initial: Record<string, string> = {}): StreakLabStorage & { values: Map<string, string> } => {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => { values.set(key, value); },
    values
  };
};

describe('streak lab switch (default OFF)', () => {
  test('nothing asks for it: off, and nothing is written', () => {
    const storage = memory();
    expect(resolveStreakLabState({ search: '', storage })).toEqual({ claimReady: false, day: STREAK_LAB_DEFAULT_DAY, enabled: false });
    expect(storage.values.size).toBe(0);
    expect(resolveStreakLabStateFromWindow().enabled).toBe(false);
  });

  test('?lab=streak turns it on and remembers only the switch; ?lab=off clears it', () => {
    const storage = memory();
    expect(resolveStreakLabState({ search: '?lab=streak', storage }).enabled).toBe(true);
    expect([...storage.values.keys()]).toEqual([STREAK_LAB_STORAGE_KEY]);
    expect(readStreakLabStored(storage)).toBe(true);
    expect(resolveStreakLabState({ search: '', storage }).enabled).toBe(true);
    expect(resolveStreakLabState({ search: '?lab=off', storage }).enabled).toBe(false);
    expect(storage.values.size).toBe(0);
  });

  test('other labs ride along as repeated lab params', () => {
    expect(resolveStreakLabState({ search: '?lab=daily&lab=streak', storage: memory() }).enabled).toBe(true);
  });

  test('the sample day and claim are per load only and never stored', () => {
    const storage = memory();
    const state = resolveStreakLabState({ search: '?lab=streak&streakDay=30&streakClaim=off', storage });
    expect(state).toEqual({ claimReady: false, day: 30, enabled: true });
    expect([...storage.values.values()]).toEqual(['on']);
    expect(resolveStreakLabState({ search: '?lab=streak&streakDay=100', storage }).claimReady).toBe(true);
  });

  test('a broken streak (day 0) has nothing to claim; junk days fall back to the default; the day is capped', () => {
    expect(resolveStreakLabState({ search: '?lab=streak&streakDay=0', storage: memory() })).toEqual({ claimReady: false, day: 0, enabled: true });
    expect(resolveStreakLabState({ search: '?lab=streak&streakDay=abc', storage: memory() }).day).toBe(STREAK_LAB_DEFAULT_DAY);
    expect(resolveStreakLabState({ search: '?lab=streak&streakDay=-3', storage: memory() }).day).toBe(STREAK_LAB_DEFAULT_DAY);
    expect(resolveStreakLabState({ search: '?lab=streak&streakDay=999', storage: memory() }).day).toBe(STREAK_LAB_MAX_DAY);
  });

  test('throwing storage never breaks the load; the query still counts', () => {
    const broken: StreakLabStorage = {
      getItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); }
    };
    expect(resolveStreakLabState({ search: '?lab=streak', storage: broken }).enabled).toBe(true);
    expect(resolveStreakLabState({ search: '', storage: broken }).enabled).toBe(false);
  });
});
