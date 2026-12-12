// Coin presenter + scene layer (MAZER-ECON-002 coin slice) on a recording fake scene: the coin paint is its own Graphics, redraws
// only while a coin spins or something changed, Reduced Motion is still, a pickup banks and flies, the pill sits in the leading slot,
// and a level-1 board draws nothing. Real generated boards, the same job MenuScene builds for play.
import { describe, expect, test, vi } from 'vitest';
vi.mock('phaser', () => ({ default: {}, Math: { Clamp: (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)) } }));
import { SHARD_SWEEP_VIEWPORTS, createShippedPlayJobInput, shardSweepSeed } from '../../scripts/analysis/lib/shardPlacementSweep';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { CoinPlayPresenter, resolveCoinHudFrame, type CoinFrameInput } from '../../src/render/coinPlayPresenter';
import { formatCoinCount, resolveCoinHudAlpha, resolveCoinHudPill } from '../../src/render/coinSceneLayer';

class FakeGraphics {
  clears = 0;
  calls = 0;
  visible = true;
  alpha = 1;
  clear(): this { this.clears += 1; return this; }
  setVisible(v: boolean): this { this.visible = v; return this; }
  setAlpha(a: number): this { this.alpha = a; return this; }
  setDepth(): this { return this; }
  setScrollFactor(): this { return this; }
  destroy(): void { /* noop */ }
  fillStyle(): this { this.calls += 1; return this; }
  lineStyle(): this { this.calls += 1; return this; }
  fillEllipse(): this { this.calls += 1; return this; }
  strokeEllipse(): this { this.calls += 1; return this; }
  fillCircle(): this { this.calls += 1; return this; }
  strokeCircle(): this { this.calls += 1; return this; }
  fillRoundedRect(): this { this.calls += 1; return this; }
  strokeRoundedRect(): this { this.calls += 1; return this; }
  fillPoints(): this { this.calls += 1; return this; }
  lineBetween(): this { this.calls += 1; return this; }
  fillTriangle(): this { this.calls += 1; return this; }
  beginPath(): this { return this; }
  closePath(): this { return this; }
  moveTo(): this { return this; }
  lineTo(): this { return this; }
  fillPath(): this { this.calls += 1; return this; }
  strokePath(): this { this.calls += 1; return this; }
}

class FakeText {
  text = '';
  width = 0;
  visible = false;
  setOrigin(): this { return this; }
  setDepth(): this { return this; }
  setScrollFactor(): this { return this; }
  setVisible(v: boolean): this { this.visible = v; return this; }
  setText(t: string): this { this.text = t; this.width = t.length * 7; return this; }
  setPosition(): this { return this; }
  setAlpha(): this { return this; }
  setScale(): this { return this; }
  setColor(): this { return this; }
  destroy(): void { /* noop */ }
}

const fakeScene = (): { scene: never; graphics: FakeGraphics[] } => {
  const graphics: FakeGraphics[] = [];
  const scene = {
    add: {
      graphics: () => { const g = new FakeGraphics(); graphics.push(g); return g; },
      text: () => new FakeText()
    }
  };
  return { scene: scene as never, graphics };
};

const PHONE = SHARD_SWEEP_VIEWPORTS[0]!;
const board = (level: number): LegacyMazeSnapshot => applyLegacyGatedKeys(
  runLegacyMazeGenerationJob(createShippedPlayJobInput(level, PHONE, shardSweepSeed(level, 0, 0))) as LegacyMazeSnapshot,
  { mode: 'play', level, hazardLayerOn: true }
);

const frameInput = (nowMs: number, over: Partial<CoinFrameInput> = {}): CoinFrameInput => ({
  nowMs,
  reducedMotion: false,
  layout: { originX: 10, originY: 120, tileSize: 40, backingScale: 2, alpha: 1 },
  header: { width: 390, height: 844, hudHeight: 64, hudTop: 0 },
  playing: true,
  hudVisible: true,
  keepClear: [],
  toScreen: (p) => p,
  ...over
});

const make = () => {
  const { scene, graphics } = fakeScene();
  // A recording scene has no sprite support, so this exercises the still Graphics path (the `coinSpin=off` look too).
  const presenter = new CoinPlayPresenter(scene, { depth: 40 });
  // graphics[0] is the board paint (boardObjects), [1] the pill, [2] the fly layer.
  return { presenter, board: graphics[0]!, pill: graphics[1]! };
};

