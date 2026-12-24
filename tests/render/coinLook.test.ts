// The coin (MAZER-ECON-002): Zac's "tinystar" pick baked in. True gold from the reward token at 22% of a tile, the game's pickup
// facets, Reduced Motion still, whole pixels, and told apart from a key gem and the end star by silhouette (round, its star
// inside the disc). Pure: a recording painter, no Phaser.
import { describe, expect, test } from 'vitest';
import {
  COIN_ACCENT,
  COIN_FRAME_PLAIN,
  COIN_FRAME_STILL,
  COIN_ICON_SCALE,
  COIN_LOOK,
  COIN_PALETTE,
  COIN_RADIUS_OF_TILE,
  coinPainterFromIcon,
  drawCoin,
  drawCoinIcon,
  resolveCoinFrame,
  resolveCoinGeometry,
  resolveCoinIconGeometry,
  resolveCoinPhaseOffset,
  type CoinPainter
} from '../../src/render/coinLook';
import { phaserMaterialAliases } from '../../src/theme/tokens';

interface Call { readonly name: string; readonly args: readonly unknown[] }

const recorder = (): { painter: CoinPainter; calls: Call[] } => {
  const calls: Call[] = [];
  const rec = (name: string) => (...args: unknown[]): void => { calls.push({ name, args }); };
  const painter: CoinPainter = {
    fillStyle: rec('fillStyle'), lineStyle: rec('lineStyle'), fillEllipse: rec('fillEllipse'), strokeEllipse: rec('strokeEllipse'),
    fillCircle: rec('fillCircle'), strokeCircle: rec('strokeCircle'), fillRoundedRect: rec('fillRoundedRect'),
    strokeRoundedRect: rec('strokeRoundedRect'), fillPoints: rec('fillPoints')
  } as unknown as CoinPainter;
  return { painter, calls };
};

const paint = (nowMs: number, reduced: boolean, tile = 44, offset = 0): Call[] => {
  const { painter, calls } = recorder();
  drawCoin(painter, resolveCoinGeometry(100.4, 60.6, tile), resolveCoinFrame(nowMs, offset, reduced), 1);
  return calls;
};

const channel = (c: number) => ({ r: (c >> 16) & 255, g: (c >> 8) & 255, b: c & 255 });
const hue = (c: number): number => {
  const { r, g, b } = channel(c);
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const d = max - min;
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
};

