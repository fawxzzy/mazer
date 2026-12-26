import { describe, expect, it } from 'vitest';
import { buildDailyShareCard, dailyStreakCaption } from '../../src/ui/daily/dailyShareCard';
import { drawShareCard, SHARE_IMAGE_LAYOUT, SHARE_IMAGE_PX } from '../../src/ui/shareCard/shareCardImage';
import { SHARE_URL } from '../../src/ui/shareCard/shareCardModel';

// Picks D4-A (2026-12-20): the daily result uses the ONE shared share card, with the done image B "Place ring" as its picture.
const base = { field: 1_310, moves: 61, rank: 7, shareText: 'Mazer daily 20 Dec 2026\n0:33.9', streak: 3, timeMs: 33_900 };

describe('daily share card model', () => {
  it('rank 1 says first place, not Faster than 100%', () => {
    const m = buildDailyShareCard({ ...base, field: 11, rank: 1 });
    expect(m.badge).toBe('First place');
    expect(m.alt).toContain("first place among today's players");
    expect(m.alt).not.toContain('100%');
    expect(m.ringFill).toBe(1);
  });

  it('top 100: gold ring "#7 of 1,310", fills by the share of the field beaten, streak dots', () => {
    const m = buildDailyShareCard(base);
    expect(m).toMatchObject({
      badge: 'Faster than 99%', gold: true, movesText: '61 moves', ringBig: '#7', ringSmall: 'of 1,310',
      stars: null, timeText: '0:33.9', title: 'Daily maze'
    });
    expect(m.ringFill).toBeCloseTo((1310 - 7) / 1309, 6);
    expect(m.dots).toEqual({ label: '3-day streak', lit: 3, total: 7 });
    expect(m.text).toBe(`${base.shareText}\n${SHARE_URL}`);
  });

  it('outside the top 100: "Top 32%" and "#412" (no place line number in the ring)', () => {
    const m = buildDailyShareCard({ ...base, rank: 412 });
    expect(m).toMatchObject({ gold: false, ringBig: 'Top 32%', ringSmall: '#412' });
    expect(m.alt).toContain('top 32 percent, place 412');
  });

  it('an unknown streak has no streak row and no streak words anywhere (never a made-up number)', () => {
    const m = buildDailyShareCard({ ...base, streak: null });
    expect(m.dots).toBeNull();
    expect(m.alt).not.toContain('streak');
  });

  it('streak wording: one day is "Streak started"; the dots never exceed the 7-day row', () => {
    expect(dailyStreakCaption(1)).toBe('Streak started');
    expect(buildDailyShareCard({ ...base, streak: 1 }).dots).toEqual({ label: 'Streak started', lit: 1, total: 7 });
    expect(buildDailyShareCard({ ...base, streak: 40 }).dots).toEqual({ label: '40-day streak', lit: 7, total: 7 });
  });

  it('a field of one: rank 1 of 1 fills the whole ring', () => {
    expect(buildDailyShareCard({ ...base, field: 1, rank: 1 }).ringFill).toBe(1);
  });

  it('the words a player reads never say neon', () => {
    const m = buildDailyShareCard(base);
    expect(JSON.stringify([m.alt, m.badge, m.title, m.ringBig, m.ringSmall, m.text, m.dots]).toLowerCase()).not.toContain('neon');
  });
});

type Call = { fn: string; args: unknown[] };
const fakeCanvas = (): { calls: Call[]; canvas: HTMLCanvasElement; texts: string[] } => {
  const calls: Call[] = [];
  const texts: string[] = [];
  const ctx = new Proxy({}, {
    get: (_t, prop: string) => (...args: unknown[]) => {
      calls.push({ args, fn: prop });
      if (prop === 'fillText') texts.push(String(args[0]));
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return { addColorStop: () => undefined };
      if (prop === 'measureText') return { width: 100 };
      return undefined;
    },
    set: () => true
  });
  return { calls, canvas: { getContext: () => ctx, height: 0, width: 0 } as unknown as HTMLCanvasElement, texts };
};

describe('shared share card image with the daily extras', () => {
  it('draws the streak label and a PARTIAL ring arc (from 12 o clock, not a full circle)', () => {
    const { calls, canvas, texts } = fakeCanvas();
    drawShareCard(canvas, buildDailyShareCard(base));
    expect(canvas.width).toBe(SHARE_IMAGE_PX);
    expect(texts).toContain('3-day streak');
    const arcs = calls.filter((c) => c.fn === 'arc' && c.args[2] === SHARE_IMAGE_LAYOUT.ringR);
    const fill = arcs.find((c) => c.args[3] === -Math.PI / 2)!;
    expect(fill).toBeDefined();
    expect(fill.args[4] as number).toBeCloseTo((-Math.PI / 2) + (Math.PI * 2 * (1303 / 1309)), 6);
  });

  it('a level share (no ringFill, no dots) still draws a full ring and no streak row', () => {
    const { calls, canvas, texts } = fakeCanvas();
    drawShareCard(canvas, { ...buildDailyShareCard(base), badge: null, dots: undefined, ringFill: undefined, stars: null });
    const fill = calls.find((c) => c.fn === 'arc' && c.args[3] === -Math.PI / 2)!;
    expect(fill.args[4] as number).toBeCloseTo((-Math.PI / 2) + (Math.PI * 2), 6);
    expect(texts.some((t) => t.includes('streak'))).toBe(false);
  });

  it('layout: dots, their label and the pill stack in order and stay above the footer', () => {
    const L = SHARE_IMAGE_LAYOUT;
    expect(L.statY).toBeLessThan(L.dotsY);
    expect(L.dotsY).toBeLessThan(L.dotsLabelY);
    expect(L.dotsLabelY).toBeLessThan(L.pillYWithDots);
    // the pill is about 65 px tall (32 below its centre) and the footer text rises about 22 px above its baseline: keep a gap
    expect(L.pillYWithDots + 32 + 12).toBeLessThan(L.footerY - 22);
    // the label sits clear of the ringed last dot (17 + 6 below dotsY) and of the pill top
    expect(L.dotsLabelY - 22).toBeGreaterThan(L.dotsY + 17 + 6);
    expect(L.dotsLabelY + 8).toBeLessThan(L.pillYWithDots - 32);
  });
});
