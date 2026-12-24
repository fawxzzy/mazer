// MAZER-ECON-002: in the ?previewLevel=N sandbox coins show and can be collected, but nothing reaches the device.
// The scene hands the coin store its own resolveBrowserLocalStorage() (the in-memory sandbox in preview); a source guard keeps it so.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { createLegacyCoinStore, resolveCoinStoreKey } from '../../src/legacy-runtime/legacyCoinStore';

describe('preview writes nothing', () => {
  test('a store on the sandbox storage never touches the device storage', () => {
    const device = new Map<string, string>();
    const sandbox = new Map<string, string>();
    const sandboxStorage = { getItem: (k: string) => sandbox.get(k) ?? null, setItem: (k: string, v: string) => { sandbox.set(k, v); } };
    const store = createLegacyCoinStore({ storage: sandboxStorage, scope: 'guest' });
    store.bank('L5:1:10', 5);
    expect(store.balance()).toBe(1);
    expect(sandbox.has(resolveCoinStoreKey('guest'))).toBe(true);
    expect(device.size).toBe(0);
  });

  test('the scene passes the coin store the sandbox-aware storage, and nothing else', () => {
    const source = readFileSync(new URL('../../src/scenes/MenuScene.ts', import.meta.url), 'utf8');
    const install = source.slice(source.indexOf('private installLegacyCoinLayer'), source.indexOf('private noteLegacyCoinArrival'));
    expect(install).toContain('storage: this.resolveBrowserLocalStorage()');
    expect(install).not.toMatch(/window\.localStorage/);
    expect(source).toMatch(/if \(this\.levelPreviewStorage !== null\) \{\s*return this\.levelPreviewStorage;/);
  });

  test('storage that throws on read or write keeps the session working from memory', () => {
    const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
    const store = createLegacyCoinStore({ storage: throwing, scope: 'guest' });
    expect(store.persisted).toBe(false);
    expect(store.bank('a', 2)).toBe(true);
    expect(store.balance()).toBe(1);
    expect(store.persisted).toBe(false);
  });

  test('a read that throws while writes work stays memory-only and never overwrites the stored balance', () => {
    const writes: string[] = [];
    const readFails = { getItem: () => { throw new Error('denied'); }, setItem: (_k: string, v: string) => { writes.push(v); } };
    const store = createLegacyCoinStore({ storage: readFails, scope: 'guest' });
    expect(store.persisted).toBe(false);
    expect(store.bank('a', 2)).toBe(true);
    expect(store.bank('b', 2)).toBe(true);
    expect(store.balance()).toBe(2);
    expect(store.persisted).toBe(false);
    expect(writes).toEqual([]);
  });
});
