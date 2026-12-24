/**
 * The HUD arrangement (MAZER-ECON-002, decision 3 "Key counter position", Zac 2026-12-11: the key pill sits RIGHT of the coin
 * pill): where the key counter pill sits and whether the coin pill is on, read by the places that must agree on the HUD
 * footprint:
 *  - shardPlayPresenter.resolveShardHudFrame (where the key pill is drawn),
 *  - hudKeepOutFootprint.resolveHudPixelRects (which board cells the HUD covers, so nothing spawns under it),
 *  - the key placement rules' coarse corner zone (shardPlacementRules, via resolveLegacyShardHudCorner),
 *  - coinSceneLayer (the coin pill reserves a fixed width so the key pill beside it never moves).
 *
 * Shipped: `{ keyPill: 'coin', coins: true }`. Coins are on for everyone, the coin pill covers the leading header slot and the
 * key pill sits in the header row right of it, so the keys' corner zone is the top LEFT. `menu` (the key pill under the trailing
 * Menu button, dbd24fa5, 2026-12-01) is the pre-coin layout; it stays only so tests can pin both footprints.
 */

export type LegacyKeyPillPlacement = 'menu' | 'coin';

export interface LegacyHudArrangement {
  readonly keyPill: LegacyKeyPillPlacement;
  /** The coin pill is on (coins on): it covers the leading header slot, so the footprint includes it. */
  readonly coins: boolean;
}

export const LEGACY_HUD_ARRANGEMENT_DEFAULT: LegacyHudArrangement = Object.freeze({ keyPill: 'coin', coins: true });

let arrangement: LegacyHudArrangement = LEGACY_HUD_ARRANGEMENT_DEFAULT;

/** Tests only. The key pill only moves beside a coin pill that exists: `coin` without coins falls back to `menu`. */
export const setLegacyHudArrangement = (next: LegacyHudArrangement): void => {
  arrangement = Object.freeze({ keyPill: next.coins ? next.keyPill : 'menu', coins: next.coins });
};

export const getLegacyHudArrangement = (): LegacyHudArrangement => arrangement;

/** The corner the keys' coarse HUD zone sits in for `hud` (shipped: left, beside the coin pill). */
export const resolveLegacyShardHudCorner = (hud: LegacyHudArrangement = arrangement): 'left' | 'right' => (
  hud.keyPill === 'coin' ? 'left' : 'right'
);
