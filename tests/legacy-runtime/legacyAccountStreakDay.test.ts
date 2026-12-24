import { afterEach, describe, expect, it } from 'vitest';
import { readAccountStreakDay, registerAccountStreakDay } from '../../src/legacy-runtime/legacyAccountStreakDay';

// Picks D1-A (2026-12-20): the Daily chip and results read the menu badge's own account streak. This module is the seam.
let off: (() => void) | null = null;
afterEach(() => { off?.(); off = null; });

describe('account streak day', () => {
  it('is null while no badge is registered', () => {
    expect(readAccountStreakDay()).toBeNull();
  });

  it('reads what the registered badge reads, live', () => {
    let day: number | null = 4;
    off = registerAccountStreakDay(() => day);
    expect(readAccountStreakDay()).toBe(4);
    day = 5;
    expect(readAccountStreakDay()).toBe(5);
    day = null;
    expect(readAccountStreakDay()).toBeNull();
  });

  it('never returns 0, a negative, a fraction below 1 or a non-number: those are "no streak"', () => {
    for (const bad of [0, -3, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      off = registerAccountStreakDay(() => bad);
      expect(readAccountStreakDay()).toBeNull();
    }
    off = registerAccountStreakDay(() => 3.9);
    expect(readAccountStreakDay()).toBe(3);
  });

  it('a throwing reader is no streak, not a crash', () => {
    off = registerAccountStreakDay(() => { throw new Error('boom'); });
    expect(readAccountStreakDay()).toBeNull();
  });

  it('unregister removes only its own reader (an older badge cannot wipe a newer one)', () => {
    const offOld = registerAccountStreakDay(() => 2);
    const offNew = registerAccountStreakDay(() => 9);
    offOld();
    expect(readAccountStreakDay()).toBe(9);
    offNew();
    expect(readAccountStreakDay()).toBeNull();
  });
});
