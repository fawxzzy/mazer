/**
 * Daily redo v2 match check (scripts/test-harness/run.mjs): Daily Enter must show the SAME game screen as Endless Enter,
 * apart from the maze itself and the "DAILY LEVEL" label. Two checks per frame pair:
 * - pixels: every pixel outside the masks (the union of both boards, the announcer band) compared per channel;
 * - DOM: every visible element's tag, classes, box and key computed styles (the HUD and chrome are DOM or canvas).
 * Plus a side-by-side PNG (Endless left, Daily right, masks outlined) for a person to read.
 */
import sharp from 'sharp';

/** A channel difference above this counts the pixel as different (absorbs PNG and anti-alias noise). */
export const MATCH_CHANNEL_TOLERANCE = 24;
/** Share of unmasked pixels allowed to differ before the frame pair FAILs (0.2 %: a moved or recoloured element is far more). */
export const MATCH_PIXEL_BUDGET = 0.002;

/** Masks in CSS px -> device px rectangles clipped to the image. */
const toDevice = (masks, scale, width, height) => masks.map((m) => {
  const x0 = Math.max(0, Math.floor(m.x * scale));
  const y0 = Math.max(0, Math.floor(m.y * scale));
  const x1 = Math.min(width, Math.ceil((m.x + m.w) * scale));
  const y1 = Math.min(height, Math.ceil((m.y + m.h) * scale));
  return { x0, x1, y0, y1 };
}).filter((m) => m.x1 > m.x0 && m.y1 > m.y0);

/** Pure core: compares two RGBA buffers of the same size outside `deviceMasks`. Exported for the unit test. */
export const diffRgba = (a, b, width, height, deviceMasks, tolerance = MATCH_CHANNEL_TOLERANCE) => {
  let compared = 0;
  let differing = 0;
  const box = { x0: width, x1: -1, y0: height, y1: -1 };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (deviceMasks.some((m) => x >= m.x0 && x < m.x1 && y >= m.y0 && y < m.y1)) continue;
      compared += 1;
      const i = ((y * width) + x) * 4;
      if (Math.abs(a[i] - b[i]) > tolerance || Math.abs(a[i + 1] - b[i + 1]) > tolerance || Math.abs(a[i + 2] - b[i + 2]) > tolerance) {
        differing += 1;
        box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
      }
    }
  }
  return { compared, differing, share: compared === 0 ? 0 : differing / compared, box: differing > 0 ? box : null };
};

const raw = async (file) => {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, height: info.height, width: info.width };
};

/** Pixel diff of two screenshots outside `masks` (CSS px; `scale` = device pixel ratio). */
export const diffScreens = async (fileA, fileB, masks, scale) => {
  const [a, b] = await Promise.all([raw(fileA), raw(fileB)]);
  if (a.width !== b.width || a.height !== b.height) return { compared: 0, differing: 1, share: 1, box: null, sizeMismatch: true };
  return diffRgba(a.data, b.data, a.width, a.height, toDevice(masks, scale, a.width, a.height));
};

/** Endless left, Daily right, masks outlined in magenta, saved to `out`. */
export const sideBySide = async (fileA, fileB, masks, scale, out) => {
  const [ma, mb] = await Promise.all([sharp(fileA).metadata(), sharp(fileB).metadata()]);
  const w = ma.width + mb.width + 12;
  const h = Math.max(ma.height, mb.height);
  const rects = toDevice(masks, scale, ma.width, ma.height)
    .map((m) => `<rect x="${m.x0}" y="${m.y0}" width="${m.x1 - m.x0}" height="${m.y1 - m.y0}" fill="none" stroke="#ff00ff" stroke-width="${Math.max(2, Math.round(scale))}" stroke-dasharray="8 6"/>`);
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${rects.join('')}${rects.map((r) => r.replace(/x="(\d+)"/, (_, x) => `x="${Number(x) + ma.width + 12}"`)).join('')}</svg>`);
  await sharp({ create: { background: '#202020', channels: 4, height: h, width: w } })
    .composite([{ input: fileA, left: 0, top: 0 }, { input: fileB, left: ma.width + 12, top: 0 }, { input: svg, left: 0, top: 0 }])
    .png().toFile(out);
  return out;
};

/** In-page: a signature of every visible element outside the canvas (tag, classes, box, key computed styles). */
export const DOM_SIGNATURE_FN = () => {
  const out = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (el.tagName === 'CANVAS' || el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) continue;
    out.push(`${el.tagName.toLowerCase()}.${[...el.classList].sort().join('.')}#${el.id}|${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)}x${Math.round(r.height)}|${s.fontFamily} ${s.fontSize} ${s.fontWeight}|${s.color}|${s.backgroundColor}|${(el.children.length === 0 ? el.textContent ?? '' : '').trim().slice(0, 40)}`);
  }
  return out;
};

/** Lines only one side has (Endless vs Daily); empty = the DOM matches. */
export const diffDomSignatures = (a, b) => {
  const sa = new Set(a);
  const sb = new Set(b);
  return { onlyEndless: a.filter((x) => !sb.has(x)), onlyDaily: b.filter((x) => !sa.has(x)) };
};
