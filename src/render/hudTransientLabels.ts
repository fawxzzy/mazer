/**
 * Short-lived HUD labels vs the pills beside them (review HOLD on #823, 2026-12-12: the coin "+1" was drawn where the key pill
 * starts, so every coin pickup on a key level painted over the first key slot).
 *
 * One pure place that lists, for a header layout and a key count, the HUD's standing pills (coin counter, key counter, Menu
 * glyph) and every transient mark painted around them (the coin "+1" over its whole rise, the coin and key arrival rings), so a
 * test can assert that no mark of one pill ever lands on another pill. A new short-lived HUD label belongs in
 * `resolveHudTransientLayout` too, and the collision test then covers it at every phone size.
 *
 * Pure: no Phaser, DOM or clock. Label sizes are estimates (the caption face at 0.56 em per glyph, 1.4 em tall): wider and
 * taller than Phaser measures, so a pass here holds for the real text.
 */
import { LEGACY_HEADER_ICON_GLYPH_SCALE, resolveLegacyHeaderControlFrame } from '../legacy-runtime/legacyHeaderControl';
import { getLegacyHudArrangement, type LegacyHudArrangement } from '../legacy-runtime/legacyHudArrangement';
import { COIN_HUD, estimateCoinPillTextWidth, resolveCoinHudPill, resolveCoinPlusOneRect, coinHudRectsOverlap, type CoinHudRect } from './coinSceneLayer';
import { isTwoRowKeyCounter, resolveWrappedPill } from './keyCounterLook';
import { KEY_FLY } from './keyFlyToHud';
import { SHARD_LOOK } from './shardLook';
import { resolveCoinPillSlot, resolveShardHudFrame, type ShardHeaderInput } from './shardPlayPresenter';
import { resolveShardHudPill, SHARD_HUD } from './shardSceneLayer';

export type HudPillId = 'coin' | 'key' | 'menu';

export interface HudTransientMark {
  readonly name: string;
  /** The pill the mark belongs to: it may sit on its own pill, never on another one. */
  readonly owner: HudPillId;
  readonly rect: CoinHudRect;
}

export interface HudTransientLayout {
  readonly pills: readonly { readonly id: HudPillId; readonly rect: CoinHudRect }[];
  readonly marks: readonly HudTransientMark[];
}

/** The "+1" label size the checks assume (wider and taller than the measured caption text). */
export const estimateCoinPlusOneSize = (): { width: number; height: number } => ({
  width: Math.ceil('+1'.length * COIN_HUD.counter.sizePx * 0.56),
  height: Math.ceil(COIN_HUD.counter.sizePx * 1.4)
});

const ringBox = (cx: number, cy: number, halfWidth: number, halfHeight: number, stroke: number): CoinHudRect => {
  const grow = 1 + KEY_FLY.ringGrow;
  const hw = (halfWidth * grow) + (stroke / 2);
  const hh = (halfHeight * grow) + (stroke / 2);
  return { left: cx - hw, top: cy - hh, width: hw * 2, height: hh * 2 };
};

/** Pure: the HUD pills and every transient mark around them for `header` with `keyCount` keys (0 = no key pill). */
export const resolveHudTransientLayout = (
  header: ShardHeaderInput,
  keyCount: number,
  hud: LegacyHudArrangement = getLegacyHudArrangement()
): HudTransientLayout => {
  const pills: { id: HudPillId; rect: CoinHudRect }[] = [];
  const marks: HudTransientMark[] = [];
  const icon = resolveLegacyHeaderControlFrame({ ...header, placement: 'trailing' });
  const overhang = Math.ceil(icon.height * ((LEGACY_HEADER_ICON_GLYPH_SCALE - 1) / 2));
  pills.push({ id: 'menu', rect: { left: icon.left - overhang, top: icon.top - overhang, width: (icon.right - icon.left) + (overhang * 2), height: (icon.bottom - icon.top) + (overhang * 2) } });
  if (hud.coins) {
    const slot = resolveCoinPillSlot(header);
    const pill = resolveCoinHudPill(slot.frame, estimateCoinPillTextWidth());
    pills.push({ id: 'coin', rect: { left: pill.left, top: pill.top, width: pill.width, height: pill.height } });
    const size = estimateCoinPlusOneSize();
    // The +1 over its whole rise (start and end bound it: the rise is a straight line), and its Reduced Motion spot.
    for (const [name, t, reduced] of [['coin +1 start', 0, false], ['coin +1 end', 1, false], ['coin +1 reduced', 0, true]] as const) {
      marks.push({ name, owner: 'coin', rect: resolveCoinPlusOneRect(pill, t, reduced, size) });
    }
    marks.push({ name: 'coin arrival ring', owner: 'coin', rect: ringBox(pill.iconCx, pill.cy, pill.iconRadius, pill.iconRadius, 1) });
  }
  const frame = keyCount > 0 ? resolveShardHudFrame(header, hud) : null;
  if (frame !== null) {
    const ratio = SHARD_LOOK.gem.halfWidthOfTile / SHARD_LOOK.gem.halfHeightOfTile;
    const textWidth = Math.ceil(`${keyCount}/${keyCount}`.length * SHARD_HUD.counter.sizePx * 0.56);
    if (isTwoRowKeyCounter(keyCount)) {
      const pill = resolveWrappedPill(keyCount, 0, frame, textWidth, ratio);
      pills.push({ id: 'key', rect: { left: pill.left, top: pill.top, width: pill.width, height: pill.height } });
      pill.gems.forEach((gem, i) => {
        marks.push({ name: `key ${i + 1} arrival ring`, owner: 'key', rect: ringBox(gem.cx, gem.cy, pill.gemHalfWidth, pill.gemHalfHeight, KEY_FLY.ringStrokeCss) });
      });
    } else {
      const pill = resolveShardHudPill({ pips: Array.from({ length: keyCount }, () => false), label: `0/${keyCount}` }, frame, textWidth);
      pills.push({ id: 'key', rect: { left: pill.left, top: pill.top, width: pill.width, height: pill.height } });
      pill.gems.forEach((gem, i) => {
        marks.push({ name: `key ${i + 1} arrival ring`, owner: 'key', rect: ringBox(gem.cx, pill.cy, pill.gemHalfWidth, pill.gemHalfHeight, KEY_FLY.ringStrokeCss) });
      });
    }
  }
  return { pills, marks };
};

/** Pure: every "mark on someone else's pill" in `layout`, as `<mark> on <pill>` (empty = clean). */
export const findHudTransientCollisions = (layout: HudTransientLayout): string[] => {
  const hits: string[] = [];
  for (const mark of layout.marks) {
    for (const pill of layout.pills) {
      if (pill.id !== mark.owner && coinHudRectsOverlap(mark.rect, pill.rect)) hits.push(`${mark.name} on ${pill.id}`);
    }
  }
  return hits;
};
