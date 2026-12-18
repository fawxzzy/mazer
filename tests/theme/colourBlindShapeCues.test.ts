/**
 * MAZER-A11Y-001 option 2B "Goal target" (Zac's pick, round 2, 2026-12-18): every tile meaning has a cue that is not
 * colour, the goal ring is the only new one, it exists ONLY while the mode is on, and its strokes are achromatic so the
 * colour-blind palette cannot wash it out.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  COLOUR_BLIND_MEANING_CUES,
  COLOUR_BLIND_SHAPE_CUES,
  resolveColourBlindShapeCues
} from '../../src/theme/colourBlind/colourBlindLab';
import {
  COLOUR_BLIND_GOAL_RING,
  drawColourBlindGoalRing,
  planColourBlindGoalRing,
  type ColourBlindGoalRingGraphics
} from '../../src/render/colourBlindGoalRing';
import { COLOUR_BLIND_VARIANTS, createColourBlindRgbMapper, type ColourBlindVariantId } from '../../src/theme/colourBlind/colourBlindPalettes';
import { phaserMaterialAliases } from '../../src/theme/tokens';

const recorder = () => {
  const calls: { op: string; args: number[] }[] = [];
  const graphics: ColourBlindGoalRingGraphics = {
    lineStyle: (...args: number[]) => calls.push({ op: 'lineStyle', args }),
    strokeCircle: (...args: number[]) => calls.push({ op: 'strokeCircle', args }),
    lineBetween: (...args: number[]) => calls.push({ op: 'lineBetween', args })
  };
  return { calls, graphics };
};

describe('every tile meaning has a non-colour cue', () => {
  // The meanings the audit lists (docs/ops/MAZER-COLOURBLIND-AUDIT-2026-12-18.md). Player and trail are cosmetic skins.
  const REQUIRED = ['goal', 'start', 'wall vs floor', 'locked goal', 'key', 'coin', 'Switch tile', 'Switch asleep'];

  test('the cue table names every meaning once', () => {
    const meanings = COLOUR_BLIND_MEANING_CUES.map((row) => row.meaning);
    expect(new Set(meanings).size).toBe(meanings.length);
    expect([...meanings].sort()).toEqual([...REQUIRED].sort());
  });

  test.each(COLOUR_BLIND_MEANING_CUES.map((row) => [row.meaning, row] as const))('%s: its painter exists and is exported', async (_meaning, row) => {
    expect(row.cue.length).toBeGreaterThan(10);
    // The cue words must name a shape, glyph, outline or pattern, never only a colour.
    expect(row.cue).toMatch(/glyph|ring|padlock|diamond|disc|star|bracket|halo|outline|edge|arrow|spiral/);
    const mod = await import(`../../${row.module}`);
    expect(typeof mod[row.symbol], `${row.module} ${row.symbol}`).toBe('function');
  });

  test('only the goal cue is new and mode-only; it is the one shape cue the mode draws', () => {
    expect(COLOUR_BLIND_MEANING_CUES.filter((row) => row.modeOnly).map((row) => row.meaning)).toEqual(['goal']);
    expect(COLOUR_BLIND_SHAPE_CUES).toEqual(['goal-ring']);
  });
});

describe('shape cues follow the mode, never the device or the lab', () => {
  test('mode off (no palette this load): no cue at all, so the default board is unchanged', () => {
    expect(resolveColourBlindShapeCues(null).size).toBe(0);
  });
  test.each(Object.keys(COLOUR_BLIND_VARIANTS) as ColourBlindVariantId[])('mode on with palette %s: the goal ring', (id) => {
    expect([...resolveColourBlindShapeCues(id)]).toEqual(['goal-ring']);
  });
});

describe('goal ring geometry is the lab drawing Zac judged (81eb6ab4, ?cbshape=goal)', () => {
  test('ring radius 0.62 tile, notches to 1.45 x radius, line max(1.5, 0.09 tile), dark edge 2 px wider', () => {
    const plan = planColourBlindGoalRing({ originX: 10, originY: 20, goal: { x: 3, y: 4 }, tileSize: 40, alpha: 1 });
    expect(plan.centerX).toBe(10 + (3.5 * 40));
    expect(plan.centerY).toBe(20 + (4.5 * 40));
    expect(plan.radius).toBeCloseTo(24.8, 6);
    expect(plan.strokes[1].width).toBeCloseTo(3.6, 6);
    expect(plan.strokes[1].color).toBe(phaserMaterialAliases['text.primary']);
    expect(plan.strokes[1].alpha).toBe(1);
    expect(plan.strokes[0].width).toBeCloseTo(5.6, 6);
    expect(plan.strokes[0].color).toBe(phaserMaterialAliases['bg.canvas']);
    expect(plan.strokes[0].alpha).toBeCloseTo(0.85, 6);
    expect(plan.notches).toHaveLength(4);
    expect(plan.notches[0]).toEqual({ x1: 150 + 24.8, y1: 200, x2: 150 + (24.8 * 1.45), y2: 200 });
    expect(planColourBlindGoalRing({ originX: 0, originY: 0, goal: { x: 0, y: 0 }, tileSize: 8, alpha: 1 }).strokes[1].width).toBe(1.5);
  });

  test('draws a fixed 10 strokes (ring + 4 notches, each edge then white); alpha clamps to 1; alpha 0 draws nothing', () => {
    const { calls, graphics } = recorder();
    drawColourBlindGoalRing(graphics, { originX: 0, originY: 0, goal: { x: 0, y: 0 }, tileSize: 30, alpha: 3 });
    expect(calls.filter((c) => c.op === 'strokeCircle')).toHaveLength(2);
    expect(calls.filter((c) => c.op === 'lineBetween')).toHaveLength(8);
    expect(calls.filter((c) => c.op === 'lineStyle').every((c) => c.args[2] <= 1)).toBe(true);
    const empty = recorder();
    drawColourBlindGoalRing(empty.graphics, { originX: 0, originY: 0, goal: { x: 0, y: 0 }, tileSize: 30, alpha: 0 });
    expect(empty.calls).toHaveLength(0);
  });

  test('it reads by lightness, not hue: under every palette and every CVD view the line stays near-white over a near-black edge', () => {
    const toRgb = (n: number) => [(n >> 16) & 255, (n >> 8) & 255, n & 255] as [number, number, number];
    const lightness = ([r, g, b]: readonly number[]) => (Math.max(r, g, b) + Math.min(r, g, b)) / 510;
    for (const id of Object.keys(COLOUR_BLIND_VARIANTS) as ColourBlindVariantId[]) {
      const map = createColourBlindRgbMapper(id);
      const ring = map(toRgb(COLOUR_BLIND_GOAL_RING.ringColor));
      const edge = map(toRgb(COLOUR_BLIND_GOAL_RING.edgeColor));
      expect(lightness(ring), id).toBeGreaterThan(0.9);
      expect(lightness(edge), id).toBeLessThan(0.06);
      // Near-grey: no channel spread a colour-vision deficiency could collapse into the wall colour.
      expect(Math.max(...ring) - Math.min(...ring), id).toBeLessThanOrEqual(16);
      expect(Math.max(...edge) - Math.min(...edge), id).toBeLessThanOrEqual(16);
    }
  });
});

describe('wiring (source pins)', () => {
  const scene = readFileSync('src/scenes/MenuScene.ts', 'utf8');
  test('the board goal draws the ring only through the mode gate', () => {
    expect(scene).toContain("if (kind === 'goal' && resolveColourBlindShapeCues(readActiveColourBlindVariant()).has('goal-ring')) {");
    expect(scene.match(/drawColourBlindGoalRing\(/g)?.length ?? 0).toBeGreaterThanOrEqual(1);
  });
  test('no lab shape switch ships (the round-2 cbshape / cbqa levers stay on the lab branch)', () => {
    expect(scene).not.toMatch(/cbshape|cbqa|colourBlindShapesLab/);
  });
});
