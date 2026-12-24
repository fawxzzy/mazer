// Coin spin (Zac 2026-12-12): a slow turn, a sheen, one sparkle, and ONE shared phase for every coin.
import { describe, expect, test } from 'vitest';
import {
  COIN_SPIN,
  COIN_SPIN_CELLS,
  COIN_SPIN_STILL_INDEX,
  bakeCoinSpinAtlas,
  resolveCoinSpinCellSize,
  resolveCoinSpinFrame,
  resolveCoinSpinIndex,
  type CoinSpinContext
} from '../../src/render/coinSpin';
import { CoinSpinIcons, CoinSpinSprites, createCoinSpinIcons, createCoinSpinSprites } from '../../src/render/coinSpinSprites';
import type { ShardBoardLayout } from '../../src/render/shardSceneLayer';

const fakeCtx = (): CoinSpinContext & { calls: string[] } => {
  const calls: string[] = [];
  const rec = (name: string) => (...args: unknown[]): void => { calls.push(`${name}(${args.map((a) => (typeof a === 'number' ? Math.round(a * 100) / 100 : '')).join(',')})`); };
  const ctx = {
    calls,
    fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1,
    save: rec('save'), restore: rec('restore'), scale: rec('scale'), translate: rec('translate'), clearRect: rec('clearRect'),
    beginPath: rec('beginPath'), closePath: rec('closePath'), moveTo: rec('moveTo'), lineTo: rec('lineTo'), arc: rec('arc'),
    ellipse: rec('ellipse'), rect: rec('rect'), fill: rec('fill'), stroke: rec('stroke'), clip: rec('clip')
  };
  return ctx as unknown as CoinSpinContext & { calls: string[] };
};

describe('shared spin phase', () => {
  test('one turn is about five seconds, 24 baked frames plus one still frame', () => {
    expect(COIN_SPIN.turnMs).toBeGreaterThanOrEqual(4000);
    expect(COIN_SPIN.turnMs).toBeLessThanOrEqual(6000);
    expect(COIN_SPIN.frames).toBeGreaterThanOrEqual(16);
    expect(COIN_SPIN.frames).toBeLessThanOrEqual(24);
    expect(COIN_SPIN_CELLS).toBe(COIN_SPIN.frames + 1);
  });
  test('the index depends only on the clock, never on a coin: the same ms is the same frame for every coin', () => {
    const seen = new Set<number>();
    for (let t = 0; t < COIN_SPIN.turnMs; t += 7) seen.add(resolveCoinSpinIndex(t, false));
    expect([...seen].sort((a, b) => a - b)).toEqual(Array.from({ length: COIN_SPIN.frames }, (_, i) => i));
    expect(resolveCoinSpinIndex(1234, false)).toBe(resolveCoinSpinIndex(1234 + (COIN_SPIN.turnMs * 3), false));
    expect(resolveCoinSpinIndex(-100, false)).toBeGreaterThanOrEqual(0);
    expect(resolveCoinSpinIndex(Number.NaN, false)).toBe(0);
  });
  test('Reduced Motion is one still frame whatever the clock says', () => {
    for (const t of [0, 99, 2500, 123456]) expect(resolveCoinSpinIndex(t, true)).toBe(COIN_SPIN_STILL_INDEX);
    const still = resolveCoinSpinFrame(COIN_SPIN_STILL_INDEX);
    expect(still).toMatchObject({ still: true, scaleX: 1, edge: 0, sparkle: 0, angle: 0 });
    expect(still.sheenPos).not.toBeNull();
    expect(still.sheenAlpha).toBeGreaterThan(0);
    expect(still.sheenAlpha).toBeLessThan(0.5);
  });
});

describe('turn, sheen, sparkle', () => {
  const frames = Array.from({ length: COIN_SPIN.frames }, (_, i) => resolveCoinSpinFrame(i));
  test('the face squashes by |cos|: full at 0 and the back, a thin edge at 90 degrees, with a visible slab', () => {
    expect(frames[0]!.scaleX).toBe(1);
    expect(frames[COIN_SPIN.frames / 2]!.scaleX).toBeCloseTo(1, 5);
    const quarter = frames[COIN_SPIN.frames / 4]!;
    expect(quarter.scaleX).toBeLessThan(0.001);
    expect(quarter.edge).toBeCloseTo(COIN_SPIN.edgeThickness, 5);
    for (const f of frames) expect(f.scaleX).toBeGreaterThanOrEqual(0);
    expect(frames[1]!.scaleX).toBeLessThan(frames[0]!.scaleX);
  });
  test('exactly one sparkle per turn, peaking on the frame that faces the light, on three frames only', () => {
    const lit = frames.map((f, i) => [i, f.sparkle] as const).filter(([, s]) => s > 0);
    expect(lit.map(([i]) => i)).toEqual([0, 1, COIN_SPIN.frames - 1].sort((a, b) => a - b));
    expect(frames[0]!.sparkle).toBe(1);
    expect(Math.max(...frames.map((f) => f.sparkle))).toBe(1);
  });
  test('the sheen sweeps left to right across the face only while it turns through the light, fading in and out', () => {
    const on = frames.map((f, i) => [i, f]).filter(([, f]) => (f as typeof frames[0]).sheenPos !== null) as [number, typeof frames[0]][];
    expect(on.length).toBeGreaterThanOrEqual(4);
    const order = [...on].sort(([a], [b]) => (a > COIN_SPIN.frames / 2 ? a - COIN_SPIN.frames : a) - (b > COIN_SPIN.frames / 2 ? b - COIN_SPIN.frames : b));
    for (let i = 1; i < order.length; i += 1) expect(order[i]![1].sheenPos!).toBeGreaterThan(order[i - 1]![1].sheenPos!);
    expect(order[0]![1].sheenAlpha).toBeLessThan(0.1);
    expect(order[Math.floor(order.length / 2)]![1].sheenAlpha).toBeGreaterThan(0.9);
    // Nothing on the back of the coin.
    expect(frames[COIN_SPIN.frames / 2]!.sheenPos).toBeNull();
  });
});

