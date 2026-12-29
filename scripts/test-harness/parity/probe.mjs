/**
 * Mode parity: the in-page probe (runs inside the page through Playwright `page.evaluate`; every function here must be
 * self-contained, no imports, no closures over module state).
 *
 * It reads MEASURED facts, never pixels alone:
 *  - the shared play scene (MenuScene, reached through `window.__MAZER_GAME__`): `layout` (board rectangle, tile size),
 *    `maze` (columns, rows, seed), `boardTileLayer` (tile texture), `boardTileStyle`, `menuStaticDrawLifecyclePhase`
 *    ('building' = the build-in animation), `levelAnnouncerLabelText` (the label), `mode`;
 *  - the DOM, when the mode runs its own screen (`.mazer-daily-lab`): the board canvas rectangle and the controls.
 * Those scene fields are private in TypeScript but plain properties at run time. tests/test-harness/parityProbeFields.test.ts
 * pins every field name below against MenuScene.ts, so a rename fails a test instead of silently blinding the probe.
 * A field the probe cannot read becomes `null` and is listed in `unavailable`, which the compare step fails.
 */

/** Starts a sampler (every ~40 ms) of the scene's build phase and label. Call right BEFORE the tap that starts the mode. */
export const installTrace = () => {
  const w = window;
  if (w.__parityTrace?.timer) clearInterval(w.__parityTrace.timer);
  const trace = { samples: [], timer: 0, t0: performance.now() };
  const findScene = () => (w.__MAZER_GAME__?.scene?.scenes ?? []).find((s) => s && s.layout && s.maze && 'menuStaticDrawLifecyclePhase' in s) ?? null;
  const canvasScale = (scene) => {
    const c = w.__MAZER_GAME__?.canvas;
    if (!c || !scene?.layout?.width) return null;
    const r = c.getBoundingClientRect();
    return { left: r.left, top: r.top, k: r.width / scene.layout.width };
  };
  const boxOf = (obj, cs) => {
    try {
      // Phaser Graphics have no bounds: fall back to the object's anchor point (zero-size box), still a real position.
      const b = typeof obj.getBounds === 'function' ? obj.getBounds() : null;
      if (b && Number.isFinite(b.x) && Number.isFinite(b.width)) return { x: cs.left + b.x * cs.k, y: cs.top + b.y * cs.k, w: b.width * cs.k, h: b.height * cs.k };
      if (Number.isFinite(obj.x) && Number.isFinite(obj.y)) return { x: cs.left + obj.x * cs.k, y: cs.top + obj.y * cs.k, w: 0, h: 0 };
      return null;
    } catch { return null; }
  };
  trace.timer = setInterval(() => {
    const scene = findScene();
    const s = { t: Math.round(performance.now() - trace.t0), mode: scene?.mode ?? null, phase: scene?.menuStaticDrawLifecyclePhase ?? null, dom: !!document.querySelector('.mazer-daily-lab') };
    // The announcer is the number glyph graphic (the 'LEVEL' Text exists but the app no longer shows it, see
    // MenuScene drawLegacyLevelAnnouncer): the label is whichever of the two is visible, its text the level shown.
    const cs = scene ? canvasScale(scene) : null;
    const num = scene?.levelAnnouncerNumberGraphics;
    const txt = scene?.levelAnnouncerLabelText;
    s.number = num ? num.visible === true && Number(num.alpha ?? 1) > 0 : null;
    const el = txt?.visible === true ? txt : num?.visible === true ? num : null;
    if (el && cs) {
      let text = el === txt ? String(txt.text ?? '') : '';
      if (el === num) {
        try { text = String(scene.progressionState.tracks[scene.resolveActiveLegacyProgressionTrackId()].level); } catch { text = ''; }
      }
      s.label = { visible: true, alpha: Number(el.alpha ?? 1), scale: Number(el.scaleX ?? 1), text, box: boxOf(el, cs) };
    }
    trace.samples.push(s);
  }, 40);
  w.__parityTrace = trace;
};

export const stopTrace = () => {
  const t = window.__parityTrace;
  if (!t) return [];
  clearInterval(t.timer);
  return t.samples;
};

