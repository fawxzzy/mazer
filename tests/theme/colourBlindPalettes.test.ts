import { describe, expect, it } from 'vitest';
import { KEYLINE_BAND_PALETTES } from '../../src/render/boardKeylineTone';
import {
  COLOUR_BLIND_ROLES,
  COLOUR_BLIND_SOURCE_ROLES,
  COLOUR_BLIND_VARIANTS,
  createColourBlindColorMapper,
  createColourBlindRgbMapper,
  type ColourBlindVariantId
} from '../../src/theme/colourBlind/colourBlindPalettes';
import { CVD_KINDS, deltaE, deltaEUnder } from '../../src/theme/colourBlind/cvdSimulation.mjs';

const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)
];
const variantIds = Object.keys(COLOUR_BLIND_VARIANTS) as ColourBlindVariantId[];
const pairs = COLOUR_BLIND_ROLES.flatMap((a, i) => COLOUR_BLIND_ROLES.slice(i + 1).map((b) => [a, b] as const));
// 2.3 is one just-noticeable step in CIE76; 25 reads as two clearly different colours even on a small glow.
const CLEARLY_DIFFERENT = 25;

describe('colour-blind palettes: measured, not assumed', () => {
  it('documents the problem: the shipping roles collapse for at least one deficiency', () => {
    const worst = Math.min(...pairs.flatMap(([a, b]) => CVD_KINDS.map((k) => (
      deltaEUnder(rgb(COLOUR_BLIND_SOURCE_ROLES[a]), rgb(COLOUR_BLIND_SOURCE_ROLES[b]), k)
    ))));
    expect(worst).toBeLessThan(CLEARLY_DIFFERENT);
  });

  for (const id of variantIds) {
    it(`variant ${id}: every pair of the five meaning colours stays clearly different under protan, deutan and tritan`, () => {
      const roles = COLOUR_BLIND_VARIANTS[id].roles;
      for (const [a, b] of pairs) {
        for (const kind of CVD_KINDS) {
          expect(deltaEUnder(rgb(roles[a]), rgb(roles[b]), kind), `${id} ${a}/${b} ${kind}`).toBeGreaterThanOrEqual(CLEARLY_DIFFERENT);
        }
        expect(deltaE(rgb(roles[a]), rgb(roles[b])), `${id} ${a}/${b} normal vision`).toBeGreaterThanOrEqual(CLEARLY_DIFFERENT);
      }
    });

    it(`variant ${id}: the mapper sends each shipping role to its variant colour (within rounding)`, () => {
      const map = createColourBlindRgbMapper(id);
      for (const role of COLOUR_BLIND_ROLES) {
        expect(deltaE(map(rgb(COLOUR_BLIND_SOURCE_ROLES[role])), rgb(COLOUR_BLIND_VARIANTS[id].roles[role])), `${id} ${role}`).toBeLessThan(3);
      }
    });

    it(`variant ${id}: every level band keeps its tile floor readable against its rim and its gate under every deficiency`, () => {
      const map = createColourBlindRgbMapper(id);
      const unpack = (n: number): [number, number, number] => [(n >> 16) & 255, (n >> 8) & 255, n & 255];
      for (const [band, p] of KEYLINE_BAND_PALETTES.entries()) {
        for (const kind of CVD_KINDS) {
          expect(deltaEUnder(map(unpack(p.floor)), map(unpack(p.rim)), kind), `${id} band ${band} floor/rim ${kind}`).toBeGreaterThanOrEqual(20);
          expect(deltaEUnder(map(unpack(p.floor)), map(unpack(p.gate)), kind), `${id} band ${band} floor/gate ${kind}`).toBeGreaterThanOrEqual(12);
        }
      }
    });

    it(`variant ${id}: greys, black and white are untouched and the CSS mapper keeps alpha`, () => {
      const m = createColourBlindColorMapper(id);
      expect(m.mapCss('#000000')).toBe('#000000');
      expect(m.mapCss('#ffffff')).toBe('#ffffff');
      expect(m.mapCss('#808080')).toBe('#808080');
      expect(m.mapCss('rgba(244,200,74,0.5)')).toMatch(/^rgba\(\d+,\d+,\d+,0\.5\)$/);
      expect(m.mapCss('not-a-colour')).toBe('not-a-colour');
    });
  }
});
