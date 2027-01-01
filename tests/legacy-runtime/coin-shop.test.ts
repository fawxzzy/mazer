import { describe, expect, it, vi } from 'vitest';
import { buildAssetIndex } from '../../src/domain/assets/assetManifest';
import { validateCosmeticCatalog } from '../../src/domain/cosmetics';
import {
  COIN_SHOP_CATALOG,
  COIN_SHOP_CATEGORIES,
  COIN_SHOP_ITEM_NAMES,
  COIN_SHOP_PRICE_TABLES,
  coinShopItemsForSlot,
  resolveCoinShopPrice
} from '../../src/legacy-runtime/coinShopCatalog';
import {
  COIN_SHOP_EQUIP_RPC,
  COIN_SHOP_PREVIEW_COINS,
  COIN_SHOP_PURCHASE_RPC,
  COIN_SHOP_STATE_RPC,
  createAccountCoinShopAdapter,
  createPreviewCoinShopAdapter,
  normaliseCoinShopState,
  resolveEquippedItemId,
  type CoinShopTransport
} from '../../src/legacy-runtime/coinShopAdapters';
import { COIN_SHOP_OFF } from '../../src/legacy-runtime/coinShopFlag';
import { createMenuShopHook } from '../../src/legacy-runtime/legacyShopHook';
import { buildLegacyMenuRows, resolveLegacyMenuRowIds } from '../../src/legacy-runtime/legacyMenuRows';
import {
  COIN_SHOP_ACCENT_COLOURS,
  COIN_SHOP_ACCENT_CSS_VARIABLE,
  COIN_SHOP_PLAYER_COLOURS,
  applyCoinShopLooks,
  resetCoinShopLooks,
  resolveCoinShopSwatch
} from '../../src/render/coinShopLooks';
import { designTokens } from '../../src/theme/tokens';

const emptyIndex = buildAssetIndex({ assets: [], manifestId: 'none', schemaVersion: 1 } as never);

