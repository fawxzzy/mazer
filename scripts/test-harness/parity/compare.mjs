/**
 * Mode parity: the pure MATCH CHECK (docs/ops/MAZER-TEST-HARNESS.md "Mode parity").
 *
 * A variant mode (Daily) is "the same game as the baseline mode (Endless) with only its own values tweaked". This module
 * compares two `parity-facts.v1` objects (one measured per mode in the same emulation, see probe.mjs) and says which
 * facts differ. Nothing here touches a browser, so tests/test-harness/parity*.test.ts drive it with fixtures.
 *
 * Facts (all measured, none guessed; a fact the probe could not read is `null` and listed in `unavailable`):
 *   viewport {w,h,dpr}; renderer 'phaser-play' | 'dom-daily-lab' | 'unknown'; board {x,y,w,h} (css px); tile {size,id,style};
 *   grid {cols,rows}; seed (number); roles (sorted string[]); buildIn {observed}; label {present,text,box}.
 *
 * A difference is ALLOWED only when the manifest entry lists it in `allowedDiffs` as { check, reason } (reason required).
 * An unavailable fact on either side is a failure too (a probe that silently reads nothing must not pass), unless listed.
 */

export const PARITY_FACTS_SCHEMA = 'parity-facts.v1';

/** Every check id, in report order. allowedDiffs entries must name one of these. */
export const PARITY_CHECK_IDS = [
  'renderer',
  'board-inset',
  'tile-size',
  'tile-id',
  'grid-size',
  'seed-source',
  'layer-roles',
  'build-in',
  'label',
  'label-text',
  'generator-path'
];

const TOL = { px: 1, labelPx: 2, tile: 0.5 };

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const near = (a, b, tol) => isNum(a) && isNum(b) && Math.abs(a - b) <= tol;

/** Space from each board edge to the matching screen edge (css px). The "board reaches the screen edges" fact. */
export const boardInsets = (facts) => {
  const r = facts?.board;
  const vp = facts?.viewport;
  if (!r || !vp || ![r.x, r.y, r.w, r.h, vp.w, vp.h].every(isNum)) return null;
  return { left: round(r.x), top: round(r.y), right: round(vp.w - (r.x + r.w)), bottom: round(vp.h - (r.y + r.h)) };
};

const round = (n) => Math.round(n * 100) / 100;
const fmtInsets = (i) => (i ? `L${i.left} T${i.top} R${i.right} B${i.bottom}` : 'unavailable');

const mk = (id, status, baseline, variant, detail) => ({ id, status, baseline, variant, detail });

const ok = (id, baseline, variant) => mk(id, 'pass', baseline, variant, 'match');
const unavailable = (id, baseline, variant, what) => mk(id, 'unavailable', baseline, variant, `not measurable: ${what}`);

const checkRenderer = (b, v) => {
  if (!b.renderer || b.renderer === 'unknown' || !v.renderer || v.renderer === 'unknown') return unavailable('renderer', b.renderer, v.renderer, 'screen not recognised');
  return b.renderer === v.renderer ? ok('renderer', b.renderer, v.renderer) : mk('renderer', 'diff', b.renderer, v.renderer, `variant is drawn by ${v.renderer}, baseline by ${b.renderer}: a separate screen, not the shared play scene`);
};

const sameGrid = (b, v) => Boolean(b.grid && v.grid) && b.grid.cols === v.grid.cols && b.grid.rows === v.grid.rows;

const checkBoardInset = (b, v) => {
  const bi = boardInsets(b);
  const vi = boardInsets(v);
  if (!bi || !vi) return unavailable('board-inset', fmtInsets(bi), fmtInsets(vi), 'board rectangle');
  // Same board shape: all four edges. A different shape moves the top and bottom edge by itself, so then only the side
  // edges are compared (phone portrait boards are width-bound: they must reach the same left and right space).
  const edges = sameGrid(b, v) ? ['left', 'top', 'right', 'bottom'] : ['left', 'right'];
  const same = edges.every((k) => near(bi[k], vi[k], TOL.px));
  const scope = edges.length === 4 ? 'all four edges' : 'left and right edges (board shapes differ)';
  return same ? ok('board-inset', fmtInsets(bi), fmtInsets(vi)) : mk('board-inset', 'diff', fmtInsets(bi), fmtInsets(vi), `board-to-screen-edge space differs on ${scope} (tolerance ${TOL.px}px)`);
};

