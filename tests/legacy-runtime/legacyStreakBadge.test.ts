import { afterEach, describe, expect, test } from 'vitest';
import { resetLegacyStreakLoginLiveForTests, setLegacyStreakLoginLive } from '../../src/legacy-runtime/legacyStreakLoginLive';
import {
  STREAK_BADGE_FIT_STEPS,
  STREAK_CLAIM_COINS,
  STREAK_TIER_COUNT,
  STREAK_TIER_NAMES,
  buildStreakClaimLabel,
  buildStreakClaimText,
  buildStreakClaimedAnnouncement,
  buildStreakLabel,
  resolveStreakBadgeSlot,
  tierOfStreak
} from '../../src/legacy-runtime/legacyStreakBadge';

afterEach(() => resetLegacyStreakLoginLiveForTests());

const MENU_390 ={ height: 844, hudHeight: 61, hudTop: 0, sizeScale: 0.78, titleReserveHeight: 46, titleX: 195, titleY: 31, width: 390 };
const MENU_320 = { height: 568, hudHeight: 56, hudTop: 0, sizeScale: 0.82, titleReserveHeight: 46, titleX: 160, titleY: 28, width: 320 };

describe('streak tiers (Zac pick: Star spark grows with the day count)', () => {
  test('the day ranges of the eight looks', () => {
    const table: readonly [number, number][] = [[0, 0], [-4, 0], [1, 1], [2, 1], [3, 2], [6, 2], [7, 3], [13, 3], [14, 4], [29, 4], [30, 5], [99, 5], [100, 6], [364, 6], [365, 7], [9999, 7]];
    for (const [day, tier] of table) expect(tierOfStreak(day), `day ${day}`).toBe(tier);
    expect(STREAK_TIER_NAMES).toHaveLength(STREAK_TIER_COUNT);
  });

  test('junk day counts are a broken streak, never a throw', () => {
    expect(tierOfStreak(Number.NaN)).toBe(0);
    expect(tierOfStreak(Number.POSITIVE_INFINITY)).toBe(0);
    expect(tierOfStreak(2.9)).toBe(1);
  });
});

describe('streak badge slot: the empty top-left header slot, level with the gear', () => {
  test('390 x 844 is the measured frame of the picked options page (left 33, top 9, 44 high)', () => {
    expect(resolveStreakBadgeSlot(MENU_390)).toEqual({ height: 44, left: 33, maxRight: 146, top: 9 });
  });

  test('320 x 568 keeps the symbol at the header 10 px edge inset and ends left of the title', () => {
    const slot = resolveStreakBadgeSlot(MENU_320);
    expect(slot.left).toBe(6);
    expect(slot.height).toBe(44);
    expect(slot.maxRight).toBe(111);
    // 26 px symbol + gap + two digits + the claim coin fits only after the "+N" text gives way.
    expect(slot.maxRight - slot.left).toBeGreaterThan(100);
  });

  test('never starts nearer the edge than the header minimum inset minus the badge padding, on any width', () => {
    for (const width of [280, 320, 360, 390, 430, 768]) {
      const slot = resolveStreakBadgeSlot({ ...MENU_390, height: 800, titleX: width / 2, width });
      expect(slot.left, `width ${width}`).toBeGreaterThanOrEqual(6);
      expect(slot.maxRight, `width ${width}`).toBeGreaterThan(slot.left);
    }
  });
});

describe('streak copy', () => {
  test('screen reader labels once the login SQL answered (login wording)', () => {
    setLegacyStreakLoginLive(true);
    expect(buildStreakLabel(0)).toBe('Login streak broken');
    expect(buildStreakLabel(0, true)).toBe('No login streak yet. Sign in to start one');
    expect(buildStreakLabel(3, true)).toBe('Login streak 3 days');
    expect(buildStreakLabel(1)).toBe('Login streak 1 day');
    expect(buildStreakLabel(7)).toBe('Login streak 7 days');
    expect(buildStreakLabel(Number.NaN)).toBe('Login streak broken');
  });

  test('release-order gate: before the login SQL answers (or after it answers "missing") the label never says login or sign in', () => {
    for (const run of [() => undefined, () => { setLegacyStreakLoginLive(true); setLegacyStreakLoginLive(false); }]) {
      run();
      expect(buildStreakLabel(1)).toBe('Streak 1 day');
      expect(buildStreakLabel(7)).toBe('Streak 7 days');
      expect(buildStreakLabel(0)).toBe('Streak broken');
      expect(buildStreakLabel(0, true)).toBe('No streak yet');
      for (const label of [buildStreakLabel(0), buildStreakLabel(0, true), buildStreakLabel(5)]) expect(label).not.toMatch(/login|sign/i);
    }
    expect(buildStreakLabel(4, false, true)).toBe('Login streak 4 days');
  });

  test('claim copy', () => {
    expect(buildStreakClaimLabel()).toBe(`Claim ${STREAK_CLAIM_COINS} coins`);
    expect(buildStreakClaimedAnnouncement()).toBe(`${STREAK_CLAIM_COINS} coins claimed`);
    expect(buildStreakClaimText()).toBe('+3');
  });

  test('the fit steps drop the "+N" text before shrinking the symbol', () => {
    expect(STREAK_BADGE_FIT_STEPS).toEqual(['full', 'coin', 'small']);
  });
});