describe('bake', () => {
  test('bakes every frame once into one atlas row, drawing the sheen only on sheen frames and the sparkle on three', () => {
    const ctx = fakeCtx();
    const baked = bakeCoinSpinAtlas(ctx, 5, 4);
    expect(baked.cells).toBe(COIN_SPIN_CELLS);
    expect(baked.cell).toBe(resolveCoinSpinCellSize(5, 4));
    expect(ctx.calls.filter((c) => c.startsWith('clearRect'))).toHaveLength(1);
    const translates = ctx.calls.filter((c) => c.startsWith('translate'));
    expect(translates).toHaveLength(COIN_SPIN_CELLS);
    expect(ctx.calls.filter((c) => c.startsWith('clip')).length).toBeGreaterThanOrEqual(5);
    // save/restore stay balanced, so no transform leaks from one cell into the next.
    expect(ctx.calls.filter((c) => c.startsWith('save')).length).toBe(ctx.calls.filter((c) => c.startsWith('restore')).length);
  });
});

// A minimal Phaser-shaped scene: records every setFrame so the test can prove the sync and the per-frame cost.
const fakeScene = () => {
  let setFrames = 0;
  let setAlphas = 0;
  let creates = 0;
  const textures = new Map<string, unknown>();
  const images: { frame: { name: string }; visible: boolean }[] = [];
  const makeImage = () => {
    const img: Record<string, unknown> = { frame: { name: '' }, visible: true, active: true };
    const self = img as { frame: { name: string }; visible: boolean };
    Object.assign(img, {
      setOrigin: () => img, setPosition: () => img, setScale: () => img,
      setVisible: (v: boolean) => { self.visible = v; return img; },
      setFrame: (n: string) => { setFrames += 1; self.frame = { name: n }; return img; },
      setAlpha: () => { setAlphas += 1; return img; },
      setTexture: (_k: string, n: string) => { self.frame = { name: n }; return img; },
      destroy: () => { img.active = false; }
    });
    creates += 1;
    images.push(self);
    return img;
  };
  const container = { visible: true, setVisible(v: boolean) { this.visible = v; return this; }, add: () => container, destroy: () => undefined };
  const scene = {
    add: { container: () => container, image: (_x: number, _y: number, _k: string, frame?: string) => { const img = makeImage(); if (frame !== undefined) (img as { frame: { name: string } }).frame = { name: frame }; return img; } },
    textures: {
      exists: (k: string) => textures.has(k),
      remove: (k: string) => textures.delete(k),
      createCanvas: (k: string) => {
        const ctx = fakeCtx();
        const t = { getContext: () => ctx, add: () => undefined, refresh: () => undefined };
        textures.set(k, t);
        return t;
      }
    }
  };
  return { scene, counts: () => ({ setFrames, setAlphas, creates }), images, textures };
};

const layout = (alpha = 1, iconAlpha?: (x: number, y: number) => number): ShardBoardLayout => ({
  originX: 10, originY: 10, tileSize: 20, backingScale: 1, alpha, ...(iconAlpha ? { iconAlpha } : {})
} as unknown as ShardBoardLayout);
const coinsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ x: i + 1, y: 2, index: i + 1 }));

