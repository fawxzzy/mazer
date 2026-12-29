import { describe, expect, test } from 'vitest';
// @ts-expect-error plain .mjs module without type declarations
import { PARITY_CHECK_IDS, boardInsets, compareFacts, unallowedDiffs } from '../../scripts/test-harness/parity/compare.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { foldTrace } from '../../scripts/test-harness/parity/probe.mjs';

/** A complete, healthy fact set for the shared play scene on a 393x852 phone. */
const playFacts = () => ({
  schema: 'parity-facts.v1',
  viewport: { w: 393, h: 852, dpr: 3 },
  renderer: 'phaser-play',
  board: { x: 4, y: 120, w: 385, h: 694 },
  tile: { size: 23.45, id: 'legacy-board-tile-layer-#', style: 'keyline' },
  grid: { cols: 15, rows: 29 },
  seed: 1234,
  roles: ['announcer-label', 'announcer-number', 'backdrop', 'board-tile-layer', 'build-in', 'goal-marker', 'player-marker'],
  unavailable: [],
  buildIn: { observed: true },
  label: { present: true, text: '7', box: { x: 196.5, y: 426, w: 0, h: 0 } }
});
const graphOk = { ok: true, baseline: 'a#b', variant: 'launch path reaches no second generator', violations: [] };
const failedIds = (r: { checks: { id: string; status: string }[] }) => r.checks.filter((c) => c.status !== 'pass').map((c) => c.id);

describe('parity compare (the MATCH CHECK)', () => {
  test('identical modes PASS with every check passing', () => {
    const r = compareFacts(playFacts(), playFacts(), { generatorGraph: graphOk });
    expect(r.status).toBe('pass');
    expect(r.checks).toHaveLength(PARITY_CHECK_IDS.length);
    expect(r.checks.every((c: { status: string }) => c.status === 'pass')).toBe(true);
  });

  test('a board that does not reach the screen edges FAILS (different inset)', () => {
    const v = playFacts();
    v.board = { x: 33, y: 257, w: 327, h: 345 };
    const r = compareFacts(playFacts(), v, { generatorGraph: graphOk });
    expect(r.status).toBe('fail');
    expect(failedIds(r)).toContain('board-inset');
  });

  test('same grid: any edge differing fails, even only the top', () => {
    const v = playFacts();
    v.board = { x: 4, y: 140, w: 385, h: 674 };
    expect(failedIds(compareFacts(playFacts(), v, { generatorGraph: graphOk }))).toContain('board-inset');
  });

  test('different grid compares the left and right edges only, plus the tile fill ratio', () => {
    const v = playFacts();
    v.grid = { cols: 15, rows: 33 };
    v.board = { x: 4, y: 61, w: 385, h: 787 };
    expect(compareFacts(playFacts(), v, { generatorGraph: graphOk, allowedDiffs: [{ check: 'grid-size', reason: 'size follows the weekday ladder' }] }).status).toBe('pass');
    const narrow = playFacts();
    narrow.grid = { cols: 15, rows: 33 };
    narrow.board = { x: 40, y: 61, w: 313, h: 787 };
    narrow.tile.size = 19.07;
    const r = compareFacts(playFacts(), narrow, { generatorGraph: graphOk, allowedDiffs: [{ check: 'grid-size', reason: 'size follows the weekday ladder' }] });
    expect(failedIds(r)).toContain('board-inset');
    expect(failedIds(r)).not.toContain('tile-size');
  });

  test('a different tile id or style FAILS', () => {
    const v = playFacts();
    v.tile.id = 'daily-flat-tile-#';
    expect(failedIds(compareFacts(playFacts(), v, { generatorGraph: graphOk }))).toEqual(['tile-id']);
    const s = playFacts();
    s.tile.style = 'flat';
    expect(failedIds(compareFacts(playFacts(), s, { generatorGraph: graphOk }))).toEqual(['tile-id']);
  });

  test('a different tile size on the same board FAILS', () => {
    const v = playFacts();
    v.tile.size = 20;
    expect(failedIds(compareFacts(playFacts(), v, { generatorGraph: graphOk }))).toEqual(['tile-size']);
  });

  test('a variant without the label FAILS; so does a moved label', () => {
    const v = playFacts();
    v.label = { present: false, text: null, box: null } as never;
    expect(failedIds(compareFacts(playFacts(), v, { generatorGraph: graphOk }))).toContain('label');
    const m = playFacts();
    m.label.box = { x: 100, y: 100, w: 0, h: 0 };
    expect(failedIds(compareFacts(playFacts(), m, { generatorGraph: graphOk }))).toEqual(['label']);
  });

  test('a variant without the build-in FAILS', () => {
    const v = playFacts();
    v.buildIn = { observed: false };
    v.roles = v.roles.filter((x) => x !== 'build-in');
    const r = compareFacts(playFacts(), v, { generatorGraph: graphOk });
    expect(failedIds(r)).toEqual(expect.arrayContaining(['build-in', 'layer-roles']));
  });

  test('a baseline that never showed its build-in or label is UNAVAILABLE, which fails (a blind probe cannot pass)', () => {
    const b = playFacts();
    b.buildIn = { observed: false };
    b.label = { present: false, text: null, box: null } as never;
    const r = compareFacts(b, playFacts(), { generatorGraph: graphOk });
    expect(r.status).toBe('fail');
    expect(r.checks.find((c: { id: string }) => c.id === 'build-in').status).toBe('unavailable');
    expect(r.checks.find((c: { id: string }) => c.id === 'label').status).toBe('unavailable');
  });

  test('a fact the probe could not read fails instead of passing', () => {
    const v = playFacts();
    v.tile = { size: null, id: null, style: null } as never;
    const r = compareFacts(playFacts(), v, { generatorGraph: graphOk });
    expect(r.checks.find((c: { id: string }) => c.id === 'tile-size').status).toBe('unavailable');
    expect(r.status).toBe('fail');
  });

  test('a separate DOM screen FAILS on renderer and roles', () => {
    const v = playFacts();
    v.renderer = 'dom-daily-lab';
    v.roles = ['board-tile-layer', 'dom-controls', 'dom-hud'];
    expect(failedIds(compareFacts(playFacts(), v, { generatorGraph: graphOk }))).toEqual(expect.arrayContaining(['renderer', 'layer-roles']));
  });

  test('a second generator on the launch path FAILS', () => {
    const bad = { ok: false, baseline: 'a#b', variant: '1 second-generator import(s)', violations: [{ message: 'x imports buildDailyMaze' }] };
    expect(failedIds(compareFacts(playFacts(), playFacts(), { generatorGraph: bad }))).toEqual(['generator-path']);
    expect(failedIds(compareFacts(playFacts(), playFacts()))).toEqual(['generator-path']);
  });

  test('allowedDiffs turn a named diff into allowed-diff and need a reason and a known check', () => {
    const v = playFacts();
    v.seed = 999;
    const r = compareFacts(playFacts(), v, { generatorGraph: graphOk, allowedDiffs: [{ check: 'seed-source', reason: 'Daily seeds from the date' }] });
    expect(r.status).toBe('pass');
    expect(unallowedDiffs(r)).toHaveLength(0);
    expect(r.diffs[0]).toMatchObject({ check: 'seed-source', allowed: true, reason: 'Daily seeds from the date' });
    expect(() => compareFacts(playFacts(), v, { allowedDiffs: [{ check: 'seed-source', reason: '' }] })).toThrow(/reason/);
    expect(() => compareFacts(playFacts(), v, { allowedDiffs: [{ check: 'nope', reason: 'a long enough reason' }] })).toThrow(/unknown check/);
  });

  test('an allowed diff does not hide a different, unallowed one', () => {
    const v = playFacts();
    v.seed = 999;
    v.tile.id = 'other';
    const r = compareFacts(playFacts(), v, { generatorGraph: graphOk, allowedDiffs: [{ check: 'seed-source', reason: 'Daily seeds from the date' }] });
    expect(r.status).toBe('fail');
    expect(unallowedDiffs(r).map((d: { check: string }) => d.check)).toEqual(['tile-id']);
  });

  test('boardInsets measures the space from each board edge to the screen edge', () => {
    expect(boardInsets(playFacts())).toEqual({ left: 4, top: 120, right: 4, bottom: 38 });
    expect(boardInsets({ viewport: { w: 1, h: 1 } })).toBeNull();
  });
});

