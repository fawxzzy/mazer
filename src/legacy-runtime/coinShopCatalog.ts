/**
 * Coin shop catalog (coinshop-20270101): the shop's items as a cosmetic catalog (src/domain/cosmetics, the existing model,
 * validated by validateCosmeticCatalog), plus the price tables and the categories that are planned but NOT built.
 *
 * Built (draw code reads them today, one seam each):
 *   accent        the app's teal accent, the design token `semantic.info` (#6BE8E1). Applied as the CSS variable
 *                 --mazer-token-color-semantic-info on the root (coinShopLooks.ts), so every DOM surface that reads the
 *                 token follows. Canvas surfaces copy the token at import time and do NOT follow yet (docs/architecture/
 *                 MAZER-COIN-SHOP.md, inventory).
 *   player-colour the player's colour, which is also the trail, the edge lasers and the colour inside the edge stars
 *                 (src/render/playerColour.ts `setPlayerColour`, the seam built for this). Default = the shifting rainbow.
 *
 * Planned, NOT built (listed so the shop and the options page can show them as "Soon"; no item can be bought):
 *   player shape, trail style, start, end, coins, switch tiles, maze tiles, background, lasers, edge stars, keys, and
 *   the extra ideas (level-clear burst, menu title glow).
 *
 * Prices: the catalog names a tier; the coin amount comes from the price table the flag picks (?shopPrices). Evidence for
 * the amounts (coin curve round(1 + 0.42 * sqrt(level - 2)) from level 2, legacyCoinPlan.ts; Daily +10 a day plus a streak
 * step): a player has about 22 coins by level 13 (the median), 72 by 30, 185 by 60, 374 by 100, 985 by 200.
 *
 * Pure data: no Phaser, no DOM, no storage.
 */
import type { CosmeticCatalog, CosmeticItem, CosmeticShopPriceTier } from '../domain/cosmetics/cosmeticCatalog';
import type { CoinShopPriceTable } from './coinShopFlag';

export const COIN_SHOP_CATALOG_ID = 'mazer-coin-shop-v1';

export const COIN_SHOP_PRICE_TABLES: Readonly<Record<CoinShopPriceTable, Readonly<Record<CosmeticShopPriceTier, number>>>> = Object.freeze({
  low: Object.freeze({ common: 25, epic: 150, rare: 60 }),
  mid: Object.freeze({ common: 40, epic: 250, rare: 100 }),
  high: Object.freeze({ common: 75, epic: 500, rare: 200 })
});

export type CoinShopBuiltSlotId = 'accent' | 'player-colour';

export interface CoinShopCategory {
  readonly id: string;
  readonly label: string;
  /** One line shown under the heading, in the game's voice. */
  readonly blurb: string;
  readonly built: boolean;
  /** Design ideas for a planned category (shown as "Soon" chips; nothing to buy). */
  readonly ideas?: readonly string[];
}

export const COIN_SHOP_CATEGORIES: readonly CoinShopCategory[] = Object.freeze([
  { blurb: 'Recolour the glow that runs through every menu.', built: true, id: 'accent', label: 'Accent' },
  { blurb: 'One colour for your Spark, its trail, the lasers and the edge stars.', built: true, id: 'player-colour', label: 'Player colour' },
  { blurb: 'A new shape for your Spark.', built: false, id: 'player', ideas: ['Chip', 'Comet', 'Prism'], label: 'Player' },
  { blurb: 'How the trail sparkles behind you.', built: false, id: 'trail', ideas: ['Glow tube', 'Embers', 'Pixel dust'], label: 'Trail' },
  { blurb: 'The tile you start on.', built: false, id: 'start', ideas: ['Portal', 'Launch pad'], label: 'Start' },
  { blurb: 'The star you race to.', built: false, id: 'end', ideas: ['Nova', 'Crown', 'Gem'], label: 'End' },
  { blurb: 'The coins on the board.', built: false, id: 'coin', ideas: ['Gem', 'Ring', 'Hex'], label: 'Coins' },
  { blurb: 'Switch tiles and their sockets.', built: false, id: 'switch-tile', ideas: ['Lever', 'Rune'], label: 'Switch tiles' },
  { blurb: 'The maze floor and walls.', built: false, id: 'maze-tile', ideas: ['Glass', 'Circuit', 'Stone'], label: 'Maze tiles' },
  { blurb: 'The space behind the board.', built: false, id: 'background', ideas: ['Nebula', 'Grid', 'Aurora'], label: 'Background' },
  { blurb: 'The edge lasers.', built: false, id: 'laser', ideas: ['Double beam', 'Pulse'], label: 'Lasers' },
  { blurb: 'The stars on the screen edge.', built: false, id: 'edge-star', ideas: ['Diamond', 'Moon'], label: 'Edge stars' },
  { blurb: 'The keys that open gates.', built: false, id: 'key', ideas: ['Skeleton key', 'Crystal'], label: 'Keys' },
  { blurb: 'The burst when you reach the end.', built: false, id: 'clear-burst', ideas: ['Fireworks', 'Confetti'], label: 'Level clear' },
  { blurb: 'The MAZER title glow on the menu.', built: false, id: 'title-glow', ideas: ['Gold', 'Flicker'], label: 'Title glow' }
]);

