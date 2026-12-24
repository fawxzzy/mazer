// Borderless HUD (Zac 2026-12-20, picks R15 = B and R16 = D) on a recording scene: the coin pill paints no box and no border
// (the coin and the count only), the classic look still paints both, and the maze-generation HUD keep-out is the SAME in both
// styles, so a seed builds the identical maze whichever look is on.
import { afterEach, describe, expect, test, vi } from 'vitest';
vi.mock('phaser', () => ({ default: {}, Math: { Clamp: (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)) } }));
import { readFileSync } from 'node:fs';
import { SHARD_SWEEP_VIEWPORTS, createShippedPlayJobInput, shardSweepSeed } from '../../scripts/analysis/lib/shardPlacementSweep';
import { applyLegacyGatedKeys } from '../../src/legacy-runtime/legacyGatedKeyRun';
import {
  LEGACY_HUD_STYLE_CLASSIC,
  LEGACY_HUD_STYLE_NEW,
  setLegacyHudStyle
} from '../../src/legacy-runtime/legacyHudStyle';
import type { LegacyMazeSnapshot } from '../../src/legacy-runtime/legacyMaze';
import { runLegacyMazeGenerationJob } from '../../src/legacy-runtime/legacyMazeGenerationJob';
import { CoinPlayPresenter, type CoinFrameInput } from '../../src/render/coinPlayPresenter';

class FakeGraphics {
  fills: string[] = [];
  strokes: string[] = [];
  clear(): this { this.fills.length = 0; this.strokes.length = 0; return this; }
  setVisible(): this { return this; }
  setAlpha(): this { return this; }
  setDepth(): this { return this; }
  setScrollFactor(): this { return this; }
  destroy(): void { /* noop */ }
  fillStyle(): this { return this; }
  lineStyle(): this { return this; }
  fillEllipse(): this { this.fills.push('ellipse'); return this; }
  strokeEllipse(): this { this.strokes.push('ellipse'); return this; }
  fillCircle(): this { this.fills.push('circle'); return this; }
  strokeCircle(): this { this.strokes.push('circle'); return this; }
  fillRoundedRect(): this { this.fills.push('roundedRect'); return this; }
  strokeRoundedRect(): this { this.strokes.push('roundedRect'); return this; }
  fillPoints(): this { this.fills.push('points'); return this; }
  lineBetween(): this { this.strokes.push('line'); return this; }
  fillTriangle(): this { this.fills.push('triangle'); return this; }
  beginPath(): this { return this; }
  closePath(): this { return this; }
  moveTo(): this { return this; }
  lineTo(): this { return this; }
  fillPath(): this { this.fills.push('path'); return this; }
  strokePath(): this { this.strokes.push('path'); return this; }
}

class FakeText {
  width = 0;
  setOrigin(): this { return this; }
  setDepth(): this { return this; }
  setScrollFactor(): this { return this; }
  setVisible(): this { return this; }
  setText(t: string): this { this.width = t.length * 7; return this; }
  setPosition(): this { return this; }
  setAlpha(): this { return this; }
  setScale(): this { return this; }
  setColor(): this { return this; }
  destroy(): void { /* noop */ }
}

const PHONE = SHARD_SWEEP_VIEWPORTS[0]!;
const board = (level: number): LegacyMazeSnapshot => applyLegacyGatedKeys(
  runLegacyMazeGenerationJob(createShippedPlayJobInput(level, PHONE, shardSweepSeed(level, 0, 0))) as LegacyMazeSnapshot,
  { mode: 'play', level, hazardLayerOn: true }
);
const frameInput = (nowMs: number): CoinFrameInput => ({
  nowMs,
  reducedMotion: true,
  layout: { originX: 10, originY: 120, tileSize: 40, backingScale: 2, alpha: 1 },
  header: { width: 390, height: 844, hudHeight: 64, hudTop: 0 },
  playing: true,
  hudVisible: true,
  keepClear: [],
  toScreen: (p) => p
});

const drawPill = () => {
  const graphics: FakeGraphics[] = [];
  const scene = { add: { graphics: () => { const g = new FakeGraphics(); graphics.push(g); return g; }, text: () => new FakeText() } };
  const presenter = new CoinPlayPresenter(scene as never, { depth: 40 });
  presenter.install(board(12), { level: 12, scope: 'guest' });
  presenter.frame(frameInput(1000));
  // graphics[0] is the board paint, [1] the pill.
  return graphics[1]!;
};

afterEach(() => setLegacyHudStyle(null));

describe('coin pill: borderless', () => {
  test('borderless: no rounded box and no border stroke, the coin itself still paints', () => {
    setLegacyHudStyle(LEGACY_HUD_STYLE_NEW);
    const pill = drawPill();
    expect(pill.fills).not.toContain('roundedRect');
    expect(pill.strokes).not.toContain('roundedRect');
    expect(pill.fills.length + pill.strokes.length).toBeGreaterThan(0);
  });

  test('classic (?lab=hudclassic): the box and its border are back', () => {
    setLegacyHudStyle(LEGACY_HUD_STYLE_CLASSIC);
    const pill = drawPill();
    expect(pill.fills).toContain('roundedRect');
    expect(pill.strokes).toContain('roundedRect');
  });
});

describe('maze-generation HUD keep-out does not depend on the HUD look', () => {
  test('the footprint module never reads the style flag, so every seed builds the same maze in both looks', () => {
    const src = readFileSync('src/render/hudKeepOutFootprint.ts', 'utf8');
    expect(src).not.toMatch(/legacyHudStyle|getLegacyHudStyle/);
  });

  test('the shipped play job is identical in both styles on the shared sweep viewport', () => {
    const cells = (style: typeof LEGACY_HUD_STYLE_NEW) => {
      setLegacyHudStyle(style);
      return [10, 40, 80, 170].map((level) => JSON.stringify(createShippedPlayJobInput(level, PHONE, shardSweepSeed(level, 0, 0))));
    };
    expect(cells(LEGACY_HUD_STYLE_NEW)).toEqual(cells(LEGACY_HUD_STYLE_CLASSIC));
  });
});
