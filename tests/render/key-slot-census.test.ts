// Key-slot census (Zac 2026-12-20, picks R15 = B / R16 = D): the HUD move must not break the small phones. Over the nine census
// viewports (320 px wide phones included) and a spread of lock levels, the slot beside the end tile stays on screen, below the
// header row and clear of the end tile. Covering the start or a key is allowed (the slot steps back to 38% alpha for them) but
// counted, so a regression that makes it common shows. Not the full sweep: levels and seeds are sampled to keep it quick.
import { describe, expect, test, vi } from 'vitest';
vi.mock('phaser', () => ({ default: {}, Math: { Clamp: (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)) } }));
import { PLACEMENT_CENSUS_VIEWPORTS, placementCensusSeed } from '../../scripts/analysis/lib/placementCensus';
import { runKeySlotCensusBoard, type KeySlotCensusRow } from '../../scripts/analysis/lib/keySlotCensus';

const LEVELS = [3, 10, 25, 50, 80, 120, 170, 250];

describe('key slot census', () => {
  const rows: KeySlotCensusRow[] = [];
  for (const viewport of PLACEMENT_CENSUS_VIEWPORTS) {
    for (const level of LEVELS) {
      const row = runKeySlotCensusBoard(level, viewport, placementCensusSeed(level, 0));
      if (row !== null) rows.push(row);
    }
  }

  test('the census sees boards on every viewport (a vacuous run proves nothing)', () => {
    expect(rows.length).toBeGreaterThan(PLACEMENT_CENSUS_VIEWPORTS.length * 3);
    for (const viewport of PLACEMENT_CENSUS_VIEWPORTS) expect(rows.some((r) => r.vp === viewport.name)).toBe(true);
  });

  test('no board puts the slot off screen, across the header row or over the end tile', () => {
    const bad = rows.filter((r) => r.flags.length > 0).map((r) => `${r.vp} L${r.level} ${r.flags.join(',')}`);
    expect(bad).toEqual([]);
  });

  test('the slot sits in the header row on only a few boards, and only in the free gap (never over Menu or the coin count)', () => {
    const inBand = rows.filter((r) => r.inHeaderBand).length;
    expect(inBand / rows.length).toBeLessThan(0.1);
  });

  test('the slot covers the player start or an uncollected key on only a small share of boards', () => {
    const covering = rows.filter((r) => r.overStart || r.overKeys > 0).length;
    expect(covering / rows.length).toBeLessThan(0.15);
  });
});
