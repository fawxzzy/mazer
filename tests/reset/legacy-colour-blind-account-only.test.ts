/**
 * MAZER-A11Y-001 regression (Zac 2026-12-18: "Everything should be account based, never device based, so move it to the
 * account"). Colour-blind mode and its "asked" marker live on the ACCOUNT; the browser keeps only a per-account cache that
 * the account sync overwrites. A guest has no stored setting, two accounts on one browser never share a value, and the
 * device-wide keys #855 shipped are never read again (removed at boot).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  COLOUR_BLIND_ASKED_STORAGE_KEY,
  COLOUR_BLIND_RETIRED_DEVICE_KEYS,
  COLOUR_BLIND_STORAGE_KEY,
  purgeRetiredColourBlindDeviceKeys,
  raiseColourBlindAsked,
  readColourBlindAsked,
  readColourBlindPreference,
  readColourBlindSessionAccountId,
  resolveColourBlindAccountId,
  resolveColourBlindAccountKey,
  writeColourBlindPreference
} from '../../src/legacy-runtime/legacyColourBlindPreference';
import { MAZER_OAUTH_AUTH_SESSION_KEY } from '../../src/legacy-runtime/legacyAccountPortal';
import { resolveLegacyAuthScopedStorageKey } from '../../src/legacy-runtime/legacyAuth';
import { createLegacyPreferenceDevice } from '../../src/legacy-runtime/legacyPreferenceSyncStores';
import { COLOUR_BLIND_LAB_STORAGE_KEY } from '../../src/theme/colourBlind/colourBlindLab';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';

const memory = (seed: Record<string, string> = {}) => {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); }
  };
};

describe('colour-blind mode is account based, never device based', () => {
  test('a guest has no stored setting: reads say off / not asked, writes are refused and store nothing', () => {
    const storage = memory();
    for (const guest of [null, undefined, '']) {
      expect(writeColourBlindPreference(storage, guest, true)).toBe(false);
      expect(raiseColourBlindAsked(storage, guest)).toBe(false);
      expect(readColourBlindPreference(storage, guest)).toBe(false);
      expect(readColourBlindAsked(storage, guest)).toBe(false);
    }
    expect(storage.map.size).toBe(0);
  });

  test('two accounts on one browser never share a value', () => {
    const storage = memory();
    expect(writeColourBlindPreference(storage, A, true)).toBe(true);
    expect(raiseColourBlindAsked(storage, A)).toBe(true);
    expect(readColourBlindPreference(storage, A)).toBe(true);
    expect(readColourBlindAsked(storage, A)).toBe(true);
    expect(readColourBlindPreference(storage, B)).toBe(false);
    expect(readColourBlindAsked(storage, B)).toBe(false);
    expect([...storage.map.keys()].sort()).toEqual([
      `${COLOUR_BLIND_ASKED_STORAGE_KEY}:user:${A}`,
      `${COLOUR_BLIND_STORAGE_KEY}:user:${A}`
    ]);
  });

  test('the cache key has the same shape as every other per-account key', () => {
    for (const id of [A, 'odd id/with:chars']) {
      expect(resolveColourBlindAccountKey(COLOUR_BLIND_STORAGE_KEY, id)).toBe(resolveLegacyAuthScopedStorageKey(COLOUR_BLIND_STORAGE_KEY, { userId: id }));
    }
  });

  test('a device-wide value left by #855 is ignored, and the boot purge removes it with the lab memory', () => {
    const storage = memory({ [COLOUR_BLIND_STORAGE_KEY]: 'on', [COLOUR_BLIND_ASKED_STORAGE_KEY]: '1', [COLOUR_BLIND_LAB_STORAGE_KEY]: '1', other: 'x' });
    expect(readColourBlindPreference(storage, A)).toBe(false);
    expect(readColourBlindAsked(storage, A)).toBe(false);
    purgeRetiredColourBlindDeviceKeys(storage, [COLOUR_BLIND_LAB_STORAGE_KEY]);
    expect([...storage.map.keys()]).toEqual(['other']);
    expect(() => purgeRetiredColourBlindDeviceKeys({ removeItem: () => { throw new Error('x'); } })).not.toThrow();
    expect(COLOUR_BLIND_RETIRED_DEVICE_KEYS).toEqual([COLOUR_BLIND_STORAGE_KEY, COLOUR_BLIND_ASKED_STORAGE_KEY]);
  });

  test('the sync device adapter writes the account cache, never a device-wide key', () => {
    const storage = memory();
    const device = createLegacyPreferenceDevice(storage, A);
    expect(device.writeValue('cb', 'on')).toBe(true);
    expect(device.raiseFlag('cbask')).toBe(true);
    expect(device.readValue('cb')).toBe('on');
    expect(device.readFlag('cbask')).toBe(true);
    expect(storage.map.has(COLOUR_BLIND_STORAGE_KEY)).toBe(false);
    expect(storage.map.has(COLOUR_BLIND_ASKED_STORAGE_KEY)).toBe(false);
    expect(createLegacyPreferenceDevice(storage, B).readValue('cb')).toBe('off');
  });

  test('the boot reads the account from the stored session; a guest or a broken record is no account', () => {
    expect(readColourBlindSessionAccountId(memory({ [MAZER_OAUTH_AUTH_SESSION_KEY]: JSON.stringify({ user: { id: A } }) }))).toBe(A);
    expect(readColourBlindSessionAccountId(memory())).toBeNull();
    expect(readColourBlindSessionAccountId(memory({ [MAZER_OAUTH_AUTH_SESSION_KEY]: 'not json' }))).toBeNull();
    expect(readColourBlindSessionAccountId(memory({ [MAZER_OAUTH_AUTH_SESSION_KEY]: '[]' }))).toBeNull();
    expect(readColourBlindSessionAccountId({ getItem: () => { throw new Error('x'); } })).toBeNull();
    expect(readColourBlindSessionAccountId(undefined)).toBeNull();
  });

  test('only an authenticated scene snapshot names an account', () => {
    expect(resolveColourBlindAccountId({ status: 'authenticated', userId: A })).toBe(A);
    expect(resolveColourBlindAccountId({ status: 'guest', userId: null })).toBeNull();
    expect(resolveColourBlindAccountId({ status: 'loading', userId: A })).toBeNull();
    expect(resolveColourBlindAccountId(null)).toBeNull();
  });
});

describe('source pins (the pattern cannot come back)', () => {
  const strip = (path: string) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

  test('every colour-blind storage access goes through the account key', () => {
    const pref = strip('src/legacy-runtime/legacyColourBlindPreference.ts');
    // getItem / setItem only ever take resolveColourBlindAccountKey(...) or the session key.
    const calls = [...pref.matchAll(/\.(getItem|setItem)\(([^,)]+)/g)].map((m) => m[2].trim());
    expect(calls.length).toBeGreaterThanOrEqual(5);
    for (const arg of calls) expect(arg, arg).toMatch(/^(resolveColourBlindAccountKey|storageKey)/);
  });

  test('no other module reads or writes a colour-blind key directly', () => {
    const files = [
      'src/scenes/MenuScene.ts',
      'src/theme/colourBlind/colourBlindBoot.ts',
      'src/theme/themeBoot.ts',
      'src/legacy-runtime/legacyPreferenceSyncStores.ts',
      'src/ui/colourBlind/colourBlindPrompt.ts'
    ];
    for (const file of files) {
      const source = strip(file);
      expect(source, file).not.toMatch(/(getItem|setItem)\(\s*COLOUR_BLIND_/);
      expect(source, file).not.toMatch(/['"]mazer\.colour-blind/);
    }
  });

  test('the menu reads, writes and asks with the scene account and waits for the account read', () => {
    const menu = strip('src/scenes/MenuScene.ts');
    expect(menu).not.toMatch(/(read|write)ColourBlindPreference\([^,()]*(\(\))?\)/);
    expect(menu).toContain('accountRead: () => hasLegacyPreferenceAccountRead(this)');
    expect(menu).toContain('this.followColourBlindAccount();');
  });
});
