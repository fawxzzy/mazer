/**
 * Coin pickups, Phaser layer (MAZER-ECON-002, coin slice).
 *
 *  - Board (`boardGraphics`, a child of the board zoom container under the crisp cast, like shardSceneLayer.boardGraphics):
 *    the coins still on the floor. NEVER on the baked board and it never asks for the dynamic board or the trail to rebuild.
 *    The coins turn as sprites on ONE shared frame index (coinSpinSprites.ts); this Graphics stays empty then. With `coinSpin=off`
 *    it draws still face-on coins and repaints only on a change (a pickup, a new level, a resize).
 *  - HUD: a counter pill in the free LEADING header slot (the key counter owns the slot under the trailing Menu button):
 *    a small coin and the balance. It steps back while the player or the star sits under it, hides behind a menu, a pause or
 *    the Guide, and pops +1 UNDER the pill on a pickup (the header row right of it is the key pill's: resolveCoinPlusOneRect). A taken coin flies to the pill (keyFlyToHud.ts, the key pickup's path, scaled to a
 *    coin) and the count rises when it lands. Reduced Motion: no flight, the count changes at once.
 *
 * Whole-pixel rules (pixelAlignment.ts) live in coinLook.ts (centre and radius are rounded). Colours come from the theme tokens.
 */
import type Phaser from 'phaser';
import { centerOfCell } from './boardTileBake';
import { COIN_ACCENT, COIN_FRAME_PLAIN, drawCoin, resolveCoinFrame, resolveCoinGeometry, resolveCoinPhaseOffset, type CoinGeometry } from './coinLook';
import {
  KEY_FLY,
  KEY_FLY_LIFE_MS,
  createKeyFlyState,
  resolveKeyFlyArrival,
  resolveKeyFlyInto,
  type KeyFlyPoint
} from './keyFlyToHud';
import { createCoinSpinSprites, type CoinSpinSprites } from './coinSpinSprites';
import { MOTION_DURATION_MS, MOTION_REDUCED_MS } from './motionScale';
import { getTypeScaleStep, resolveTypeFaceStack } from './typeScale';
import { designTokens, phaserMaterialAliases } from '../theme/tokens';
import { getLegacyHudArrangement } from '../legacy-runtime/legacyHudArrangement';
import { getLegacyHudStyle } from '../legacy-runtime/legacyHudStyle';
import type { LegacyCoinCell } from '../legacy-runtime/legacyCoinPlan';
import type { ShardBoardLayout } from './shardSceneLayer';
import type { ShardPoint } from './shardLook';

const COLOR = phaserMaterialAliases;
const CSS = designTokens.color;
const SPACE = designTokens.spacingPx;
const HAIRLINE = designTokens.strokePx.hairline;

export const COIN_HUD = Object.freeze({
  /** Same height and see-through body as the key counter pill (SHARD_HUD), so the two read as one family. */
  height: 22,
  padX: SPACE[1]!,
  gap: SPACE[0]!,
  iconRadius: 7,
  counter: getTypeScaleStep('caption'),
  bodyAlpha: 0.7,
  occludedAlpha: 0.38,
  clearMarginPx: SPACE[1]!,
  /** The "+1" rises this far (from below, toward the pill) and fades over MOTION_DURATION_MS.reveal. */
  plusRisePx: 8,
  /** The smallest gap between the pill's bottom edge and the "+1" (reached at the end of its rise). */
  plusGapPx: SPACE[0]!,
  plusMs: MOTION_DURATION_MS.reveal
});

/** The leading header control's frame (resolveLegacyHeaderControlFrame placement 'leading'), screen px. */
export interface CoinHudFrame {
  readonly left: number;
  readonly top: number;
  readonly size: number;
}

export interface CoinHudPillLayout {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly cy: number;
  readonly radius: number;
  readonly iconCx: number;
  readonly iconRadius: number;
  readonly textX: number;
}