describe('the coin (tinystar, Zac 2026-12-11)', () => {
  test('size: 22% of a tile, whole pixels, never below the minimum radius', () => {
    expect(COIN_RADIUS_OF_TILE).toBe(0.22);
    expect(resolveCoinGeometry(0, 0, 44).radius).toBe(Math.round(44 * 0.22));
    expect(resolveCoinGeometry(0, 0, 10).radius).toBe(COIN_LOOK.minRadiusPx);
    const geo = resolveCoinGeometry(100.4, 60.6, 43.3);
    expect(Number.isInteger(geo.cx) && Number.isInteger(geo.cy) && Number.isInteger(geo.radius)).toBe(true);
    // The icon coin is the board coin scaled up (the whole subject of a Guide tile).
    expect(resolveCoinIconGeometry(0, 0, 27).radius).toBe(Math.round(27 * 0.22 * COIN_ICON_SCALE));
  });

  test('true gold from the reward token, the game pickup facets, a hairline keyline and a light sliver', () => {
    const reward = phaserMaterialAliases['semantic.reward'];
    expect(COIN_PALETTE.tone).toBe(reward);
    expect(Math.abs(hue(COIN_PALETTE.lit) - hue(reward))).toBeLessThanOrEqual(6);
    expect(COIN_PALETTE.keyline).toBe(phaserMaterialAliases['bg.canvas']);
    expect(COIN_PALETTE.highlight).toBe(phaserMaterialAliases['text.primary']);
    expect(COIN_ACCENT).toBe(COIN_PALETTE.lit);
    const calls = paint(0, true);
    const geo = resolveCoinGeometry(100.4, 60.6, 44);
    const circles = calls.filter((c) => c.name === 'fillCircle').map((c) => c.args[2] as number);
    // The keyline is a hairline: the face starts 1 px inside it (no thick dark rim).
    expect(circles).toContain(geo.radius);
    expect(circles).toContain(geo.radius - 1);
    expect(calls.filter((c) => c.name === 'fillStyle').map((c) => c.args[0])).toContain(COIN_PALETTE.highlight);
  });

  test('silhouette: round, and the raised star lies inside the disc (a key is a pointed diamond, the end star five points)', () => {
    const calls = paint(0, false);
    expect(calls[1]!.name).toBe('fillCircle');
    const geo = resolveCoinGeometry(100.4, 60.6, 44);
    expect(calls[1]!.args[2]).toBe(geo.radius);
    for (const call of calls.filter((c) => c.name === 'fillPoints')) {
      const pts = call.args[0] as { x: number; y: number }[];
      if (pts.length !== 10) continue;
      for (const p of pts) expect(Math.hypot(p.x - geo.cx, p.y - geo.cy)).toBeLessThanOrEqual(geo.radius);
    }
  });

  test('Reduced Motion is a still coin: the same picture at any time', () => {
    expect(resolveCoinFrame(0, 0, true)).toBe(COIN_FRAME_STILL);
    expect(JSON.stringify(paint(0, true))).toBe(JSON.stringify(paint(987654, true)));
  });

  test('the still twinkle (HUD pill, flights) moves on the beat; the plain frame has no twinkle', () => {
    const frames = new Set([0, 200, 450, 700, 1000].map((t) => JSON.stringify(paint(t, false))));
    expect(frames.size).toBeGreaterThan(1);
    const { painter, calls } = recorder();
    drawCoin(painter, resolveCoinGeometry(50, 50, 44), COIN_FRAME_PLAIN, 1);
    const { painter: p2, calls: c2 } = recorder();
    drawCoin(p2, resolveCoinGeometry(50, 50, 44), COIN_FRAME_STILL, 1);
    expect(calls.length).toBeLessThan(c2.length);
  });

  test('two flights never twinkle in step (phase offsets spread)', () => {
    const offsets = new Set(Array.from({ length: 12 }, (_, i) => resolveCoinPhaseOffset(i * 7 + 3).toFixed(4)));
    expect(offsets.size).toBe(12);
  });

  test('whole-pixel rule: every size handed to the painter is whole (geometry); fractions only in alpha and points', () => {
    for (const t of [0, 333, 777, 1111]) {
      for (const call of paint(t, false, 43.3)) {
        if (call.name === 'fillStyle' || call.name === 'lineStyle' || call.name === 'fillPoints') continue;
        for (const arg of call.args) {
          if (typeof arg === 'number') expect(Number.isInteger(arg), `${call.name} ${JSON.stringify(call.args)}`).toBe(true);
        }
      }
    }
  });

  test('a zero alpha draws nothing', () => {
    const { painter, calls } = recorder();
    drawCoin(painter, resolveCoinGeometry(50, 50, 44), COIN_FRAME_STILL, 0);
    expect(calls).toEqual([]);
  });

  test('the Guide icon: the still face-on coin drawn through an icon painter', () => {
    const { painter, calls } = recorder();
    const target = {
      fillStyle: painter.fillStyle, lineStyle: painter.lineStyle, fillCircle: painter.fillCircle, strokeCircle: painter.strokeCircle,
      fillRoundedRect: painter.fillRoundedRect, strokeRoundedRect: painter.strokeRoundedRect, fillPoints: painter.fillPoints
    };
    expect(typeof coinPainterFromIcon(target as never).fillEllipse).toBe('function');
    drawCoinIcon(target as never, 50, 50, 40);
    expect(calls.length).toBeGreaterThan(2);
    const radius = resolveCoinIconGeometry(50, 50, 40).radius;
    expect(calls.filter((c) => c.name === 'fillCircle').map((c) => c.args[2])).toContain(radius);
  });
});