describe('coin presenter on a recording scene', () => {
  test('level 1: no coins, nothing painted, no pill', () => {
    const { presenter, board: g, pill } = make();
    const count = presenter.install(board(1), { level: 1, scope: 'guest' });
    expect(count).toBe(0);
    presenter.frame(frameInput(100));
    expect(g.calls).toBe(0);
    expect(g.visible).toBe(false);
    expect(pill.calls).toBe(0);
  });

  test('level 12: still coins paint into the coin Graphics once, and never repaint while nothing changes', () => {
    const { presenter, board: g } = make();
    const count = presenter.install(board(12), { level: 12, scope: 'guest' });
    expect(count).toBeGreaterThanOrEqual(2);
    expect(presenter.spin).toBe(true);
    // No sprite layer on a recording scene: still coins, so no frames are asked for and no per-frame repaint.
    expect(presenter.frame(frameInput(1000))).toBe(false);
    const first = g.clears;
    expect(g.calls).toBeGreaterThan(count);
    for (let t = 1016; t < 3000; t += 16) presenter.frame(frameInput(t));
    expect(g.clears).toBe(first);
  });

  test('Reduced Motion: painted once, never again until something changes, and no frames are asked for', () => {
    const { presenter, board: g } = make();
    presenter.install(board(12), { level: 12, scope: 'guest' });
    expect(presenter.frame(frameInput(1000, { reducedMotion: true }))).toBe(false);
    const clears = g.clears;
    for (let t = 1100; t < 3000; t += 100) presenter.frame(frameInput(t, { reducedMotion: true }));
    expect(g.clears).toBe(clears);
  });

  test('a pickup banks once, removes the coin, bumps the balance and keeps frames coming for the fly', () => {
    const { presenter, board: g } = make();
    presenter.install(board(12), { level: 12, scope: 'guest' });
    presenter.frame(frameInput(1000, { reducedMotion: true }));
    const target = presenter.coins[0]!;
    const before = presenter.coins.length;
    const pickup = presenter.arrive({ x: target.x, y: target.y }, 1200);
    expect(pickup?.banked).toBe(true);
    expect(presenter.balance).toBe(1);
    expect(presenter.coins.length).toBe(before - 1);
    const clears = g.clears;
    // The fly runs (frames asked for) even under Reduced Motion's still coins; the board repaints without the coin.
    expect(presenter.frame(frameInput(1230, { reducedMotion: false }))).toBe(true);
    expect(g.clears).toBeGreaterThan(clears);
    // Landing on an empty cell later: nothing.
    expect(presenter.arrive({ x: -1, y: -1 }, 1300)).toBeNull();
    // The same coin cannot be taken twice.
    expect(presenter.arrive({ x: target.x, y: target.y }, 1400)).toBeNull();
  });

  test('menu demo (not playing): the board paint hides and the pill is not drawn', () => {
    const { presenter, board: g, pill } = make();
    presenter.install(board(12), { level: 12, scope: 'guest' });
    presenter.frame(frameInput(1000, { playing: false, hudVisible: false }));
    expect(g.visible).toBe(false);
    expect(pill.calls).toBe(0);
  });

  test('clear() (menu, level end) removes every coin; restart() keeps taken coins taken', () => {
    const { presenter } = make();
    presenter.install(board(12), { level: 12, scope: 'guest' });
    const start = presenter.coins.length;
    presenter.arrive({ x: presenter.coins[0]!.x, y: presenter.coins[0]!.y }, 10);
    presenter.restart();
    expect(presenter.coins.length).toBe(start - 1);
    presenter.clear();
    expect(presenter.coins.length).toBe(0);
  });
});

describe('coin HUD pill', () => {
  test('sits in the free LEADING header slot (left edge), not under the Menu button', () => {
    const frame = resolveCoinHudFrame({ width: 390, height: 844, hudHeight: 64, hudTop: 0 });
    expect(frame).not.toBeNull();
    expect(frame!.left).toBeLessThan(40);
    const pill = resolveCoinHudPill(frame!, 14);
    expect(pill.left + pill.width).toBeLessThan(390 / 2);
    expect(pill.top).toBeGreaterThanOrEqual(0);
    expect(pill.top + pill.height).toBeLessThanOrEqual(64 + 8);
  });

  test('steps back when the player or the star sits under it; counts format', () => {
    const pill = resolveCoinHudPill({ left: 8, top: 10, size: 44 }, 14);
    expect(resolveCoinHudAlpha(pill, [])).toBe(1);
    expect(resolveCoinHudAlpha(pill, [{ x: pill.left + 3, y: pill.top + 3 }])).toBeLessThan(1);
    expect([0, 7, 9999, 10000, 23456].map(formatCoinCount)).toEqual(['0', '7', '9999', '10k', '23k']);
  });
});
