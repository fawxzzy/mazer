/**
 * Coin pickups (MAZER-ECON-002): the scene-facing presenter. MenuScene holds ONE of these (coins are on for everyone) and calls
 * install / arrive / frame / restart / clear / destroy, and the Guide asks it for spinning coin icons (addGuideSpin). It owns the run (legacyCoinRun.ts), the balance
 * store (legacyCoinStore.ts) and the Phaser layer (coinSceneLayer.ts), so the scene file only carries hook lines.
 *
 * It does not depend on the hazard / shard presenter: coins stand alone, and never force the dynamic board or trail to
 * rebuild (the board coins are sprites on one shared spin frame; see coinSpinSprites.ts).
 *
 * Balance seam: the store comes from createLegacyCoinStoreForScene (legacyAccountSync.ts). A guest, a Level Preview or a build
 * with sync off gets the plain DEVICE-LOCAL store (legacyCoinStore.ts, no network); an eligible signed-in player gets the account
 * store (legacyCoinSync.ts: the same device ledger, with the balance following the account). Nothing here talks to a server.
 */
import type Phaser from 'phaser';
import { resolveLegacyHeaderControlFrame } from '../legacy-runtime/legacyHeaderControl';
import { createLegacyCoinRun, type LegacyCoinPickup, type LegacyCoinRun } from '../legacy-runtime/legacyCoinRun';
import { COIN_FIRST_LEVEL, type CoinPlanMaze } from '../legacy-runtime/legacyCoinPlan';
import type { CoinStoreStorage, LegacyCoinStore } from '../legacy-runtime/legacyCoinStore';
import { createLegacyCoinStoreForScene } from '../legacy-runtime/legacyAccountSync';
import type { LegacyAuthSessionSnapshot } from '../legacy-runtime/legacyAuth';
import { CoinSceneLayer, type CoinHudFrame } from './coinSceneLayer';
import { resolveCoinSpinIndex } from './coinSpin';
import { createCoinSpinIcons, type CoinSpinIcons } from './coinSpinSprites';
import type { ShardBoardLayout } from './shardSceneLayer';
import type { ShardPoint } from './shardLook';

export interface CoinHeaderInput {
  readonly width: number;
  readonly height: number;
  readonly hudHeight: number;
  readonly hudTop: number;
  readonly safeArea?: { left?: number; right?: number };
  readonly sizeScale?: number;
}

export interface CoinPlayPresenterOptions {
  /** False (the `coinSpin=off` diagnostic switch): still, face-on coins on the board and in the Guide. Default true. */
  readonly spin?: boolean;
  readonly depth: number;
  readonly crisp?: (text: Phaser.GameObjects.Text) => void;
}

export interface CoinInstallOptions {
  readonly level: number;
  /** Cells that already hold something (the keys). */
  readonly avoid?: readonly { readonly x: number; readonly y: number }[];
  /** The scene's storage (the Level Preview sandbox in preview). */
  readonly storage?: CoinStoreStorage | null;
  /** `user:<id>` or `guest`. */
  readonly scope: string;
  /** The scene's auth snapshot and preview state: an eligible signed-in, non-preview player's balance follows the account. Omit = device-local. */
  readonly account?: { readonly snapshot: Pick<LegacyAuthSessionSnapshot, 'status' | 'userId'> | null; readonly preview: boolean };
}

export interface CoinFrameInput {
  readonly nowMs: number;
  readonly reducedMotion: boolean;
  readonly layout: ShardBoardLayout;
  readonly header: CoinHeaderInput | null;
  /** True while the board is being played (not the menu demo). */
  readonly playing: boolean;
  /** True while no overlay, menu dropdown or pause sheet owns the screen. */
  readonly hudVisible: boolean;
  readonly keepClear: readonly ShardPoint[];
  readonly toScreen: (p: ShardPoint) => ShardPoint;
}

/** Pure: the pill's slot, the free LEADING header slot (the key pill hangs under the trailing Menu button). */
export const resolveCoinHudFrame = (header: CoinHeaderInput | null): CoinHudFrame | null => {
  if (header === null) return null;
  const frame = resolveLegacyHeaderControlFrame({ ...header, placement: 'leading' });
  return { left: frame.left, top: frame.top, size: frame.height };
};

export class CoinPlayPresenter {
  readonly spin: boolean;
  private readonly layer: CoinSceneLayer;
  private readonly icons: CoinSpinIcons | null;
  private lastReducedMotion = false;
  private readonly run: LegacyCoinRun = createLegacyCoinRun();
  private store: LegacyCoinStore | null = null;
  private lastLayout: ShardBoardLayout | null = null;
  private lastNowMs = 0;

  constructor(scene: Phaser.Scene, options: CoinPlayPresenterOptions) {
    this.spin = options.spin !== false;
    this.icons = this.spin ? createCoinSpinIcons(scene, 'coin-spin-icon') : null;
    this.layer = new CoinSceneLayer(scene, { depth: options.depth, spin: this.spin, ...(options.crisp ? { crisp: options.crisp } : {}) });
  }

