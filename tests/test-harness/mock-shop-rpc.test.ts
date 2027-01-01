import { describe, expect, test } from 'vitest';
import { createMockShopRpc, MOCK_SHOP_STARTING_COINS } from '../../src/testHarness/mockShopRpc';
import { createMockSupabaseTransport, MOCK_SUPABASE_ANON_KEY, MOCK_SUPABASE_URL } from '../../src/testHarness/mockSupabaseTransport';

const buy = (mock: ReturnType<typeof createMockShopRpc>, item: string, price: number) => mock.answer('mazer_shop_purchase_v1', { p_expected_price: price, p_item_id: item });

describe('mock coin shop RPCs (harness stand-in for the proposed SQL)', () => {
  test('state starts with the fixture coins and nothing owned or equipped', () => {
    const state = createMockShopRpc().answer('mazer_shop_state_v1', {});
    expect(state).toEqual({ body: { balance: MOCK_SHOP_STARTING_COINS, equipped: {}, owned: [] }, status: 200 });
  });

  test('buy: bought once and the balance drops; a replay answers owned and changes nothing', () => {
    const mock = createMockShopRpc(300);
    expect((buy(mock, 'accent.mint', 40)?.body as { status: string; balance: number }).status).toBe('bought');
    const replay = buy(mock, 'accent.mint', 40)?.body as { status: string; balance: number };
    expect(replay.status).toBe('owned');
    expect(replay.balance).toBe(260);
  });

  test('buy: short when the coins are not enough, price_changed when the client price is stale, unknown_item for a stranger', () => {
    const mock = createMockShopRpc(10);
    expect((buy(mock, 'accent.mint', 40)?.body as { status: string }).status).toBe('short');
    expect((buy(mock, 'accent.mint', 99)?.body as { status: string }).status).toBe('price_changed');
    expect((buy(mock, 'accent.nope', 1)?.body as { status: string }).status).toBe('unknown_item');
  });

  test('equip: refuses an item that is not owned, wears an owned one, and the default clears the slot', () => {
    const mock = createMockShopRpc(300);
    expect(mock.answer('mazer_shop_equip_v1', { p_item_id: 'accent.mint', p_slot_id: 'accent' })?.status).toBe(400);
    buy(mock, 'accent.mint', 40);
    const worn = mock.answer('mazer_shop_equip_v1', { p_item_id: 'accent.mint', p_slot_id: 'accent' });
    expect((worn?.body as { equipped: Record<string, string> }).equipped).toEqual({ accent: 'accent.mint' });
    const back = mock.answer('mazer_shop_equip_v1', { p_item_id: 'accent.teal', p_slot_id: 'accent' });
    expect((back?.body as { equipped: Record<string, string> }).equipped).toEqual({});
  });

  test('other RPC names are not answered here', () => {
    expect(createMockShopRpc().answer('mazer_coin_state_v1', {})).toBeUndefined();
  });

  test('the mock Supabase transport serves the shop RPCs over PostgREST paths', async () => {
    const transport = createMockSupabaseTransport({ anonKey: MOCK_SUPABASE_ANON_KEY, preset: 'fresh', signedIn: true, url: MOCK_SUPABASE_URL });
    const response = await transport.fetch(`${MOCK_SUPABASE_URL}/rest/v1/rpc/mazer_shop_state_v1`, { body: JSON.stringify({ p_expected_user_id: 'u' }), headers: { 'content-type': 'application/json' }, method: 'POST' });
    expect(await response.json()).toEqual({ balance: MOCK_SHOP_STARTING_COINS, equipped: {}, owned: [] });
  });
});
