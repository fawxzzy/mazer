/**
 * The spinning coins as sprites (MAZER-ECON-002): ONE baked atlas, one Image per coin, ONE shared frame index.
 *
 * Per frame the layer computes `resolveCoinSpinIndex(nowMs)` once. A sprite's texture frame, position and alpha change only when
 * that index, the board layout, the coin set or the reveal alpha changes (a settled board with a steady fade costs a number
 * compare and nothing else), so a field of coins swaps frames a few times a second, all on the same tick, in step.
 * The atlas is baked once per coin size (a resize that changes the radius rebakes; the old texture is removed).
 *
 * Needs a scene with `add.container`, `add.image` and `textures.createCanvas` (a real Phaser scene in CANVAS or WEBGL). Anything
 * else (a test fake) gets `null` from `createCoinSpinSprites`, and the caller keeps the Graphics path.
 */
import type Phaser from 'phaser';
import { centerOfCell } from './boardTileBake';
import { resolveCoinGeometry } from './coinLook';
import { bakeCoinSpinAtlas, COIN_SPIN_CELLS, resolveCoinSpinCellSize, resolveCoinSpinIndex, type CoinSpinContext } from './coinSpin';
import type { LegacyCoinCell } from '../legacy-runtime/legacyCoinPlan';
import type { ShardBoardLayout } from './shardSceneLayer';

/** Bake resolution: board units x 4, so a DPR3 phone shows the coin from more source pixels than device pixels. */
export const COIN_SPIN_SUPERSAMPLE = 4;

/**
 * Bakes the shared spin atlas for a coin of `radius` css px into texture `key` (frames named "0".."24"; "24" is the still).
 * The board layer and the Guide's spinning icon both use it, so every spinning coin in the game is the same baked art.
 */
export const bakeCoinSpinTexture = (scene: Phaser.Scene, key: string, radius: number): void => {
  const cell = resolveCoinSpinCellSize(radius, COIN_SPIN_SUPERSAMPLE);
  const canvasTexture = scene.textures.createCanvas(key, cell * COIN_SPIN_CELLS, cell);
  if (!canvasTexture) throw new Error('coinSpinSprites: the scene gave no canvas texture');
  const ctx = canvasTexture.getContext() as unknown as CoinSpinContext;
  const baked = bakeCoinSpinAtlas(ctx, radius, COIN_SPIN_SUPERSAMPLE);
  for (let i = 0; i < COIN_SPIN_CELLS; i += 1) canvasTexture.add(String(i), 0, i * baked.cell, 0, baked.cell, baked.cell);
  canvasTexture.refresh();
};
export interface CoinSpinSpriteStats {
  /** Atlas bakes (one per coin size). */
  bakes: number;
  /** Texture-frame swaps across all sprites (ticks of the shared index x coins). */
  frameSwaps: number;
  /** Times the shared index changed. */
  indexChanges: number;
  /** Position/alpha/size refreshes (layout, coin set, or reveal changes). */
  layouts: number;
  /** Sprite creations (the pool grows to the most coins ever shown). */
  created: number;
}

export interface CoinSpinDrawInput {
  readonly coins: readonly LegacyCoinCell[];
  readonly version: number;
  readonly layout: ShardBoardLayout;
  readonly nowMs: number;
  readonly reducedMotion: boolean;
  readonly visible: boolean;
}

export class CoinSpinSprites {
  readonly root: Phaser.GameObjects.Container;
  readonly stats: CoinSpinSpriteStats = { bakes: 0, frameSwaps: 0, indexChanges: 0, layouts: 0, created: 0 };
  private readonly pool: Phaser.GameObjects.Image[] = [];
  private textureKey: string | null = null;
  private bakedRadius = -1;
  private index = -1;
  private layoutKey = '';
  private lastOwnAlpha = -1;
  private shown = 0;