  /** Objects the scene adds to the board container, beside the shard objects (never the baked board). */
  get boardObjects(): Phaser.GameObjects.GameObject[] {
    const spin = this.layer.spinRoot;
    return spin ? [this.layer.boardGraphics, spin] : [this.layer.boardGraphics];
  }

  /** The coins still on the board (the scene reads it for the first-time card and the describe dump). */
  get coins(): LegacyCoinRun['coins'] {
    return this.run.coins;
  }

  get balance(): number {
    return this.run.balance;
  }

  get levelNumber(): number {
    return this.run.levelNumber;
  }

  get persisted(): boolean {
    return this.store?.persisted ?? false;
  }

  /** A new maze is final (after the keys): plan and show its coins. Returns the number of coins on the board. */
  install(maze: CoinPlanMaze, options: CoinInstallOptions): number {
    this.store = createLegacyCoinStoreForScene({
      storage: options.storage ?? null,
      scope: options.scope,
      snapshot: options.account?.snapshot ?? null,
      preview: options.account?.preview ?? true
    });
    this.layer.reset();
    return this.run.install(maze, {
      level: options.level,
      store: this.store,
      ...(options.avoid ? { avoid: options.avoid } : {})
    });
  }

  /** The menu demo, a level end, a lifecycle teardown: no coins on the board; the balance pill stays quiet. */
  clear(): void {
    this.run.clear();
    this.layer.reset();
  }

  /** Reset level: taken coins stay taken (banked on pickup). */
  restart(): void {
    this.run.restart();
    this.layer.reset();
  }

  /** The player landed on `point`. Returns the pickup, or null when no coin was there. */
  arrive(point: { readonly x: number; readonly y: number }, nowMs: number): LegacyCoinPickup | null {
    const pickup = this.run.noteArrival(point);
    if (pickup === null) return null;
    if (this.lastLayout !== null) this.layer.noteCollected(pickup.coin, this.lastLayout, nowMs);
    return pickup;
  }

  /**
   * The Guide's spinning coin: one Image centred on (x, y), `radius` css px, on the same shared frame as the board coins.
   * Returns null when the spin is off or the scene cannot build sprites (the caller keeps its still coin then). The caller owns the
   * Image's life (the scene's UI clear destroys it); the presenter only swaps its frame.
   */
  addGuideSpin(x: number, y: number, radius: number): Phaser.GameObjects.Image | null {
    if (this.icons === null) return null;
    return this.icons.add(x, y, radius, resolveCoinSpinIndex(this.lastNowMs, this.lastReducedMotion));
  }

  /** The Guide icons' frame names (diagnostics, tests). */
  get guideSpinFrames(): string[] {
    return this.icons?.describeFrames() ?? [];
  }

  /** Once per frame. Returns true while something moves (a flight, the +1 or a spinning coin). */
  frame(input: CoinFrameInput): boolean {
    this.lastLayout = input.layout;
    this.lastNowMs = input.nowMs;
    this.lastReducedMotion = input.reducedMotion;
    // The ONE shared frame index of this frame: the board sprites resolve the same value from the same inputs.
    this.icons?.tick(resolveCoinSpinIndex(input.nowMs, input.reducedMotion));
    const coins = this.run.coins;
    this.layer.drawBoard({
      coins,
      version: this.run.version,
      layout: input.layout,
      nowMs: input.nowMs,
      reducedMotion: input.reducedMotion,
      visible: input.playing
    });
    const show = input.playing && (this.run.levelNumber >= COIN_FIRST_LEVEL || this.run.balance > 0);
    this.layer.drawHud({
      balance: this.run.balance,
      show,
      frame: resolveCoinHudFrame(input.header),
      nowMs: input.nowMs,
      reducedMotion: input.reducedMotion,
      visible: input.hudVisible,
      keepClear: input.keepClear,
      toScreen: input.toScreen
    });
    const guideSpinning = (this.icons?.count ?? 0) > 0 && !input.reducedMotion;
    return this.layer.isAnimating(input.playing ? coins.length : 0, input.nowMs, input.reducedMotion) || guideSpinning;
  }

  describe(): {
    spin: boolean;
    level: number;
    coins: number;
    planned: number;
    wanted: number;
    eligible: number;
    balance: number;
    persisted: boolean;
    cells: { x: number; y: number }[];
  } {
    const plan = this.run.planned;
    return {
      spin: this.spin,
      level: this.run.levelNumber,
      coins: this.run.coins.length,
      planned: plan?.coins.length ?? 0,
      wanted: plan?.wanted ?? 0,
      eligible: plan?.eligible ?? 0,
      balance: this.run.balance,
      persisted: this.persisted,
      cells: this.run.coins.map((c) => ({ x: c.x, y: c.y }))
    };
  }

  get lastFrameMs(): number {
    return this.lastNowMs;
  }

  destroy(): void {
    this.run.clear();
    this.icons?.destroy();
    this.layer.destroy();
  }
}
