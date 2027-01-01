/**
 * Coin shop sheet (coinshop-20270101): the DOM card. Same card, shell and kit as Mail (the `mazer-mail` card classes, the
 * Mazer button and segmented control), so the shop is the app's own UI, not a new look.
 *
 *   header      "Shop" + the coin balance (gold coin chip)
 *   banner      preview mode: "Preview coins. Nothing you buy here is saved."; account mode with no answer: "sign in" (guest) or "could not open"
 *   categories  one segmented control over the BUILT categories (Accent, Player colour)
 *   items       tiles (layout grid | list | rail): swatch, name, price or Owned / Wearing. A tap tries the look on.
 *   action      one button under the list: Buy for N (a second tap spends) / Wear it / Wearing
 *   soon        with ?shopCats=all: the planned categories and their design ideas, tagged Soon (nothing to buy)
 *
 * Every spend goes through the adapter (the server checks the price for real accounts). No storage here.
 */
import { createMazerButton, createMazerSegmentedControl, createStatusBanner } from '../dom';
import {
  COIN_SHOP_CATEGORIES,
  COIN_SHOP_ITEM_NAMES,
  coinShopItemsForSlot,
  resolveCoinShopPrice
} from '../../legacy-runtime/coinShopCatalog';
import {
  EMPTY_COIN_SHOP_STATE,
  resolveEquippedItemId,
  type CoinShopAdapter,
  type CoinShopPurchaseStatus,
  type CoinShopState
} from '../../legacy-runtime/coinShopAdapters';
import type { CoinShopCategorySet, CoinShopLayout, CoinShopPriceTable } from '../../legacy-runtime/coinShopFlag';
import type { CoinShopEquippedLooks } from '../../render/coinShopLooks';
import { resolveCoinShopSwatch } from '../../render/coinShopLooks';
import { SHOP_COPY } from './shopCopy';

export interface ShopSheetOptions {
  readonly adapter: CoinShopAdapter;
  readonly prices: CoinShopPriceTable;
  readonly layout: CoinShopLayout;
  readonly categories: CoinShopCategorySet;
  /** true = the shared sheet shell (no Close button; the mount adds the back arrow). */
  readonly shell?: boolean;
  readonly onClose?: () => void;
  /** The look on screen changed (try-on or equip): the caller applies it. */
  readonly onLooks: (looks: CoinShopEquippedLooks) => void;
  /** The account state changed (a buy or an equip). */
  readonly onState?: (state: CoinShopState) => void;
  /** false = a guest: the shop is account-based, so the banner says to sign in (default true). */
  readonly signedIn?: boolean;
}

export interface ShopSheetHandle {
  readonly root: HTMLElement;
  /** Resolves once the first state answer has been drawn (tests, harness). */
  readonly ready: Promise<void>;
  destroy: () => void;
}

const el = <K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const BUILT = COIN_SHOP_CATEGORIES.filter((category) => category.built);