const shopItem = (slotId: CoinShopBuiltSlotId, key: string, priceTier: CosmeticShopPriceTier, rarity: CosmeticItem['rarity']): CosmeticItem => ({
  assetRefs: {},
  id: `${slotId}.${key}`,
  nameKey: `shop.${slotId}.${key}`,
  rarity,
  slotId,
  source: { priceTier, type: 'shop' }
});

const defaultItem = (slotId: CoinShopBuiltSlotId, key: string): CosmeticItem => ({
  assetRefs: {},
  id: `${slotId}.${key}`,
  nameKey: `shop.${slotId}.${key}`,
  rarity: 'common',
  slotId,
  source: { type: 'default' }
});

/** The shop catalog in the existing cosmetic catalog shape. Only built slots have items. */
export const COIN_SHOP_CATALOG: CosmeticCatalog = Object.freeze({
  budget: { maxEarnedItems: 12 },
  catalogId: COIN_SHOP_CATALOG_ID,
  items: [
    defaultItem('accent', 'teal'),
    shopItem('accent', 'mint', 'common', 'common'),
    shopItem('accent', 'gold', 'rare', 'rare'),
    shopItem('accent', 'violet', 'rare', 'rare'),
    shopItem('accent', 'rose', 'common', 'uncommon'),
    shopItem('accent', 'ember', 'epic', 'epic'),
    defaultItem('player-colour', 'rainbow'),
    shopItem('player-colour', 'gold', 'rare', 'rare'),
    shopItem('player-colour', 'ice', 'common', 'common'),
    shopItem('player-colour', 'ember', 'common', 'uncommon'),
    shopItem('player-colour', 'violet', 'rare', 'rare'),
    shopItem('player-colour', 'white', 'epic', 'epic')
  ],
  schemaVersion: 1,
  slots: [
    { acceptedAssetKinds: ['material'] as const, defaultItemId: 'accent.teal', id: 'accent', labelKey: 'shop.slot.accent', requiresAssets: false },
    { acceptedAssetKinds: ['material'] as const, defaultItemId: 'player-colour.rainbow', id: 'player-colour', labelKey: 'shop.slot.player-colour', requiresAssets: false }
  ]
});

/** Display names by item id (copy lives beside the catalog; the catalog itself holds keys only). */
export const COIN_SHOP_ITEM_NAMES: Readonly<Record<string, string>> = Object.freeze({
  'accent.ember': 'Ember',
  'accent.gold': 'Gold',
  'accent.mint': 'Mint',
  'accent.rose': 'Rose',
  'accent.teal': 'Teal (default)',
  'accent.violet': 'Violet',
  'player-colour.ember': 'Ember',
  'player-colour.gold': 'Gold',
  'player-colour.ice': 'Ice',
  'player-colour.rainbow': 'Rainbow (default)',
  'player-colour.violet': 'Violet',
  'player-colour.white': 'Starlight'
});

export const findCoinShopItem = (id: string): CosmeticItem | null => COIN_SHOP_CATALOG.items.find((item) => item.id === id) ?? null;

/** Coins for an item under a price table; 0 for a default (free, always owned) item; null for an unknown id. */
export const resolveCoinShopPrice = (id: string, table: CoinShopPriceTable): number | null => {
  const item = findCoinShopItem(id);
  if (item === null) return null;
  return item.source.type === 'shop' ? COIN_SHOP_PRICE_TABLES[table][item.source.priceTier] : 0;
};

export const coinShopItemsForSlot = (slotId: string): readonly CosmeticItem[] => COIN_SHOP_CATALOG.items.filter((item) => item.slotId === slotId);

export const coinShopDefaultItemId = (slotId: string): string | null => (
  COIN_SHOP_CATALOG.slots.find((slot) => slot.id === slotId)?.defaultItemId ?? null
);
