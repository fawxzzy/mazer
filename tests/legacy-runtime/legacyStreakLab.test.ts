import { describe, expect, test } from 'vitest';
import {
  STREAK_BUILD_DEFAULT,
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

describe('streak mode (build default ON = live server data, Zac 2026-12-19)', () => {
  test('the shipped build default is on', () => {
    expect(STREAK_BUILD_DEFAULT).toBe(true);
  });

  test('nothing asks for anything: live (never sample), and nothing is written', () => {
    const storage = memory();
    expect(resolveStreakLabState({ search: '', storage })).toEqual({ claimMode: 'auto', claimReady: false, day: STREAK_LAB_DEFAULT_DAY, enabled: true, mode: 'live' });
    expect(storage.values.size).toBe(0);
    expect(resolveStreakLabStateFromWindow().mode).toBe('live');
  });

  test('a build with the default off stays off unless the switch says on (then live, not sample)', () => {
    const storage = memory();
    expect(resolveStreakLabState({ buildDefault: false, search: '', storage }).mode).toBe('off');
    expect(resolveStreakLabState({ buildDefault: false, search: '?lab=streak', storage }).mode).toBe('live');
    expect(resolveStreakLabState({ buildDefault: false, search: '', storage }).mode).toBe('live');
  });

  test('?lab=streak alone remembers only the switch and is live; ?lab=off clears it and turns the badge off for this load', () => {
    const storage = memory();
    expect(resolveStreakLabState({ search: '?lab=streak', storage }).mode).toBe('live');
    expect([...storage.values.keys()]).toEqual([STREAK_LAB_STORAGE_KEY]);
    expect(readStreakLabStored(storage)).toBe(true);
    const off = resolveStreakLabState({ search: '?lab=off', storage });
    expect(off).toMatchObject({ enabled: false, mode: 'off' });
    expect(storage.values.size).toBe(0);
    expect(resolveStreakLabState({ search: '', storage }).mode).toBe('live');
  });

  test('sample data needs ?lab=streak in the URL plus a sample param; a stored switch alone never shows a fake streak', () => {
    const storage = memory({ [STREAK_LAB_STORAGE_KEY]: 'on' });
    expect(resolveStreakLabState({ search: '', storage }).mode).toBe('live');
    expect(resolveStreakLabState({ search: '?streakDay=30', storage }).mode).toBe('live');
    expect(resolveStreakLabState({ search: '?lab=streak&streakDay=30', storage })).toEqual({ claimMode: 'auto', claimReady: true, day: 30, enabled: true, mode: 'sample' });
    expect(resolveStreakLabState({ search: '?lab=streak&streakClaim=off', storage })).toEqual({ claimMode: 'auto', claimReady: false, day: STREAK_LAB_DEFAULT_DAY, enabled: true, mode: 'sample' });
  });

  test('other labs ride along as repeated lab params', () => {
    expect(resolveStreakLabState({ search: '?lab=daily&lab=streak&streakDay=3', storage: memory() }).mode).toBe('sample');
  });

  test('the sample day and claim are per load only and never stored', () => {
    const storage = memory();
    const state = resolveStreakLabState({ search: '?lab=streak&streakDay=30&streakClaim=off', storage });
    expect(state).toEqual({ claimMode: 'auto', claimReady: false, day: 30, enabled: true, mode: 'sample' });
    expect([...storage.values.values()]).toEqual(['on']);
    expect(resolveStreakLabState({ search: '?lab=streak&streakDay=100', storage }).claimReady).toBe(true);
  });

  test('a broken streak (day 0) has nothing to claim; junk days fall back to the default; the day is capped', () => {
    expect(resolveStreakLabState({ search: '?lab=streak&streakDay=0', storage: memory() })).toEqual({ claimMode: 'auto', claimReady: false, day: 0, enabled: true, mode: 'sample' });
    expect(resolveStreakLabState({ search: '?lab=streak&streakDay=abc', storage: memory() }).day).toBe(STREAK_LAB_DEFAULT_DAY);
    expect(resolveStreakLabState({ search: '?lab=streak&streakDay=-3', storage: memory() }).day).toBe(STREAK_LAB_DEFAULT_DAY);
    expect(resolveStreakLabState({ search: '?lab=streak&streakDay=999', storage: memory() }).day).toBe(STREAK_LAB_MAX_DAY);
  });

  test('live mode never carries a sample claim', () => {
    expect(resolveStreakLabState({ search: '', storage: memory() }).claimReady).toBe(false);
  });

  test('the daily coin is collected on its own unless ?streakCoin=tap (bug 2026-12-27); the choice is per load, never stored', () => {
    const storage = memory();
    expect(resolveStreakLabState({ search: '', storage }).claimMode).toBe('auto');
    expect(resolveStreakLabState({ search: '?streakCoin=tap', storage }).claimMode).toBe('tap');
    expect(resolveStreakLabState({ search: '?lab=streak&streakDay=5&streakCoin=tap', storage }).claimMode).toBe('tap');
    expect(resolveStreakLabState({ search: '?streakCoin=junk', storage }).claimMode).toBe('auto');
    expect(resolveStreakLabState({ search: '', storage }).claimMode).toBe('auto');
    expect([...storage.values.keys()].some((key) => key.toLowerCase().includes('coin'))).toBe(false);
  });

  test('throwing storage never breaks the load; the query still counts', () => {
    const broken: StreakLabStorage = {
      getItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); }
    };
    expect(resolveStreakLabState({ search: '?lab=streak&streakDay=4', storage: broken }).mode).toBe('sample');
    expect(resolveStreakLabState({ search: '', storage: broken }).mode).toBe('live');
    expect(resolveStreakLabState({ buildDefault: false, search: '', storage: broken }).mode).toBe('off');
  });
});
