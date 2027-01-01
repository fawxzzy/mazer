/**
 * Coin shop adapters (coinshop-20270101): where the wallet, the owned items and the equipped items live.
 *
 * ACCOUNT-BASED (Zac 2026-12-18: settings follow the account, never the device): ownership and equipped looks are account
 * data. Nothing here writes device storage: no localStorage, no IndexedDB, no cookie.
 *
 *  - PREVIEW adapter (`?shop=preview`): an in-memory wallet labelled "Preview coins". Purchases and equips last until the
 *    page reloads and are never saved or sent anywhere. It exists so the shop can be shown before the database change is
 *    approved; it never touches the real coin balance.
 *  - ACCOUNT adapter (the default, `?shop=on`): three auth-bound server functions (docs/ops/sql-proposals/mazer-coin-shop-20270101,
 *    scratch-tested; the live apply is a separate coordinator step): state, purchase (the server checks the price and
 *    spends atomically), equip. It takes a narrow transport, so it is unit-tested against a fake; legacyShopHook.ts wires the
 *    production transport (createLegacyAccountSyncSupabaseTransport). A missing function reads as "the shop is not open".
 *
 * Pure apart from the injected transport: no Phaser, no DOM.
 */
import { COIN_SHOP_CATALOG, coinShopDefaultItemId, findCoinShopItem, resolveCoinShopPrice } from './coinShopCatalog';
import type { CoinShopPriceTable } from './coinShopFlag';

export const COIN_SHOP_STATE_RPC = 'mazer_shop_state_v1';
export const COIN_SHOP_PURCHASE_RPC = 'mazer_shop_purchase_v1';
export const COIN_SHOP_EQUIP_RPC = 'mazer_shop_equip_v1';
/** Preview wallet (no real coins): enough to try a few items at the mid price table. */
export const COIN_SHOP_PREVIEW_COINS = 400;

export interface CoinShopState {
  readonly balance: number;
  readonly owned: ReadonlySet<string>;
  /** slot id -> item id. A slot with no entry wears its default. */
  readonly equipped: Readonly<Record<string, string>>;
}

export type CoinShopPurchaseStatus = 'bought' | 'owned' | 'short' | 'price_changed' | 'unknown_item' | 'failed';

export interface CoinShopPurchaseResult {
  readonly status: CoinShopPurchaseStatus;
  readonly state: CoinShopState;
}

export type CoinShopAdapterKind = 'preview' | 'account';

export interface CoinShopAdapter {
  readonly kind: CoinShopAdapterKind;
  load(): Promise<CoinShopState | null>;
  /** `expectedPrice` is what the sheet showed; the server refuses (price_changed) when its own price differs. */
  purchase(itemId: string, expectedPrice: number): Promise<CoinShopPurchaseResult>;
  equip(slotId: string, itemId: string): Promise<CoinShopState | null>;
}

export const EMPTY_COIN_SHOP_STATE: CoinShopState = Object.freeze({ balance: 0, equipped: Object.freeze({}), owned: new Set<string>() });

/** Defaults are always owned; an equipped id that is unknown, not owned or in the wrong slot falls back to the default. */
export const normaliseCoinShopState = (input: { balance: unknown; owned: unknown; equipped: unknown }): CoinShopState => {
  const balance = typeof input.balance === 'number' && Number.isFinite(input.balance) && input.balance >= 0 ? Math.floor(input.balance) : 0;
  const owned = new Set<string>();
  for (const slot of COIN_SHOP_CATALOG.slots) owned.add(slot.defaultItemId);
  if (Array.isArray(input.owned)) for (const id of input.owned) if (typeof id === 'string' && findCoinShopItem(id) !== null) owned.add(id);
  const equipped: Record<string, string> = {};
  const raw = input.equipped !== null && typeof input.equipped === 'object' && !Array.isArray(input.equipped) ? input.equipped as Record<string, unknown> : {};
  for (const slot of COIN_SHOP_CATALOG.slots) {
    const id = raw[slot.id];
    const item = typeof id === 'string' ? findCoinShopItem(id) : null;
    if (item !== null && item.slotId === slot.id && owned.has(item.id) && item.id !== slot.defaultItemId) equipped[slot.id] = item.id;
  }
  return Object.freeze({ balance, equipped: Object.freeze(equipped), owned });
};