describe('parity probe fold (build-in and label from the sampled trace)', () => {
  const sample = (over: Record<string, unknown>) => ({ t: 0, mode: 'play', phase: 'settled', dom: false, number: false, ...over });
  const label = (alpha: number, scale: number, text = '7') => ({ visible: true, alpha, scale, text, box: { x: alpha, y: 0, w: 0, h: 0 } });

  test('build-in is observed only from play-scene samples in the building phase', () => {
    expect(foldTrace([sample({ phase: 'building' }), sample({})]).buildIn.observed).toBe(true);
    expect(foldTrace([sample({ phase: 'settled' })]).buildIn.observed).toBe(false);
    expect(foldTrace([sample({ mode: 'menu', phase: 'building' })]).buildIn.observed).toBe(false);
  });

  test('the label is the most visible sample; none seen means absent', () => {
    const f = foldTrace([sample({ label: label(0.2, 1.4) }), sample({ label: label(0.9, 1) }), sample({ label: label(0.5, 1) })]);
    expect(f.label).toMatchObject({ present: true, text: '7' });
    expect(f.label.box.x).toBe(0.9);
    expect(f.extraRoles).toContain('announcer-label');
    expect(foldTrace([sample({})]).label).toEqual({ present: false, text: null, box: null });
  });

  test('an invisible or empty label does not count', () => {
    expect(foldTrace([sample({ label: { ...label(1, 1), visible: false } })]).label.present).toBe(false);
    expect(foldTrace([sample({ label: label(1, 1, '  ') })]).label.present).toBe(false);
  });
});