/** Digits the coin pill reserves when the key pill sits beside it (keyPill 'coin', the shipped arrangement), so the key pill never moves as the balance grows to 999. */
export const COIN_PILL_RESERVED_DIGITS = 3;
/** Average glyph width share of the caption face (hudKeepOutFootprint uses the same 0.56 for the key counter). */
const COIN_PILL_GLYPH_SHARE = 0.56;

/** The coin counter text width the fixed slot reserves (keyPill=coin). */
export const estimateCoinPillTextWidth = (): number => Math.ceil(COIN_PILL_RESERVED_DIGITS * COIN_HUD.counter.sizePx * COIN_PILL_GLYPH_SHARE);

/**
 * How far the count may run into the pill's right padding before it is drawn smaller (half the padding). Measured 2026-12-12 in
 * headless Chrome and WebKit, caption face at 12 px: "999" 22.1 px, "1.0k" 22.7, "9.9k" 24.6, "999k" 28.8 against the 21 px
 * slot. So every count up to 9.9k draws full size inside the fixed pill, and only "10k" and wider is scaled down.
 */
export const COIN_PILL_TEXT_SLACK_PX = Math.floor(COIN_HUD.padX / 2);

/** The widest the count may draw at full size inside the fixed pill. */
export const resolveCoinPillTextRoom = (): number => estimateCoinPillTextWidth() + COIN_PILL_TEXT_SLACK_PX;

/** Pure: the counter pill's layout for a count label `textWidth` px wide. Left-aligned at the frame, centred on its slot. */
export const resolveCoinHudPill = (frame: CoinHudFrame, textWidth: number): CoinHudPillLayout => {
  const height = Math.min(COIN_HUD.height, Math.max(0, Math.round(frame.size)));
  const iconRadius = Math.max(2, Math.min(COIN_HUD.iconRadius, Math.floor((height / 2) - 3)));
  const text = Math.ceil(Math.max(0, textWidth));
  const width = COIN_HUD.padX + (iconRadius * 2) + COIN_HUD.gap + text + COIN_HUD.padX;
  const left = Math.round(frame.left);
  const top = Math.round(frame.top + ((frame.size - height) / 2));
  return {
    left,
    top,
    width,
    height,
    cy: top + (height / 2),
    radius: height / 2,
    iconCx: left + COIN_HUD.padX + iconRadius,
    iconRadius,
    textX: left + COIN_HUD.padX + (iconRadius * 2) + COIN_HUD.gap
  };
};

/**
 * The count as shown: whole numbers to 999 (what the pill's fixed slot reserves), then compact and rounded DOWN so it never
 * claims a coin the player does not have: "1.0k".."9.9k", "10k".."999k", then "1.0M".."9.9M", "10M" and up.
 */
export const formatCoinCount = (balance: number): string => {
  const n = Math.max(0, Math.floor(Number.isFinite(balance) ? balance : 0));
  if (n < 1000) return String(n);
  const compact = (value: number, unit: string): string => (
    value < 10 ? `${(Math.floor(value * 10) / 10).toFixed(1)}${unit}` : `${Math.floor(value)}${unit}`
  );
  return n < 1_000_000 ? compact(n / 1000, 'k') : compact(n / 1_000_000, 'M');
};

/**
 * Pure: the scale the count text is drawn at so it never grows past the pill's fixed slot (keyPill 'coin'): 1 while the
 * measured label fits `roomWidth` (resolveCoinPillTextRoom: every count up to "9.9k" in the shipped face), below 1 only for a
 * wider label ("10k", "999k"), so the pill and the key pill beside it never move.
 */
export const resolveCoinCountScale = (measuredWidth: number, roomWidth: number): number => (
  measuredWidth > roomWidth && roomWidth > 0 ? roomWidth / measuredWidth : 1
);

