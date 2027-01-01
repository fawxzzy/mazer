/**
 * Shop hook for the Menu (coinshop-20270101): the ONE seam between MenuScene and the coin shop, so the hot scene file gets a
 * handful of marked `// SHOP HOOK` lines and nothing else. No Phaser, no scene state.
 *
 * Flag off (the default, coinShopFlag.ts): `row()` is null, `open()` does nothing, nothing is imported, no look is applied.
 * The sheet, its CSS and the kit load on demand (dynamic import), so none of it joins the boot bundle.
 *
 * Looks: while the shop is on, the equipped accent and player colour are applied when the Menu activates and after every
 * equip, and a try-on inside the sheet shows immediately and is put back to the equipped look when the sheet closes. Leaving
 * the scene (destroy) resets every look to the default, so a flag-off build can never inherit one.
 */
import { createAccountCoinShopAdapter, createPreviewCoinShopAdapter, EMPTY_COIN_SHOP_STATE, resolveEquippedItemId, type CoinShopAdapter, type CoinShopState, type CoinShopTransport } from './coinShopAdapters';
import { readCoinShopConfig, type CoinShopConfig } from './coinShopFlag';
import { applyCoinShopLooks, resetCoinShopLooks, type CoinShopEquippedLooks } from '../render/coinShopLooks';
import type { ShopCloseReason, ShopMountHandle, ShopMountOptions } from '../ui/shop/shopMount';
import { resolveLegacyDomSheetShellMount, type LegacyDomSheetShellHooks } from './legacyDomSheetShell';
import type { LegacyShopRowPlace } from './legacyMenuRows';

export interface MenuShopHookDeps {
  /** The sheet's open state changed: the scene marks its UI dirty so the Menu redraws. */
  onChanged: () => void;
  /** Account id for a signed-in player, null for a guest (read on every access). */
  getScope: () => string | null;
  isDarkTheme?: () => boolean;
  /** The shared sheet shell (main menu): the card hangs from the header Menu button's frame; `onBack` reopens the dropdown. */
  getShell?: () => LegacyDomSheetShellHooks | undefined;
  /**
   * The account transport for `?shop=on`. Absent or null = the shop has no server to talk to, so the sheet says it opens
   * soon and nothing is spent (the SQL in docs/ops/sql-proposals/mazer-coin-shop-20270101 is PROPOSED, NOT APPLIED).
   */
  getTransport?: () => CoinShopTransport | null;
  /** Test seams. */
  readConfig?: () => CoinShopConfig;
  loadMount?: () => Promise<{ mountShopSheet: (options: ShopMountOptions) => ShopMountHandle }>;
  applyLooks?: (looks: CoinShopEquippedLooks) => void;
}

export interface MenuShopRowState {
  readonly place: LegacyShopRowPlace;
}

export interface MenuShopHook {
  /** The Shop row for the main dropdown, or null while the flag is off. */
  row: () => MenuShopRowState | null;
  isOpen: () => boolean;
  open: () => boolean;
  activate: () => void;
  destroy: () => void;
}

/** The server is not there (no transport / not signed in): load says "no answer" and nothing can be bought. */
const createClosedShopAdapter = (): CoinShopAdapter => ({
  equip: async () => null,
  kind: 'account',
  load: async () => null,
  purchase: async () => ({ state: EMPTY_COIN_SHOP_STATE, status: 'failed' })
});

export const createMenuShopHook = (deps: MenuShopHookDeps): MenuShopHook => {
  const config = ((): CoinShopConfig => {
    try {
      return (deps.readConfig ?? readCoinShopConfig)();
    } catch {
      return readCoinShopConfig(null);
    }
  })();
  const enabled = config.mode !== 'off';
  const applyLooks = deps.applyLooks ?? ((looks: CoinShopEquippedLooks) => applyCoinShopLooks(looks));
  let adapter: CoinShopAdapter | null = null;
  let handle: ShopMountHandle | null = null;
  let open = false;
  let destroyed = false;
  let equipped: CoinShopEquippedLooks = { accent: null, playerColour: null };

  const looksOf = (state: CoinShopState): CoinShopEquippedLooks => ({
    accent: resolveEquippedItemId(state, 'accent'),
    playerColour: resolveEquippedItemId(state, 'player-colour')
  });

  const resolveAdapter = (): CoinShopAdapter => {
    if (adapter !== null) return adapter;
    const scope = deps.getScope();
    const transport = config.mode === 'on' ? deps.getTransport?.() ?? null : null;
    adapter = config.mode === 'preview'
      ? createPreviewCoinShopAdapter({ prices: config.prices })
      : transport !== null && scope !== null
        ? createAccountCoinShopAdapter({ transport, userId: scope })
        : createClosedShopAdapter();
    return adapter;
  };

  const finish = (reason: ShopCloseReason, onBack?: () => void): void => {
    if (!open) return;
    open = false;
    handle = null;
    if (!destroyed) {
      applyLooks(equipped);
      deps.onChanged();
      if (reason === 'back') onBack?.();
    }
  };

  const mount = async (): Promise<void> => {
    open = true;
    deps.onChanged();
    let shell: LegacyDomSheetShellHooks | undefined;
    try {
      shell = deps.getShell?.();
    } catch {
      shell = undefined;
    }
    try {
      const { mountShopSheet } = await (deps.loadMount ?? (() => import('../ui/shop/shopMount')))();
      if (!open || destroyed) return;
      handle = mountShopSheet({
        adapter: resolveAdapter(),
        categories: config.categories,
        layout: config.layout,
        onClose: (reason) => finish(reason, shell?.onBack),
        onLooks: (looks) => applyLooks(looks),
        onState: (state) => { equipped = looksOf(state); },
        prices: config.prices,
        shell: shell === undefined ? undefined : resolveLegacyDomSheetShellMount(shell),
        theme: deps.isDarkTheme?.() === true ? 'dark' : 'default'
      });
    } catch {
      finish('close');
    }
  };

  return {
    activate: () => {
      destroyed = false;
      if (!enabled) return;
      // Put the equipped look on the Menu itself (so the teal shows as the chosen accent before the shop is ever opened).
      const current = resolveAdapter();
      void current.load().then((state) => {
        if (state === null || destroyed) return;
        equipped = looksOf(state);
        if (!open) applyLooks(equipped);
      }).catch(() => undefined);
    },
    destroy: () => {
      destroyed = true;
      const current = handle;
      open = false;
      handle = null;
      current?.close();
      if (enabled) resetCoinShopLooks();
    },
    isOpen: () => open,
    open: () => {
      if (!enabled || open || destroyed) return false;
      void mount();
      return true;
    },
    row: () => (enabled ? { place: config.place } : null)
  };
};
