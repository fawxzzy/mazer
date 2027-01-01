/**
 * Coin shop (coinshop-20270101): ONE flag, `?shop=off|preview|on`, build default ON (shipped 2027-01-01). The params are read only in
 * src/legacy-runtime/coinShopFlag.ts; the shop code is loaded by the one hook (legacyShopHook.ts) and the sheet by dynamic
 * import only, so with the flag off no player gets any of it. This test keeps the flag one switch (pattern:
 * ui-polish-flag-contained.test.ts).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  COIN_SHOP_BUILD_DEFAULT,
  COIN_SHOP_OFF,
  COIN_SHOP_QUERY_PARAM,
  readCoinShopConfig,
  resolveCoinShopConfig
} from '../../src/legacy-runtime/coinShopFlag';
import { FLAG_OVERRIDES } from '../../src/testHarness/flagOverrides';

const ROOT = join(__dirname, '..', '..');
const FLAG_MODULE = 'src/legacy-runtime/coinShopFlag.ts';

const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});
const stripComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
const toPosix = (rel: string): string => rel.split(sep).join('/');
const srcFiles = (pattern: RegExp): { rel: string; code: string }[] => walk(join(ROOT, 'src'))
  .filter((p) => pattern.test(p))
  .map((path) => ({ rel: toPosix(relative(ROOT, path)), code: stripComments(readFileSync(path, 'utf8')) }));

describe('coin shop: one flag, read in one module, default on, ?shop=off is the kill switch', () => {
  test('the build default is on; ?shop=off is off; an unknown value reads as the default', () => {
    expect(COIN_SHOP_QUERY_PARAM).toBe('shop');
    expect(COIN_SHOP_BUILD_DEFAULT).toBe('on');
    expect(resolveCoinShopConfig('?shop=off')).toBe(COIN_SHOP_OFF);
    for (const search of ['', '?shop=', '?shop=yes', '?shop=ON', '?previewLevel=30']) {
      expect(resolveCoinShopConfig(search).mode, search).toBe('on');
    }
    // Harmless non-default overrides keep working on the default.
    expect(resolveCoinShopConfig('?shopLayout=list&shopPlace=top')).toMatchObject({ layout: 'list', mode: 'on', place: 'top' });
    // Our own picks are the defaults (Shop row after Leaderboard, grid, mid prices, built categories).
    expect(resolveCoinShopConfig('')).toEqual({ categories: 'built', layout: 'grid', mode: 'on', place: 'after-leaderboard', prices: 'mid' });
    expect(readCoinShopConfig(null).mode).toBe('on');
    expect(readCoinShopConfig({ location: { search: '?shop=preview' } }).mode).toBe('preview');
  });

  test('preview and on read the pick knobs; a bad knob falls back to its default', () => {
    expect(resolveCoinShopConfig('?shop=preview')).toEqual({ categories: 'built', layout: 'grid', mode: 'preview', place: 'after-leaderboard', prices: 'mid' });
    // The server owns live prices: ?shopPrices only reaches the preview wallet.
    expect(resolveCoinShopConfig('?shop=on&shopPlace=top&shopLayout=rail&shopPrices=high&shopCats=all'))
      .toEqual({ categories: 'all', layout: 'rail', mode: 'on', place: 'top', prices: 'mid' });
    expect(resolveCoinShopConfig('?shop=preview&shopPrices=high').prices).toBe('high');
    expect(resolveCoinShopConfig('?shop=preview&shopPlace=nope&shopLayout=&shopPrices=x&shopCats=y'))
      .toEqual({ categories: 'built', layout: 'grid', mode: 'preview', place: 'after-leaderboard', prices: 'mid' });
  });

  test('no src file outside coinShopFlag.ts reads the shop query params', () => {
    const reads = /\.get\(\s*['"`]shop|[?&]shop(?:Place|Layout|Prices|Cats)?=|COIN_SHOP_(?:QUERY|PLACE|LAYOUT|PRICES|CATS)_PARAM/;
    const offenders = srcFiles(/\.(ts|tsx|js|mjs)$/).filter(({ rel, code }) => rel !== FLAG_MODULE && rel !== 'src/testHarness/flagOverrides.ts' && reads.test(code)).map(({ rel }) => rel);
    // The harness override table names the params through the flag module's exported constants (allowed below).
    expect(offenders).toEqual([]);
  });

  test('the shop code is reached only through the hook, and the sheet only by dynamic import', () => {
    const importsShop = /from\s+['"][^'"]*(?:ui\/shop\/|coinShop|legacyShopHook)[^'"]*['"]/;
    const staticUsers = srcFiles(/\.(ts|tsx)$/)
      .filter(({ rel, code }) => !rel.startsWith('src/ui/shop/') && !/coinShop|legacyShopHook/.test(rel) && importsShop.test(code))
      .map(({ rel }) => rel)
      .sort();
    // MenuScene imports the hook; the harness flag table imports the flag constants; the looks module is the hook's; the
    // menu rows + icons only know the row id / place type.
    expect(staticUsers).toEqual(['src/scenes/MenuScene.ts', 'src/testHarness/flagOverrides.ts']);
    const hook = readFileSync(join(ROOT, 'src/legacy-runtime/legacyShopHook.ts'), 'utf8');
    expect(hook).toMatch(/import\('\.\.\/ui\/shop\/shopMount'\)/);
    expect(hook).not.toMatch(/^import\s+(?!type)[^;]*ui\/shop\//m);
  });

  test('the shop stylesheet holds no colour literal and is imported only by the sheet mount', () => {
    const css = readFileSync(join(ROOT, 'src/ui/shop/shop.css'), 'utf8');
    expect(stripComments(css)).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/);
    const importers = srcFiles(/\.(ts|tsx|css)$/).filter(({ code }) => /shop\.css/.test(code)).map(({ rel }) => rel);
    expect(importers).toEqual(['src/ui/shop/shopMount.ts']);
  });

  test('shop state is account-based: no device storage anywhere in the shop code', () => {
    const files = srcFiles(/(coinShop|legacyShopHook|[\\/]ui[\\/]shop[\\/]).*\.ts$/).map((f) => f);
    expect(files.length).toBeGreaterThanOrEqual(8);
    for (const { rel, code } of files) expect(code, rel).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie/);
  });

  test('the harness can set every shop param by name', () => {
    const names = ['shop', 'shopPlace', 'shopLayout', 'shopPrices', 'shopCats'];
    for (const name of names) {
      const row = FLAG_OVERRIDES.find((entry) => entry.name === name);
      expect(row?.param, name).toBe(name);
      expect(row?.source, name).toBe(FLAG_MODULE);
    }
    expect(FLAG_OVERRIDES.find((entry) => entry.name === 'shop')?.values).toEqual(['off', 'preview', 'on']);
  });
});