/** The item a slot wears under a state (its default when nothing is equipped). */
export const resolveEquippedItemId = (state: CoinShopState, slotId: string): string | null => state.equipped[slotId] ?? coinShopDefaultItemId(slotId);

export const createPreviewCoinShopAdapter = (options: { readonly prices: CoinShopPriceTable; readonly startingCoins?: number }): CoinShopAdapter => {
  let state = normaliseCoinShopState({ balance: options.startingCoins ?? COIN_SHOP_PREVIEW_COINS, equipped: {}, owned: [] });
  return {
    equip: async (slotId, itemId) => {
      const item = findCoinShopItem(itemId);
      if (item === null || item.slotId !== slotId || !state.owned.has(itemId)) return state;
      state = normaliseCoinShopState({ balance: state.balance, equipped: { ...state.equipped, [slotId]: itemId }, owned: [...state.owned] });
      return state;
    },
    kind: 'preview',
    load: async () => state,
    purchase: async (itemId, expectedPrice) => {
      const price = resolveCoinShopPrice(itemId, options.prices);
      if (price === null) return { state, status: 'unknown_item' };
      if (state.owned.has(itemId)) return { state, status: 'owned' };
      if (price !== expectedPrice) return { state, status: 'price_changed' };
      if (state.balance < price) return { state, status: 'short' };
      state = normaliseCoinShopState({ balance: state.balance - price, equipped: state.equipped, owned: [...state.owned, itemId] });
      return { state, status: 'bought' };
    }
  };
};

export interface CoinShopRpcResult {
  readonly data?: unknown;
  readonly error?: { readonly code?: string; readonly message?: string } | null;
}

export interface CoinShopTransport {
  rpc(name: string, args: Readonly<Record<string, unknown>>): Promise<CoinShopRpcResult>;
}

const readState = (data: unknown): CoinShopState | null => {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
  const value = data as Record<string, unknown>;
  if (typeof value.balance !== 'number') return null;
  return normaliseCoinShopState({ balance: value.balance, equipped: value.equipped, owned: value.owned });
};

const PURCHASE_STATUSES: readonly CoinShopPurchaseStatus[] = ['bought', 'owned', 'short', 'price_changed', 'unknown_item'];

export const createAccountCoinShopAdapter = (options: { readonly transport: CoinShopTransport; readonly userId: string }): CoinShopAdapter => {
  let last: CoinShopState = EMPTY_COIN_SHOP_STATE;
  const call = async (name: string, args: Record<string, unknown>): Promise<unknown> => {
    try {
      const answer = await options.transport.rpc(name, { p_expected_user_id: options.userId, ...args });
      return answer.error ? null : answer.data ?? null;
    } catch {
      return null;
    }
  };
  return {
    equip: async (slotId, itemId) => {
      const next = readState(await call(COIN_SHOP_EQUIP_RPC, { p_item_id: itemId, p_slot_id: slotId }));
      if (next !== null) last = next;
      return next;
    },
    kind: 'account',
    load: async () => {
      const next = readState(await call(COIN_SHOP_STATE_RPC, {}));
      if (next !== null) last = next;
      return next;
    },
    purchase: async (itemId, expectedPrice) => {
      const data = await call(COIN_SHOP_PURCHASE_RPC, { p_expected_price: expectedPrice, p_item_id: itemId });
      const next = readState(data);
      if (next === null) return { state: last, status: 'failed' };
      last = next;
      const status = (data as Record<string, unknown>).status;
      return { state: next, status: PURCHASE_STATUSES.includes(status as CoinShopPurchaseStatus) ? status as CoinShopPurchaseStatus : 'failed' };
    }
  };
};