/** Reads the facts that need the settled screen. Returns a parity-facts.v1 object minus buildIn/label (added from the trace). */
export const probeFacts = () => {
  const w = window;
  const unavailable = [];
  const vp = { w: w.innerWidth, h: w.innerHeight, dpr: w.devicePixelRatio };
  const out = { schema: 'parity-facts.v1', viewport: vp, renderer: 'unknown', board: null, tile: { size: null, id: null, style: null }, grid: null, seed: null, roles: [], unavailable };
  const lab = document.querySelector('.mazer-daily-lab');
  const scene = (w.__MAZER_GAME__?.scene?.scenes ?? []).find((s) => s && s.layout && s.maze && 'menuStaticDrawLifecyclePhase' in s) ?? null;
  const roles = new Set();
  if (lab) {
    out.renderer = 'dom-daily-lab';
    const canvas = lab.querySelector('canvas');
    if (canvas) {
      const r = canvas.getBoundingClientRect();
      if (r.width > 0) { out.board = { x: r.x, y: r.y, w: r.width, h: r.height }; roles.add('board-tile-layer'); } else unavailable.push('board');
    } else unavailable.push('board');
    if (lab.querySelector('[data-daily-move]')) roles.add('dom-controls');
    if (lab.querySelector('[data-daily-hud], .mazer-daily-hud, [class*="hud"]')) roles.add('dom-hud');
    unavailable.push('tile.size', 'tile.id', 'grid', 'seed');
  } else if (scene && scene.mode === 'play') {
    out.renderer = 'phaser-play';
    const c = w.__MAZER_GAME__.canvas.getBoundingClientRect();
    const k = c.width / scene.layout.width;
    const L = scene.layout;
    if ([L.boardLeft, L.boardTop, L.boardWidth, L.boardHeight].every(Number.isFinite)) out.board = { x: c.left + L.boardLeft * k, y: c.top + L.boardTop * k, w: L.boardWidth * k, h: L.boardHeight * k };
    else unavailable.push('board');
    out.tile.size = Number.isFinite(L.tileSize) ? Math.round(L.tileSize * k * 100) / 100 : null;
    if (out.tile.size === null) unavailable.push('tile.size');
    const key = scene.boardTileLayer?.image?.texture?.key;
    out.tile.id = typeof key === 'string' ? key.replace(/\d+/g, '#') : null;
    out.tile.style = typeof scene.boardTileStyle === 'string' ? scene.boardTileStyle : null;
    if (out.tile.id === null) unavailable.push('tile.id');
    if (out.tile.style === null) unavailable.push('tile.style');
    if (Number.isFinite(scene.maze.width) && Number.isFinite(scene.maze.height)) out.grid = { cols: scene.maze.width, rows: scene.maze.height };
    else unavailable.push('grid');
    out.seed = Number.isFinite(scene.maze.seed) ? scene.maze.seed >>> 0 : null;
    if (out.seed === null) unavailable.push('seed');
    if (scene.boardTileLayer?.image?.visible) roles.add('board-tile-layer');
    if (scene.startPinwheelLayer?.image?.visible) roles.add('start-marker');
    if (scene.goalBeaconGraphics?.visible) roles.add('goal-marker');
    if (scene.boardDynamicGraphics?.visible) roles.add('player-marker');
    if (scene.backdropGraphics?.visible) roles.add('backdrop');
  } else {
    unavailable.push('renderer');
  }
  out.roles = [...roles];
  return out;
};

/**
 * Folds the trace into the two time-dependent facts. Pure (also used by the unit test).
 * buildIn: the play scene's draw phase was 'building' in at least one sample taken while mode === 'play'.
 * label: the sample where the label was most visible (highest alpha, scale nearest 1); roles announcer-* when seen.
 */
export const foldTrace = (samples) => {
  const play = samples.filter((s) => s.mode === 'play');
  const buildIn = { observed: play.some((s) => s.phase === 'building') };
  const seen = samples.filter((s) => s.label?.visible === true && s.label.alpha > 0 && s.label.text.trim().length > 0);
  let best = null;
  for (const s of seen) {
    const rank = [s.label.alpha, -Math.abs(s.label.scale - 1)];
    if (!best || rank[0] > best.rank[0] || (rank[0] === best.rank[0] && rank[1] > best.rank[1])) best = { rank, s };
  }
  const label = best
    ? { present: true, text: best.s.label.text.trim(), box: best.s.label.box }
    : { present: false, text: null, box: null };
  const extraRoles = [];
  if (best) extraRoles.push('announcer-label');
  if (samples.some((s) => s.number === true)) extraRoles.push('announcer-number');
  if (buildIn.observed) extraRoles.push('build-in');
  return { buildIn, label, extraRoles };
};
