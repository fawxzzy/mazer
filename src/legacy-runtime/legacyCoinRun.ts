/**
 * Coin pickups (MAZER-ECON-002, coin slice): the live state of one level's coins.
 *
 * The scene installs it after the maze (and the keys) are final, calls `noteArrival` for every cell the player lands on (the
 * same one-cell-step hook the shards use), and reads `coins` / `version` to draw. Pure: no Phaser, DOM or clock.
 *
 * Farm guard. How maze seeds work on replay: Reset level (pause) and a reload keep the SAME maze and seed (saved scoped attempt
 * seed); finishing a level gives the next attempt a fresh salted seed; a rotation or aspect change can build a NEW maze at the
 * same level. So (seed, cell) ids alone are farmable by rotating the phone. This run therefore applies two rules together:
 *  1. a coin banks once by its event id (`L<level>:<seed>:<cell>`), banked immediately on pickup, so Reset level never brings a
 *     taken coin back; and
 *  2. a level never pays more coins than its plan holds: coins drawn = min(unbanked planned coins, plan size - coins already
 *     banked on that level). A re-seeded maze at the same level shows only what is left of the quota.
 * A replayed level after the quota is spent shows no coins; the next, higher level pays again.
 */
import { planLegacyCoins, type CoinPlanMaze, type LegacyCoinCell, type LegacyCoinPlan } from './legacyCoinPlan';
import type { LegacyCoinStore } from './legacyCoinStore';

export interface LegacyCoinInstallOptions {
  readonly level: number;
  /** Cells that already hold something (the keys). */
  readonly avoid?: readonly { readonly x: number; readonly y: number }[];
  readonly store: LegacyCoinStore;
}

export interface LegacyCoinPickup {
  readonly coin: LegacyCoinCell;
  /** Coins banked on this level after the pickup. */
  readonly levelTotal: number;
  /** The balance after the pickup. */
  readonly balance: number;
  /** False when the store refused (already banked or over quota); nothing was granted. */
  readonly banked: boolean;
}

export class LegacyCoinRun {
  private store: LegacyCoinStore | null = null;
  private plan: LegacyCoinPlan | null = null;
  private visible: LegacyCoinCell[] = [];
  private width = 0;
  private level = 0;
  private changes = 0;

  /** Bumps on every install, clear and pickup, so a view redraws only when something changed. */
  get version(): number {
    return this.changes;
  }

  /** The coins still on the board. */
  get coins(): readonly LegacyCoinCell[] {
    return this.visible;
  }

  get planned(): LegacyCoinPlan | null {
    return this.plan;
  }

  get balance(): number {
    return this.store?.balance() ?? 0;
  }

  get levelNumber(): number {
    return this.level;
  }

  install(maze: CoinPlanMaze, options: LegacyCoinInstallOptions): number {
    this.store = options.store;
    this.level = Math.floor(options.level);
    this.width = maze.width;
    try {
      this.plan = planLegacyCoins(maze, { level: options.level, ...(options.avoid ? { avoid: options.avoid } : {}) });
    } catch {
      // Fail open: a level whose coin plan throws ships without coins.
      this.plan = null;
    }
    this.visible = this.resolveVisible();
    this.changes += 1;
    return this.visible.length;
  }

  clear(): void {
    if (this.visible.length === 0 && this.plan === null) return;
    this.plan = null;
    this.visible = [];
    this.changes += 1;
  }

  /** A new attempt at the same maze (pause > Reset level): taken coins stay taken (they were banked on pickup). */
  restart(): void {
    const next = this.resolveVisible();
    if (next.length === this.visible.length) return;
    this.visible = next;
    this.changes += 1;
  }

  /** Call after the player lands on `point`. Takes the coin on that cell, if one is there. */
  noteArrival(point: { readonly x: number; readonly y: number }): LegacyCoinPickup | null {
    if (this.store === null || this.visible.length === 0) return null;
    const cell = (point.y * this.width) + point.x;
    const at = this.visible.findIndex((coin) => coin.index === cell);
    if (at < 0) return null;
    const coin = this.visible[at]!;
    const banked = this.store.bank(coin.id, this.level, 1);
    this.visible = this.visible.filter((_, i) => i !== at);
    this.changes += 1;
    return { coin, levelTotal: this.store.levelCount(this.level), balance: this.store.balance(), banked };
  }

  private resolveVisible(): LegacyCoinCell[] {
    if (this.store === null || this.plan === null) return [];
    const store = this.store;
    const quota = Math.max(0, this.plan.coins.length - store.levelCount(this.level));
    return this.plan.coins.filter((coin) => !store.isBanked(coin.id)).slice(0, quota);
  }
}

export const createLegacyCoinRun = (): LegacyCoinRun => new LegacyCoinRun();