/** A screen rectangle, CSS px. */
export interface CoinHudRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Pure: where the "+1" sits at progress `t` (0..1) of its pop. It hangs UNDER the coin pill, left-aligned with the count, and
 * rises toward the pill without ever touching it: the header row beside the pill belongs to the key pill (keyPill 'coin',
 * resolveShardHudFrame), so the old spot right of the pill painted over the first key slot on every key level (review HOLD on
 * #823, 2026-12-12). `label` is the measured "+1" size. Reduced Motion: no rise, it sits at the resting spot.
 */
export const resolveCoinPlusOneRect = (
  pill: CoinHudPillLayout,
  t: number,
  reducedMotion: boolean,
  label: { readonly width: number; readonly height: number }
): CoinHudRect & { readonly cy: number } => {
  const progress = Math.max(0, Math.min(1, t));
  const below = reducedMotion ? 0 : Math.round(COIN_HUD.plusRisePx * (1 - progress));
  const height = Math.ceil(Math.max(0, label.height));
  const top = pill.top + pill.height + COIN_HUD.plusGapPx + below;
  const left = Math.round(pill.textX);
  return { left, top, width: Math.ceil(Math.max(0, label.width)), height, cy: top + (height / 2) };
};

/** Pure: true when two rectangles share any area (touching edges do not count). */
export const coinHudRectsOverlap = (a: CoinHudRect, b: CoinHudRect): boolean => (
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height
);

/** Pure: the chip's alpha. Steps back when any kept-clear screen point sits on (or next to) the pill. */
export const resolveCoinHudAlpha = (
  rect: { readonly left: number; readonly top: number; readonly width: number; readonly height: number },
  keepClear: readonly ShardPoint[]
): number => {
  const m = COIN_HUD.clearMarginPx;
  const hit = keepClear.some((p) => p.x >= rect.left - m && p.x <= rect.left + rect.width + m && p.y >= rect.top - m && p.y <= rect.top + rect.height + m);
  return hit ? COIN_HUD.occludedAlpha : 1;
};

interface CoinFlight {
  /** Board-container coordinates of the coin it left, and its radius there. */
  readonly bx: number;
  readonly by: number;
  readonly radius: number;
  readonly offset: number;
  readonly atMs: number;
}

export interface CoinBoardInput {
  readonly coins: readonly LegacyCoinCell[];
  readonly version: number;
  readonly layout: ShardBoardLayout;
  readonly nowMs: number;
  readonly reducedMotion: boolean;
  /** False behind the menu demo, the pause sheet, a lifecycle lock. */
  readonly visible: boolean;
}

export interface CoinHudInput {
  readonly balance: number;
  /** False when the pill has nothing to say yet (level 1, no coins ever taken). */
  readonly show: boolean;
  readonly frame: CoinHudFrame | null;
  readonly nowMs: number;
  readonly reducedMotion: boolean;
  /** False while an overlay, the Menu dropdown or the pause sheet owns the screen. */
  readonly visible: boolean;
  readonly keepClear: readonly ShardPoint[];
  readonly toScreen: (p: ShardPoint) => ShardPoint;
}

export interface CoinSceneLayerOptions {
  readonly depth: number;
  /** False (the `coinSpin=off` diagnostic switch) draws each coin still and face-on with the per-coin Graphics path. Default true. */
  readonly spin?: boolean;
  readonly crisp?: (text: Phaser.GameObjects.Text) => void;
}

export class CoinSceneLayer {
  readonly boardGraphics: Phaser.GameObjects.Graphics;
  private readonly hudGraphics: Phaser.GameObjects.Graphics;
  private readonly flyGraphics: Phaser.GameObjects.Graphics;
  private readonly counterText: Phaser.GameObjects.Text;
  private readonly plusText: Phaser.GameObjects.Text;
  private flights: CoinFlight[] = [];
  private lastPickupMs: number | null = null;
  private lastBoardKey = '';
  private hudBottomPx: number | null = null;
  private readonly flyState = createKeyFlyState();
  /** The shared-phase sprite path (spin on + a real Phaser scene); null = the still Graphics path. */
  private readonly spinSprites: CoinSpinSprites | null;

  constructor(scene: Phaser.Scene, options: CoinSceneLayerOptions) {
    this.boardGraphics = scene.add.graphics();
    this.spinSprites = options.spin === false ? null : createCoinSpinSprites(scene, 'coin-spin');
    this.hudGraphics = scene.add.graphics().setDepth(options.depth).setScrollFactor(0);
    this.flyGraphics = scene.add.graphics().setDepth(options.depth + 2).setScrollFactor(0);
    const style = {
      fontFamily: resolveTypeFaceStack(COIN_HUD.counter.face),
      fontSize: `${COIN_HUD.counter.sizePx}px`,
      fontStyle: String(COIN_HUD.counter.weight)
    };
    this.counterText = scene.add.text(0, 0, '', { ...style, color: CSS['text.primary'] })
      .setOrigin(0, 0.5).setDepth(options.depth + 1).setScrollFactor(0).setVisible(false);
    this.plusText = scene.add.text(0, 0, '+1', { ...style, color: CSS['semantic.reward'] })
      .setOrigin(0, 0.5).setDepth(options.depth + 3).setScrollFactor(0).setVisible(false);
    options.crisp?.(this.counterText);
    options.crisp?.(this.plusText);
  }

  /** A new maze or a Reset: no flights, no pop. The board redraws on the next frame. */
  reset(): void {
    this.flights = [];
    this.lastPickupMs = null;
    this.lastBoardKey = '';
  }

  /** The coin on `coin` was taken at `nowMs`: it flies to the pill (or just counts, under Reduced Motion). */
  noteCollected(coin: { readonly x: number; readonly y: number; readonly index: number }, layout: ShardBoardLayout, nowMs: number): void {
    const [bx, by] = centerOfCell({ x: coin.x, y: coin.y }, layout.tileSize, layout.backingScale, layout.originX, layout.originY);
    this.lastPickupMs = nowMs;
    this.flights.push({ bx, by, radius: resolveCoinGeometry(bx, by, layout.tileSize, 1).radius, offset: resolveCoinPhaseOffset(coin.index), atMs: nowMs });
    if (this.flights.length > KEY_FLY.maxFlights) this.flights.shift();
    this.lastBoardKey = '';
  }

  /** The sprite layer's root (added to the board container beside boardGraphics), or null when the Graphics path runs. */
  get spinRoot(): Phaser.GameObjects.Container | null {
    return this.spinSprites?.root ?? null;
  }

  /** The sprite layer's counters (diagnostics, tests), or null. */
  get spinStats(): CoinSpinSprites['stats'] | null {
    return this.spinSprites?.stats ?? null;
  }

  /** The texture-frame names of the visible coin sprites (every one should match: one shared frame), or []. */
  get spinFrames(): string[] {
    return this.spinSprites?.describeFrames() ?? [];
  }

  private get usesSpin(): boolean {
    return this.spinSprites !== null;
  }

  get hudBottom(): number | null {
    return this.hudBottomPx;
  }

  /** True while a flight or the +1 runs, or the board coins turn (spin on, no Reduced Motion): the scene keeps frames coming. */
  isAnimating(coinsOnBoard: number, nowMs: number, reducedMotion: boolean): boolean {
    if (this.lastPickupMs !== null && nowMs - this.lastPickupMs < Math.max(KEY_FLY_LIFE_MS, COIN_HUD.plusMs)) return true;
    return coinsOnBoard > 0 && this.usesSpin && !reducedMotion;
  }

  drawBoard(input: CoinBoardInput): void {
    const g = this.boardGraphics;
    const { layout, coins } = input;
    if (this.usesSpin) {
      // The shared-phase path: sprites, one frame index for every coin. The Graphics stays empty.
      if (this.lastBoardKey !== 'spin') {
        g.clear();
        g.setVisible(false);
        this.lastBoardKey = 'spin';
      }
      this.spinSprites!.draw(input);
      return;
    }
    if (!input.visible || coins.length === 0 || layout.alpha <= 0 || layout.tileSize <= 0) {
      if (this.lastBoardKey !== 'off') {
        g.clear();
        g.setVisible(false);
        this.lastBoardKey = 'off';
      }
      return;
    }
    // The still path (`coinSpin=off`, or a scene with no sprite support): face-on coins, repainted only when something changes.
    const key = `${input.version}|${layout.originX},${layout.originY},${layout.tileSize},${layout.backingScale}|${layout.alpha.toFixed(2)}|${input.reducedMotion ? 1 : 0}`;
    const stale = key !== this.lastBoardKey;
    if (!stale) return;
    this.lastBoardKey = key;
    g.clear();
    g.setVisible(true);
    const fade = Math.min(1, layout.alpha);
    for (const coin of coins) {
      const [cx, cy] = centerOfCell({ x: coin.x, y: coin.y }, layout.tileSize, layout.backingScale, layout.originX, layout.originY);
      const own = layout.iconAlpha ? layout.iconAlpha(coin.x, coin.y) : 1;
      drawCoin(g, resolveCoinGeometry(cx, cy, layout.tileSize, 1), COIN_FRAME_PLAIN, fade * own);
    }
  }

  drawHud(input: CoinHudInput): void {
    const g = this.hudGraphics;
    g.clear();
    this.flyGraphics.clear();
    this.hudBottomPx = null;
    this.counterText.setVisible(false);
    this.plusText.setVisible(false);
    this.flights = this.flights.filter((f) => input.nowMs - f.atMs < KEY_FLY_LIFE_MS);
    if (!input.visible || !input.show || input.frame === null) return;
    // Coins still in the air are not counted yet: the number rises when the coin lands.
    let inAir = 0;
    for (const f of this.flights) {
      if (!input.reducedMotion && input.nowMs - f.atMs < KEY_FLY.durationMs) inAir += 1;
    }
    const shown = Math.max(0, input.balance - inAir);
    this.counterText.setText(formatCoinCount(shown));
    // keyPill 'coin' (shipped): the pill keeps its fixed slot so the key pill beside it (resolveShardHudFrame) never overlaps it;
    // a label wider than the slot ("1.0k") is drawn smaller instead of widening the pill.
    const fixed = getLegacyHudArrangement().keyPill === 'coin';
    const reserved = estimateCoinPillTextWidth();
    const textScale = fixed ? resolveCoinCountScale(this.counterText.width, resolveCoinPillTextRoom()) : 1;
    this.counterText.setScale(textScale);
    const pill = resolveCoinHudPill(input.frame, fixed ? reserved : this.counterText.width);
    if (pill.height <= 0) return;
    this.hudBottomPx = pill.top + pill.height;
    let alpha = resolveCoinHudAlpha(pill, input.keepClear);
    if (inAir > 0) alpha = Math.max(alpha, KEY_FLY.hudMinAlpha);
    g.setAlpha(alpha);
    // Borderless (Zac's pick R15 = B, legacyHudStyle.ts): the coin and the count float, no box and no border. `?lab=hudclassic` brings it back.
    if (!getLegacyHudStyle().borderless) {
      g.fillStyle(COLOR['bg.panel'], COIN_HUD.bodyAlpha);
      g.fillRoundedRect(pill.left, pill.top, pill.width, pill.height, pill.radius);
      g.lineStyle(HAIRLINE, COLOR['line.normal'], 1);
      g.strokeRoundedRect(pill.left + 0.5, pill.top + 0.5, pill.width - 1, pill.height - 1, pill.radius - 0.5);
    }
    // Landing pop: the icon swells and a soft ring grows out (the key slot's arrival, in coin gold).
    let popScale = 1;
    let ring: { scale: number; alpha: number } | null = null;
    for (const f of this.flights) {
      const since = input.nowMs - f.atMs - KEY_FLY.durationMs;
      const arrival = resolveKeyFlyArrival(since, input.reducedMotion);
      if (arrival !== null) {
        popScale = Math.max(popScale, arrival.slotScale);
        if (arrival.ringAlpha > 0 && (ring === null || arrival.ringAlpha > ring.alpha)) ring = { scale: arrival.ringScale, alpha: arrival.ringAlpha };
      }
    }
    const iconGeo: CoinGeometry = { cx: Math.round(pill.iconCx), cy: Math.round(pill.cy), radius: Math.max(2, Math.round(pill.iconRadius * popScale)) };
    drawCoin(g, iconGeo, resolveCoinFrame(input.nowMs, 0, input.reducedMotion), 1);
    if (ring !== null) {
      g.lineStyle(1, COIN_ACCENT, ring.alpha);
      g.strokeCircle(iconGeo.cx, iconGeo.cy, Math.round(pill.iconRadius * ring.scale));
    }
    this.counterText.setAlpha(alpha).setPosition(Math.round(pill.textX), Math.round(pill.cy)).setVisible(true);
    this.drawFlights(input, pill);
    this.drawPlusOne(input, pill, alpha);
  }

  private drawFlights(input: CoinHudInput, pill: CoinHudPillLayout): void {
    if (input.reducedMotion || this.flights.length === 0) return;
    const g = this.flyGraphics;
    const a = input.toScreen({ x: 0, y: 0 });
    const b = input.toScreen({ x: 1, y: 0 });
    const scale = Math.max(0.01, Math.hypot(b.x - a.x, b.y - a.y));
    const end: KeyFlyPoint = { x: pill.iconCx, y: pill.cy, halfHeight: pill.iconRadius };
    for (const f of this.flights) {
      const elapsed = input.nowMs - f.atMs;
      if (elapsed >= KEY_FLY.durationMs) continue;
      const s = input.toScreen({ x: f.bx, y: f.by });
      const state = resolveKeyFlyInto(this.flyState, { x: s.x, y: s.y, halfHeight: f.radius * scale }, end, elapsed, false);
      for (let i = 0; i < state.tailCount; i += 1) {
        const ghost = state.tail[i]!;
        drawCoin(g, { cx: Math.round(ghost.x), cy: Math.round(ghost.y), radius: Math.max(2, Math.round(ghost.halfHeight)) }, resolveCoinFrame(input.nowMs, f.offset, false), ghost.alpha);
      }
      drawCoin(g, { cx: Math.round(state.x), cy: Math.round(state.y), radius: Math.max(2, Math.round(state.halfHeight)) }, resolveCoinFrame(input.nowMs, f.offset, false), state.alpha);
    }
    g.setVisible(true);
  }

  private drawPlusOne(input: CoinHudInput, pill: CoinHudPillLayout, alpha: number): void {
    if (this.lastPickupMs === null) return;
    // The +1 starts when the coin lands (at once under Reduced Motion).
    const start = this.lastPickupMs + (input.reducedMotion ? 0 : KEY_FLY.durationMs);
    const t = (input.nowMs - start) / (input.reducedMotion ? MOTION_REDUCED_MS.crossfade * 4 : COIN_HUD.plusMs);
    if (t < 0 || t >= 1) return;
    const fade = t < 0.2 ? t / 0.2 : 1 - ((t - 0.2) / 0.8);
    const spot = resolveCoinPlusOneRect(pill, t, input.reducedMotion, { width: this.plusText.width, height: this.plusText.height });
    this.plusText
      .setAlpha(Math.max(0, Math.min(1, fade)) * alpha)
      .setPosition(spot.left, Math.round(spot.cy))
      .setVisible(true);
  }

  setHudHidden(): void {
    this.hudGraphics.clear();
    this.flyGraphics.clear();
    this.counterText.setVisible(false);
    this.plusText.setVisible(false);
    this.hudBottomPx = null;
  }

  destroy(): void {
    this.spinSprites?.destroy();
    this.boardGraphics.destroy();
    this.hudGraphics.destroy();
    this.flyGraphics.destroy();
    this.counterText.destroy();
    this.plusText.destroy();
  }
}
