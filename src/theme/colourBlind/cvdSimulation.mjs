/**
 * Colour-vision-deficiency simulation (Machado, Oliveira and Fernandes 2009, severity 1.0, applied in linear RGB).
 * Shared by the colour-blind palette tests (distinguishability is measured, never assumed) and by
 * scripts/analysis/colourblind-simulate.mjs (the capture filter used in review). Pure: no DOM, no Phaser.
 */
export const CVD_KINDS = Object.freeze(['protan', 'deutan', 'tritan']);

export const CVD_MATRICES = Object.freeze({
  protan: Object.freeze([
    Object.freeze([0.152286, 1.052583, -0.204868]),
    Object.freeze([0.114503, 0.786281, 0.099216]),
    Object.freeze([-0.003882, -0.048116, 1.051998])
  ]),
  deutan: Object.freeze([
    Object.freeze([0.367322, 0.860646, -0.227968]),
    Object.freeze([0.280085, 0.672501, 0.047413]),
    Object.freeze([-0.01182, 0.04294, 0.968881])
  ]),
  tritan: Object.freeze([
    Object.freeze([1.255528, -0.076749, -0.178779]),
    Object.freeze([-0.078411, 0.930809, 0.147602]),
    Object.freeze([0.004733, 0.691367, 0.3039])
  ])
});

const toLinear = (c) => {
  const n = c / 255;
  return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
};
const toSrgb = (l) => {
  const v = Math.max(0, Math.min(1, l));
  return 255 * (v <= 0.0031308 ? v * 12.92 : (1.055 * (v ** (1 / 2.4))) - 0.055);
};

/** [r, g, b] 0..255 as seen by a viewer with the given deficiency (`none` returns the input). */
export const simulateCvdRgb = (rgb, kind) => {
  if (kind === 'none') return [rgb[0], rgb[1], rgb[2]];
  const m = CVD_MATRICES[kind];
  if (!m) throw new Error(`unknown CVD kind ${kind}`);
  const lin = [toLinear(rgb[0]), toLinear(rgb[1]), toLinear(rgb[2])];
  return m.map((row) => Math.round(toSrgb((row[0] * lin[0]) + (row[1] * lin[1]) + (row[2] * lin[2]))));
};

const xyz = ([r, g, b]) => {
  const lr = toLinear(r);
  const lg = toLinear(g);
  const lb = toLinear(b);
  return [
    ((0.4124564 * lr) + (0.3575761 * lg) + (0.1804375 * lb)) / 0.95047,
    (0.2126729 * lr) + (0.7151522 * lg) + (0.072175 * lb),
    ((0.0193339 * lr) + (0.119192 * lg) + (0.9503041 * lb)) / 1.08883
  ];
};
const labF = (t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);

/** CIE L*a*b* (D65) of an sRGB triple. */
export const rgbToLab = (rgb) => {
  const [x, y, z] = xyz(rgb).map(labF);
  return [(116 * y) - 16, 500 * (x - y), 200 * (y - z)];
};

/** CIE76 colour difference. About 2.3 is one just-noticeable step; 20+ reads as clearly different colours. */
export const deltaE = (a, b) => {
  const la = rgbToLab(a);
  const lb = rgbToLab(b);
  return Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]);
};

/** Colour difference between two colours as seen under one deficiency. */
export const deltaEUnder = (a, b, kind) => deltaE(simulateCvdRgb(a, kind), simulateCvdRgb(b, kind));