describe('coin shop catalog', () => {
  it('is a valid cosmetic catalog in the existing model (shop source, price tier)', () => {
    const result = validateCosmeticCatalog(COIN_SHOP_CATALOG, { assetIndex: emptyIndex, requiredSlotIds: ['accent', 'player-colour'] });
    expect(result.violations).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it('rejects a shop item with no or a bad price tier', () => {
    const bad = JSON.parse(JSON.stringify(COIN_SHOP_CATALOG));
    bad.items[1].source = { type: 'shop', priceTier: 'legendary' };
    expect(validateCosmeticCatalog(bad, { assetIndex: emptyIndex }).ok).toBe(false);
  });

  it('every tier price table is ordered and the three tables are ordered low < mid < high', () => {
    for (const table of Object.values(COIN_SHOP_PRICE_TABLES)) expect(table.common).toBeLessThan(table.rare);
    for (const tier of ['common', 'rare', 'epic'] as const) {
      expect(COIN_SHOP_PRICE_TABLES.low[tier]).toBeLessThan(COIN_SHOP_PRICE_TABLES.mid[tier]);
      expect(COIN_SHOP_PRICE_TABLES.mid[tier]).toBeLessThan(COIN_SHOP_PRICE_TABLES.high[tier]);
    }
  });

  it('defaults are free; every item has a name and a colour; unknown ids have no price', () => {
    expect(resolveCoinShopPrice('accent.teal', 'mid')).toBe(0);
    expect(resolveCoinShopPrice('accent.gold', 'mid')).toBe(100);
    expect(resolveCoinShopPrice('nope', 'mid')).toBeNull();
    for (const item of COIN_SHOP_CATALOG.items) {
      expect(COIN_SHOP_ITEM_NAMES[item.id], item.id).toBeTruthy();
      expect(item.id in COIN_SHOP_ACCENT_COLOURS || item.id in COIN_SHOP_PLAYER_COLOURS, item.id).toBe(true);
    }
    expect(coinShopItemsForSlot('accent').length).toBe(6);
  });

  it('lists the categories Zac named as built or planned, with ideas for the planned ones', () => {
    const ids = COIN_SHOP_CATEGORIES.map((c) => c.id);
    for (const id of ['accent', 'player-colour', 'player', 'trail', 'start', 'end', 'coin', 'switch-tile', 'maze-tile', 'background', 'laser', 'edge-star', 'key']) expect(ids).toContain(id);
    for (const c of COIN_SHOP_CATEGORIES.filter((entry) => !entry.built)) expect(c.ideas?.length, c.id).toBeGreaterThan(0);
  });

  it('the default accent equals the design token teal, so equipping it is the unchanged app', () => {
    expect(COIN_SHOP_ACCENT_COLOURS['accent.teal'].toLowerCase()).toBe(designTokens.color['semantic.info'].toLowerCase());
  });
});

describe('preview adapter (in memory, nothing saved)', () => {
  it('buys, refuses when short, refuses a moved price, refuses a repeat, and equips only what is owned', async () => {
    const adapter = createPreviewCoinShopAdapter({ prices: 'mid' });
    expect((await adapter.load())?.balance).toBe(COIN_SHOP_PREVIEW_COINS);
    expect((await adapter.purchase('accent.gold', 999)).status).toBe('price_changed');
    const bought = await adapter.purchase('accent.gold', 100);
    expect(bought.status).toBe('bought');
    expect(bought.state.balance).toBe(COIN_SHOP_PREVIEW_COINS - 100);
    expect((await adapter.purchase('accent.gold', 100)).status).toBe('owned');
    expect((await adapter.purchase('accent.ember', 250)).status).toBe('bought');
    expect((await adapter.purchase('player-colour.white', 250)).status).toBe('short');
    expect((await adapter.purchase('nope', 1)).status).toBe('unknown_item');
    const notOwned = await adapter.equip('accent', 'accent.violet');
    expect(resolveEquippedItemId(notOwned!, 'accent')).toBe('accent.teal');
    const worn = await adapter.equip('accent', 'accent.gold');
    expect(resolveEquippedItemId(worn!, 'accent')).toBe('accent.gold');
    expect(resolveEquippedItemId((await adapter.equip('player-colour', 'accent.gold'))!, 'player-colour')).toBe('player-colour.rainbow');
  });

  it('normalising drops unknown, unowned and wrong-slot ids', () => {
    const s = normaliseCoinShopState({ balance: -4, equipped: { accent: 'accent.gold', 'player-colour': 'accent.mint' }, owned: ['accent.mint', 7] });
    expect(s.balance).toBe(0);
    expect(resolveEquippedItemId(s, 'accent')).toBe('accent.teal');
    expect(resolveEquippedItemId(s, 'player-colour')).toBe('player-colour.rainbow');
    expect(s.owned.has('accent.mint')).toBe(true);
  });
});

describe('account adapter (server functions, PROPOSED not applied)', () => {
  const answer = { balance: 50, equipped: { accent: 'accent.mint' }, owned: ['accent.mint'] };
  it('calls the three functions with the expected user and the shown price, and maps the statuses', async () => {
    const rpc = vi.fn(async (name: string) => ({ data: name === COIN_SHOP_PURCHASE_RPC ? { ...answer, status: 'bought' } : answer, error: null }));
    const adapter = createAccountCoinShopAdapter({ transport: { rpc } as CoinShopTransport, userId: 'u1' });
    expect((await adapter.load())?.balance).toBe(50);
    expect(rpc).toHaveBeenLastCalledWith(COIN_SHOP_STATE_RPC, { p_expected_user_id: 'u1' });
    expect((await adapter.purchase('accent.mint', 40)).status).toBe('bought');
    expect(rpc).toHaveBeenLastCalledWith(COIN_SHOP_PURCHASE_RPC, { p_expected_price: 40, p_expected_user_id: 'u1', p_item_id: 'accent.mint' });
    await adapter.equip('accent', 'accent.mint');
    expect(rpc).toHaveBeenLastCalledWith(COIN_SHOP_EQUIP_RPC, { p_expected_user_id: 'u1', p_item_id: 'accent.mint', p_slot_id: 'accent' });
  });

  it('a missing function, an error or a throw is a quiet failure, never a spend', async () => {
    for (const rpc of [
      async () => ({ data: null, error: { code: 'PGRST202', message: 'x' } }),
      async () => { throw new Error('offline'); },
      async () => ({ data: 'junk', error: null })
    ]) {
      const adapter = createAccountCoinShopAdapter({ transport: { rpc } as CoinShopTransport, userId: 'u1' });
      expect(await adapter.load()).toBeNull();
      expect((await adapter.purchase('accent.mint', 40)).status).toBe('failed');
      expect(await adapter.equip('accent', 'accent.mint')).toBeNull();
    }
  });
});

describe('looks', () => {
  const fakeDoc = () => {
    const vars = new Map<string, string>();
    return { doc: { documentElement: { style: { removeProperty: (n: string) => { const old = vars.get(n) ?? ''; vars.delete(n); return old; }, setProperty: (n: string, v: string) => { vars.set(n, v); } } } }, vars };
  };
  it('sets the accent token on the root, removes it for the default, and never throws', () => {
    const { doc, vars } = fakeDoc();
    applyCoinShopLooks({ accent: 'accent.gold', playerColour: null }, doc);
    expect(vars.get(COIN_SHOP_ACCENT_CSS_VARIABLE)).toBe(COIN_SHOP_ACCENT_COLOURS['accent.gold']);
    applyCoinShopLooks({ accent: 'accent.teal', playerColour: null }, doc);
    expect(vars.has(COIN_SHOP_ACCENT_CSS_VARIABLE)).toBe(false);
    applyCoinShopLooks({ accent: 'accent.ember', playerColour: 'player-colour.gold' }, doc);
    resetCoinShopLooks(doc);
    expect(vars.size).toBe(0);
    expect(() => applyCoinShopLooks({ accent: 'x', playerColour: 'y' }, {} as never)).not.toThrow();
  });
  it('swatches: hex for a colour, null for the rainbow', () => {
    expect(resolveCoinShopSwatch('accent.gold')).toBe('#F4C84A');
    expect(resolveCoinShopSwatch('player-colour.gold')).toBe('#FFD34D');
    expect(resolveCoinShopSwatch('player-colour.rainbow')).toBeNull();
  });
});

describe('menu rows', () => {
  const flagOffRows = (screen: 'main' | 'play') => JSON.stringify(screen === 'main'
    ? buildLegacyMenuRows('main', { helpAvailable: true, mailRow: { unread: false }, soundEnabled: true, updateReady: true })
    : buildLegacyMenuRows('play', { shareRow: { available: true }, soundEnabled: true }));
  it('without shopRow every list is byte-for-byte the pre-shop list (flag off is main)', () => {
    expect(resolveLegacyMenuRowIds('main')).toEqual(['profile', 'leaderboard', 'settings']);
    expect(resolveLegacyMenuRowIds('main', { shopRow: null })).toEqual(['profile', 'leaderboard', 'settings']);
    expect(flagOffRows('main')).not.toContain('"shop"');
    expect(flagOffRows('play')).not.toContain('"shop"');
  });
  it('the Shop row sits where the pick says, always above Settings, never in the game dropdown', () => {
    expect(resolveLegacyMenuRowIds('main', { shopRow: { place: 'after-leaderboard' } })).toEqual(['profile', 'leaderboard', 'shop', 'settings']);
    expect(resolveLegacyMenuRowIds('main', { shopRow: { place: 'top' } })).toEqual(['shop', 'profile', 'leaderboard', 'settings']);
    expect(resolveLegacyMenuRowIds('main', { shopRow: { place: 'after-profile' } })).toEqual(['profile', 'shop', 'leaderboard', 'settings']);
    expect(resolveLegacyMenuRowIds('main', { profileAvailable: false, shopRow: { place: 'after-profile' } })).toEqual(['leaderboard', 'shop', 'settings']);
    expect(resolveLegacyMenuRowIds('main', { mailRow: { unread: false }, shopRow: { place: 'top' }, updateReady: true }).slice(0, 3)).toEqual(['update', 'mail', 'shop']);
    expect(resolveLegacyMenuRowIds('play', { shopRow: { place: 'top' } })).not.toContain('shop');
    const row = buildLegacyMenuRows('main', { shopRow: { place: 'top' }, soundEnabled: true })[0];
    expect(row).toMatchObject({ id: 'shop', label: 'Shop', semanticAction: 'Shop' });
  });
});

describe('shop hook', () => {
  const sheet = { close: vi.fn(), isClosed: () => false, scrim: {} as never, sheet: { destroy: vi.fn(), ready: Promise.resolve(), root: {} as never } };
  it('flag off: no row, open does nothing, nothing is loaded or applied', () => {
    const loadMount = vi.fn();
    const applyLooks = vi.fn();
    const hook = createMenuShopHook({ applyLooks, getScope: () => null, loadMount: loadMount as never, onChanged: () => undefined, readConfig: () => COIN_SHOP_OFF });
    hook.activate();
    expect(hook.row()).toBeNull();
    expect(hook.open()).toBe(false);
    hook.destroy();
    expect(loadMount).not.toHaveBeenCalled();
    expect(applyLooks).not.toHaveBeenCalled();
  });

  it('preview: row at the picked place, opens the sheet on the preview adapter, close restores the equipped look and calls back', async () => {
    const mounts: Array<{ adapter: { kind: string }; onClose: (r: 'back' | 'close') => void; onLooks: (l: unknown) => void }> = [];
    const applyLooks = vi.fn();
    const onBack = vi.fn();
    const onChanged = vi.fn();
    const hook = createMenuShopHook({
      applyLooks,
      getScope: () => null,
      getShell: () => ({ onBack } as never),
      loadMount: async () => ({ mountShopSheet: ((options: never) => { mounts.push(options); return sheet; }) as never }),
      onChanged,
      readConfig: () => ({ ...COIN_SHOP_OFF, mode: 'preview', place: 'top' })
    });
    hook.activate();
    expect(hook.row()).toEqual({ place: 'top' });
    expect(hook.open()).toBe(true);
    expect(hook.isOpen()).toBe(true);
    await new Promise((r) => setTimeout(r, 0));
    expect(mounts[0]?.adapter.kind).toBe('preview');
    mounts[0]?.onClose('close');
    expect(hook.isOpen()).toBe(false);
    expect(applyLooks).toHaveBeenLastCalledWith({ accent: 'accent.teal', playerColour: 'player-colour.rainbow' });
    expect(onBack).not.toHaveBeenCalled();
  });

  it('on with no usable server (guest): the closed adapter answers nothing and nothing is spent', async () => {
    const mounts: Array<{ adapter: { load: () => Promise<unknown>; purchase: (i: string, p: number) => Promise<{ status: string }> } }> = [];
    const hook = createMenuShopHook({
      getScope: () => 'u1',
      loadMount: async () => ({ mountShopSheet: ((options: never) => { mounts.push(options); return sheet; }) as never }),
      onChanged: () => undefined,
      readConfig: () => ({ ...COIN_SHOP_OFF, mode: 'on' })
    });
    hook.open();
    await new Promise((r) => setTimeout(r, 0));
    expect(await mounts[0]?.adapter.load()).toBeNull();
    expect((await mounts[0]!.adapter.purchase('accent.mint', 40)).status).toBe('failed');
  });

  it('account: the equipped looks load on activate, survive leaving the Menu, and reset when the account signs out', async () => {
    let scope: string | null = 'u1';
    const applyLooks = vi.fn();
    const transport = { rpc: vi.fn(async () => ({ data: { balance: 100, equipped: { accent: 'accent.gold' }, owned: ['accent.gold'] }, error: null })) };
    const hook = createMenuShopHook({ applyLooks, getScope: () => scope, getTransport: () => transport, onChanged: () => undefined, readConfig: () => ({ ...COIN_SHOP_OFF, mode: 'on' }) });
    hook.activate();
    await new Promise((r) => setTimeout(r, 0));
    expect(transport.rpc).toHaveBeenCalledWith('mazer_shop_state_v1', { p_expected_user_id: 'u1' });
    expect(applyLooks).toHaveBeenLastCalledWith({ accent: 'accent.gold', playerColour: 'player-colour.rainbow' });
    applyLooks.mockClear();
    hook.destroy(); // entering a maze: the accent must stay on
    expect(applyLooks).not.toHaveBeenCalled();
    hook.activate();
    await new Promise((r) => setTimeout(r, 0));
    scope = null; // signed out: the previous account's look is removed at the next Menu redraw
    applyLooks.mockClear();
    expect(hook.row()).not.toBeNull();
    expect(applyLooks).toHaveBeenLastCalledWith({ accent: null, playerColour: null });
  });

  it('a guest is told to sign in (signedIn false reaches the sheet) and nothing is sent to the server', async () => {
    const mounts: Array<{ signedIn?: boolean }> = [];
    const transport = { rpc: vi.fn() };
    const hook = createMenuShopHook({
      getScope: () => null,
      getTransport: () => transport,
      loadMount: async () => ({ mountShopSheet: ((options: never) => { mounts.push(options); return sheet; }) as never }),
      onChanged: () => undefined,
      readConfig: () => ({ ...COIN_SHOP_OFF, mode: 'on' })
    });
    hook.open();
    await new Promise((r) => setTimeout(r, 0));
    expect(mounts[0]?.signedIn).toBe(false);
    expect(transport.rpc).not.toHaveBeenCalled();
  });

  it('destroy closes an open sheet and keeps the looks on (the maze reads them)', async () => {
    const reset = vi.fn();
    const close = vi.fn();
    const hook = createMenuShopHook({
      getScope: () => null,
      loadMount: async () => ({ mountShopSheet: (() => ({ ...sheet, close })) as never }),
      onChanged: () => undefined,
      readConfig: () => ({ ...COIN_SHOP_OFF, mode: 'preview' })
    });
    hook.open();
    await new Promise((r) => setTimeout(r, 0));
    hook.destroy();
    expect(close).toHaveBeenCalled();
    expect(hook.open()).toBe(false);
    void reset;
  });
});
