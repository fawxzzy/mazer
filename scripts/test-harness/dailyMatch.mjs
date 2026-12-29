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

/**
 * Backdrop star specks: the rainbow backdrop stars (src/render/backdropStarHue.ts) take their hue from the SCENE clock,
 * which reduced motion does not stop, so two separate loads show the same stars at the same places in different
 * colours. A differing patch counts as such a speck only when it is small (both sides of its box <= `maxSide` device px)
 * AND lit on BOTH sides for at least half its pixels (the same star, recoloured). A star that appears or vanishes, a
 * moved button, or a ring around a button is not a speck and still counts.
 */
export const MATCH_SPECK_MAX_SIDE_CSS = 16;
/** A pixel is "lit" (part of a star rather than the dark backdrop) when its brightest channel is above this. */
export const MATCH_SPECK_LIT_LEVEL = 48;

const litAt = (buf, i) => Math.max(buf[i], buf[i + 1], buf[i + 2]) > MATCH_SPECK_LIT_LEVEL;

/** 8-connected patches of the diff map; small patches lit on both sides are specks. */
const splitSpecks = (a, b, width, height, diffMap, maxSide) => {
  const seen = new Uint8Array(width * height);
  const stack = [];
  let speckPatches = 0;
  let speckPixels = 0;
  let realPixels = 0;
  const realBox = { x0: width, x1: -1, y0: height, y1: -1 };
  for (let start = 0; start < diffMap.length; start += 1) {
    if (!diffMap[start] || seen[start]) continue;
    const pixels = [];
    seen[start] = 1;
    stack.push(start);
    while (stack.length > 0) {
      const p = stack.pop();
      pixels.push(p);
      const px = p % width;
      const py = (p - px) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = px + dx;
          const ny = py + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const n = (ny * width) + nx;
          if (diffMap[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
        }
      }
    }
    let x0 = width; let x1 = -1; let y0 = height; let y1 = -1; let litBoth = 0;
    for (const p of pixels) {
      const px = p % width; const py = (p - px) / width;
      x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
      if (litAt(a, p * 4) && litAt(b, p * 4)) litBoth += 1;
    }
    const small = (x1 - x0 + 1) <= maxSide && (y1 - y0 + 1) <= maxSide;
    if (small && litBoth * 2 >= pixels.length) {
      speckPatches += 1;
      speckPixels += pixels.length;
    } else {
      realPixels += pixels.length;
      realBox.x0 = Math.min(realBox.x0, x0); realBox.x1 = Math.max(realBox.x1, x1);
      realBox.y0 = Math.min(realBox.y0, y0); realBox.y1 = Math.max(realBox.y1, y1);
    }
  }
  return { realBox: realPixels > 0 ? realBox : null, realPixels, speckPatches, speckPixels };
};

/**
 * Pure core: compares two RGBA buffers of the same size outside `deviceMasks`. Exported for the unit test.
 * With `speckMaxSide` (device px) it also splits the difference into backdrop star specks and real difference:
 * `realShare` is what the budget judges.
 */
export const diffRgba = (a, b, width, height, deviceMasks, tolerance = MATCH_CHANNEL_TOLERANCE, speckMaxSide = 0) => {
  let compared = 0;
  let differing = 0;
  const box = { x0: width, x1: -1, y0: height, y1: -1 };
  const diffMap = speckMaxSide > 0 ? new Uint8Array(width * height) : null;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (deviceMasks.some((m) => x >= m.x0 && x < m.x1 && y >= m.y0 && y < m.y1)) continue;
      compared += 1;
      const i = ((y * width) + x) * 4;
      if (Math.abs(a[i] - b[i]) > tolerance || Math.abs(a[i + 1] - b[i + 1]) > tolerance || Math.abs(a[i + 2] - b[i + 2]) > tolerance) {
        differing += 1;
        if (diffMap) diffMap[(y * width) + x] = 1;
        box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
      }
    }
  }
  const base = { compared, differing, share: compared === 0 ? 0 : differing / compared, box: differing > 0 ? box : null };
  if (!diffMap) return base;
  const specks = splitSpecks(a, b, width, height, diffMap, speckMaxSide);
  return { ...base, ...specks, realShare: compared === 0 ? 0 : specks.realPixels / compared };
};

const raw = async (file) => {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, height: info.height, width: info.width };
};

