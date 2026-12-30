// Generates every Mazer brand icon from ONE committed source: Zac's fox-and-M icon (src/brand/source-art/mazer-logo-original-1254.png,
// committed unchanged, 2026-12-30; it replaced the 2026-12-29 logo, sha256 1d2d0d2e...). Deterministic (sharp only, no network). Steps:
//   1. source (1254 x 1254, pinned sha256) -> 1024 master (lanczos3, no sharpening, no colour change, metadata stripped),
//      written to src/brand/source-art/mazer-app-icon-master.png and pinned (MASTER_SHA256).
//   2. master -> favicon/Windows ICO, apple-touch, 192/512 "any", 192/512 maskable, 1024 copy.
//   3. `--external-out <dir>`: the FawxzzyWeb copies and the app-store files (outside this repo, never committed here).
// `--check` compares the repository outputs instead of writing. Doc: docs/ops/MAZER-LOGO-SWAP-2026-12-30.md.
//
// Usage: node scripts/brand/generate-mazer-icons.mjs [--check] [--output-root <dir>] [--proof-dir <dir>] [--external-out <dir>]
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SOURCE_RELATIVE_PATH = 'src/brand/source-art/mazer-logo-original-1254.png';
export const SOURCE_SHA256 = 'c7c1d89dc304bc38f6ef8766b51c480d8d8349cf529f83d17bf1493f86608d59';
export const SOURCE_BYTES = 1_873_682;
export const SOURCE_SIZE = 1254;
export const MASTER_RELATIVE_PATH = 'src/brand/source-art/mazer-app-icon-master.png';
// The master is a generated output (step 1). Its sha256 is pinned so a sharp/libvips change that alters the pixels fails
// loudly here instead of silently re-colouring every icon.
export const MASTER_SHA256 = '291b26222de6287ad98e9d12fa6a364e9562dcffbbe6cf134a628d9bff462bf8';
export const MASTER_SIZE = 1024;
export const MASKABLE_SAFE_DIAMETER_RATIO = 0.8;
// Bright logo art vs dim maze texture (measured on the fox-and-M icon, 2026-12-30, see the swap doc): the dim maze texture
// stays far below 48, the neon M, fox eyes, markers and their glow are 48+, and the bright-art radius is stable from a
// threshold of 48 to 120 (494.2 down to 491.7 px of 1024), so 80 sits safely inside that plateau. A pixel at 80+ is bright art.
export const BRIGHT_ART_MIN_CHANNEL = 80;
// Small bright specks (the scattered stars, under 100 px at 1254) are texture, not logo art: a bright connected group
// counts only when its area is at least this fraction of the image area (1/8000: 131 px at 1024, 196 px at 1254).
export const BRIGHT_ART_MIN_COMPONENT_AREA_RATIO = 1 / 8000;
// Favicon frames crop to the M/fox glyph (the largest bright group) plus this margin per side, as a fraction of the glyph box.
// 0.08 keeps the M's two top tips inside the 22% rounded corner (a corner cuts up to 0.064 x side; 0.08 / 1.16 = 0.069).
export const FAVICON_GLYPH_MARGIN_RATIO = 0.08;
// The ring of the master used to measure the logo's own edge colour (the maskable padding colour, so there is no seam).
export const EDGE_RING_PX = 8;
// iOS ignores transparency in apple-touch-icon (it paints black), so it is flattened on the brand background.
export const BRAND_BACKGROUND = Object.freeze({ b: 0x0f, g: 0x08, r: 0x02 });
export const FAVICON_CORNER_RATIO = 0.22;
export const ICO_SIZES = Object.freeze([16, 32, 48]);
export const STOREFRONT_WEBP_QUALITY = 80;
export const FEATURE_GRAPHIC = Object.freeze({ height: 500, width: 1024 });

export const sha256 = (payload) => createHash('sha256').update(payload).digest('hex');

export const pngOptions = Object.freeze({
  adaptiveFiltering: false,
  compressionLevel: 9,
  force: true,
  palette: false,
  progressive: false
});

