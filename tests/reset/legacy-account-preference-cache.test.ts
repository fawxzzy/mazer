/**
 * Regression (Zac 2026-12-18: "Everything should be account based, never device based"). Dark mode, floating anchor and the
 * shard unlock notice seen flag live on the ACCOUNT; the browser keeps only a per-account cache (`<key>:user:<id>`) that the
 * account sync overwrites. A guest has no stored setting, two accounts on one browser never share a value, and the
 * device-wide keys are retired at boot (moved once into the stored session account's cache, then removed). Same pattern as
 * colour-blind mode (#857, legacy-colour-blind-account-only.test.ts).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import {
  readLegacyAccountPreferenceRaw,
  readLegacyStoredSessionAccountId,
  resolveLegacyAccountPreferenceKey,
  resolveLegacyPreferenceAccountId,
  retireLegacyDeviceWidePreferenceKeys,
  writeLegacyAccountPreference
} from '../../src/legacy-runtime/legacyAccountPreferenceCache';
import { MAZER_OAUTH_AUTH_SESSION_KEY } from '../../src/legacy-runtime/legacyAccountPortal';
import { resolveLegacyAuthScopedStorageKey } from '../../src/legacy-runtime/legacyAuth';
import { DARK_MODE_STORAGE_KEY, readDarkModePreference, writeDarkModePreference } from '../../src/legacy-runtime/legacyDarkModePreference';
import {
  LEGACY_FLOATING_ANCHOR_STORAGE_KEY,
  readLegacyFloatingAnchorPreference,
  writeLegacyFloatingAnchorPreference
} from '../../src/legacy-runtime/legacyFloatingAnchorPreference';
import { createLegacyPreferenceDevice } from '../../src/legacy-runtime/legacyPreferenceSyncStores';
import {
  raiseShardUnlockNoticeSeen,
  readShardUnlockNoticeSeen,
  SHARD_UNLOCK_NOTICE_SEEN_KEY
} from '../../src/legacy-runtime/legacyShardNoticeStore';
import {
  bootAccountPreferences,
  LEGACY_RETIRED_DEVICE_PREFERENCE_KEYS,
  readDarkModeBootState
} from '../../src/theme/accountPreferenceBoot';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const session = (id: string) => ({ [MAZER_OAUTH_AUTH_SESSION_KEY]: JSON.stringify({ user: { id } }) });

const memory = (seed: Record<string, string> = {}) => {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); }
  };
};

describe('dark mode, floating anchor and the shard notice flag are account based, never device based', () => {
  test('a guest has no stored setting: reads give the default, writes store nothing', () => {
    const storage = memory();
    for (const guest of [null, undefined, '']) {
      expect(writeDarkModePreference(storage, guest, true)).toBe(false);
      expect(readDarkModePreference(storage, guest)).toBe(false);
      // The anchor flips for the session only (the scene keeps the returned value); nothing is stored.
      expect(writeLegacyFloatingAnchorPreference(storage, guest, false)).toBe(false);
      expect(readLegacyFloatingAnchorPreference(storage, guest)).toBe(true);
      expect(raiseShardUnlockNoticeSeen(storage, guest)).toBe(false);
      expect(readShardUnlockNoticeSeen(storage, guest)).toBeNull();
      expect(writeLegacyAccountPreference(storage, DARK_MODE_STORAGE_KEY, guest, 'on')).toBe(false);
      expect(readLegacyAccountPreferenceRaw(storage, DARK_MODE_STORAGE_KEY, guest)).toBeUndefined();
    }
    expect(storage.map.size).toBe(0);
  });

  test('a device-wide value is never read, by a guest or by an account', () => {
    const storage = memory({ [DARK_MODE_STORAGE_KEY]: 'on', [LEGACY_FLOATING_ANCHOR_STORAGE_KEY]: 'off', [SHARD_UNLOCK_NOTICE_SEEN_KEY]: '1' });
    for (const who of [null, A]) {
      expect(readDarkModePreference(storage, who)).toBe(false);
      expect(readLegacyFloatingAnchorPreference(storage, who)).toBe(true);
      expect(readShardUnlockNoticeSeen(storage, who) === true).toBe(false);
    }
  });

  test('two accounts on one browser never share a value', () => {
    const storage = memory();
    expect(writeDarkModePreference(storage, A, true)).toBe(true);
    expect(writeLegacyFloatingAnchorPreference(storage, A, false)).toBe(false);
    expect(raiseShardUnlockNoticeSeen(storage, A)).toBe(true);
    expect(readDarkModePreference(storage, A)).toBe(true);
    expect(readLegacyFloatingAnchorPreference(storage, A)).toBe(false);
    expect(readShardUnlockNoticeSeen(storage, A)).toBe(true);
    expect(readDarkModePreference(storage, B)).toBe(false);
    expect(readLegacyFloatingAnchorPreference(storage, B)).toBe(true);
    expect(readShardUnlockNoticeSeen(storage, B)).toBe(false);
    expect([...storage.map.keys()].sort()).toEqual([
      `${DARK_MODE_STORAGE_KEY}:user:${A}`,
      `${LEGACY_FLOATING_ANCHOR_STORAGE_KEY}:user:${A}`,
      `${SHARD_UNLOCK_NOTICE_SEEN_KEY}:user:${A}`
    ].sort());
  });

  test('the cache key has the same shape as every other per-account key', () => {
    for (const key of LEGACY_RETIRED_DEVICE_PREFERENCE_KEYS) {
      for (const id of [A, 'odd id/with:chars']) {
        expect(resolveLegacyAccountPreferenceKey(key, id)).toBe(resolveLegacyAuthScopedStorageKey(key, { userId: id }));
      }
    }
  });

  test('retiring moves a device value once into the stored account, never over its own value, then removes it', () => {
    const storage = memory({
      [DARK_MODE_STORAGE_KEY]: 'on',
      [LEGACY_FLOATING_ANCHOR_STORAGE_KEY]: 'off',
      [`${LEGACY_FLOATING_ANCHOR_STORAGE_KEY}:user:${A}`]: 'on',
      other: 'x'
    });
    retireLegacyDeviceWidePreferenceKeys(storage, LEGACY_RETIRED_DEVICE_PREFERENCE_KEYS, A);
    expect(storage.map.get(`${DARK_MODE_STORAGE_KEY}:user:${A}`)).toBe('on');
    expect(storage.map.get(`${LEGACY_FLOATING_ANCHOR_STORAGE_KEY}:user:${A}`)).toBe('on');
    for (const key of LEGACY_RETIRED_DEVICE_PREFERENCE_KEYS) expect(storage.map.has(key)).toBe(false);
    expect(storage.map.get('other')).toBe('x');
    // Gone after one run: a later account on this browser inherits nothing.
    retireLegacyDeviceWidePreferenceKeys(storage, LEGACY_RETIRED_DEVICE_PREFERENCE_KEYS, B);
    expect([...storage.map.keys()].some((k) => k.endsWith(`:user:${B}`))).toBe(false);
  });

  test('with no stored session the device value is simply dropped; a broken store never throws', () => {
    const storage = memory({ [DARK_MODE_STORAGE_KEY]: 'on', [SHARD_UNLOCK_NOTICE_SEEN_KEY]: '1' });
    retireLegacyDeviceWidePreferenceKeys(storage, LEGACY_RETIRED_DEVICE_PREFERENCE_KEYS, null);
    expect(storage.map.size).toBe(0);
    const broken = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); }, removeItem: () => { throw new Error('x'); } };
    expect(() => retireLegacyDeviceWidePreferenceKeys(broken, LEGACY_RETIRED_DEVICE_PREFERENCE_KEYS, A)).not.toThrow();
    expect(() => retireLegacyDeviceWidePreferenceKeys(undefined, LEGACY_RETIRED_DEVICE_PREFERENCE_KEYS, A)).not.toThrow();
  });

  test('the boot retires the keys, reads dark mode for the stored session account and remembers it; preview never writes', () => {
    const signedIn = memory({ ...session(A), [DARK_MODE_STORAGE_KEY]: 'on' });
    expect(bootAccountPreferences(signedIn, { previewRoute: false })).toBe(true);
    expect(readDarkModeBootState()).toEqual({ accountId: A, accountOn: true });
    expect(signedIn.map.has(DARK_MODE_STORAGE_KEY)).toBe(false);

    const guest = memory({ [DARK_MODE_STORAGE_KEY]: 'on' });
    expect(bootAccountPreferences(guest, { previewRoute: false })).toBe(false);
    expect(readDarkModeBootState()).toEqual({ accountId: null, accountOn: false });
    expect(guest.map.size).toBe(0);

    const preview = memory({ ...session(A), [DARK_MODE_STORAGE_KEY]: 'on' });
    expect(bootAccountPreferences(preview, { previewRoute: true })).toBe(false);
    expect(preview.map.get(DARK_MODE_STORAGE_KEY)).toBe('on');
    expect(preview.map.has(`${DARK_MODE_STORAGE_KEY}:user:${A}`)).toBe(false);

    expect(bootAccountPreferences(undefined, { previewRoute: false })).toBe(false);
  });

  test('the stored session names the account; a guest or a broken record is no account', () => {
    expect(readLegacyStoredSessionAccountId(memory(session(A)))).toBe(A);
    expect(readLegacyStoredSessionAccountId(memory())).toBeNull();
    expect(readLegacyStoredSessionAccountId(memory({ [MAZER_OAUTH_AUTH_SESSION_KEY]: 'not json' }))).toBeNull();
    expect(readLegacyStoredSessionAccountId(memory({ [MAZER_OAUTH_AUTH_SESSION_KEY]: '[]' }))).toBeNull();
    expect(readLegacyStoredSessionAccountId({ getItem: () => { throw new Error('x'); } })).toBeNull();
    expect(resolveLegacyPreferenceAccountId({ status: 'authenticated', userId: A })).toBe(A);
    expect(resolveLegacyPreferenceAccountId({ status: 'loading', userId: A })).toBeNull();
  });

  test('the sync device adapter writes the account cache, never a device-wide key, and says when the cache is empty', () => {
    const storage = memory();
    const device = createLegacyPreferenceDevice(storage, A);
    expect(device.hasValue?.('dark')).toBe(false);
    expect(device.writeValue('dark', 'on')).toBe(true);
    expect(device.writeValue('anchor', 'off')).toBe(true);
    expect(device.raiseFlag('shard')).toBe(true);
    expect(device.hasValue?.('dark')).toBe(true);
    expect(device.readValue('dark')).toBe('on');
    expect(device.readValue('anchor')).toBe('off');
    expect(device.readFlag('shard')).toBe(true);
    for (const key of LEGACY_RETIRED_DEVICE_PREFERENCE_KEYS) expect(storage.map.has(key)).toBe(false);
    const other = createLegacyPreferenceDevice(storage, B);
    expect(other.readValue('dark')).toBe('off');
    expect(other.readValue('anchor')).toBe('on');
    expect(other.readFlag('shard')).toBe(false);
  });
});

describe('source pins (the pattern cannot come back)', () => {
  const strip = (path: string) => readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

  test('the cache module is the only storage access, and only through the account key', () => {
    const cache = strip('src/legacy-runtime/legacyAccountPreferenceCache.ts');
    const calls = [...cache.matchAll(/\.(getItem|setItem)\(([^,)]+)/g)].map((m) => m[2].trim());
    expect(calls.length).toBeGreaterThanOrEqual(4);
    for (const arg of calls) expect(arg, arg).toMatch(/^(resolveLegacyAccountPreferenceKey|storageKey|baseKey)/);
    // The bare base key is only ever read and removed by the retire step.
    expect(cache.match(/getItem\(baseKey\)/g)?.length).toBe(1);
    expect(cache).not.toMatch(/setItem\(baseKey/);
  });

  test('no setting module reads or writes a device-wide key directly', () => {
    const files = [
      'src/legacy-runtime/legacyDarkModePreference.ts',
      'src/legacy-runtime/legacyFloatingAnchorPreference.ts',
      'src/legacy-runtime/legacyShardNoticeStore.ts',
      'src/legacy-runtime/legacyPreferenceSyncStores.ts',
      'src/theme/themeBoot.ts',
      'src/theme/accountPreferenceBoot.ts',
      'src/render/shardPlayPresenter.ts',
      'src/scenes/MenuScene.ts'
    ];
    for (const file of files) {
      const source = strip(file);
      expect(source, file).not.toMatch(/(getItem|setItem|removeItem)\(\s*(DARK_MODE_STORAGE_KEY|LEGACY_FLOATING_ANCHOR_STORAGE_KEY|SHARD_UNLOCK_NOTICE_SEEN_KEY)\s*[,)]/);
    }
    // The base key literal exists once, in its own module, and nowhere else.
    for (const file of files.slice(3)) {
      expect(strip(file), file).not.toMatch(/['"]mazer\.(dark-mode|floating-anchor|shard\.unlock-notice)/);
    }
  });

  test('every read and write passes an account, and the menu follows the account', () => {
    const menu = strip('src/scenes/MenuScene.ts');
    for (const fn of ['readDarkModePreference', 'writeDarkModePreference', 'readLegacyFloatingAnchorPreference']) {
      // A one-argument call (the old device-wide signature) must never come back.
      expect(menu, fn).not.toMatch(new RegExp(`${fn}\\(\\s*this\\.resolveBrowserLocalStorage\\(\\)\\s*\\)`));
      expect(menu, fn).not.toMatch(new RegExp(`${fn}\\(\\s*storage\\s*\\)`));
    }
    expect(menu).toContain('readDarkModeBootState().accountOn');
    expect(menu).toContain('resolveShardNoticeAccount()');
    expect(strip('src/theme/themeBoot.ts')).toMatch(/bootAccountPreferences\(/);
    expect(strip('src/theme/themeBoot.ts')).not.toMatch(/readDarkModePreference\(/);
    expect(strip('src/render/shardPlayPresenter.ts')).toContain('view.resolveShardNoticeAccount()');
  });

  test('an empty account cache is first contact for the sync, never a default to push', () => {
    const sync = strip('src/legacy-runtime/legacyPreferenceSync.ts');
    expect(sync).toMatch(/device\.hasValue\?\.\(name\) === false \? undefined : bases\[name\]/);
  });
});