  constructor(private readonly scene: Phaser.Scene, private readonly keyBase: string) {
    this.root = scene.add.container(0, 0);
    this.root.setVisible(false);
  }

  /** True while the coins are on the board and moving (the scene keeps frames coming). */
  get active(): boolean {
    return this.shown > 0;
  }

  draw(input: CoinSpinDrawInput): void {
    const { layout, coins } = input;
    if (!input.visible || coins.length === 0 || layout.alpha <= 0 || layout.tileSize <= 0) {
      if (this.shown !== 0 || this.root.visible) {
        this.root.setVisible(false);
        this.shown = 0;
        this.layoutKey = '';
      }
      return;
    }
    const radius = resolveCoinGeometry(0, 0, layout.tileSize, 1).radius;
    this.ensureAtlas(radius);
    const index = resolveCoinSpinIndex(input.nowMs, input.reducedMotion);
    // Every coin is revealed by ONE shared volley (mazeIconReveal: all coins share launchAt/appearAt), so the first coin's own
    // alpha is every coin's. One lookup per frame, not one per coin.
    const first = coins[0]!;
    const own = layout.iconAlpha ? layout.iconAlpha(first.x, first.y) : 1;
    const fade = Math.min(1, layout.alpha) * own;
    const key = `${input.version}|${radius}|${layout.originX},${layout.originY},${layout.tileSize},${layout.backingScale}|${coins.length}`;
    const relayout = key !== this.layoutKey;
    const reAlpha = relayout || fade !== this.lastOwnAlpha;
    const reFrame = index !== this.index || relayout;
    if (!relayout && !reAlpha && !reFrame) return;
    if (!this.root.visible) this.root.setVisible(true);
    this.grow(coins.length);
    const frameName = String(index);
    if (index !== this.index) this.stats.indexChanges += 1;
    if (relayout) this.stats.layouts += 1;
    const scale = 1 / COIN_SPIN_SUPERSAMPLE;
    for (let i = 0; i < this.pool.length; i += 1) {
      const image = this.pool[i]!;
      if (i >= coins.length) {
        if (image.visible) image.setVisible(false);
        continue;
      }
      if (relayout) {
        const coin = coins[i]!;
        const [cx, cy] = centerOfCell({ x: coin.x, y: coin.y }, layout.tileSize, layout.backingScale, layout.originX, layout.originY);
        image.setPosition(Math.round(cx), Math.round(cy));
        image.setScale(scale);
        if (!image.visible) image.setVisible(true);
      }
      if (reFrame) {
        image.setFrame(frameName);
        this.stats.frameSwaps += 1;
      }
      if (reAlpha) image.setAlpha(fade);
    }
    this.index = index;
    this.layoutKey = key;
    this.lastOwnAlpha = fade;
    this.shown = coins.length;
  }

  /** The shared frame index currently shown (every sprite wears it). */
  get frameIndex(): number {
    return this.index;
  }

  /** Test/diagnostic: the texture-frame names of every visible sprite. */
  describeFrames(): string[] {
    return this.pool.slice(0, this.shown).map((image) => String(image.frame?.name ?? ''));
  }

  private grow(count: number): void {
    while (this.pool.length < count) {
      const image = this.scene.add.image(0, 0, this.textureKey ?? '__DEFAULT');
      image.setOrigin(0.5, 0.5);
      this.root.add(image);
      this.pool.push(image);
      this.stats.created += 1;
    }
  }

  private ensureAtlas(radius: number): void {
    if (radius === this.bakedRadius && this.textureKey !== null) return;
    const textures = this.scene.textures;
    const key = `${this.keyBase}-r${radius}`;
    const old = this.textureKey;
    if (textures.exists(key)) textures.remove(key);
    bakeCoinSpinTexture(this.scene, key, radius);
    this.stats.bakes += 1;
    this.textureKey = key;
    this.bakedRadius = radius;
    for (const image of this.pool) image.setTexture(key, String(Math.max(0, this.index)));
    this.layoutKey = '';
    this.index = -1;
    if (old !== null && old !== key && textures.exists(old)) textures.remove(old);
  }