/** Pixel diff of two screenshots outside `masks` (CSS px; `scale` = device pixel ratio). */
export const diffScreens = async (fileA, fileB, masks, scale) => {
  const [a, b] = await Promise.all([raw(fileA), raw(fileB)]);
  if (a.width !== b.width || a.height !== b.height) return { compared: 0, differing: 1, share: 1, realShare: 1, box: null, sizeMismatch: true };
  const speckMaxSide = Math.round(MATCH_SPECK_MAX_SIDE_CSS * scale);
  return diffRgba(a.data, b.data, a.width, a.height, toDevice(masks, scale, a.width, a.height), MATCH_CHANNEL_TOLERANCE, speckMaxSide);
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

/** The level announcer read window after the Enter tap (the harness samples it every animation frame). */
export const ANNOUNCER_WINDOW_MS = 5000;
/** What the Daily build-in shows where Endless shows its level number (src/legacy-runtime/dailyGameRun.ts). */
export const DAILY_ANNOUNCER_WORD = 'DAILY LEVEL';
/** Width share the label may take before its cells shrink (DAILY_GAME_LEVEL_LABEL_MAX_WIDTH_SHARE, pinned by a test). */
export const DAILY_ANNOUNCER_MAX_WIDTH_SHARE = 0.86;
/** Glyph rows of the tile-block font (5x7 bitmap, resolveLegacyGlyphWordLayout). */
export const GLYPH_ROWS = 7;

/**
 * One side's announcer verdict from per-frame QA reads ({ t, visible, alpha, word, bounds, gameW, gameH }). Endless must
 * show its level number, Daily only DAILY_ANNOUNCER_WORD (never digits), inside the screen, at a readable peak alpha.
 */
export const summariseAnnouncer = (mode, samples) => {
  const shown = samples.filter((s) => s.visible && s.alpha > 0.02);
  const words = [...new Set(shown.map((s) => s.word))];
  const peak = shown.reduce((m, s) => Math.max(m, s.alpha), 0);
  const offscreen = shown.filter((s) => s.bounds && (s.bounds.x < -0.5 || s.bounds.y < -0.5 || s.bounds.x + s.bounds.w > s.gameW + 0.5 || s.bounds.y + s.bounds.h > s.gameH + 0.5));
  const problems = [];
  if (shown.length === 0) problems.push(`${mode}: the level announcer never drew in the first ${ANNOUNCER_WINDOW_MS} ms (${samples.length} frames read)`);
  else if (mode === 'daily' && (words.length !== 1 || words[0] !== DAILY_ANNOUNCER_WORD)) problems.push(`daily: announcer showed ${JSON.stringify(words)}, expected only "${DAILY_ANNOUNCER_WORD}"`);
  else if (mode === 'endless' && !words.every((word) => /^\d+$/.test(word ?? ''))) problems.push(`endless: announcer showed ${JSON.stringify(words)}, expected the level number`);
  if (offscreen.length > 0) problems.push(`${mode}: announcer word outside the screen in ${offscreen.length} frames, e.g. ${JSON.stringify(offscreen[0].bounds)} on ${offscreen[0].gameW}x${offscreen[0].gameH}`);
  if (shown.length > 0 && peak < 0.5) problems.push(`${mode}: announcer peak alpha ${peak} (< 0.5)`);
  // The build-in itself (2026-12-28: Daily skipped it entirely, straight to an idle board, so the announcer never ran):
  // the board's draw phase per frame and the first frame the board takes input.
  const play = samples.filter((s) => s.mode === 'play' && typeof s.phase === 'string');
  const phases = play.reduce((list, s) => (list[list.length - 1] === s.phase ? list : [...list, s.phase]), []);
  const building = play.filter((s) => s.phase === 'building');
  const readySample = samples.find((s) => s.ready === true);
  const readyMs = readySample?.t ?? null;
  // Engine clock (scene time) from the first building frame to the first play-ready frame: immune to the still freeze.
  const sceneToReadyMs = building[0] && readySample && Number.isFinite(building[0].scene) && Number.isFinite(readySample.scene) ? readySample.scene - building[0].scene : null;
  const expectedReadyMs = building.map((s) => s.expectedReadyMs).find((v) => Number.isFinite(v) && v > 0) ?? null;
  const buildTiles = building.map((s) => s.buildTiles).find((v) => Number.isFinite(v) && v > 0) ?? null;
  if (samples.some((s) => typeof s.phase === 'string') && building.length === 0) problems.push(`${mode}: the board never built in (draw phases after Enter ${JSON.stringify(phases)})`);
  const cssBoxes = shown.map((s) => s.css).filter(Boolean);
  // Engine clock (scene time) for the announcer span and fade when every shown frame carries it: a reduced-motion intro
  // is one 200 ms crossfade, so a wall-clock span over a handful of frames (one long first frame, the still freeze)
  // swings 2-5x between two identical timelines (2026-12-28: 23 ms vs 134 ms on the same engine formula).
  const sceneClock = shown.length > 0 && shown.every((s) => Number.isFinite(s.scene));
  const clock = (s) => (sceneClock ? s.scene : s.t);
  return {
    alphaCurve: shown.map((s) => ({ alpha: s.alpha, dt: clock(s) - clock(shown[0]) })),
    clock: sceneClock ? 'scene' : 'wall',
    span: shown.length > 0 ? clock(shown[shown.length - 1]) - clock(shown[0]) : null,
    bounds: shown.find((s) => s.alpha === peak)?.bounds ?? null,
    buildFirstMs: building[0]?.t ?? null,
    buildFrames: building.length,
    buildLastMs: building[building.length - 1]?.t ?? null,
    buildTiles,
    cssBox: cssBoxes.length > 0 ? unionBox(cssBoxes) : null,
    expectedReadyMs,
    gameW: samples.find((s) => Number.isFinite(s.gameW))?.gameW ?? null,
    firstMs: shown[0]?.t ?? null,
    frames: shown.length,
    lastMs: shown[shown.length - 1]?.t ?? null,
    peak,
    phases,
    problems,
    read: samples.length,
    readyMs,
    sceneToReadyMs,
    words
  };
};

/** The smallest box holding every box ({ x, y, w, h }). */
export const unionBox = (boxes) => {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { h: Math.max(...boxes.map((b) => b.y + b.h)) - y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, x, y };
};

/**
 * Mean |alpha difference| of the two announcer fades. The hold between fade-in and fade-out lasts as long as the build
 * (introTimeline: clamp(tiles / 70 per s, 2000, 3200) ms), so a bigger maze holds longer with the same fades: each Endless
 * frame in the first half of its curve is lined up on the first visible frame, each in the second half on the last one,
 * against the Daily frame nearest that offset (an offset outside the Daily curve counts as alpha 0).
 */
export const alphaCurveGap = (curveE, curveD) => {
  if (curveE.length === 0 || curveD.length === 0) return 1;
  const spanE = curveE[curveE.length - 1].dt;
  const spanD = curveD[curveD.length - 1].dt;
  const at = (curve, dt) => {
    if (dt < -34 || dt > curve[curve.length - 1].dt + 34) return 0;
    return curve.reduce((best, p) => (Math.abs(p.dt - dt) < Math.abs(best.dt - dt) ? p : best), curve[0]).alpha;
  };
  const total = curveE.reduce((sum, p) => sum + Math.abs(p.alpha - at(curveD, p.dt <= spanE / 2 ? p.dt : spanD - (spanE - p.dt))), 0);
  return Number((total / curveE.length).toFixed(3));
};

/**
 * Cell sizes of the two words (glyph height / GLYPH_ROWS) and whether Daily's smaller cells are forced by the width:
 * one more px per cell would push its columns past DAILY_ANNOUNCER_MAX_WIDTH_SHARE of the screen.
 */
export const glyphFit = (boundsE, boundsD, gameW) => {
  const cellE = Number((boundsE.h / GLYPH_ROWS).toFixed(2));
  const cellD = Number((boundsD.h / GLYPH_ROWS).toFixed(2));
  const columns = Math.round(boundsD.w / Math.max(0.01, cellD));
  const widthBound = Number.isFinite(gameW) && (Math.round(cellD) + 1) * columns > (gameW * DAILY_ANNOUNCER_MAX_WIDTH_SHARE) - 1;
  return { cellD, cellE, columns, widthBound };
};

/** Max gap between the two sides' announcer start (Daily's Enter waits on its try start first), and min span share. */
export const ANNOUNCER_START_SKEW_MS = 600;
export const ANNOUNCER_MIN_SPAN_SHARE = 0.6;

/**
 * Endless vs Daily: Daily's announcer must be up in the same window Endless shows its number (start within
 * ANNOUNCER_START_SKEW_MS, span at least ANNOUNCER_MIN_SPAN_SHARE of Endless's) and centred on the same spot (2 px).
 */
export const compareAnnouncers = (endless, daily) => {
  const problems = [];
  const notes = [];
  if (!endless || !daily) return { notes, problems: [`announcer reads missing (endless ${endless ? 'read' : 'none'}, daily ${daily ? 'read' : 'none'})`] };
  notes.push(`announcer endless ${JSON.stringify(endless.words)} ${endless.firstMs}-${endless.lastMs} ms; daily ${JSON.stringify(daily.words)} ${daily.firstMs}-${daily.lastMs} ms`);
  if (endless.frames === 0 || daily.frames === 0) return { notes, problems };
  // Span on the engine clock when both sides carry it (summariseAnnouncer), else wall clock after the tap.
  const sameClock = endless.clock === 'scene' && daily.clock === 'scene' && Number.isFinite(endless.span) && Number.isFinite(daily.span);
  const spanE = sameClock ? endless.span : endless.lastMs - endless.firstMs;
  const spanD = sameClock ? daily.span : daily.lastMs - daily.firstMs;
  const clockName = sameClock ? 'engine clock' : 'wall clock';
  notes.push(`announcer span (${clockName}): endless ${spanE} ms, daily ${spanD} ms`);
  if (Math.abs(daily.firstMs - endless.firstMs) > ANNOUNCER_START_SKEW_MS) problems.push(`announcer start differs: endless ${endless.firstMs} ms, daily ${daily.firstMs} ms after the tap (budget ${ANNOUNCER_START_SKEW_MS} ms)`);
  if (spanD < spanE * ANNOUNCER_MIN_SPAN_SHARE) problems.push(`daily announcer up ${spanD} ms vs endless ${spanE} ms on the ${clockName} (< ${ANNOUNCER_MIN_SPAN_SHARE * 100}%)`);
  const centre = (b) => (b ? { x: b.x + (b.w / 2), y: b.y + (b.h / 2) } : null);
  const ce = centre(endless.bounds);
  const cd = centre(daily.bounds);
  if (ce && cd && (Math.abs(ce.x - cd.x) > 2 || Math.abs(ce.y - cd.y) > 2)) problems.push(`announcer centre differs: endless ${JSON.stringify(ce)}, daily ${JSON.stringify(cd)}`);
  // Same font size: the glyph height matches, unless the 11-letter label at the number's cell size would be wider than
  // DAILY_ANNOUNCER_MAX_WIDTH_SHARE of the screen; then it must be the largest whole cell size that fits (never smaller).
  if (endless.bounds && daily.bounds) {
    const glyph = glyphFit(endless.bounds, daily.bounds, daily.gameW);
    notes.push(`announcer glyph: endless cell ${glyph.cellE} px, daily cell ${glyph.cellD} px x ${glyph.columns} columns on ${daily.gameW} px (${glyph.widthBound ? 'width-bound' : 'same size'})`);
    if (glyph.cellD > glyph.cellE + 0.2 || (Math.abs(endless.bounds.h - daily.bounds.h) > ANNOUNCER_GLYPH_H_TOLERANCE && !glyph.widthBound)) problems.push(`announcer glyph height differs: endless ${endless.bounds.h}, daily ${daily.bounds.h} game px (not width-bound: ${glyph.columns} columns x ${glyph.cellD + 1} px fits ${daily.gameW} px)`);
  }
  const gap = alphaCurveGap(endless.alphaCurve ?? [], daily.alphaCurve ?? []);
  notes.push(`announcer fade: mean alpha gap ${gap} (budget ${ANNOUNCER_ALPHA_GAP_MAX}), peaks ${endless.peak} / ${daily.peak}`);
  if (gap > ANNOUNCER_ALPHA_GAP_MAX) problems.push(`announcer fade differs: mean alpha gap ${gap} > ${ANNOUNCER_ALPHA_GAP_MAX}`);
  return { notes, problems };
};

/** Build-in frames (t0..t2600) outside both boards and both announcer words: pixel share allowed to differ. */
export const BUILD_IN_PIXEL_BUDGET = 0.01;
export const ANNOUNCER_GLYPH_H_TOLERANCE = 1;
export const ANNOUNCER_ALPHA_GAP_MAX = 0.15;
/** Build-in timing budget: max(BUILD_SKEW_MIN_MS, BUILD_SKEW_SHARE of Endless's value). */
export const BUILD_SKEW_MIN_MS = 120;
export const BUILD_SKEW_SHARE = 0.25;
/** Measured vs engine-formula build start to play-ready (one frame of detection on each end plus the preroll). */
export const BUILD_FORMULA_TOLERANCE_MS = 150;

/**
 * Endless vs Daily build-in, from the per-frame draw phase: both build in, through the same phases, starting within
 * ANNOUNCER_START_SKEW_MS of each other, building for the same time and taking input the same time after the build starts
 * (each within max(BUILD_SKEW_MIN_MS, BUILD_SKEW_SHARE x Endless)). FAILS when Daily skips the build-in.
 */
export const compareBuildIns = (endless, daily) => {
  const problems = [];
  const notes = [];
  if (!endless || !daily) return { notes, problems: [`build-in reads missing (endless ${endless ? 'read' : 'none'}, daily ${daily ? 'read' : 'none'})`] };
  const span = (s) => (s.buildFirstMs === null ? null : s.buildLastMs - s.buildFirstMs);
  const toReady = (s) => (s.buildFirstMs === null || s.readyMs === null ? null : s.readyMs - s.buildFirstMs);
  notes.push(`build-in endless phases ${JSON.stringify(endless.phases)} building ${endless.buildFirstMs}-${endless.buildLastMs} ms (${endless.buildFrames} frames), ready ${endless.readyMs} ms; daily phases ${JSON.stringify(daily.phases)} building ${daily.buildFirstMs}-${daily.buildLastMs} ms (${daily.buildFrames} frames), ready ${daily.readyMs} ms`);
  if (daily.buildFrames === 0) { problems.push(`daily skipped the build-in (phases ${JSON.stringify(daily.phases)}; endless built for ${endless.buildFrames} frames)`); return { notes, problems }; }
  if (endless.buildFrames === 0) { problems.push(`endless never built in (phases ${JSON.stringify(endless.phases)})`); return { notes, problems }; }
  if (JSON.stringify(endless.phases) !== JSON.stringify(daily.phases)) problems.push(`build-in phases differ: endless ${JSON.stringify(endless.phases)}, daily ${JSON.stringify(daily.phases)}`);
  if (Math.abs(daily.buildFirstMs - endless.buildFirstMs) > ANNOUNCER_START_SKEW_MS) problems.push(`build-in start differs: endless ${endless.buildFirstMs} ms, daily ${daily.buildFirstMs} ms after the tap (budget ${ANNOUNCER_START_SKEW_MS} ms)`);
  const budget = (v) => Math.max(BUILD_SKEW_MIN_MS, v * BUILD_SKEW_SHARE);
  // The build length is the engine's: clamp(tiles / 70 per s, 2000, 3200) ms + the laser (introTimeline). The two mazes
  // differ in size (Endless level 1 vs the Daily square), so when the QA hook gives each side its own expected
  // time-to-ready, each side is held to ITS formula (engine clock, freeze-immune) instead of to the other maze's length.
  if (Number.isFinite(endless.expectedReadyMs) && Number.isFinite(daily.expectedReadyMs)) {
    notes.push(`build-in timing: endless ${endless.buildTiles} tiles, expected ${endless.expectedReadyMs} ms, measured ${endless.sceneToReadyMs} ms; daily ${daily.buildTiles} tiles, expected ${daily.expectedReadyMs} ms, measured ${daily.sceneToReadyMs} ms (engine clock, build start to play-ready)`);
    for (const [name, side] of [['endless', endless], ['daily', daily]]) {
      if (side.sceneToReadyMs === null) problems.push(`${name}: play-ready not seen in the read window (expected ${side.expectedReadyMs} ms after the build start)`);
      else if (Math.abs(side.sceneToReadyMs - side.expectedReadyMs) > BUILD_FORMULA_TOLERANCE_MS) problems.push(`${name}: build start to play-ready ${side.sceneToReadyMs} ms, the engine formula says ${side.expectedReadyMs} ms for ${side.buildTiles} tiles (budget ${BUILD_FORMULA_TOLERANCE_MS} ms)`);
    }
    return { notes, problems };
  }
  if (Math.abs(span(daily) - span(endless)) > budget(span(endless))) problems.push(`build-in length differs: endless ${span(endless)} ms, daily ${span(daily)} ms (budget ${Math.round(budget(span(endless)))} ms)`);
  const re = toReady(endless);
  const rd = toReady(daily);
  if (re === null || rd === null) problems.push(`play-ready not seen in the read window (endless ${re}, daily ${rd} ms after the build start)`);
  else if (Math.abs(rd - re) > budget(re)) problems.push(`time to play-ready differs: endless ${re} ms, daily ${rd} ms after the build start (budget ${Math.round(budget(re))} ms)`);
  return { notes, problems };
};
