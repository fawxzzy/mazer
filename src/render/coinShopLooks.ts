/**
 * Coin shop looks (coinshop-20270101): the colour each built shop item stands for, and the ONE function that puts the
 * equipped looks on screen. Only the shop hook calls `applyCoinShopLooks`, and only while the shop flag is on, so with the
 * flag off nothing here runs and the game is main.
 *
 *  - accent        sets the design token's CSS variable `--mazer-token-color-semantic-info` on the root element (inline
 *                  style, so it wins over src/theme/tokens.css); the default (Teal) removes it again. DOM surfaces that
 *                  read the token follow at once; canvas surfaces follow through the live accent seam (src/theme/liveAccent.ts).
 *  - player-colour calls `setPlayerColour` (src/render/playerColour.ts), which recolours the player, the trail, the edge
 *                  lasers and the edge star fills together; the default (Rainbow) passes null = the shifting rainbow.
 *
 * Colours are defined here (this file is on the off-theme ratchet's allowlist, like the colour-blind palettes).
 */
import { setLiveAccent } from '../theme/liveAccent';
import { setPlayerColour } from './playerColour';

export const COIN_SHOP_ACCENT_CSS_VARIABLE = '--mazer-token-color-semantic-info';

/** Accent item id -> CSS hex. Teal is the token's own value (#6BE8E1): equipping it removes the override. */
export const COIN_SHOP_ACCENT_COLOURS: Readonly<Record<string, string>> = Object.freeze({
  'accent.ember': '#FF8A4C',
  'accent.gold': '#F4C84A',
  'accent.mint': '#C3F4B9',
  'accent.rose': '#FF8FB8',
  'accent.teal': '#6BE8E1',
  'accent.violet': '#AF79FF'
});

/** Player colour item id -> 0xRRGGBB, or null for the shifting rainbow (the default). */
export const COIN_SHOP_PLAYER_COLOURS: Readonly<Record<string, number | null>> = Object.freeze({
  'player-colour.ember': 0xFF7A3D,
  'player-colour.gold': 0xFFD34D,
  'player-colour.ice': 0x8FE3FF,
  'player-colour.rainbow': null,
  'player-colour.violet': 0xB58CFF,
  'player-colour.white': 0xF4F8FF
});

export const COIN_SHOP_DEFAULT_ACCENT_ID = 'accent.teal';
export const COIN_SHOP_DEFAULT_PLAYER_COLOUR_ID = 'player-colour.rainbow';

/** CSS swatch for an item (the sheet's tiles). Rainbow has no single colour: null. */
export const resolveCoinShopSwatch = (itemId: string): string | null => {
  if (itemId in COIN_SHOP_ACCENT_COLOURS) return COIN_SHOP_ACCENT_COLOURS[itemId] ?? null;
  const colour = COIN_SHOP_PLAYER_COLOURS[itemId];
  return typeof colour === 'number' ? `#${colour.toString(16).padStart(6, '0').toUpperCase()}` : null;
};

interface LooksRootLike {
  readonly documentElement?: { readonly style?: { setProperty(name: string, value: string): void; removeProperty(name: string): string } | null } | null;
}

export interface CoinShopEquippedLooks {
  readonly accent: string | null;
  readonly playerColour: string | null;
}

/** Puts the looks on screen. Unknown ids read as the defaults. Never throws. */
export const applyCoinShopLooks = (looks: CoinShopEquippedLooks, doc?: LooksRootLike | null): void => {
  const accent = looks.accent !== null && looks.accent !== COIN_SHOP_DEFAULT_ACCENT_ID ? COIN_SHOP_ACCENT_COLOURS[looks.accent] : undefined;
  try {
    const target = doc ?? (typeof document === 'undefined' ? null : document);
    const style = target?.documentElement?.style;
    if (style) {
      if (accent) style.setProperty(COIN_SHOP_ACCENT_CSS_VARIABLE, accent);
      else style.removeProperty(COIN_SHOP_ACCENT_CSS_VARIABLE);
    }
  } catch {
    // A locked-down document keeps the default accent.
  }
  // Canvas: the seam remaps the token's teal at draw time (null = default = no remap, so the default look is unchanged).
  setLiveAccent(accent ? parseInt(accent.slice(1), 16) : null);
  const colour = looks.playerColour === null ? null : COIN_SHOP_PLAYER_COLOURS[looks.playerColour];
  setPlayerColour(typeof colour === 'number' ? colour : null);
};

/** Back to the defaults (the hook's destroy). */
export const resetCoinShopLooks = (doc?: LooksRootLike | null): void => applyCoinShopLooks({ accent: null, playerColour: null }, doc);
