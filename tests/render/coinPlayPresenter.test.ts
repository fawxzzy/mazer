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
import {
  COIN_HUD,
  COIN_PILL_TEXT_SLACK_PX,
  estimateCoinPillTextWidth,
  formatCoinCount,
  resolveCoinCountScale,
  resolveCoinHudAlpha,
  resolveCoinHudPill,
  resolveCoinPillTextRoom
} from '../../src/render/coinSceneLayer';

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
    expect([0, 7, 999, 1000, 1099, 9999, 10000, 23456, 999999, 1_000_000, 12_345_678].map(formatCoinCount))
      .toEqual(['0', '7', '999', '1.0k', '1.0k', '9.9k', '10k', '23k', '999k', '1.0M', '12M']);
    // Rounded down, never up: 1999 coins never reads as 2.0k.
    expect(formatCoinCount(1999)).toBe('1.9k');
    expect([-5, Number.NaN, 3.9].map(formatCoinCount)).toEqual(['0', '0', '3']);
  });

  test('the count never widens the fixed slot: up to 9.9k draws full size, a wider label is drawn smaller (review HOLD #823, P2)', () => {
    const reserved = estimateCoinPillTextWidth();
    const room = resolveCoinPillTextRoom();
    expect(reserved).toBe(21);
    // The room is the slot plus half the pill's right padding, never more: the text stays inside the pill outline.
    expect(room).toBe(reserved + COIN_PILL_TEXT_SLACK_PX);
    expect(COIN_PILL_TEXT_SLACK_PX).toBeLessThanOrEqual(COIN_HUD.padX / 2);
    // Widths measured in headless Chrome and WebKit (caption face, 500 12px, 2026-12-12). 999, 1000 (1.0k) and 9999 (9.9k)
    // draw at full size, so the look below 1000 is unchanged and the k step does not shrink; 10000 (10k) and wider scale down.
    const measured: Record<string, number> = { '999': 22.14, '1.0k': 22.72, '9.9k': 24.56, '999k': 28.75 };
    expect(resolveCoinCountScale(measured['999']!, room)).toBe(1);
    expect(resolveCoinCountScale(measured['1.0k']!, room)).toBe(1);
    expect(resolveCoinCountScale(measured['9.9k']!, room)).toBe(1);
    expect(resolveCoinCountScale(measured['999k']!, room)).toBeLessThan(1);
    for (const label of ['999', '1.0k', '9.9k', '10k', '999k', '1.0M']) {
      const wide = measured[label] ?? label.length * 12 * 0.62;
      const scale = resolveCoinCountScale(wide, room);
      expect(wide * scale, label).toBeLessThanOrEqual(room + 1e-9);
    }
    // formatCoinCount keeps every count to at most 4 glyphs, so the scale never drops below ~0.7.
    for (const n of [999, 1000, 9999, 10000, 99_999, 999_999, 9_999_999, 999_999_999]) expect(formatCoinCount(n).length, String(n)).toBeLessThanOrEqual(4);
    expect(resolveCoinCountScale(0, room)).toBe(1);
    expect(resolveCoinCountScale(30, 0)).toBe(1);
  });
});
