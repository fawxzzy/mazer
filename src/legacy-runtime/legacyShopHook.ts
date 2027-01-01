/**
 * Shop hook for the Menu (coinshop-20270101): the ONE seam between MenuScene and the coin shop, so the hot scene file gets a
 * handful of marked `// SHOP HOOK` lines and nothing else. No Phaser, no scene state.
 *
 * Flag off (the default, coinShopFlag.ts): `row()` is null, `open()` does nothing, nothing is imported, no look is applied.
 * The sheet, its CSS and the kit load on demand (dynamic import), so none of it joins the boot bundle.
 *
 * Looks: while the shop is on, the equipped accent and player colour are applied when the Menu activates and after every
 * equip, and a try-on inside the sheet shows immediately and is put back to the equipped look when the sheet closes. The
 * looks are account data: they stay on while the player moves from the Menu into a maze (the accent reaches the canvas
 * through src/theme/liveAccent.ts), and go back to the defaults the moment the account changes or signs out.
 */
import { createAccountCoinShopAdapter, createPreviewCoinShopAdapter, EMPTY_COIN_SHOP_STATE, resolveEquippedItemId, type CoinShopAdapter, type CoinShopState, type CoinShopTransport } from './coinShopAdapters';
import { createLegacyAccountSyncSupabaseTransport } from './legacyAccountSyncTransport';
import { readCoinShopConfig, type CoinShopConfig } from './coinShopFlag';
import { applyCoinShopLooks, type CoinShopEquippedLooks } from '../render/coinShopLooks';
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
   * The account transport for the live shop. Defaults to the shared Mazer auth client (the same RPC path as the coin and
   * age syncs). Null = no server to talk to: the sheet says the shop could not open and nothing is spent.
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
  let adapterScope: string | null | undefined;

  const looksOf = (state: CoinShopState): CoinShopEquippedLooks => ({
    accent: resolveEquippedItemId(state, 'accent'),
    playerColour: resolveEquippedItemId(state, 'player-colour')
  });

  const resolveAdapter = (): CoinShopAdapter => {
    const scope = deps.getScope();
    if (adapter !== null && adapterScope === scope) return adapter;
    adapterScope = scope;
    const transport = config.mode === 'on' ? (deps.getTransport ?? createLegacyAccountSyncSupabaseTransport)() : null;
    adapter = config.mode === 'preview'
      ? createPreviewCoinShopAdapter({ prices: config.prices })
      : transport !== null && scope !== null
        ? createAccountCoinShopAdapter({ transport, userId: scope })
        : createClosedShopAdapter();
    return adapter;
  };

  /** Loads the account's equipped looks and puts them on screen (not while the sheet is open: it shows its own try-on). */
  const loadLooks = (): void => {
    const current = resolveAdapter();
    void current.load().then((state) => {
      if (state === null || destroyed || current !== adapter) return;
      equipped = looksOf(state);
      if (!open) applyLooks(equipped);
    }).catch(() => undefined);
  };

  /** The account changed (or signed out): the old account's looks must not stay on screen. */
  const syncScope = (): void => {
    if (!enabled || destroyed) return;
    const scope = deps.getScope();
    if (adapter === null || adapterScope === scope) return;
    adapter = null;
    equipped = { accent: null, playerColour: null };
    if (!open) applyLooks(equipped);
    if (scope !== null) loadLooks();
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
        signedIn: deps.getScope() !== null,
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
      // Put the equipped look on the Menu itself (so the chosen accent shows before the shop is ever opened). A different
      // account than the last one starts from the defaults.
      syncScope();
      loadLooks();
    },
    destroy: () => {
      destroyed = true;
      const current = handle;
      open = false;
      handle = null;
      current?.close();
      // Looks stay on: the maze reads them too. They reset on an account change (syncScope), not on leaving the Menu.
    },
    isOpen: () => open,
    open: () => {
      if (!enabled || open || destroyed) return false;
      void mount();
      return true;
    },
    row: () => {
      syncScope();
      return enabled ? { place: config.place } : null;
    }
  };
};
