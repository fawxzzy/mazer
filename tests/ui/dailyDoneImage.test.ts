import { describe, expect, it } from 'vitest';
import { dailyBeatCopy, dailyPlaceRingFacts, dailyStreakLabel } from '../../src/ui/daily/dailyDoneImage';

// MAZER-CHAL-001 PR 3: the daily done image is B "Place ring" (Zac's pick 2026-12-18). The route / ticket candidates
// and the on-screen emoji grid were removed from the lab path; the share text keeps its spoiler-free grid.

describe('beat copy', () => {
  it('rank 1 reads as first place, never "Faster than 100%"; other ranks keep the percentage', () => {
    for (const field of [1, 2, 11, 1_310]) {
      const c = dailyBeatCopy(1, field);
      expect(c.badge).toBe('First place');
      expect(c.caption).toBe("First place among today's players");
      expect(c.badge + c.caption).not.toMatch(/100%/);
    }
    expect(dailyBeatCopy(7, 1_310)).toEqual({ badge: 'Faster than 99%', caption: "Faster than 99% of today's players" });
    expect(dailyBeatCopy(11, 11).badge).toBe('Faster than 0%');
  });
});

describe('place ring numbers', () => {
  it('fills with the share of the field beaten and clamps odd inputs', () => {
    expect(dailyPlaceRingFacts(1, 1_310)).toEqual({ beat: 1, inTop: true, topPercent: 1 });
    expect(dailyPlaceRingFacts(1_310, 1_310)).toMatchObject({ beat: 0, inTop: false, topPercent: 100 });
    expect(dailyPlaceRingFacts(412, 1_310)).toMatchObject({ inTop: false, topPercent: 32 });
    expect(dailyPlaceRingFacts(100, 1_310).inTop).toBe(true);
    expect(dailyPlaceRingFacts(101, 1_310).inTop).toBe(false);
    // The only finisher beat the whole field; a rank of 0 or past the field never pushes the ring out of 0..1.
    expect(dailyPlaceRingFacts(1, 1).beat).toBe(1);
    expect(dailyPlaceRingFacts(0, 10).beat).toBe(1);
    expect(dailyPlaceRingFacts(50, 10).beat).toBe(0);
  });

  it('streak label never says 0 on a results screen (the model clamps to 1)', () => {
    expect(dailyStreakLabel(3)).toBe('3-day streak');
    expect(dailyStreakLabel(1)).toBe('Streak started');
    expect(dailyStreakLabel(0)).toBe('Play tomorrow to start a streak');
  });
});