  destroy(): void {
    this.root.destroy(true);
    if (this.textureKey !== null && this.scene.textures.exists(this.textureKey)) this.scene.textures.remove(this.textureKey);
    this.textureKey = null;
    this.pool.length = 0;
  }
}

/** A sprite layer when the scene can build one (a real Phaser scene), else null (the Graphics path stays). */
export const createCoinSpinSprites = (scene: Phaser.Scene, keyBase: string): CoinSpinSprites | null => {
  const add = (scene as { add?: { container?: unknown; image?: unknown } }).add;
  const textures = (scene as { textures?: { createCanvas?: unknown } }).textures;
  if (!add || typeof add.container !== 'function' || typeof add.image !== 'function' || !textures || typeof textures.createCanvas !== 'function') return null;
  return new CoinSpinSprites(scene, keyBase);
};

/**
 * Spinning coin ICONS outside the board (the Guide's Coin tile and its detail row): one Image each on a shared atlas per icon
 * radius, all wearing the SAME shared frame index as the board coins (the presenter ticks them with the one
 * `resolveCoinSpinIndex` value of the frame). The sheet that places them owns their life: the scene's UI clear destroys them on
 * every repaint, and `tick` drops destroyed ones. Reduced Motion shows the still frame (COIN_SPIN_STILL_INDEX).
 */
export class CoinSpinIcons {
  private images: Phaser.GameObjects.Image[] = [];
  private readonly keys = new Set<string>();
  private index = -1;
  /** Texture-frame swaps (diagnostics, tests). */
  swaps = 0;

  constructor(private readonly scene: Phaser.Scene, private readonly keyBase: string) {}

  /** Live icons. */
  get count(): number {
    return this.images.length;
  }

  /** Test/diagnostic: the frame names the live icons wear. */
  describeFrames(): string[] {
    return this.images.map((image) => String(image.frame?.name ?? ''));
  }

  /** Places one spinning coin icon centred on (x, y), `radius` css px, on frame `index` (the frame's shared index). */
  add(x: number, y: number, radius: number, index: number): Phaser.GameObjects.Image {
    const r = Math.max(1, Math.round(radius));
    const key = `${this.keyBase}-r${r}`;
    if (!this.scene.textures.exists(key)) bakeCoinSpinTexture(this.scene, key, r);
    this.keys.add(key);
    const image = this.scene.add.image(Math.round(x), Math.round(y), key, String(index));
    image.setOrigin(0.5, 0.5);
    image.setScale(1 / COIN_SPIN_SUPERSAMPLE);
    this.images.push(image);
    this.index = index;
    return image;
  }

  /** Once per frame with the shared index: drops destroyed icons, swaps frames only when the index changed. */
  tick(index: number): void {
    if (this.images.length === 0) return;
    this.images = this.images.filter((image) => image.active);
    if (index === this.index) return;
    const name = String(index);
    for (const image of this.images) {
      image.setFrame(name);
      this.swaps += 1;
    }
    this.index = index;
  }

  destroy(): void {
    for (const image of this.images) if (image.active) image.destroy();
    this.images = [];
    for (const key of this.keys) if (this.scene.textures.exists(key)) this.scene.textures.remove(key);
    this.keys.clear();
  }
}

/** An icon spinner when the scene can build one (a real Phaser scene), else null (the still icon stays). */
export const createCoinSpinIcons = (scene: Phaser.Scene, keyBase: string): CoinSpinIcons | null => {
  const add = (scene as { add?: { image?: unknown } }).add;
  const textures = (scene as { textures?: { createCanvas?: unknown } }).textures;
  if (!add || typeof add.image !== 'function' || !textures || typeof textures.createCanvas !== 'function') return null;
  return new CoinSpinIcons(scene, keyBase);
};