const parseArguments = (arguments_) => {
  const options = { check: false, externalOut: null, outputRoot: REPO_ROOT, proofDir: null };
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    if (argument === '--check') {
      options.check = true;
      continue;
    }
    if (argument === '--output-root' || argument === '--proof-dir' || argument === '--external-out') {
      const value = arguments_[index + 1];
      if (!value || value.startsWith('--')) throw new Error(`${argument} requires a path.`);
      const resolvedValue = isAbsolute(value) ? resolve(value) : resolve(process.cwd(), value);
      if (argument === '--output-root') options.outputRoot = resolvedValue;
      else if (argument === '--proof-dir') options.proofDir = resolvedValue;
      else options.externalOut = resolvedValue;
      index += 1;
      continue;
    }
    throw new Error(`Unsupported argument: ${argument}`);
  }
  if (options.check && options.outputRoot !== REPO_ROOT) {
    throw new Error('--check compares against repository outputs and cannot be combined with --output-root.');
  }
  return options;
};

/** Step 1: the 1024 master. Pixels are the resized logo's pixels and nothing else (no retouching). */
export const renderMasterPng = (source) => (
  sharp(source, { failOn: 'error' })
    .resize({ fit: 'fill', height: MASTER_SIZE, kernel: sharp.kernel.lanczos3, width: MASTER_SIZE })
    .png(pngOptions)
    .toBuffer()
);

export const renderStandardPng = (master, size) => (
  sharp(master, { failOn: 'error' })
    .resize({ fit: 'fill', height: size, kernel: sharp.kernel.lanczos3, width: size, withoutEnlargement: true })
    .png(pngOptions)
    .toBuffer()
);

/**
 * Bright logo art on raw pixels: connected (8-way) groups of pixels with a channel >= BRIGHT_ART_MIN_CHANNEL whose area is
 * at least BRIGHT_ART_MIN_COMPONENT_AREA_RATIO of the image. Returns the farthest distance from the centre, the bounding
 * box of all bright art and the bounding box of the largest group (the M/fox glyph).
 */
export const measureBrightArtRaw = (data, width, height, channels, {
  minAreaRatio = BRIGHT_ART_MIN_COMPONENT_AREA_RATIO,
  minChannel = BRIGHT_ART_MIN_CHANNEL
} = {}) => {
  const bright = (pixel) => {
    const offset = pixel * channels;
    return Math.max(data[offset], data[offset + 1], data[offset + 2]) >= minChannel;
  };
  const minArea = minAreaRatio * width * height;
  const seen = new Uint8Array(width * height);
  const centreX = (width - 1) / 2;
  const centreY = (height - 1) / 2;
  let radius = 0;
  const box = { bottom: -1, left: width, right: -1, top: height };
  let glyph = null;
  const stack = [];
  for (let start = 0; start < width * height; start += 1) {
    if (seen[start] || !bright(start)) continue;
    seen[start] = 1;
    stack.push(start);
    const group = { area: 0, bottom: -1, left: width, radius: 0, right: -1, top: height };
    while (stack.length > 0) {
      const pixel = stack.pop();
      const x = pixel % width;
      const y = (pixel - x) / width;
      group.area += 1;
      group.left = Math.min(group.left, x);
      group.right = Math.max(group.right, x);
      group.top = Math.min(group.top, y);
      group.bottom = Math.max(group.bottom, y);
      group.radius = Math.max(group.radius, Math.hypot(x - centreX, y - centreY));
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const next = (ny * width) + nx;
          if (seen[next] || !bright(next)) continue;
          seen[next] = 1;
          stack.push(next);
        }
      }
    }
    if (group.area < minArea) continue;
    radius = Math.max(radius, group.radius);
    box.left = Math.min(box.left, group.left);
    box.right = Math.max(box.right, group.right);
    box.top = Math.min(box.top, group.top);
    box.bottom = Math.max(box.bottom, group.bottom);
    if (!glyph || group.area > glyph.area) glyph = group;
  }
  if (!glyph) throw new Error('No bright logo art found.');
  const { area, bottom, left, right, top } = glyph;
  return { box, glyph: { area, bottom, left, right, top }, radius };
};

export const measureBrightArt = async (image) => {
  const { data, info } = await sharp(image, { failOn: 'error' }).raw().toBuffer({ resolveWithObject: true });
  return measureBrightArtRaw(data, info.width, info.height, info.channels);
};

/** The logo's own edge colour: rounded mean of the outer EDGE_RING_PX ring. */
export const measureEdgeColour = async (master) => {
  const { data, info } = await sharp(master, { failOn: 'error' }).raw().toBuffer({ resolveWithObject: true });
  const sums = [0, 0, 0];
  let count = 0;
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const inner = x >= EDGE_RING_PX && y >= EDGE_RING_PX && x < info.width - EDGE_RING_PX && y < info.height - EDGE_RING_PX;
      if (inner) continue;
      const offset = ((y * info.width) + x) * info.channels;
      for (let channel = 0; channel < 3; channel += 1) sums[channel] += data[offset + channel];
      count += 1;
    }
  }
  const [r, g, b] = sums.map((sum) => Math.round(sum / count));
  return Object.freeze({ b, g, r });
};

