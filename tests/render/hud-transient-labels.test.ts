// Short-lived HUD marks never land on a neighbouring pill (review HOLD on #823, 2026-12-12, P1: the coin "+1" was drawn at the
// coin pill's right edge plus 4 px, exactly where the key pill starts in the shipped layout, so every coin pickup on a key level
// painted "+1" over the first key slot). Covers every mark resolveHudTransientLayout lists (coin +1 over its whole rise and
// under Reduced Motion, coin and key arrival rings) against every other pill (coin, key, Menu glyph), at the real play layouts
// of 320, 390 and 430 wide phones and the options-page frames, for every key count the HUD draws (0..8, one and two rows).
import { describe, expect, test, vi } from 'vitest';
import { createShippedPlayJobInput } from '../../scripts/analysis/lib/shardPlacementSweep';
import { resolveLegacyPlayLayoutForGrid } from '../../src/legacy-runtime/legacyBoardFullHeight';
import { resolveLegacyBuildGridSize } from '../../src/legacy-runtime/legacyGenerationLifecycle';
import { coinHudRectsOverlap, resolveCoinHudPill, resolveCoinPlusOneRect } from '../../src/render/coinSceneLayer';
import { resolveFootprintHeader } from '../../src/render/hudKeepOutFootprint';
import {
  estimateCoinPlusOneSize,
  findHudTransientCollisions,
  resolveHudTransientLayout
} from '../../src/render/hudTransientLabels';

vi.mock('phaser', () => ({ default: { Renderer: { Canvas: { SetTransform: () => true } } } }));

const VIEWPORTS = [
  { name: '320x568', width: 320, height: 568 },
  { name: '390x844', width: 390, height: 844 },
  { name: '430x932', width: 430, height: 932 },
  { name: 'frame320x276', width: 320, height: 276 },
  { name: 'frame390x604', width: 390, height: 604 }
];

const headerFor = (vp: (typeof VIEWPORTS)[number], level: number) => {
  const input = createShippedPlayJobInput(level, vp, 7);
  const grid = resolveLegacyBuildGridSize('play', input.scale, input.profile, input.aspectRatio);
  const layout = resolveLegacyPlayLayoutForGrid({ width: vp.width, height: vp.height, browserMobileParity: false }, input.scale, 50, grid.width, grid.height);
  return resolveFootprintHeader(layout);
};

describe('short-lived HUD marks vs neighbouring pills', () => {
  for (const vp of VIEWPORTS) {
    for (const level of [13, 30, 100, 400]) {
      test(`${vp.name} L${level}: no mark of one pill lands on another, for 0..8 keys`, () => {
        const header = headerFor(vp, level);
        for (let keys = 0; keys <= 8; keys += 1) {
          const layout = resolveHudTransientLayout(header, keys);
          expect(layout.pills.map((p) => p.id)).toEqual(keys > 0 ? ['menu', 'coin', 'key'] : ['menu', 'coin']);
          expect(findHudTransientCollisions(layout), `${keys} key(s)`).toEqual([]);
          // The pills themselves never overlap either.
          for (const a of layout.pills) {
            for (const b of layout.pills) {
              if (a.id < b.id) expect(coinHudRectsOverlap(a.rect, b.rect), `${a.id} x ${b.id}`).toBe(false);
            }
          }
        }
      });
    }
  }

  test('the +1 never touches its own coin pill either, over its whole rise (it hangs under it)', () => {
    const pill = resolveCoinHudPill({ left: 8, top: 10, size: 44 }, 21);
    const size = estimateCoinPlusOneSize();
    for (let i = 0; i <= 20; i += 1) {
      for (const reduced of [false, true]) {
        const r = resolveCoinPlusOneRect(pill, i / 20, reduced, size);
        expect(coinHudRectsOverlap(r, pill)).toBe(false);
        expect(r.top).toBeGreaterThanOrEqual(pill.top + pill.height);
        // Left-aligned with the count, so it reads as the count's +1, not as a free label.
        expect(r.left).toBe(Math.round(pill.textX));
      }
    }
    // It rises: the start sits lower than the end.
    expect(resolveCoinPlusOneRect(pill, 0, false, size).top).toBeGreaterThan(resolveCoinPlusOneRect(pill, 1, false, size).top);
  });

  test('regression: the old +1 spot (right of the coin pill) is on the key pill, so the helper does catch it', () => {
    const header = headerFor(VIEWPORTS[1]!, 100);
    const layout = resolveHudTransientLayout(header, 3);
    const coin = layout.pills.find((p) => p.id === 'coin')!.rect;
    const size = estimateCoinPlusOneSize();
    const oldSpot = { left: coin.left + coin.width + 4, top: coin.top + (coin.height / 2) - (size.height / 2), width: size.width, height: size.height };
    const withOld = { ...layout, marks: [...layout.marks, { name: 'old +1', owner: 'coin' as const, rect: oldSpot }] };
    expect(findHudTransientCollisions(withOld)).toEqual(['old +1 on key']);
  });
});
