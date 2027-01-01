/**
 * Mock coin shop RPCs (emulation harness, DEV builds only): a small in-memory stand-in for the three server functions in
 * docs/ops/sql-proposals/mazer-coin-shop-20270101 (`mazer_shop_state_v1`, `mazer_shop_purchase_v1`, `mazer_shop_equip_v1`),
 * so a test-mode page can open the shop, buy and equip with no database. Same answers as the SQL (statuses bought | owned |
 * short | price_changed | unknown_item; equip refuses an item that is not owned); state lives in this object and nothing
 * is saved. The real answers come from the scratch-tested SQL, not from here.
 */
import { COIN_SHOP_EQUIP_RPC, COIN_SHOP_PURCHASE_RPC, COIN_SHOP_STATE_RPC } from '../legacy-runtime/coinShopAdapters';
import { coinShopDefaultItemId, findCoinShopItem, resolveCoinShopPrice } from '../legacy-runtime/coinShopCatalog';

export const MOCK_SHOP_STARTING_COINS = 300;

export interface MockShopRpc {
  /** Undefined when `name` is not a shop function. */
  answer(name: string, args: Readonly<Record<string, unknown>>): { readonly body: unknown; readonly status: number } | undefined;
}

export const createMockShopRpc = (startingCoins: number = MOCK_SHOP_STARTING_COINS): MockShopRpc => {
  let balance = startingCoins;
  const owned = new Set<string>();
  const equipped: Record<string, string> = {};
  const state = (): Record<string, unknown> => ({ balance, equipped: { ...equipped }, owned: [...owned].sort() });
  return {
    answer: (name, args) => {
      const itemId = typeof args.p_item_id === 'string' ? args.p_item_id : '';
      if (name === COIN_SHOP_STATE_RPC) return { body: state(), status: 200 };
      if (name === COIN_SHOP_PURCHASE_RPC) {
        const price = resolveCoinShopPrice(itemId, 'mid');
        if (price === null) return { body: { ...state(), status: 'unknown_item' }, status: 200 };
        if (price === 0 || owned.has(itemId)) return { body: { ...state(), status: 'owned' }, status: 200 };
        if (args.p_expected_price !== price) return { body: { ...state(), status: 'price_changed' }, status: 200 };
        if (balance < price) return { body: { ...state(), status: 'short' }, status: 200 };
        balance -= price;
        owned.add(itemId);
        return { body: { ...state(), status: 'bought' }, status: 200 };
      }
      if (name === COIN_SHOP_EQUIP_RPC) {
        const item = findCoinShopItem(itemId);
        if (item === null || item.slotId !== args.p_slot_id) return { body: { code: '22023', message: 'MAZER_SHOP_BAD_ITEM' }, status: 400 };
        const isDefault = coinShopDefaultItemId(item.slotId) === itemId;
        if (!isDefault && !owned.has(itemId)) return { body: { code: '22023', message: 'MAZER_SHOP_NOT_OWNED' }, status: 400 };
        if (isDefault) delete equipped[item.slotId];
        else equipped[item.slotId] = itemId;
        return { body: state(), status: 200 };
      }
      return undefined;
    }
  };
};