/** Share of the board width the tiles fill (columns x tile size / board width): the sizing rule, independent of board size. */
const fillRatio = (f) => (isNum(f.tile?.size) && isNum(f.grid?.cols) && isNum(f.board?.w) && f.board.w > 0 ? (f.grid.cols * f.tile.size) / f.board.w : null);

const checkTileSize = (b, v) => {
  const bs = b.tile?.size;
  const vs = v.tile?.size;
  if (!isNum(bs) || !isNum(vs)) return unavailable('tile-size', bs ?? null, vs ?? null, 'tile size');
  if (sameGrid(b, v)) return near(bs, vs, TOL.tile) ? ok('tile-size', bs, vs) : mk('tile-size', 'diff', bs, vs, `same board size, tile size differs by ${round(Math.abs(bs - vs))}px`);
  // Different board size: tile size moves with it, so compare the sizing rule (the share of the board width the tiles fill).
  const bf = fillRatio(b);
  const vf = fillRatio(v);
  if (bf === null || vf === null) return unavailable('tile-size', bs, vs, 'board fill ratio');
  const lb = `${bs} (fill ${round(bf)})`;
  const lv = `${vs} (fill ${round(vf)})`;
  return near(bf, vf, 0.01) ? ok('tile-size', lb, lv) : mk('tile-size', 'diff', lb, lv, 'tiles fill a different share of the board width');
};

const checkTileId = (b, v) => {
  const bid = b.tile?.id ?? null;
  const vid = v.tile?.id ?? null;
  const bst = b.tile?.style ?? null;
  const vst = v.tile?.style ?? null;
  if (bid === null || vid === null) return unavailable('tile-id', bid, vid, 'tile atlas or sprite id');
  return bid === vid && bst === vst ? ok('tile-id', `${bid}/${bst}`, `${vid}/${vst}`) : mk('tile-id', 'diff', `${bid}/${bst}`, `${vid}/${vst}`, 'tile sprite or style differs');
};

const checkGrid = (b, v) => {
  const bg = b.grid;
  const vg = v.grid;
  if (!bg || !vg || ![bg.cols, bg.rows, vg.cols, vg.rows].every(isNum)) return unavailable('grid-size', bg ?? null, vg ?? null, 'board columns and rows');
  return bg.cols === vg.cols && bg.rows === vg.rows ? ok('grid-size', `${bg.cols}x${bg.rows}`, `${vg.cols}x${vg.rows}`) : mk('grid-size', 'diff', `${bg.cols}x${bg.rows}`, `${vg.cols}x${vg.rows}`, 'board columns or rows differ');
};

const checkSeed = (b, v) => {
  if (!isNum(b.seed) || !isNum(v.seed)) return unavailable('seed-source', b.seed ?? null, v.seed ?? null, 'maze seed');
  return b.seed === v.seed ? ok('seed-source', b.seed, v.seed) : mk('seed-source', 'diff', b.seed, v.seed, 'the two modes were generated from different seeds');
};

const checkRoles = (b, v) => {
  if (!Array.isArray(b.roles) || !Array.isArray(v.roles) || b.roles.length === 0 || v.roles.length === 0) return unavailable('layer-roles', b.roles ?? null, v.roles ?? null, 'rendered roles');
  const missing = b.roles.filter((r) => !v.roles.includes(r));
  const extra = v.roles.filter((r) => !b.roles.includes(r));
  if (missing.length === 0 && extra.length === 0) return ok('layer-roles', b.roles.join(','), v.roles.join(','));
  return mk('layer-roles', 'diff', b.roles.join(','), v.roles.join(','), `missing in variant: [${missing.join(', ')}]; extra in variant: [${extra.join(', ')}]`);
};

const checkBuildIn = (b, v) => {
  const bo = b.buildIn?.observed;
  const vo = v.buildIn?.observed;
  if (typeof bo !== 'boolean' || typeof vo !== 'boolean') return unavailable('build-in', bo ?? null, vo ?? null, 'build-in phase');
  // A baseline without a build-in would make the check vacuous: fail it so a broken probe cannot pass everything.
  if (!bo) return mk('build-in', 'unavailable', bo, vo, 'baseline never showed its build-in animation: the probe or the start tap missed it');
  return vo ? ok('build-in', bo, vo) : mk('build-in', 'diff', bo, vo, 'variant has no build-in animation');
};

