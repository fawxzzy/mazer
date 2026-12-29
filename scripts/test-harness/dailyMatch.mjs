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

/**
 * Pixel diff of two screenshots outside `masks` (CSS px; `scale` = device pixel ratio).
 * `strict: true` (the same-engine proof) counts EVERY differing pixel: no star-speck split. The speck split forgives small
 * patches lit on both sides, which also swallowed real board marks such as a row of route chevrons on a lit floor
 * (se10 move3, 2026-12-28: 0.000% reported over a visible difference). Use it whenever the backdrop is held.
 */
export const diffScreens = async (fileA, fileB, masks, scale, { strict = false } = {}) => {
  const [a, b] = await Promise.all([raw(fileA), raw(fileB)]);
  if (a.width !== b.width || a.height !== b.height) return { compared: 0, differing: 1, share: 1, realShare: 1, box: null, sizeMismatch: true };
  const deviceMasks = toDevice(masks, scale, a.width, a.height);
  if (strict) {
    const r = diffRgba(a.data, b.data, a.width, a.height, deviceMasks, MATCH_CHANNEL_TOLERANCE, 0);
    return { ...r, realBox: r.box, realPixels: r.differing, realShare: r.share, speckPatches: 0, speckPixels: 0 };
  }
  const speckMaxSide = Math.round(MATCH_SPECK_MAX_SIDE_CSS * scale);
  return diffRgba(a.data, b.data, a.width, a.height, deviceMasks, MATCH_CHANNEL_TOLERANCE, speckMaxSide);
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
  const notes = [];
  // The build-in itself (2026-12-28: Daily skipped it entirely, straight to an idle board, so the announcer never ran):
  // the board's draw phase per frame and the first frame the board takes input.
  const play = samples.filter((s) => s.mode === 'play' && typeof s.phase === 'string');
  const phases = play.reduce((list, s) => (list[list.length - 1] === s.phase ? list : [...list, s.phase]), []);
  const building = play.filter((s) => s.phase === 'building');
  const playReadyMs = play.map((s) => s.expectedReadyMs).find((v) => Number.isFinite(v) && v > 0) ?? null;
  // A reduced-motion build-in is one 200 ms crossfade: when a single frame spans more scene time than the whole build
  // (WebKit headless, 2026-12-28: ~1.2 s around Enter on both sides) no frame can land inside it. That is "not sampled",
  // proven by the scene clock on the frames either side; a skipped build-in (one normal frame to an idle board) still fails.
  const firstPlay = play.find((s) => s.phase !== 'building');
  const beforeFirstPlay = firstPlay ? samples[samples.indexOf(firstPlay) - 1] : undefined;
  const straddleMs = firstPlay && beforeFirstPlay && Number.isFinite(firstPlay.scene) && Number.isFinite(beforeFirstPlay.scene) ? firstPlay.scene - beforeFirstPlay.scene : null;
  const unsampled = building.length === 0 && Number.isFinite(playReadyMs) && playReadyMs <= REDUCED_MOTION_READY_MAX_MS && straddleMs !== null && straddleMs >= playReadyMs;
  if (unsampled) notes.push(`${mode}: build-in not sampled: one frame spanned ${straddleMs} ms of scene time, longer than the whole ${playReadyMs} ms reduced-motion build`);
  if (shown.length === 0 && !unsampled) problems.push(`${mode}: the level announcer never drew in the first ${ANNOUNCER_WINDOW_MS} ms (${samples.length} frames read)`);
  else if (shown.length === 0) { /* not sampled: noted above */ } else if (mode === 'daily' && (words.length !== 1 || words[0] !== DAILY_ANNOUNCER_WORD)) problems.push(`daily: announcer showed ${JSON.stringify(words)}, expected only "${DAILY_ANNOUNCER_WORD}"`);
  else if (mode === 'endless' && !words.every((word) => /^\d+$/.test(word ?? ''))) problems.push(`endless: announcer showed ${JSON.stringify(words)}, expected the level number`);
  if (offscreen.length > 0) problems.push(`${mode}: announcer word outside the screen in ${offscreen.length} frames, e.g. ${JSON.stringify(offscreen[0].bounds)} on ${offscreen[0].gameW}x${offscreen[0].gameH}`);
  if (shown.length > 0 && peak < 0.5) problems.push(`${mode}: announcer peak alpha ${peak} (< 0.5)`);
  const readySample = samples.find((s) => s.ready === true);
  const readyMs = readySample?.t ?? null;
  // Engine clock (scene time) from the build start to the first play-ready frame: immune to the still freeze. The build
  // start is the first building frame minus its intro clock when the QA hook has it (a long first frame no longer
  // shortens the measured build, WebKit 2026-12-28: 2271 vs 2500 ms), else that first building frame itself.
  const buildStartScene = building[0] && Number.isFinite(building[0].scene) ? building[0].scene - (Number.isFinite(building[0].intro) ? building[0].intro : 0) : null;
  const sceneToReadyMs = buildStartScene !== null && readySample && Number.isFinite(readySample.scene) ? readySample.scene - buildStartScene : null;
  // The play-ready moment lies inside the frame that first read it: that frame's scene-time span is the read's resolution
  // (ipad-portrait 2026-12-29: one long frame at the hand-over read 411 ms for a 200 ms reduced-motion build).
  const beforeReady = readySample ? samples[samples.indexOf(readySample) - 1] : undefined;
  const readyFrameMs = readySample && beforeReady && Number.isFinite(readySample.scene) && Number.isFinite(beforeReady.scene) ? readySample.scene - beforeReady.scene : 0;
  const expectedReadyMs = building.map((s) => s.expectedReadyMs).find((v) => Number.isFinite(v) && v > 0) ?? null;
  const buildTiles = building.map((s) => s.buildTiles).find((v) => Number.isFinite(v) && v > 0) ?? null;
  if (samples.some((s) => typeof s.phase === 'string') && building.length === 0 && !unsampled) problems.push(`${mode}: the board never built in (draw phases after Enter ${JSON.stringify(phases)})`);
  const cssBoxes = shown.map((s) => s.css).filter(Boolean);
  // Engine clock (scene time) for the announcer span and fade when every shown frame carries it: a reduced-motion intro
  // is one 200 ms crossfade, so a wall-clock span over a handful of frames (one long first frame, the still freeze)
  // swings 2-5x between two identical timelines (2026-12-28: 23 ms vs 134 ms on the same engine formula).
  const sceneClock = shown.length > 0 && shown.every((s) => Number.isFinite(s.scene));
  const clock = (s) => (sceneClock ? s.scene : s.t);
  // Intro clock (QA introElapsedMs, scene time since the build-in started): the announcer alpha is a pure function of it,
  // so every building frame (hidden ones as alpha 0) is a point on that function, whatever the frame timing was.
  const introCurve = samples
    .filter((s) => s.mode === 'play' && Number.isFinite(s.intro) && !s.frozen)
    .map((s) => ({ alpha: s.visible ? s.alpha : 0, e: s.intro }))
    .sort((a, b) => a.e - b.e);
  // Whether this build started with its word already up (QA digitAlreadyVisible: it faded in before the build).
  // Read on the first building frame; null when the QA hook lacks it.
  const firstBuild = samples.find((s) => s.mode === 'play' && Number.isFinite(s.intro) && typeof s.armed === 'boolean');
  const introArmed = firstBuild ? firstBuild.armed : null;
  // The Daily's maze wait (QA dailyMazeStart: the try's seed comes from the server, so the worker builds it after the tap)
  // and the longest frame from the tap to the build start (a main-thread maze build shows up here as one long frame).
  const mazeStart = [...samples].reverse().find((s) => s.mazeStart && Number.isFinite(s.mazeStart.waitedMs))?.mazeStart ?? null;
  const preBuild = samples.filter((s) => building.length === 0 || s.t <= building[0].t);
  // Gaps the runner's own screenshot caused (harnessShot) are not the game's frames.
  const gaps = preBuild.slice(1).map((s, i) => (s.harnessShot ? 0 : s.t - preBuild[i].t));
  const longestPreBuildFrameMs = gaps.length > 0 ? Math.max(...gaps) : null;
  const lastShown = shown[shown.length - 1];
  const afterLast = lastShown ? samples.find((s) => Number.isFinite(s.scene) && s.scene > lastShown.scene) : undefined;
  return {
    alphaCurve: shown.map((s) => ({ alpha: s.alpha, dt: clock(s) - clock(shown[0]) })),
    clock: sceneClock ? 'scene' : 'wall',
    introArmed,
    introCurve,
    introLastShownMs: Number.isFinite(lastShown?.intro) ? lastShown.intro : null,
    tailFrameMs: afterLast && Number.isFinite(lastShown?.scene) ? afterLast.scene - lastShown.scene : null,
    span: shown.length > 0 ? clock(shown[shown.length - 1]) - clock(shown[0]) : null,
    bounds: shown.find((s) => s.alpha === peak)?.bounds ?? null,
    buildFirstMs: building[0]?.t ?? null,
    buildFrames: building.length,
    buildLastMs: building[building.length - 1]?.t ?? null,
    buildTiles,
    cssBox: cssBoxes.length > 0 ? unionBox(cssBoxes) : null,
    expectedReadyMs,
    gameW: samples.find((s) => Number.isFinite(s.gameW))?.gameW ?? null,
    longestPreBuildFrameMs,
    mazeSource: mazeStart?.source ?? null,
    mazeWaitMs: mazeStart?.waitedMs ?? null,
    firstMs: shown[0]?.t ?? null,
    frames: shown.length,
    lastMs: shown[shown.length - 1]?.t ?? null,
    notes,
    peak,
    unsampled,
    phases,
    problems,
    read: samples.length,
    readyMs,
    readyFrameMs,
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
  // The Daily's maze wait after the tap (compareBuildIns holds it to its own budget) is taken off its start here too.
  const mazeWait = Number.isFinite(daily.mazeWaitMs) ? daily.mazeWaitMs : 0;
  if (Math.abs((daily.firstMs - mazeWait) - endless.firstMs) > ANNOUNCER_START_SKEW_MS) problems.push(`announcer start differs: endless ${endless.firstMs} ms, daily ${daily.firstMs} ms after the tap less its ${mazeWait} ms maze wait (budget ${ANNOUNCER_START_SKEW_MS} ms)`);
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
  const intro = introCurveGap(endless, daily);
  if (intro) {
    notes.push(`announcer fade (intro clock): mean alpha gap ${intro.gap ?? '-'} over ${intro.compared}/${intro.total} Endless frames (budget ${ANNOUNCER_ALPHA_GAP_MAX}), peaks ${endless.peak} / ${daily.peak}`);
    // The first few intro-clock points of each side (e ms:alpha), so a fade that differs says where (fade-in vs fade-out).
    const head = (c) => (c ?? []).slice(0, 5).map((p) => `${Math.round(p.e)}:${Number(p.alpha.toFixed(2))}`).join(' ');
    notes.push(`announcer intro curve heads: endless ${head(endless.introCurve)}; daily ${head(daily.introCurve)}`);
    if (intro.fadeInDiffers) notes.push(`announcer fade-in input differs (word already up at the build start: endless ${endless.introArmed}, daily ${daily.introArmed})`);
    const crossfade = endless.expectedReadyMs <= REDUCED_MOTION_READY_MAX_MS && daily.expectedReadyMs <= REDUCED_MOTION_READY_MAX_MS;
    if (intro.compared < INTRO_MIN_COMPARED) {
      // A reduced-motion crossfade is 200 ms; when the first frame after Enter lasts most of it there is nothing to line up.
      if (crossfade) notes.push(`announcer fade: reduced-motion crossfade sampled in ${intro.compared} shared frames, not compared (the label drew at peak ${daily.peak}; the full-motion scenario carries the fade proof)`);
      else problems.push(`announcer fade: only ${intro.compared} Endless frames line up with Daily frames on the intro clock (< ${INTRO_MIN_COMPARED})`);
    } else if (intro.gap > ANNOUNCER_ALPHA_GAP_MAX) problems.push(`announcer fade differs on the intro clock: mean alpha gap ${intro.gap} > ${ANNOUNCER_ALPHA_GAP_MAX}`);
    return { notes, problems: problems.filter((p) => !p.startsWith('daily announcer up')) };
  }
  const gap = alphaCurveGap(endless.alphaCurve ?? [], daily.alphaCurve ?? []);
  notes.push(`announcer fade: mean alpha gap ${gap} (budget ${ANNOUNCER_ALPHA_GAP_MAX}), peaks ${endless.peak} / ${daily.peak}`);
  if (gap > ANNOUNCER_ALPHA_GAP_MAX) problems.push(`announcer fade differs: mean alpha gap ${gap} > ${ANNOUNCER_ALPHA_GAP_MAX}`);
  return { notes, problems };
};

/** Intro-clock fade comparison: shared frames needed, max bracket for interpolation, reduced-motion ready ceiling. */
export const INTRO_MIN_COMPARED = 3;
export const INTRO_BRACKET_MAX_MS = 100;
/** Mirror of LEVEL_ANNOUNCER_FADE_IN_MS (src/render/levelAnnouncerFade.ts); dailyMatch.test.ts pins the two together. */
export const ANNOUNCER_FADE_IN_MS = 900;
export const REDUCED_MOTION_READY_MAX_MS = 300;

/**
 * Mean |alpha difference| on the intro clock (QA introElapsedMs): each Endless building frame at intro time e is held
 * against Daily's alpha at e (first half of Endless's build) or at the same distance before Daily's own play-ready time
 * (second half: a bigger maze holds longer, the fade-out sits at the end). Daily's alpha there is interpolated between its
 * two neighbouring frames (hidden frames count as alpha 0), and only where those frames are at most
 * INTRO_BRACKET_MAX_MS apart: a long frame is no evidence either way. A Daily label cut short shows up as alpha 0
 * against Endless's 1, so this replaces the span share. Null when either side lacks the intro clock.
 */
export const introCurveGap = (endless, daily) => {
  const ce = endless?.introCurve ?? [];
  const cd = daily?.introCurve ?? [];
  const expE = endless?.expectedReadyMs;
  const expD = daily?.expectedReadyMs;
  if (ce.length === 0 || cd.length === 0 || !Number.isFinite(expE) || !Number.isFinite(expD)) return null;
  const alphaAt = (e) => {
    const after = cd.findIndex((p) => p.e >= e);
    if (after === -1) return null;
    const b = cd[after];
    if (b.e === e || after === 0) return Math.abs(b.e - e) <= 20 ? b.alpha : null;
    const a = cd[after - 1];
    if (b.e - a.e > INTRO_BRACKET_MAX_MS) return null;
    return a.alpha + ((b.alpha - a.alpha) * ((e - a.e) / (b.e - a.e)));
  };
  // The fade-in is the Endless rule on both sides: from 0, or already up when the word faded in before the build (a
  // deconstruct before the intro; whether one ran is a timing matter on a slow preset, so it flips run to run and side to
  // side). It only shapes the first ANNOUNCER_FADE_IN_MS: when the two sides' inputs differ those frames say nothing about
  // the Daily, so they are left out of the mean (reported as a note); the hold and the fade-out are still compared.
  const fadeInDiffers = typeof endless?.introArmed === 'boolean' && typeof daily?.introArmed === 'boolean' && endless.introArmed !== daily.introArmed;
  let total = 0;
  let compared = 0;
  for (const p of ce) {
    if (fadeInDiffers && p.e < ANNOUNCER_FADE_IN_MS) continue;
    const d = alphaAt(p.e <= expE / 2 ? p.e : expD - (expE - p.e));
    if (d === null) continue;
    total += Math.abs(p.alpha - d);
    compared += 1;
  }
  return { compared, fadeInDiffers, gap: compared > 0 ? Number((total / compared).toFixed(3)) : null, total: ce.length };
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
 * Longest the Daily may wait for its maze after the tap. Salt early (2026-12-29): the worker builds it while the player rests on
 * the Daily card, so Enter has no wait left (the game's own cap is DAILY_GAME_MAZE_HOLD_MAX_MS, 4 s). Before: 1.0-1.4 s (SE 1117 ms).
 */
export const DAILY_MAZE_WAIT_MAX_MS = 400;
/** Longest single frame between the tap and the build-in beyond Endless's own (a main-thread maze build is ~1 s). */
export const PRE_BUILD_FRAME_MAX_MS = 250;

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
  if (daily.unsampled || endless.unsampled) {
    notes.push(`build-in not compared: ${[endless.unsampled && 'endless', daily.unsampled && 'daily'].filter(Boolean).join(' and ')} had one frame longer than the whole reduced-motion build (see the side notes); the full-motion scenario carries the build-in proof`);
    return { notes, problems };
  }
  if (daily.buildFrames === 0) { problems.push(`daily skipped the build-in (phases ${JSON.stringify(daily.phases)}; endless built for ${endless.buildFrames} frames)`); return { notes, problems }; }
  if (endless.buildFrames === 0) { problems.push(`endless never built in (phases ${JSON.stringify(endless.phases)})`); return { notes, problems }; }
  if (JSON.stringify(endless.phases) !== JSON.stringify(daily.phases)) problems.push(`build-in phases differ: endless ${JSON.stringify(endless.phases)}, daily ${JSON.stringify(daily.phases)}`);
  // The Daily waits for its worker-built maze before START_RUN (its seed comes from the server at the tap; Endless's maze
  // was built while the menu idled). That wait is reported and held to its own rules; the start after it must match.
  const wait = Number.isFinite(daily.mazeWaitMs) ? daily.mazeWaitMs : 0;
  notes.push(`daily maze: waited ${daily.mazeWaitMs ?? 'n/a'} ms for the ${daily.mazeSource ?? 'unknown'} build; longest frame tap to build-in: endless ${endless.longestPreBuildFrameMs ?? 'n/a'} ms, daily ${daily.longestPreBuildFrameMs ?? 'n/a'} ms`);
  if (daily.mazeWaitMs === null || daily.mazeWaitMs === undefined) problems.push('daily: no maze-start read (QA dailyMazeStart missing)');
  else if (daily.mazeWaitMs > DAILY_MAZE_WAIT_MAX_MS) problems.push(`daily: waited ${daily.mazeWaitMs} ms for its maze (budget ${DAILY_MAZE_WAIT_MAX_MS} ms)`);
  if (Number.isFinite(daily.longestPreBuildFrameMs) && daily.longestPreBuildFrameMs > (endless.longestPreBuildFrameMs ?? 0) + PRE_BUILD_FRAME_MAX_MS) problems.push(`daily froze ${daily.longestPreBuildFrameMs} ms in one frame between the tap and the build-in (endless ${endless.longestPreBuildFrameMs ?? 'n/a'} ms; budget ${PRE_BUILD_FRAME_MAX_MS} ms over endless): the maze was built on the main thread`);
  if (Math.abs((daily.buildFirstMs - wait) - endless.buildFirstMs) > ANNOUNCER_START_SKEW_MS) problems.push(`build-in start differs: endless ${endless.buildFirstMs} ms, daily ${daily.buildFirstMs} ms after the tap less its ${wait} ms maze wait (budget ${ANNOUNCER_START_SKEW_MS} ms)`);
  const budget = (v) => Math.max(BUILD_SKEW_MIN_MS, v * BUILD_SKEW_SHARE);
  // The build length is the engine's: clamp(tiles / 70 per s, 2000, 3200) ms + the laser (introTimeline). The two mazes
  // differ in size (Endless level 1 vs the Daily square), so when the QA hook gives each side its own expected
  // time-to-ready, each side is held to ITS formula (engine clock, freeze-immune) instead of to the other maze's length.
  if (Number.isFinite(endless.expectedReadyMs) && Number.isFinite(daily.expectedReadyMs)) {
    notes.push(`build-in timing: endless ${endless.buildTiles} tiles, expected ${endless.expectedReadyMs} ms, measured ${endless.sceneToReadyMs} ms; daily ${daily.buildTiles} tiles, expected ${daily.expectedReadyMs} ms, measured ${daily.sceneToReadyMs} ms (engine clock, build start to play-ready)`);
    for (const [name, side] of [['endless', endless], ['daily', daily]]) {
      if (side.sceneToReadyMs === null) problems.push(`${name}: play-ready not seen in the read window (expected ${side.expectedReadyMs} ms after the build start)`);
      else if (side.sceneToReadyMs - side.expectedReadyMs > BUILD_FORMULA_TOLERANCE_MS && side.sceneToReadyMs - (side.readyFrameMs ?? 0) - side.expectedReadyMs <= BUILD_FORMULA_TOLERANCE_MS) notes.push(`${name}: play-ready read ${side.sceneToReadyMs} ms in a ${side.readyFrameMs} ms frame; the frame before it (${side.sceneToReadyMs - side.readyFrameMs} ms) is inside the ${side.expectedReadyMs} +/- ${BUILD_FORMULA_TOLERANCE_MS} ms formula, so the read is within its resolution`);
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

/**
 * Same-engine proof (Zac 2026-12-28: "why is it using DIFFERENT code"): a Daily try and an Endless level at the same seed
 * and the same level must be the SAME maze. Compares the QA hook's getMazeFacts() of both (tiles digest, size, start,
 * goal, keys in order, Switches). Any difference is a problem: the Daily went through a second maze source again.
 */
export const compareMazeFacts = (endless, daily) => {
  const problems = [];
  if (!endless || !daily) return { notes: [], problems: [`maze facts missing (endless ${endless ? 'read' : 'none'}, daily ${daily ? 'read' : 'none'})`] };
  if (daily.daily !== true) problems.push('the Daily side was not a Daily try (getMazeFacts().daily false)');
  if (endless.daily !== false) problems.push('the Endless side ran as a Daily try');
  for (const key of ['seed', 'width', 'height', 'gridDigest', 'level']) {
    if (endless[key] !== daily[key]) problems.push(`maze ${key} differs: endless ${JSON.stringify(endless[key])}, daily ${JSON.stringify(daily[key])}`);
  }
  for (const key of ['start', 'goal']) {
    if (JSON.stringify(endless[key]) !== JSON.stringify(daily[key])) problems.push(`maze ${key} differs: endless ${JSON.stringify(endless[key])}, daily ${JSON.stringify(daily[key])}`);
  }
  if (JSON.stringify(endless.keys?.cells ?? []) !== JSON.stringify(daily.keys?.cells ?? [])) problems.push(`keys differ: endless ${JSON.stringify(endless.keys?.cells)}, daily ${JSON.stringify(daily.keys?.cells)}`);
  if (JSON.stringify(endless.gates ?? []) !== JSON.stringify(daily.gates ?? [])) problems.push(`Switches differ: endless ${JSON.stringify(endless.gates)}, daily ${JSON.stringify(daily.gates)}`);
  const notes = [`maze facts: seed ${daily.seed}, level ${daily.level}, ${daily.width}x${daily.height} tiles, digest ${daily.gridDigest}, ${daily.keys?.cells?.length ?? 0} keys, ${daily.gates?.length ?? 0} Switches (endless ${problems.length === 0 ? 'identical' : 'DIFFERENT'})`];
  return { notes, problems };
};

/** Board rects (css px) must be the same within this, so the Daily board reaches the screen edges exactly like Endless. */
export const BOARD_RECT_TOLERANCE_CSS = 0.5;

/** The board's on-screen rect and its gaps to the viewport edges, Endless vs Daily. */
export const compareBoardRects = (endless, daily, viewport) => {
  if (!endless || !daily) return { notes: [], problems: ['board rect missing'] };
  const gaps = (b) => ({ bottom: Math.round(viewport.height - (b.y + b.h)), left: Math.round(b.x), right: Math.round(viewport.width - (b.x + b.w)), top: Math.round(b.y) });
  const problems = [];
  for (const key of ['x', 'y', 'w', 'h']) {
    if (Math.abs(endless[key] - daily[key]) > BOARD_RECT_TOLERANCE_CSS) problems.push(`board ${key} differs: endless ${endless[key].toFixed(1)}, daily ${daily[key].toFixed(1)} css px`);
  }
  const notes = [`board edges (css px gap left/right/top/bottom): endless ${JSON.stringify(gaps(endless))}, daily ${JSON.stringify(gaps(daily))}`];
  return { notes, problems };
};

/** Mode select vs main menu (Zac 2026-12-29): boxes in css px {x, y, w, h} must line up within this many px. */
export const FRONT_DOOR_TOLERANCE_CSS = 1;

const within = (a, b, tol = FRONT_DOOR_TOLERANCE_CSS) => Math.abs(a - b) <= tol;
const centreX = (b) => b.x + (b.w / 2);

/**
 * Lines a set of boxes up against a reference set. `kinds` per key: `box` = left, top, width and height all match;
 * `word` = top, height and centre x match (a word box: ENDLESS and MAZER share the letter size and the line, not the
 * width). A missing box on either side is a problem, never a pass.
 */
export const compareFrontDoorBoxes = (reference, candidate, kinds, labels = { candidate: 'mode select', reference: 'main menu' }) => {
  const problems = [];
  const notes = [];
  for (const [key, kind] of Object.entries(kinds)) {
    const r = reference?.[key];
    const c = candidate?.[key];
    if (!r || !c) { problems.push(`${key}: box missing (${labels.reference} ${r ? 'ok' : 'none'}, ${labels.candidate} ${c ? 'ok' : 'none'})`); continue; }
    const checks = kind === 'word'
      ? [['top', r.y, c.y], ['height', r.h, c.h], ['centre x', centreX(r), centreX(c)]]
      : [['left', r.x, c.x], ['top', r.y, c.y], ['width', r.w, c.w], ['height', r.h, c.h]];
    const off = checks.filter(([, a, b]) => !within(a, b));
    const fmt = (b) => `${b.x.toFixed(1)},${b.y.toFixed(1)} ${b.w.toFixed(1)}x${b.h.toFixed(1)}`;
    if (off.length > 0) problems.push(`${key} off by more than ${FRONT_DOOR_TOLERANCE_CSS} px (${off.map(([n, a, b]) => `${n} ${a.toFixed(1)} vs ${b.toFixed(1)}`).join(', ')}): ${labels.reference} ${fmt(r)}, ${labels.candidate} ${fmt(c)}`);
    else notes.push(`${key} matches (${kind === 'word' ? 'top, height, centre x' : 'left, top, width, height'} within ${FRONT_DOOR_TOLERANCE_CSS} px): ${labels.reference} ${fmt(r)}, ${labels.candidate} ${fmt(c)}`);
  }
  return { notes, problems };
};
