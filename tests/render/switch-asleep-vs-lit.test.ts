// Review of #825 (2026-12-12, P2-4): under Switch D "Socket" a sleeping Switch and a lit one are both dark tiles with cyan
// arrows (sleeping hollow vs lit face about 1.37:1). What tells them apart is pinned here, so a later palette or halo change
// cannot quietly make the two states look the same:
//   - asleep only: the pale halo (switchAsleepLook.ts drawSwitchHalo), high contrast on the hollow and far from the lit cyan,
//     still drawn under Reduce Motion;
//   - lit only: the corner brackets and pulse rings, which come up in the lit cyan (bleedGateTileLook.ts);
//   - and the lit face stays lighter than the sleeping hollow at every keyline ramp colour (never the same colour;
//     every band stop and every in-between level of the 2026-12-17 ramp).
import { describe, expect, test } from 'vitest';
import { KEYLINE_BAND_PALETTES, listKeylineRampPalettes } from '../../src/render/boardKeylineTone';
import { BLEED_GATE_LIT } from '../../src/render/bleedGateRenderer';
import { BLEED_GATE_FLOOR, BLEED_GATE_PLATE, resolveBleedGateBracketStyle } from '../../src/render/bleedGateTileLook';
import { SWITCH_ASLEEP, SWITCH_ASLEEP_COLOR, drawSwitchHalo } from '../../src/render/switchAsleepLook';

const channel = (v: number): number => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = (c: number): number => (
  (0.2126 * channel((c >> 16) & 0xff)) + (0.7152 * channel((c >> 8) & 0xff)) + (0.0722 * channel(c & 0xff))
);
const contrast = (a: number, b: number): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
const rgbDistance = (a: number, b: number): number => Math.hypot(
  ((a >> 16) & 0xff) - ((b >> 16) & 0xff),
  ((a >> 8) & 0xff) - ((b >> 8) & 0xff),
  (a & 0xff) - (b & 0xff)
);

const haloStrokes = (reducedMotion: boolean, nowMs = 0): { width: number; color: number; alpha: number }[] => {
  const strokes: { width: number; color: number; alpha: number }[] = [];
  let style = { width: 0, color: 0, alpha: 0 };
  drawSwitchHalo({
    lineStyle: (width: number, color: number, alpha?: number) => { style = { width, color, alpha: alpha ?? 1 }; return undefined; },
    strokeRoundedRect: () => { strokes.push(style); return undefined; }
  }, { rect: { x: 0, y: 0, width: 20, height: 20 }, tileSize: 20, nowMs, reducedMotion, alpha: 1 });
  return strokes;
};

describe('a sleeping Socket Switch is told apart from a lit one', () => {
  test('the asleep halo is pale, stands out on every band hollow, and is not the lit cyan', () => {
    expect(listKeylineRampPalettes().length).toBeGreaterThan(KEYLINE_BAND_PALETTES.length);
    for (const p of listKeylineRampPalettes()) {
      expect(contrast(SWITCH_ASLEEP_COLOR, p.hollow)).toBeGreaterThanOrEqual(7);
    }
    expect(contrast(SWITCH_ASLEEP_COLOR, BLEED_GATE_PLATE)).toBeGreaterThanOrEqual(7);
    expect(rgbDistance(SWITCH_ASLEEP_COLOR, BLEED_GATE_LIT)).toBeGreaterThanOrEqual(60);
  });

  // The strokes stack at the plate edge: their combined cover is 1 - (1 - a)^steps.
  const edgeCover = (strokes: { alpha: number }[]): number => 1 - strokes.reduce((left, s) => left * (1 - s.alpha), 1);

  test('the halo is drawn in motion and under Reduce Motion, in the asleep colour, at a visible strength', () => {
    for (const reducedMotion of [false, true]) {
      const strokes = haloStrokes(reducedMotion);
      expect(strokes).toHaveLength(SWITCH_ASLEEP.halo.steps);
      for (const s of strokes) expect(s.color).toBe(SWITCH_ASLEEP_COLOR);
    }
    // Reduce Motion: a still halo that covers more than half the plate edge.
    expect(edgeCover(haloStrokes(true))).toBeGreaterThanOrEqual(0.5);
    // In motion it breathes (decision 12 B); its peak covers more than half the edge and its trough never reaches zero.
    const covers = Array.from({ length: 26 }, (_, i) => edgeCover(haloStrokes(false, i * 100)));
    expect(Math.max(...covers)).toBeGreaterThanOrEqual(0.5);
    expect(Math.min(...covers)).toBeGreaterThan(0.1);
  });

  test('a lit Switch brings its brackets up in the lit cyan (the sleeping Switch has none)', () => {
    expect(resolveBleedGateBracketStyle({ activation: 0, timeSec: 0 }).color).toBe(BLEED_GATE_LIT);
    expect(resolveBleedGateBracketStyle({ activation: 1, timeSec: 0, reducedMotion: true })).toEqual({ color: BLEED_GATE_LIT, alpha: 1 });
  });

  test('the lit face is lighter than the sleeping hollow in every band, never the same tile colour', () => {
    for (const p of listKeylineRampPalettes()) {
      expect(p.gate).not.toBe(p.hollow);
      expect(luminance(p.gate)).toBeGreaterThan(luminance(p.hollow));
      expect(contrast(p.gate, p.hollow)).toBeGreaterThanOrEqual(1.25);
    }
    expect(contrast(BLEED_GATE_FLOOR, BLEED_GATE_PLATE)).toBeGreaterThanOrEqual(1.25);
  });
});