export const colourHex = ({ b, g, r }) => `#${[r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('')}`;

/** Maskable layout: the master is scaled so the farthest BRIGHT art lands on the 80% safe circle. */
export const maskableLayout = (size, brightRadius) => {
  const innerSize = Math.floor((size * MASKABLE_SAFE_DIAMETER_RATIO * MASTER_SIZE) / (2 * brightRadius));
  return { innerSize, inset: Math.floor((size - innerSize) / 2) };
};

export const renderMaskablePng = async (master, size, brightRadius, edgeColour) => {
  // A maskable icon's guaranteed safe zone is the centred circle whose diameter is 80% of the canvas. The bright logo art
  // (glyph, trails, markers) fits inside it, so every platform mask leaves all of it showing; the dim maze texture may
  // run past it. The padding is the logo's own edge colour, so the scaled image has no visible seam.
  const { innerSize, inset } = maskableLayout(size, brightRadius);
  const resized = await renderStandardPng(master, innerSize);
  return sharp({ create: { background: edgeColour, channels: 3, height: size, width: size } })
    .composite([{ input: resized, left: inset, top: inset }])
    .png(pngOptions)
    .toBuffer();
};

/** Alternative B (stills only, not shipped): the whole square inside the safe circle. */
export const renderMaskableWholeSquarePng = async (master, size, edgeColour) => {
  const innerSize = Math.floor((size * MASKABLE_SAFE_DIAMETER_RATIO) / Math.SQRT2);
  const inset = Math.floor((size - innerSize) / 2);
  const resized = await renderStandardPng(master, innerSize);
  return sharp({ create: { background: edgeColour, channels: 3, height: size, width: size } })
    .composite([{ input: resized, left: inset, top: inset }])
    .png(pngOptions)
    .toBuffer();
};

export const renderAppleTouchPng = (master, size) => (
  sharp(master, { failOn: 'error' })
    .flatten({ background: BRAND_BACKGROUND })
    .resize({ fit: 'fill', height: size, kernel: sharp.kernel.lanczos3, width: size })
    .removeAlpha()
    .png(pngOptions)
    .toBuffer()
);

/** Favicon crop: a square around the M/fox glyph box plus FAVICON_GLYPH_MARGIN_RATIO, clamped inside the master. */
export const faviconCrop = (glyph) => {
  const width = glyph.right - glyph.left + 1;
  const height = glyph.bottom - glyph.top + 1;
  const side = Math.min(MASTER_SIZE, Math.round(Math.max(width, height) * (1 + (2 * FAVICON_GLYPH_MARGIN_RATIO))));
  const clamp = (start) => Math.max(0, Math.min(MASTER_SIZE - side, start));
  return {
    height: side,
    left: clamp(Math.round(((glyph.left + glyph.right + 1) / 2) - (side / 2))),
    top: clamp(Math.round(((glyph.top + glyph.bottom + 1) / 2) - (side / 2))),
    width: side
  };
};

const roundedMask = (size, ratio) => Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${Math.round(size * ratio)}" fill="#fff"/></svg>`
);

/** Favicon: crop to the glyph, round the corners (transparent), so a 16 px tab shows the M/fox, not a dark smudge. */
export const renderFaviconPng = (master, size, crop) => (
  sharp(master, { failOn: 'error' })
    .extract(crop)
    .resize({ fit: 'fill', height: size, kernel: sharp.kernel.lanczos3, width: size })
    .ensureAlpha()
    .composite([{ blend: 'dest-in', input: roundedMask(size, FAVICON_CORNER_RATIO) }])
    .png(pngOptions)
    .toBuffer()
);

/** Alternative B (stills only, not shipped): the whole square at favicon size. */
export const renderFaviconWholeSquarePng = (master, size) => renderFaviconPng(master, size, {
  height: MASTER_SIZE, left: 0, top: 0, width: MASTER_SIZE
});

