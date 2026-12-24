#!/usr/bin/env node
// Colour-blind capture filter for the review loop: node scripts/analysis/colourblind-simulate.mjs <in.png> [--out <dir>] [--kinds protan,deutan,tritan,gray]
// Writes <name>.<kind>.png beside the input (or in --out). Same matrices as the palette tests (src/theme/colourBlind/cvdSimulation.mjs).
import { mkdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import sharp from 'sharp';
import { CVD_MATRICES } from '../../src/theme/colourBlind/cvdSimulation.mjs';

const args = process.argv.slice(2);
const files = [];
let out = null;
let kinds = ['protan', 'deutan', 'tritan', 'gray'];
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--out') out = args[++i];
  else if (args[i] === '--kinds') kinds = String(args[++i]).split(',').filter(Boolean);
  else files.push(args[i]);
}
if (files.length === 0) {
  console.error('usage: colourblind-simulate.mjs <in.png...> [--out dir] [--kinds protan,deutan,tritan,gray]');
  process.exit(1);
}
const lin = (c) => { const n = c / 255; return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; };
const srgb = (l) => { const v = Math.max(0, Math.min(1, l)); return 255 * (v <= 0.0031308 ? v * 12.92 : (1.055 * (v ** (1 / 2.4))) - 0.055); };
const LUT = Float32Array.from({ length: 256 }, (_, i) => lin(i));
for (const file of files) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const dir = out ?? dirname(file);
  mkdirSync(dir, { recursive: true });
  for (const kind of kinds) {
    const buf = Buffer.alloc(data.length);
    for (let p = 0; p < data.length; p += 3) {
      const r = LUT[data[p]]; const g = LUT[data[p + 1]]; const b = LUT[data[p + 2]];
      if (kind === 'gray') {
        const y = srgb((0.2126 * r) + (0.7152 * g) + (0.0722 * b));
        buf[p] = buf[p + 1] = buf[p + 2] = y;
      } else {
        const m = CVD_MATRICES[kind];
        for (let k = 0; k < 3; k += 1) buf[p + k] = srgb((m[k][0] * r) + (m[k][1] * g) + (m[k][2] * b));
      }
    }
    const name = basename(file).replace(/\.png$/i, '');
    const target = join(dir, `${name}.${kind}.png`);
    await sharp(buf, { raw: { width: info.width, height: info.height, channels: 3 } }).png().toFile(target);
    console.log(target);
  }
}
