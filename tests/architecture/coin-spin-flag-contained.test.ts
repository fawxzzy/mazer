/**
 * Coins ship ON for everyone with Zac's picks baked in (MAZER-ECON-002). The ONE coin query flag left is the diagnostic
 * kill switch `?coinSpin=off`, read only in src/legacy-runtime/coinSpinFlag.ts (the scene hook calls it). The compare-only lab
 * flags of the options pages (coinLook, coinCurve, coinIntro, keyPill) and the options pages themselves must not come back:
 * a reader of one of them would let a lab variant leak into the shipped game.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, test } from 'vitest';
import { COIN_SPIN_QUERY_PARAM, resolveCoinSpinEnabled } from '../../src/legacy-runtime/coinSpinFlag';

const ROOT = join(__dirname, '..', '..');
/** The only src file that may spell the flag name. */
const ALLOWLIST = new Set([join('src', 'legacy-runtime', 'coinSpinFlag.ts')]);
/** The removed lab flags: no src file may spell them as a string or a query key. */
const REMOVED_LAB_FLAGS = ['coinLook', 'coinCurve', 'coinIntro', 'keyPill'];

const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});

const stripComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const spells = (code: string, name: string): boolean => new RegExp(`['"\`]${name}['"\`]|\\b${name}=`).test(code);

const srcFiles = (): { rel: string; code: string }[] => walk(join(ROOT, 'src'))
  .filter((p) => /\.(ts|tsx|js|mjs)$/.test(p))
  .map((path) => ({ rel: relative(ROOT, path), code: stripComments(readFileSync(path, 'utf8')) }));

describe('coins: one diagnostic flag, no lab flags', () => {
  test('the one flag is coinSpin, and only coinSpin=off turns the spin off', () => {
    expect(COIN_SPIN_QUERY_PARAM).toBe('coinSpin');
    expect(resolveCoinSpinEnabled('')).toBe(true);
    expect(resolveCoinSpinEnabled('?coinSpin=off')).toBe(false);
    expect(resolveCoinSpinEnabled('?coinSpin=on')).toBe(true);
    expect(resolveCoinSpinEnabled('?previewLevel=30&seed=7')).toBe(true);
  });

  test('no src file outside coinSpinFlag.ts spells the coinSpin flag', () => {
    const offenders = srcFiles()
      .filter(({ rel, code }) => !ALLOWLIST.has(rel) && spells(code, COIN_SPIN_QUERY_PARAM))
      .map(({ rel }) => rel.split(sep).join('/'));
    expect(offenders).toEqual([]);
  });

  test('the removed lab flags appear nowhere in src as a string or a query key', () => {
    const offenders: string[] = [];
    for (const { rel, code } of srcFiles()) {
      for (const name of REMOVED_LAB_FLAGS) {
        if (spells(code, name)) offenders.push(`${rel.split(sep).join('/')} -> ${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test('the lab module and the coin options pages are gone and not build inputs', () => {
    expect(existsSync(join(ROOT, 'src', 'legacy-runtime', 'coinLabFlags.ts'))).toBe(false);
    expect(existsSync(join(ROOT, 'coins-options.html'))).toBe(false);
    expect(existsSync(join(ROOT, 'coins-options-2.html'))).toBe(false);
    expect(readFileSync(join(ROOT, 'vite.config.ts'), 'utf8')).not.toMatch(/coins-options/);
  });
});