export const createPngIco = (entries) => {
  const directorySize = 6 + (entries.length * 16);
  const header = Buffer.alloc(directorySize);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let payloadOffset = directorySize;
  for (const [index, entry] of entries.entries()) {
    const directoryOffset = 6 + (index * 16);
    header.writeUInt8(entry.size === 256 ? 0 : entry.size, directoryOffset);
    header.writeUInt8(entry.size === 256 ? 0 : entry.size, directoryOffset + 1);
    header.writeUInt8(0, directoryOffset + 2);
    header.writeUInt8(0, directoryOffset + 3);
    header.writeUInt16LE(1, directoryOffset + 4);
    header.writeUInt16LE(32, directoryOffset + 6);
    header.writeUInt32LE(entry.payload.length, directoryOffset + 8);
    header.writeUInt32LE(payloadOffset, directoryOffset + 12);
    payloadOffset += entry.payload.length;
  }
  return Buffer.concat([header, ...entries.map((entry) => entry.payload)]);
};

/** Reads the committed source and refuses anything but Zac's exact file. */
export const readAndVerifySource = async (root = REPO_ROOT) => {
  const payload = await readFile(resolve(root, SOURCE_RELATIVE_PATH));
  const metadata = await sharp(payload, { failOn: 'error' }).metadata();
  const identity = {
    bytes: payload.length,
    format: metadata.format,
    height: metadata.height,
    path: SOURCE_RELATIVE_PATH,
    sha256: sha256(payload),
    width: metadata.width
  };
  if (
    identity.sha256 !== SOURCE_SHA256
    || identity.bytes !== SOURCE_BYTES
    || identity.width !== SOURCE_SIZE
    || identity.height !== SOURCE_SIZE
    || identity.format !== 'png'
    || (metadata.orientation ?? 1) !== 1
  ) {
    throw new Error(`Canonical logo source identity mismatch: ${JSON.stringify(identity)}`);
  }
  return { identity, payload };
};

/** Every repository output, from the source, in memory. */
export const buildOutputs = async (source, { verifyMaster = true } = {}) => {
  const master = await renderMasterPng(source);
  if (verifyMaster && sha256(master) !== MASTER_SHA256) {
    throw new Error(`Rendered master sha256 ${sha256(master)} differs from the pinned MASTER_SHA256 ${MASTER_SHA256} (sharp/libvips changed?).`);
  }
  const [art, edgeColour] = await Promise.all([measureBrightArt(master), measureEdgeColour(master)]);
  const crop = faviconCrop(art.glyph);
  const [appleTouch, standard192, standard512, maskable192, maskable512] = await Promise.all([
    renderAppleTouchPng(master, 180),
    renderStandardPng(master, 192),
    renderStandardPng(master, 512),
    renderMaskablePng(master, 192, art.radius, edgeColour),
    renderMaskablePng(master, 512, art.radius, edgeColour)
  ]);
  const icoEntries = await Promise.all(ICO_SIZES.map(async (size) => ({ payload: await renderFaviconPng(master, size, crop), size })));
  const ico = createPngIco(icoEntries);
  return {
    art,
    crop,
    edgeColour,
    icoEntries,
    master,
    outputs: new Map([
      [MASTER_RELATIVE_PATH, master],
      ['public/favicon.ico', ico],
      ['public/icons/mazer-app-icon.ico', ico],
      ['public/icons/mazer-app-icon.png', master],
      ['public/icons/apple-touch-icon.png', appleTouch],
      ['public/icons/icon-192.png', standard192],
      ['public/icons/icon-512.png', standard512],
      ['public/icons/icon-192-maskable.png', maskable192],
      ['public/icons/icon-512-maskable.png', maskable512]
    ])
  };
};

/**
 * Files for OTHER places (never committed here): the FawxzzyWeb copies (same size/format as the files they replace) and
 * the store icons. Keys are paths relative to the --external-out folder.
 */
