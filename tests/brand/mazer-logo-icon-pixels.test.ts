import { Buffer } from 'node:buffer';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { describe, expect, test } from 'vitest';
import {
  MAZER_BOOT_LOADER_ICON_DATA_URI,
  MAZER_BOOT_LOADER_ICON_PIXELS
} from '../../src/brand/bootLoaderIconData';
import {
  ICO_SIZES,
  MASTER_RELATIVE_PATH,
  SOURCE_SIZE,
  buildExternalOutputs,
  buildOutputs,
  readAndVerifySource,
  sha256
} from '../../scripts/brand/generate-mazer-icons.mjs';
import { renderLoaderIconWebp } from '../../scripts/brand/generate-boot-loader-icon.mjs';

// Pixel proof for the 2026-12-30 fox-icon swap (it replaced the 2026-12-29 logo) (repo rule: a generated asset ships with a test that re-renders it and compares
// decoded pixels). Every delivered icon is re-rendered from the COMMITTED logo through the generator's own pure functions and
// compared, as decoded RGBA, with the file on disk. Two negative controls prove the comparison can fail.

const root = process.cwd();
const onDisk = (path: string): Buffer => readFileSync(resolve(root, path));

type Decoded = { data: Buffer; height: number; width: number };
const decode = async (payload: Buffer): Promise<Decoded> => {
  const { data, info } = await sharp(payload, { failOn: 'error' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, height: info.height, width: info.width };
};

/** Exact comparison; returns the first differing pixel (or null) so a failure names where the difference is. */
const firstDifference = (a: Decoded, b: Decoded): string | null => {
  if (a.width !== b.width || a.height !== b.height) return `size ${a.width}x${a.height} vs ${b.width}x${b.height}`;
  for (let offset = 0; offset < a.data.length; offset += 1) {
    if (a.data[offset] !== b.data[offset]) {
      const pixel = Math.floor(offset / 4);
      return `pixel (${pixel % a.width},${Math.floor(pixel / a.width)}) channel ${offset % 4}: ${a.data[offset]} vs ${b.data[offset]}`;
    }
  }
  return null;
};

/** PNG-in-ICO frames, decoded. */
const icoFrames = async (ico: Buffer): Promise<Array<{ pixels: Decoded; size: number }>> => {
  expect(ico.readUInt16LE(0)).toBe(0);
  expect(ico.readUInt16LE(2)).toBe(1);
  const count = ico.readUInt16LE(4);
  const frames: Array<{ pixels: Decoded; size: number }> = [];
  for (let index = 0; index < count; index += 1) {
    const entry = 6 + index * 16;
    const size = ico[entry] === 0 ? 256 : ico[entry];
    const length = ico.readUInt32LE(entry + 8);
    const offset = ico.readUInt32LE(entry + 12);
    frames.push({ pixels: await decode(ico.subarray(offset, offset + length)), size });
  }
  return frames;
};

/** Mean absolute RGB difference over pixels that are opaque in both images (0 = identical, 255 = opposite). */
const meanRgbDifference = (a: Decoded, b: Decoded): number => {
  let total = 0;
  let count = 0;
  for (let offset = 0; offset < a.data.length; offset += 4) {
    if (a.data[offset + 3] < 255 || b.data[offset + 3] < 255) continue;
    total += Math.abs(a.data[offset] - b.data[offset]) + Math.abs(a.data[offset + 1] - b.data[offset + 1]) + Math.abs(a.data[offset + 2] - b.data[offset + 2]);
    count += 3;
  }
  return count === 0 ? 255 : total / count;
};

const proofLines: string[] = [];
const prove = (line: string): void => {
  proofLines.push(line);
  console.log(`[logo-pixel-proof] ${line}`);
};

describe('Mazer logo swap: decoded-pixel proof', async () => {
  const { payload: source } = await readAndVerifySource(root);
  const built = await buildOutputs(source);
  const logoPixels = await decode(source);
  const masterOnDisk = onDisk(MASTER_RELATIVE_PATH);

  test('the committed logo is the supplied 1254 x 1254 file and the master is its resize, pixel for pixel', async () => {
    expect(logoPixels.width).toBe(SOURCE_SIZE);
    expect(logoPixels.height).toBe(SOURCE_SIZE);
    expect(built.master.equals(masterOnDisk)).toBe(true);
    const direct = await sharp(source).resize({ fit: 'fill', height: 1024, kernel: sharp.kernel.lanczos3, width: 1024 }).ensureAlpha().raw().toBuffer();
    // Same decode, same resize: the master carries the logo's pixels and nothing else (no retouching).
    expect(firstDifference(await decode(masterOnDisk), { data: direct, height: 1024, width: 1024 })).toBeNull();
    prove(`master ${sha256(masterOnDisk)} == lanczos3 resize of the logo (exact RGBA)`);
  });

  test.each([...built.outputs.keys()])('%s decodes to exactly the pixels re-rendered from the committed logo', async (path) => {
    const expected = built.outputs.get(path) as Buffer;
    if (path.endsWith('.ico')) {
      const [actualFrames, expectedFrames] = await Promise.all([icoFrames(onDisk(path)), icoFrames(expected)]);
      expect(actualFrames.map((frame) => frame.size)).toEqual([...ICO_SIZES]);
      expect(expectedFrames.length).toBe(actualFrames.length);
      actualFrames.forEach((frame, index) => {
        expect(frame.pixels.width, `${path} frame ${frame.size}`).toBe(frame.size);
        expect(firstDifference(frame.pixels, expectedFrames[index].pixels), `${path} frame ${frame.size}`).toBeNull();
      });
      prove(`${path} frames ${actualFrames.map((frame) => frame.size).join('/')} exact`);
      return;
    }
    const [actual, wanted] = await Promise.all([decode(onDisk(path)), decode(expected)]);
    expect(firstDifference(actual, wanted), path).toBeNull();
    prove(`${path} ${actual.width}x${actual.height} exact`);
  });

  test('the boot-loader icon (data module and index.html) is the re-rendered 256 px WebP, pixel for pixel', async () => {
    const dataUri = MAZER_BOOT_LOADER_ICON_DATA_URI;
    expect(dataUri.startsWith('data:image/webp;base64,')).toBe(true);
    const inline = Buffer.from(dataUri.slice('data:image/webp;base64,'.length), 'base64');
    const rendered = await renderLoaderIconWebp(built.master);
    expect(firstDifference(await decode(inline), await decode(rendered))).toBeNull();
    expect((await decode(inline)).width).toBe(MAZER_BOOT_LOADER_ICON_PIXELS);
    expect(readFileSync(resolve(root, 'index.html'), 'utf8')).toContain(dataUri);
    prove(`boot loader webp ${inline.length} B (${sha256(inline)}) exact vs re-render, also inlined in index.html`);
  });

  test('the store and cross-repo files are re-rendered from the same master with their own rules', async () => {
    const external = await buildExternalOutputs(built);
    const ios = await sharp(external.get('store/ios-app-store-1024.png') as Buffer).metadata();
    expect([ios.width, ios.height, ios.hasAlpha]).toEqual([1024, 1024, false]);
    const play = await sharp(external.get('store/google-play-icon-512.png') as Buffer).metadata();
    expect([play.width, play.height]).toEqual([512, 512]);
    expect((external.get('store/google-play-icon-512.png') as Buffer).length).toBeLessThan(1_000_000);
    const feature = await sharp(external.get('store/google-play-feature-graphic-1024x500.png') as Buffer).metadata();
    expect([feature.width, feature.height]).toEqual([1024, 500]);
    expect(external.get('fawxzzyweb/public/apps/mazer/icon.png')?.equals(masterOnDisk)).toBe(true);
    expect(external.get('fawxzzyweb/public/email/icons/mazer-192.png')?.equals(onDisk('public/icons/icon-192.png'))).toBe(true);
    prove('external files: iOS 1024 opaque, Play 512 < 1 MB, feature 1024x500, Web icon == master, email 192 == icon-192');
  });

  test('every delivered file carries the logo: close to the resized logo, far from a different image', async () => {
    const reference = await decode(await sharp(source).resize({ fit: 'fill', height: 512, kernel: sharp.kernel.lanczos3, width: 512 }).png().toBuffer());
    const icon512 = await decode(onDisk('public/icons/icon-512.png'));
    const near = meanRgbDifference(icon512, reference);
    expect(near).toBeLessThan(1.5);
    // A different image (the logo turned upside down) must be clearly farther away, so the measure discriminates.
    const flipped = await decode(await sharp(source).flip().resize({ fit: 'fill', height: 512, width: 512 }).png().toBuffer());
    const far = meanRgbDifference(icon512, flipped);
    expect(far).toBeGreaterThan(near * 5);
    prove(`icon-512 mean RGB distance to the resized logo ${near.toFixed(3)}; to a flipped logo ${far.toFixed(3)}`);
  });

  test('ORPHAN-ICON LINT: every image under the icon folders is generator output, an allow-listed source, and named in the surface doc', () => {
    const generated = new Set(built.outputs.keys());
    // Source art that is not an icon output: the logo archive and the share-hero frame (its own generator).
    const allowed = new Set(['src/brand/source-art/mazer-logo-original-1254.png', 'src/brand/source-art/share-hero-L7.png']);
    const files = [
      ...readdirSync(resolve(root, 'public/icons')).map((name) => `public/icons/${name}`),
      ...readdirSync(resolve(root, 'src/brand/source-art')).map((name) => `src/brand/source-art/${name}`),
      'public/favicon.ico'
    ].filter((path) => /.(png|ico|webp|svg|jpe?g)$/i.test(path));
    const doc = readFileSync(resolve(root, 'docs/ops/MAZER-LOGO-SWAP-2026-12-30.md'), 'utf8');
    const orphans = files.filter((path) => !generated.has(path) && !allowed.has(path));
    expect(orphans, 'image files no generator writes (add a generator output or an allow-list entry with a reason)').toEqual([]);
    const undocumented = files.filter((path) => !doc.includes(path.split('/').at(-1) as string));
    expect(undocumented, 'image files the surface doc does not name').toEqual([]);
    prove(`orphan-icon lint: ${files.length} image files, 0 orphans, 0 undocumented`);
  });

  test('NEGATIVE CONTROL 1: one changed pixel in an output copy makes the comparison fail', async () => {
    const path = 'public/icons/icon-192.png';
    const actual = await decode(onDisk(path));
    const tampered: Decoded = { ...actual, data: Buffer.from(actual.data) };
    const target = (96 * actual.width + 96) * 4;
    tampered.data[target] = (tampered.data[target] + 1) % 256;
    const difference = firstDifference(tampered, await decode(built.outputs.get(path) as Buffer));
    expect(difference).not.toBeNull();
    prove(`negative control 1 (one pixel +1 in icon-192): comparison FAILS at ${difference}`);
  });

  test('NEGATIVE CONTROL 2: outputs built from a different (old-style) source do not match the committed files', async () => {
    // Stand-in for the retired art: a different 1254 x 1254 picture. The generator is run on it without the master pin.
    const oldStyle = await sharp({ create: { background: { b: 40, g: 120, r: 20 }, channels: 3, height: SOURCE_SIZE, width: SOURCE_SIZE } })
      .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${SOURCE_SIZE}" height="${SOURCE_SIZE}"><rect x="200" y="200" width="800" height="800" fill="#c33"/></svg>`) }])
      .png()
      .toBuffer();
    const other = await buildOutputs(oldStyle, { verifyMaster: false });
    expect(other.master.equals(masterOnDisk)).toBe(false);
    let mismatches = 0;
    for (const [path, wanted] of other.outputs) {
      if (path.endsWith('.ico')) {
        if (!onDisk(path).equals(wanted)) mismatches += 1;
        continue;
      }
      if (firstDifference(await decode(onDisk(path)), await decode(wanted)) !== null) mismatches += 1;
    }
    expect(mismatches).toBe(other.outputs.size);
    prove(`negative control 2 (other source art): ${mismatches} of ${other.outputs.size} outputs FAIL the comparison`);
  });
});
