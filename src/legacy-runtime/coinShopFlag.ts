/**
 * Coin shop (coinshop-20270101): the ONE switch for the cosmetics shop, default ON (Zac 2027-01-01: "just ship all").
 *
 *   (absent) / ?shop=on   the Shop row shows and the shop runs on the ACCOUNT adapter (server functions in
 *                         docs/ops/sql-proposals/mazer-coin-shop-20270101). A guest is told to sign in; if the server
 *                         does not answer, the sheet says the shop could not open and nothing is spent.
 *   ?shop=off             nothing changes: no Shop row, no shop code loaded, no look applied (the kill switch).
 *   ?shop=preview         the Shop row shows and the shop runs on the PREVIEW adapter (coinShopAdapters.ts): an in-memory
 *                         wallet labelled "Preview coins", nothing is saved anywhere (no device storage, no network).
 *
 * Knobs (only read while the shop is on). The owner's picks are the defaults; the knobs stay as harmless non-default
 * overrides for checking the other looks (the server owns prices, so ?shopPrices only changes the PREVIEW wallet):
 *   ?shopPlace=after-leaderboard|top|after-profile   where the row sits in the main-menu dropdown (default after-leaderboard)
 *   ?shopLayout=grid|list|rail                       the sheet's item layout (default grid)
 *   ?shopPrices=low|mid|high                         the PREVIEW price table (default mid; the live shop always shows the server's mid seed)
 *   ?shopCats=built|all                              all = also list the categories that are not built yet, as "Soon"
 *
 * This is the ONLY module that reads these params. tests/architecture/coin-shop-flag-contained.test.ts fails when any other
 * src file reads them, so the shop stays one switch. Pure resolver plus one never-throwing browser read.
 */
export const COIN_SHOP_QUERY_PARAM = 'shop';
export const COIN_SHOP_PLACE_PARAM = 'shopPlace';
export const COIN_SHOP_LAYOUT_PARAM = 'shopLayout';
export const COIN_SHOP_PRICES_PARAM = 'shopPrices';
export const COIN_SHOP_CATS_PARAM = 'shopCats';

export const COIN_SHOP_MODES = ['off', 'preview', 'on'] as const;
export type CoinShopMode = (typeof COIN_SHOP_MODES)[number];
export const COIN_SHOP_PLACES = ['after-leaderboard', 'top', 'after-profile'] as const;
export type CoinShopPlace = (typeof COIN_SHOP_PLACES)[number];
export const COIN_SHOP_LAYOUTS = ['grid', 'list', 'rail'] as const;
export type CoinShopLayout = (typeof COIN_SHOP_LAYOUTS)[number];
export const COIN_SHOP_PRICE_TABLES = ['low', 'mid', 'high'] as const;
export type CoinShopPriceTable = (typeof COIN_SHOP_PRICE_TABLES)[number];
export const COIN_SHOP_CATEGORY_SETS = ['built', 'all'] as const;
export type CoinShopCategorySet = (typeof COIN_SHOP_CATEGORY_SETS)[number];

/** Build default: ON (Zac 2027-01-01). `?shop=off` is the kill switch. The live calls need the SQL applied (docs/ops/sql-proposals). */
export const COIN_SHOP_BUILD_DEFAULT: CoinShopMode = 'on';

export interface CoinShopConfig {
  readonly mode: CoinShopMode;
  readonly place: CoinShopPlace;
  readonly layout: CoinShopLayout;
  readonly prices: CoinShopPriceTable;
  readonly categories: CoinShopCategorySet;
}

export const COIN_SHOP_OFF: CoinShopConfig = Object.freeze({
  categories: 'built',
  layout: 'grid',
  mode: 'off',
  place: 'after-leaderboard',
  prices: 'mid'
});

const pick = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T => (
  value !== null && (allowed as readonly string[]).includes(value) ? value as T : fallback
);

/** Pure: the shop config for a query string. An unknown value reads as the build default (on); a resolver error reads as off. */
export const resolveCoinShopConfig = (search: string): CoinShopConfig => {
  try {
    const params = new URLSearchParams(search);
    const mode = pick(params.get(COIN_SHOP_QUERY_PARAM), COIN_SHOP_MODES, COIN_SHOP_BUILD_DEFAULT);
    if (mode === 'off') return COIN_SHOP_OFF;
    return Object.freeze({
      categories: pick(params.get(COIN_SHOP_CATS_PARAM), COIN_SHOP_CATEGORY_SETS, COIN_SHOP_OFF.categories),
      layout: pick(params.get(COIN_SHOP_LAYOUT_PARAM), COIN_SHOP_LAYOUTS, COIN_SHOP_OFF.layout),
      mode,
      place: pick(params.get(COIN_SHOP_PLACE_PARAM), COIN_SHOP_PLACES, COIN_SHOP_OFF.place),
      prices: mode === 'preview' ? pick(params.get(COIN_SHOP_PRICES_PARAM), COIN_SHOP_PRICE_TABLES, COIN_SHOP_OFF.prices) : COIN_SHOP_OFF.prices
    });
  } catch {
    return COIN_SHOP_OFF;
  }
};

/** Browser read (the shop hook calls it once per scene): never throws; no window = off. */
export const readCoinShopConfig = (win?: { readonly location?: { readonly search?: string } | null } | null): CoinShopConfig => {
  try {
    const target = win ?? (typeof window === 'undefined' ? null : window);
    return resolveCoinShopConfig(target?.location?.search ?? '');
  } catch {
    return COIN_SHOP_OFF;
  }
};