export const buildExternalOutputs = async ({ master, outputs }) => {
  const [storefront, iosStore, playIcon, featureLogo] = await Promise.all([
    sharp(master, { failOn: 'error' })
      .resize({ fit: 'fill', height: 256, kernel: sharp.kernel.lanczos3, width: 256 })
      .removeAlpha()
      .webp({ effort: 6, quality: STOREFRONT_WEBP_QUALITY })
      .toBuffer(),
    sharp(master, { failOn: 'error' }).flatten({ background: BRAND_BACKGROUND }).removeAlpha().png(pngOptions).toBuffer(),
    sharp(master, { failOn: 'error' })
      .resize({ fit: 'fill', height: 512, kernel: sharp.kernel.lanczos3, width: 512 })
      .ensureAlpha(1)
      .png(pngOptions)
      .toBuffer(),
    renderStandardPng(master, FEATURE_GRAPHIC.height)
  ]);
  const featureGraphic = await sharp({
    create: { background: BRAND_BACKGROUND, channels: 3, height: FEATURE_GRAPHIC.height, width: FEATURE_GRAPHIC.width }
  })
    .composite([{ input: featureLogo, left: Math.floor((FEATURE_GRAPHIC.width - FEATURE_GRAPHIC.height) / 2), top: 0 }])
    .removeAlpha()
    .png(pngOptions)
    .toBuffer();
  return new Map([
    ['fawxzzyweb/public/apps/mazer/icon.png', master],
    ['fawxzzyweb/public/apps/mazer/storefront-icon.webp', storefront],
    ['fawxzzyweb/public/email/icons/mazer-192.png', outputs.get('public/icons/icon-192.png')],
    ['store/ios-app-store-1024.png', iosStore],
    ['store/google-play-icon-512.png', playIcon],
    ['store/google-play-feature-graphic-1024x500.png', featureGraphic]
  ]);
};

const writeAll = async (outputRoot, outputs) => {
  for (const [relativePath, payload] of outputs) {
    const outputPath = resolve(outputRoot, relativePath);
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, payload);
  }
};

const checkOutputs = async (outputs) => {
  const mismatches = [];
  for (const [relativePath, expected] of outputs) {
    let actual = null;
    try {
      actual = await readFile(resolve(REPO_ROOT, relativePath));
    } catch {
      // Missing output is reported through the same deterministic mismatch.
    }
    if (!actual || !actual.equals(expected)) mismatches.push(relativePath);
  }
  if (mismatches.length > 0) throw new Error(`Generated icon outputs are stale or missing: ${mismatches.join(', ')}`);
};

const writeProofPreviews = async (proofDir, icoEntries, outputs) => {
  await mkdir(proofDir, { recursive: true });
  for (const entry of icoEntries) await writeFile(resolve(proofDir, `standard-${entry.size}.png`), entry.payload);
  await writeFile(resolve(proofDir, 'apple-touch-180.png'), outputs.get('public/icons/apple-touch-icon.png'));
  await writeFile(resolve(proofDir, 'standard-192.png'), outputs.get('public/icons/icon-192.png'));
  await writeFile(resolve(proofDir, 'maskable-192.png'), outputs.get('public/icons/icon-192-maskable.png'));
  await writeFile(resolve(proofDir, 'standard-512.png'), outputs.get('public/icons/icon-512.png'));
  await writeFile(resolve(proofDir, 'maskable-512.png'), outputs.get('public/icons/icon-512-maskable.png'));
  await writeFile(resolve(proofDir, 'standard-1024.png'), outputs.get('public/icons/mazer-app-icon.png'));
};

const main = async () => {
  const options = parseArguments(process.argv.slice(2));
  const { identity, payload: source } = await readAndVerifySource();
  const built = await buildOutputs(source);
  const { art, crop, edgeColour, icoEntries, master, outputs } = built;

  if (options.check) await checkOutputs(outputs);
  else await writeAll(options.outputRoot, outputs);
  if (options.proofDir) await writeProofPreviews(options.proofDir, icoEntries, outputs);
  let external = null;
  if (options.externalOut) {
    external = await buildExternalOutputs(built);
    await writeAll(options.externalOut, external);
  }

  const describe = (map) => Object.fromEntries([...map].map(([relativePath, payload]) => [relativePath, {
    bytes: payload.length,
    sha256: sha256(payload)
  }]));
  console.log(JSON.stringify({
    check: options.check,
    external: external ? { outputRoot: options.externalOut, outputs: describe(external) } : null,
    favicon: { crop, glyphMarginRatio: FAVICON_GLYPH_MARGIN_RATIO },
    generator: 'sharp-lanczos3-logo-1254-master-1024-png-ico-v3',
    maskable: {
      background: colourHex(edgeColour),
      brightArtMinChannel: BRIGHT_ART_MIN_CHANNEL,
      brightArtRadiusPx: Math.ceil(art.radius),
      brightLogoArtFitsGuaranteedSafeCircle: true,
      safeDiameterRatio: MASKABLE_SAFE_DIAMETER_RATIO
    },
    master: { path: MASTER_RELATIVE_PATH, sha256: sha256(master) },
    outputRoot: options.outputRoot,
    outputs: describe(outputs),
    source: identity
  }, null, 2));
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
