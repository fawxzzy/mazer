import { describe, expect, test } from 'vitest';
import {
  COLOUR_BLIND_BUILD_DEFAULT,
  COLOUR_BLIND_LAB_STORAGE_KEY,
  resolveActiveColourBlindVariant,
  resolveColourBlindLabState
} from '../../src/theme/colourBlind/colourBlindLab';
import { COLOUR_BLIND_ACTIVE_VARIANT } from '../../src/theme/colourBlind/colourBlindPalettes';

const memory = (seed: Record<string, string> = {}) => {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
    removeItem: (k: string) => { map.delete(k); }
  };
};

describe('colour-blind lab flag (default off)', () => {
  test('ships off: no query, no stored switch, build default false', () => {
    expect(COLOUR_BLIND_BUILD_DEFAULT).toBe(false);
    expect(resolveColourBlindLabState({ search: '', storage: memory() })).toEqual({ enabled: false, previewVariant: null });
    expect(resolveColourBlindLabState({})).toEqual({ enabled: false, previewVariant: null });
  });

  test('?lab=colourblind turns it on and is remembered; -off clears it', () => {
    const storage = memory();
    expect(resolveColourBlindLabState({ search: '?lab=colourblind', storage }).enabled).toBe(true);
    expect(storage.map.get(COLOUR_BLIND_LAB_STORAGE_KEY)).toBe('1');
    expect(resolveColourBlindLabState({ search: '', storage }).enabled).toBe(true);
    expect(resolveColourBlindLabState({ search: '?lab=colourblind-off', storage }).enabled).toBe(false);
    expect(storage.map.has(COLOUR_BLIND_LAB_STORAGE_KEY)).toBe(false);
  });

  test('rides with the other labs: ?lab=off does not switch it off, hazards first still works', () => {
    expect(resolveColourBlindLabState({ search: '?lab=hazards&lab=colourblind&lab=off', storage: memory() }).enabled).toBe(true);
    expect(resolveColourBlindLabState({ search: '?lab=off', storage: memory() }).enabled).toBe(false);
  });

  test('a Level Preview route honours the query but never writes the device', () => {
    const storage = memory();
    expect(resolveColourBlindLabState({ search: '?previewLevel=13&lab=colourblind', storage }).enabled).toBe(true);
    expect(storage.map.size).toBe(0);
  });

  test('?cbvariant forces one palette for this load only, and only with the lab on', () => {
    expect(resolveColourBlindLabState({ search: '?lab=colourblind&cbvariant=b', storage: memory() }).previewVariant).toBe('b');
    expect(resolveColourBlindLabState({ search: '?lab=colourblind&cbvariant=z', storage: memory() }).previewVariant).toBeNull();
    expect(resolveColourBlindLabState({ search: '?cbvariant=b', storage: memory() }).previewVariant).toBeNull();
  });

  test('a broken storage never throws and keeps this load\'s query', () => {
    const broken = { getItem: () => { throw new Error('x'); }, setItem: () => { throw new Error('x'); }, removeItem: () => { throw new Error('x'); } };
    expect(resolveColourBlindLabState({ search: '?lab=colourblind', storage: broken }).enabled).toBe(true);
    expect(resolveColourBlindLabState({ search: '', storage: broken }).enabled).toBe(false);
  });
});

describe('which palette a load uses', () => {
  const on = { enabled: true, previewVariant: null } as const;
  test('lab off: never, whatever the saved preference says', () => {
    expect(resolveActiveColourBlindVariant({ enabled: false, previewVariant: null }, true)).toBeNull();
  });
  test('lab on: the saved preference picks the shipping variant; off means nothing installs', () => {
    expect(resolveActiveColourBlindVariant(on, true)).toBe(COLOUR_BLIND_ACTIVE_VARIANT);
    expect(resolveActiveColourBlindVariant(on, false)).toBeNull();
  });
  test('a forced preview variant wins over the saved preference', () => {
    expect(resolveActiveColourBlindVariant({ enabled: true, previewVariant: 'c' }, false)).toBe('c');
  });
});