const boxText = (box) => (box ? `${round(box.x)},${round(box.y)} ${round(box.w)}x${round(box.h)}` : 'none');

const checkLabel = (b, v) => {
  const bl = b.label;
  const vl = v.label;
  if (!bl || !vl || typeof bl.present !== 'boolean' || typeof vl.present !== 'boolean') return unavailable('label', bl ?? null, vl ?? null, 'label element');
  if (!bl.present) return mk('label', 'unavailable', 'absent', vl.present ? 'present' : 'absent', 'baseline label not seen: the probe or the start tap missed it');
  if (!vl.present) return mk('label', 'diff', `present @ ${boxText(bl.box)}`, 'absent', 'variant has no label element');
  const same = bl.box && vl.box && ['x', 'y', 'w', 'h'].every((k) => near(bl.box[k], vl.box[k], TOL.labelPx));
  return same ? ok('label', boxText(bl.box), boxText(vl.box)) : mk('label', 'diff', boxText(bl.box), boxText(vl.box), `label box differs (tolerance ${TOL.labelPx}px)`);
};

const checkLabelText = (b, v) => {
  const bt = b.label?.text ?? null;
  const vt = v.label?.text ?? null;
  if (bt === null || vt === null) return unavailable('label-text', bt, vt, 'label text');
  return bt === vt ? ok('label-text', bt, vt) : mk('label-text', 'diff', bt, vt, 'label text differs');
};

const checkGeneratorPath = (graph) => {
  if (!graph) return unavailable('generator-path', null, null, 'import-graph result');
  if (graph.ok) return mk('generator-path', 'pass', graph.baseline, graph.variant, 'variant launch path does not import a second generator');
  return mk('generator-path', 'diff', graph.baseline, graph.variant, graph.violations.map((x) => x.message).join(' | '));
};

/**
 * compareFacts(baseline, variant, { allowedDiffs, generatorGraph }) -> { status, checks, diffs }.
 *  checks: every check with status pass | diff | unavailable | allowed-diff.
 *  diffs: one row per non-pass check { check, status, baseline, variant, detail, allowed, reason }.
 *  status: 'pass' when every check passed or is an allowed diff; otherwise 'fail'.
 */
export const compareFacts = (baseline, variant, options = {}) => {
  const allowed = new Map();
  for (const a of options.allowedDiffs ?? []) {
    if (!a || !PARITY_CHECK_IDS.includes(a.check)) throw new Error(`allowedDiffs: unknown check "${a?.check}" (known: ${PARITY_CHECK_IDS.join(', ')})`);
    if (typeof a.reason !== 'string' || a.reason.trim().length < 10) throw new Error(`allowedDiffs: "${a.check}" needs a reason (>= 10 chars)`);
    allowed.set(a.check, a.reason.trim());
  }
  const raw = [
    checkRenderer(baseline, variant),
    checkBoardInset(baseline, variant),
    checkTileSize(baseline, variant),
    checkTileId(baseline, variant),
    checkGrid(baseline, variant),
    checkSeed(baseline, variant),
    checkRoles(baseline, variant),
    checkBuildIn(baseline, variant),
    checkLabel(baseline, variant),
    checkLabelText(baseline, variant),
    checkGeneratorPath(options.generatorGraph ?? null)
  ];
  const checks = raw.map((c) => (c.status !== 'pass' && allowed.has(c.id) ? { ...c, status: 'allowed-diff', reason: allowed.get(c.id) } : c));
  const diffs = checks
    .filter((c) => c.status !== 'pass')
    .map((c) => ({ check: c.id, status: c.status, baseline: c.baseline, variant: c.variant, detail: c.detail, allowed: c.status === 'allowed-diff', reason: c.reason ?? null }));
  const status = checks.every((c) => c.status === 'pass' || c.status === 'allowed-diff') ? 'pass' : 'fail';
  return { status, checks, diffs };
};

export const unallowedDiffs = (result) => result.diffs.filter((d) => !d.allowed);