export const createShopSheet = (options: ShopSheetOptions, doc: Document = document): ShopSheetHandle => {
  const { adapter } = options;
  let destroyed = false;
  let state: CoinShopState = EMPTY_COIN_SHOP_STATE;
  let loaded = false;
  let available = true;
  let category = BUILT[0]?.id ?? 'accent';
  let selected: string | null = null;
  let armed = false;
  let busy = false;
  let notice: { message: string; tone: 'info' | 'success' | 'warning' } | null = null;

  const root = el(doc, 'section', 'mazer-mail mazer-shop');
  root.dataset.mazerComponent = 'ShopSheet';
  root.dataset.layout = options.layout;
  root.dataset.adapter = adapter.kind;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', 'mazer-shop-title');
  root.tabIndex = -1;

  const head = el(doc, 'header', 'mazer-mail__head mazer-shop__head');
  const title = el(doc, 'h2', 'mazer-mail__title mazer-sheet-title', SHOP_COPY.title);
  title.id = 'mazer-shop-title';
  const coins = el(doc, 'p', 'mazer-shop__coins');
  coins.dataset.mazerComponent = 'ShopCoins';
  head.append(title, coins);

  const bannerSlot = el(doc, 'div', 'mazer-shop__banner-slot');
  const tabs = createMazerSegmentedControl<string>({
    className: 'mazer-mail__tabs mazer-shop__tabs',
    id: 'mazer-shop-categories',
    label: SHOP_COPY.categoriesLabel,
    onChange: (value) => { category = value; selected = null; armed = false; notice = null; render(); },
    options: BUILT.map((c) => ({ label: c.label, value: c.id })),
    selectedValue: category
  }, doc);
  const blurb = el(doc, 'p', 'mazer-shop__blurb');
  const body = el(doc, 'div', 'mazer-mail__body mazer-shop__body');
  const list = el(doc, 'div', 'mazer-shop__items');
  list.setAttribute('role', 'list');
  const soon = el(doc, 'div', 'mazer-shop__soon');
  body.append(blurb, list, soon);
  const footer = el(doc, 'div', 'mazer-mail__footer mazer-shop__footer');
  const noticeSlot = el(doc, 'div', 'mazer-mail__notice-slot');
  noticeSlot.setAttribute('aria-live', 'polite');
  root.append(head, bannerSlot, tabs.root, body, footer, noticeSlot);
  if (options.shell !== true) {
    const foot = el(doc, 'div', 'mazer-mail__foot');
    foot.append(createMazerButton({ className: 'mazer-mail__close', label: SHOP_COPY.close, onPress: () => options.onClose?.(), tone: 'quiet' }, doc));
    root.append(foot);
  }

  const equippedLooks = (): CoinShopEquippedLooks => ({
    accent: resolveEquippedItemId(state, 'accent'),
    playerColour: resolveEquippedItemId(state, 'player-colour')
  });
  const shownLooks = (): CoinShopEquippedLooks => {
    const looks = equippedLooks();
    if (selected === null) return looks;
    return category === 'accent' ? { ...looks, accent: selected } : { ...looks, playerColour: selected };
  };

  const name = (id: string): string => COIN_SHOP_ITEM_NAMES[id] ?? id;

  const statusNotice = (status: CoinShopPurchaseStatus, id: string, price: number): typeof notice => {
    switch (status) {
      case 'bought': return { message: SHOP_COPY.bought(name(id)), tone: 'success' };
      case 'owned': return null;
      case 'short': return { message: SHOP_COPY.short(Math.max(0, price - state.balance)), tone: 'info' };
      case 'price_changed': return { message: SHOP_COPY.priceChanged, tone: 'warning' };
      default: return { message: SHOP_COPY.failed, tone: 'warning' };
    }
  };

  const act = async (): Promise<void> => {
    if (selected === null || busy || !available) return;
    const id = selected;
    const price = resolveCoinShopPrice(id, options.prices) ?? 0;
    if (state.owned.has(id)) {
      if (resolveEquippedItemId(state, category) === id) return;
      busy = true;
      render();
      const next = await adapter.equip(category, id);
      busy = false;
      if (destroyed) return;
      if (next !== null) { state = next; options.onState?.(state); notice = { message: SHOP_COPY.wearing(name(id)), tone: 'success' }; }
      else notice = { message: SHOP_COPY.failed, tone: 'warning' };
      render();
      return;
    }
    if (state.balance < price) { notice = statusNotice('short', id, price); render(); return; }
    if (!armed) { armed = true; render(); return; }
    armed = false;
    busy = true;
    render();
    const result = await adapter.purchase(id, price);
    busy = false;
    if (destroyed) return;
    state = result.state;
    options.onState?.(state);
    notice = statusNotice(result.status, id, price);
    render();
  };

  const tile = (id: string): HTMLElement => {
    const button = el(doc, 'button', 'mazer-shop__item');
    button.type = 'button';
    button.setAttribute('role', 'listitem');
    button.dataset.itemId = id;
    const owned = state.owned.has(id);
    const wearing = resolveEquippedItemId(state, category) === id;
    button.dataset.state = wearing ? 'wearing' : owned ? 'owned' : 'locked';
    button.setAttribute('aria-pressed', selected === id ? 'true' : 'false');
    const swatch = el(doc, 'span', 'mazer-shop__swatch');
    const colour = resolveCoinShopSwatch(id);
    if (colour === null) swatch.dataset.rainbow = 'true';
    else swatch.style.setProperty('--mazer-shop-swatch', colour);
    const label = el(doc, 'span', 'mazer-shop__item-name', name(id));
    const price = resolveCoinShopPrice(id, options.prices) ?? 0;
    const tag = el(doc, 'span', 'mazer-shop__item-tag', wearing ? SHOP_COPY.equipped : owned ? SHOP_COPY.owned : String(price));
    if (!owned) tag.dataset.price = 'true';
    button.append(swatch, label, tag);
    button.addEventListener('click', () => {
      selected = selected === id ? null : id;
      armed = false;
      notice = null;
      render();
    });
    return button;
  };

  const renderSoon = (): void => {
    soon.replaceChildren();
    if (options.categories !== 'all') return;
    soon.append(el(doc, 'h3', 'mazer-shop__soon-heading', SHOP_COPY.soonHeading));
    for (const planned of COIN_SHOP_CATEGORIES.filter((c) => !c.built)) {
      const row = el(doc, 'div', 'mazer-shop__soon-row');
      row.dataset.category = planned.id;
      const top = el(doc, 'div', 'mazer-shop__soon-top');
      top.append(el(doc, 'span', 'mazer-shop__soon-name', planned.label), el(doc, 'span', 'mazer-shop__soon-tag', SHOP_COPY.soonTag));
      const ideas = el(doc, 'p', 'mazer-shop__soon-ideas', `${planned.blurb} ${(planned.ideas ?? []).join(' · ')}`);
      row.append(top, ideas);
      soon.append(row);
    }
  };

  const render = (): void => {
    if (destroyed) return;
    coins.textContent = SHOP_COPY.coinsLabel(state.balance);
    coins.setAttribute('aria-label', SHOP_COPY.coinsLabel(state.balance));
    bannerSlot.replaceChildren();
    if (adapter.kind === 'preview') bannerSlot.append(createStatusBanner({ className: 'mazer-shop__banner', message: SHOP_COPY.previewBanner, tone: 'info' }, doc));
    else if (loaded && !available) bannerSlot.append(createStatusBanner({ className: 'mazer-shop__banner', message: options.signedIn === false ? SHOP_COPY.signIn : SHOP_COPY.notOpen, tone: 'info' }, doc));
    blurb.textContent = COIN_SHOP_CATEGORIES.find((c) => c.id === category)?.blurb ?? '';
    list.replaceChildren(...coinShopItemsForSlot(category).map((item) => tile(item.id)));
    renderSoon();
    footer.replaceChildren();
    let label: string = SHOP_COPY.pickOne;
    let disabled = true;
    if (selected !== null && available) {
      const price = resolveCoinShopPrice(selected, options.prices) ?? 0;
      if (resolveEquippedItemId(state, category) === selected) label = SHOP_COPY.equipped;
      else if (state.owned.has(selected)) { label = SHOP_COPY.equip; disabled = busy; }
      else { label = armed ? SHOP_COPY.buyConfirm(price) : SHOP_COPY.buy(price); disabled = busy; }
    }
    const action = createMazerButton({ className: 'mazer-shop__action', disabled, label, onPress: () => { void act(); }, tone: 'primary' }, doc);
    action.dataset.mazerComponent = 'ShopAction';
    if (armed) action.dataset.armed = 'true';
    footer.append(action);
    noticeSlot.replaceChildren();
    if (notice) noticeSlot.append(createStatusBanner({ className: 'mazer-mail__banner', message: notice.message, tone: notice.tone }, doc));
    options.onLooks(shownLooks());
  };

  render();
  const ready = (async () => {
    const answer = await adapter.load().catch(() => null);
    if (destroyed) return;
    loaded = true;
    available = answer !== null;
    if (answer !== null) state = answer;
    render();
  })();

  return {
    destroy: () => { destroyed = true; root.remove(); },
    ready,
    root
  };
};