describe('coin sprites share one frame', () => {
  test('every coin wears the same frame at the same moment, and swaps only when the shared index changes', () => {
    const { scene, counts, images } = fakeScene();
    const sprites = new CoinSpinSprites(scene as never, 'test');
    const coins = coinsOf(13);
    const draw = (nowMs: number) => sprites.draw({ coins, version: 1, layout: layout(), nowMs, reducedMotion: false, visible: true });
    draw(0);
    expect(new Set(sprites.describeFrames()).size).toBe(1);
    expect(counts().setFrames).toBe(13);
    // 60 frames at 16 ms inside one 208 ms slot: not one more swap.
    for (let t = 16; t < 200; t += 16) draw(t);
    expect(counts().setFrames).toBe(13);
    // Across a whole turn: exactly 24 index changes x 13 coins, never a mixed frame.
    for (let t = 200; t <= COIN_SPIN.turnMs; t += 16) {
      draw(t);
      expect(new Set(sprites.describeFrames()).size).toBe(1);
    }
    expect(sprites.stats.bakes).toBe(1);
    expect(sprites.stats.created).toBe(13);
    expect(images).toHaveLength(13);
    // 24 slots visited in the turn plus the wrap back to slot 0: at most 25 swaps of 13 sprites.
    expect(counts().setFrames).toBeLessThanOrEqual(25 * 13);
    expect(counts().setFrames).toBeGreaterThanOrEqual(24 * 13);
  });
  test('a settled board does not touch alpha or position per frame; Reduced Motion is the still frame and never swaps', () => {
    const { scene, counts } = fakeScene();
    const sprites = new CoinSpinSprites(scene as never, 'test');
    const coins = coinsOf(14);
    for (let t = 0; t < 4000; t += 16) sprites.draw({ coins, version: 1, layout: layout(), nowMs: t, reducedMotion: true, visible: true });
    expect(counts().setFrames).toBe(14);
    expect(counts().setAlphas).toBe(14);
    expect(new Set(sprites.describeFrames())).toEqual(new Set([String(COIN_SPIN_STILL_INDEX)]));
  });
  test('the reveal fade is one lookup per frame (all coins share it), not one per coin', () => {
    const { scene } = fakeScene();
    const sprites = new CoinSpinSprites(scene as never, 'test');
    let lookups = 0;
    const iconAlpha = (): number => { lookups += 1; return 0.5; };
    sprites.draw({ coins: coinsOf(20), version: 1, layout: layout(1, iconAlpha), nowMs: 0, reducedMotion: false, visible: true });
    expect(lookups).toBe(1);
  });
  test('a resize that changes the coin size rebakes once and keeps the frames shared; hidden hides every sprite', () => {
    const { scene, textures } = fakeScene();
    const sprites = new CoinSpinSprites(scene as never, 'test');
    const coins = coinsOf(5);
    const input = (tile: number, visible = true) => ({ coins, version: 1, layout: { ...layout(), tileSize: tile } as ShardBoardLayout, nowMs: 100, reducedMotion: false, visible });
    sprites.draw(input(20));
    sprites.draw(input(20));
    expect(sprites.stats.bakes).toBe(1);
    sprites.draw(input(40));
    expect(sprites.stats.bakes).toBe(2);
    expect(textures.size).toBe(1);
    expect(new Set(sprites.describeFrames()).size).toBe(1);
    sprites.draw(input(40, false));
    expect(sprites.active).toBe(false);
  });
  test('a scene without add.container / textures.createCanvas (a recording fake) gets no sprite layer: the Graphics path stays', () => {
    expect(createCoinSpinSprites({ add: { graphics: () => ({}) } } as never, 'x')).toBeNull();
  });
});

describe('Guide coin icons spin on the same shared frame', () => {
  test('icons placed at different moments all wear the shared index and swap only when it changes', () => {
    const { scene, textures } = fakeScene();
    const icons = new CoinSpinIcons(scene as never, 'icon');
    const sprites = new CoinSpinSprites(scene as never, 'board');
    const coins = coinsOf(6);
    icons.add(50, 60, 9, resolveCoinSpinIndex(0, false));
    icons.add(50, 160, 9, resolveCoinSpinIndex(0, false));
    // One atlas per icon radius, shared by both icons.
    expect([...textures.keys()].filter((k) => k.startsWith('icon'))).toEqual(['icon-r9']);
    for (let t = 0; t <= COIN_SPIN.turnMs; t += 16) {
      const index = resolveCoinSpinIndex(t, false);
      icons.tick(index);
      sprites.draw({ coins, version: 1, layout: layout(), nowMs: t, reducedMotion: false, visible: true });
      // The Guide icons and every board coin show the SAME frame at the same moment.
      expect(new Set([...icons.describeFrames(), ...sprites.describeFrames()])).toEqual(new Set([String(index)]));
    }
    // 2 icons x at most 25 index changes in a turn: never a per-frame swap.
    expect(icons.swaps).toBeLessThanOrEqual(25 * 2);
    expect(icons.swaps).toBeGreaterThanOrEqual(23 * 2);
  });

  test('Reduced Motion: icons show the still frame and never swap; destroyed icons drop out', () => {
    const { scene } = fakeScene();
    const icons = new CoinSpinIcons(scene as never, 'icon');
    const image = icons.add(10, 10, 9, resolveCoinSpinIndex(1234, true));
    for (let t = 0; t < 4000; t += 16) icons.tick(resolveCoinSpinIndex(t, true));
    expect(icons.swaps).toBe(0);
    expect(icons.describeFrames()).toEqual([String(COIN_SPIN_STILL_INDEX)]);
    image.destroy();
    icons.tick(3);
    expect(icons.count).toBe(0);
    icons.destroy();
  });

  test('a scene without sprite support gets no icon spinner (the still Guide coin stays)', () => {
    expect(createCoinSpinIcons({ add: { graphics: () => ({}) } } as never, 'x')).toBeNull();
  });
});