import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDailyDoneImage, dailyBeatCopy, dailyPlaceRingFacts, dailyStreakLabel } from '../../src/ui/daily/dailyDoneImage';
import { buildDailyLabModel } from '../../src/ui/daily/dailyLabModel';

// MAZER-CHAL-001 PR 3: the daily done image is B "Place ring" (Zac's pick 2026-12-18). The route / ticket candidates
// and the on-screen emoji grid were removed from the lab path; the share text keeps its spoiler-free grid.

/** A tiny DOM stand-in (no jsdom in this repo): enough for the builder's createElement(NS) / setAttribute / append. */
interface FakeNode { tag: string; attrs: Record<string, string>; className: string; textContent: string; children: FakeNode[] }
const fakeDoc = (): Document => {
  const make = (tag: string): FakeNode & Record<string, unknown> => {
    const node: FakeNode & Record<string, unknown> = {
      attrs: {}, children: [], className: '', tag, textContent: '',
      append: (...kids: FakeNode[]) => { node.children.push(...kids); },
      setAttribute: (name: string, value: string) => { node.attrs[name] = value; }
    };
    return node;
  };
  return { createElement: make, createElementNS: (_: string, tag: string) => make(tag) } as unknown as Document;
};
const walk = (node: FakeNode): FakeNode[] => [node, ...node.children.flatMap(walk)];
const texts = (root: FakeNode): string[] => walk(root).map((n) => n.textContent).filter(Boolean);
const NOW = Date.UTC(2026, 11, 18, 15, 0, 0);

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

describe('place ring image (the four lab cases)', () => {
  const cases = [
    { view: 'top', streak: 3, big: '#7', small: 'of 1,310', gold: true, label: '3-day streak', lit: 3 },
    { view: 'top', streak: 0, big: '#7', small: 'of 1,310', gold: true, label: 'Streak started', lit: 1 },
    { view: 'out', streak: 3, big: 'Top 32%', small: '#412', gold: false, label: '3-day streak', lit: 3 },
    { view: 'out', streak: 0, big: 'Top 32%', small: '#412', gold: false, label: 'Streak started', lit: 1 }
  ] as const;
  for (const c of cases) {
    it(`${c.view === 'top' ? '7th' : '412th'}, ${c.streak ? '3-day streak' : 'first day'}`, () => {
      const m = buildDailyLabModel({ nowMs: NOW, streak: c.streak, view: c.view });
      expect(m.placeRing).toBe(true);
      const root = createDailyDoneImage(m, fakeDoc()) as unknown as FakeNode;
      expect(root.className).toBe('mazer-daily-done mazer-daily-done--ring');
      const all = texts(root);
      expect(all).toContain(c.big);
      expect(all).toContain(c.small);
      expect(all).toContain(c.label);
      expect(all.some((t) => /^Faster than \d+% of today's players$/.test(t))).toBe(true);
      const arc = walk(root).find((n) => n.attrs.class?.startsWith('mazer-daily-done__arc'));
      expect(arc?.attrs.class.includes('is-gold')).toBe(c.gold);
      expect(walk(root).filter((n) => n.tag === 'i' && n.className.includes('is-lit'))).toHaveLength(c.lit);
      // Ring text sizes are SVG units (attributes), never CSS px (type-scale ratchet).
      for (const t of walk(root).filter((n) => n.tag === 'text')) expect(t.attrs['font-size']).toMatch(/^\d+$/);
    });
  }
});

describe('retired done looks stay gone', () => {
  it('no route / ticket / medal look or switch remains in the lab path', () => {
    const read = (p: string): string => readFileSync(resolve(__dirname, '../..', p), 'utf8');
    for (const p of ['src/ui/daily/dailyDoneImage.ts', 'src/ui/daily/dailyLabMount.ts', 'src/ui/daily/dailyScreen.css', 'src/legacy-runtime/legacyDailyLab.ts']) {
      const src = read(p);
      expect(src, p).not.toMatch(/mazer-daily-done--(route|ticket|medal)|DailyDoneLook|dailyLook/);
    }
  });
});
